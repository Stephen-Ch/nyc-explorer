// 0009 (plan 47 stage 4 part 1): roles, grants, guards, environment marker, write fence, catalog checks, up/down/up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup, loader, withLoader } from '../0006/helpers.mjs';
import { freshDb9, markEnv, markSql, withWriter, writer, resultObj, fileArgs, putResult, putEdit, call, q, applyFile, M9, M9_DOWN, HOOK_SQL, liveRows } from './helpers9.mjs';

requireIsolated();
after(cleanup);
const WRITER_FNS = ['put_result', 'put_edit', 'unfinished_logs', 'logs_done', 'events_since', 'tab_snapshot', 'copy_done',
  'mirror_stop', 'mirror_result', 'writer_health', 'whoami'];

test('C11: 0009 refuses an unmarked database; whoami answers the marker', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await assert.rejects(applyFile(db, M9), /environment marker/);
  await markEnv(db, 'local');
  await applyFile(db, M9);
  assert.equal(await withWriter(db, c => call(c, 'whoami')), 'local');
});

test('test hook refuses a production-marked database', async () => {
  const db = await freshDb9({ env: 'production' });
  await assert.rejects(q(db, HOOK_SQL), /not local or rehearsal/);
});

test('C9 1 + test 23: owners, security types, settings, grants; no PUBLIC; api has only door functions', async () => {
  const db = await freshDb9();
  const fns = (await q(db, `SELECT p.proname, p.pronamespace::regnamespace::text ns, p.proowner::regrole::text o, p.prosecdef d,
      coalesce(array_to_string(p.proconfig, ','), '') cfg, pg_get_function_identity_arguments(p.oid) args
    FROM pg_proc p WHERE p.pronamespace IN ('api'::regnamespace, 'research'::regnamespace)
      AND p.proname IN ('queue_hook','queue_alarm','copy_fresh','fence_closed')`)).rows;
  const by = Object.fromEntries(fns.map(f => [f.proname, f]));
  assert.equal(by.queue_hook.args, 'batch_id bigint, assignment_id text, editor text, payload jsonb');
  for (const n of ['queue_hook', 'queue_alarm']) {
    assert.equal(by[n].o, 'nyc_wdoor'); assert.equal(by[n].d, false); assert.equal(by[n].cfg, 'search_path=research, pg_temp');
  }
  for (const n of ['copy_fresh', 'fence_closed']) assert.equal(by[n].o, 'nyc_wdoor');
  const api = (await q(db, `SELECT proname, proowner::regrole::text o, prosecdef d FROM pg_proc WHERE pronamespace = 'api'::regnamespace ORDER BY 1`)).rows;
  assert.deepEqual(api.map(r => r.proname).sort(), ['put_tab', 'record_result', 'tonight', ...WRITER_FNS].sort());
  for (const r of api.filter(r => WRITER_FNS.includes(r.proname))) { assert.equal(r.o, 'nyc_wdoor', r.proname); assert.equal(r.d, true, r.proname); }
  const pub = (await q(db, `SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'research'::regnamespace
      AND has_table_privilege('public', c.oid, 'SELECT') UNION ALL
    SELECT p.proname FROM pg_proc p WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace)
      AND has_function_privilege('public', p.oid, 'EXECUTE')`)).rows;
  assert.deepEqual(pub, [], 'no PUBLIC grant on research or api objects');
  const view = (await q(db, `SELECT relowner::regrole::text o FROM pg_class WHERE oid = 'research.live_story_rows'::regclass`)).rows[0];
  assert.equal(view.o, 'nyc_wdoor');
  const roles = (await q(db, `SELECT r.rolname, r.rolcanlogin l, r.rolinherit i FROM pg_roles r WHERE rolname IN ('nyc_writer','nyc_wdoor') ORDER BY 1`)).rows;
  assert.deepEqual(roles, [{ rolname: 'nyc_wdoor', l: false, i: false }, { rolname: 'nyc_writer', l: false, i: false }]);
  const m = (await q(db, `SELECT a.rolname member, inherit_option i, set_option s FROM pg_auth_members x JOIN pg_roles a ON a.oid = x.member
     WHERE x.roleid = 'nyc_writer'::regrole`)).rows;
  assert.deepEqual(m, [{ member: 'authenticator', i: false, s: true }]);
  // nyc_door and nyc_loader gain nothing on writer objects; nyc_writer has no table rights
  for (const role of ['nyc_door', 'nyc_loader', 'nyc_reader', 'nyc_writer', 'importer']) {
    const t = (await q(db, `SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'research'::regnamespace
       AND c.relname IN ('write_event','writer_log','log_row','writer_fence','copy_cursor','mirror_flag','live_story_rows','story_id_seq','writer_row_seq')
       AND (has_table_privilege($1, c.oid, 'SELECT') OR (c.relkind <> 'S' AND has_table_privilege($1, c.oid, 'INSERT')))`, [role])).rows;
    assert.deepEqual(t, [], role);
  }
  for (const role of ['nyc_door', 'nyc_loader', 'nyc_reader', 'importer']) {
    for (const f of WRITER_FNS) assert.equal((await q(db, `SELECT has_function_privilege($1, oid, 'EXECUTE') x FROM pg_proc WHERE proname = $2 AND pronamespace = 'api'::regnamespace`, [role, f])).rows[0].x, false, `${role} ${f}`);
  }
  for (const f of ['put_tab', 'record_result']) assert.equal((await q(db, `SELECT has_function_privilege('nyc_writer', oid, 'EXECUTE') x FROM pg_proc WHERE proname = $1`, [f])).rows[0].x, false, f);
  assert.equal((await q(db, `SELECT has_function_privilege('nyc_writer', 'research.undo_import(bigint)', 'EXECUTE') x`)).rows[0].x, false);
});

test('test 23: wrong sub, loader on writer functions, anonymous: refused', async () => {
  const db = await freshDb9({ hook: true });
  const r = await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1 }))), { sub: 'nightly-export' });
  assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /sub/);
  await assert.rejects(withLoader(db, c => putResult(c, fileArgs(resultObj({ a: 2 })))), /permission denied/);
  for (const role of ['anonymous', 'authenticated']) {
    const c = await loader(db, { role, sub: 'nyc-writer' });
    try { await assert.rejects(putResult(c, fileArgs(resultObj({ a: 3 }))), /permission denied/); } finally { await c.end(); }
  }
  const c = await writer(db);
  try {
    await assert.rejects(c.query(`SELECT * FROM research.write_event`), /permission denied/);
    await assert.rejects(c.query(`SELECT api.put_tab(null, null, null, null, null, null, null)`), /permission denied/);
  } finally { await c.end(); }
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.import_batch WHERE unit_id LIKE 'WR-%'`)).rows[0].n, 0);
});

test('door_guard: a WR or WE batch only as nyc_writer via authenticator; owner refused; undo_import refuses writer batches', async () => {
  const db = await freshDb9({ hook: true });
  await assert.rejects(q(db, `SELECT research.begin_import('nyc', 'WR-A5', '{}'::jsonb, now())`), /writer batch/);
  const p = await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 5 }))));
  assert.equal(p.status, 'PASS');
  await assert.rejects(q(db, `SELECT research.undo_import($1)`, [p.batch_id]), /writer batch/);
  // importer-style non-TAB batch superseding a writer-owned row: refused
  await assert.rejects(q(db, `BEGIN; SELECT research.begin_import('nyc', 'US-1877', '{}'::jsonb, now());
    UPDATE research.tab_row SET live = false, superseded_by_batch_id = (SELECT max(batch_id) FROM research.import_batch) WHERE row_key = 'ST900'; COMMIT;`),
    /superseded only/);
  await q(db, 'ROLLBACK').catch(() => {});
});

test('put_result while the tabs are still copy-owned: STOPPED, nothing stored', async () => {
  const db = await freshDb9({ writer: false, hook: true });
  const r = await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1 }))));
  assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /not writer-owned/);
});

test('test 29 + C9 9: the fence waits for a put_result holding the lock, then refuses writes; reads and logs_done still work', async () => {
  const db = await freshDb9({ hook: true });
  const slow = await writer(db);
  await slow.query(`SET test.hook_mode = 'sleep2'`);
  const pending = putResult(slow, fileArgs(resultObj({ a: 1 })));
  await new Promise(r => setTimeout(r, 500));
  const t0 = Date.now();
  const fence = await q(db, `SELECT research.close_writer_fence('drill') AS r`);
  const first = await pending; await slow.end();
  assert.equal(first.status, 'PASS');
  assert.ok(Date.now() - t0 > 800, 'the fence waited for the running put_result');
  const fr = fence.rows[0].r;
  assert.equal(Number(fr.final_write_event), Number((await q(db, `SELECT max(event_id) m FROM research.write_event`)).rows[0].m));
  await withWriter(db, async c => {
    const refused = [
      await putResult(c, fileArgs(resultObj({ a: 2 }))),
      await putEdit(c, fileArgs({ format: 'nyc-edit/1', editor: 'x', why: 'y', changes: [{ op: 'retire', tab: 'STORIES', key: 'ST900', reason: 'r' }] })),
      await call(c, 'copy_done', ['STORIES', 1]),
      await call(c, 'mirror_stop', ['STORIES', 'x']),
      await call(c, 'mirror_result', ['STORIES', '{}', 1]),
    ];
    for (const r of refused) { assert.equal(r.status, 'STOPPED', JSON.stringify(r)); assert.match(r.reason, /fenced/); }
    assert.equal((await call(c, 'unfinished_logs', [0, 20])).batches.length, 1);
    assert.equal((await call(c, 'tab_snapshot', ['STORIES'])).rows.length, 2);
    assert.equal((await call(c, 'events_since', ['STORIES'])).events.length, 2);
    assert.equal((await call(c, 'writer_health')).fence.closed, true);
    assert.equal(await call(c, 'whoami'), 'local');
    assert.equal((await call(c, 'logs_done', [first.batch_id, JSON.stringify(['A1.runlog.1', 'A1.summary.1', 'A1.files.1'])])).status, 'PASS');
  });
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.import_batch WHERE unit_id LIKE 'W%'`)).rows[0].n, 1);
});

test('nightly_run: MIRROR rows need tab, export_group, row_count, snapshot_event_id', async () => {
  const db = await freshDb9();
  await assert.rejects(q(db, `INSERT INTO research.nightly_run (tab, status, export_group, row_count) VALUES ('STORIES', 'MIRROR_OK', current_date, 1)`), /check/);
  await q(db, `INSERT INTO research.nightly_run (tab, status, export_group, row_count, snapshot_event_id) VALUES ('STORIES', 'MIRROR_OK', current_date, 1, 0)`);
});

test('test 11: 0009 up, down, up; down refused once a writer batch exists; unlisted objects unchanged', async () => {
  const db = await freshDb9({ apply9: false });
  const print = async () => (await q(db, `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) h FROM (
      SELECT p.oid::regprocedure::text || '|' || p.proowner::regrole::text || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' || md5(p.prosrc) || '|' || coalesce(p.proacl::text, '') x
        FROM pg_proc p WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace, 'core'::regnamespace)
      UNION ALL SELECT conrelid::regclass::text || '|' || conname || '|' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'research'::regnamespace
      UNION ALL SELECT c.oid::regclass::text || '|' || a.attname || '|' || format_type(a.atttypid, a.atttypmod) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
        WHERE c.relnamespace = 'research'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
      UNION ALL SELECT c.oid::regclass::text || '|' || coalesce(c.relacl::text, '') FROM pg_class c WHERE c.relnamespace IN ('research'::regnamespace, 'api'::regnamespace)
      UNION ALL SELECT rolname FROM pg_roles WHERE rolname LIKE 'nyc%'
      UNION ALL SELECT tab || '|' || array_to_string(headers, ',') FROM research.tab_schema) s`)).rows[0].h;
  const before = await print();
  await applyFile(db, M9);
  assert.notEqual(await print(), before);
  await applyFile(db, M9_DOWN);
  assert.equal(await print(), before, 'down restores every object exactly');
  await applyFile(db, M9);
  await q(db, `UPDATE research.tab_schema SET owner = 'writer' WHERE tab IN ('STORIES','STORY_TEXT')`);
  await q(db, HOOK_SQL);
  assert.equal((await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1 }))))).status, 'PASS');
  await assert.rejects(applyFile(db, M9_DOWN), /writer batch exists/);
});

test('db/smoke/0009_smoke.sql passes right after 0009; env_guard refuses a mismatch', async () => {
  const fs = await import('node:fs');
  const db = await freshDb9({ writer: false });
  const smoke = fs.readFileSync(new URL('../../smoke/0009_smoke.sql', import.meta.url), 'utf8');
  const r = await q(db, smoke);
  assert.equal(r.at(-1).rows[0].result, 'ALL PASS');
  const guard = fs.readFileSync(new URL('../../guard/env_guard.sql', import.meta.url), 'utf8');
  await assert.rejects(q(db, guard.replaceAll('__TARGET__', 'production')), /environment guard/);
  const p = await freshDb9({ env: 'production', writer: false });
  await q(p, guard.replaceAll('__TARGET__', 'production'));
  await assert.rejects(q(p, guard.replaceAll('__TARGET__', 'rehearsal')), /environment guard/);
});

// Review 1 findings 1, 2, 6: built and run by a non-superuser CREATEROLE owner, like Neon's neondb_owner
test('non-superuser owner (like Neon): 0009 up, smoke, owner reads, fence, down', async () => {
  const fs = await import('node:fs');
  const { readMigration, BASE, M6, M7, M8 } = await import('../0006/helpers.mjs');
  const DB = `own9_${process.pid}`;
  await cleanup();   // earlier test databases hold objects of the server-wide roles
  await q('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  for (const r of ['nyc_writer', 'nyc_wdoor', 'nyc_reader', 'nyc_loader', 'nyc_door', 'importer']) await q('postgres', `DROP ROLE IF EXISTS ${r}`);
  await q('postgres', `DO $$BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owner47') THEN CREATE ROLE owner47 LOGIN CREATEROLE; END IF; END$$`);
  await q('postgres', `CREATE DATABASE ${DB} OWNER owner47`);
  try {
    await q(DB, `CREATE EXTENSION IF NOT EXISTS postgis`);
    for (const f of [...BASE, M6, M7, M8]) await q(DB, readMigration(f), [], 'owner47');
    await q(DB, markSql('local'), [], 'owner47');   // amendment 3 R1: the marker is written by the owner of research
    await q(DB, readMigration(M9), [], 'owner47');
    const smoke = fs.readFileSync(new URL('../../smoke/0009_smoke.sql', import.meta.url), 'utf8');
    assert.equal((await q(DB, smoke, [], 'owner47')).at(-1).rows[0].result, 'ALL PASS');
    assert.equal((await q(DB, `SELECT research.copy_fresh() x`, [], 'owner47')).rows[0].x, true);
    await q(DB, `SELECT count(*) FROM research.live_story_rows`, [], 'owner47');
    await q(DB, readMigration(M9_DOWN), [], 'owner47');
    await q(DB, readMigration(M9), [], 'owner47');
    assert.equal((await q(DB, `SELECT research.close_writer_fence('drill') r`, [], 'owner47')).rows[0].r.closed, true);
    await q(DB, HOOK_SQL, [], 'owner47');   // Copilot review: the test hook loads as a non-superuser owner too
  } finally {
    await q('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  }
});

// Review 1 finding 3: the duplicate checks need a fresh snapshot after the lock, so only READ COMMITTED is accepted
test('a writer call under REPEATABLE READ is STOPPED, nothing stored', async () => {
  const db = await freshDb9({ hook: true });
  const c = await writer(db);
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const r = await putResult(c, fileArgs(resultObj({ a: 1 })));
    assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /read committed/);
    await c.query('COMMIT');
  } finally { await c.end(); }
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.import_batch WHERE unit_id LIKE 'WR-%'`)).rows[0].n, 0);
});

// Review 1 finding 4: a statement timeout is a cancel and is never caught: no batch, no writer_log row
test('statement timeout during put_result: error to the caller, nothing stored, no writer_log row', async () => {
  const db = await freshDb9({ hook: true });
  const c = await writer(db, { timeout: '1s' });
  try {
    await c.query(`SET test.hook_mode = 'sleep2'`);
    await assert.rejects(putResult(c, fileArgs(resultObj({ a: 1 }))), e => e.code === '57014');
  } finally { await c.end(); }
  const n = (await q(db, `SELECT (SELECT count(*) FROM research.import_batch WHERE unit_id LIKE 'WR-%')::int b,
    (SELECT count(*) FROM research.writer_log)::int l`)).rows[0];
  assert.deepEqual(n, { b: 0, l: 0 });
});

// PR 3 (part 1 section 3): the pull's view of writer-owned tabs. Owned by the schema owner like the 0008 views,
// SELECT for nyc_reader only, nothing for PUBLIC or any other role; values from one read.
test('PR 3: research.writer_tab_pull: owner, grants, and what it shows', async () => {
  const db = await freshDb9({ hook: true });
  const own = (await q(db, `SELECT c.relowner::regrole::text o, n.nspowner::regrole::text s FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.oid = 'research.writer_tab_pull'::regclass`)).rows[0];
  assert.equal(own.o, own.s, 'owned by the schema owner');
  for (const [role, want] of [['nyc_reader', true], ['nyc_door', false], ['nyc_loader', false], ['nyc_writer', false], ['nyc_wdoor', false], ['importer', false], ['public', false]]) {
    assert.equal((await q(db, `SELECT has_table_privilege($1, 'research.writer_tab_pull', 'SELECT') x`, [role])).rows[0].x, want, role);
  }
  // review 7: everything nyc_reader can read in research and api, as one complete list
  const reads = (await q(db, `SELECT c.relname FROM pg_class c WHERE c.relnamespace IN ('research'::regnamespace, 'api'::regnamespace)
     AND c.relkind IN ('r','v','m','S','p') AND has_table_privilege('nyc_reader', c.oid, 'SELECT') ORDER BY 1`)).rows.map(r => r.relname);
  assert.deepEqual(reads, ['raw_header', 'raw_last_copy', 'raw_row', 'raw_tab_batch', 'writer_tab_pull']);
  const empty = (await q(db, `SELECT tab, write_event_id::text e, row_count::int n, keyset_sha256 k FROM research.writer_tab_pull ORDER BY tab`)).rows;
  const shaEmpty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.deepEqual(empty, [{ tab: 'STORIES', e: '0', n: 0, k: shaEmpty }, { tab: 'STORY_TEXT', e: '0', n: 0, k: shaEmpty }]);
  assert.equal((await withWriter(db, c => putResult(c, fileArgs(resultObj({ a: 1, n: 2 }))))).status, 'PASS');
  const v = (await q(db, `SELECT write_event_id::text e, row_count::int n, keyset_sha256 k FROM research.writer_tab_pull WHERE tab = 'STORIES'`)).rows[0];
  assert.equal(v.e, String((await q(db, `SELECT max(event_id) m FROM research.write_event WHERE tab = 'STORIES'`)).rows[0].m));
  assert.equal(v.n, 2);
  const crypto = await import('node:crypto');
  assert.equal(v.k, crypto.createHash('sha256').update('ST900\nST901', 'utf8').digest('hex'));
  // copy-owned tabs are not listed
  const cdb = await freshDb9({ writer: false });
  assert.deepEqual((await q(cdb, `SELECT tab FROM research.writer_tab_pull`)).rows, []);
});
