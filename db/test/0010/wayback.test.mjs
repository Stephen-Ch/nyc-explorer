// Plan 47 stage 4 part 2, test 12 (section 11 way back; S23; Q6): load the synthetic snapshot, run a story result, a
// prescreen result and a superseded result through the hook, close the fence with an assignment open, then
// db/queue/wayback_snapshot.sql + tools/queue/wayback_queue.py write STORY_QUEUE and check it: the real v1.12 rules
// (tools/queue/oracle.py) on the written tab, RUNLOG (snapshot rows + the rows applied results stored) and STORIES give
// the database's round count, next unit and pre-screened set. Fixtures only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireIsolated, cleanup, REPO } from '../0006/helpers.mjs';
import { freshDb10, q, qa, nyUtc, plusMin, runIdAt, DAY, storyResult, prescreenResult, sendResult, mirrored } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

const TOOLS = path.join(REPO, 'tools/queue');
const SNAP_SQL = fs.readFileSync(path.join(REPO, 'db/queue/wayback_snapshot.sql'), 'utf8');
const FX = fs.mkdtempSync(path.join(os.tmpdir(), 'nyc-wayback-'));
execFileSync('python3', [path.join(TOOLS, 'fixtures.py'), FX]);
const fx = f => path.join(FX, f);
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const write = (name, obj) => { const f = fx(name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
const tool = (script, args) => {
  const r = spawnSync('python3', [path.join(TOOLS, script), ...args], { encoding: 'utf8', env: { ...process.env, NYC_QUEUE_TESTS: '1' } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const snapStories = () => {
  const v = read(fx('stories.json')).values;
  return v.slice(1).map(r => Object.fromEntries(v[0].map((k, i) => [k === 'tier (delight/record)' ? 'tier' : k, r[i]])));
};

let W;   // one drill, several checks
before(async () => {
  const db = await freshDb10({ stories: snapStories() });     // local: the hook needs the test clock
  const b = tool('load_queue.py', ['build', '--target', 'rehearsal', '--story-queue', fx('story_queue.json'), '--runlog', fx('runlog.json'),
    '--stories', fx('stories.json'), '--hold-list', fx('holds.md'), '--hold-marker', 'P5 only', '--hold-range', 'ST1085-ST1089',
    '--slots', '19:45,20:45,21:45,22:45,23:45', '--started-utc', '2026-12-10T05:00:00Z', '--expect', fx('expect.json'), '--out', fx('load.sql')]);
  assert.equal(b.code, 0, b.err);
  const sql = fs.readFileSync(fx('load.sql'), 'utf8');
  // the environment checks are test 11d's; this database is local (the hook needs the test clock), so the guard is left
  // out and the in-transaction check is pointed at local
  await q(db, sql.slice(sql.indexOf('BEGIN;')).replace("'unmarked') <> 'rehearsal'", "'unmarked') <> 'local'"));
  await q(db, `UPDATE research.queue_state SET paused = false`);
  const S = {};
  for (const t of ['19:45', '20:45', '21:45', '22:45']) S[t] = await nyUtc(db, DAY, t);
  const hand = async t => { await mirrored(db); return qa(db, plusMin(S[t], -10)); };

  const a1 = (await hand('19:45')).assignment;                 // round 80 of 88: a story run for ST-MN01-1927
  assert.equal(a1.unit.unit_id, 'ST-MN01-1927');
  const r1 = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN01-1927', run: runIdAt(plusMin(S['19:45'], 1)),
    queue: { left_to_do: ['Gold St'] }, stories: [{ lead: 'w1', zone: 'MN01', story_date: '1925-06-01', notes: 'lead w1 | pending hand-read' }] }),
    plusMin(S['19:45'], 35));
  assert.equal(r1.status, 'PASS', JSON.stringify(r1));
  await q(db, `UPDATE research.queue_state SET round_cap = 81`);  // as a qedit would: now at the cap
  const a2 = (await hand('20:45')).assignment;
  assert.equal(a2.kind, 'prescreen');
  const ids = a2.prescreen_ids;
  const r2 = await sendResult(db, prescreenResult({ a: 2, run: runIdAt(plusMin(S['20:45'], 1)), done: ids.slice(0, 2), skipped: [ids[2]] }),
    plusMin(S['20:45'], 20));
  assert.equal(r2.status, 'PASS', JSON.stringify(r2));
  const a3 = (await hand('21:45')).assignment;                 // left to expire
  const a4 = (await hand('22:45')).assignment;                 // A3 expired: A4 is newer
  assert.equal(a4.assignment_id, 'A4');
  const r3 = await sendResult(db, prescreenResult({ a: 3, run: runIdAt(plusMin(S['21:45'], 1)), done: a3.prescreen_ids.slice(0, 3) }),
    plusMin(S['22:45'], 5));
  assert.equal(r3.status, 'STOPPED'); assert.match(r3.reason, /superseded/);
  const openSnap = (await q(db, SNAP_SQL)).rows[0].wayback_snapshot;
  await q(db, `SELECT research.close_writer_fence('way back drill (test 12)')`);
  const after = await qa(db, plusMin(S['22:45'], 50));
  const snap = (await q(db, SNAP_SQL)).rows[0].wayback_snapshot;
  // RUNLOG after part 1's rebuild = the snapshot's rows + the rows the applied results stored, in order
  const logged = (await q(db, `SELECT l.row FROM research.log_row l WHERE l.dest = 'runlog' ORDER BY l.batch_id, l.ord`)).rows
    .map(x => [String(x.row.time).replace(/^'/, ''), x.row.run_id, x.row.unit_id, x.row.note]);
  const runlog = { values: [...read(fx('runlog.json')).values, ...logged] };
  const live = (await q(db, `SELECT row_key, row FROM research.live_story_rows WHERE tab = 'STORIES' ORDER BY row_key`)).rows;
  const stories = { values: [['story_id', 'notes', 'added'], ...live.map(x => [x.row_key, x.row.notes, x.row.added ?? ''])] };
  W = { db, snap, openSnap, after, runlog, stories, ids, logged };
});

function rowsFrom(snap, name = 'rows.json') {
  const r = tool('wayback_queue.py', ['rows', '--target', 'local', '--snapshot', write(`snap-${name}`, snap), '--out', fx(name)]);
  return { ...r, file: fx(name) };
}
function check(tab, { runlog = W.runlog, rowsFile = fx('rows.json') } = {}) {
  const args = ['check', '--target', 'local', '--snapshot', write('snap-c.json', W.snap), '--tab', write('tab.json', tab), '--runlog', write('rl.json', runlog),
    '--stories', write('st.json', W.stories), '--rows', rowsFile];
  const r = tool('wayback_queue.py', args);
  return { ...r, res: r.out ? JSON.parse(r.out) : null };
}

test('12, S23: after the fence nothing commits; the way back refuses to write while the fence is open', () => {
  assert.equal(W.after.status, 'STOPPED', JSON.stringify(W.after));
  assert.match(JSON.stringify(W.after), /fenced/);
  assert.equal(W.snap.max_queue_event, W.snap.fence.final_queue_event);
  assert.deepEqual(W.snap.open_assignments, ['A4']);
  const r = rowsFrom(W.openSnap, 'open.json');
  assert.equal(r.code, 2); assert.match(r.err, /fence is open/);
  const later = rowsFrom({ ...W.snap, max_queue_event: W.snap.max_queue_event + 1 }, 'later.json');
  assert.equal(later.code, 2); assert.match(later.err, /queue events after the fence/);
  const other = tool('wayback_queue.py', ['rows', '--target', 'production', '--snapshot', write('snap-p.json', W.snap), '--out', fx('p.json')]);
  assert.equal(other.code, 2); assert.match(other.err, /the snapshot is from 'local', the target is production/);
});

test('12, Q6: the written tab, RUNLOG and STORIES give v1.12 the database\'s round count, next pick and pre-screened set', () => {
  const r = rowsFrom(W.snap);
  assert.equal(r.code, 0, r.err);
  const file = read(r.file);
  const rows = file.values;
  assert.equal(file.env, 'local'); assert.equal(file.final_queue_event, W.snap.fence.final_queue_event);
  assert.equal(rows.length, 7);
  assert.equal(rows[0][15], '81');
  const mn = rows.find(x => x[0] === 'ST-MN01-1927');
  assert.equal(mn[3], 'partial'); assert.equal(mn[4], '3'); assert.ok(mn[7].startsWith('run-')); assert.equal(mn[10], '1');
  assert.equal(W.snap.round_count, 81);
  assert.equal(W.snap.choose.kind, 'prescreen');
  // v1.12 S2 must see the two ids the prescreen finished, and not the superseded result's
  assert.ok(W.logged.some(x => x[3].startsWith(`prescreen-run: end done ${W.ids[0]},${W.ids[1]}`)));
  const c = check(rows, { rowsFile: r.file });
  assert.equal(c.code, 0, c.out + c.err);
  assert.equal(c.res.pass, true);
  assert.ok(c.res.notes.some(n => /open at the fence/.test(n)));
});

test('12: the check catches a wrong cell read back, a missing RUNLOG row and a lost prescreen end row', () => {
  const rows = read(rowsFrom(W.snap).file).values;
  const t = rows.map(x => [...x]);
  t.find(x => x[0] === 'ST-MN01-1927')[3] = 'done';
  const a = check(t, { rowsFile: fx('rows.json') });
  assert.equal(a.code, 1);
  assert.match(a.res.problems.join('\n'), /read-back differs/);
  assert.match(a.res.problems.join('\n'), /next: v1\.12/);
  const noStory = { values: W.runlog.values.filter(x => !(x[2] === 'ST-MN01-1927' && String(x[3]).startsWith('story-run:'))) };
  assert.match(check(rows, { runlog: noStory }).res.problems.join('\n'), /round count: v1\.12 on RUNLOG 80, database 81/);
  const noEnd = { values: W.runlog.values.filter(x => !String(x[3]).startsWith(`prescreen-run: end done ${W.ids[0]}`)) };
  assert.match(check(rows, { runlog: noEnd }).res.problems.join('\n'), /database has as done but RUNLOG does not/);
});
