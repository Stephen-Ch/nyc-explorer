// Plan stories-cap-4mb draft 7 (approved Dec 12 2026): api.put_tab payload limit 2,000,000 -> 4,000,000 bytes.
// 0007a (hotfix after 0007, before 0008) and its down, each one guarded DO statement; 0009 and its down at 4,000,000.
// Done-proof Goal 1 (a) and the guard refusals. Same rules as the 0006 tests: throwaway local PostgreSQL only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  requireIsolated, freshDb, cleanup, q, withLoader, putTab, nyDate, ago, rowObj, payloadRows, readMigration,
  BASE, M6, M7, M7A, M7A_DOWN,
} from '../0006/helpers.mjs';
import { freshDb9, applyFile, M9, M9_DOWN } from '../0009/helpers9.mjs';

requireIsolated();
after(cleanup);

const md5 = s => crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('hex');
// the text between the $$ of the put_tab definition in a migration file (what pg_proc.prosrc holds)
function putTabBody(file) {
  const sql = readMigration(file).replace(/\r\n/g, '\n');
  const i = sql.search(/FUNCTION api\.put_tab\(/);
  assert.ok(i >= 0, `${file}: no put_tab`);
  const s = sql.indexOf('AS $$', i) + 5;
  return sql.slice(s, sql.indexOf('$$', s));
}
const BODY_0006 = putTabBody(M6);
const MD5_0006 = '8151144b08156288a27e647899401e58';   // production, read-only, Dec 14 2026 (status/2026-12-14-cap4mb-step0.md)

const fn = async db => (await q(db, `SELECT p.proargtypes::text args, p.prorettype::regtype::text ret, p.proowner::regrole::text owner,
    p.prosecdef, p.provolatile, p.proparallel, p.proisstrict, p.proleakproof, p.prokind, p.proretset, p.proacl::text acl, p.proconfig::text config, md5(p.prosrc) md5
  FROM pg_proc p WHERE p.oid = 'api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb)'::regprocedure`)).rows[0];
const versions = async db => (await q(db, `SELECT string_agg(version, ',' ORDER BY version) v FROM core.schema_migrations`)).rows[0].v;
const stopped = (r, re) => { assert.equal(r.status, 'STOPPED', JSON.stringify(r).slice(0, 300)); assert.match(r.reason, re); };

// STORIES rows whose payload (octet_length of the jsonb text, as put_tab measures it) is exactly `bytes`
async function storiesOfSize(db, bytes) {
  const size = async rows => (await q(db, `SELECT octet_length($1::jsonb::text) n`, [JSON.stringify(rows)])).rows[0].n;
  const objs = []; let i = 0;
  const per = 45000;                                     // under the 50,000-byte cell limit
  while (true) {
    const o = rowObj('STORIES', ++i, { notes: 'y'.repeat(per) });
    objs.push(o);
    const n = await size(payloadRows('STORIES', objs));
    if (n >= bytes - per) break;
  }
  let rows = payloadRows('STORIES', objs);
  let n = await size(rows);
  const last = objs[objs.length - 1];
  last.notes = 'y'.repeat(per + (bytes - n));            // ASCII: one byte per character
  rows = payloadRows('STORIES', objs);
  assert.equal(await size(rows), bytes);
  return rows;
}

// ---------------------------------------------------------------- 0007a up

test('0007a: put_tab accepts exactly 4,000,000 bytes and refuses 4,000,001; nothing else about it changes', async () => {
  const db = await freshDb({ with7: true });
  const before = await fn(db);
  assert.equal(before.md5, MD5_0006, 'repo 0006 body = production body');
  assert.equal(md5(BODY_0006), MD5_0006);
  await q(db, readMigration(M7A));
  const after = await fn(db);
  assert.equal(after.md5, md5(putTabBody(M7A)), '0007a body as in the repo file');
  for (const k of ['args', 'ret', 'owner', 'prosecdef', 'acl', 'config']) assert.equal(after[k], before[k], k);
  assert.equal(await versions(db), '0001,0002,0003,0004,0005,0006,0007,0007a');
  // the only difference from 0006: the number in the check and in its message
  assert.equal(putTabBody(M7A), BODY_0006.replace('> 2000000 THEN', '> 4000000 THEN').replace('over 2,000,000)', 'over 4,000,000)'));
  const g = await nyDate(db);
  const ok = await storiesOfSize(db, 4000000), over = await storiesOfSize(db, 4000001);
  await withLoader(db, async c => {
    stopped(await putTab(c, { group: g, tab: 'STORIES', rows: over, utc: ago(30) }), /size limit: payload \(4000001 bytes over 4,000,000\)/);
    const r = await putTab(c, { group: g, tab: 'STORIES', rows: ok, utc: ago(20) });
    assert.equal(r.status, 'PASS', JSON.stringify(r).slice(0, 300));
  });
});

test('0007a guards: refused (nothing changed) without 0007, twice, with 0009, or when put_tab is not the 0006 one', async () => {
  const no7 = await freshDb();
  await assert.rejects(q(no7, readMigration(M7A)), /0007 not applied/);
  assert.equal((await fn(no7)).md5, MD5_0006);

  const twice = await freshDb({ with7: true });
  await q(twice, readMigration(M7A));
  await assert.rejects(q(twice, readMigration(M7A)), /0007a already applied/);

  const nine = await freshDb9();
  const fp9 = await fn(nine), v9 = await versions(nine);
  await q(nine, `DELETE FROM core.schema_migrations WHERE version = '0007a'`);   // even if the 0007a row were missing
  await assert.rejects(q(nine, readMigration(M7A)), /0009 is applied/);
  assert.deepEqual(await fn(nine), fp9);
  assert.ok(v9.includes('0009'));

  // review (PR #38, ChatGPT) 4: the documented order is enforced, 0008 refused too
  const eight = await freshDb({ with8: true });
  const fp8 = await fn(eight);
  await q(eight, `DELETE FROM core.schema_migrations WHERE version = '0007a'`);
  await assert.rejects(q(eight, readMigration(M7A)), /0008 is applied/);
  assert.deepEqual(await fn(eight), fp8);

  const body = await freshDb({ with7: true });
  await q(body, `UPDATE pg_proc SET prosrc = prosrc || ' ' WHERE oid = 'api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb)'::regprocedure`);
  await assert.rejects(q(body, readMigration(M7A)), /put_tab body is not the 0006 body/);
  assert.equal(await versions(body), '0001,0002,0003,0004,0005,0006,0007');

  const acl = await freshDb({ with7: true });
  await q(acl, `GRANT EXECUTE ON FUNCTION api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb) TO PUBLIC`);
  await assert.rejects(q(acl, readMigration(M7A)), /put_tab rights differ/);

  const cfg = await freshDb({ with7: true });
  await q(cfg, `ALTER FUNCTION api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb) SET lock_timeout = '5s'`);
  await assert.rejects(q(cfg, readMigration(M7A)), /put_tab settings differ/);

  const sec = await freshDb({ with7: true });
  await q(sec, `ALTER FUNCTION api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb) SECURITY INVOKER`);
  await assert.rejects(q(sec, readMigration(M7A)), /put_tab is not SECURITY DEFINER/);

  const two = await freshDb({ with7: true });
  await q(two, `CREATE FUNCTION api.put_tab(x int) RETURNS int LANGUAGE sql AS 'SELECT 1'`);
  await assert.rejects(q(two, readMigration(M7A)), /exactly one api\.put_tab/);
});

// review (PR #38) m1: every guard of both files refuses, with nothing changed
const FN = `api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb)`;
const TAMPER = {
  owner: [`ALTER FUNCTION ${FN} OWNER TO importer`, /put_tab owner is importer/],
  rights: [`GRANT EXECUTE ON FUNCTION ${FN} TO importer`, /put_tab rights differ/],
  settings: [`ALTER FUNCTION ${FN} RESET lock_timeout`, /put_tab settings differ/],
  security: [`ALTER FUNCTION ${FN} SECURITY INVOKER`, /put_tab is not SECURITY DEFINER/],
  attributes: [`ALTER FUNCTION ${FN} STABLE`, /put_tab attributes differ/],   // review (PR #38, ChatGPT) 3
  args: [`ALTER FUNCTION ${FN} RENAME TO put_tab_old; CREATE FUNCTION api.put_tab(x int) RETURNS jsonb LANGUAGE sql AS 'SELECT NULL::jsonb'`,
    /put_tab arguments or return type differ/],
};
for (const [file, label] of [[M7A, 'up'], [M7A_DOWN, 'down']]) {
  test(`0007a ${label} guards: owner, rights, settings, security, arguments; and only the owner of research may run it`, async () => {
    for (const [k, [sql, re]] of Object.entries(TAMPER)) {
      const db = await freshDb({ with7: true });
      if (label === 'down') await q(db, readMigration(M7A));
      await q(db, sql);
      const v = await versions(db);
      await assert.rejects(q(db, readMigration(file)), re, `${label} ${k}`);
      assert.equal(await versions(db), v, `${label} ${k}: nothing changed`);
    }
    const db = await freshDb({ with7: true });
    if (label === 'down') await q(db, readMigration(M7A));
    await q('postgres', `DROP ROLE IF EXISTS someone7a`).catch(() => {});
    await q('postgres', `CREATE ROLE someone7a LOGIN`);
    try {
      await q(db, `GRANT USAGE ON SCHEMA core TO someone7a; GRANT SELECT ON core.schema_migrations TO someone7a`);
      await assert.rejects(q(db, readMigration(file), [], 'someone7a'), /owner of schema research/);
    } finally {
      await q(db, `REVOKE ALL ON core.schema_migrations FROM someone7a; REVOKE ALL ON SCHEMA core FROM someone7a`).catch(() => {});
      await q('postgres', `DROP ROLE IF EXISTS someone7a`).catch(() => {});
    }
  });
}

// ---------------------------------------------------------------- 0007a down

test('0007a down: back to 2,000,000 and the 0006 body; refused unless 0007a is applied and 0009 is not', async () => {
  const db = await freshDb({ with7: true });
  const before = await fn(db);
  await assert.rejects(q(db, readMigration(M7A_DOWN)), /0007a not applied/);
  await q(db, readMigration(M7A));
  await q(db, readMigration(M7A_DOWN));
  assert.deepEqual(await fn(db), before);
  assert.equal(await versions(db), '0001,0002,0003,0004,0005,0006,0007');
  const g = await nyDate(db);
  const over = await storiesOfSize(db, 2000001);
  await withLoader(db, async c => stopped(await putTab(c, { group: g, tab: 'STORIES', rows: over, utc: ago(30) }), /over 2,000,000/));

  const changed = await freshDb({ with7: true });
  await q(changed, readMigration(M7A));
  await q(changed, `UPDATE pg_proc SET prosrc = prosrc || ' ' WHERE oid = 'api.put_tab(date,text,timestamptz,text,text,jsonb,jsonb)'::regprocedure`);
  await assert.rejects(q(changed, readMigration(M7A_DOWN)), /put_tab body is not the 0007a body/);

  const nine = await freshDb9();
  const fp9 = await fn(nine);
  await assert.rejects(q(nine, readMigration(M7A_DOWN)), /0009 is applied/);
  assert.deepEqual(await fn(nine), fp9);
});

test('0007a up and down as a non-superuser CREATEROLE owner (like Neon neondb_owner): ADMIN only on nyc_door after each', async () => {
  await cleanup();
  await q('postgres', `DROP ROLE IF EXISTS owner7a`).catch(() => {});
  await q('postgres', `DO $$BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN CREATE ROLE anonymous NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END$$`);
  await q('postgres', `CREATE ROLE owner7a LOGIN CREATEROLE`);
  const name = `door_t_owner7a_${process.pid}`;
  await q('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await q('postgres', `CREATE DATABASE ${name} OWNER owner7a`);
  // review (PR #38, ChatGPT) 1: production (read-only, Dec 14 2026) has one row, ADMIN only, granted by Neon's superuser
  // cloud_admin, not by the runner; here the same shape: one row, granted by a superuser
  const admin = async () => (await q(name, `SELECT m.admin_option, m.inherit_option, m.set_option,
      (SELECT rolsuper FROM pg_roles WHERE oid = m.grantor) AS grantor_super FROM pg_auth_members m
      WHERE m.roleid = 'nyc_door'::regrole AND m.member = 'owner7a'::regrole`)).rows;
  try {
    await q(name, `CREATE EXTENSION postgis; CREATE EXTENSION btree_gist; CREATE EXTENSION pg_trgm;`);
    await q('postgres', `GRANT authenticator TO owner7a WITH ADMIN OPTION`).catch(() => {});
    for (const f of [...BASE, M6, M7]) await q(name, readMigration(f), [], 'owner7a');
    const before = await fn(name);
    await q(name, readMigration(M7A), [], 'owner7a');
    assert.deepEqual(await admin(), [{ admin_option: true, inherit_option: false, set_option: false, grantor_super: true }]);
    assert.equal((await fn(name)).md5, md5(putTabBody(M7A)));
    await q(name, readMigration(M7A_DOWN), [], 'owner7a');
    assert.deepEqual(await admin(), [{ admin_option: true, inherit_option: false, set_option: false, grantor_super: true }]);
    assert.deepEqual(await fn(name), before);
  } finally {
    await q('postgres', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
    for (const r of ['nyc_loader', 'nyc_door', 'importer', 'owner7a']) await q('postgres', `DROP ROLE IF EXISTS ${r}`).catch(() => {});
  }
});

// ---------------------------------------------------------------- 0009 at 4,000,000

test('0009: put_tab keeps 4,000,000 (exactly 4,000,000 PASS, 4,000,001 STOPPED); 0009 down puts back the 0007a body', async () => {
  const before = await freshDb({ with8: true });
  assert.equal(await versions(before), '0001,0002,0003,0004,0005,0006,0007,0007a,0008');
  const fp8 = await fn(before);
  assert.equal(fp8.md5, md5(putTabBody(M7A)));
  const db = await freshDb9({ writer: false });          // STORIES copy-owned: put_tab handles it, as before cutover
  const body9 = putTabBody(M9);
  assert.ok(body9.includes('> 4000000 THEN') && body9.includes('over 4,000,000)') && !body9.includes('2000000'), '0009 put_tab at 4,000,000');
  const g = await nyDate(db);
  const ok = await storiesOfSize(db, 4000000), over = await storiesOfSize(db, 4000001);
  await withLoader(db, async c => {
    stopped(await putTab(c, { group: g, tab: 'STORIES', rows: over, utc: ago(30) }), /over 4,000,000/);
    const r = await putTab(c, { group: g, tab: 'STORIES', rows: ok, utc: ago(20) });
    assert.equal(r.status, 'PASS', JSON.stringify(r).slice(0, 300));
  });
  // 0009 down on a fresh 0009 database: put_tab back exactly as 0007a left it
  const down = await freshDb9({ writer: false });
  await applyFile(down, M9_DOWN);
  assert.deepEqual(await fn(down), fp8);
});
