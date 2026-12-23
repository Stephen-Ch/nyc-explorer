// Plan 47 stage 4 part 2 (0010): queue edit files through api.put_queue_edit. Draft 11 tests 8 and 17; S10, S12, S16, S26c.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, withWr, qa, nyUtc, plusMin, DAY, dec3Units, dec3Stories, q, assignments, events, unit, state,
  qeditFile, putQueueEdit } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

async function setup(seed = {}) {
  const db = await freshDb10({ stories: dec3Stories() });
  await seedQueue(db, { units: dec3Units(), ...seed });
  return db;
}
const edit = (db, f, now) => withWr(db, now ?? null, c => putQueueEdit(c, f));
const stoppedWith = (r, re) => { assert.equal(r.status, 'STOPPED', JSON.stringify(r)); assert.match(r.reason, re); };
const files = async db => (await q(db, `SELECT drive_file_id, outcome, reason FROM research.queue_file ORDER BY utc, drive_file_id`)).rows;

test('8: set each column; one event each with editor and before/after; ALREADY by Drive file id; same content under a new id applies again', async () => {
  const db = await setup();
  const ch = [
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'status', old: 'wait-paywall', new: 'open' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '0', new: '1' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'zero_runs', old: '0', new: '1' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'attempts', old: '0', new: '2' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'blocked_n', old: '0', new: '1' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'notes', old: '', new: 'blocked:1 | left: Bowery' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'focus', old: '', new: 'reopened: Bowery theatres' },
    { op: 'set', unit_id: 'ST-MN06-1852', col: 'before_focus', old: '', new: '{"status":"wait-paywall"}' },
    { op: 'setting', key: 'round_cap', old: '88', new: '94' }];
  const f = qeditFile(ch, { editor: 'claude-day' });
  const r = await edit(db, f);
  assert.equal(r.status, 'PASS', JSON.stringify(r)); assert.equal(r.applied, 9);
  const u = await unit(db, 'ST-MN06-1852');
  assert.deepEqual([u.status, u.runs, u.zero_runs, u.attempts, u.blocked_n, u.notes, u.focus, u.before_focus],
    ['open', 1, 1, 2, 1, 'blocked:1 | left: Bowery', 'reopened: Bowery theatres', '{"status":"wait-paywall"}']);
  assert.equal((await state(db)).round_cap, 94);
  const ev = await events(db, 'qedit');
  assert.equal(ev.length, 9); assert.ok(ev.every(e => e.editor === 'claude-day' && e.ref === f.name));
  assert.equal(ev[0].old_row.status, 'wait-paywall'); assert.equal(ev[0].new_row.status, 'open');
  assert.equal((await edit(db, f)).status, 'ALREADY');
  // same content, new id: the old values no longer match, so it is checked again and refused
  stoppedWith(await edit(db, { ...f, id: f.id + '-b' }), /old/);
  const f2 = qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '1', new: '0' }]);
  assert.equal((await edit(db, f2)).status, 'PASS');
  assert.equal((await edit(db, { ...qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '0', new: '1' }]) })).status, 'PASS');
  assert.equal((await edit(db, { ...qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '1', new: '0' }]), id: 'other-id' })).status, 'PASS');
});

test('8: an old value that differs from the live value: STOPPED, nothing applied, queue_file row kept', async () => {
  const db = await setup();
  const f = qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'status', old: 'wait-paywall', new: 'open' },
    { op: 'set', unit_id: 'ST-MN12-1852', col: 'runs', old: '9', new: '3' }]);
  stoppedWith(await edit(db, f), /old/);
  assert.equal((await unit(db, 'ST-MN06-1852')).status, 'wait-paywall');
  assert.deepEqual((await files(db)).map(x => x.outcome), ['STOPPED']);
  assert.equal((await events(db, 'qedit')).length, 0);
});

test('8, S12, S16: a qpause__ file sets paused, is allowed while paused, and cancels an open assignment whose slot has not started', async () => {
  const db = await setup();
  const S = await nyUtc(db, DAY, '19:45');
  await qa(db, plusMin(S, -40));                       // A1 made 7:05 for 7:45
  const p = qeditFile([{ op: 'setting', key: 'paused', old: 'false', new: 'true' }], { kind: 'qpause' });
  const r = await edit(db, p, plusMin(S, -35));        // pause at 7:10
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.equal((await assignments(db))[0].state, 'cancelled');
  const st = await state(db);
  assert.equal(st.paused, true);
  // allowed while paused: a cap edit
  assert.equal((await edit(db, qeditFile([{ op: 'setting', key: 'round_cap', old: '88', new: '90' }]))).status, 'PASS');
  // the slot is not handed out while paused
  assert.equal((await qa(db, plusMin(S, -5))).answer, 'paused');
  // unpause; the next slot is handed out
  assert.equal((await edit(db, qeditFile([{ op: 'setting', key: 'paused', old: 'true', new: 'false' }], { kind: 'qpause' }))).status, 'PASS');
  const a = await qa(db, plusMin(await nyUtc(db, DAY, '20:45'), -10));
  assert.equal(a.answer, 'assigned'); assert.equal(a.assignment.assignment_id, 'A2');
});

test('8: a pause does not cancel an assignment whose slot has started', async () => {
  const db = await setup();
  const S = await nyUtc(db, DAY, '19:45');
  await qa(db, plusMin(S, -10));
  await edit(db, qeditFile([{ op: 'setting', key: 'paused', old: 'false', new: 'true' }], { kind: 'qpause' }), plusMin(S, 1));
  assert.equal((await assignments(db))[0].state, 'open');
});

test('S10: cap reached and nothing to prepare; a cap raise makes the 7:45pm slot a district story again', async () => {
  const db = await setup({ base: 88, seen: dec3Stories().map(s => s.story_id) });
  assert.equal((await qa(db, await nyUtc(db, DAY, '15:00'))).idle, true);
  assert.equal((await edit(db, qeditFile([{ op: 'setting', key: 'round_cap', old: '88', new: '94' }]), await nyUtc(db, DAY, '15:00'))).status, 'PASS');
  const a = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  assert.equal(a.idle, false); assert.equal(a.assignment.kind, 'story'); assert.equal(a.assignment.unit.unit_id, 'ST-MN12-1852');
});

test('17, S26c: refused (STOPPED): paused in a qedit__ file; a qpause__ file with any other change; bad status, op, column, key (slots too)', async () => {
  const db = await setup();
  stoppedWith(await edit(db, qeditFile([{ op: 'setting', key: 'paused', old: 'false', new: 'true' }])), /qpause/);
  stoppedWith(await edit(db, qeditFile([{ op: 'setting', key: 'paused', old: 'false', new: 'true' },
    { op: 'setting', key: 'round_cap', old: '88', new: '90' }], { kind: 'qpause' })), /qpause/);
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'status', old: 'wait-paywall', new: 'claimed' }])), /status/);
  stoppedWith(await edit(db, qeditFile([{ op: 'delete', unit_id: 'ST-MN06-1852' }])), /op/);
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'zone', old: 'MN06', new: 'MN07' }])), /column/);
  stoppedWith(await edit(db, qeditFile([{ op: 'setting', key: 'slots', old: '', new: '19:45' }])), /setting/);
  stoppedWith(await edit(db, qeditFile([{ op: 'setting', key: 'round_base', old: '80', new: '0' }])), /setting/);
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-XX-1852', col: 'runs', old: '0', new: '1' }])), /unit/);
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '0', new: '1.0' }])), /whole number/);
  stoppedWith(await edit(db, qeditFile([{ op: 'setting', key: 'round_cap', old: '88', new: '12 ' }])), /round_cap/);
  stoppedWith(await edit(db, qeditFile([])), /changes/);
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'status', old: 'wait-paywall', new: 'open' }], { text: '{"format":"nyc-qedit/1"' })), /JSON/);
  const f = qeditFile([{ op: 'set', unit_id: 'ST-MN06-1852', col: 'runs', old: '0', new: '1' }]);
  stoppedWith(await edit(db, { ...f, md5: '0'.repeat(32) }), /md5/);
  stoppedWith(await edit(db, { ...f, name: 'edit__20261210-1500__claude.json' }), /name/);
  assert.equal((await unit(db, 'ST-MN06-1852')).runs, 0);
  assert.equal((await events(db, 'qedit')).length, 0);
});

test('a unit whose year has no story window cannot be opened (1952 and later: v1.12 has no window)', async () => {
  const db = await freshDb10();
  await seedQueue(db, { units: [{ unit_id: 'ST-SQ-1952', status: 'wait-paywall' }] });
  stoppedWith(await edit(db, qeditFile([{ op: 'set', unit_id: 'ST-SQ-1952', col: 'status', old: 'wait-paywall', new: 'open' }])), /window/);
});
