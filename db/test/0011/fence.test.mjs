// STORY-PLAN v2.0 part B, ChatGPT round 1 blocker B1 (0011 edit fence): a night result is refused whole when any edit
// (a STORIES edit file or a qedit file) was applied after its assignment was handed out. Both sides of the boundary.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, qa, wr, withWr, nyUtc, plusMin, runIdAt, DAY, dec3Units, dec3Stories, q, assignments, unit, state,
  storyResult, sendResult, mirrored, qeditFile, putQueueEdit, applyFile } from '../0010/helpers10.mjs';
import { fileArgs, putEdit, putResult } from '../0009/helpers9.mjs';

before(requireIsolated);
after(cleanup);

const M11 = '0011_edit_fence.sql', M11_DOWN = '0011_edit_fence.down.sql';
const S = {};
async function setup({ seed = {}, apply11 = true } = {}) {
  const db = await freshDb10({ stories: dec3Stories() });
  await seedQueue(db, { units: dec3Units(), ...seed });
  if (apply11) await applyFile(db, M11);
  for (const t of ['19:45', '20:45', '21:45', '22:45', '23:45']) S[t] = await nyUtc(db, DAY, t);
  return db;
}
async function handOut(db, t, before = -10) { await mirrored(db); return (await qa(db, plusMin(S[t], before))).assignment; }
const stoppedWith = (r, re) => { assert.equal(r.status, 'STOPPED', JSON.stringify(r)); assert.match(r.reason, re); };
const liveCount = async db => Number((await q(db, `SELECT count(*) n FROM research.tab_row WHERE tab = 'STORIES' AND live`)).rows[0].n);
const liveNotes = async (db, id) => (await q(db, `SELECT row_raw->>'notes' n FROM research.tab_row WHERE tab = 'STORIES' AND live AND row_key = $1`, [id])).rows[0].n;
// a STORIES edit (notes of a pending row) through api.put_edit
async function storyEdit(db, now, { bad = false } = {}) {
  const old = bad ? 'not the live value' : await liveNotes(db, 'ST943');
  const f = fileArgs({ format: 'nyc-edit/1', editor: 'claude-day', why: 'test',
    changes: [{ op: 'edit', tab: 'STORIES', key: 'ST943', col: 'notes', old, new: old + ' | day note' }] });
  return withWr(db, now, c => putEdit(c, f));
}
const qedit = (db, now, ch = [{ op: 'setting', key: 'round_cap', old: '88', new: '90' }], kind = 'qedit') =>
  withWr(db, now, c => putQueueEdit(c, qeditFile(ch, { kind })));
const result = (a, t, runAt = 1) => storyResult({ a, unit: 'ST-MN12-1852', run: runIdAt(plusMin(S[t], runAt)),
  stories: [{ lead: 'f1', zone: 'MN12', story_date: '1856-01-01', notes: 'lead f1 | pending hand-read' }] });

async function assertNothingStored(db, before) {
  assert.equal(await liveCount(db), before.rows);
  assert.equal((await unit(db, 'ST-MN12-1852')).runs, before.runs);
  assert.equal((await state(db)).version, before.version, 'queue_state unchanged');
  assert.notEqual((await assignments(db))[0].state, 'done');
}
const snap = async db => ({ rows: await liveCount(db), runs: (await unit(db, 'ST-MN12-1852')).runs, version: (await state(db)).version });

test('B1: a STORIES edit applied after the hand-out: the result is STOPPED "edited since hand-out", nothing stored', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const e = await storyEdit(db, plusMin(S['19:45'], 10));
  assert.equal(e.status, 'PASS', JSON.stringify(e));
  const b = await snap(db);
  stoppedWith(await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35)), /edited since hand-out/);
  await assertNothingStored(db, b);
});

test('B1: a qedit applied after the hand-out: STOPPED, nothing stored', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const e = await qedit(db, plusMin(S['19:45'], 10));
  assert.equal(e.status, 'PASS', JSON.stringify(e));
  const b = await snap(db);
  stoppedWith(await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35)), /edited since hand-out/);
  await assertNothingStored(db, b);
});

test('boundary: edits applied before the hand-out do not stop the result (PASS)', async () => {
  const db = await setup();
  assert.equal((await storyEdit(db, plusMin(S['19:45'], -60))).status, 'PASS');
  assert.equal((await qedit(db, plusMin(S['19:45'], -55))).status, 'PASS');
  const a = await handOut(db, '19:45');
  const x = (await assignments(db))[0];
  assert.ok(Number(x.edit_log_mark) > 0 && Number(x.qedit_file_mark) > 0, 'marks taken at hand-out');
  const r = await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.equal((await assignments(db))[0].state, 'done'); assert.equal(a.assignment_id, 'A1');
});

test('not edits: a refused edit file and a qpause file after the hand-out leave the result applicable (PASS)', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  assert.equal((await storyEdit(db, plusMin(S['19:45'], 5), { bad: true })).status, 'STOPPED');
  assert.equal((await qedit(db, plusMin(S['19:45'], 6), [{ op: 'setting', key: 'round_cap', old: '1', new: '2' }])).status, 'STOPPED');
  const p = await qedit(db, plusMin(S['19:45'], 7), [{ op: 'setting', key: 'paused', old: 'false', new: 'true' }], 'qpause');
  assert.equal(p.status, 'PASS', JSON.stringify(p));
  const r = await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
});

test('B1 late last slot: 11:45pm assignment expires with no newer one; a day edit lands; the late result is STOPPED. Without the edit it applies (the old rule)', async () => {
  for (const withEdit of [true, false]) {
    const db = await setup();
    await handOut(db, '23:45');
    const morning = plusMin(S['23:45'], 7 * 60 + 15);       // about 7am the next day, after quiet hours
    // the tick next morning expires A1 (nothing is handed out by day: no slot)
    await qa(db, morning);
    assert.equal((await assignments(db))[0].state, 'expired');
    assert.equal((await assignments(db)).length, 1, 'no newer assignment, so the superseded rule cannot help');
    if (withEdit) assert.equal((await storyEdit(db, plusMin(morning, 1))).status, 'PASS');
    const b = await snap(db);
    const r = await sendResult(db, result(1, '23:45'), plusMin(morning, 5));
    if (withEdit) { stoppedWith(r, /edited since hand-out/); await assertNothingStored(db, b); }
    else { assert.equal(r.status, 'PASS', JSON.stringify(r)); assert.equal((await assignments(db))[0].state, 'done'); }
  }
});

test('both arrival orders: result first then edit (both apply); edit first then result (result refused, edit kept)', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  assert.equal((await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35))).status, 'PASS');
  assert.equal((await storyEdit(db, plusMin(S['19:45'], 50))).status, 'PASS');
  const db2 = await setup();
  await handOut(db2, '19:45');
  assert.equal((await storyEdit(db2, plusMin(S['19:45'], 30))).status, 'PASS');
  stoppedWith(await sendResult(db2, result(1, '19:45'), plusMin(S['19:45'], 35)), /edited since hand-out/);
  assert.match(await liveNotes(db2, 'ST943'), /day note$/, 'the edit stays');
});

test('the marks never change, even by owner SQL; 0011 refuses while a result could still come, and marks older assignments', async () => {
  const db = await setup({ apply11: false });
  S['19:45'] = await nyUtc(db, DAY, '19:45');
  assert.equal((await storyEdit(db, plusMin(S['19:45'], -60))).status, 'PASS');
  await handOut(db, '19:45');
  await assert.rejects(applyFile(db, M11), /not done/, 'open assignment: refused');
  assert.equal((await q(db, `SELECT count(*)::int n FROM core.schema_migrations WHERE version = '0011'`)).rows[0].n, 0);
  assert.equal((await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35))).status, 'PASS');
  await applyFile(db, M11);
  const x = (await assignments(db))[0];
  assert.ok(Number(x.edit_log_mark) > 0, 'existing assignment marked with the edits so far');
  await assert.rejects(q(db, `UPDATE research.assignment SET edit_log_mark = 0`), /never change/);
});

test('way back: 0011.down removes the fence (then a late edited result applies as under 0010); up again works', async () => {
  const db = await setup();
  await applyFile(db, M11_DOWN);
  const cols = (await q(db, `SELECT count(*)::int n FROM information_schema.columns WHERE table_schema = 'research' AND table_name = 'assignment' AND column_name LIKE '%mark'`)).rows[0].n;
  assert.equal(cols, 0);
  await handOut(db, '19:45');
  assert.equal((await storyEdit(db, plusMin(S['19:45'], 10))).status, 'PASS');
  assert.equal((await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35))).status, 'PASS');
  await applyFile(db, M11);
  assert.equal((await q(db, `SELECT count(*)::int n FROM core.schema_migrations WHERE version = '0011'`)).rows[0].n, 1);
});

// ChatGPT round 2 B1: the fence is atomic because of the existing locks. put_edit and put_result take the import lock;
// put_queue_edit, next_assignment and the hook take the queue lock. So an edit cannot commit between the hook's fence
// check and the result's commit, and story edits (and qedits) commit one at a time, in id order.
async function storyEditOpen(db, now) {             // an edit applied in an open transaction (holds the import lock)
  const c = await wr(db, now);
  await c.query('BEGIN');
  const old = await liveNotes(db, 'ST943');
  const f = fileArgs({ format: 'nyc-edit/1', editor: 'claude-day', why: 'test',
    changes: [{ op: 'edit', tab: 'STORIES', key: 'ST943', col: 'notes', old, new: old + ' | overlap' }] });
  const r = await putEdit(c, f);
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  return c;
}

test('overlap: an edit in flight while the hand-out commits counts as after it (result STOPPED)', async () => {
  const db = await setup();
  const c = await storyEditOpen(db, plusMin(S['19:45'], -12));
  await handOut(db, '19:45');                       // queue lock only: not blocked by the edit; marks taken now
  await c.query('COMMIT'); await c.end();
  const x = (await assignments(db))[0];
  const editId = Number((await q(db, `SELECT max(log_id) m FROM research.writer_log WHERE fn = 'put_edit' AND outcome = 'PASS'`)).rows[0].m);
  assert.ok(editId > Number(x.edit_log_mark), 'the in-flight edit is newer than the mark');
  stoppedWith(await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35)), /edited since hand-out/);
});

test('overlap: a result cannot commit while a STORIES edit or a qedit holds its lock (RETRY), and is STOPPED once the edit commits', async () => {
  for (const kind of ['story', 'qedit']) {
    const db = await setup();
    await handOut(db, '19:45');
    let c;
    if (kind === 'story') c = await storyEditOpen(db, plusMin(S['19:45'], 10));
    else {
      c = await wr(db, plusMin(S['19:45'], 10)); await c.query('BEGIN');
      assert.equal((await putQueueEdit(c, qeditFile([{ op: 'setting', key: 'round_cap', old: '88', new: '90' }]))).status, 'PASS');
    }
    const r1 = await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 35));
    assert.equal(r1.status, 'RETRY', kind + ': ' + JSON.stringify(r1));
    await c.query('COMMIT'); await c.end();
    stoppedWith(await sendResult(db, result(1, '19:45'), plusMin(S['19:45'], 36)), /edited since hand-out/);
  }
});

test('overlap, result wins (ChatGPT B1 r1): while a result holds its locks, a STORIES edit and a qedit answer RETRY; after the result commits they apply', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const c = await wr(db, plusMin(S['19:45'], 35));
  await c.query('BEGIN');
  const r = await putResult(c, fileArgs(result(1, '19:45')));
  assert.equal(r.status, 'PASS', JSON.stringify(r));          // applied, not yet committed: import and queue locks held
  const e1 = await storyEdit(db, plusMin(S['19:45'], 36));
  assert.equal(e1.status, 'RETRY', 'story edit waits for the import lock: ' + JSON.stringify(e1));
  const e2 = await qedit(db, plusMin(S['19:45'], 36));
  assert.equal(e2.status, 'RETRY', 'qedit waits for the queue lock: ' + JSON.stringify(e2));
  await c.query('COMMIT'); await c.end();
  assert.equal((await assignments(db))[0].state, 'done');
  assert.equal((await storyEdit(db, plusMin(S['19:45'], 50))).status, 'PASS');
  assert.equal((await qedit(db, plusMin(S['19:45'], 51))).status, 'PASS');
  assert.equal((await assignments(db))[0].state, 'done', 'the applied result stays');
});
