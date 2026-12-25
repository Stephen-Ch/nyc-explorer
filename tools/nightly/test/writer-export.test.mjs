// Plan 47 stage 4 PR 2: export.gs, alarm.gs and session-check.mjs with writer-owned tabs (part 1 tests 10, 10b, 11b,
// 14, 14b, 14d; contract C9 1 and 7), and the all-files test (P7): every production .gs file loaded together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeWorld, load, loadAll, tracker, cell, testKeys } from './shim.mjs';
import { sessionCheck } from '../session-check.mjs';

const KEYS = testKeys();
const DIR = path.resolve(import.meta.dirname, '..');
const GOOD = ['PASS', 'ALREADY', 'NOTHING_NEW'];
const H = { STORIES: ['story_id', 'place', 'original_link', 'pointer_source (modern, credit only)', 'notes'], DELIGHTS: ['delight_id', 'loc_link', 'hook'] };
const CLAIM_H = ['unit_id', 'status', 'claimed_at_utc'];
const PRODUCTION_FILES = ['export.gs', 'constants.gs', 'queue.stub.gs', 'writer.gs'];

// export at 1:05am New York with STORIES writer-owned (owner field from tonight(), migration 0009 as changed in PR 2)
function exportWorld({ files = ['export.gs'], owner = 'writer', now = '2026-12-10T06:05:00Z', withOwner = true } = {}) {
  const w = makeWorld({ now });
  const tr = tracker(w, {
    STORIES: [H.STORIES, ['ST001', 'Union Square', '', '', 'n1']], DELIGHTS: [H.DELIGHTS, ['D001', '', 'hook 1']],
    QUEUE: [CLAIM_H], STORY_QUEUE: [CLAIM_H], REWRITE_QUEUE: [CLAIM_H],
  });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]], verify: [[cell('tab')]], selftest: [[cell('time')]] });
  Object.assign(w.props, { DB_URL: 'https://db.example/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  const state = { STORIES: 'MISSING', DELIGHTS: 'MISSING' }, puts = [];
  w.db = (fn, body) => {
    if (fn === 'tonight') return { code: 200, json: { export_group: '2026-12-10', statement_timeout: '8s', open_batches: [],
      tabs: Object.entries(state).map(([tab, s]) => ({ tab, status: s, hours_since_good: GOOD.includes(s) || s === 'MIRROR_OK' ? 0.2 : null,
        copy_id: 'c-20261210T060500Z-abcd1234', ...(withOwner ? { owner: tab === 'STORIES' ? owner : 'copy' } : {}) })) } };
    if (fn === 'put_tab') { puts.push(body); state[body.tab] = 'PASS'; return { code: 200, json: { status: 'PASS', counts: { tab_rows_retired: 0 } } }; }
    return { code: 200, json: { status: 'LOGGED', count: 1 } };
  };
  const ctx = files.length === 1 ? load(w, files[0]) : loadAll(w, files);
  return { w, ctx, tr, status, state, puts, statusRows: () => status.sheets.status.slice(1).map(r => r.map(c => c.v)) };
}

test('10: the export to-do leaves out a writer-owned tab; its status row marks it o:w and judges only copy tabs', () => {
  const s = exportWorld();
  s.ctx.nightly();
  assert.deepEqual(s.puts.map(p => p.tab), ['DELIGHTS']);
  const [, , good, tabs] = s.statusRows()[0];
  assert.equal(good, 'yes');
  assert.deepEqual(JSON.parse(tabs), { STORIES: { s: 'MISSING', h: null, o: 'w' }, DELIGHTS: { s: 'PASS', h: 0.2 } });
  const c = exportWorld({ owner: 'copy' });
  c.ctx.nightly();
  assert.deepEqual(c.puts.map(p => p.tab), ['STORIES', 'DELIGHTS'], 'owner copy: sent as before');
  const old = exportWorld({ withOwner: false });
  old.ctx.nightly();
  assert.deepEqual(old.puts.map(p => p.tab), ['STORIES', 'DELIGHTS'], 'a tonight() without owner (0008): as before');
  assert.equal(JSON.parse(old.statusRows()[0][3]).STORIES.o, undefined);
});

test('10: verifyNow and verifyOnly skip writer tabs (mirrorCheck checks them)', () => {
  const s = exportWorld({ now: '2026-12-10T19:00:00Z' });
  s.ctx.verifyNow();
  const verify = s.status.sheets.verify.slice(1).map(r => r.map(c => c.v));
  assert.ok(verify.length > 1);
  assert.ok(verify.every(r => r[1] !== 'STORIES'), JSON.stringify(verify));
  s.state.DELIGHTS = 'NOTHING_NEW';
  s.ctx.verifyOnly();                                // STORIES MISSING does not block: it is not a copy tab
  const runs = s.status.sheets.verify.slice(1).filter(r => r[1].v === '#complete');
  assert.equal(runs.length, 2);
});

test('review 12: monitorCheck marks writer tabs o:w and counts MIRROR_OK as good for them only', () => {
  const s = exportWorld();
  s.state.STORIES = 'MIRROR_OK'; s.state.DELIGHTS = 'PASS';
  s.ctx.monitorCheck();
  const mon = s.status.sheets.selftest.map(r => r.map(c => c.v)).find(r => r[1] === '#monitor');
  assert.equal(mon[2], '0');
  const row = JSON.parse(mon[3]);
  assert.equal(row[2], 'yes'); assert.equal(JSON.parse(row[3]).STORIES.o, 'w');
});

test('10b: the export waits at most 30 seconds for a held lock, exits, and the next trigger runs', () => {
  const s = exportWorld({ now: '2026-12-10T06:00:00Z' });     // 1:00am
  s.w.lockHeld = true;
  const t0 = s.w.clock.t;
  s.ctx.nightly();
  assert.deepEqual(s.w.calls, []); assert.equal(s.w.clock.t - t0, 30000);
  s.w.lockHeld = false; s.w.clock.t = Date.parse('2026-12-10T07:00:00Z');   // 2:00am
  s.ctx.nightly();
  assert.deepEqual(s.puts.map(p => p.tab), ['DELIGHTS']);
});

test('11b + P7: every production .gs file loads together, no name is defined twice, nightly() runs as export.gs alone', () => {
  const names = {};
  for (const f of PRODUCTION_FILES) {
    const src = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const m of src.matchAll(/^(?:function\s+([A-Za-z0-9_$]+)\s*\(|var\s+([A-Za-z0-9_$]+)\s*=)/gm)) {
      const n = m[1] || m[2];
      assert.ok(!names[n], `${n} is defined in ${names[n]} and ${f}`);
      names[n] = f;
    }
  }
  for (const withOwner of [true, false]) {                    // with and without 0009's owner field
    const alone = exportWorld({ withOwner }), all = exportWorld({ withOwner, files: PRODUCTION_FILES });
    alone.ctx.nightly(); all.ctx.nightly();
    assert.deepEqual(all.w.calls.map(c => c.fn), alone.w.calls.map(c => c.fn));
    assert.deepEqual(all.puts.map(p => p.tab), alone.puts.map(p => p.tab));
    assert.equal(JSON.stringify(all.statusRows().map(r => r.slice(1, 7))), JSON.stringify(alone.statusRows().map(r => r.slice(1, 7))));
  }
  // C9 1: queueTick_ exists and returns all six G1 fields; the writer entry points exist
  const all = exportWorld({ files: PRODUCTION_FILES });
  assert.deepEqual(Object.keys(all.ctx.queueTick_({})).sort(), ['alarmText', 'capHit', 'nextDueUtc', 'openUntilUtc', 'statusText', 'tickComplete', 'tickMs']);
  for (const fn of ['writer', 'mirrorCheck', 'stopCheck', 'recoverLogs', 'rebuildTab', 'rebuildStories', 'rebuildStoryText']) {
    assert.equal(typeof all.ctx[fn], 'function', fn);
  }
  // the production project pastes constants.gs, never rehearsal/constants.gs
  assert.ok(!PRODUCTION_FILES.includes('rehearsal/constants.gs'));
});

test('appsscript.json is unchanged by the writer: no new scope or advanced service (part 1 section 1)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(DIR, 'appsscript.json'), 'utf8'));
  assert.deepEqual(m.oauthScopes, ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/script.external_request', 'https://www.googleapis.com/auth/userinfo.email']);
  assert.deepEqual(m.dependencies.enabledAdvancedServices.map(x => x.serviceId), ['sheets']);
});

// ---------------------------------------------------------------- alarm and session-check

const EXPECTED = ['STORIES', 'STORY_TEXT', 'DELIGHTS'];
const wTabs = (over = {}) => ({ STORIES: { s: 'MIRROR_OK', h: 0.1, o: 'w' }, STORY_TEXT: { s: 'MIRROR_OK', h: 0.1, o: 'w' }, DELIGHTS: { s: 'NOTHING_NEW', h: 5 }, ...over });
const srow = ({ utc = '2026-12-10T11:30:10Z', group = '2026-12-10', tabs = wTabs(), stuck = '', note = 'mirrorCheck STORIES MIRROR_OK' } = {}) =>
  [utc, group, 'x', JSON.stringify(tabs), stuck, '[]', '8s', note, 'abc123'];
function alarmCheck(rows, now = '2026-12-10T12:00:00Z') {
  const w = makeWorld({ now });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')], ...rows.map(r => r.map(v => cell(v)))], alarm: [[cell('time')]] });
  Object.assign(w.props, { STATUS_SHEET_ID: status.id, EXPECTED_TABS: EXPECTED.join(',') });
  const ctx = load(w, 'alarm.gs');
  ctx.dailyCheck();
  return w.mail.length ? w.mail[0].body : '';
}

test('14: the alarm reads a clean mirrorCheck row as good; MIRROR_DIFF, a stopped tab or any stuck text as bad', () => {
  assert.equal(alarmCheck([srow()]), '');
  assert.match(alarmCheck([srow({ tabs: wTabs({ STORIES: { s: 'MIRROR_DIFF', h: 30, o: 'w' } }) })]), /STORIES: MIRROR_DIFF/);
  assert.match(alarmCheck([srow({ stuck: 'STORIES copy stopped: x; A3 no result' })]), /stuck claim: STORIES copy stopped/);
  assert.match(alarmCheck([srow({ tabs: wTabs({ DELIGHTS: { s: 'MIRROR_OK', h: 1 } }) })]), /DELIGHTS: MIRROR_OK/, 'MIRROR_OK counts only for writer tabs');
});

test('14b: last PASS 40 hours old does not matter for a writer tab with today\'s MIRROR_OK (h from the mirror)', () => {
  assert.equal(alarmCheck([srow({ tabs: wTabs({ STORIES: { s: 'MIRROR_OK', h: 0.4, o: 'w' } }) })]), '');
  assert.match(alarmCheck([srow({ tabs: wTabs({ STORIES: { s: 'MIRROR_OK', h: 40, o: 'w' } }) })]), /no good import for over 36 hours/);
});

test('14d + C9 7: last row is the night export row, or yesterday\'s mirrorCheck row: "no mirrorCheck row today"', () => {
  const exportRow = srow({ utc: '2026-12-10T06:07:00Z', note: '', tabs: wTabs({ STORIES: { s: 'MISSING', h: 20, o: 'w' } }) });
  assert.match(alarmCheck([exportRow]), /no mirrorCheck row today \(newest is 2026-12-10T06:07:00Z, an export row\)/);
  assert.match(alarmCheck([srow({ utc: '2026-12-09T11:30:10Z', group: '2026-12-09' })]), /no mirrorCheck row today \(newest is 2026-12-09T11:30:10Z\)/);
  // before cutover (no o:w anywhere): the old rules, unchanged
  const pre = srow({ utc: '2026-12-10T06:07:00Z', note: '', tabs: { STORIES: { s: 'PASS', h: 1 }, STORY_TEXT: { s: 'PASS', h: 1 }, DELIGHTS: { s: 'PASS', h: 1 } } });
  assert.equal(alarmCheck([pre]), '');
});

test('session-check applies the same writer rules', () => {
  const alarm = [['time', 'what', 'detail'], ['2026-12-10T12:00:05Z', 'checked', 'all good']];
  const now = '2026-12-10T14:00:00Z';
  assert.deepEqual(sessionCheck({ status: [['run_utc'], srow()], alarm, expected: EXPECTED, now }), []);
  const p = sessionCheck({ status: [['run_utc'], srow({ utc: '2026-12-10T06:07:00Z', note: '' })], alarm, expected: EXPECTED, now });
  assert.match(p.join('\n'), /no mirrorCheck row today/);
});
