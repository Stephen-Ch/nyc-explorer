// Part 2 section 11 step 3 (contract C12 step 8): writeQueueTab writes STORY_QUEUE from the fenced snapshot's rows file
// (tools/queue/wayback_queue.py "rows"), under fake Apps Script services and a fake writer door.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { makeWorld, loadAll, tracker, cell, testKeys } from './shim.mjs';

const KEYS = testKeys();
const FOLDERS = ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];
const COLS = ['unit_id', 'zone', 'year', 'status', 'runs', 'zero_runs', 'attempts', 'run_id', 'claimed_at_utc',
  'finished_at_utc', 'delights', 'records', 'notes', 'focus', 'before_focus'];
const sha = v => crypto.createHash('sha256').update(Buffer.from(JSON.stringify(v), 'utf8')).digest('hex');
const plain = x => JSON.parse(JSON.stringify(x));

// rows as wayback_queue.py makes them: header + P1, then one 15-cell row per unit, every cell text
function rowsOf(units = 2, cap = '140') {
  const v = [[...COLS, cap]];
  for (let i = 1; i <= units; i++) {
    v.push([`ST-MN0${i}-1852`, `MN0${i}`, '1852', i === 1 ? 'done' : 'partial', '3', '1', '4', `run-2026121${i}T004500Z-9`,
      '2026-12-10T00:45:00Z', '2026-12-10T01:20:00Z', '2', '17', i === 1 ? "'quoted note" : 'left: Pfaff — café, "x"\ny', '', '']);
  }
  return v;
}
function fileText(v, over = {}) {
  return JSON.stringify({ range: 'STORY_QUEUE!A1:P', env: 'production', final_queue_event: 180, sha256: sha(v), values: v, ...over });
}

function world({ paused = 'yes', env = 'production', healthEnv = null, fence = { closed: true, final_queue_event: 180 }, oldRows = 4 } = {}) {
  const w = makeWorld({ now: '2026-12-26T15:00:00Z' });
  const old = [[...COLS, '120']];
  for (let i = 0; i < oldRows; i++) old.push([`OLD${i}`, 'z', '1877', 'open', '0', '0', '0', '', '', '', '0', '0', 'n', '', '', '']);
  const tr = tracker(w, { STORY_QUEUE: old, RUNLOG: [['time_utc', 'run_id', 'unit_id', 'note']] });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]] });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  Object.assign(w.props, { DB_URL: 'https://ep-test-1.apirest.c-6.example/neondb/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  if (paused) w.props.writer_paused = paused;
  const ctx = loadAll(w, ['export.gs', 'constants.gs', 'queue.gs', 'writer.gs']);
  ctx.WRITER_PINS = { env: 'production', endpoint: 'ep-test-1', trackerId: tr.id, statusSheetId: status.id, trackerNamePrefix: '',
    folders: Object.fromEntries(FOLDERS.map(k => [k, F[k].getId()])) };
  const calls = [];
  w.db = fn => {
    calls.push(fn);
    if (fn === 'whoami') return { code: 200, json: env };
    if (fn === 'writer_health') return { code: 200, json: { status: 'PASS', env: healthEnv || env, fence } };
    return { code: 500, text: 'not expected here' };
  };
  const sheet = () => tr.sheets.STORY_QUEUE.map(r => r.map(c => c.v));
  const reports = () => [...w.files.values()].filter(f => f.kind === 'file' && f.parents.has(F.reports.getId()));
  const put = (v, over = {}, name = null) => w.makeFile(F.reports, name || `queue-tab__${sha(v)}.json`, fileText(v, over));
  return { w, ctx, tr, F, calls, sheet, reports, put };
}

test('writes STORY_QUEUE A1:P from the rows file as text, clears old rows, reads back', () => {
  const s = world(), v = rowsOf(2);
  const f = s.put(v);
  const out = plain(s.ctx.writeQueueTab(f.getId(), sha(v)));
  assert.equal(out.units, 2); assert.equal(out.round_cap, '140'); assert.equal(out.final_queue_event, 180); assert.equal(out.env, 'production');
  assert.deepEqual(s.calls, ['whoami', 'writer_health']);
  const got = s.sheet();
  assert.deepEqual(got[0].slice(0, 16), [...COLS, '140']);
  assert.deepEqual(got[1].slice(0, 15), v[1], "a leading apostrophe, dates and numbers stay as written");
  assert.deepEqual(got[2].slice(0, 15), v[2]);
  for (let r = 3; r < 5; r++) assert.ok(got[r].slice(0, 16).every(c => c === ''), `old row ${r + 1} cleared in A:P`);
  const rep = s.reports().filter(r => /^queue-tab-before__/.test(r.name));
  assert.equal(rep.length, 1, 'the tab as it was is saved first');
  assert.equal(JSON.parse(rep[0].bytes.toString('utf8')).values[1][0], 'OLD0');
  assert.equal(s.w.lockHeld, false);
});

test('more units than old rows: the tab grows; writeQueueTabNow finds the one file by name', () => {
  const s = world({ oldRows: 1 }), v = rowsOf(9);
  s.put(v);
  const out = plain(s.ctx.writeQueueTabNow());
  assert.equal(out.units, 9);
  assert.deepEqual(s.sheet()[9].slice(0, 15), v[9]);
});

test('writeQueueTabNow: no file or two files: refused, nothing called, nothing written', () => {
  const s = world();
  assert.throws(() => s.ctx.writeQueueTabNow(), /0 queue-tab__/);
  s.put(rowsOf(2)); s.put(rowsOf(3));
  assert.throws(() => s.ctx.writeQueueTabNow(), /2 queue-tab__/);
  assert.deepEqual(s.calls, []); assert.equal(s.sheet()[1][0], 'OLD0');
});

const refusals = [
  ['writer_paused not set', { world: { paused: null } }, /writer_paused is not set/, []],
  ['file for another environment', { over: { env: 'rehearsal' } }, /the file is for "rehearsal"/, []],
  ['given sha256 is not the file\'s', { arg: '0'.repeat(64) }, /the file says sha256/, []],
  ['values changed after hashing', { tamper: true }, /the values hash to/, []],
  ['wrong range', { over: { range: 'STORY_QUEUE!A1:O' } }, /not for STORY_QUEUE!A1:P/, []],
  ['no final_queue_event', { over: { final_queue_event: null } }, /no final_queue_event/, []],
  ['header is not the queue columns', { rows: v => { v[0][3] = 'state'; } }, /header row/, []],
  ['round cap not a number', { rows: v => { v[0][15] = 'x'; } }, /header row/, []],
  ['a unit row with 16 cells', { rows: v => { v[1].push(''); } }, /row 2 does not have 15 cells/, []],
  ['a cell that is not text', { rows: v => { v[2][4] = 3; } }, /row 3 cell 5 is not text/, []],
  ['a control character Sheets cannot keep', { rows: v => { v[2][12] = 'a\u0000b'; } }, /row 3 cell 13 holds a control character/, []],
  ['database in another environment', { world: { env: 'rehearsal' } }, /whoami\(\) answered "rehearsal"/, ['whoami']],
  ['writer_health names another environment', { world: { healthEnv: 'rehearsal' } }, /writer_health answered env "rehearsal"/, ['whoami', 'writer_health']],
  ['fence open', { world: { fence: { closed: false, final_queue_event: null } } }, /fence is open/, ['whoami', 'writer_health']],
  ['queue changed after the file was made', { world: { fence: { closed: true, final_queue_event: 181 } } }, /the fence holds 181/, ['whoami', 'writer_health']],
];
for (const [name, c, re, calls] of refusals) {
  test(`refused, nothing written, no report: ${name}`, () => {
    const s = world(c.world || {}), v = rowsOf(2);
    if (c.rows) c.rows(v);
    const text = c.tamper ? fileText(v).replace('Pfaff', 'Pfaf') : fileText(v, c.over || {});
    const f = s.w.makeFile(s.F.reports, `queue-tab__${sha(v)}.json`, text);
    assert.throws(() => s.ctx.writeQueueTab(f.getId(), c.arg || sha(v)), re);
    assert.deepEqual(s.calls, calls);
    assert.equal(s.sheet()[1][0], 'OLD0'); assert.equal(s.sheet()[0][15], '120');
    assert.equal(s.reports().filter(r => /^queue-tab-before__/.test(r.name)).length, 0);
    assert.equal(s.w.lockHeld, false);
  });
}

test('text right of column P: refused before anything is written (the way-back check counts it)', () => {
  const s = world(), v = rowsOf(2);
  s.tr.sheets.STORY_QUEUE[2][16] = cell('keep me');
  const f = s.put(v);
  assert.throws(() => s.ctx.writeQueueTab(f.getId(), sha(v)), /right of column P \(first at R3C17\)/);
  assert.equal(s.sheet()[1][0], 'OLD0'); assert.equal(s.reports().filter(r => /^queue-tab-before__/.test(r.name)).length, 0);
});

test('a failed write names the before report; a second run with the same file finishes', () => {
  const s = world(), v = rowsOf(2);
  const f = s.put(v);
  s.w.richFailAt = 1;
  assert.throws(() => s.ctx.writeQueueTab(f.getId(), sha(v)), /write failed .*run it again .*queue-tab-before__/);
  assert.equal(s.w.lockHeld, false);
  s.w.richFailAt = 0;
  assert.equal(plain(s.ctx.writeQueueTab(f.getId(), sha(v))).units, 2);
  assert.deepEqual(s.sheet()[2].slice(0, 15), v[2]);
});

test('bad arguments are refused before the lock', () => {
  const s = world();
  assert.throws(() => s.ctx.writeQueueTab('', 'a'.repeat(64)), /give the file id/);
  assert.throws(() => s.ctx.writeQueueTab('x', 'ABC'), /64-character sha256/);
  assert.deepEqual(s.calls, []);
});

test('a read-back difference fails loudly and names the saved report', () => {
  const s = world(), v = rowsOf(2);
  const f = s.put(v);
  s.w.afterRichWrite = (n) => { if (n === 'STORY_QUEUE') s.tr.sheets.STORY_QUEUE[2][12] = cell('changed by hand'); };
  assert.throws(() => s.ctx.writeQueueTab(f.getId(), sha(v)), /read-back differs at 1 cells, first R3C13 .*queue-tab-before__/);
  assert.equal(s.w.lockHeld, false);
});

test('the sha256 matches what wayback_queue.py prints for the same rows (non-ASCII, quotes, newlines)', (t) => {
  const v = rowsOf(3);
  v[3][12] = 'Ç é ü 日本 \u2028 \t tab \\ back "q" </s>';
  const py = spawnSync('python3', ['-c', 'import sys,json,hashlib; v=json.load(sys.stdin); '
    + "print(hashlib.sha256(json.dumps(v, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest())"],
    { input: JSON.stringify(v), encoding: 'utf8' });
  if (py.error) { t.skip('python3 not available'); return; }
  assert.equal(py.stdout.trim(), sha(v));
  const s = world();
  const f = s.put(v);
  assert.equal(plain(s.ctx.writeQueueTab(f.getId(), py.stdout.trim())).units, 3);
});
