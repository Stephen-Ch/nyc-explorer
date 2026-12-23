// Plan 60 (All-eras data feed) tests 5 and 5a for export.gs, under fake Apps Script services and a fake clock (shim.mjs).
// AREAS and AREA_HOOKS join the nightly copy: they run LAST whatever order tonight() gives, a failure in them never
// stops the 8 old tabs, selfTest accepts exactly the 8 old tabs or exactly all 10, verifyRows_ builds keys for them and
// writes one combined hash per tab (rule: sha256 of the lines "row_key:hash\n", ordered by the whole line, byte-wise).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { makeWorld, load, tracker, cell, testKeys } from './shim.mjs';
import { sessionCheck } from '../session-check.mjs';

const KEYS = testKeys();
const GOOD = ['PASS', 'ALREADY', 'NOTHING_NEW'];
const COPY = 'c-20261201T150000Z-abcd1234';
// the real headers, read from the db test helpers as text (those files import pg, which CI does not install here)
const read = f => fs.readFileSync(path.resolve(import.meta.dirname, '../../../db/test', f), 'utf8');
const SHEET_HEADERS = vm.runInNewContext('(' + /export const SHEET_HEADERS = (\{[\s\S]*?\n\});/.exec(read('0006/helpers.mjs'))[1] + ')');
const AREA_SHEET_HEADERS = vm.runInNewContext('(' + /export const AREA_SHEET_HEADERS = (\{[\s\S]*?\n\});/.exec(read('0008/helpers8.mjs'))[1] + ')');
const ALL_HEADERS = { ...SHEET_HEADERS, ...AREA_SHEET_HEADERS };
const OLD = ['STORIES', 'DELIGHTS', 'INDEX', 'STORY_TEXT', 'PLACE_HOOKS', 'PEOPLE', 'NAME_LINKS', 'NUMBER_MAP'];
const NEW = ['AREAS', 'AREA_HOOKS'];
const byteSort = a => [...a].sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
// the order api.tonight() uses (ORDER BY tab): the new tabs come FIRST, which is why export.gs must move them last
const TEN_DB_ORDER = byteSort([...OLD, ...NEW]);

// two rows per tab with the real headers; ids shaped like the real keys
function tabsFor(names) {
  const id = { STORIES: n => `ST00${n}`, DELIGHTS: n => `D00${n}`, INDEX: n => `us-1877-x${n}`, STORY_TEXT: n => `ST00${n}`, PLACE_HOOKS: n => `PH000${n}`,
    PEOPLE: n => `PE000${n}`, NAME_LINKS: n => `NL000${n}`, NUMBER_MAP: n => `E14-${n}`, AREAS: n => `AR000${n}`, AREA_HOOKS: n => `AH000${n}` };
  const tabs = {};
  for (const t of names) {
    const h = ALL_HEADERS[t];
    tabs[t] = [h, ...[1, 2].map(n => h.map((c, k) => (k === 0 ? id[t](n) : c === 'run_id' ? (t === 'STORY_TEXT' ? 'run-20261116T141651Z' : 'plan48B-B2-20261119-a1')
      : c === 'link' ? cell('details', { links: [`https://archive.org/details/x${n}`] }) : `${c} ${n}`)))];
  }
  return tabs;
}

function setup({ now = '2026-12-01T06:05:00Z', enabled = TEN_DB_ORDER, replies = {}, trackerTabs = enabled } = {}) {
  const w = makeWorld({ now });
  const tr = tracker(w, { ...tabsFor(trackerTabs), QUEUE: [['status', 'claimed_at_utc']], STORY_QUEUE: [['status', 'claimed_at_utc']], REWRITE_QUEUE: [['status', 'claimed_at_utc']] });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]], verify: [[cell('run'), cell('tab'), cell('key'), cell('sha256')]],
    selftest: [[cell('time_utc'), cell('check'), cell('result'), cell('detail')]] });
  Object.assign(w.props, { DB_URL: 'https://db.example/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  const state = Object.fromEntries(enabled.map(t => [t, 'MISSING']));
  const puts = [], results = [];
  w.db = (fn, body) => {
    if (fn === 'tonight') return { code: 200, json: { export_group: now.slice(0, 10), statement_timeout: '8s', open_batches: [],
      tabs: Object.keys(state).map(t => ({ tab: t, status: state[t], reason: null, copy_id: GOOD.includes(state[t]) ? COPY : null,
        hours_since_good: GOOD.includes(state[t]) ? 0.1 : null })) } };
    if (fn === 'put_tab') {
      puts.push(body);
      const r = (replies[body.tab] || []).shift() || { code: 200, json: { status: 'PASS', counts: { tab_rows_retired: 0 } } };
      if (r.code === 200 && GOOD.includes(r.json.status)) state[body.tab] = r.json.status;
      return r;
    }
    if (fn === 'record_result') { results.push(body); for (const e of body.entries) state[e.tab] = e.status; return { code: 200, json: { status: 'LOGGED', count: body.entries.length } }; }
    return { code: 404, text: 'no such function' };
  };
  const ctx = load(w, 'export.gs');
  const statusRows = () => status.sheets.status.slice(1).map(r => r.map(c => c.v));
  const verify = () => status.sheets.verify.slice(1).map(r => r.map(c => c.v));
  const selftest = () => status.sheets.selftest.slice(1).map(r => r.map(c => c.v));
  return { w, ctx, tr, status, puts, results, state, statusRows, verify, selftest };
}
const ALARM_DIR = path.resolve(import.meta.dirname, '..');
function alarmCheck(statusRow, expected, now) {
  const w = makeWorld({ now });
  const ctx = load(w, 'alarm.gs');
  return ctx.check_([['run_utc'], statusRow], expected, new Date(now));
}

// ---------------------------------------------------------------- test 5

test('5: 8 old tabs PASS, AREAS fails twice: AREA_HOOKS is not started (WAIT); that status row, fed unchanged to the alarm and session-check, names only AREAS (FAIL) and AREA_HOOKS (WAIT)', () => {
  const s = setup({ replies: { AREAS: [{ code: 500, text: 'boom' }, { code: 500, text: 'boom again' }] } });
  s.ctx.nightly();
  assert.deepEqual(s.puts.map(p => p.tab), [...TEN_DB_ORDER.filter(t => !NEW.includes(t)), 'AREAS', 'AREAS'], 'old tabs first, AREAS twice (retry), AREA_HOOKS never');
  assert.equal(s.results.length, 1, 'one record_result');
  assert.deepEqual(s.results[0].entries.map(e => [e.tab, e.status]), [['AREAS', 'FAIL'], ['AREA_HOOKS', 'WAIT']]);
  const rows = s.statusRows();
  assert.equal(rows.length, 1);
  const tabs = JSON.parse(rows[0][3]);
  for (const t of OLD) assert.equal(tabs[t].s, 'PASS', t);
  assert.equal(tabs.AREAS.s, 'FAIL'); assert.equal(tabs.AREA_HOOKS.s, 'WAIT');
  assert.equal(rows[0][2], 'no');
  const expected = [...OLD, ...NEW];
  const now = '2026-12-01T12:00:00Z';
  for (const problems of [alarmCheck(rows[0], expected, now),
    sessionCheck({ status: [['run_utc'], rows[0]], alarm: [['t'], ['2026-12-01T11:00:00Z', 'checked', 'x']], expected, now })]) {
    assert.ok(problems.includes('AREAS: FAIL'), JSON.stringify(problems));
    assert.ok(problems.includes('AREA_HOOKS: WAIT'), JSON.stringify(problems));
    for (const p of problems) assert.match(p, /^(AREAS|AREA_HOOKS): /, `only the new tabs are named: ${p}`);
  }
  // with the old 8-tab list the alarm would also name the new tabs as not expected (why the list changes the same day)
  assert.ok(alarmCheck(rows[0], OLD, now).includes('AREAS: not expected'));
});

// ---------------------------------------------------------------- test 5a

test('5a: a good night sends the new tabs LAST whatever order tonight() gives; AREA_HOOKS headers carry the two __urls columns', () => {
  const s = setup();
  s.ctx.nightly();
  assert.deepEqual(s.puts.map(p => p.tab), [...TEN_DB_ORDER.filter(t => !NEW.includes(t)), 'AREAS', 'AREA_HOOKS']);
  const h = s.puts.find(p => p.tab === 'AREA_HOOKS').headers;
  const want = [];
  for (const x of AREA_SHEET_HEADERS.AREA_HOOKS) { want.push(x); if (x === 'source_file' || x === 'link') want.push(x + '__urls'); }
  assert.deepEqual(h, want);
  const row = s.puts.find(p => p.tab === 'AREA_HOOKS').rows[0].c;
  assert.equal(row[h.indexOf('link__urls')], '["https://archive.org/details/x1"]');
  assert.equal(row[h.indexOf('source_file__urls')], '[]');
  assert.deepEqual(s.puts.find(p => p.tab === 'AREAS').headers, [...AREA_SHEET_HEADERS.AREAS], 'AREAS has no link columns');
  assert.equal(s.statusRows()[0][2], 'yes');
});

test('5a: an AREAS failure leaves the 8 old tabs done; with the new tabs disabled (8 tabs tonight) only the 8 are sent', () => {
  const s = setup({ replies: { AREAS: [{ code: 200, json: { status: 'STOPPED', reason: 'headers differ from the list for AREAS' } }] } });
  s.ctx.nightly();
  const tabs = JSON.parse(s.statusRows()[0][3]);
  for (const t of OLD) assert.equal(tabs[t].s, 'PASS', t);
  assert.deepEqual(s.puts.slice(-2).map(p => p.tab), ['AREAS', 'AREA_HOOKS'], 'a STOPPED tab does not stop the next one');
  const e = setup({ enabled: byteSort(OLD), trackerTabs: [...OLD, ...NEW] });
  e.ctx.nightly();
  assert.deepEqual(e.puts.map(p => p.tab), byteSort(OLD));
  assert.equal(e.statusRows()[0][2], 'yes');
});

function selfTestWith(tabs) {
  const s = setup({ now: '2026-12-01T19:15:00Z', enabled: tabs, trackerTabs: [...OLD, ...NEW] });
  s.w.db = (fn, body) => {
    if (fn === 'tonight') return { code: 200, json: { export_group: '2026-12-01', statement_timeout: '8s', open_batches: [], tabs: tabs.map(t => ({ tab: t, status: 'MISSING' })) } };
    if (fn === 'put_tab') return { code: 200, json: { status: 'STOPPED', reason: `tab ${body.tab} is not on the list` } };
    return { code: 200, json: { status: 'LOGGED', count: 1 } };
  };
  return s;
}
test('5a: selfTest passes with exactly the 8 old tabs or exactly all 10; fails with 9 or 11', () => {
  for (const tabs of [byteSort(OLD), TEN_DB_ORDER]) {
    const s = selfTestWith(tabs);
    s.ctx.selfTest();
    const t = s.selftest().find(r => r[1] === 'tonight');
    assert.equal(t[2], 'PASS', `${tabs.length}: ${t[3]}`);
  }
  for (const tabs of [[...OLD, 'AREAS'], [...OLD, 'AREA_HOOKS'], [...TEN_DB_ORDER, 'EXTRA'], [...OLD.slice(1), ...NEW]]) {
    const s = selfTestWith(tabs);
    assert.throws(() => s.ctx.selfTest(), /selfTest: 1 check failed/, tabs.join(','));
    assert.equal(s.selftest().find(r => r[1] === 'tonight')[2], 'FAIL');
  }
});

test('5a: verifyRows_ builds id@run keys for the new tabs and writes one combined hash per tab, after #complete', () => {
  const s = setup({ now: '2026-12-01T15:00:00Z' });
  s.ctx.verifyNow();
  const v = s.verify().filter(r => r[1] !== '#complete');
  assert.deepEqual(v.filter(r => r[1] === 'AREAS').map(r => r[2]), ['AR0001@plan48B-B2-20261119-a1', 'AR0002@plan48B-B2-20261119-a1']);
  assert.deepEqual(v.filter(r => r[1] === 'AREA_HOOKS').map(r => r[2]), ['AH0001@plan48B-B2-20261119-a1', 'AH0002@plan48B-B2-20261119-a1']);
  const run = s.verify().find(r => r[1] === '#complete')[0];
  const comb = s.selftest().filter(r => r[1].startsWith('verify-combined '));
  assert.deepEqual(comb.map(r => r[1].slice('verify-combined '.length)).sort(), [...TEN_DB_ORDER].sort());
  for (const r of comb) {
    const tab = r[1].slice('verify-combined '.length);
    assert.equal(r[2], run);
    const lines = byteSort(v.filter(x => x[1] === tab).map(x => `${x[2]}:${x[3]}`)).map(l => l + '\n').join('');
    assert.equal(r[3], crypto.createHash('sha256').update(lines, 'utf8').digest('hex'), tab);
  }
  // the timing row is still there and still first
  const after = s.selftest().filter(r => r[1] === 'verify-timing' || r[1].startsWith('verify-combined '));
  assert.equal(after[0][1], 'verify-timing');
  // and the combined hashes are in the execution log too (the selftest write may fail)
  assert.ok(s.w.logs.some(l => /verify-combined/.test(l) && /AREAS=[0-9a-f]{64}/.test(l)), s.w.logs.join('\n'));
});

test('5a: combinedHash_ orders by the whole line, byte-wise (ST0010 before ST001:), every line ends with a newline', () => {
  const s = setup();
  const pairs = [['ST001', 'b'.repeat(64)], ['ST0010', 'a'.repeat(64)]];
  const want = crypto.createHash('sha256').update(`ST0010:${'a'.repeat(64)}\nST001:${'b'.repeat(64)}\n`, 'utf8').digest('hex');
  assert.equal(s.ctx.combinedHash_(pairs), want);
  assert.equal(s.ctx.combinedHash_([]), crypto.createHash('sha256').update('').digest('hex'));
});

test('review M1: a non-ASCII key in a sheet row never stops verify: all lines and #complete are written, that tab gets "n/a: non-ASCII key"', () => {
  const s = setup({ now: '2026-12-01T15:00:00Z', enabled: byteSort(OLD), trackerTabs: OLD });
  const t = s.tr.sheets.INDEX;
  t[1][0] = cell('us-1877-x1 ');                     // a pasted non-breaking space in a key
  s.ctx.verifyNow();
  const done = s.verify().filter(r => r[1] === '#complete');
  assert.equal(done.length, 1, 'verify completed');
  assert.equal(done[0][2], String(OLD.length * 2), 'every line written');
  const comb = Object.fromEntries(s.selftest().filter(r => r[1].startsWith('verify-combined ')).map(r => [r[1].slice(16), r[3]]));
  assert.equal(comb.INDEX, 'n/a: non-ASCII key');
  assert.match(comb.STORIES, /^[0-9a-f]{64}$/);
});
