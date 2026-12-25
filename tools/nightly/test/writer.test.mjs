// Plan 47 stage 4 PR 2: writer.gs under fake Apps Script services, a fake clock and a fake writer door.
// Numbers refer to part 1 draft 8 tests and contract draft 8 C9 tests. The real door is in writer.db.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeWorld, load, loadAll, tracker, cell, testKeys } from './shim.mjs';

const KEYS = testKeys();
export const FOLDERS = ['results', 'results/done', 'results/stopped', 'results/stopped/seen', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];
export const H = {
  STORIES: ['story_id', 'place', 'original_link', 'pointer_source (modern, credit only)', 'notes'],
  STORY_TEXT: ['story_id', 'run_id', 'lead_id', 'story_text'],
  RUNLOG: ['time', 'run_id', 'unit_id', 'note'],
  SUMMARY: ['counts', 'log_key'],
  FILES: ['key', 'file', 'log_key'],
};
export const FILES = ['export.gs', 'constants.gs', 'queue.stub.gs', 'writer.gs'];
const sha256 = s => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

// a fake writer door: results by assignment, edits by Drive id, events and cursors per tab, plus overrides per function
export function fakeDoor() {
  const d = { env: 'production', results: new Map(), edits: new Map(), events: [], cursor: { STORIES: 0, STORY_TEXT: 0 },
    rows: { STORIES: new Map(), STORY_TEXT: new Map() }, stopped: {}, nextBatch: 1, override: {}, log: [], mirror: [] };
  const ok = json => ({ code: 200, json });
  d.add = (tab, key, row) => { d.events.push({ event_id: d.events.length + 1, tab, kind: 'add', row_key: key, old_row: null, new_row: row }); d.rows[tab].set(key, row); };
  d.edit = (tab, key, patch) => { const old = d.rows[tab].get(key), row = { ...old, ...patch };
    d.events.push({ event_id: d.events.length + 1, tab, kind: 'edit', row_key: key, old_row: old, new_row: row }); d.rows[tab].set(key, row); };
  d.retire = (tab, key) => { const old = d.rows[tab].get(key);
    d.events.push({ event_id: d.events.length + 1, tab, kind: 'retire', row_key: key, old_row: old, new_row: null }); d.rows[tab].delete(key); };
  const hw = tab => Math.max(0, ...d.events.filter(e => e.tab === tab).map(e => e.event_id));
  const fresh = () => !Object.values(d.stopped).some(Boolean) && ['STORIES', 'STORY_TEXT'].every(t => d.cursor[t] === hw(t));
  d.handle = (fn, body) => {
    d.log.push(fn);
    if (d.override[fn]) { const r = d.override[fn](body, d); if (r) return r; }
    switch (fn) {
      case 'whoami': return ok(d.env);
      case 'put_result': {
        const obj = JSON.parse(body.content), aid = obj.assignment_id, ex = d.results.get(aid);
        if (body.sha256 !== sha256(body.content)) return ok({ status: 'STOPPED', reason: 'sha256 differs from the content' });
        if (ex) return ex.sha === body.sha256 ? ok({ status: 'ALREADY', batch_id: ex.batch, logs: ex.logs, logs_done: ex.done })
          : ok({ status: 'STOPPED', reason: `another result is already applied for ${aid}` });
        const r = { sha: body.sha256, batch: d.nextBatch++, logs: obj.logs, done: false, aid };
        d.results.set(aid, r);
        return ok({ status: 'PASS', batch_id: r.batch, story_ids: [], logs: obj.logs, logs_done: false });
      }
      case 'logs_done': {
        const r = [...d.results.values()].find(x => x.batch === body.batch_id);
        const want = logKeys(r.logs).sort(), got = [...body.keys].sort();
        if (JSON.stringify(want) !== JSON.stringify(got)) return ok({ status: 'STOPPED', reason: 'keys differ' });
        r.done = true; return ok({ status: 'PASS', batch_id: r.batch, logs_done: true });
      }
      case 'put_edit': {
        if (d.edits.has(body.drive_file_id)) return ok({ status: 'ALREADY', batch_id: d.edits.get(body.drive_file_id) });
        const b = d.nextBatch++; d.edits.set(body.drive_file_id, b); return ok({ status: 'PASS', batch_id: b, events: 1 });
      }
      case 'events_since': {
        const tab = body.tab, cur = d.cursor[tab], h = hw(tab);
        const page = d.events.filter(e => e.tab === tab && e.event_id > cur).slice(0, d.pageSize || 200);
        const last = page.length ? page[page.length - 1].event_id : cur, keys = new Set(page.map(e => e.row_key));
        const events = d.events.filter(e => e.tab === tab && e.event_id > cur && e.event_id <= h && (e.event_id <= last || keys.has(e.row_key)));
        return ok({ status: 'PASS', tab, cursor: cur, hw: h, page_last: last, events: structuredClone(events) });
      }
      case 'copy_done': d.cursor[body.tab] = body.event_id; return ok({ status: 'PASS', tab: body.tab, cursor: body.event_id, copy_fresh: fresh() });
      case 'mirror_stop': d.stopped[body.tab] = body.reason; return ok({ status: 'PASS', tab: body.tab, copy_fresh: false });
      case 'tab_snapshot': return ok({ status: 'PASS', tab: body.tab, event_id: hw(body.tab),
        rows: [...d.rows[body.tab].entries()].sort().map(([row_key, row]) => ({ row_key, row })) });
      case 'mirror_result': d.mirror.push(body); return ok({ status: 'MIRROR_OK', tab: body.tab, row_count: Object.keys(body.hashes).length, snapshot_event_id: body.snapshot_event_id, differences: [] });
      case 'writer_health': return ok({ status: 'PASS', env: d.env, fence: { closed: false }, copy_fresh: fresh(), logs_pending_30m: [], last_24h: {}, queue_alarm: d.queueAlarm || '',
        tabs: ['STORIES', 'STORY_TEXT'].map(t => ({ tab: t, owner: 'writer', cursor: d.cursor[t], hw: hw(t), behind: hw(t) - d.cursor[t], stopped: !!d.stopped[t], stop_reason: d.stopped[t] || null })) });
      case 'unfinished_logs': {
        const open = [...d.results.values()].filter(r => !r.done && r.batch > (body.after_batch_id || 0)).sort((a, b) => a.batch - b.batch).slice(0, Math.min(20, body.max_batches || 20));
        return ok({ status: 'PASS', batches: open.map(r => ({ batch_id: r.batch, assignment_id: r.aid, file_name: `result__${r.aid}.json`, logs: r.logs, keys: logKeys(r.logs) })),
          last_batch_id: open.length ? open[open.length - 1].batch : null });
      }
      case 'tonight': return ok({ export_group: d.group || '2026-12-10', statement_timeout: '8s', open_batches: [], tabs: d.tonightTabs || [
        { tab: 'STORIES', owner: 'writer', status: 'MIRROR_OK', hours_since_good: 0.1 }, { tab: 'STORY_TEXT', owner: 'writer', status: 'MIRROR_OK', hours_since_good: 0.1 },
        { tab: 'DELIGHTS', owner: 'copy', status: 'NOTHING_NEW', hours_since_good: 1.5 }] });
      default: return { code: 404, text: 'no such function ' + fn };
    }
  };
  return d;
}
export function logKeys(logs) {
  return [...logs.runlog.map(r => / \| key:(\S+)$/.exec(r.note)[1]), ...logs.summary.map(r => r.log_key), ...logs.files.map(r => r.log_key)];
}
export function resultText(a, { run = 'run-20261210T004500Z', files = 2, extra = {} } = {}) {
  return JSON.stringify({ format: 'nyc-result/2', assignment_id: `A${a}`, kind: 'story', run_id: run, stories: [], story_text: [],
    logs: { runlog: [{ time: '2026-12-10T01:20:00Z', run_id: run, unit_id: 'ST-MN12-1852', note: `story-run: unit ST-MN12-1852 | key:A${a}.runlog.1` }],
      summary: [{ counts: "'0042", log_key: `A${a}.summary.1` }],
      files: Array.from({ length: files }, (_, i) => ({ key: `k${i + 1}`, file: `f${i + 1}.md`, log_key: `A${a}.files.${i + 1}` })) },
    queue: {}, ...extra });
}

// 8:00pm New York, Dec 9 2026 = 01:00 UTC Dec 10
export function writerWorld({ now = '2026-12-10T01:00:00Z', pins = {}, tabs = {} } = {}) {
  const w = makeWorld({ now });
  const tr = tracker(w, { STORIES: [H.STORIES], STORY_TEXT: [H.STORY_TEXT], RUNLOG: [H.RUNLOG], SUMMARY: [H.SUMMARY], FILES: [H.FILES], ...tabs });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]] });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  Object.assign(w.props, { DB_URL: 'https://ep-test-1.apirest.c-6.example/neondb/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id, 'w.tickOk': 'true' });
  const ctx = loadAll(w, FILES);
  ctx.WRITER_PINS = { env: 'production', endpoint: 'ep-test-1', trackerId: tr.id, statusSheetId: status.id, trackerNamePrefix: '',
    folders: Object.fromEntries(FOLDERS.map(k => [k, F[k].getId()])), ...pins };
  const door = fakeDoor();
  w.db = (fn, body) => door.handle(fn, body);
  const ticks = [];
  ctx.queueTick_ = c => { ticks.push(c); return { nextDueUtc: null, statusText: 'tick ok', alarmText: '', tickMs: 3, capHit: false, openUntilUtc: null, tickComplete: true }; };
  const sheet = n => tr.sheets[n].map(r => r.map(c => c.v));
  const writerRows = () => (status.sheets.writer || []).slice(1).map(r => r.map(c => c.v));
  const statusRows = () => status.sheets.status.slice(1).map(r => r.map(c => c.v));
  const inFolder = k => [...w.files.values()].filter(f => f.kind === 'file' && f.parents.has(F[k].getId())).map(f => f.name);
  const reports = () => [...w.files.values()].filter(f => f.kind === 'file' && f.parents.has(F.reports.getId()));
  const drop = (name, text, folder = 'results') => w.makeFile(F[folder], name, text);
  const later = min => { w.clock.t += min * 60000; };
  // events made straight in the fake door (not through a writer put_result/put_edit): the writer's cache must learn of them
  const stale = () => { delete w.props['w.tab.STORIES']; delete w.props['w.tab.STORY_TEXT']; };
  return { w, ctx, tr, status, F, door, ticks, sheet, writerRows, statusRows, inFolder, reports, drop, later, stale };
}
const fns = s => s.w.calls.map(c => c.fn);
const story = (id, over = {}) => ({ story_id: id, place: `place ${id}`, original_link: `https://loc.gov/${id}`,
  'original_link__urls': `["https://loc.gov/${id}"]`, 'pointer_source (modern, credit only)': '', 'pointer_source (modern, credit only)__urls': '[]', notes: 'n', ...over });
const arr = x => Array.from(x);           // arrays made inside the script context have another prototype
const plain = x => JSON.parse(JSON.stringify(x));

// ---------------------------------------------------------------- hours, pause, pins

test('writer hours: no lock and no call from 0:45 to 6:45am New York; runs at 0:44 and 6:45', () => {
  for (const [now, runs] of [['2026-12-10T05:45:00Z', false], ['2026-12-10T11:44:00Z', false], ['2026-12-10T05:44:00Z', true], ['2026-12-10T11:45:00Z', true]]) {
    const s = writerWorld({ now });
    s.ctx.writer();
    assert.equal(s.w.calls.length > 0, runs, now);
    assert.equal(s.writerRows().length, runs ? 1 : 0, now);
  }
});

test('writer_paused: nothing at all (no call, no status row); mirrorCheck too (C9 19)', () => {
  const s = writerWorld();
  s.w.props.writer_paused = 'yes';
  s.ctx.writer(); s.ctx.mirrorCheck();
  assert.deepEqual(s.w.calls, []); assert.equal(s.writerRows().length, 0); assert.equal(s.statusRows().length, 0);
});

test('27: pins refuse before any call: another endpoint, tracker or status sheet, no folders, an unset pin', () => {
  const cases = [
    s => { s.w.props.DB_URL = 'https://ep-other-2.apirest.c-6.example/neondb/rest/v1'; },
    s => { s.w.props.DB_URL = 'https://ep-test-12.apirest.c-6.example/neondb/rest/v1'; },
    s => { s.w.props.TRACKER_ID = s.w.makeSpreadsheet('other').id; },
    s => { s.w.props.STATUS_SHEET_ID = s.w.makeSpreadsheet('other').id; },
    s => { s.ctx.WRITER_PINS = { ...s.ctx.WRITER_PINS, folders: null }; },
    s => { s.ctx.WRITER_PINS = { ...s.ctx.WRITER_PINS, endpoint: null }; },
    s => { delete s.ctx.WRITER_PINS.folders.reports; },
  ];
  for (const change of cases) {
    const s = writerWorld();
    change(s);
    assert.throws(() => s.ctx.writer(), /refused|not set|not installed|not pinned/);
    assert.deepEqual(s.w.calls, []); assert.ok(!s.w.lockHeld);
  }
});

test('27: whoami() not matching the project: refused after that one call, nothing else, the execution fails', () => {
  const s = writerWorld();
  s.door.env = 'rehearsal';
  assert.throws(() => s.ctx.writer(), /whoami\(\) answered "rehearsal", not production/);
  assert.deepEqual(fns(s), ['whoami']);
  assert.equal(s.writerRows().length, 0);
  const u = writerWorld(); u.door.env = 'unmarked';
  assert.throws(() => u.ctx.writer(), /unmarked/);
});

test('27: rehearsal pins refuse a tracker whose name does not start with SCRATCH-', () => {
  const s = writerWorld({ pins: { env: 'rehearsal', trackerNamePrefix: 'SCRATCH-' } });
  assert.throws(() => s.ctx.writer(), /SCRATCH-/);
  assert.deepEqual(s.w.calls, []);
  const ok = writerWorld({ pins: { env: 'rehearsal', trackerNamePrefix: 'SCRATCH-' } });
  ok.tr.name = 'SCRATCH-47s4 tracker'; ok.door.env = 'rehearsal';
  ok.ctx.writer();
  assert.equal(ok.writerRows().length, 1);
});

test('production constants.gs pins the step 0 endpoint, tracker and status sheet; rehearsal pins are separate', async () => {
  const fs = await import('node:fs');
  const prod = fs.readFileSync(new URL('../constants.gs', import.meta.url), 'utf8');
  assert.match(prod, /env: 'production'/); assert.match(prod, /endpoint: 'ep-morning-hill-b4nfx1pk'/);
  assert.match(prod, /trackerId: '1eeAZ3XHLiTkJL3QhdEVzE4GjIkS83FAx_gd55kgPKdE'/);
  assert.match(prod, /statusSheetId: '1UMqkRh1KKbgYVaXmiguMNn-fwzZeoRuexm4ZlOkh_Qg'/);
  const reh = fs.readFileSync(new URL('../rehearsal/constants.gs', import.meta.url), 'utf8');
  assert.match(reh, /env: 'rehearsal'/); assert.match(reh, /trackerNamePrefix: 'SCRATCH-'/);
  assert.doesNotMatch(reh, /ep-morning-hill|1eeAZ3XHLiTkJL3QhdEVzE4GjIkS83FAx_gd55kgPKdE/);
});

// ---------------------------------------------------------------- wakes

test('18: quiet day: the first run reads both tabs once (1 wake); later runs with nothing due make no Neon call', () => {
  const s = writerWorld();
  s.ctx.writer();
  assert.deepEqual(fns(s), ['whoami', 'events_since', 'events_since']);
  assert.equal(JSON.parse(s.w.props['w.wake']).part1, 1);
  s.later(10); s.w.calls.length = 0;
  for (let i = 0; i < 5; i++) { s.ctx.writer(); s.later(10); }
  assert.deepEqual(s.w.calls, []);
  assert.equal(s.writerRows().length, 6);
  assert.equal(s.ticks.length, 6, 'the tick runs every run');
});

test('18: inside a run, a call within 4 minutes of the last answer costs no wake, one 5 minutes later does; a new run always charges', () => {
  const s = writerWorld();
  s.ctx.writer();                                       // 1 wake
  s.drop('result__A1.json', resultText(1)); s.later(3);
  s.ctx.writer();                                       // a new run: charged (review 7: "within the last 4 minutes of this run")
  assert.equal(JSON.parse(s.w.props['w.wake']).part1, 2);
  s.drop('result__A2.json', resultText(2)); s.drop('result__A3.json', resultText(3)); s.later(10);
  s.w.appendMs = 75000;                                 // 4 log appends: a 5-minute gap between put_result and logs_done
  s.ctx.writer();
  assert.equal(JSON.parse(s.w.props['w.wake']).part1, 4, 'run start + one after the 5-minute gap');
  assert.ok(s.writerRows()[2][7].includes('files'), 'A3 left for the next run (time)');
});

test('18: part 1 cap reached: no Neon call, reported, the tick still runs; next day the counter starts again', () => {
  const s = writerWorld();
  s.w.props['w.wake'] = JSON.stringify({ day: '2026-12-09', part1: 18, queue: 0, cap: {} });
  s.drop('result__A1.json', resultText(1));
  s.ctx.writer();
  assert.deepEqual(s.w.calls, []);
  assert.match(s.writerRows()[0][11], /wake budget used up/);
  assert.equal(s.ticks.length, 1);
  assert.ok(JSON.parse(s.w.props['w.wake']).cap.part1);
  s.later(24 * 60);
  s.ctx.writer();
  assert.ok(fns(s).includes('put_result'));
  assert.equal(JSON.parse(s.w.props['w.wake.prev']).day, '2026-12-09');
});

// ---------------------------------------------------------------- result files and logs

test('13: result PASS: logs appended by key as text, read back, logs_done, then the file moves to done', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.ctx.writer();
  assert.deepEqual(fns(s).filter(f => f !== 'events_since'), ['whoami', 'put_result', 'logs_done']);
  assert.deepEqual(s.sheet('RUNLOG').slice(1), [['2026-12-10T01:20:00Z', 'run-20261210T004500Z', 'ST-MN12-1852', 'story-run: unit ST-MN12-1852 | key:A1.runlog.1']]);
  assert.deepEqual(s.sheet('SUMMARY').slice(1), [["'0042", 'A1.summary.1']], 'a leading apostrophe and leading zeros kept');
  assert.deepEqual(s.sheet('FILES').slice(1), [['k1', 'f1.md', 'A1.files.1'], ['k2', 'f2.md', 'A1.files.2']]);
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']); assert.deepEqual(s.inFolder('results'), []);
  assert.ok(s.door.results.get('A1').done);
  const call = s.w.calls.find(c => c.fn === 'put_result');
  assert.deepEqual(Object.keys(call.body).sort(), ['content', 'drive_file_id', 'drive_modified_utc', 'file_name', 'md5', 'sha256']);
  assert.equal(call.body.md5, crypto.createHash('md5').update(call.body.content).digest('hex'));
  assert.equal(s.w.props['w.f.' + call.body.drive_file_id], undefined, 'cache dropped after the move');
  const rel = s.w.releases[s.w.releases.length - 1];
  assert.ok(rel.flushedAt === rel.t, 'flush right before the lock release');
  // review 11: with appends taking time, the status row lands after the reconcile flush: the last flush must still be at release
  const t = writerWorld(); t.w.appendMs = 5;
  t.drop('result__A1.json', resultText(1)); t.ctx.writer();
  const r2 = t.w.releases[t.w.releases.length - 1];
  assert.equal(r2.flushedAt, r2.t);
});

test('13 lost reply: put_result commits but the reply is lost; next run ALREADY appends each log row once', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.door.override.put_result = (body, d) => { d.override.put_result = null; d.handle('put_result', body); return { code: 502, text: 'bad gateway' }; };
  s.ctx.writer();
  assert.ok(s.door.results.get('A1'), 'committed');
  assert.equal(s.sheet('RUNLOG').length, 1, 'nothing appended');
  assert.match(s.writerRows()[0][6], /put_result HTTP 502/);
  assert.ok(Number(s.w.props['w.backoff']) > s.w.clock.t, 'whole-writer wait');
  assert.equal(s.ticks.length, 0, 'tick waits too');
  s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.deepEqual(s.w.calls, [], 'inside the 30 minutes: nothing');
  s.later(25); s.ctx.writer();
  assert.equal(s.sheet('RUNLOG').length, 2); assert.equal(s.sheet('FILES').length, 3);
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
});

test('13b: a crash after the RUNLOG append, after the second FILES append, and before the move: each next run finishes once', () => {
  for (const failAt of [2, 3, 4]) {
    const s = writerWorld();
    s.drop('result__A1.json', resultText(1));
    let n = 0;
    const real = s.tr.getSheetByName;
    s.tr.getSheetByName = name => {
      const sh = real(name);
      if (sh && ['RUNLOG', 'SUMMARY', 'FILES'].includes(name)) {
        const app = sh.appendRow;
        sh.appendRow = v => { if (++n === failAt) throw new Error('Service Spreadsheets failed'); app(v); };
      }
      return sh;
    };
    s.ctx.writer();
    assert.deepEqual(s.inFolder('results'), ['result__A1.json'], `failAt ${failAt}`);
    s.tr.getSheetByName = real;
    s.later(10); s.ctx.writer();
    assert.equal(s.sheet('RUNLOG').length, 2); assert.equal(s.sheet('SUMMARY').length, 2); assert.equal(s.sheet('FILES').length, 3);
    assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  }
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  let once = true;
  s.w.moveError = () => { if (once) { once = false; return true; } return false; };
  s.ctx.writer();
  assert.ok(s.door.results.get('A1').done); assert.deepEqual(s.inFolder('results'), ['result__A1.json']);
  s.later(10); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  assert.equal(s.sheet('RUNLOG').length, 2, 'no second append');
});

test('13b: the logs_done reply lost after all appends: next run ALREADY with logs_done true, no append, file to done', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.door.override.logs_done = (body, d) => { d.override.logs_done = null; d.handle('logs_done', body); return { code: 502, text: 'lost' }; };
  s.ctx.writer();
  assert.ok(s.door.results.get('A1').done); assert.deepEqual(s.inFolder('results'), ['result__A1.json']);
  s.later(31); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  assert.equal(s.sheet('RUNLOG').length, 2); assert.equal(s.sheet('FILES').length, 3);
});

test('review 5: a log row not yet visible on read-back leaves the file in results (no log-diff report)', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  const real = s.tr.getSheetByName;
  s.tr.getSheetByName = n => { const sh = real(n); if (n === 'FILES') sh.appendRow = () => {}; return sh; };   // append "lands" later
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results'), ['result__A1.json']); assert.equal(s.reports().length, 0);
  assert.ok(!s.door.results.get('A1').done);
  s.tr.getSheetByName = real; s.later(10); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
});

test('review 6: logs_done STOPPED counts like RETRY: 30-minute wait, the 6th moves the file to stopped with a report', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.door.override.logs_done = () => ({ code: 200, json: { status: 'STOPPED', reason: 'keys differ' } });
  for (let i = 1; i <= 6; i++) { s.ctx.writer(); s.later(31); }
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
  assert.equal(s.w.calls.filter(c => c.fn === 'logs_done').length, 6);
});

test('13c: a key already in the tab with one different cell, or twice: file to results/stopped, report, nothing confirmed or appended', () => {
  for (const pre of [[['x', 'run-20261210T004500Z', 'ST-MN12-1852', 'story-run: changed | key:A1.runlog.1']],
                     [['2026-12-10T01:20:00Z', 'run-20261210T004500Z', 'ST-MN12-1852', 'story-run: unit ST-MN12-1852 | key:A1.runlog.1'],
                      ['2026-12-10T01:20:00Z', 'run-20261210T004500Z', 'ST-MN12-1852', 'story-run: unit ST-MN12-1852 | key:A1.runlog.1']]]) {
    const s = writerWorld({ tabs: { RUNLOG: [H.RUNLOG, ...pre] } });
    s.drop('result__A1.json', resultText(1));
    s.ctx.writer();
    assert.ok(!fns(s).includes('logs_done'));
    assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
    assert.equal(s.sheet('RUNLOG').length, 1 + pre.length); assert.equal(s.sheet('FILES').length, 1);
    assert.equal(s.reports().length, 1); assert.match(s.reports()[0].name, /^log-diff__A1__/);
  }
});

test('12 + 18: RETRY waits 30 minutes (no wake for it meanwhile); the 6th RETRY moves the file to stopped', () => {
  const s = writerWorld();
  s.ctx.writer(); s.later(10);                          // tabs known up to date
  s.drop('result__A1.json', resultText(1));
  s.door.override.put_result = () => ({ code: 200, json: { status: 'RETRY', reason: 'lock wait' } });
  for (let i = 1; i <= 5; i++) {
    s.w.calls.length = 0; s.ctx.writer();
    assert.deepEqual(fns(s).filter(f => f === 'put_result'), ['put_result'], `try ${i}`);
    s.later(10); s.w.calls.length = 0; s.ctx.writer(); s.later(10); s.ctx.writer();
    assert.deepEqual(s.w.calls, [], 'in backoff: no call');
    s.later(11);
  }
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
  const f = [...s.w.files.values()].find(x => x.name === 'result__A1.json');
  assert.match(f.description, /RETRY 6 times: lock wait/);
});

test('review 1: ALREADY after a lost reply also marks the tabs behind: the new rows reach the tracker in that run', () => {
  const s = writerWorld();
  s.ctx.writer();                                       // tabs known up to date
  s.drop('result__A1.json', resultText(1));
  s.door.override.put_result = (body, d) => {
    d.override.put_result = null; d.handle('put_result', body);
    d.add('STORIES', 'ST900', story('ST900'));         // what the committed result added
    return { code: 502, text: 'bad gateway' };
  };
  s.later(10); s.ctx.writer();
  s.later(31); s.ctx.writer();
  assert.equal(s.sheet('STORIES').length, 2, 'copied in the ALREADY run');
  assert.equal(s.door.cursor.STORIES, 1);
});

test('STOPPED: file to results/stopped with the reason; an edit file STOPPED to edits/stopped; ALREADY edit to done', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.door.override.put_result = () => ({ code: 200, json: { status: 'STOPPED', reason: 'queue not installed' } });
  s.drop('edit__20261210-0100__claude-2026-12-10.json', '{"x":1}', 'edits');
  s.drop('edit__20261210-0101__claude-2026-12-10.json', '{"x":2}', 'edits');
  let n = 0;
  s.door.override.put_edit = () => (++n === 1 ? { code: 200, json: { status: 'STOPPED', reason: 'old differs' } } : null);
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
  assert.deepEqual(s.inFolder('edits/stopped'), ['edit__20261210-0100__claude-2026-12-10.json']);
  assert.deepEqual(s.inFolder('edits/done'), ['edit__20261210-0101__claude-2026-12-10.json']);
  assert.deepEqual(arr(s.ticks[0].pendingResults), [], 'a STOPPED result is no longer pending');
});

test('30 + 33: 6 waiting results: 4 a run, oldest first; pendingResults names the rest; the next run takes them', () => {
  const s = writerWorld();
  for (let a = 1; a <= 6; a++) { s.drop(`result__A${a}.json`, resultText(a)); s.later(0.1); }
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done').sort(), ['result__A1.json', 'result__A2.json', 'result__A3.json', 'result__A4.json']);
  assert.deepEqual(arr(s.ticks[0].pendingResults), ['A5', 'A6']);
  assert.equal(s.ticks[0].scanComplete, true);
  s.later(10); s.ctx.writer();
  assert.equal(s.inFolder('results/done').length, 6);
  assert.deepEqual(arr(s.ticks[1].pendingResults), []);
});

test('33: accepted with logs pending is not pending; changed bytes make it pending again; a failed listing: scanComplete false', () => {
  const s = writerWorld();
  const f = s.drop('result__A1.json', resultText(1));
  const real = s.tr.getSheetByName;
  s.tr.getSheetByName = n => { const sh = real(n); if (n === 'FILES') sh.appendRow = () => { throw new Error('Service Spreadsheets failed'); }; return sh; };
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results'), ['result__A1.json']);
  assert.deepEqual(arr(s.ticks[0].pendingResults), [], 'accepted: its counts are in');
  s.later(10); s.ctx.writer();
  assert.deepEqual(arr(s.ticks[1].pendingResults), []);
  f.setContent(resultText(1, { files: 1 }));
  s.door.override.put_result = () => ({ code: 200, json: { status: 'RETRY', reason: 'lock wait' } });
  s.later(10); s.ctx.writer();
  assert.deepEqual(arr(s.ticks[2].pendingResults), ['A1'], 'new bytes: pending again');
  s.door.override.put_result = null; s.later(31); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json'], 'a second, different result for A1: STOPPED (contract C3)');
  assert.deepEqual(arr(s.ticks[3].pendingResults), []);
  const t = writerWorld();
  t.drop('result__A1.json', resultText(1));
  t.w.driveError = 'Drive listing failed';
  t.ctx.writer();
  assert.equal(t.ticks[0].scanComplete, false);
  assert.ok(!fns(t).includes('put_result'));
});

// ---------------------------------------------------------------- tick

test('G1 + C9 8: the tick gets every ctx field; a transport error in its door call starts no whole-writer wait; queue wakes count', () => {
  const s = writerWorld();
  let answer;
  s.ctx.queueTick_ = c => {
    s.ticks.push(c);
    answer = c.door('next_assignment', {});
    return { nextDueUtc: '2026-12-10T02:05:00Z', statusText: 'queue ok', alarmText: 'A3 no result', tickMs: 12, capHit: true };
  };
  s.later(5);
  s.door.override.next_assignment = () => ({ code: 503, text: 'unavailable' });
  s.ctx.writer();
  const c = s.ticks[0];
  assert.deepEqual(Object.keys(c).sort(), ['awake', 'copyFresh', 'copyFreshUtc', 'door', 'editsScanComplete', 'env', 'folders', 'msLeft', 'nowUtc', 'pendingEdits', 'pendingResults', 'scanComplete', 'wakeLeft']);
  assert.equal(c.env, 'production'); assert.equal(c.folders.overnight, s.F.overnight.getId());
  assert.equal(typeof c.msLeft(), 'number'); assert.equal(c.wakeLeft(), 8, 'awake from part 1: no queue wake');
  assert.ok(answer.transport && /HTTP 503/.test(answer.transport));
  assert.equal(s.w.props['w.backoff'], undefined);
  assert.equal(s.w.props['w.alarmText'], 'A3 no result'); assert.equal(s.w.props['w.nextDueUtc'], '2026-12-10T02:05:00Z');
  const row = s.writerRows()[0];
  assert.deepEqual([row[8], row[9], row[10]], ['queue ok', '12', 'yes']);
  // next run 10 minutes later: not awake, the tick's first call is one queue wake (whoami first)
  s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.deepEqual(fns(s), ['whoami', 'next_assignment']);
  assert.equal(JSON.parse(s.w.props['w.wake']).queue, 1);
  s.w.props['w.wake'] = JSON.stringify({ ...JSON.parse(s.w.props['w.wake']), queue: 8 });
  s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.deepEqual(plain(answer), { budget: 'refused' }); assert.deepEqual(s.w.calls, []);
});

test('G1: the tick is skipped with under 60 seconds left; the stub queue.stub.gs returns the seven fields and calls nothing', () => {
  const s = writerWorld();
  const t0 = s.w.clock.t;
  s.door.override.events_since = () => { s.w.clock.t = t0 + 305000; return null; };
  s.ctx.writer();
  assert.equal(s.ticks.length, 0);
  assert.match(s.writerRows()[0][11], /no time left for the queue tick/);
  const u = writerWorld();
  const ctx = loadAll(u.w, FILES);
  assert.deepEqual(plain(ctx.queueTick_({ door: () => assert.fail('no door call') })), { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 0, capHit: false, openUntilUtc: null, tickComplete: true });
});

// ---------------------------------------------------------------- the tracker copy


test('copy: adds become rich-text rows (whole-cell link), read back, then copy_done; a leading apostrophe survives', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900', { notes: "'Tis the season" }));
  s.door.add('STORIES', 'ST901', story('ST901', { place: '0042', original_link: '', original_link__urls: '[]' }));
  s.door.add('STORY_TEXT', 'ST900@run-1', { story_id: 'ST900', run_id: 'run-1', lead_id: 'l1', story_text: 'text' });
  s.ctx.writer();
  assert.deepEqual(s.sheet('STORIES').slice(1), [['ST900', 'place ST900', 'https://loc.gov/ST900', '', "'Tis the season"], ['ST901', 'place ST901'.replace('place ST901', '0042'), '', '', 'n']]);
  assert.deepEqual(s.tr.sheets.STORIES[1][2].links, ['https://loc.gov/ST900']);
  assert.deepEqual(s.sheet('STORY_TEXT').slice(1), [['ST900', 'run-1', 'l1', 'text']]);
  assert.deepEqual(s.door.cursor, { STORIES: 2, STORY_TEXT: 3 });
  assert.equal(s.w.props['w.copyFresh'], 'true');
  const order = fns(s);
  assert.ok(order.indexOf('copy_done') > order.indexOf('events_since'));
  assert.ok(s.w.richWrites.every(x => x.rows === 1), 'one write per row');
});

test('15: chains: A to B to C with the tracker at B writes C; at A (run died before copy_done) writes C; at C moves on', () => {
  for (const at of ['A', 'B', 'C']) {
    const s = writerWorld();
    s.door.add('STORIES', 'ST900', story('ST900', { notes: 'A' }));
    s.ctx.writer();                                                     // tracker at A, cursor 1
    s.door.edit('STORIES', 'ST900', { notes: 'B' });
    s.door.edit('STORIES', 'ST900', { notes: 'C' });
    s.stale();
    if (at !== 'A') s.tr.sheets.STORIES[1][4] = cell(at);
    s.later(10); s.ctx.writer();
    assert.equal(s.sheet('STORIES')[1][4], 'C', at);
    assert.equal(s.door.cursor.STORIES, 3);
    assert.ok(!s.door.stopped.STORIES);
  }
});

test('15c + retire: A to B then retire clears the row; 15d: a page ending at B with C beyond it writes C', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.door.add('STORIES', 'ST901', story('ST901'));
  s.ctx.writer();
  s.door.edit('STORIES', 'ST900', { notes: 'B' }); s.door.retire('STORIES', 'ST900'); s.stale();
  s.later(10); s.ctx.writer();
  assert.deepEqual(s.sheet('STORIES')[1], ['', '', '', '', '']);
  assert.deepEqual(s.sheet('STORIES')[2][0], 'ST901');
  const t = writerWorld();
  t.door.pageSize = 2;
  t.door.add('STORIES', 'ST900', story('ST900', { notes: 'A' }));
  t.door.edit('STORIES', 'ST900', { notes: 'B' });
  t.door.add('STORIES', 'ST901', story('ST901'));
  t.door.edit('STORIES', 'ST900', { notes: 'C' });
  t.ctx.writer();
  assert.equal(t.sheet('STORIES')[1][4], 'C'); assert.equal(t.door.cursor.STORIES, 2, 'cursor at the page end only');
  assert.equal(t.sheet('STORIES').length, 2, 'ST901 not in this page');
  t.later(10); t.ctx.writer();
  assert.equal(t.sheet('STORIES').length, 3); assert.equal(t.door.cursor.STORIES, 4);
});

test('15e + 24: a tracker value from no event: report, mirror_stop, no copy_done; the other tab still copies', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900', { notes: 'A' }));
  s.ctx.writer();
  s.door.edit('STORIES', 'ST900', { notes: 'B' });
  s.tr.sheets.STORIES[1][4] = cell('typed by hand');
  s.door.add('STORY_TEXT', 'ST900@r', { story_id: 'ST900', run_id: 'r', lead_id: 'l', story_text: 't' });
  s.stale(); s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.match(s.door.stopped.STORIES, /not in its chain/);
  assert.equal(s.door.cursor.STORIES, 1);
  assert.equal(s.sheet('STORIES')[1][4], 'typed by hand', 'not overwritten');
  assert.equal(s.reports().length, 1); assert.match(s.reports()[0].name, /^mirror-diff__STORIES__/);
  assert.equal(s.door.cursor.STORY_TEXT, 3, 'one tab stopped does not stall the other (event ids are shared by both tabs)');
  assert.equal(s.w.props['w.copyFresh'], 'false');
  s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.ok(!s.w.calls.some(c => c.fn === 'events_since' && c.body.tab === 'STORIES'), 'a stopped tab is not work');
});

test('16: a Sheets failure: no flag, cursor stays, 30 minutes; 6 in a row: report and mirror_stop', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.w.richFailAt = 1;
  s.ctx.writer();
  assert.equal(s.door.cursor.STORIES, 0); assert.ok(!s.door.stopped.STORIES);
  assert.equal(JSON.parse(s.w.props['w.tab.STORIES']).fails, 1);
  s.later(10); s.w.calls.length = 0; s.ctx.writer();
  assert.ok(!s.w.calls.some(c => c.fn === 'events_since' && c.body.tab === 'STORIES'), 'tab backoff');
  s.w.sheetError = 'Service Spreadsheets failed';
  for (let i = 2; i <= 6; i++) { s.later(31); s.ctx.writer(); }
  assert.match(s.door.stopped.STORIES, /6 copy failures in a row/);
  assert.equal(s.reports().length, 1);
  s.w.sheetError = null;
  const t = writerWorld();
  t.door.add('STORIES', 'ST900', story('ST900'));
  t.w.richFailAt = 1; t.ctx.writer(); t.w.richFailAt = 0;
  t.later(31); t.ctx.writer();
  assert.equal(t.door.cursor.STORIES, 1); assert.equal(JSON.parse(t.w.props['w.tab.STORIES']).fails, 0);
});

test('review 3: an HTTP error on events_since or copy_done is a short tab failure, not a whole-writer wait; the other tab and files go on', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.door.add('STORY_TEXT', 'ST900@r', { story_id: 'ST900', run_id: 'r', lead_id: 'l', story_text: 't' });
  s.door.override.events_since = b => (b.tab === 'STORIES' ? { code: 500, text: 'function broke' } : null);
  s.drop('result__A1.json', resultText(1));
  s.ctx.writer();
  assert.equal(s.w.props['w.backoff'], undefined);
  assert.equal(JSON.parse(s.w.props['w.tab.STORIES']).fails, 1);
  assert.equal(s.door.cursor.STORY_TEXT, 2);
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  for (let i = 2; i <= 6; i++) { s.later(31); s.ctx.writer(); }
  assert.match(s.door.stopped.STORIES, /6 copy failures in a row/);
  const t = writerWorld();
  t.door.add('STORIES', 'ST900', story('ST900'));
  t.door.override.copy_done = () => ({ code: 503, text: 'unavailable' });
  t.ctx.writer();
  assert.equal(t.w.props['w.backoff'], undefined); assert.equal(JSON.parse(t.w.props['w.tab.STORIES']).fails, 1);
  // a request with no reply at all is still the whole-writer wait
  const u = writerWorld();
  u.door.override.events_since = () => ({ hang: true });
  u.ctx.writer();
  assert.ok(Number(u.w.props['w.backoff']) > u.w.clock.t);
});

test('two tracker rows with the same key, or a database row with a column the tab lacks: the tab stops', () => {
  const s = writerWorld({ tabs: { STORIES: [H.STORIES, ['ST900', 'a', '', '', 'n'], ['ST900', 'b', '', '', 'n']] } });
  s.door.rows.STORIES.set('ST900', story('ST900'));
  s.door.edit('STORIES', 'ST900', { notes: 'x' });
  s.ctx.writer();
  assert.match(s.door.stopped.STORIES, /2 tracker rows/);
  const t = writerWorld();
  t.door.add('STORIES', 'ST900', story('ST900', { extra_col: 'x' }));
  t.ctx.writer();
  assert.match(t.door.stopped.STORIES, /columns differ/);
});

test('32: writer_paused set mid-run: stops before its next Sheets write and door call; flush before release; no status row', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.door.add('STORIES', 'ST901', story('ST901'));
  s.w.afterRichWrite = () => { s.w.props.writer_paused = 'yes'; };
  s.ctx.writer();
  assert.equal(s.w.richWrites.length, 1);
  assert.ok(!fns(s).includes('copy_done'));
  assert.equal(s.writerRows().length, 0);
  const rel = s.w.releases[s.w.releases.length - 1];
  assert.equal(rel.flushedAt, rel.t);
});

test('32: a second execution waiting for the lock gets nothing done while the first holds it', () => {
  const s = writerWorld();
  s.w.lockHeld = true;
  s.ctx.writer();
  assert.deepEqual(s.w.calls, []);
  assert.equal(s.ctx.stopCheck(), 'busy');
  s.w.lockHeld = false;
  assert.equal(s.ctx.stopCheck(), 'drained');
  assert.ok(!s.w.lockHeld);
});

// ---------------------------------------------------------------- mirrorCheck

test('14: mirrorCheck brings the copy up to date, hashes the tracker, writes the morning status row with writer tabs marked', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });                // 6:30am New York
  s.w.props['w.heartbeat'] = '2026-12-10T05:40:00Z';
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.door.group = '2026-12-10';
  s.ctx.mirrorCheck();
  assert.equal(s.sheet('STORIES').length, 2, 'copied first');
  assert.equal(s.door.mirror.length, 2);
  const m = s.door.mirror.find(x => x.tab === 'STORIES');
  assert.deepEqual(Object.keys(m.hashes), ['ST900']); assert.equal(m.snapshot_event_id, 1);
  const rows = s.statusRows();
  assert.equal(rows.length, 1);
  const [, group, good, tabs, stuck, , , note] = rows[0];
  assert.equal(group, '2026-12-10'); assert.equal(good, 'yes', stuck);
  assert.deepEqual(JSON.parse(tabs).STORIES, { s: 'MIRROR_OK', h: 0.1, o: 'w' });
  assert.equal(JSON.parse(tabs).DELIGHTS.o, undefined);
  assert.match(note, /^mirrorCheck STORIES MIRROR_OK; STORY_TEXT MIRROR_OK/);
  assert.equal(s.writerRows().length, 0, 'mirrorCheck writes the status row only');
});

test('14 + C9 7: problems go to the stuck-claim column: stopped files (not stopped/seen), backoff, stale heartbeat, alarmText, queue_alarm', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });
  s.w.props['w.heartbeat'] = '2026-12-09T20:00:00Z';
  s.w.props['w.alarmText'] = 'A3 no result, slot 9:45pm';
  s.door.queueAlarm = 'slot 10:45pm missed';
  s.drop('result__A9.json', '{}', 'results/stopped');
  s.drop('result__A8.json', '{}', 'results/stopped/seen');
  s.w.props['w.f.drvX'] = JSON.stringify({ name: 'result__A7.json', next: s.w.clock.t + 600000 });
  s.ctx.mirrorCheck();
  const [, , good, , stuck] = s.statusRows()[0];
  assert.equal(good, 'no');
  for (const want of [/results\/stopped: result__A9.json/, /file in backoff: result__A7.json/, /writer heartbeat 15\.5 hours old/,
                      /A3 no result, slot 9:45pm/, /slot 10:45pm missed/]) assert.match(stuck, want);
  assert.doesNotMatch(stuck, /A8/);
  assert.ok(!s.w.calls.some(c => c.fn === 'next_assignment'), 'no Neon for alarmText');
});

test('review 2: mirrorCheck copies every page first (450 events); a copy that fails skips mirror_result for that tab and is reported', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });
  for (let i = 0; i < 450; i++) s.door.add('STORIES', `ST${1000 + i}`, story(`ST${1000 + i}`));
  s.ctx.mirrorCheck();
  assert.equal(s.door.cursor.STORIES, 450); assert.equal(s.sheet('STORIES').length, 451);
  assert.equal(s.door.mirror.filter(m => m.tab === 'STORIES').length, 1);
  const t = writerWorld({ now: '2026-12-10T11:30:00Z' });
  t.door.add('STORIES', 'ST900', story('ST900'));
  t.w.richFailAt = 1;
  t.ctx.mirrorCheck();
  assert.deepEqual(t.door.mirror.map(m => m.tab), ['STORY_TEXT'], 'no mirror_result on a short copy: no MIRROR_DIFF stop');
  assert.ok(!t.door.stopped.STORIES);
  assert.match(t.statusRows()[0][4], /STORIES not mirror-checked: copy not up to date/);
});

test('review 4: a pause seen during mirrorCheck stops it before tonight() and the status row', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });
  s.door.override.mirror_result = (b, d) => { if (b.tab === 'STORY_TEXT') s.w.props.writer_paused = 'yes'; return null; };
  s.ctx.mirrorCheck();
  assert.ok(!s.w.calls.some(c => c.fn === 'tonight' || c.fn === 'writer_health'));
  assert.equal(s.statusRows().length, 0);
});

test('14c: after a mirror difference the cached copy_fresh is false with a new copyFreshUtc', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });
  s.door.override.mirror_result = (b, d) => { d.stopped[b.tab] = 'mirror diff: 1 rows'; return { code: 200, json: { status: 'MIRROR_DIFF', tab: b.tab, differences: ['ST900'] } }; };
  s.ctx.mirrorCheck();
  assert.equal(s.w.props['w.copyFresh'], 'false');
  assert.ok(Date.parse(s.w.props['w.copyFreshUtc']) >= Date.parse('2026-12-10T11:30:00Z'), 'refreshed now');
  assert.ok(JSON.parse(s.w.props['w.tab.STORIES']).stopped);
  assert.match(s.statusRows()[0][4], /STORIES copy stopped/);
});

// ---------------------------------------------------------------- recovery

test('34 + C12 step 6: recoverLogs pages 45 unconfirmed batches 20, 20, 5, appends by key, confirms all, also while paused', () => {
  const s = writerWorld();
  s.w.props.writer_paused = 'yes';
  for (let a = 1; a <= 45; a++) s.door.results.set(`A${a}`, { sha: 'x', batch: a, logs: JSON.parse(resultText(a, { files: 1 })).logs, done: false, aid: `A${a}` });
  // batch 3 crashed earlier after its RUNLOG append
  s.tr.sheets.RUNLOG.push(['2026-12-10T01:20:00Z', 'run-20261210T004500Z', 'ST-MN12-1852', 'story-run: unit ST-MN12-1852 | key:A3.runlog.1'].map(v => cell(v)));
  const out = s.ctx.recoverLogs();
  assert.equal(out.done, true); assert.equal(out.confirmed.length, 45);
  assert.equal(s.w.calls.filter(c => c.fn === 'unfinished_logs').length, 4);
  assert.equal(s.sheet('RUNLOG').length, 46, 'every key once');
  assert.ok([...s.door.results.values()].every(r => r.done));
  // stopped after page 1, run again from a fresh session: starts from the first page, ends with all confirmed once
  const t = writerWorld();
  for (let a = 1; a <= 45; a++) t.door.results.set(`A${a}`, { sha: 'x', batch: a, logs: JSON.parse(resultText(a, { files: 1 })).logs, done: false, aid: `A${a}` });
  let pages = 0;
  t.door.override.unfinished_logs = () => { if (++pages === 2) return { code: 503, text: 'allocation ended' }; return null; };
  assert.throws(() => t.ctx.recoverLogs());
  assert.equal([...t.door.results.values()].filter(r => r.done).length, 20);
  t.door.override.unfinished_logs = null;
  t.ctx.recoverLogs();
  assert.equal(t.sheet('RUNLOG').length, 46);
});

test('17: rebuildTab saves a stray tracker edit to a report first, rewrites the tab from the snapshot, reads it back', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900', { notes: "'quoted" }));
  s.door.add('STORIES', 'ST901', story('ST901'));
  s.ctx.writer();
  s.tr.sheets.STORIES[2][1] = cell('stray edit');
  s.tr.sheets.STORIES.push(['ST999', 'not in the database', '', '', ''].map(v => cell(v)));
  s.w.props.writer_paused = 'yes';                            // C12: attended, while paused
  const out = s.ctx.rebuildStories();
  assert.deepEqual(plain(out), { tab: 'STORIES', rows: 2, event_id: 2, differences: 2 });
  assert.deepEqual(s.sheet('STORIES').slice(1), [['ST900', 'place ST900', 'https://loc.gov/ST900', '', "'quoted"], ['ST901', 'place ST901', 'https://loc.gov/ST901', '', 'n'], ['', '', '', '', '']]);
  assert.equal(s.reports().length, 1); assert.match(s.reports()[0].name, /^rebuild__STORIES__/);
  assert.equal(s.w.calls.filter(c => c.fn === 'copy_done').length, 1, 'only the earlier writer run moved a cursor');
  assert.equal(s.w.calls.filter(c => c.fn === 'events_since').length, 2, 'rebuild reads no events');
  assert.throws(() => s.ctx.rebuildTab('DELIGHTS'), /not a writer tab/);
});


// ---------------------------------------------------------------- ChatGPT code review round 1

test('ChatGPT 1 (blocker): a pause set while whoami is in flight stops the writer before put_result', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.door.override.whoami = () => { s.w.props.writer_paused = 'yes'; return null; };
  s.ctx.writer();
  assert.deepEqual(fns(s), ['whoami']);
  assert.equal(s.writerRows().length, 0);
  const rel = s.w.releases[s.w.releases.length - 1];
  assert.equal(rel.flushedAt, rel.t);
});

test('ChatGPT 2: mirrorCheck whose whoami never answers does not call tonight(); the status row says the environment is not verified', () => {
  const s = writerWorld({ now: '2026-12-10T11:30:00Z' });
  s.door.override.whoami = () => ({ code: 503, text: 'unavailable' });
  s.ctx.mirrorCheck();
  assert.ok(!s.w.calls.some(c => c.fn === 'tonight'));
  const [, , good, tabs, stuck] = s.statusRows()[0];
  assert.equal(good, 'no'); assert.equal(tabs, '{}');
  assert.match(stuck, /environment not verified/);
});

test('ChatGPT 3: a hand edit made after the tab read and before the write: not overwritten, tab stopped, report', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900', { notes: 'A' }));
  s.door.add('STORIES', 'ST901', story('ST901', { notes: 'A' }));
  s.ctx.writer();
  s.door.edit('STORIES', 'ST900', { notes: 'B' });
  s.door.edit('STORIES', 'ST901', { notes: 'B' });
  s.stale();
  s.w.afterRichWrite = () => { s.tr.sheets.STORIES[2][4] = cell('hand edit'); s.w.afterRichWrite = null; };
  s.later(10); s.ctx.writer();
  assert.equal(s.sheet('STORIES')[1][4], 'B');
  assert.equal(s.sheet('STORIES')[2][4], 'hand edit', 'the hand edit survives');
  assert.match(s.door.stopped.STORIES, /changed during the copy/);
  assert.equal(s.door.cursor.STORIES, 2, 'no copy_done for the page');
  // a retire meets the same check
  const t = writerWorld();
  t.door.add('STORIES', 'ST900', story('ST900')); t.door.add('STORIES', 'ST901', story('ST901'));
  t.ctx.writer();
  t.door.edit('STORIES', 'ST900', { notes: 'B' }); t.door.retire('STORIES', 'ST901'); t.stale();
  t.w.afterRichWrite = () => { t.tr.sheets.STORIES[2][1] = cell('hand edit'); t.w.afterRichWrite = null; };
  t.later(10); t.ctx.writer();
  assert.equal(t.sheet('STORIES')[2][1], 'hand edit'); assert.match(t.door.stopped.STORIES, /changed during the copy/);
});

test('ChatGPT 4: rebuildTab reports a non-empty row with blank key cells (with its sheet row) before clearing it', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900'));
  s.ctx.writer();
  s.tr.sheets.STORIES.push(['', '', '', '', 'notes with no key'].map(v => cell(v)));
  const out = s.ctx.rebuildStories();
  assert.equal(out.differences, 1);
  const rep = JSON.parse(s.reports()[0].bytes.toString());
  assert.deepEqual(rep.differences.map(d => [d.key, d.sheet_row]), [['(no key)', 3]]);
  assert.equal(rep.differences[0].tracker[0].text[4], 'notes with no key');
});

test('ChatGPT 5: two Drive files named result__A1.json: A1 stays pending while either one is unresolved', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1)); s.later(0.1);
  for (const a of [2, 3, 4]) { s.drop(`result__A${a}.json`, resultText(a)); s.later(0.1); }
  s.drop('result__A1.json', resultText(1, { files: 1 }));          // a second, different A1 file, beyond the 4-file cap
  s.ctx.writer();
  assert.deepEqual(arr(s.ticks[0].pendingResults), ['A1']);
  s.later(10); s.ctx.writer();
  assert.deepEqual(arr(s.ticks[1].pendingResults), [], 'the second A1 got its answer (STOPPED: another result)');
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
});


// ---------------------------------------------------------------- ChatGPT code review round 2

test('ChatGPT r2 blocker: a pause set during the row re-read: no clear, insert, format or write after it', () => {
  for (const kind of ['retire', 'edit', 'add']) {
    const s = writerWorld();
    s.door.add('STORIES', 'ST900', story('ST900'));
    s.ctx.writer();
    if (kind === 'retire') s.door.retire('STORIES', 'ST900');
    else if (kind === 'edit') s.door.edit('STORIES', 'ST900', { notes: 'B' });
    else s.door.add('STORIES', 'ST901', story('ST901'));
    s.stale(); s.later(10);
    const sh = s.tr.getSheetByName('STORIES'), realGet = s.tr.getSheetByName, mutations = [];
    s.tr.getSheetByName = n => {
      const x = realGet(n);
      if (n !== 'STORIES') return x;
      const gr = x.getRange;
      x.getRange = (...a) => {
        const r = gr(...a), dv = r.getDisplayValues;
        r.getDisplayValues = () => { if (a[2] === 1 && a[0] >= 2) s.w.props.writer_paused = 'yes'; return dv(); };   // the re-read of one row
        for (const m of ['clearContent', 'setNumberFormat', 'setRichTextValues']) { const f = r[m]; r[m] = (...b) => { mutations.push(m); return f(...b); }; }
        return r;
      };
      const ins = x.insertRowsAfter; x.insertRowsAfter = (...b) => { mutations.push('insertRowsAfter'); return ins(...b); };
      return x;
    };
    s.ctx.writer();
    assert.deepEqual(mutations, [], kind);
    assert.equal(s.writerRows().length, 1, `${kind}: no status row after the pause (only the first run's)`);
  }
});

test('ChatGPT r2 major: the mirror-diff report holds the row as found at the re-read, with its sheet row', () => {
  const s = writerWorld();
  s.door.add('STORIES', 'ST900', story('ST900', { notes: 'A' }));
  s.door.add('STORIES', 'ST901', story('ST901', { notes: 'A' }));
  s.ctx.writer();
  s.door.edit('STORIES', 'ST900', { notes: 'B' }); s.door.edit('STORIES', 'ST901', { notes: 'B' }); s.stale();
  s.w.afterRichWrite = () => { s.tr.sheets.STORIES[2][4] = cell('hand edit'); s.w.afterRichWrite = null; };
  s.later(10); s.ctx.writer();
  const rep = JSON.parse(s.reports()[0].bytes.toString());
  assert.equal(rep.detail.sheet_row, 3);
  assert.equal(rep.detail.observed.text[4], 'hand edit');
  // an occupied append slot is reported with what is in it
  const t = writerWorld();
  t.door.add('STORIES', 'ST900', story('ST900')); t.door.add('STORIES', 'ST901', story('ST901'));
  t.w.afterRichWrite = () => { t.tr.sheets.STORIES.push(['x', 'typed into the next row', '', '', ''].map(v => cell(v))); t.w.afterRichWrite = null; };
  t.ctx.writer();
  const r2 = JSON.parse(t.reports()[0].bytes.toString());
  assert.equal(r2.detail.sheet_row, 3); assert.equal(r2.detail.observed.text[1], 'typed into the next row');
});


// ---------------------------------------------------------------- ChatGPT code review round 3

test('ChatGPT r3: a result file replaced during put_result: logs of the accepted batch finish, the new version stays pending in results', () => {
  const s = writerWorld();
  const f = s.drop('result__A1.json', resultText(1)); s.later(1);
  s.door.override.put_result = (body, d) => { d.override.put_result = null; f.setContent(resultText(1, { files: 1 })); return null; };
  s.ctx.writer();
  assert.ok(s.door.results.get('A1').done, 'the accepted batch logs are finished');
  assert.equal(s.sheet('FILES').length, 3, 'the accepted version had 2 FILES rows');
  assert.deepEqual(s.inFolder('results'), ['result__A1.json'], 'the replacement is not moved to done');
  assert.deepEqual(arr(s.ticks[0].pendingResults), ['A1']);
  s.later(10); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json'], 'next run: a different result for A1 is STOPPED (contract C3)');
});

test('ChatGPT r3: replaced during log reconcile (before the move): stays in results; an edit file replaced in flight is not moved to done', () => {
  const s = writerWorld();
  const f = s.drop('result__A1.json', resultText(1)); s.later(1);
  s.door.override.logs_done = () => { s.later(1); f.setContent(resultText(1, { files: 1 })); return null; };
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results'), ['result__A1.json']);
  const t = writerWorld();
  const e = t.drop('edit__20261210-0100__claude-2026-12-10.json', '{"x":1}', 'edits'); t.later(1);
  t.door.override.put_edit = () => { t.later(1); e.setContent('{"x":2}'); return null; };
  t.ctx.writer();
  assert.deepEqual(t.inFolder('edits'), ['edit__20261210-0100__claude-2026-12-10.json']);
});

// ---------------------------------------------------------------- files still waiting (panel plan 1, A32)
// The real 7:00am alarm.gs reads the row; its email goes to the fake mail service.

const at = (s, iso) => { s.w.clock.t = Date.parse(iso); };
const EVENING = '2026-12-09T22:00:00Z', LAST_SLOT = '2026-12-10T05:16:00Z', LAST_RUN = '2026-12-10T05:40:00Z';   // 5pm, 12:16am, 12:40am
const MORNING = '2026-12-10T11:30:00Z';                                                                        // 6:30am
// one row of the status sheet, and the email the real 7:00am dailyCheck() sends from it
function morning(s, iso = MORNING) {
  at(s, iso); s.door.group = iso.slice(0, 10); s.ctx.mirrorCheck();
  const row = s.statusRows().at(-1);
  s.w.props.EXPECTED_TABS = Object.keys(JSON.parse(row[3])).join(',');
  const before = s.w.mail.length;
  at(s, iso.replace(/T(\d\d):30/, 'T$1:59'));
  load(s.w, 'alarm.gs').dailyCheck();
  return { good: row[2], stuck: row[4], mail: s.w.mail.slice(before).map(m => m.body).join('\n') };
}
const evening = () => writerWorld({ now: EVENING });
const run = (s, iso) => { at(s, iso); s.ctx.writer(); };
const stray = s => s.drop('old stray.json', '{}');      // the guards hold one file that must be named, so they prove the block ran

test('waiting 1: six slightly wrong names from 5pm are named in the row and in the email', () => {
  const s = evening();
  const results = ['result_A9.json', 'Result__A9.json', 'result__A9 (1).json', 'result__A9.json.txt', 'result__A9.JSON'];
  results.forEach(n => s.drop(n, resultText(9)));
  s.drop('edit__20261209__x.json', '{}', 'edits');
  run(s, EVENING); run(s, LAST_RUN);
  const m = morning(s);
  assert.equal(m.good, 'no');
  assert.match(m.stuck, /results: 5 files still waiting: /); assert.match(m.stuck, /edits: 1 file still waiting: /);
  for (const n of [...results, 'edit__20261209__x.json']) assert.ok(m.mail.includes(`${n} (name not recognized)`), n);
});

test('waiting 2: a result whose database call always fails, and the good files held up behind it, are all named', () => {
  const s = evening();
  s.door.override.put_result = () => ({ code: 500, text: 'boom' });
  for (const a of [1, 2, 3]) s.drop(`result__A${a}.json`, resultText(a));
  run(s, EVENING); run(s, '2026-12-10T00:00:00Z'); run(s, LAST_RUN);
  const left = s.inFolder('results');
  assert.ok(left.length > 0);
  const m = morning(s);
  assert.equal(m.good, 'no');
  for (const n of left) assert.ok(m.mail.includes(n), n);
  assert.ok(!m.stuck.includes('not recognized'));
});

test('waiting 3: the same failure for a file made at 12:16am, the last night slot', () => {
  const s = evening();
  run(s, EVENING);
  s.door.override.put_result = () => ({ code: 500, text: 'boom' });
  at(s, LAST_SLOT); s.drop('result__A4.json', resultText(4));
  run(s, LAST_RUN);
  assert.match(morning(s).mail, /results: 1 file still waiting: result__A4\.json/);
});

test('waiting 4: a STOPPED file whose move keeps failing and whose modified time is refreshed is named on day 1 and day 2', () => {
  const s = evening();
  s.door.override.put_result = () => ({ code: 200, json: { status: 'STOPPED', reason: 'bad file' } });
  s.w.moveError = () => true;
  const f = s.drop('result__A5.json', resultText(5));
  const plain = f.setDescription; f.setDescription = d => { f.updated = s.w.clock.t; return plain(d); };
  run(s, EVENING); run(s, LAST_RUN);
  f.updated = Date.parse(MORNING) - 60000;
  assert.match(morning(s).mail, /still waiting: result__A5\.json/);
  run(s, '2026-12-11T05:40:00Z');
  f.updated = Date.parse('2026-12-11T11:29:00Z');
  assert.match(morning(s, '2026-12-11T11:30:00Z').mail, /still waiting: result__A5\.json/);
});

test('waiting 5 and 6: a stage file 3 hours old, and a result file dropped in edits, are named', () => {
  const s = evening();
  s.drop('result__A6.json', resultText(6), 'edits');
  run(s, EVENING); run(s, LAST_RUN);
  at(s, '2026-12-10T08:30:00Z'); s.drop('stage__A7.json', '{}');
  const m = morning(s);
  assert.match(m.mail, /results: 1 file still waiting: stage__A7\.json \(name not recognized\)/);
  assert.match(m.mail, /edits: 1 file still waiting: result__A6\.json \(name not recognized\)/);
});

test('waiting 7: twelve waiting files give the count, ten names and "and 2 more"', () => {
  const s = evening();
  for (let i = 1; i <= 12; i++) s.drop(`wrong ${i}.json`, '{}');
  run(s, LAST_RUN);
  const { stuck } = morning(s);
  assert.match(stuck, /results: 12 files still waiting: wrong 1\.json/); assert.match(stuck, /wrong 10\.json \(name not recognized\) and 2 more/);
  assert.ok(!stuck.includes('wrong 11.json'));
});

test('waiting 8 and 13: results breaks at its second file; edits and results/stopped still show in the same row', () => {
  const s = evening();
  s.drop('wrong.json', '{}'); s.drop('wrong 2.json', '{}').getDateCreated = () => { throw new Error('Drive hiccup'); };
  s.drop('misnamed edit.json', '{}', 'edits'); s.drop('result__A8.json', '{}', 'results/stopped');
  run(s, LAST_RUN);
  const { stuck, mail } = morning(s);
  for (const x of ['results not listed: Drive hiccup', 'edits: 1 file still waiting: misnamed edit.json', 'results/stopped: result__A8.json']) {
    assert.ok(stuck.includes(x), x); assert.ok(mail.includes(x), x);
  }
  assert.ok(!stuck.includes('results: '), 'no half list');
});

test('waiting 9: good names made after 12:25am and a 20-minute-old stage file are not named (one old stray is)', () => {
  const s = evening(); stray(s);
  run(s, LAST_RUN);
  for (const [t, a] of [['05:55', 1], ['06:30', 2], ['11:10', 3]]) { at(s, `2026-12-10T${t}:00Z`); s.drop(`result__A${a}.json`, resultText(a)); }
  s.drop('stage__A4.json', '{}');
  assert.match(morning(s).stuck, /^results: 1 file still waiting: old stray\.json \(name not recognized\)$/);
});

test('waiting 10: a normal night leaves nothing waiting and the row says yes; with an old stray it names only that', () => {
  for (const extra of [false, true]) {
    const s = evening(); if (extra) stray(s);
    run(s, EVENING);
    at(s, LAST_SLOT); s.drop('result__A1.json', resultText(1));
    run(s, '2026-12-10T05:20:00Z'); run(s, LAST_RUN);
    assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
    const m = morning(s);
    assert.equal(m.good, extra ? 'no' : 'yes', m.stuck);
    assert.equal(m.stuck, extra ? 'results: 1 file still waiting: old stray.json (name not recognized)' : '');
    assert.equal(m.mail === '', !extra);
  }
});

test('waiting 11: the check moves, renames and describes nothing, and makes no extra database call', () => {
  const look = s => [...s.w.files.values()].filter(f => f.kind === 'file').map(f => [f.name, f.description, f.updated, ...f.parents]);
  const night = drop => {
    const s = evening(); run(s, LAST_RUN);
    if (drop) { at(s, EVENING); stray(s); s.drop('result__A1.json', resultText(1)); s.drop('odd.json', '{}', 'edits'); }
    at(s, MORNING); s.door.group = '2026-12-10'; const before = look(s), n = s.w.calls.length;
    s.ctx.mirrorCheck();
    assert.deepEqual(look(s), before);
    return { calls: s.w.calls.slice(n).map(c => c.fn), stuck: s.statusRows().at(-1)[4] };
  };
  const a = night(false), b = night(true);
  assert.deepEqual(b.calls, a.calls); assert.equal(a.stuck, ''); assert.match(b.stuck, /still waiting/);
});

test('waiting 12: clock-change mornings: made at 12:16am is named, made at 12:55am is not', () => {
  // [12:16am, 12:40am, 12:55am, 6:30am] New York: spring forward (EST to EDT) and fall back (EDT to EST)
  for (const [slot, last, quiet, morn] of [
    ['2027-03-14T05:16:00Z', '2027-03-14T05:40:00Z', '2027-03-14T05:55:00Z', '2027-03-14T10:30:00Z'],
    ['2027-11-07T04:16:00Z', '2027-11-07T04:40:00Z', '2027-11-07T04:55:00Z', '2027-11-07T11:30:00Z']]) {
    const s = writerWorld({ now: slot });
    s.door.override.put_result = () => ({ code: 500, text: 'boom' });
    s.drop('result__A1.json', resultText(1));
    run(s, last);
    at(s, quiet); s.drop('result__A2.json', resultText(2));
    assert.match(morning(s, morn).stuck, /results: 1 file still waiting: result__A1\.json(;|$)/, morn);
  }
});

test('waiting 14: a line break in a name stays on one line, long names are cut, two files with one name are both listed', () => {
  const s = evening();
  s.drop('bad\nname\u2028x.json', '{}'); s.drop('y'.repeat(300), '{}'); s.drop('same.json', '{}'); s.drop('same.json', '{}');
  run(s, LAST_RUN);
  const { stuck, mail } = morning(s);
  assert.match(stuck, /results: 4 files still waiting: bad name x\.json \(name/);
  assert.ok(stuck.includes(` ${'y'.repeat(100)} (name`)); assert.equal(stuck.split('same.json').length, 3);
  assert.equal(mail.split('\n').filter(l => l.includes('bad name')).length, 1);
});

test('panel plan 2: a big change warning on DELIGHTS in the last night row reaches the 6:30am row and the email', () => {
  const s = evening(); run(s, LAST_RUN);
  const line = 'big change in DELIGHTS: 300 earlier rows replaced, 511 rows sent. Fine if a big edit or a repair was planned.';
  s.status.sheets.status.push(['2026-12-10T10:05:00Z', '2026-12-10', 'no', '{}', line, '[]', '8s', '', 'x'].map(v => cell(v)));
  const m = morning(s);
  assert.equal(m.stuck, line); assert.equal(m.good, 'no'); assert.ok(m.mail.includes(line));
});

test('waiting 15: the exact edges: 12:24am is named and 12:25am is not; a stray of 61 minutes is named and one of 59 is not', () => {
  const s = evening(); run(s, LAST_RUN);
  for (const [t, name] of [['05:24:59', 'result__A1.json'], ['05:25:00', 'result__A2.json'], ['10:29:00', 'stray 61.json'], ['10:31:00', 'stray 59.json']]) {
    at(s, `2026-12-10T${t}Z`); s.drop(name, '{}');
  }
  assert.equal(morning(s).stuck, 'results: 2 files still waiting: result__A1.json, stray 61.json (name not recognized)');
});


// ---------------------------------------------------------------- STORY-PLAN v2.0 part B, C1 and C2

test('C1: pendingEdits counts edit files still in edits after the file stage; moved ones do not count; a failed listing says so', () => {
  const s = writerWorld();
  for (let i = 0; i < 5; i++) { s.drop(`edit__20261210-010${i}__claude.json`, `{"x":${i}}`, 'edits'); s.later(0.1); }
  s.ctx.writer();                                           // 4 a run: one stays
  assert.equal(s.ticks[0].pendingEdits, 1);
  assert.equal(s.ticks[0].editsScanComplete, true);
  s.later(10); s.ctx.writer();
  assert.equal(s.ticks[1].pendingEdits, 0);
  const t = writerWorld();
  t.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  t.door.override.put_edit = () => ({ code: 200, json: { status: 'RETRY', reason: 'busy' } });
  t.ctx.writer();
  assert.equal(t.ticks[0].pendingEdits, 1, 'a RETRY edit stays and counts');
  const u = writerWorld();
  u.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  u.w.readError = null;
  const real = u.F.edits.getFiles;
  u.F.edits.getFiles = () => { throw new Error('Drive listing failed'); };
  u.ctx.writer();
  u.F.edits.getFiles = real;
  assert.equal(u.ticks[0].editsScanComplete, false);
  assert.equal(u.ticks[0].pendingEdits, 0);
});

test('C2: an edit waits while a result is still pending after this run (RETRY); it goes once the result is answered', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  s.door.override.put_result = () => ({ code: 200, json: { status: 'RETRY', reason: 'import lock busy' } });
  s.ctx.writer();
  assert.ok(!s.w.calls.some(c => c.fn === 'put_edit'), 'no edit sent while the result is pending');
  assert.deepEqual(s.inFolder('edits'), ['edit__20261210-0100__claude.json']);
  assert.match(s.writerRows()[0][11], /edits wait: result pending \(1 edit files\)/);
  s.door.override.put_result = null;
  s.later(31); s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  assert.deepEqual(s.inFolder('edits/done'), ['edit__20261210-0100__claude.json'], 'the result first, then the edit, same run');
  const order = s.w.calls.map(c => c.fn).filter(f => f === 'put_result' || f === 'put_edit');
  assert.deepEqual(order.slice(-2), ['put_result', 'put_edit']);
});

test('C2: a result STOPPED in this run does not hold the edits; an open assignment does, until its end', () => {
  const s = writerWorld();
  s.drop('result__A1.json', resultText(1));
  s.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  s.door.override.put_result = () => ({ code: 200, json: { status: 'STOPPED', reason: 'superseded' } });
  s.ctx.writer();
  assert.deepEqual(s.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
  const t = writerWorld();
  const end = new Date(t.w.clock.t + 20 * 60000).toISOString();
  t.ctx.queueTick_ = c => { t.ticks.push(c); return { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 1, capHit: false, openUntilUtc: end, tickComplete: true }; };
  t.ctx.writer();                                            // the tick says an assignment is open
  assert.equal(t.w.props['w.openUntilUtc'], end);
  t.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  t.later(10); t.ctx.writer();
  assert.ok(!t.w.calls.some(c => c.fn === 'put_edit'));
  assert.match(t.writerRows()[1][11], /edits wait: assignment open until/);
  t.ctx.queueTick_ = c => { t.ticks.push(c); return { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 1, capHit: false, openUntilUtc: null, tickComplete: true }; };
  t.later(11); t.ctx.writer();                               // past the end: the edit goes before the tick runs
  assert.deepEqual(t.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
  assert.equal(t.w.props['w.openUntilUtc'], undefined, 'cleared when the tick says none');
});

// ChatGPT round 1 on part B (B1, B2): edits are held through the assignment's end, while the results folder was not
// listed, and until a queue tick has finished (fail closed). The database edit fence (0011) is the safety.
const tickWith = (t, extra) => { t.ctx.queueTick_ = c => { t.ticks.push(c); return { nextDueUtc: null, statusText: '', alarmText: '', tickMs: 1, capHit: false, openUntilUtc: null, tickComplete: true, ...extra }; }; };

test('B1: an open assignment holds edits until its end, not 2 minutes before it', () => {
  const t = writerWorld();
  const end = new Date(t.w.clock.t + 20 * 60000).toISOString();
  tickWith(t, { openUntilUtc: end });
  t.ctx.writer();
  t.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  t.later(19); t.ctx.writer();                               // 1 minute before the end: still held
  assert.ok(!t.w.calls.some(c => c.fn === 'put_edit'), 'held at end - 1 minute');
  assert.match(t.writerRows()[1][11], /edits wait: assignment open until/);
  tickWith(t, { openUntilUtc: null });
  t.later(2); t.ctx.writer();                                // past the end
  assert.deepEqual(t.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
});

test('B2: a failed results listing holds every edit file ("results folder not listed"); the next good listing sends it', () => {
  const u = writerWorld();
  u.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  const real = u.F.results.getFiles;
  u.F.results.getFiles = () => { throw new Error('Drive listing failed'); };
  u.ctx.writer();
  assert.ok(!u.w.calls.some(c => c.fn === 'put_edit'));
  assert.match(u.writerRows()[0][11], /edits wait: results folder not listed/);
  u.F.results.getFiles = real;
  u.later(11); u.ctx.writer();
  assert.deepEqual(u.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
});

test('B2: a tick that did not finish (or threw) holds edits next run; a finished tick releases them; a fresh writer holds until its first tick', () => {
  for (const how of ['incomplete', 'throws', 'fresh']) {
    const t = writerWorld();
    if (how === 'fresh') delete t.w.props['w.tickOk'];
    else {
      if (how === 'incomplete') tickWith(t, { tickComplete: false });
      else t.ctx.queueTick_ = () => { throw new Error('Drive error in the tick'); };
      t.ctx.writer();
      assert.equal(t.w.props['w.tickOk'], 'false', how);
    }
    t.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
    tickWith(t, {});
    t.later(11); t.ctx.writer();                             // held; this run's tick finishes
    assert.ok(!t.w.calls.some(c => c.fn === 'put_edit'), how + ': held');
    assert.match(t.writerRows().at(-1)[11], /edits wait: last queue tick did not finish/, how);
    assert.equal(t.w.props['w.tickOk'], 'true', how);
    t.later(11); t.ctx.writer();
    assert.deepEqual(t.inFolder('edits/done'), ['edit__20261210-0100__claude.json'], how + ': released');
  }
});

test('B2 (ChatGPT round 2): a run killed inside the tick leaves edits held (unsure is saved before the tick starts)', () => {
  const t = writerWorld();
  assert.equal(t.w.props['w.tickOk'], 'true');
  let seen;
  t.ctx.queueTick_ = () => { seen = t.w.props['w.tickOk']; throw Object.assign(new Error('killed'), { wStop: true }); };
  try { t.ctx.writer(); } catch (e) { /* the stop ends the run */ }
  assert.equal(seen, 'false', 'already unsure while the tick runs');
  assert.equal(t.w.props['w.tickOk'], 'false', 'a killed run leaves it unsure');
  t.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  tickWith(t, {});
  t.later(11); t.ctx.writer();
  assert.ok(!t.w.calls.some(c => c.fn === 'put_edit'), 'held after the killed run');
  t.later(11); t.ctx.writer();
  assert.deepEqual(t.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
});

test('B2 (ChatGPT B1 r1): a listed result that cannot be read stays pending: it is not taken as accepted, and the edit waits', () => {
  const u = writerWorld();
  u.drop('result__A1.json', resultText(1));
  u.drop('edit__20261210-0100__claude.json', '{"x":1}', 'edits');
  u.w.readError = f => /^result__/.test(f.getName ? f.getName() : f.name || '');
  u.ctx.writer();
  assert.ok(!u.w.calls.some(c => c.fn === 'put_result'), 'nothing sent for an unreadable result');
  assert.ok(!u.w.calls.some(c => c.fn === 'put_edit'), 'the edit waits');
  assert.deepEqual(u.inFolder('results'), ['result__A1.json']);
  assert.match(u.writerRows()[0][11], /edits wait: result pending/);
  assert.deepEqual([...u.ticks[0].pendingResults], ['A1'], 'the tick sees it as pending');
  u.w.readError = null;
  u.later(31); u.ctx.writer();
  assert.deepEqual(u.inFolder('edits/done'), ['edit__20261210-0100__claude.json']);
});
