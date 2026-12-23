// Plan 47 stage 4 part 2 amendment 1 (draft 8): the hold table research.story_hold and proof Q10 (fixtures only).
// Rules A (table is the only hold test; event per change), A2 (never a prescreen candidate), the round 2 CUT (while any
// hold exists a story assignment carries no free text), B7 and M6's database share (no hold change while an assignment
// is outstanding), M (one lock with next_assignment), O and m2 (rights), Q (a refusal has no side effects).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { requireIsolated, cleanup } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, owner, qa, nyUtc, plusMin, runIdAt, DAY, dec3Units, dec3Stories, PENDING, q, assignments, events,
  unit, state, storyResult, sendResult, HOST, SUPER, wr, nextAssignment } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

async function setup({ seed = {}, units = dec3Units(), stories = dec3Stories() } = {}) {
  const db = await freshDb10({ stories });
  await seedQueue(db, { units, ...seed });
  return db;
}
const asOwner = (db, sql, params = [], source = 'owner') =>
  q(db, `SELECT set_config('nyc.queue_source', '${source}', false), set_config('nyc.queue_editor', 'stephen-attended', false); ${sql}`, params);

test('A: a hold change by attended owner SQL writes one queue_event (source owner) with before and after', async () => {
  const db = await setup();
  await asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408', 'P5 only', 'status/plan85-rows.md')`);
  await asOwner(db, `UPDATE research.story_hold SET reason = 'P5 only (checked)' WHERE story_id = 'ST1408'`);
  await asOwner(db, `DELETE FROM research.story_hold WHERE story_id = 'ST1408'`);
  const ev = await events(db, 'owner');
  assert.equal(ev.length, 3);
  assert.equal(ev[0].old_row, null); assert.equal(ev[0].new_row.story_id, 'ST1408');
  assert.equal(ev[1].old_row.reason, 'P5 only'); assert.equal(ev[1].new_row.reason, 'P5 only (checked)');
  assert.equal(ev[2].new_row, null); assert.ok(ev.every(e => e.editor === 'stephen-attended' && e.target === 'hold:ST1408'));
});

test('A: a hold change without a declared source (load or owner) is refused; TRUNCATE is refused', async () => {
  const db = await setup();
  await assert.rejects(q(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408', 'x', 'y')`), /source/);
  await assert.rejects(asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408', 'x', 'y')`, [], 'qedit'), /source/);
  await asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408', 'x', 'y')`);
  await assert.rejects(asOwner(db, `TRUNCATE research.story_hold`), /TRUNCATE|truncate/);
});

test('B7, M6 (database share), Q: no hold change while an assignment is outstanding; after it completes the change goes through', async () => {
  const db = await setup();
  const S = await nyUtc(db, DAY, '19:45');
  await qa(db, plusMin(S, -10));
  await assert.rejects(asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST943', 'x', 'y')`), /outstanding/);
  await assert.rejects(asOwner(db, `DELETE FROM research.story_hold`), /outstanding/);
  await sendResult(db, storyResult({ a: 1, unit: 'ST-MN12-1852', run: runIdAt(S) }), plusMin(S, 30));
  await asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST943', 'x', 'y')`);
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.story_hold`)).rows[0].n, 1);
});

test('B7: an open assignment past its expiry still blocks a hold change (only done, cancelled or expired state frees it)', async () => {
  const db = await setup();
  await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  await assert.rejects(asOwner(db, `INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST943', 'x', 'y')`), /outstanding/);
});

test('CUT (round 2), m3: with a hold present a story assignment carries empty left_to_do and focus; with none, the originals', async () => {
  const units = dec3Units();
  const u = units.find(x => x.unit_id === 'ST-MN12-1852');
  u.notes = 'blocked:0 | left: hand-read ST1408-ST1412 ST1415; ST 1409; ST1310–ST1420; ST13xx; Pfaff';
  u.focus = 'reopened: ST1408 and ST1310 to ST1420';
  const db = await setup({ units, seed: { holds: ['ST1408'] } });
  const a = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  assert.equal(a.answer, 'assigned');
  assert.deepEqual(a.assignment.unit, { unit_id: 'ST-MN12-1852', zone: 'MN12', year: 1852, status: 'partial', runs: 2, focus: '', left_to_do: '' });
  assert.equal(JSON.stringify(a).includes('ST1408'), false, 'no held id anywhere in the answer');
  const stored = (await assignments(db))[0].handed;
  assert.equal(stored.unit.left_to_do, ''); assert.equal(stored.unit.focus, '');
  // no holds: unchanged text
  const db2 = await setup({ units });
  const b = await qa(db2, plusMin(await nyUtc(db2, DAY, '19:45'), -10));
  assert.equal(b.assignment.unit.left_to_do, 'hand-read ST1408-ST1412 ST1415; ST 1409; ST1310–ST1420; ST13xx; Pfaff');
  assert.equal(b.assignment.unit.focus, 'reopened: ST1408 and ST1310 to ST1420');
});

test('Q10 fixtures: only the free row is ever a prescreen candidate (held pending row, P5 only row, held range row with no mark)', async () => {
  const stories = [
    { story_id: 'ST1306', zone: 'MN12', notes: 'lead a | pending hand-read', added: '2026-12-10' },              // free
    { story_id: 'ST1320', zone: 'MN12', notes: 'lead b | pending hand-read', added: '2026-12-01' },              // held, pending
    { story_id: 'ST1408', zone: 'MN01', notes: 'lead c | pending hand-read | P5 only', added: '2026-12-01' },    // held, P5 only
    { story_id: 'ST1330', zone: 'MN12', notes: 'lead d', added: '2026-12-01' }];                                // held range, no mark
  const db = await setup({ stories, seed: { base: 88, holds: ['ST1320', 'ST1330', 'ST1408'] } });
  const a = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  assert.equal(a.assignment.kind, 'prescreen'); assert.deepEqual(a.assignment.prescreen_ids, ['ST1306']);
  // P (rehearsal population check, fixture form): the pre-filter query sees the held pending rows
  const pre = (await q(db, `SELECT story_id FROM research.prescreen_candidates(false) ORDER BY story_id`)).rows.map(r => r.story_id);
  assert.deepEqual(pre, ['ST1306', 'ST1320', 'ST1408']);
  const real = (await q(db, `SELECT story_id FROM research.prescreen_candidates(true) ORDER BY story_id`)).rows.map(r => r.story_id);
  assert.deepEqual(real, ['ST1306']);
});

test('A2: a cap-reached slot whose only pending rows are held hands out nothing and changes no unit; once the hold is gone the next slot hands them out', async () => {
  const stories = [{ story_id: 'ST1320', zone: 'MN12', notes: 'lead b | pending hand-read' }];
  const db = await setup({ stories, seed: { base: 88, holds: ['ST1320'] } });
  const before = { st: await state(db), u: await unit(db, 'ST-MN12-1852') };
  const r = await qa(db, plusMin(await nyUtc(db, DAY, '19:45'), -10));
  assert.equal(r.assignment, null); assert.equal(r.idle, true);
  assert.match(r.status_text, /round cap reached, no pages to prepare/);
  assert.equal((await assignments(db)).length, 0);
  const after = { st: await state(db), u: await unit(db, 'ST-MN12-1852') };
  assert.equal(after.st.round_base, before.st.round_base);
  for (const k of ['status', 'runs', 'zero_runs', 'attempts', 'blocked_n']) assert.equal(after.u[k], before.u[k]);
  // clear the obstacle by owner removal of the hold: the next slot hands it out
  await asOwner(db, `DELETE FROM research.story_hold WHERE story_id = 'ST1320'`);
  const r2 = await qa(db, plusMin(await nyUtc(db, DAY, '20:45'), -10));
  assert.deepEqual(r2.assignment.prescreen_ids, ['ST1320']);
});

test('M: one lock: a hold change waits for a hand-out being built, and the next hand-out sees it (both orders)', async () => {
  // order 1: next_assignment holds the queue lock; the hold insert waits, then commits; the assignment already out keeps its text
  const units = dec3Units(); units.find(x => x.unit_id === 'ST-MN12-1852').notes = 'blocked:0 | left: ST1408 cellar';
  let db = await setup({ units });
  const S = await nyUtc(db, DAY, '19:45');
  const a = new pg.Client({ host: HOST, user: SUPER, database: db }); await a.connect();
  await a.query('BEGIN'); await a.query(`SELECT 1 FROM research.queue_state FOR UPDATE`);  // stands in for next_assignment mid-build
  const b = new pg.Client({ host: HOST, user: SUPER, database: db }); await b.connect();
  await b.query(`SELECT set_config('nyc.queue_source','owner',false), set_config('nyc.queue_editor','t',false), set_config('lock_timeout','1s',false)`);
  await assert.rejects(b.query(`INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','x','y')`), /lock/);
  await a.query('ROLLBACK'); await a.end();
  await b.query(`INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','x','y')`); await b.end();
  const r = await qa(db, plusMin(S, -10));
  assert.equal(r.assignment.unit.left_to_do, '', 'the hand-out after the hold commits sees it');
  // order 2: the hold change holds the lock; next_assignment waits (lock_timeout) and answers RETRY, no assignment
  db = await setup({ units });
  const h = new pg.Client({ host: HOST, user: SUPER, database: db }); await h.connect();
  await h.query(`SELECT set_config('nyc.queue_source','owner',false), set_config('nyc.queue_editor','t',false)`);
  await h.query('BEGIN'); await h.query(`INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','x','y')`);
  const w = await qa(db, plusMin(S, -10));
  assert.equal(w.status, 'RETRY', JSON.stringify(w));
  assert.equal((await assignments(db)).length, 0);
  await h.query('COMMIT'); await h.end();
  const r2 = await qa(db, plusMin(S, -9));
  assert.equal(r2.assignment.unit.left_to_do, '');
});

test('M with the real door: a hold change waits while next_assignment is uncommitted, then is refused (outstanding)', async () => {
  const db = await setup();
  const S = await nyUtc(db, DAY, '19:45');
  const a = await wr(db, plusMin(S, -10));
  await a.query('BEGIN');
  const r = await nextAssignment(a);
  assert.equal(r.answer, 'assigned', JSON.stringify(r));
  const b = new pg.Client({ host: HOST, user: SUPER, database: db }); await b.connect();
  await b.query(`SELECT set_config('nyc.queue_source','owner',false), set_config('nyc.queue_editor','t',false), set_config('lock_timeout','1s',false)`);
  await assert.rejects(b.query(`INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','x','y')`), /lock/);
  const waiting = assert.rejects(b.query(`SELECT set_config('lock_timeout','0',false); INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1408','x','y')`), /outstanding/);
  await new Promise(res => setTimeout(res, 300));
  await a.query('COMMIT'); await a.end();
  await waiting;
  await b.end();
  assert.equal((await q(db, `SELECT count(*)::int n FROM research.story_hold`)).rows[0].n, 0);
});

test('O, m2: story_hold rights: nyc_wdoor SELECT only; every other role and PUBLIC refused every write (throwaway role too)', async () => {
  const db = await setup({ seed: { holds: ['ST1408'] } });
  const grants = (await q(db, `SELECT grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'research' AND table_name = 'story_hold' AND grantee <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') ORDER BY 1, 2`)).rows;
  assert.deepEqual(grants, [{ grantee: 'nyc_wdoor', privilege_type: 'SELECT' }]);
  assert.equal((await q(db, `SELECT count(*)::int n FROM information_schema.role_table_grants WHERE table_schema='research' AND table_name='story_hold' AND grantee='PUBLIC'`)).rows[0].n, 0);
  await q('postgres', `DROP ROLE IF EXISTS q10_nobody`); await q('postgres', `CREATE ROLE q10_nobody NOLOGIN`);
  await q(db, `GRANT USAGE ON SCHEMA research TO q10_nobody`);
  try {
    for (const role of ['nyc_wdoor', 'nyc_writer', 'nyc_loader', 'nyc_reader', 'anonymous', 'authenticated', 'q10_nobody']) {
      for (const sql of [`INSERT INTO research.story_hold (story_id, reason, source) VALUES ('ST1409','x','y')`,
        `UPDATE research.story_hold SET reason = 'z'`, `DELETE FROM research.story_hold`, `TRUNCATE research.story_hold`]) {
        await assert.rejects(q(db, `SET ROLE ${role}; ${sql}`), /permission denied/, `${role}: ${sql}`);
      }
    }
  } finally { await q(db, `REVOKE ALL ON SCHEMA research FROM q10_nobody`); await q('postgres', `DROP ROLE q10_nobody`); }
});
