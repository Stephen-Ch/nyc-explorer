// Plan 47 stage 4 part 2, draft 11 Q1 (c): the database's chooser and story hook against tools/queue/oracle.py, which a
// separate agent wrote from the rule texts alone (v1.12 step 1, S2, 8.5/8.6; draft 11 section 6; amendment 1 A2).
// Each case runs the SQL on a fresh 0010 database and the oracle on the same inputs; the answers must be equal.
// Fixtures only. One known difference (oracle reading 6, box unit) is kept as a todo so it stays visible.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requireIsolated, cleanup, REPO } from '../0006/helpers.mjs';
import { freshDb10, seedQueue, qa, nyUtc, plusMin, runIdAt, DAY, q, unit, storyResult, sendResult, mirrored } from './helpers10.mjs';

before(requireIsolated);
after(cleanup);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nyc-oracle-'));
let n = 0;
function oracle(cmd, input) {
  const f = path.join(TMP, `${cmd}-${++n}.json`);
  fs.writeFileSync(f, JSON.stringify(input));
  return JSON.parse(execFileSync('python3', [path.join(REPO, 'tools/queue/oracle.py'), cmd, f], { encoding: 'utf8' }));
}
const pend = (id, added, extra = '') => ({ story_id: id, zone: 'MN01', story_date: '1925-03-01', notes: `lead x | pending hand-read${extra}`, added });

// ---------- the chooser ----------
async function chooseBoth({ units, stories = [], cap = 88, base = 80, seen = [], holds = [] }) {
  const db = await freshDb10({ stories });
  await seedQueue(db, { units, cap, base, seen, holds });
  const sql = (await q(db, 'SELECT research.queue_choose() c')).rows[0].c;
  const orc = oracle('choose', {
    units: units.map(u => ({ unit_id: u.unit_id, status: u.status ?? 'open' })), round_count: base, round_cap: cap,
    stories: stories.map(s => ({ story_id: s.story_id, notes: s.notes, added: s.added })), prescreen_done: seen,
    prescreen_skips: {}, holds });
  const pick = o => ({ kind: o.kind, unit_id: o.unit_id ?? null, prescreen_ids: o.prescreen_ids ?? null,
    district_pick: o.district_pick ?? null, reason: o.reason ?? null });
  assert.deepEqual(pick(sql), pick(orc), `database ${JSON.stringify(sql)} oracle ${JSON.stringify(orc)}`);
  return sql;
}

test('Q1c chooser: a partial box unit comes before an earlier open one', async () => {
  const r = await chooseBoth({ units: [{ unit_id: 'ST-N-1877', status: 'open' }, { unit_id: 'ST-S-1852', status: 'partial' },
    { unit_id: 'ST-MN01-1852', status: 'partial' }] });
  assert.equal(r.unit_id, 'ST-S-1852');
});

test('Q1c chooser: districts by number, then partial before open, then year; done and waiting units never', async () => {
  const r = await chooseBoth({ units: [{ unit_id: 'ST-SQ-1852', status: 'done' }, { unit_id: 'ST-MN03-1852', status: 'open' },
    { unit_id: 'ST-MN02-1902', status: 'open' }, { unit_id: 'ST-MN02-1927', status: 'partial' },
    { unit_id: 'ST-MN01-1852', status: 'wait-paywall' }, { unit_id: 'ST-MN01-1877', status: 'stopped' }] });
  assert.equal(r.unit_id, 'ST-MN02-1927');
});

test('Q1c chooser: at the cap, prescreen with the first 9 by added then id; done and held ids left out', async () => {
  const stories = [pend('ST1210', '2026-11-30'), pend('ST1209', '2026-11-29'), pend('ST1100', '2026-12-01'), pend('ST999', '2026-11-30'),
    pend('ST1300', ''), pend('ST1301', 'not a date'), ...Array.from({ length: 8 }, (_, i) => pend(`ST${1400 + i}`, '2026-11-15')),
    { story_id: 'ST1500', zone: 'MN01', story_date: '1925-03-01', notes: 'pending hand-read later', added: '2026-11-01' }];
  const r = await chooseBoth({ units: [{ unit_id: 'ST-MN05-1902', status: 'open' }], stories, cap: 80, base: 80,
    seen: ['ST1401'], holds: ['ST1402', 'ST1210'] });
  assert.equal(r.kind, 'prescreen');
  assert.equal(r.prescreen_ids.length, 9);
});

test('Q1c chooser: at the cap with nothing to prepare, and with every unit finished, the two nothing answers', async () => {
  const a = await chooseBoth({ units: [{ unit_id: 'ST-MN05-1902', status: 'partial' }], stories: [pend('ST1001', '2026-11-01')],
    cap: 80, base: 90, holds: ['ST1001'] });
  assert.equal(a.kind, 'nothing');
  const b = await chooseBoth({ units: [{ unit_id: 'ST-MN05-1902', status: 'done' }, { unit_id: 'ST-E-1852', status: 'stopped' }] });
  assert.equal(b.reason, 'nothing: queue finished');
});

// ---------- the hook, v1.12 8.5 / 8.6 ----------
// one story result for the unit; `rows` = rows the run writes; inWindow = how many of them count for the unit (own zone,
// own window; district: delight or pending hand-read; box: delight). The oracle gets the start row, the queue object,
// that count and the unit's delights after the run (rows of the unit already there + counted rows).
async function hookBoth({ u, queue, rows = [], inWindow, delightsAfter, extraUnits = [] }) {
  const db = await freshDb10({});
  await seedQueue(db, { units: [...extraUnits, u] });
  const S = await nyUtc(db, DAY, '19:45');
  await mirrored(db);
  const ans = await qa(db, plusMin(S, -10));
  assert.equal(ans.assignment?.unit?.unit_id, u.unit_id, JSON.stringify(ans));
  const run = runIdAt(plusMin(S, 1));
  const r = await sendResult(db, storyResult({ a: 1, unit: u.unit_id, run, queue, stories: rows }), plusMin(S, 35));
  assert.equal(r.status, 'PASS', JSON.stringify(r));
  assert.equal(r.hook_result.added, inWindow, 'the test counted the rows in the window the way the database does');
  const got = await unit(db, u.unit_id);
  const orc = oracle('apply_story_result', {
    unit: { unit_id: u.unit_id, status: u.status, runs: u.runs ?? 0, zero_runs: u.zero_runs ?? 0, blocked_n: u.blocked_n ?? 0, focus: u.focus ?? '' },
    queue: { unit_id: u.unit_id, opened: 5, refused: 0, leads_to_skeptics: 6, left_to_do: [], not_reached: [], ...queue },
    added_in_window: inWindow, unit_delights: delightsAfter ?? inWindow });
  // the texts fix the notes parts but not where a reason part ("blocked twice", "runs cap") goes: compare the parts as a set
  // (the database writes it before left:, so a long left list can never cut it away)
  const parts = t => t.split(' | ').map(p => p.trim()).sort();
  const pick = x => ({ status: x.status, runs: x.runs, zero_runs: x.zero_runs, blocked_n: x.blocked_n, attempts: x.attempts, notes: parts(x.notes) });
  assert.deepEqual(pick(got), pick(orc));
  return got;
}
const mn = (o = {}) => ({ unit_id: 'ST-MN12-1852', status: 'partial', runs: 2, ...o });
const row = (lead, o = {}) => ({ lead, zone: 'MN12', story_date: '1856-02-01', notes: `lead ${lead} | pending hand-read`, ...o });

test('Q1c hook: a district run that adds rows in its window: runs + 1, zero_runs 0, partial, notes', async () => {
  await hookBoth({ u: mn({ zero_runs: 1 }), queue: { left_to_do: ['Pfaff cellar', 'Niblo'] }, rows: [row('k1'), row('k2')], inWindow: 2 });
});

test('Q1c hook: rows outside the window or zone do not count; a second zero run closes the unit', async () => {
  const g = await hookBoth({ u: mn({ zero_runs: 1 }), queue: {}, inWindow: 0,
    rows: [row('k1', { story_date: '1871-01-01' }), row('k2', { zone: 'MN11' }), row('k3', { notes: 'lead k3' })] });
  assert.equal(g.status, 'done');
});

test('Q1c hook: under 6 leads with work left keeps zero_runs; with nothing left it counts', async () => {
  await hookBoth({ u: mn({ zero_runs: 1 }), queue: { leads_to_skeptics: 3, left_to_do: ['a'] }, inWindow: 0 });
  await hookBoth({ u: mn({ zero_runs: 0 }), queue: { leads_to_skeptics: 3, not_reached: ['b'] }, inWindow: 0 });
  await hookBoth({ u: mn({ zero_runs: 0 }), queue: { leads_to_skeptics: 3 }, inWindow: 0 });
  await hookBoth({ u: mn({ zero_runs: 1 }), queue: { leads_to_skeptics: 3, left_to_do: ['a'] }, rows: [row('k1')], inWindow: 1 });
});

test('Q1c hook: blocked runs (refused > opened) count blocked_n; the second stops the unit', async () => {
  await hookBoth({ u: mn({ blocked_n: 0 }), queue: { opened: 2, refused: 3 }, inWindow: 0 });
  const g = await hookBoth({ u: mn({ blocked_n: 1 }), queue: { opened: 2, refused: 3, left_to_do: ['x'] }, inWindow: 0 });
  assert.equal(g.status, 'stopped');
});

test('Q1c hook: the runs cap, 8 delights, and a reopened focus that keeps the unit open', async () => {
  const a = await hookBoth({ u: mn({ runs: 5 }), queue: { left_to_do: ['x'] }, rows: [row('k1')], inWindow: 1 });
  assert.equal(a.status, 'done');
  const eight = Array.from({ length: 8 }, (_, i) => row(`d${i}`));
  const b = await hookBoth({ u: mn({ runs: 1 }), queue: { left_to_do: ['x'] }, rows: eight, inWindow: 8 });
  assert.equal(b.status, 'done');
  const c = await hookBoth({ u: mn({ runs: 1, focus: 'reopened: Niblo' }), queue: { left_to_do: ['x'] }, rows: eight, inWindow: 8 });
  assert.equal(c.status, 'partial');
});

test('Q1c hook: an open unit becomes partial; a long left list is cut so the notes stay under 300', async () => {
  const long = Array.from({ length: 40 }, (_, i) => `target number ${i}`);
  await hookBoth({ u: mn({ status: 'open', runs: 0 }), queue: { left_to_do: long }, rows: [row('k1')], inWindow: 1 });
});

test('Q1c hook: a box run with under 6 leads that adds a delight (oracle reading 6)', { todo: 'KNOWN DIFFERENCE: the database sets zero_runs 0, the oracle keeps it; v1.12 8.6 names only the district case. Flagged for Stephen.' }, async () => {
  await hookBoth({ u: { unit_id: 'ST-S-1852', status: 'partial', runs: 2, zero_runs: 1 },
    queue: { leads_to_skeptics: 3, left_to_do: ['a'] }, rows: [row('b1', { zone: 'S', tier: 'delight' })], inWindow: 1 });
});
