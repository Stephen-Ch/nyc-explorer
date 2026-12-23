// Plan 47 stage 4 part 2 (0010): queue_alarm (H2). Draft 11 test 9; S2, S3; amendment 1 rule I (line 4 text).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, qa, nyUtc, plusMin, runIdAt, DAY, dec3Units, dec3Stories, q, alarm, storyResult, sendResult,
  withWr, qeditFile, putQueueEdit } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

async function setup(seed = {}, units = dec3Units()) {
  const db = await freshDb10({ stories: dec3Stories() });
  await seedQueue(db, { units, ...seed });
  return db;
}
const T = ['19:45', '20:45', '21:45', '22:45', '23:45'];

test('9, S3: a dead night: line 1 five times, k = 1 to 5', async () => {
  const db = await setup();
  for (const t of T) await qa(db, plusMin(await nyUtc(db, DAY, t), -10));
  const morning = await nyUtc(db, '2026-12-11', '06:30');
  const a = await alarm(db, morning);
  const lines = a.split('; ').filter(l => /no result/.test(l));
  assert.equal(lines.length, 5, a);
  for (let k = 1; k <= 5; k++) assert.ok(lines.some(l => l.startsWith(`A${k} ST-MN12-1852 no result, slot `) && l.endsWith(`(${k} dead in a row)`)), `${k}: ${a}`);
  assert.ok(lines.some(l => l.includes('slot 7:45pm')), a);
});

test('9: a cancelled assignment gives no line and does not break k', async () => {
  const db = await setup();
  for (const t of T.slice(0, 3)) await qa(db, plusMin(await nyUtc(db, DAY, t), -10));
  await q(db, `UPDATE research.assignment SET state = 'cancelled' WHERE assignment_id = 'A2'`);
  const a = await alarm(db, await nyUtc(db, '2026-12-11', '06:30'));
  assert.ok(!/A2 /.test(a), a);
  assert.ok(a.includes('A3 ST-MN12-1852 no result') && a.includes('(2 dead in a row)'), a);
});

test('9, S2: a slot missed while not paused and the chooser has work: line 2', async () => {
  const db = await setup();
  await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  // A1's result arrives; nobody decides the 8:45 slot
  const S = await nyUtc(db, DAY, '19:45');
  await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S) }), plusMin(S, 30));
  const a = await alarm(db, await nyUtc(db, DAY, '21:10'));
  assert.ok(a.includes('slot 8:45pm missed'), a);
  assert.ok(!a.includes('slot 7:45pm missed'), a);
});

test('9: no line 2 for a slot while paused', async () => {
  const db = await setup({ paused: true });
  const a = await alarm(db, await nyUtc(db, DAY, '23:59'));
  assert.equal(a, '');
});

test('9: line 3: a unit the hook stopped in the last 24 hours', async () => {
  const units = dec3Units(); units.find(u => u.unit_id === 'ST-MN12-1852').blocked_n = 1;
  const db = await setup({}, units);
  const S = await nyUtc(db, DAY, '19:45');
  await qa(db, plusMin(S, -10));
  await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S), queue: { opened: 0, refused: 2 } }), plusMin(S, 30));
  const a = await alarm(db, plusMin(S, 40));
  assert.ok(a.includes('ST-MN12-1852 stopped'), a);
  assert.equal(await alarm(db, plusMin(S, 60 * 25)) .then(x => x.includes('stopped')), false);
});

test('9, I: line 4 at the cap with nothing to prepare names the held count', async () => {
  const db = await setup({ base: 88, seen: dec3Stories().map(s => s.story_id).slice(0, 11), holds: ['ST959', 'ST962'] });
  const a = await alarm(db, await nyUtc(db, DAY, '15:00'));
  assert.equal(a, 'round cap 88 of 88: hand-read of free rows or cap raise needed (held 2)');
});

test('9: empty on a healthy day, while paused, and when finished', async () => {
  let db = await setup();
  assert.equal(await alarm(db, await nyUtc(db, DAY, '15:00')), '');
  db = await setup({ paused: true });
  assert.equal(await alarm(db, await nyUtc(db, '2026-12-11', '06:30')), '');
  db = await setup({}, dec3Units().map(u => ({ ...u, status: ['open', 'partial'].includes(u.status) ? 'done' : u.status })));
  assert.equal(await alarm(db, await nyUtc(db, '2026-12-11', '06:30')), '');
});

test('9: a slot decided as nothing (queue finished) is not missed', async () => {
  const db = await setup({}, dec3Units().map(u => ({ ...u, status: ['open', 'partial'].includes(u.status) ? 'done' : u.status })));
  await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  assert.equal(await alarm(db, await nyUtc(db, DAY, '23:59')), '');
});

test('9: a pause after a slot was missed keeps line 2 for that slot (paused at that time decides)', async () => {
  const db = await setup();
  const late = await nyUtc(db, DAY, '20:10');
  await withWr(db, late, c => putQueueEdit(c, qeditFile([{ op: 'setting', key: 'paused', old: 'false', new: 'true' }], { kind: 'qpause' })));
  const a = await alarm(db, await nyUtc(db, DAY, '23:59'));
  assert.ok(a.includes('slot 7:45pm missed'), a);
  assert.ok(!a.includes('slot 8:45pm'), a);
});
