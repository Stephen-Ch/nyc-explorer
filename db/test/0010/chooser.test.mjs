// Plan 47 stage 4 part 2 (0010): the chooser, the handout and the slots.
// Draft 11 tests 1, 6, 18 and section 9 S1, S7, S9; amendment 1 rule A2 (a held row is never a prescreen candidate).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, owner, wr, withWr, nextAssignment, qa, nyUtc, plusMin, DAY, PENDING, dec3Units, dec3Stories,
  q, assignments, events, fileArgs, unit } from './helpers10.mjs';
import { putEdit } from '../0009/helpers9.mjs';

before(requireIsolated);
after(cleanup);

const choose = async (db, now) => { const c = await owner(db, now); try { return (await c.query('SELECT research.queue_choose() AS r')).rows[0].r; } finally { await c.end(); } };
const slotLog = async db => (await q(db, 'SELECT * FROM research.slot_log ORDER BY slot_utc')).rows;
async function dec3(opts = {}) {
  const db = await freshDb10({ stories: opts.stories ?? dec3Stories() });
  await seedQueue(db, { units: opts.units ?? dec3Units(), ...opts.seed });
  return db;
}

test('1: Dec 3 fixture picks ST-MN12-1852 (box units done, district partial before open in the same district)', async () => {
  const db = await dec3();
  const r = await choose(db);
  assert.equal(r.kind, 'story'); assert.equal(r.unit_id, 'ST-MN12-1852');
});

test('1: box before district; partial before open among boxes (sheet order otherwise); waiting, stopped and done never chosen', async () => {
  const units = dec3Units();
  units.find(u => u.unit_id === 'ST-N-1877').status = 'open';
  units.find(u => u.unit_id === 'ST-W-1902').status = 'partial';
  const db = await dec3({ units });
  assert.equal((await choose(db)).unit_id, 'ST-W-1902', 'a partial box unit beats an earlier open box unit');
  await q(db, `UPDATE research.story_unit SET status = 'done' WHERE unit_id = 'ST-W-1902'`);
  assert.equal((await choose(db)).unit_id, 'ST-N-1877', 'then the first open box unit, before any district');
  await q(db, `UPDATE research.story_unit SET status = 'wait-places' WHERE unit_id = 'ST-N-1877'`);
  assert.equal((await choose(db)).unit_id, 'ST-MN12-1852');
});

test('1: district order: district number, then partial before open, then year', async () => {
  const units = dec3Units();
  units.push({ unit_id: 'ST-MN03-1902', status: 'open' }, { unit_id: 'ST-MN03-1877', status: 'open' }, { unit_id: 'ST-MN03-1852', status: 'open' });
  units.find(u => u.unit_id === 'ST-MN03-1852').status = 'wait-places';
  const db = await dec3({ units: units.filter((u, i, a) => a.findIndex(x => x.unit_id === u.unit_id) === i) });
  assert.equal((await choose(db)).unit_id, 'ST-MN03-1877', 'lowest district first, then year (1852 is waiting)');
  await q(db, `UPDATE research.story_unit SET status = 'partial' WHERE unit_id = 'ST-MN03-1902'`);
  assert.equal((await choose(db)).unit_id, 'ST-MN03-1902', 'partial before open in the same district');
  await q(db, `UPDATE research.story_unit SET status = 'stopped' WHERE unit_id LIKE 'ST-MN03-%'`);
  assert.equal((await choose(db)).unit_id, 'ST-MN12-1852');
});

test('1, S7: at the round cap a district pick becomes a prescreen of the 9 oldest pending ids (then lowest id)', async () => {
  const db = await dec3({ seed: { base: 88 } });
  const r = await choose(db);
  assert.equal(r.kind, 'prescreen');
  assert.deepEqual(r.prescreen_ids, ['ST943', 'ST945', 'ST947', 'ST949', 'ST950', 'ST951', 'ST952', 'ST953', 'ST955']);
});

test('S7: 8 district story results since cutover (80 + 8 = 88) give the same prescreen; box results and prescreens do not count', async () => {
  const db = await dec3();
  const c = await owner(db);
  try {
    for (let i = 1; i <= 10; i++) {
      const kind = i === 9 ? 'prescreen' : 'story', u = i === 10 ? 'ST-SQ-1852' : kind === 'story' ? 'ST-MN12-1852' : null;
      await c.query(`INSERT INTO research.assignment (assignment_num, assignment_id, kind, unit_id, slot_utc, made_utc, expires_utc, state, closed_utc, handed)
        VALUES ($1::bigint, 'A' || $1::text, $2, $3, $4::timestamptz, $4::timestamptz - interval '40 minutes', $4::timestamptz + interval '45 minutes', 'done', $4::timestamptz, '{}')`,
        [i, kind, u, `2026-11-${String(i).padStart(2, '0')}T01:45:00Z`]);
    }
  } finally { await c.end(); }
  const r = await choose(db);
  assert.equal(r.kind, 'prescreen', JSON.stringify(r));
  assert.equal(r.round_count, 88);
});

test('1: finished ids are left out: done, or skipped on 2 different evening dates; one skip date is not enough', async () => {
  const db = await dec3({ seed: { base: 88, seen: ['ST943'] } });
  await q(db, `INSERT INTO research.prescreen_seen (story_id, done_utc, assignment_id) VALUES ('ST945', NULL, 'A1'), ('ST947', NULL, 'A1')`);
  await q(db, `INSERT INTO research.prescreen_skip (story_id, evening_date, assignment_id) VALUES ('ST945', '2026-12-01', 'A1'), ('ST945', '2026-12-02', 'A2'), ('ST947', '2026-12-01', 'A1')`);
  const r = await choose(db);
  assert.deepEqual(r.prescreen_ids, ['ST947', 'ST949', 'ST950', 'ST951', 'ST952', 'ST953', 'ST955', 'ST956', 'ST958']);
});

test('A2 (amendment 1): a held row is never a prescreen candidate', async () => {
  const db = await dec3({ seed: { base: 88, holds: ['ST945', 'ST950'] } });
  const r = await choose(db);
  assert.deepEqual(r.prescreen_ids, ['ST943', 'ST947', 'ST949', 'ST951', 'ST952', 'ST953', 'ST955', 'ST956', 'ST958']);
});

test('1, S9: nothing rows: queue finished; cap reached with every pending id finished (or held); idle true outside any slot', async () => {
  const done = dec3Units().map(u => ({ ...u, status: ['open', 'partial'].includes(u.status) ? 'done' : u.status }));
  let db = await dec3({ units: done });
  let r = await choose(db);
  assert.equal(r.kind, 'nothing'); assert.equal(r.reason, 'nothing: queue finished');
  let a = await qa(db, plusMin(await nyUtc(db, DAY, '15:00'), 0));
  assert.equal(a.idle, true); assert.equal(a.assignment, null);
  db = await dec3({ seed: { base: 88, seen: PENDING.slice(0, 10), holds: PENDING.slice(10) } });
  r = await choose(db);
  assert.equal(r.kind, 'nothing'); assert.equal(r.reason, 'nothing: round cap reached, no pages to prepare');
  a = await qa(db, await nyUtc(db, DAY, '15:00'));
  assert.equal(a.idle, true);
  assert.match(a.status_text, /pending 3 \(held 3\)/);
});

test('6, S1: the 7:45pm slot is decided between S - 40 and S + 2 (S + 1 still decides); one slot_log row per slot', async () => {
  const db = await dec3();
  const S = await nyUtc(db, DAY, '19:45');
  let r = await qa(db, plusMin(S, -41));
  assert.equal(r.assignment, null); assert.equal((await slotLog(db)).length, 0);
  r = await qa(db, plusMin(S, 1));
  assert.equal(r.status, 'PASS'); assert.equal(r.answer, 'assigned');
  assert.equal(r.assignment.assignment_id, 'A1'); assert.equal(r.assignment.kind, 'story'); assert.equal(r.assignment.unit.unit_id, 'ST-MN12-1852');
  assert.equal(r.assignment.slot_utc, S); assert.equal(r.assignment.expires_utc, plusMin(S, 45));
  // a lost reply: the same open assignment again, no new slot row
  const again = await qa(db, plusMin(S, 2));
  assert.equal(again.answer, 'open'); assert.deepEqual(again.assignment, r.assignment);
  assert.equal((await slotLog(db)).length, 1);
  assert.equal((await events(db, 'assign')).length, 1);
});

test('6: no slot outside S - 40 to S + 2; at S - 40 it decides', async () => {
  const db = await dec3();
  const S = await nyUtc(db, DAY, '20:45');
  assert.equal((await qa(db, plusMin(S, 3))).assignment, null, 'S + 3 of 8:45 is outside');
  const db2 = await dec3();
  const r = await qa(db2, plusMin(S, -40));
  assert.equal(r.assignment.slot_utc, S);
});

test('6: nothing while paused; no slot_log row', async () => {
  const db = await dec3({ seed: { paused: true } });
  const S = await nyUtc(db, DAY, '19:45');
  const r = await qa(db, S);
  assert.equal(r.answer, 'paused'); assert.equal(r.paused, true); assert.equal(r.assignment, null);
  assert.equal((await slotLog(db)).length, 0); assert.equal((await assignments(db)).length, 0);
});

test('6, S21: a stale copy decides nothing (wait, no slot_log row); once fresh the slot is decided', async () => {
  const db = await dec3();
  await q(db, `INSERT INTO research.mirror_flag (tab, stopped, reason) VALUES ('STORIES', true, 'test')`);
  const S = await nyUtc(db, DAY, '19:45');
  let r = await qa(db, plusMin(S, -30));
  assert.equal(r.answer, 'wait: copy not fresh'); assert.equal((await slotLog(db)).length, 0);
  await q(db, `DELETE FROM research.mirror_flag`);
  r = await qa(db, plusMin(S, -20));
  assert.equal(r.answer, 'assigned');
});

test('6: the next 48 hours of slots in UTC come with every answer; slots across both DST changes', async () => {
  const db = await dec3();
  const r = await qa(db, await nyUtc(db, DAY, '12:00'));
  assert.equal(r.slots.length, 10);
  assert.equal(r.slots[0], await nyUtc(db, DAY, '19:45'));
  const slots = async (from, to) => (await q(db, `SELECT to_char(s AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') s FROM research.queue_slots($1::timestamptz, $2::timestamptz) s ORDER BY 1`, [from, to])).rows.map(x => x.s);
  // spring forward Sunday 2026-03-08 (EDT, UTC-4 that evening), fall back Sunday 2026-11-01 (EST, UTC-5)
  assert.deepEqual((await slots('2026-03-08T12:00:00Z', '2026-03-09T12:00:00Z')).slice(0, 2), ['2026-03-08T23:45:00Z', '2026-03-09T00:45:00Z']);
  assert.deepEqual((await slots('2026-03-07T12:00:00Z', '2026-03-08T12:00:00Z')).slice(0, 2), ['2026-03-08T00:45:00Z', '2026-03-08T01:45:00Z']);
  assert.deepEqual((await slots('2026-11-01T12:00:00Z', '2026-11-02T12:00:00Z')).slice(0, 2), ['2026-11-02T00:45:00Z', '2026-11-02T01:45:00Z']);
  assert.deepEqual((await slots('2026-10-31T12:00:00Z', '2026-11-01T12:00:00Z')).slice(0, 2), ['2026-10-31T23:45:00Z', '2026-11-01T00:45:00Z']);
});

test('slots: outside 7:15am-11:45pm New York, fewer than 60 minutes apart, or more than 5 a day: refused', async () => {
  const db = await dec3({ seed: { slots: [] } });
  await assert.rejects(q(db, `INSERT INTO research.story_slot (local_time) VALUES ('23:50')`));
  await assert.rejects(q(db, `INSERT INTO research.story_slot (local_time) VALUES ('07:10')`));
  await q(db, `INSERT INTO research.story_slot (local_time) VALUES ('19:45')`);
  await assert.rejects(q(db, `INSERT INTO research.story_slot (local_time) VALUES ('20:30')`), /60 minutes/);
  for (const t of ['08:00', '10:00', '12:00', '14:00']) await q(db, `INSERT INTO research.story_slot (local_time) VALUES ('${t}')`);
  await assert.rejects(q(db, `INSERT INTO research.story_slot (local_time) VALUES ('16:00')`), /5/);
});

test('5, S2: an open assignment past its slot + 45 expires at the next call (event, unit unchanged) and the unit is chosen again', async () => {
  const db = await dec3();
  const S1 = await nyUtc(db, DAY, '19:45'), S2 = await nyUtc(db, DAY, '20:45');
  await qa(db, plusMin(S1, -30));
  const before = await unit(db, 'ST-MN12-1852');
  const r = await qa(db, plusMin(S2, -14));
  assert.equal(r.assignment.assignment_id, 'A2'); assert.equal(r.assignment.unit.unit_id, 'ST-MN12-1852');
  const a = await assignments(db);
  assert.equal(a[0].state, 'expired'); assert.equal(a[1].state, 'open');
  assert.equal((await events(db, 'expiry')).length, 1);
  const after = await unit(db, 'ST-MN12-1852');
  for (const k of ['status', 'runs', 'zero_runs', 'attempts', 'blocked_n', 'notes']) assert.equal(after[k], before[k], k);
});

test('5: five expiries in a row leave the unit choosable (S3: five dead slots, A5 still open at 6:30am)', async () => {
  const db = await dec3();
  for (const t of ['19:45', '20:45', '21:45', '22:45', '23:45']) {
    const r = await qa(db, plusMin(await nyUtc(db, DAY, t), -10));
    assert.equal(r.assignment.unit.unit_id, 'ST-MN12-1852', t);
  }
  const a = await assignments(db);
  assert.deepEqual(a.map(x => x.state), ['expired', 'expired', 'expired', 'expired', 'open']);
  assert.equal((await unit(db, 'ST-MN12-1852')).status, 'partial');
});

test('18: at the cap, a part 1 edit that removes pending hand-read from ST943 drops it from the next prescreen', async () => {
  const db = await dec3({ seed: { base: 88 } });
  const row = (await q(db, `SELECT row_raw FROM research.tab_row WHERE row_key = 'ST943' AND live`)).rows[0].row_raw;
  const f = fileArgs({ format: 'nyc-edit/1', editor: 'claude-hand-read', why: 'hand-read', changes: [{ op: 'edit', tab: 'STORIES', key: 'ST943', col: 'notes', old: row.notes, new: 'lead x' }] });
  await withWr(db, null, async c => assert.equal((await putEdit(c, f)).status, 'PASS'));
  const r = await choose(db);
  assert.equal(r.kind, 'prescreen'); assert.ok(!r.prescreen_ids.includes('ST943')); assert.equal(r.prescreen_ids[0], 'ST945');
});

test('a story assignment carries the left_to_do (notes left: part, 300 characters) and focus while no hold exists', async () => {
  const units = dec3Units();
  const u = units.find(x => x.unit_id === 'ST-MN12-1852');
  u.notes = 'blocked:0 | left: ' + 'x'.repeat(400); u.focus = 'reopened: Pfaff cellar';
  const db = await dec3({ units });
  const r = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -5));
  assert.equal(r.assignment.unit.left_to_do, 'x'.repeat(300));
  assert.equal(r.assignment.unit.focus, 'reopened: Pfaff cellar');
  assert.deepEqual(Object.keys(r.assignment.unit).sort(), ['focus', 'left_to_do', 'runs', 'status', 'unit_id', 'year', 'zone']);
});

test('left_to_do is the notes left: part only; later note parts stay in the database', async () => {
  const units = dec3Units();
  units.find(x => x.unit_id === 'ST-MN12-1852').notes = 'blocked:0 | left: Pfaff cellar; Niblo | P5 ST1408 | runs cap';
  const db = await dec3({ units });
  const r = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -5));
  assert.equal(r.assignment.unit.left_to_do, 'Pfaff cellar; Niblo');
});
