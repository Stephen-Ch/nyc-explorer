// Plan 47 stage 4 amendment 3 (plans/plan-47-stage4-amendment3-env-marker-draft4.md): the environment marker is a
// one-row table tied to neon.branch_id, read through research.env_now(). Done-proof A1, A3 (catalog), A4 local, A5,
// review 1 M1/R1, ChatGPT 3-4 (one statement, the inverse). Locally neon.branch_id is a placeholder the superuser sets
// per database, so these tests prove the comparison logic only; the rehearsal proves Neon's own lock-down (A1 cover).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import {
  freshDb9, markEnv, markSql, unmarkSql, guardSql, setBranch, envNow, q, applyFile, M9, M9_DOWN, HOOK_SQL, HOST, SUPER,
  PROD_BRANCH, FAKE_BRANCH,
} from './helpers9.mjs';

requireIsolated();
after(cleanup);

// every object in research and api with its kind, owner and ACL, plus every column ACL: equal before and after = unchanged
async function catalog(db) {
  return (await q(db, `SELECT
    (SELECT string_agg(c.relname || ':' || c.relkind::text || ':' || c.relowner::regrole::text || ':' || coalesce(c.relacl::text, ''), ',' ORDER BY c.relname)
       FROM pg_class c WHERE c.relnamespace IN ('research'::regnamespace, 'api'::regnamespace)) || '|' ||
    (SELECT string_agg(p.oid::regprocedure::text || ':' || p.proowner::regrole::text || ':' || coalesce(p.proacl::text, '') || ':' || md5(p.prosrc), ','
       ORDER BY p.oid::regprocedure::text) FROM pg_proc p WHERE p.pronamespace IN ('research'::regnamespace, 'api'::regnamespace)) || '|' ||
    coalesce((SELECT string_agg(c.relname || '.' || a.attname || ':' || a.attacl::text, ',' ORDER BY c.relname, a.attname)
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid WHERE c.relnamespace = 'research'::regnamespace AND a.attacl IS NOT NULL), '') AS fp`)).rows[0].fp;
}
const counts = async db => (await q(db, `SELECT (SELECT count(*) FROM research.import_batch)::int b, (SELECT count(*) FROM research.tab_row)::int r`)).rows[0];

// The three owner entry points that must refuse an unmarked or wrongly marked database before any write
async function refusesBefore9(db, why) {
  const before = await catalog(db);
  await assert.rejects(applyFile(db, M9), /environment marker/, `0009 ${why}`);
  await assert.rejects(q(db, guardSql('rehearsal')), /environment guard/, `guard rehearsal ${why}`);
  await assert.rejects(q(db, guardSql('production')), /environment guard/, `guard production ${why}`);
  assert.equal(await catalog(db), before, `nothing changed ${why}`);
}

test('A1: no marker at all (no table, no function): env_guard and 0009 refuse, nothing changes', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await refusesBefore9(db, 'unmarked');
});

test('A1: marked rehearsal on its own branch reads rehearsal; wrong env refused by the production guard', async () => {
  const db = await freshDb9({ env: 'rehearsal', apply9: false });
  assert.equal(await envNow(db), 'rehearsal');
  await q(db, guardSql('rehearsal'));
  await assert.rejects(q(db, guardSql('production')), /this database is rehearsal, the script targets production/);
});

test('A1 copied row: stored branch id differs from the live one: unmarked; guards, 0009 and the test hook refuse', async () => {
  const db = await freshDb9({ env: 'rehearsal', apply9: false });
  await setBranch(db, 'br-a-child-of-rehearsal');
  assert.equal(await envNow(db), 'unmarked');
  await refusesBefore9(db, 'copied row');
  // with 0009 in place (marked first), a later copy refuses the test hook too
  const d2 = await freshDb9({ env: 'rehearsal' });
  await setBranch(d2, 'br-a-child-of-rehearsal');
  const before = await catalog(d2);
  await assert.rejects(q(d2, HOOK_SQL), /not local or rehearsal/);
  assert.equal(await catalog(d2), before);
});

test('A1: a local row while a branch id is present is unmarked; a set-then-reset placeholder still counts as empty', async () => {
  const db = await freshDb9({ env: 'local', apply9: false });
  assert.equal(await envNow(db), 'local');
  await setBranch(db, 'br-something');
  assert.equal(await envNow(db), 'unmarked');
  await refusesBefore9(db, 'local row on a branch');
  await setBranch(db, null);
  const c = new pg.Client({ host: HOST, user: SUPER, database: db });
  await c.connect();
  try {
    await c.query(`SET neon.branch_id = 'br-x'`);
    assert.equal((await c.query(`SELECT research.env_now() e`)).rows[0].e, 'unmarked');
    await c.query(`RESET neon.branch_id`);
    assert.equal((await c.query(`SELECT current_setting('neon.branch_id', true) s`)).rows[0].s, '');
    assert.equal((await c.query(`SELECT research.env_now() e`)).rows[0].e, 'local');
  } finally { await c.end(); }
});

test('A1: table present but no row: unmarked', async () => {
  const db = await freshDb9({ env: 'local', apply9: false });
  await q(db, `DELETE FROM research.env_marker`);
  assert.equal(await envNow(db), 'unmarked');
  await refusesBefore9(db, 'no row');
});

test('M1 name-to-branch rule: production only on the production id, nothing else on it (env_mark and env_now)', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await setBranch(db, FAKE_BRANCH);
  await assert.rejects(q(db, markSql('production', FAKE_BRANCH)), /production/);
  await setBranch(db, PROD_BRANCH);
  await assert.rejects(q(db, markSql('rehearsal', PROD_BRANCH)), /production/);
  await assert.rejects(q(db, markSql('local', '')), /branch/);
  // rows written by hand past env_mark still read unmarked
  await markEnv(db, 'production');
  assert.equal(await envNow(db), 'production');
  await q(db, `UPDATE research.env_marker SET env = 'rehearsal'`);
  assert.equal(await envNow(db), 'unmarked');
  await setBranch(db, FAKE_BRANCH);
  await q(db, `UPDATE research.env_marker SET env = 'production', branch_id = '${FAKE_BRANCH}'`);
  assert.equal(await envNow(db), 'unmarked');
});

test('env_mark refuses: a mismatched __BRANCH__, an unknown env, placeholders left in, a caller who does not own research', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await setBranch(db, FAKE_BRANCH);
  await assert.rejects(q(db, markSql('rehearsal', 'br-some-other-branch')), /branch/);
  await assert.rejects(q(db, markSql('staging', FAKE_BRANCH)), /env/);
  await assert.rejects(q(db, markSql('rehearsal', FAKE_BRANCH).replaceAll(FAKE_BRANCH, '__BRANCH__')), /branch/);
  await q('postgres', `DO $$BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'notowner9') THEN CREATE ROLE notowner9 LOGIN; END IF; END$$`);
  try {
    await assert.rejects(q(db, markSql('rehearsal', FAKE_BRANCH), [], 'notowner9'), /owner of schema research/);
  } finally { await q('postgres', `DROP ROLE notowner9`); }
  assert.equal((await q(db, `SELECT to_regclass('research.env_marker') t`)).rows[0].t, null);
});

test('one statement: a failed read-back on first install leaves no table, no function, no row', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await setBranch(db, FAKE_BRANCH);
  const before = await catalog(db);
  const drill = markSql('rehearsal', FAKE_BRANCH).replace(`v_expect text := 'rehearsal'`, `v_expect text := 'drill-wrong'`);
  assert.notEqual(drill, markSql('rehearsal', FAKE_BRANCH), 'the drill line exists');
  await assert.rejects(q(db, drill), /read-back/);
  assert.equal(await catalog(db), before);
});

test('re-mark: a copied row is re-marked for its own branch; a failed re-mark keeps the earlier row and function', async () => {
  const db = await freshDb9({ env: 'rehearsal' });
  await setBranch(db, 'br-child-0001');
  assert.equal(await envNow(db), 'unmarked');
  const rowBefore = (await q(db, `SELECT env, branch_id FROM research.env_marker`)).rows[0];
  const fpBefore = await catalog(db);
  const drill = markSql('rehearsal', 'br-child-0001').replace(`v_expect text := 'rehearsal'`, `v_expect text := 'drill-wrong'`);
  await assert.rejects(q(db, drill), /read-back/);
  assert.deepEqual((await q(db, `SELECT env, branch_id FROM research.env_marker`)).rows[0], rowBefore);
  assert.equal(await catalog(db), fpBefore, 'function, grants and table unchanged');
  await q(db, markSql('rehearsal', 'br-child-0001'));
  assert.equal(await envNow(db), 'rehearsal');
  assert.equal(await catalog(db), fpBefore, 're-mark keeps the 0009 grant on env_now');
});

test('A4 local: after marking, only the owner has any right on the marker table, its columns and env_now()', async () => {
  const db = await freshDb9({ env: 'local', apply9: false });
  const bad = await privileged(db);
  assert.deepEqual(bad, [], 'no role but the owner (and superusers) has a right');
  const t = (await q(db, `SELECT c.relowner::regrole::text o, (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') so,
      p.proowner::regrole::text fo, p.prosecdef d, array_to_string(p.proconfig, ',') cfg, p.provolatile v
    FROM pg_class c, pg_proc p WHERE c.oid = 'research.env_marker'::regclass AND p.oid = 'research.env_now()'::regprocedure`)).rows[0];
  assert.equal(t.o, t.so); assert.equal(t.fo, t.so); assert.equal(t.d, true); assert.equal(t.cfg, 'search_path=pg_catalog, research, pg_temp'); assert.equal(t.v, 's');
  assert.equal((await q(db, `SELECT count(*)::int n FROM pg_default_acl WHERE defaclnamespace = 'research'::regnamespace`)).rows[0].n, 0);
});

test('A4 local after 0009: nyc_wdoor alone may run env_now(); the row stays owner-only; down revokes it', async () => {
  const db = await freshDb9({ env: 'local', writer: false });
  assert.deepEqual(await privileged(db), ['nyc_wdoor EXECUTE env_now']);
  const r = (await q(db, `SELECT has_schema_privilege('nyc_wdoor', 'research', 'USAGE') u, has_schema_privilege('nyc_wdoor', 'research', 'CREATE') c`)).rows[0];
  assert.equal(r.u, true); assert.equal(r.c, false);
  // 0009 down revokes the grant and leaves the marker
  await applyFile(db, M9_DOWN);
  assert.deepEqual(await privileged(db), []);
  assert.equal(await envNow(db), 'local');
});

// roles (not pg_*, not superusers, not the owner of research) with any right on the marker table, its columns or env_now()
async function privileged(db) {
  return (await q(db, `WITH r AS (SELECT oid, rolname FROM pg_roles WHERE rolname !~ '^pg_' AND NOT rolsuper
        AND oid <> (SELECT nspowner FROM pg_namespace WHERE nspname = 'research'))
    SELECT r.rolname || ' ' || x.what AS v FROM r CROSS JOIN LATERAL (
      SELECT p || ' table' AS what FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
          || CASE WHEN current_setting('server_version_num')::int >= 170000 THEN ARRAY['MAINTAIN'] ELSE ARRAY[]::text[] END) p
        WHERE has_table_privilege(r.oid, 'research.env_marker', p)
      UNION ALL
      SELECT p || ' ' || a.attname FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p,
        pg_attribute a WHERE a.attrelid = 'research.env_marker'::regclass AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege(r.oid, 'research.env_marker', a.attnum, p)
      UNION ALL
      SELECT 'EXECUTE env_now' WHERE has_function_privilege(r.oid, 'research.env_now()', 'EXECUTE')) x
    ORDER BY 1`)).rows.map(x => x.v);
}

test('A5: a validly marked production fixture: rehearsal-only code refuses before any change; production code passes', async () => {
  const db = await freshDb9({ env: 'production', writer: false });
  assert.equal(await envNow(db), 'production');
  const fp = await catalog(db); const n = await counts(db);
  await assert.rejects(q(db, HOOK_SQL), /not local or rehearsal/);
  await assert.rejects(q(db, guardSql('rehearsal')), /environment guard/);
  assert.equal(await catalog(db), fp); assert.deepEqual(await counts(db), n);
  await q(db, guardSql('production'));
  const fs = await import('node:fs');
  const smoke = fs.readFileSync(new URL('../../smoke/0009_smoke.sql', import.meta.url), 'utf8');
  assert.equal((await q(db, smoke)).at(-1).rows[0].result, 'ALL PASS');
  assert.equal((await q(db, `SELECT api.writer_health()->>'env' e`)).rows[0].e, 'production');
});

test('env_unmark: refused while whoami exists; after 0009 down it removes both objects and the catalog is back', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  const before = await catalog(db);
  await markEnv(db, 'rehearsal');
  await applyFile(db, M9);
  await assert.rejects(q(db, unmarkSql('rehearsal', FAKE_BRANCH)), /0009 down first/);
  await applyFile(db, M9_DOWN);
  await assert.rejects(q(db, unmarkSql('rehearsal', 'br-wrong')), /branch/);
  await q(db, unmarkSql('rehearsal', FAKE_BRANCH));
  assert.equal(await catalog(db), before);
  assert.equal((await q(db, `SELECT to_regprocedure('research.env_now()') f`)).rows[0].f, null);
});

// ---- code review fold (PASS WITH FIXES, minors 2-5) ----
test('review m2: env_mark and env_unmark refuse a branch value that is not a Neon branch id shape', async () => {
  const db = await freshDb9({ env: null, apply9: false });
  await setBranch(db, 'BR_Not_A_Branch');
  await assert.rejects(q(db, markSql('rehearsal', 'BR_Not_A_Branch')), /not a branch id/);
  await assert.rejects(q(db, unmarkSql('rehearsal', 'BR_Not_A_Branch')), /not a branch id/);
});

test('review m3: the marker table has no column grants after marking and after 0009', async () => {
  const n = async db => (await q(db, `SELECT count(*)::int n FROM pg_attribute WHERE attrelid = 'research.env_marker'::regclass AND attacl IS NOT NULL`)).rows[0].n;
  const db = await freshDb9({ env: 'local', apply9: false });
  assert.equal(await n(db), 0);
  await applyFile(db, M9);
  assert.equal(await n(db), 0);
});

test('review m4: env_unmark for local works; a wrong env or an unmarked branch is refused', async () => {
  const db = await freshDb9({ env: 'local', apply9: false });
  await assert.rejects(q(db, unmarkSql('rehearsal', FAKE_BRANCH)), /branch/);
  await setBranch(db, FAKE_BRANCH);
  await assert.rejects(q(db, unmarkSql('rehearsal', FAKE_BRANCH)), /reads unmarked, not rehearsal/);
  await setBranch(db, null);
  await q(db, unmarkSql('local'));
  assert.equal((await q(db, `SELECT to_regclass('research.env_marker') t`)).rows[0].t, null);
  await assert.rejects(q(db, unmarkSql('local')), /no marker/);
});

test('review m5: the 0009 smoke test fails when nyc_wdoor cannot run env_now()', async () => {
  const fs = await import('node:fs');
  const db = await freshDb9({ env: 'local', writer: false });
  const smoke = fs.readFileSync(new URL('../../smoke/0009_smoke.sql', import.meta.url), 'utf8');
  await q(db, `REVOKE EXECUTE ON FUNCTION research.env_now() FROM nyc_wdoor`);
  await assert.rejects(q(db, smoke), /env_now/);
});

// ---- ChatGPT code review 1 (APPROVE WITH CHANGES) ----
test('ChatGPT 1: 0009 down refuses on a copied branch (catalog intact); after re-marking the copy it runs', async () => {
  const db = await freshDb9({ env: 'rehearsal', writer: false });
  await setBranch(db, 'br-child-after-0009');
  assert.equal(await envNow(db), 'unmarked');
  const before = await catalog(db);
  await assert.rejects(applyFile(db, M9_DOWN), /environment marker/);
  assert.equal(await catalog(db), before);
  await q(db, markSql('rehearsal', 'br-child-after-0009'));
  await applyFile(db, M9_DOWN);
  assert.equal((await q(db, `SELECT to_regprocedure('api.whoami()') f`)).rows[0].f, null);
});

test('ChatGPT 2: the privilege check sees MAINTAIN on PostgreSQL 17 and later', async t => {
  const db = await freshDb9({ env: 'local', writer: false });
  if ((await q(db, `SELECT current_setting('server_version_num')::int v`)).rows[0].v < 170000) return t.skip('MAINTAIN exists from PostgreSQL 17');
  await q(db, `GRANT MAINTAIN ON research.env_marker TO nyc_wdoor`);
  assert.ok((await privileged(db)).includes('nyc_wdoor MAINTAIN table'));
});

test('ChatGPT 1 (own check): 0009 down with the marker function gone refuses with a clear message', async () => {
  const db = await freshDb9({ env: 'local', writer: false });
  await q(db, `DROP FUNCTION research.env_now()`);
  await assert.rejects(applyFile(db, M9_DOWN), /environment marker is missing/);
});
