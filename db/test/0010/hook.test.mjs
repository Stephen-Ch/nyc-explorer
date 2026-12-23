// Plan 47 stage 4 part 2 (0010): the hook (H1) through api.put_result. Draft 11 tests 2, 5, 7, 15; section 9 S4, S6, S6b,
// S8, S11, S15, S22; contract C9 13 (superseded), 17 (RUNLOG agreement), 20 (parity linkage).
// Superseded rule as tightened by STORY-PLAN v2.0 part A choice 3 (approved Dec 20): a result for an expired assignment
// is refused whole once ANY newer assignment exists that is not cancelled.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, owner, qa, nyUtc, plusMin, runIdAt, DAY, dec3Units, dec3Stories, q, assignments, events,
  unit, state, storyResult, prescreenResult, sendResult, mirrored } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

const S = {};
async function setup({ units = dec3Units(), stories = dec3Stories(), seed = {} } = {}) {
  const db = await freshDb10({ stories });
  await seedQueue(db, { units, ...seed });
  for (const t of ['19:45', '20:45', '21:45', '22:45', '23:45']) S[t] = await nyUtc(db, DAY, t);
  return db;
}
// hand out the slot and return the assignment
// the copy is fresh before each hand-out (rows from an earlier result were mirrored)
async function handOut(db, t, before = -10) { await mirrored(db); return (await qa(db, plusMin(S[t], before))).assignment; }
const stoppedWith = (r, re) => { assert.equal(r.status, 'STOPPED', JSON.stringify(r)); assert.match(r.reason, re); };
const liveCount = async db => Number((await q(db, `SELECT count(*) n FROM research.tab_row WHERE tab = 'STORIES' AND live`)).rows[0].n);

test('7, S4: a story result applies: rows stored, runs + 1, zero_runs 0, partial, attempts 0, notes, assignment done, events', async () => {
  const db = await setup();
  const a = await handOut(db, '19:45');
  const run = runIdAt(plusMin(S['19:45'], 1));
  const res = storyResult({ a: 1, unit: 'ST-MN12-1852', run, queue: { left_to_do: ['Pfaff cellar', 'Niblo'] },
    stories: [{ lead: 'k1', zone: 'MN12', story_date: '1856-02-01', notes: 'lead k1 | pending hand-read' },
              { lead: 'k2', zone: 'MN12', story_date: '1857-02-01', notes: 'lead k2 | pending hand-read' }] });
  const r = await sendResult(db, res, plusMin(S['19:45'], 35));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.equal(r.hook_result.unit_id, 'ST-MN12-1852');
  const u = await unit(db, 'ST-MN12-1852');
  assert.equal(u.runs, 3); assert.equal(u.zero_runs, 0); assert.equal(u.status, 'partial'); assert.equal(u.attempts, 0);
  assert.equal(u.notes, 'blocked:0 | left: Pfaff cellar; Niblo');
  assert.equal(u.last_run_id, run);
  const [x] = await assignments(db);
  assert.equal(x.state, 'done'); assert.equal(x.run_id, run); assert.ok(x.result_batch_id);
  const ev = await events(db, 'hook');
  assert.ok(ev.length >= 2); assert.ok(ev.every(e => e.editor === `night-${run}`));
  assert.equal(a.assignment_id, 'A1');
});

test('7: a zero-row story result and a prescreen result each update and close their assignment', async () => {
  const db = await setup({ seed: { base: 88 } });
  await handOut(db, '19:45');
  const run = runIdAt(plusMin(S['19:45'], 2));
  const r = await sendResult(db, prescreenResult({ a: 1, run, done: ['ST943', 'ST945'], skipped: ['ST947'] }), plusMin(S['19:45'], 15));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  const seen = (await q(db, `SELECT story_id, done_utc IS NOT NULL done FROM research.prescreen_seen ORDER BY story_id`)).rows;
  assert.deepEqual(seen, [{ story_id: 'ST943', done: true }, { story_id: 'ST945', done: true }, { story_id: 'ST947', done: false }]);
  const sk = (await q(db, `SELECT story_id, evening_date::text d FROM research.prescreen_skip`)).rows;
  assert.deepEqual(sk, [{ story_id: 'ST947', d: DAY }]);
  // zero-row story
  const db2 = await setup();
  await handOut(db2, '19:45');
  const run2 = runIdAt(plusMin(S['19:45'], 1));
  const r2 = await sendResult(db2, storyResult({ a: 1, unit: 'ST-MN12-1852', run: run2 }), plusMin(S['19:45'], 30));
  assert.equal(r2.status, 'PASS', JSON.stringify(r2));
  const u = await unit(db2, 'ST-MN12-1852');
  assert.equal(u.runs, 3); assert.equal(u.zero_runs, 1, '6 leads reached a skeptic and 0 added: zero_runs + 1');
  assert.equal((await assignments(db2))[0].state, 'done');
});

test('7, 22: run_id at slot - 2 and slot + 5 accepted; at slot - 3 and slot + 6 refused (nothing stored)', async () => {
  for (const [m, ok] of [[-2, true], [5, true], [-3, false], [6, false]]) {
    const db = await setup();
    await handOut(db, '19:45');
    const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(plusMin(S['19:45'], m)) }), plusMin(S['19:45'], 30));
    if (ok) assert.equal(r.status, 'PASS', `${m}: ${JSON.stringify(r)}`);
    else { stoppedWith(r, /run window/); assert.equal((await assignments(db))[0].state, 'open'); }
  }
});

test('2: blocked (refused > opened): runs and zero_runs unchanged, blocked_n + 1; blocked twice stops and wins over done', async () => {
  const units = dec3Units();
  units.find(u => u.unit_id === 'ST-MN12-1852').runs = 5;
  const db = await setup({ units });
  await handOut(db, '19:45');
  let r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']), queue: { opened: 1, refused: 3 } }), plusMin(S['19:45'], 30));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  let u = await unit(db, 'ST-MN12-1852');
  assert.equal(u.runs, 5); assert.equal(u.zero_runs, 0); assert.equal(u.blocked_n, 1); assert.equal(u.status, 'partial');
  assert.match(u.notes, /^blocked:1 \| left: /);
  await handOut(db, '20:45');
  r = await sendResult(db, storyResult({ a: 2, unit: 'ST-MN12-1852', run: runIdAt(S['20:45']), queue: { opened: 0, refused: 2 } }), plusMin(S['20:45'], 30));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  u = await unit(db, 'ST-MN12-1852');
  assert.equal(u.status, 'stopped'); assert.equal(u.blocked_n, 2); assert.equal(u.runs, 5);
  assert.match(u.notes, /blocked twice/);
});

test('2: zero_runs: under 6 leads to skeptics leaves it unchanged unless both left lists are empty; two zero runs close the unit', async () => {
  const db = await setup();
  const send = async (a, t, queue) => {
    await handOut(db, t);
    const r = await sendResult(db, storyResult({ a, unit: 'ST-MN12-1852', run: runIdAt(S[t]), queue }), plusMin(S[t], 30));
    assert.equal(r.status, 'PASS', JSON.stringify(r));
    return unit(db, 'ST-MN12-1852');
  };
  let u = await send(1, '19:45', { leads_to_skeptics: 3, left_to_do: ['a'], not_reached: [] });
  assert.equal(u.zero_runs, 0, 'under 6 leads, left_to_do not empty: unchanged'); assert.equal(u.runs, 3);
  u = await send(2, '20:45', { leads_to_skeptics: 3, left_to_do: [], not_reached: [] });
  assert.equal(u.zero_runs, 1, 'under 6 leads but both lists empty: + 1');
  u = await send(3, '21:45', { leads_to_skeptics: 6 });
  assert.equal(u.zero_runs, 2); assert.equal(u.status, 'done', 'zero_runs 2 closes the unit');
});

test('2: a district pending row in its own window and zone sets zero_runs 0; outside the window it does not', async () => {
  const units = dec3Units();
  units.find(u => u.unit_id === 'ST-MN12-1852').zero_runs = 1;
  const db = await setup({ units });
  await handOut(db, '19:45');
  await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']), queue: { leads_to_skeptics: 2, left_to_do: ['x'] },
    stories: [{ lead: 'o1', zone: 'MN12', story_date: '1880-01-01', notes: 'lead o1 | pending hand-read' }] }), plusMin(S['19:45'], 30));
  assert.equal((await unit(db, 'ST-MN12-1852')).zero_runs, 1, 'an 1880 row is outside the 1852 window: no change (under 6 leads)');
  await handOut(db, '20:45');
  await sendResult(db, storyResult({ a: 2, unit: 'ST-MN12-1852', run: runIdAt(S['20:45']), queue: { leads_to_skeptics: 2, left_to_do: ['x'] },
    stories: [{ lead: 'o2', zone: 'MN12', story_date: '1860-01-01', notes: 'lead o2 | pending hand-read' }] }), plusMin(S['20:45'], 30));
  assert.equal((await unit(db, 'ST-MN12-1852')).zero_runs, 0);
});

test('2: 8 delights close a box unit, never one whose focus starts reopened:; runs cap 6 closes with note "runs cap"', async () => {
  const units = dec3Units();
  units.find(u => u.unit_id === 'ST-SQ-1852').status = 'partial';
  units.find(u => u.unit_id === 'ST-N-1852').status = 'partial';
  units.find(u => u.unit_id === 'ST-N-1852').focus = 'reopened: Union Place';
  const stories = [...dec3Stories(),
    ...Array.from({ length: 7 }, (_, i) => ({ story_id: `ST${800 + i}`, zone: 'SQ', story_date: '1850-01-01', tier: 'delight' })),
    ...Array.from({ length: 7 }, (_, i) => ({ story_id: `ST${820 + i}`, zone: 'N', story_date: '1850-01-01', tier: 'delight' }))];
  const db = await setup({ units, stories });
  await handOut(db, '19:45');
  await sendResult(db, storyResult({ a: 1, unit: 'ST-SQ-1852', run: runIdAt(S['19:45']), stories: [{ lead: 'd1', zone: 'SQ', story_date: '1851-01-01', tier: 'delight' }] }), plusMin(S['19:45'], 30));
  assert.equal((await unit(db, 'ST-SQ-1852')).status, 'done');
  await handOut(db, '20:45');
  await sendResult(db, storyResult({ a: 2, unit: 'ST-N-1852', run: runIdAt(S['20:45']), stories: [{ lead: 'd2', zone: 'N', story_date: '1851-01-01', tier: 'delight' }] }), plusMin(S['20:45'], 30));
  const n = await unit(db, 'ST-N-1852');
  assert.equal(n.status, 'partial', '8 delights but reopened: focus'); assert.equal(n.zero_runs, 0);
  // runs cap
  await q(db, `UPDATE research.story_unit SET runs = 5 WHERE unit_id = 'ST-N-1852'`);
  await handOut(db, '21:45');
  await sendResult(db, storyResult({ a: 3, unit: 'ST-N-1852', run: runIdAt(S['21:45']), stories: [{ lead: 'd3', zone: 'N', story_date: '1851-01-01', tier: 'delight' }] }), plusMin(S['21:45'], 30));
  const n2 = await unit(db, 'ST-N-1852');
  assert.equal(n2.status, 'done'); assert.equal(n2.runs, 6); assert.match(n2.notes, /runs cap/);
});

test('2: notes cut at 300 characters; S11: a result on a unit Claude set to done keeps done and updates counts', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  await q(db, `UPDATE research.story_unit SET status = 'done' WHERE unit_id = 'ST-MN12-1852'`);
  await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']), queue: { left_to_do: ['y'.repeat(500)] } }), plusMin(S['19:45'], 30));
  const u = await unit(db, 'ST-MN12-1852');
  assert.equal(u.status, 'done'); assert.equal(u.runs, 3); assert.equal(u.notes.length, 300);
});

test('5, S6: a result for an expired assignment with no newer assignment applies whole', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  await q(db, `UPDATE research.assignment SET state = 'expired', closed_utc = expires_utc WHERE assignment_id = 'A1'`);
  const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']) }), plusMin(S['20:45'], 16));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.equal((await unit(db, 'ST-MN12-1852')).runs, 3);
  assert.equal((await assignments(db))[0].state, 'done');
});

test('5, S6b, C9 13: superseded: A1 expired and a newer assignment exists (open, expired or done; any unit or kind): STOPPED, nothing stored', async () => {
  for (const newer of ['open', 'expired', 'done']) {
    const db = await setup();
    await handOut(db, '19:45');
    await handOut(db, '20:45', -14);  // A1 expires, A2 handed out
    if (newer !== 'open') await q(db, `UPDATE research.assignment SET state = $1, closed_utc = now() WHERE assignment_id = 'A2'`, [newer]);
    const rows = await liveCount(db), st = await state(db);
    const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']),
      stories: [{ lead: 's1', zone: 'MN12', story_date: '1856-01-01', notes: 'lead s1 | pending hand-read' }] }), plusMin(S['20:45'], 5));
    stoppedWith(r, /superseded/);
    assert.equal(await liveCount(db), rows, newer);
    assert.equal((await unit(db, 'ST-MN12-1852')).runs, 2);
    assert.equal((await state(db)).version, st.version, 'queue_state unchanged');
  }
});

test('5, S6b (v2.0 choice 3): superseded also when the newer assignment is another unit or a prescreen', async () => {
  for (const other of ['unit', 'prescreen']) {
    const db = await setup();
    await handOut(db, '19:45');
    // before the 8:45 hand-out: ST-MN12-1852 closed by hand (another unit is next) or the round cap reached (a prescreen is next)
    if (other === 'unit') await q(db, `UPDATE research.story_unit SET status = 'done' WHERE unit_id = 'ST-MN12-1852'`);
    else await q(db, `UPDATE research.queue_state SET round_base = 88`);
    const a2 = await handOut(db, '20:45', -14);
    if (other === 'unit') assert.equal(a2.unit.unit_id, 'ST-MN12-1902'); else assert.equal(a2.kind, 'prescreen');
    const rows = await liveCount(db);
    const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']),
      stories: [{ lead: 's1', zone: 'MN12', story_date: '1856-01-01', notes: 'lead s1 | pending hand-read' }] }), plusMin(S['20:45'], 5));
    stoppedWith(r, /superseded/);
    assert.equal(await liveCount(db), rows, other);
  }
});

test('S15: a superseded prescreen result adds no skip and no done', async () => {
  const db = await setup({ seed: { base: 88 } });
  await handOut(db, '22:45');
  const a2 = await handOut(db, '23:45', -14);   // A1 expires, A2 (same ids) handed out
  assert.equal(a2.kind, 'prescreen');
  const r = await sendResult(db, prescreenResult({ a: 1, run: runIdAt(S['22:45']), done: ['ST945'], skipped: ['ST943'] }), plusMin(S['23:45'], 5));
  stoppedWith(r, /superseded/);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.prescreen_skip`)).rows[0].n, 0);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.prescreen_seen`)).rows[0].n, 0);
});

test('C9 13: with the newer assignment cancelled, the older expired result applies whole', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  await handOut(db, '20:45', -14);
  await q(db, `UPDATE research.assignment SET state = 'cancelled', closed_utc = now() WHERE assignment_id = 'A2'`);
  const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']) }), plusMin(S['20:45'], 5));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
});

test('S15: skips count once per (story, evening date), a result after midnight keeps its evening date; two evenings finish an id', async () => {
  const db = await setup({ seed: { base: 88 } });
  await handOut(db, '22:45');
  await sendResult(db, prescreenResult({ a: 1, run: runIdAt(S['22:45']), done: ['ST945'], skipped: ['ST943'] }), plusMin(S['22:45'], 15));
  await handOut(db, '23:45');
  // the 11:45pm result lands at 12:05am: still the same evening date
  await sendResult(db, prescreenResult({ a: 2, run: runIdAt(S['23:45']), done: [], skipped: ['ST943'] }), plusMin(S['23:45'], 20));
  let sk = (await q(db, `SELECT evening_date::text d FROM research.prescreen_skip WHERE story_id = 'ST943'`)).rows;
  assert.deepEqual(sk.map(x => x.d), [DAY]);
  let c = (await q(db, `SELECT research.queue_choose() r`)).rows[0].r;
  assert.ok(c.prescreen_ids.includes('ST943'), 'one evening date: still a candidate');
  // next evening
  const S2 = await nyUtc(db, '2026-12-11', '19:45');
  await qa(db, plusMin(S2, -10));
  await sendResult(db, prescreenResult({ a: 3, run: runIdAt(S2), done: [], skipped: ['ST943'] }), plusMin(S2, 15));
  sk = (await q(db, `SELECT evening_date::text d FROM research.prescreen_skip WHERE story_id = 'ST943' ORDER BY 1`)).rows;
  assert.deepEqual(sk.map(x => x.d), [DAY, '2026-12-11']);
  c = (await q(db, `SELECT research.queue_choose() r`)).rows[0].r;
  assert.ok(!c.prescreen_ids.includes('ST943'), 'two evening dates: finished');
});

test('S8: a dead prescreen leaves the ids; the next slot hands out a prescreen with the same ids', async () => {
  const db = await setup({ seed: { base: 88 } });
  const a1 = await handOut(db, '19:45');
  const a2 = await handOut(db, '20:45', -14);
  assert.equal(a2.kind, 'prescreen'); assert.deepEqual(a2.prescreen_ids, a1.prescreen_ids);
});

test('15: must fail, nothing stored: unknown, done or cancelled assignment; kind or unit mismatch; bad queue shape; district delight row', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const run = runIdAt(S['19:45']), at = plusMin(S['19:45'], 30);
  const rows = await liveCount(db);
  stoppedWith(await sendResult(db, storyResult({ a: 7, unit: 'ST-MN12-1852', run }), at), /unknown assignment/);
  stoppedWith(await sendResult(db, prescreenResult({ a: 1, run }), at), /kind/);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1902', run }), at), /unit/);
  for (const bad of [{ opened: -1 }, { opened: 100 }, { refused: '3' }, { left_to_do: 'text' }, { left_to_do: [1] }, { extra: 1 }]) {
    stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, queue: bad }), at), /queue/);
  }
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, stories: [{ lead: 'z1', zone: 'MN12', tier: 'delight' }] }), at), /delight/);
  assert.equal(await liveCount(db), rows);
  await q(db, `UPDATE research.assignment SET state = 'cancelled', closed_utc = now()`);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run }), at), /cancelled/);
  await q(db, `UPDATE research.assignment SET state = 'done', closed_utc = now()`);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, queue: { opened: 4 } }), at), /done/);
  assert.equal(await liveCount(db), rows);
  assert.equal((await unit(db, 'ST-MN12-1852')).runs, 2);
});

test('15, C9 17: RUNLOG agreement: another unit id, another marker, a run_id that is not the file run_id: STOPPED', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const run = runIdAt(S['19:45']), at = plusMin(S['19:45'], 30);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, runlogUnit: 'ST-MN12-1902' }), at), /RUNLOG/);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, runlogNote: 'story-run: unit ST-MN12-1902, delights A0 B0' }), at), /RUNLOG/);
  stoppedWith(await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run, runlogNote: 'prescreen-run: start' }), at), /RUNLOG/);
  const r = storyResult({ a: 1, unit: 'ST-MN12-1852', run });
  r.logs.runlog[0].run_id = 'run-20261211T004600Z';
  stoppedWith(await sendResult(db, r, at), /RUNLOG/);
  assert.equal((await assignments(db))[0].state, 'open');
});

test('15, C9 17, C9 20: prescreen RUNLOG: missing start row, done or skipped ids that differ from queue, wrong order or linkage: STOPPED', async () => {
  const db = await setup({ seed: { base: 88 } });
  await handOut(db, '19:45');
  const run = runIdAt(S['19:45']), at = plusMin(S['19:45'], 15);
  const base = () => prescreenResult({ a: 1, run, done: ['ST943'], skipped: ['ST945'] });
  // done ids differ
  stoppedWith(await sendResult(db, prescreenResult({ a: 1, run, done: ['ST943'], skipped: ['ST945'], endNote: 'prescreen-run: end done ST947 | skipped ST945' }), at), /RUNLOG/);
  // skipped ids differ
  stoppedWith(await sendResult(db, prescreenResult({ a: 1, run, done: ['ST943'], skipped: ['ST945'], endNote: 'prescreen-run: end done ST943 | skipped -' }), at), /RUNLOG/);
  // start row missing (two end rows)
  let r = base(); r.logs.runlog[0].note = r.logs.runlog[1].note.replace('runlog.2', 'runlog.1');
  stoppedWith(await sendResult(db, r, at), /RUNLOG/);
  // order swapped (end first, then start), keys still right by position
  r = base(); const [s0, e0] = r.logs.runlog;
  r.logs.runlog = [{ ...e0, note: e0.note.replace('runlog.2', 'runlog.1') }, { ...s0, note: s0.note.replace('runlog.1', 'runlog.2') }];
  stoppedWith(await sendResult(db, r, at), /RUNLOG/);
  // linkage: the start row names another run_id
  r = base(); r.logs.runlog[0].run_id = 'run-20261210T000000Z';
  stoppedWith(await sendResult(db, r, at), /RUNLOG/);
  // unit_id column C is not prescreen
  r = base(); r.logs.runlog[1].unit_id = 'ST-MN12-1852';
  stoppedWith(await sendResult(db, r, at), /RUNLOG/);
  // ids outside the assignment's list, or in both lists
  stoppedWith(await sendResult(db, prescreenResult({ a: 1, run, done: ['ST962'], skipped: [] }), at), /queue/);
  stoppedWith(await sendResult(db, prescreenResult({ a: 1, run, done: ['ST943'], skipped: ['ST943'] }), at), /queue/);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.prescreen_seen`)).rows[0].n, 0);
  assert.equal((await sendResult(db, base(), at)).status, 'PASS');
});

test('7: a story id in story_ids that the hook cannot see is refused (the hook reads live_story_rows)', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const c = await owner(db);
  try {
    // call the hook directly as nyc_wdoor inside a batch that wrote nothing: the named id is not visible
    await c.query('BEGIN');
    await c.query(`SET LOCAL ROLE nyc_wdoor`);
    await assert.rejects(c.query(`SELECT research.queue_hook(1, 'A1', 'night-x', $1::jsonb)`,
      [JSON.stringify({ kind: 'story', run_id: runIdAt(S['19:45']), story_ids: ['ST999'], lead_map: {},
        queue: { unit_id: 'ST-MN12-1852', opened: 1, refused: 0, leads_to_skeptics: 6, left_to_do: [], not_reached: [] },
        runlog: [{ time: 'x', run_id: runIdAt(S['19:45']), unit_id: 'ST-MN12-1852', note: 'story-run: unit ST-MN12-1852, x | key:A1.runlog.1' }] })]),
      /not visible/);
    await c.query('ROLLBACK');
  } finally { await c.end(); }
});

test('7: the hook rolls back with its batch (a later failure in put_result leaves no queue change)', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  // make finish_import fail after the hook: a STORY_TEXT key clash is refused by part 1 after the hook ran? use a
  // trigger that raises after the queue update instead: the assignment row update is followed by a deliberate failure
  await q(db, `CREATE FUNCTION research.t_fail() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'RETRY: injected after hook'; END$$`);
  await q(db, `CREATE TRIGGER t_fail AFTER UPDATE ON research.assignment FOR EACH ROW WHEN (NEW.state = 'done') EXECUTE FUNCTION research.t_fail()`);
  const st = await state(db);
  const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']) }), plusMin(S['19:45'], 30));
  assert.equal(r.status, 'RETRY');
  assert.equal((await unit(db, 'ST-MN12-1852')).runs, 2);
  assert.equal((await state(db)).version, st.version);
  assert.equal((await events(db, 'hook')).length, 0);
});

test('S23 (database share), C9 9: fence closed: next_assignment, put_queue_edit and the hook answer STOPPED fenced; final_queue_event set', async () => {
  const db = await setup();
  await handOut(db, '19:45');
  const last = Number((await q(db, `SELECT max(event_id) m FROM research.queue_event`)).rows[0].m);
  const f = (await q(db, `SELECT research.close_writer_fence('test way back') r`)).rows[0].r;
  assert.equal(Number(f.final_queue_event), last);
  const a = await qa(db, plusMin(S['20:45'], -10));
  assert.equal(a.status, 'STOPPED'); assert.match(a.reason, /fenced/);
  const r = await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S['19:45']) }), plusMin(S['19:45'], 30));
  stoppedWith(r, /fenced/);
});
