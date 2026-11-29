// Plan 47 finish S5 step 1: the 0006 smoke check must pass on Neon, where the role creator (a non-superuser
// CREATEROLE owner, like neondb_owner) keeps an ADMIN-only membership in nyc_loader, and must still catch any
// other membership. Runs the real smoke files through psql, and the DO block alone the way Neon run_sql sends it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { requireIsolated, cleanup, q, readMigration, BASE, M6, M7, HOST, SUPER, REPO } from './helpers.mjs';

before(requireIsolated);
after(async () => {
  await dropBuild();
  await cleanup();
  await q('postgres', `DROP ROLE IF EXISTS owner47`).catch(() => {});
  await q('postgres', `DROP ROLE IF EXISTS smoke_x`).catch(() => {});
});

const SMOKE6 = path.join(REPO, 'db/smoke/0006_smoke.sql');
const SMOKE7 = path.join(REPO, 'db/smoke/0007_smoke.sql');
const DB = `smoke_t_${process.pid}`;
const OTHER = /nyc_loader is granted to someone else/;

async function dropBuild() {
  await q('postgres', `DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`).catch(() => {});
  for (const r of ['nyc_loader', 'nyc_door', 'importer', 'smoke_x']) await q('postgres', `DROP ROLE IF EXISTS ${r}`).catch(() => {});
}

// Build 0001-0006 (and 0007 if asked) as `owner`: SUPER, or owner47 (non-superuser CREATEROLE, like Neon).
async function build(owner, { with7 = false } = {}) {
  await dropBuild();
  await q('postgres', `DO $$BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator LOGIN NOINHERIT; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN CREATE ROLE anonymous NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owner47') THEN CREATE ROLE owner47 LOGIN CREATEROLE; END IF;
  END$$`);
  await q('postgres', `CREATE DATABASE ${DB} OWNER ${owner}`);
  await q(DB, `CREATE EXTENSION IF NOT EXISTS postgis`);   // Neon: preinstalled by the platform
  for (const f of [...BASE, M6, ...(with7 ? [M7] : [])]) await q(DB, readMigration(f), [], owner);
  await q(DB, `CREATE ROLE smoke_x NOLOGIN`);
}

// The smoke file through psql, as a person would run it. Returns all output.
function psqlSmoke(file, user) {
  const r = spawnSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', HOST, '-U', user, '-d', DB, '-f', file], { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}
function assertPass(file, user) {
  const r = psqlSmoke(file, user);
  assert.ok(r.ok && /ALL PASS/.test(r.out), r.out);
}
function assertOther(file, user) {
  const r = psqlSmoke(file, user);
  assert.ok(!r.ok, 'smoke passed but should have failed:\n' + r.out);
  assert.match(r.out, OTHER);
}

// The DO block alone, as one statement (how it is sent with Neon run_sql: no BEGIN/ROLLBACK, NOTICE not needed).
function doBlock(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const a = lines.findIndex(l => l.startsWith('DO $$'));
  const b = lines.findIndex((l, i) => i > a && l.startsWith('END$$;'));
  assert.ok(a >= 0 && b > a, 'DO block not found in ' + file);
  return lines.slice(a, b + 1).join('\n');
}

test('S5-T1: built and run by a non-superuser CREATEROLE owner (like Neon): ALL PASS', async () => {
  await build('owner47');
  const m = (await q(DB, `SELECT admin_option, inherit_option, set_option FROM pg_auth_members
      WHERE roleid = 'nyc_loader'::regrole AND member = 'owner47'::regrole`)).rows;
  assert.deepEqual(m, [{ admin_option: true, inherit_option: false, set_option: false }], 'the Neon-like owner row this test is about');
  assertPass(SMOKE6, 'owner47');
});

test('S5-T2: built and run by a superuser: ALL PASS', async () => {
  await build(SUPER);
  assertPass(SMOKE6, SUPER);
});

test('S5-T2b: built by the owner, run by a superuser: ALL PASS (result does not depend on who runs it)', async () => {
  await build('owner47');
  assertPass(SMOKE6, SUPER);
});

for (const [name, grant] of [
  ['S5-T3: granted to another role with INHERIT', `GRANT nyc_loader TO smoke_x WITH INHERIT TRUE`],
  ['S5-T4: granted to another role with SET', `GRANT nyc_loader TO smoke_x WITH INHERIT FALSE, SET TRUE`],
  ['S5-T5: granted to another role with ADMIN only', `GRANT nyc_loader TO smoke_x WITH ADMIN TRUE, INHERIT FALSE, SET FALSE`],
  ['S5-T5b: granted to another role with no options', `GRANT nyc_loader TO smoke_x WITH ADMIN FALSE, INHERIT FALSE, SET FALSE`],
  ['S5-T7: a second authenticator row with ADMIN and SET (another granter)', `GRANT nyc_loader TO authenticator WITH ADMIN TRUE, INHERIT FALSE, SET TRUE GRANTED BY ${SUPER}`],
  ['S5-T8: the owner given SET (another granter)', `GRANT nyc_loader TO owner47 WITH INHERIT FALSE, SET TRUE GRANTED BY ${SUPER}`],
  ['S5-T8b: the owner given ADMIN and INHERIT (another granter)', `GRANT nyc_loader TO owner47 WITH ADMIN TRUE, INHERIT TRUE, SET FALSE GRANTED BY ${SUPER}`],
]) {
  test(`${name}: smoke fails "granted to someone else" (must-fail)`, async () => {
    await build('owner47');
    await q(DB, grant);
    assertOther(SMOKE6, 'owner47');
  });
}

test('S5-T6: 0007 smoke built and run by the owner: ALL PASS', async () => {
  await build('owner47', { with7: true });
  assertPass(SMOKE7, 'owner47');
});

test('S5-T9: the DO blocks alone, as sent to Neon run_sql: no error on a good build, error on a bad grant', async () => {
  await build('owner47', { with7: true });
  await q(DB, doBlock(SMOKE6), [], 'owner47');
  await q(DB, doBlock(SMOKE7), [], 'owner47');
  await q(DB, `GRANT nyc_loader TO smoke_x WITH INHERIT FALSE, SET TRUE`);
  await assert.rejects(q(DB, doBlock(SMOKE6), [], 'owner47'), OTHER);
});
