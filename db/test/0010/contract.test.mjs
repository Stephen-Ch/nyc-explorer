// Plan 47 stage 4 part 2 (0010): catalog, rights and the way in and out. Draft 11 tests 13 and 16; contract C9 1, 2, 9;
// contract C6 lock order (part 2 functions never take the import lock); C11 environment guard.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb9, markSql, writer, resultObj, fileArgs, putResult, HOOK_SQL } from '../0009/helpers9.mjs';
import { freshDb10, seedQueue, qa, nyUtc, plusMin, runIdAt, DAY, dec3Units, dec3Stories, q, applyFile, M10, M10_DOWN, CLOCK_SQL,
  storyResult, sendResult, qeditFile, putQueueEdit, withWr } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

const DOOR9 = ['put_result', 'put_edit', 'unfinished_logs', 'logs_done', 'events_since', 'tab_snapshot', 'copy_done',
  'mirror_stop', 'mirror_result', 'writer_health', 'whoami'];
const DOOR10 = ['next_assignment', 'put_queue_edit'];
const TABLES10 = ['queue_state', 'story_window', 'story_unit', 'story_slot', 'assignment', 'slot_log', 'prescreen_seen',
  'prescreen_skip', 'queue_event', 'queue_file', 'story_hold'];

test('C11: 0010 refuses an unmarked database and one without 0009', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await assert.rejects(applyFile(db, M10), /0009 not applied/);
  const db2 = await freshDb10({ apply10: false });
  await q(db2, `DELETE FROM research.env_marker`);
  await assert.rejects(applyFile(db2, M10), /environment marker/);
});

test('C9 1: hooks keep signature, owner nyc_wdoor, SECURITY INVOKER, only search_path; door functions owned by nyc_wdoor, DEFINER; api lists both parts only', async () => {
  const db = await freshDb10();
  const fns = (await q(db, `SELECT p.proname, p.proowner::regrole::text o, p.prosecdef d, coalesce(array_to_string(p.proconfig, ','), '') cfg,
      pg_get_function_identity_arguments(p.oid) args, pg_get_function_result(p.oid) res
    FROM pg_proc p WHERE p.pronamespace = 'research'::regnamespace AND p.proname IN ('queue_hook','queue_alarm','copy_fresh','fence_closed')`)).rows;
  const by = Object.fromEntries(fns.map(f => [f.proname, f]));
  assert.equal(by.queue_hook.args, 'batch_id bigint, assignment_id text, editor text, payload jsonb'); assert.equal(by.queue_hook.res, 'jsonb');
  assert.equal(by.queue_alarm.args, ''); assert.equal(by.queue_alarm.res, 'text');
  for (const n of ['queue_hook', 'queue_alarm']) {
    assert.equal(by[n].o, 'nyc_wdoor', n); assert.equal(by[n].d, false, n); assert.equal(by[n].cfg, 'search_path=research, pg_temp', n);
  }
  for (const n of ['copy_fresh', 'fence_closed']) assert.equal(by[n].o, 'nyc_wdoor');
  const api = (await q(db, `SELECT proname, proowner::regrole::text o, prosecdef d, coalesce(array_to_string(proconfig, ','), '') cfg FROM pg_proc WHERE pronamespace = 'api'::regnamespace`)).rows;
  assert.deepEqual(api.map(r => r.proname).sort(), ['put_tab', 'record_result', 'tonight', ...DOOR9, ...DOOR10].sort());
  for (const r of api.filter(r => DOOR10.includes(r.proname))) {
    assert.equal(r.o, 'nyc_wdoor', r.proname); assert.equal(r.d, true, r.proname); assert.match(r.cfg, /search_path=pg_catalog, research, pg_temp/);
  }
  const pub = (await q(db, `SELECT c.relname FROM pg_class c WHERE c.relnamespace IN ('research'::regnamespace, 'api'::regnamespace)
      AND (has_table_privilege('public', c.oid, 'SELECT') OR (c.relkind IN ('r','p') AND has_table_privilege('public', c.oid, 'INSERT'))) UNION ALL
    SELECT p.proname FROM pg_proc p WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace)
      AND has_function_privilege('public', p.oid, 'EXECUTE')`)).rows;
  assert.deepEqual(pub, [], 'no PUBLIC grant');
  const own = (await q(db, `SELECT c.relname, c.relowner::regrole::text o, n.nspowner::regrole::text s FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relnamespace = 'research'::regnamespace AND c.relname = ANY($1)`, [TABLES10])).rows;
  assert.equal(own.length, TABLES10.length);
  for (const r of own) assert.equal(r.o, r.s, `${r.relname} owned by the migration owner`);
});

test('16: roles: only nyc_writer runs the part 2 door; nyc_loader, nyc_reader, anonymous, authenticated refused', async () => {
  const db = await freshDb10();
  for (const role of ['nyc_writer', 'nyc_loader', 'nyc_reader', 'nyc_door', 'anonymous', 'authenticated', 'importer', 'nyc_wdoor']) {
    for (const f of DOOR10) {
      const x = (await q(db, `SELECT has_function_privilege($1, p.oid, 'EXECUTE') x FROM pg_proc p WHERE p.proname = $2 AND p.pronamespace = 'api'::regnamespace`, [role, f])).rows[0].x;
      assert.equal(x, role === 'nyc_writer' || role === 'nyc_wdoor', `${role} ${f}`);
    }
  }
  for (const role of ['nyc_loader', 'nyc_reader', 'anonymous', 'authenticated']) {
    await assert.rejects(q(db, `SET ROLE ${role}; SELECT api.next_assignment()`), /permission denied/, role);
  }
});

test('16: nyc_writer has no right on any part 2 table; nyc_wdoor has no DELETE or TRUNCATE anywhere and only SELECT on story_hold', async () => {
  const db = await freshDb10();
  for (const t of TABLES10) {
    for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
      assert.equal((await q(db, `SELECT has_table_privilege('nyc_writer', $1, $2) x`, [`research.${t}`, p])).rows[0].x, false, `writer ${p} ${t}`);
      for (const r of ['nyc_loader', 'nyc_reader', 'nyc_door', 'importer', 'anonymous', 'authenticated'])
        assert.equal((await q(db, `SELECT has_table_privilege($1, $2, $3) x`, [r, `research.${t}`, p])).rows[0].x, false, `${r} ${p} ${t}`);
    }
    for (const p of ['DELETE', 'TRUNCATE']) assert.equal((await q(db, `SELECT has_table_privilege('nyc_wdoor', $1, $2) x`, [`research.${t}`, p])).rows[0].x, false, `wdoor ${p} ${t}`);
  }
  for (const p of ['INSERT', 'UPDATE']) assert.equal((await q(db, `SELECT has_table_privilege('nyc_wdoor', 'research.story_hold', $1) x`, [p])).rows[0].x, false);
});

test('16: a token whose sub is not nyc-writer, a long time limit, or REPEATABLE READ: STOPPED, nothing written', async () => {
  const db = await freshDb10({ stories: dec3Stories() });
  await seedQueue(db, { units: dec3Units() });
  const S = await nyUtc(db, DAY, '19:45');
  for (const opts of [{ sub: 'nightly-export' }, { timeout: '30s' }, { timeout: '0' }]) {
    const r = await withWr(db, plusMin(S, -10), c => c.query('SELECT api.next_assignment() r').then(x => x.rows[0].r), opts);
    assert.equal(r.status, 'STOPPED', JSON.stringify(opts));
  }
  const r = await withWr(db, plusMin(S, -10), async c => {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ'); const x = (await c.query('SELECT api.next_assignment() r')).rows[0].r; await c.query('COMMIT'); return x;
  });
  assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /read committed/);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.assignment`)).rows[0].n, 0);
  const e = await withWr(db, null, c => putQueueEdit(c, qeditFile([{ op: 'setting', key: 'round_cap', old: '88', new: '90' }])), { sub: 'x' });
  assert.equal(e.status, 'STOPPED');
});

test('C6: no part 2 function takes the import lock (lock order: import lock, then queue lock)', async () => {
  const db = await freshDb10();
  const bad = (await q(db, `SELECT p.oid::regprocedure::text f FROM pg_proc p
     WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace) AND p.prosrc LIKE '%research.import%'
       AND (p.proname IN ('next_assignment','put_queue_edit','queue_hook','queue_alarm') OR p.proname LIKE 'queue\\_%' OR p.proname LIKE 'q\\_%'
            OR p.proname LIKE 'story\\_hold%' OR p.proname LIKE 'prescreen\\_%' OR p.proname LIKE 'unit\\_%')`)).rows;
  assert.deepEqual(bad, []);
});

test('C9 2 is replaced: with 0010 the hook is real (a story result for an unknown assignment is STOPPED, nothing stored)', async () => {
  const db = await freshDb10();
  const r = await withWr(db, null, c => putResult(c, fileArgs(resultObj({ a: 1 }))));
  assert.equal(r.status, 'STOPPED'); assert.match(r.reason, /unknown assignment/);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.import_batch WHERE unit_id LIKE 'WR-%'`)).rows[0].n, 0);
});

test('13: 0010 up, down, up; after down the stubs and close_writer_fence are back exactly (0009 fingerprints); down refused once an assignment exists', async () => {
  const db = await freshDb10({ apply10: false });
  const print = async () => (await q(db, `SELECT md5(string_agg(x, E'\\n' ORDER BY x)) h FROM (
      SELECT p.oid::regprocedure::text || '|' || p.proowner::regrole::text || '|' || p.prosecdef || '|' || coalesce(array_to_string(p.proconfig, ','), '') || '|' || md5(p.prosrc) || '|' || coalesce(p.proacl::text, '') || '|' || p.provolatile::text x
        FROM pg_proc p WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace, 'core'::regnamespace)
      UNION ALL SELECT conrelid::regclass::text || '|' || conname || '|' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'research'::regnamespace
      UNION ALL SELECT c.oid::regclass::text || '|' || a.attname || '|' || format_type(a.atttypid, a.atttypmod) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
        WHERE c.relnamespace = 'research'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
      UNION ALL SELECT c.oid::regclass::text || '|' || c.relowner::regrole::text || '|' || coalesce(c.relacl::text, '') FROM pg_class c WHERE c.relnamespace IN ('research'::regnamespace, 'api'::regnamespace)
      UNION ALL SELECT tgrelid::regclass::text || '|' || tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'research'::regnamespace)
      UNION ALL SELECT rolname FROM pg_roles WHERE rolname LIKE 'nyc%'
      UNION ALL SELECT r.rolname || '>' || m.rolname FROM pg_auth_members x JOIN pg_roles r ON r.oid = x.roleid JOIN pg_roles m ON m.oid = x.member WHERE r.rolname LIKE 'nyc%'
      UNION ALL SELECT version FROM core.schema_migrations) s`)).rows[0].h;
  const before = await print();
  await applyFile(db, M10);
  assert.notEqual(await print(), before);
  await applyFile(db, M10_DOWN);
  assert.equal(await print(), before, 'down restores every object exactly');
  await applyFile(db, M10);
  await q(db, CLOCK_SQL);
  await seedQueue(db, { units: dec3Units() });
  await applyFile(db, M10_DOWN);   // a loaded queue with no assignment may still go down
  await applyFile(db, M10);
  await q(db, CLOCK_SQL);
  await seedQueue(db, { units: dec3Units() });
  await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  await assert.rejects(applyFile(db, M10_DOWN), /assignment exists/);
});

test('non-superuser owner (like Neon): 0010 up, the test clock, a hand-out, the fence, down', async () => {
  const { readMigration, BASE, M6, M7, M7A, M8 } = await import('../0006/helpers.mjs');
  const DB = `own10_${process.pid}`;
  await cleanup();
  await q('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  for (const r of ['nyc_writer', 'nyc_wdoor', 'nyc_reader', 'nyc_loader', 'nyc_door', 'importer']) await q('postgres', `DROP ROLE IF EXISTS ${r}`);
  await q('postgres', `DO $$BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owner47') THEN CREATE ROLE owner47 LOGIN CREATEROLE; END IF; END$$`);
  await q('postgres', `CREATE DATABASE ${DB} OWNER owner47`);
  try {
    await q(DB, `CREATE EXTENSION IF NOT EXISTS postgis`);
    for (const f of [...BASE, M6, M7, M7A, M8]) await q(DB, readMigration(f), [], 'owner47');
    await q(DB, markSql('local'), [], 'owner47');
    await q(DB, readMigration('0009_writers.sql'), [], 'owner47');
    await q(DB, `BEGIN; SELECT pg_advisory_xact_lock(hashtext('research.import')); UPDATE research.tab_schema SET owner = 'writer' WHERE tab IN ('STORIES','STORY_TEXT'); COMMIT;`, [], 'owner47');
    await q(DB, readMigration(M10), [], 'owner47');
    await q(DB, CLOCK_SQL, [], 'owner47');
    await q(DB, `SELECT set_config('nyc.queue_source','load',false), set_config('nyc.queue_editor','t',false);
      INSERT INTO research.story_unit (unit_id, zone, year, sheet_order, status) VALUES ('ST-MN12-1852','MN12',1852,1,'open');
      INSERT INTO research.story_slot (local_time) VALUES ('19:45');
      INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','P5 only','test');
      UPDATE research.queue_state SET paused = false, started_utc = now(), round_cap = 88;`, [], 'owner47');
    assert.equal(await q(DB, `SELECT research.queue_alarm() a`, [], 'owner47').then(r => r.rows[0].a), '');
    const S = await nyUtc(DB, DAY, '19:45');
    const a = await qa(DB, plusMin(S, -10));
    assert.equal(a.assignment.unit.unit_id, 'ST-MN12-1852', JSON.stringify(a));
    await q(DB, `UPDATE research.assignment SET state = 'cancelled', closed_utc = now()`, [], 'owner47');
    assert.equal((await q(DB, `SELECT research.close_writer_fence('drill') r`, [], 'owner47')).rows[0].r.closed, true);
    await q(DB, `DELETE FROM research.assignment`, [], 'owner47');
    await q(DB, readMigration(M10_DOWN), [], 'owner47');
  } finally {
    await q('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  }
});

test('db/smoke/0010_smoke.sql passes right after 0010', async () => {
  const fs = await import('node:fs');
  const db = await freshDb10({ clock: false });
  const smoke = fs.readFileSync(new URL('../../smoke/0010_smoke.sql', import.meta.url), 'utf8');
  const r = await q(db, smoke);
  assert.equal(r.at(-1).rows[0].result, 'ALL PASS');
});

test('the test clock refuses a database not marked local', async () => {
  const db = await freshDb9({ env: 'rehearsal' });
  await applyFile(db, M10);
  await assert.rejects(q(db, CLOCK_SQL), /not local/);
});
