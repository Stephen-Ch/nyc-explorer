// Plan 47 stage 4 part 2, test 11 (section 7 load; amendment 1 A, B, B2, D, P): tools/queue/load_queue.py builds the load
// from a synthetic tracker snapshot (tools/queue/fixtures.py, Dec 3 shape: round_base 80, 75 pre-screened ids), the SQL
// runs on a fresh 0010 database, and db/queue/load_check.sql read back agrees with the snapshot and with the separately
// written oracle (tools/queue/oracle.py). Fixtures only: no real tracker data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireIsolated, cleanup, REPO, HOST, SUPER } from '../0006/helpers.mjs';
import { freshDb10, q, events } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

const TOOLS = path.join(REPO, 'tools/queue');
const CHECK_SQL = fs.readFileSync(path.join(REPO, 'db/queue/load_check.sql'), 'utf8');
const FX = fs.mkdtempSync(path.join(os.tmpdir(), 'nyc-load-'));
execFileSync('python3', [path.join(TOOLS, 'fixtures.py'), FX]);
const fx = f => path.join(FX, f);
const snapStories = () => {
  const v = JSON.parse(fs.readFileSync(fx('stories.json'), 'utf8')).values;
  const h = v[0];
  return v.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k === 'tier (delight/record)' ? 'tier' : k, r[i]])));
};
const SNAP = ['--story-queue', fx('story_queue.json'), '--runlog', fx('runlog.json'), '--stories', fx('stories.json'),
  '--hold-list', fx('holds.md'), '--hold-marker', 'P5 only', '--hold-range', 'ST1085-ST1089'];
const SLOTS = '19:45,20:45,21:45,22:45,23:45';

function py(args) {
  const r = spawnSync('python3', [path.join(TOOLS, 'load_queue.py'), ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function build(target = 'rehearsal', extra = []) {
  const out = fx(`load-${target}-${Math.random().toString(36).slice(2)}.sql`);
  const r = py(['build', '--target', target, ...SNAP, '--slots', SLOTS, '--started-utc', '2026-12-24T05:00:00Z',
    '--expect', fx('expect.json'), '--out', out, ...extra]);
  assert.equal(r.code, 0, r.err);
  return fs.readFileSync(out, 'utf8');
}
async function rehearsalDb() {
  return freshDb10({ stories: snapStories(), env: 'rehearsal', clock: false });
}
const check = async db => (await q(db, CHECK_SQL)).rows[0].load_check;
function verify(dbJson) {
  const f = fx(`db-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(f, JSON.stringify(dbJson));
  const r = py(['verify', '--target', 'rehearsal', ...SNAP, '--slots', SLOTS, '--started-utc', '2026-12-24T05:00:00Z', '--db', f]);
  return { ...r, res: r.out ? JSON.parse(r.out) : null };
}

test('11a: the load gives the snapshot cell for cell, round_base 80, 75 seen, 8 holds, paused; verify and the oracle agree', async () => {
  const db = await rehearsalDb();
  await q(db, build());
  const c = await check(db);
  assert.equal(c.units.length, 6);
  assert.deepEqual(c.state, { round_cap: 88, round_base: 80, paused: true, started_utc: '2026-12-24T05:00:00Z' });
  assert.equal(c.prescreen_seen.length, 75);
  assert.equal(c.holds.length, 8);
  assert.deepEqual(c.slots, SLOTS.split(','));
  const mn0127 = c.units.find(u => u.unit_id === 'ST-MN01-1927');
  assert.equal(mn0127.blocked_n, 1);
  assert.equal(mn0127.before_focus, 'old focus: "ships"');
  assert.equal(c.units.find(u => u.unit_id === 'ST-MN04-1902').notes, "it's stopped by hand");
  assert.equal(c.units.find(u => u.unit_id === 'ST-MN03-1877').blocked_n, 2);
  // round 80 < cap 88: the district pick is a story run; held ids never reach the free candidate list
  assert.equal(c.choose.kind, 'story');
  assert.equal(c.choose.unit_id, 'ST-MN01-1927');
  assert.equal(c.candidates_all.length, 15);
  assert.equal(c.candidates_free.length, 10);
  assert.ok(!c.candidates_free.some(id => ['ST1085', 'ST1086', 'ST1087', 'ST1088', 'ST1089'].includes(id)));
  const v = verify(c);
  assert.equal(v.code, 0, v.out + v.err);
  assert.equal(v.res.pass, true);
  // one load event per unit, one per hold (the hold trigger), one summary
  assert.equal((await events(db, 'load')).length, 6 + 8 + 1);
});

test('11b: at the cap the chooser answers prescreen with the first 9 free ids, and the oracle gives the same', async () => {
  const db = await rehearsalDb();
  await q(db, build());
  await q(db, `UPDATE research.queue_state SET round_cap = 80`);
  const c = await check(db);
  assert.equal(c.choose.kind, 'prescreen');
  assert.deepEqual(c.choose.prescreen_ids, c.candidates_free.slice(0, 9));
  c.state.round_cap = 88;                     // verify compares the cap with the snapshot; the pick with the oracle at 88
  const v = verify(c);
  assert.equal(v.res.pass, false);            // the database says prescreen, the oracle at cap 88 says story: caught
  assert.ok(v.res.problems.some(p => p.startsWith('next pick:')), v.out);
});

test('11c: verify catches a changed cell, a missing hold and a wrong round_base', async () => {
  const db = await rehearsalDb();
  await q(db, build());
  const c = await check(db);
  c.units[2].zero_runs = 0;
  c.holds = c.holds.slice(1);
  c.state.round_base = 79;
  const v = verify(c);
  assert.equal(v.code, 1);
  const txt = v.res.problems.join('\n');
  assert.match(txt, /ST-MN01-1927 zero_runs/);
  assert.match(txt, /holds: database 7, expected 8/);
  assert.match(txt, /round_base: database 79, script 80, oracle 80/);
});

test('11d: the wrong environment (guard skipped too), a second load and a closed fence each refuse with nothing written', async () => {
  const db = await rehearsalDb();
  const prod = build('production');
  await assert.rejects(q(db, prod), /environment guard: this database is rehearsal, the script targets production/);
  assert.equal((await check(db)).units.length, 0);
  // a client that goes on past the guard's error (psql without ON_ERROR_STOP): the transaction checks again
  await assert.rejects(q(db, prod.slice(prod.indexOf('BEGIN;'))), /load: this database is not production; nothing loaded/);
  assert.equal((await check(db)).units.length, 0);
  const sql = build();
  await q(db, sql);
  await assert.rejects(q(db, sql), /load: the queue is not empty/);
  assert.equal((await check(db)).units.length, 6);
  assert.equal((await events(db, 'load')).length, 15);
  const db2 = await rehearsalDb();
  await q(db2, `SELECT research.close_writer_fence('test 11d')`);
  await assert.rejects(q(db2, sql), /load: the writer fence is closed/);
  assert.equal((await check(db2)).units.length, 0);
});

test('11e: the builder refuses a claimed row, a slot outside 7:15am-11:45pm, slots under 60 minutes apart, and a count that differs from --expect', async () => {
  const bad = (args, re) => { const r = py(args); assert.equal(r.code, 2, r.out); assert.match(r.err, re); };
  const base = ['build', '--target', 'rehearsal', ...SNAP, '--out', fx('x.sql')];
  bad([...base, '--slots', '06:45,19:45'], /outside 7:15am-11:45pm/);
  bad([...base, '--slots', '19:45,20:15'], /at least 60 minutes apart/);
  const exp = fx('expect-wrong.json');
  fs.writeFileSync(exp, JSON.stringify({ ...JSON.parse(fs.readFileSync(fx('expect.json'), 'utf8')), round_base: 81 }));
  bad([...base, '--slots', SLOTS, '--expect', exp], /counts differ from --expect/);
  const sq = JSON.parse(fs.readFileSync(fx('story_queue.json'), 'utf8'));
  sq.values[4][3] = 'claimed';
  fs.writeFileSync(fx('sq-claimed.json'), JSON.stringify(sq));
  const args = [...base, '--slots', SLOTS];
  args[args.indexOf(fx('story_queue.json'))] = fx('sq-claimed.json');
  bad(args, /is claimed; cutover needs no claimed row/);
});

test('11f: the documented path: psql -v ON_ERROR_STOP=1 -f loads the file; the wrong target stops at the guard with nothing written', async () => {
  const db = await rehearsalDb();
  const run = sql => {
    const f = fx(`psql-${Math.random().toString(36).slice(2)}.sql`);
    fs.writeFileSync(f, sql);
    return spawnSync('psql', ['-h', HOST, '-U', SUPER, '-d', db, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', f], { encoding: 'utf8' });
  };
  const bad = run(build('production'));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /environment guard/);
  assert.equal((await check(db)).units.length, 0);
  const ok = run(build());
  assert.equal(ok.status, 0, ok.stderr);
  const v = verify(await check(db));
  assert.equal(v.res.pass, true, v.out);
});
