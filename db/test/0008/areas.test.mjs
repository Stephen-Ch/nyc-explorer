// Plan 60 (All-eras data feed), migration 0008: AREAS and AREA_HOOKS join the door list (disabled), the 10-tab checks,
// four read-only views and the read-only role nyc_reader. Tests 1, 2, 3, 4, 7a, 7b, 10, 11, 12, 12a of the plan.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { requireIsolated, freshDb, cleanup, q, withLoader, putTab, tonight, recordResult, rowsFor, ago, nyDate,
  readMigration, HOST, M6_DOWN, M7, M7_DOWN, M8, M8_DOWN } from '../0006/helpers.mjs';
import { areaHeaders, areaRow, areaPayload, enableAreaTabs, asReader, NEW_TABS, OLD_TABS } from './helpers8.mjs';

before(requireIsolated);
after(cleanup);

const VIEWS = ['research.raw_header', 'research.raw_last_copy', 'research.raw_row', 'research.raw_tab_batch'];

// fingerprint of everything 0008 touches or could touch (same shape as the 0006 test 13 print, plus api and roles)
const PRINT = `SELECT jsonb_build_object(
  'functions', (SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), p.proacl::text, p.proconfig::text,
       pg_get_userbyid(p.proowner)) ORDER BY p.oid::regprocedure::text) FROM pg_proc p
       WHERE p.pronamespace IN ('research'::regnamespace,'core'::regnamespace,'api'::regnamespace) AND p.prokind = 'f'),
  'checks', (SELECT jsonb_agg(jsonb_build_array(conrelid::regclass::text, conname, pg_get_constraintdef(oid)) ORDER BY conrelid::regclass::text, conname)
       FROM pg_constraint WHERE connamespace IN ('research'::regnamespace,'core'::regnamespace)),
  'views', (SELECT jsonb_agg(jsonb_build_array(c.oid::regclass::text, md5(pg_get_viewdef(c.oid)), c.relacl::text) ORDER BY c.oid::regclass::text) FROM pg_class c
       WHERE c.relkind = 'v' AND c.relnamespace IN ('research'::regnamespace,'core'::regnamespace)),
  'triggers', (SELECT jsonb_agg(jsonb_build_array(tgrelid::regclass::text, tgname, md5(pg_get_triggerdef(oid))) ORDER BY tgrelid::regclass::text, tgname)
       FROM pg_trigger WHERE NOT tgisinternal),
  'tables', (SELECT jsonb_agg(jsonb_build_array(c.oid::regclass::text, c.relacl::text) ORDER BY c.oid::regclass::text) FROM pg_class c
       WHERE c.relkind = 'r' AND c.relnamespace IN ('research'::regnamespace,'core'::regnamespace)),
  'schemas', (SELECT jsonb_agg(jsonb_build_array(nspname, nspacl::text) ORDER BY nspname) FROM pg_namespace WHERE nspname IN ('research','core','api')),
  'tab_schema', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.tab) FROM research.tab_schema s),
  'roles', (SELECT jsonb_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname LIKE 'nyc\\_%'),
  'migrations', (SELECT jsonb_agg(version ORDER BY version) FROM core.schema_migrations)) p`;

// ---------------------------------------------------------------- test 1: up, down, up

test('1: 0008 up, down, up: down restores 0001-0007 exactly; up again is the same; 0007 down and 0006 down still run', async () => {
  const db = await freshDb({ with7: true });
  const p0 = (await q(db, PRINT)).rows[0].p;
  await q(db, readMigration(M8));
  const p1 = (await q(db, PRINT)).rows[0].p;
  await q(db, readMigration(M8_DOWN));
  const p2 = (await q(db, PRINT)).rows[0].p;
  assert.deepEqual(p2, p0, 'down restores everything');
  for (const n of ['import_batch_unit_check_0006', 'tab_row_tab_check_0006', 'tab_row_key_check_0006']) {
    assert.ok(p2.checks.some(c => c[1] === n), `${n} exists after down`);
  }
  await q(db, readMigration(M8));
  assert.deepEqual((await q(db, PRINT)).rows[0].p, p1, 'up again gives the same result');
  // what up changed: only the four replaced checks and guard, the new rows, views, role and the tonight() grant
  const fn0 = new Map(p0.functions.map(f => [f[0], f]));
  for (const f of p1.functions) {
    if (f[0] === 'research.door_guard()') continue;
    if (f[0] === 'api.tonight()') { assert.deepEqual([f[0], f[1], f[3], f[4]], [fn0.get(f[0])[0], fn0.get(f[0])[1], fn0.get(f[0])[3], fn0.get(f[0])[4]]); continue; }
    assert.deepEqual(f, fn0.get(f[0]), `function changed: ${f[0]}`);
  }
  const changed = new Set(['import_batch_unit_check_0006', 'tab_row_tab_check_0006', 'tab_row_key_check_0006',
    'import_batch_unit_check_0008', 'tab_row_tab_check_0008', 'tab_row_key_check_0008']);
  assert.deepEqual(p1.checks.filter(c => !changed.has(c[1])), p0.checks.filter(c => !changed.has(c[1])));
  assert.deepEqual(p1.views.map(v => v[0]).filter(v => !VIEWS.includes(v)), p0.views.map(v => v[0]));
  assert.deepEqual(p1.triggers, p0.triggers);
  assert.deepEqual(p1.tables, p0.tables, 'no table rights change');
  assert.deepEqual(p1.tab_schema.filter(s => !NEW_TABS.includes(s.tab)), p0.tab_schema);
  for (const s of p1.tab_schema.filter(s => NEW_TABS.includes(s.tab))) assert.equal(s.enabled, false, `${s.tab} inserted disabled`);
  // back down twice more: 0007 down and 0006 down still run after 0008 down
  await q(db, readMigration(M8_DOWN));
  await q(db, readMigration(M7_DOWN));
  await q(db, readMigration(M6_DOWN));
  assert.equal((await q(db, `SELECT count(*)::int n FROM pg_roles WHERE rolname LIKE 'nyc\\_%'`)).rows[0].n, 0);
});

test('1: 0008 refuses without 0007, twice, or with nyc_reader already made; its headers are unique and none blank', async () => {
  const db = await freshDb();
  await assert.rejects(q(db, readMigration(M8)), /0007 not applied/);
  await q(db, readMigration(M7));
  await q('postgres', `CREATE ROLE nyc_reader NOLOGIN`);
  await assert.rejects(q(db, readMigration(M8)), /nyc_reader already exists/);
  await q('postgres', `DROP ROLE nyc_reader`);
  await q(db, readMigration(M8));
  await assert.rejects(q(db, readMigration(M8)), /0008 already applied/);
  const rows = (await q(db, `SELECT tab, headers, key_strategy, key_col1, key_col2 FROM research.tab_schema WHERE tab IN ('AREAS','AREA_HOOKS') ORDER BY tab`)).rows;
  assert.deepEqual(rows.map(r => r.tab), ['AREAS', 'AREA_HOOKS']);
  for (const r of rows) {
    assert.deepEqual(r.headers, areaHeaders(r.tab), r.tab);
    assert.equal(new Set(r.headers).size, r.headers.length, `${r.tab} headers unique`);
    assert.ok(r.headers.every(h => h.trim() !== ''), `${r.tab} no blank header`);
    assert.equal(r.key_strategy, 'id_at_run'); assert.equal(r.key_col2, 'run_id');
  }
});

test('1: 0008 down refuses once a batch of a new tab exists', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await enableAreaTabs(db);
  await withLoader(db, async c => {
    const r = await putTab(c, { group: g, tab: 'AREAS', headers: areaHeaders('AREAS'), rows: areaPayload('AREAS', [areaRow('AREAS', 1)]), utc: ago(30) });
    assert.equal(r.status, 'PASS', JSON.stringify(r));
  });
  await assert.rejects(q(db, readMigration(M8_DOWN)), /batch of AREAS or AREA_HOOKS exists/);
});

test('1: 0008 up and down as a non-superuser CREATEROLE owner (like Neon neondb_owner); the owner keeps ADMIN on nyc_reader', async () => {
  await cleanup();
  await q('postgres', `DROP ROLE IF EXISTS owner60`).catch(() => {});
  await q('postgres', `DO $$BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN CREATE ROLE anonymous NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END$$`);
  await q('postgres', `CREATE ROLE owner60 LOGIN CREATEROLE`);
  const name = `door_t_owner8_${process.pid}`;
  await q('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await q('postgres', `CREATE DATABASE ${name} OWNER owner60`);
  try {
    // extensions need a superuser (Neon pre-installs them); then everything else as owner60
    await q(name, `CREATE EXTENSION postgis; CREATE EXTENSION btree_gist; CREATE EXTENSION pg_trgm;`);
    await q('postgres', `GRANT authenticator TO owner60 WITH ADMIN OPTION`).catch(() => {});
    for (const f of ['0001_init.sql', '0002_before_import.sql', '0003_research_import.sql', '0004_importer_role.sql', '0005_import_build_40.sql',
      '0006_nightly_api.sql', M7, M8]) await q(name, readMigration(f), [], 'owner60');
    const m = (await q(name, `SELECT admin_option, inherit_option, set_option FROM pg_auth_members
        WHERE roleid = 'nyc_reader'::regrole AND member = 'owner60'::regrole`)).rows;
    assert.deepEqual(m, [{ admin_option: true, inherit_option: false, set_option: false }], 'ADMIN only, kept from CREATE ROLE');
    await q(name, `ALTER ROLE nyc_reader LOGIN; ALTER ROLE nyc_reader NOLOGIN;`, [], 'owner60');   // test 12: the runner can still alter it
    // no temporary nyc_door membership left
    assert.deepEqual((await q(name, `SELECT admin_option, inherit_option, set_option FROM pg_auth_members
        WHERE roleid = 'nyc_door'::regrole AND member = 'owner60'::regrole`)).rows, [{ admin_option: true, inherit_option: false, set_option: false }]);
    await q(name, readMigration(M8_DOWN), [], 'owner60');
    assert.equal((await q(name, `SELECT count(*)::int n FROM pg_roles WHERE rolname = 'nyc_reader'`)).rows[0].n, 0);
  } finally {
    await q('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
    for (const r of ['nyc_reader', 'nyc_loader', 'nyc_door', 'importer', 'owner60']) await q('postgres', `DROP ROLE IF EXISTS ${r}`).catch(() => {});
  }
});

// ---------------------------------------------------------------- tests 2, 3, 4: the new tabs through the door

test('2: put_tab imports AREAS and AREA_HOOKS (several rows per id, one id in two eras); disabled tabs are refused', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  const areas = [areaRow('AREAS', 1), areaRow('AREAS', 1, { run: 'plan48B-B3a-20261119-a1', checked: '2026-11-19T23:50:00Z' }),
    areaRow('AREAS', 2), areaRow('AREAS', 2, { run: 'plan48EE-E5-20261120-a1', era: '1767', checked: '2026-11-20T16:10:00Z' })];
  const hooks = [areaRow('AREA_HOOKS', 1, { extra: { source_file__urls: '["https://archive.org/download/x"]', link__urls: '["https://archive.org/details/x"]' } }),
    areaRow('AREA_HOOKS', 1, { run: 'plan48L1-L5-20261129', checked: '2026-11-29T12:00:00Z' }), areaRow('AREA_HOOKS', 3, { era: 'lenape-homeland' })];
  await withLoader(db, async c => {
    const off = await putTab(c, { group: g, tab: 'AREAS', headers: areaHeaders('AREAS'), rows: areaPayload('AREAS', areas), utc: ago(40) });
    assert.equal(off.status, 'STOPPED'); assert.match(off.reason, /AREAS is disabled/);
  });
  await enableAreaTabs(db);
  await withLoader(db, async c => {
    const a = await putTab(c, { group: g, tab: 'AREAS', headers: areaHeaders('AREAS'), rows: areaPayload('AREAS', areas), utc: ago(30) });
    assert.equal(a.status, 'PASS', JSON.stringify(a)); assert.equal(a.counts.tab_rows, 4);
    const h = await putTab(c, { group: g, tab: 'AREA_HOOKS', headers: areaHeaders('AREA_HOOKS'), rows: areaPayload('AREA_HOOKS', hooks), utc: ago(30) });
    assert.equal(h.status, 'PASS', JSON.stringify(h)); assert.equal(h.counts.tab_rows, 3);
  });
  const keys = (await q(db, `SELECT tab, row_key FROM research.tab_row WHERE live AND tab IN ('AREAS','AREA_HOOKS') ORDER BY tab, row_key COLLATE "C"`)).rows;
  assert.deepEqual(keys.map(k => `${k.tab}:${k.row_key}`), ['AREAS:AR0001@plan48B-B2-20261119-a1', 'AREAS:AR0001@plan48B-B3a-20261119-a1',
    'AREAS:AR0002@plan48B-B2-20261119-a1', 'AREAS:AR0002@plan48EE-E5-20261120-a1',
    'AREA_HOOKS:AH0001@plan48B-B2-20261119-a1', 'AREA_HOOKS:AH0001@plan48L1-L5-20261129', 'AREA_HOOKS:AH0003@plan48B-B2-20261119-a1']);
  // a key that breaks the pattern stops
  await withLoader(db, async c => {
    const bad = await putTab(c, { group: g, tab: 'AREAS', headers: areaHeaders('AREAS'), utc: ago(20),
      rows: areaPayload('AREAS', [...areas, areaRow('AREAS', 9, { run: 'bad run id' })]) });
    assert.equal(bad.status, 'STOPPED'); assert.match(bad.reason, /key pattern/);
  });
});

test('3: two nights of AREA_HOOKS: a removed id@run_id stops without approval and imports with one', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await enableAreaTabs(db);
  const n1 = [areaRow('AREA_HOOKS', 1), areaRow('AREA_HOOKS', 2), areaRow('AREA_HOOKS', 2, { run: 'plan48EE-E6-20261120-a1' })];
  const n2 = [n1[0], n1[2]];
  let batch;
  await withLoader(db, async c => {
    const r1 = await putTab(c, { group: g, tab: 'AREA_HOOKS', headers: areaHeaders('AREA_HOOKS'), rows: areaPayload('AREA_HOOKS', n1), utc: ago(60) });
    assert.equal(r1.status, 'PASS'); batch = r1.counts.batch_id;
    const r2 = await putTab(c, { group: g, tab: 'AREA_HOOKS', headers: areaHeaders('AREA_HOOKS'), rows: areaPayload('AREA_HOOKS', n2), utc: ago(50) });
    assert.equal(r2.status, 'STOPPED'); assert.match(r2.reason, /removed keys without approval: AH0002@plan48B-B2-20261119-a1/);
  });
  await q(db, `INSERT INTO research.removal_approval (city_id, tab, row_key, live_batch_id) VALUES ('nyc','AREA_HOOKS','AH0002@plan48B-B2-20261119-a1',$1)`, [batch]);
  await withLoader(db, async c => {
    const r3 = await putTab(c, { group: g, tab: 'AREA_HOOKS', headers: areaHeaders('AREA_HOOKS'), rows: areaPayload('AREA_HOOKS', n2), utc: ago(40) });
    assert.equal(r3.status, 'PASS', JSON.stringify(r3)); assert.equal(r3.counts.removed, 1);
  });
});

test('4: door_guard refuses an importer batch for AREAS and AREA_HOOKS; the old tabs stay refused too', async () => {
  const db = await freshDb({ with8: true });
  await q(db, `ALTER ROLE importer LOGIN`);
  for (const t of [...OLD_TABS, ...NEW_TABS]) {
    await assert.rejects(q(db, `SELECT research.begin_import('nyc', $1, '{}', NULL)`, [`TAB-${t}`], 'importer'), /door/, t);
  }
  await q(db, `ALTER ROLE importer NOLOGIN`);
});

// ---------------------------------------------------------------- 7a: raw_last_copy agrees with tonight()

test('7a: raw_last_copy agrees with tonight() on every case (PASS, PASS then ALREADY, STOPPED after good, NOTHING_NEW, UNDONE, FAIL, WAIT, MISSING)', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await enableAreaTabs(db);
  let peopleBatch;
  await withLoader(db, async c => {
    assert.equal((await putTab(c, { group: g, tab: 'STORIES', rows: rowsFor('STORIES', 2), utc: ago(30) })).status, 'PASS');
    const same = ago(30);
    const d = await putTab(c, { group: g, tab: 'DELIGHTS', rows: rowsFor('DELIGHTS', 2), utc: same, copy: 'copy-same' });
    assert.equal(d.status, 'PASS');
    assert.equal((await putTab(c, { group: g, tab: 'DELIGHTS', rows: rowsFor('DELIGHTS', 2), utc: same, copy: 'copy-same' })).status, 'ALREADY');
    assert.equal((await putTab(c, { group: g, tab: 'INDEX', rows: rowsFor('INDEX', 2), utc: ago(30) })).status, 'PASS');
    assert.equal((await putTab(c, { group: g, tab: 'INDEX', rows: rowsFor('INDEX', 1), utc: ago(20) })).status, 'STOPPED');
    assert.equal((await putTab(c, { group: g, tab: 'STORY_TEXT', rows: rowsFor('STORY_TEXT', 2), utc: ago(30) })).status, 'PASS');
    assert.equal((await putTab(c, { group: g, tab: 'STORY_TEXT', rows: rowsFor('STORY_TEXT', 2), utc: ago(20) })).status, 'NOTHING_NEW');
    const p = await putTab(c, { group: g, tab: 'PEOPLE', rows: rowsFor('PEOPLE', 2), utc: ago(30) });
    assert.equal(p.status, 'PASS'); peopleBatch = p.counts.batch_id;
    await recordResult(c, g, [{ tab: 'PLACE_HOOKS', status: 'FAIL', message: 'http 500' }, { tab: 'NUMBER_MAP', status: 'WAIT', message: 'later' }]);
    assert.equal((await putTab(c, { group: g, tab: 'AREAS', headers: areaHeaders('AREAS'), rows: areaPayload('AREAS', [areaRow('AREAS', 1)]), utc: ago(30) })).status, 'PASS');
    assert.equal((await putTab(c, { group: g, tab: 'AREA_HOOKS', headers: areaHeaders('AREA_HOOKS'), rows: areaPayload('AREA_HOOKS', [areaRow('AREA_HOOKS', 1)]), utc: ago(30) })).status, 'PASS');
  });
  await q(db, `SELECT research.undo_import($1)`, [peopleBatch]);
  const t = (await q(db, `SELECT api.tonight() t`)).rows[0].t;
  const v = (await q(db, `SELECT * FROM research.raw_last_copy ORDER BY tab`)).rows;
  // review m4: with no ORDER BY the view gives tonight()'s order, and says so in tonight_order
  const plain = (await q(db, `SELECT tab, tonight_order FROM research.raw_last_copy`)).rows;
  assert.deepEqual(plain.map(r => r.tab), t.tabs.map(x => x.tab));
  assert.deepEqual(plain.map(r => Number(r.tonight_order)), t.tabs.map((x, i) => i + 1));
  assert.deepEqual(v.map(r => r.tab), t.tabs.map(x => x.tab), 'one row per enabled tab, nothing else');
  const want = { STORIES: 'PASS', DELIGHTS: 'ALREADY', INDEX: 'STOPPED', STORY_TEXT: 'NOTHING_NEW', PEOPLE: 'UNDONE', PLACE_HOOKS: 'FAIL',
    NUMBER_MAP: 'WAIT', NAME_LINKS: 'MISSING', AREAS: 'PASS', AREA_HOOKS: 'PASS' };
  for (const x of t.tabs) {
    const r = v.find(y => y.tab === x.tab);
    assert.equal(r.status, x.status, x.tab); assert.equal(r.status, want[x.tab], x.tab);
    assert.equal(r.copy_id, x.copy_id ?? null, `${x.tab} copy_id`);
    if (x.copy_id) {
      // the good row tonight() used: newest by copy_utc, then run_row_id, among that night's good rows
      const n = (await q(db, `SELECT copy_id, copy_utc, row_count, keyset_sha256, base_batch_id FROM research.nightly_run
          WHERE tab = $1 AND export_group = $2 AND status IN ('PASS','ALREADY','NOTHING_NEW') ORDER BY copy_utc DESC, run_row_id DESC LIMIT 1`, [x.tab, g])).rows[0];
      for (const k of ['copy_id', 'row_count', 'keyset_sha256', 'base_batch_id']) assert.deepEqual(r[k], n[k], `${x.tab} ${k}`);
      assert.equal(new Date(r.copy_utc).getTime(), new Date(n.copy_utc).getTime());
    } else {
      assert.equal(r.row_count, null); assert.equal(r.base_batch_id, null);
    }
  }
  // the ALREADY row and its PASS give one row, with the PASS batch as base
  const del = v.find(r => r.tab === 'DELIGHTS');
  const passBatch = (await q(db, `SELECT batch_id FROM research.nightly_run WHERE tab='DELIGHTS' AND status='PASS'`)).rows[0].batch_id;
  assert.equal(del.base_batch_id, passBatch);
  // raw_tab_batch and raw_header
  const tb = (await q(db, `SELECT * FROM research.raw_tab_batch ORDER BY tab`)).rows;
  assert.deepEqual(tb.map(r => r.tab).sort(), [...OLD_TABS, ...NEW_TABS].sort());
  assert.equal(tb.find(r => r.tab === 'PEOPLE').newest_applied_batch_id, null, 'undone batch is not applied');
  assert.equal(tb.find(r => r.tab === 'DELIGHTS').newest_applied_batch_id, passBatch);
  const hd = (await q(db, `SELECT * FROM research.raw_header WHERE tab = 'AREA_HOOKS'`)).rows[0];
  assert.deepEqual(hd.headers, areaHeaders('AREA_HOOKS')); assert.equal(hd.schema_version, '0008');
  const rr = (await q(db, `SELECT tab, row_key FROM research.raw_row WHERE tab = 'PEOPLE'`)).rows;
  assert.equal(rr.length, 0, 'rows of an undone batch are not in raw_row');
});

// ---------------------------------------------------------------- 7b, 10, 11, 12, 12a: the reader role

test('7b: as nyc_reader (logged in, not the owner): all four views can be read', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await withLoader(db, async c => putTab(c, { group: g, tab: 'STORIES', rows: rowsFor('STORIES', 2), utc: ago(30) }));
  await asReader(db, async c => {
    assert.equal((await c.query('SELECT current_user u')).rows[0].u, 'nyc_reader');
    assert.equal((await c.query(`SELECT count(*)::int n FROM research.raw_row WHERE tab = 'STORIES'`)).rows[0].n, 2);
    assert.equal((await c.query(`SELECT count(*)::int n FROM research.raw_header`)).rows[0].n, 10);
    assert.equal((await c.query(`SELECT status FROM research.raw_last_copy WHERE tab = 'STORIES'`)).rows[0].status, 'PASS');
    assert.equal((await c.query(`SELECT count(*)::int n FROM research.raw_tab_batch`)).rows[0].n, 10);
  });
});

test('10: as nyc_reader: write, read a table, call put_tab, record_result, begin_import, undo or tonight() directly: permission denied', async () => {
  const db = await freshDb({ with8: true });
  await asReader(db, async c => {
    for (const sql of [`SELECT * FROM research.tab_row`, `SELECT * FROM research.nightly_run`, `SELECT * FROM research.tab_schema`,
      `SELECT * FROM research.import_batch`, `INSERT INTO research.nightly_run (status) VALUES ('PASS')`,
      `UPDATE research.tab_schema SET enabled = true`, `DELETE FROM research.tab_row`,
      `SELECT api.put_tab(current_date, 'x', now(), 'STORIES', 'v', '[]', '[]')`, `SELECT api.record_result(current_date, '[]', 'x')`,
      `SELECT api.tonight()`, `SELECT research.begin_import('nyc','TAB-STORIES','{}',NULL)`, `SELECT research.undo_import(1)`,
      `SELECT * FROM core.schema_migrations`, `SELECT * FROM core.city`, `CREATE TABLE research.x (a int)`, `CREATE VIEW research.y AS SELECT 1`]) {
      await assert.rejects(c.query(sql), /permission denied/, sql);
    }
  });
});

test('11: as nyc_loader, anonymous and authenticated: every view is permission denied', async () => {
  const db = await freshDb({ with8: true });
  const a = new pg.Client({ host: HOST, user: 'authenticator', database: db }); await a.connect();
  try {
    for (const role of ['nyc_loader', 'anonymous', 'authenticated']) {
      await a.query(`SET ROLE ${role}`);
      for (const v of VIEWS) await assert.rejects(a.query(`SELECT * FROM ${v}`), /permission denied/, `${role}: ${v}`);
      await a.query('RESET ROLE');
    }
    for (const v of VIEWS) await assert.rejects(a.query(`SELECT * FROM ${v}`), /permission denied/, `authenticator: ${v}`);
  } finally { await a.end(); }
});

test('12: nyc_reader login is off after 0008: refused; turning it on and off works', async () => {
  const db = await freshDb({ with8: true });
  await assert.rejects(q(db, 'SELECT 1', [], 'nyc_reader'), /not permitted to log in/);
  await q(db, `ALTER ROLE nyc_reader LOGIN`);
  assert.equal((await q(db, 'SELECT current_user u', [], 'nyc_reader')).rows[0].u, 'nyc_reader');
  await q(db, `ALTER ROLE nyc_reader NOLOGIN`);
  await assert.rejects(q(db, 'SELECT 1', [], 'nyc_reader'), /not permitted to log in/);
  assert.equal((await q(db, `SELECT rolcanlogin FROM pg_roles WHERE rolname = 'nyc_reader'`)).rows[0].rolcanlogin, false);
});

test('12a: role audit: nyc_reader is in no role and has no members; PUBLIC gains nothing; only the four views and tonight()', async () => {
  const db = await freshDb({ with7: true });
  const pub0 = (await q(db, PUBLIC_RIGHTS)).rows;
  await q(db, readMigration(M8));
  const r = (await q(db, `SELECT rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolpassword IS NULL nopw
      FROM pg_authid WHERE rolname = 'nyc_reader'`)).rows[0];
  assert.deepEqual(r, { rolsuper: false, rolinherit: false, rolcreaterole: false, rolcreatedb: false, rolcanlogin: false, rolreplication: false, rolbypassrls: false, nopw: true });
  assert.equal((await q(db, `SELECT count(*)::int n FROM pg_auth_members WHERE member = 'nyc_reader'::regrole`)).rows[0].n, 0, 'member of no role');
  const members = (await q(db, `SELECT pg_get_userbyid(member) m, admin_option FROM pg_auth_members WHERE roleid = 'nyc_reader'::regrole`)).rows;
  assert.ok(members.every(m => m.admin_option && m.m === 'postgres'), `only the runner's ADMIN (superuser here): ${JSON.stringify(members)}`);
  assert.deepEqual((await q(db, PUBLIC_RIGHTS)).rows, pub0, 'PUBLIC gains nothing');
  const tables = (await q(db, `SELECT c.oid::regclass::text t FROM pg_class c WHERE c.relkind IN ('r','v','m','p')
      AND c.relnamespace IN ('research'::regnamespace,'core'::regnamespace) AND has_table_privilege('nyc_reader', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') ORDER BY 1`)).rows.map(x => x.t);
  assert.deepEqual(tables, VIEWS);
  const ins = (await q(db, `SELECT c.oid::regclass::text t FROM pg_class c WHERE c.relnamespace = 'research'::regnamespace AND c.relkind = 'v'
      AND has_table_privilege('nyc_reader', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')`)).rows;
  assert.equal(ins.length, 0, 'views read only');
  const fns = (await q(db, `SELECT p.oid::regprocedure::text f FROM pg_proc p WHERE p.pronamespace IN ('api'::regnamespace,'research'::regnamespace)
      AND has_function_privilege('nyc_reader', p.oid, 'EXECUTE') ORDER BY 1`)).rows.map(x => x.f);
  assert.deepEqual(fns, ['api.tonight()']);
  const sch = (await q(db, `SELECT has_schema_privilege('nyc_reader','api','USAGE') api_u, has_schema_privilege('nyc_reader','research','USAGE') res_u,
      has_schema_privilege('nyc_reader','research','CREATE') res_c, has_schema_privilege('nyc_reader','core','USAGE') core_u`)).rows[0];
  assert.deepEqual(sch, { api_u: false, res_u: true, res_c: false, core_u: false });
  // the temporary nyc_door membership is gone (superuser runner: no row at all)
  assert.equal((await q(db, `SELECT count(*)::int n FROM pg_auth_members WHERE roleid = 'nyc_door'::regrole AND member = 'postgres'::regrole`)).rows[0].n, 0);
  // views are owned by the runner, not security_invoker
  const vo = (await q(db, `SELECT c.oid::regclass::text v, pg_get_userbyid(c.relowner) o, coalesce(c.reloptions::text,'') opt FROM pg_class c
      WHERE c.oid::regclass::text = ANY($1) ORDER BY 1`, [VIEWS])).rows;
  for (const x of vo) { assert.equal(x.o, 'postgres', x.v); assert.doesNotMatch(x.opt, /security_invoker/, x.v); }
});

const PUBLIC_RIGHTS = `SELECT 'table' k, c.oid::regclass::text n, c.relacl::text a FROM pg_class c
    WHERE c.relnamespace IN ('research'::regnamespace,'core'::regnamespace,'api'::regnamespace) AND c.relacl::text LIKE '%=%' AND EXISTS (SELECT 1 FROM aclexplode(c.relacl) x WHERE x.grantee = 0)
  UNION ALL SELECT 'function', p.oid::regprocedure::text, p.proacl::text FROM pg_proc p
    WHERE p.pronamespace IN ('research'::regnamespace,'core'::regnamespace,'api'::regnamespace) AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0))
  UNION ALL SELECT 'schema', n.nspname, n.nspacl::text FROM pg_namespace n
    WHERE n.nspname IN ('research','core','api') AND EXISTS (SELECT 1 FROM aclexplode(n.nspacl) x WHERE x.grantee = 0)
  ORDER BY 1, 2`;
