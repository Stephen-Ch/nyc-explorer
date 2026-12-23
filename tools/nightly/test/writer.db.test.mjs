// Plan 47 stage 4 PR 2: writer.gs end to end against the REAL writer door (migration 0009 on a throwaway local
// PostgreSQL, the test-only hook), through a synchronous psql bridge that plays the Data API (authenticator, SET ROLE,
// request.jwt.claims). Proves the writer's calls, the log keys, the tracker copy and the mirror hashes fit 0009.
// Needs the same throwaway server as db/test (DB_TEST_ISOLATED=1); run from tools/nightly with npm run test:db.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { makeWorld, loadAll, tracker, cell, testKeys } from './shim.mjs';
import { requireIsolated, cleanup, SHEET_HEADERS } from '../../../db/test/0006/helpers.mjs';
import { freshDb9, resultObj, storyObj, liveRows, q, HOST } from '../../../db/test/0009/helpers9.mjs';

before(requireIsolated);
after(cleanup);
const KEYS = testKeys();
const FOLDERS = ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];
const TYPES = { drive_modified_utc: 'timestamptz', after_batch_id: 'bigint', max_batches: 'integer', batch_id: 'bigint', keys: 'jsonb',
  hashes: 'jsonb', snapshot_event_id: 'bigint', event_id: 'bigint' };

// one Data API call, synchronously: psql as authenticator, the token's role and claims, the function with named arguments
function bridge(db, fn, body, { role = 'nyc_writer', sub = 'nyc-writer' } = {}) {
  const tag = '$q' + crypto.randomBytes(6).toString('hex') + '$';
  const lit = (k, v) => v === null || v === undefined ? 'NULL'
    : `${tag}${typeof v === 'string' ? v : JSON.stringify(v)}${tag}::${TYPES[k] || 'text'}`;
  const args = Object.entries(body || {}).map(([k, v]) => `${k} => ${lit(k, v)}`).join(', ');
  const sql = `SET statement_timeout = '8s'; SET ROLE ${role};
    SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub, role, aud: 'nyc-explorer-nightly' })}', false) IS NULL;
    SELECT 'RESULT:' || to_jsonb(api.${fn}(${args}))::text;`;
  try {
    const out = execFileSync('psql', ['-h', HOST, '-U', 'authenticator', '-d', db, '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' });
    const line = out.split('\n').find(l => l.startsWith('RESULT:'));
    return { code: 200, text: line.slice(7) };
  } catch (e) {
    return { code: 500, text: String(e.stderr || e.message).slice(0, 500) };
  }
}

function dbWorld(db) {
  const w = makeWorld({ now: '2026-12-10T01:00:00Z' });          // 8pm New York: writer hours
  const tr = tracker(w, { STORIES: [SHEET_HEADERS.STORIES], STORY_TEXT: [SHEET_HEADERS.STORY_TEXT],
    RUNLOG: [['time', 'run_id', 'unit_id', 'note']], SUMMARY: [['counts', 'log_key']], FILES: [['key', 'file', 'log_key']] });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]] });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  Object.assign(w.props, { DB_URL: 'https://ep-local-1.apirest.example/neondb/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  const ctx = loadAll(w, ['export.gs', 'constants.gs', 'queue.stub.gs', 'writer.gs']);
  ctx.WRITER_PINS = { env: 'local', endpoint: 'ep-local-1', trackerId: tr.id, statusSheetId: status.id, trackerNamePrefix: '',
    folders: Object.fromEntries(FOLDERS.map(k => [k, F[k].getId()])) };
  const lose = new Set();
  w.db = (fn, body, world, call) => {
    const tok = JSON.parse(Buffer.from(call.opts.headers.Authorization.split('.')[1], 'base64url').toString());
    const r = bridge(db, fn, body, { role: tok.role, sub: tok.sub });
    if (lose.has(fn)) { lose.delete(fn); return { code: 502, text: 'reply lost after commit' }; }
    return r;
  };
  const sheet = n => tr.sheets[n].map(r => r.map(c => c.v));
  const inFolder = k => [...w.files.values()].filter(f => f.kind === 'file' && f.parents.has(F[k].getId())).map(f => f.name);
  return { w, ctx, tr, status, F, lose, sheet, inFolder, later: m => { w.clock.t += m * 60000; },
    drop: (name, text, k = 'results') => w.makeFile(F[k], name, text) };
}
// the tracker row of a key, as the database stores it: sheet columns, plus <link>__urls from the cell's link
function trackerRow(s, tab, key) {
  const hs = SHEET_HEADERS[tab], rows = s.tr.sheets[tab];
  const at = tab === 'STORIES' ? [hs.indexOf('story_id')] : [hs.indexOf('story_id'), hs.indexOf('run_id')];
  const r = rows.find(x => at.map(i => x[i] && x[i].v).join('@') === key);
  if (!r) return null;
  const o = {};
  hs.forEach((h, i) => {
    o[h] = r[i] ? r[i].v : '';
    if (tab === 'STORIES' && ['original_link', 'pointer_source (modern, credit only)'].includes(h)) o[h + '__urls'] = JSON.stringify(r[i] ? r[i].links.filter(Boolean) : []);
  });
  return o;
}

test('end to end: a result through the real door, logs by key, both tabs copied, mirrorCheck MIRROR_OK with the real hashes', async () => {
  const db = await freshDb9({ hook: true });
  const s = dbWorld(db);
  const obj = resultObj({ a: 1, n: 2 });
  obj.stories[0].notes = "'Tis a note with a leading apostrophe";
  obj.stories[1]['pointer_source (modern, credit only)'] = 'https://example.org/p';
  obj.stories[1].original_link = '';
  s.drop('result__A1.json', JSON.stringify(obj));
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json'], JSON.stringify(s.status.sheets.writer && s.status.sheets.writer.map(r => r.map(c => c.v))));
  assert.equal(s.sheet('RUNLOG').length, 2); assert.equal(s.sheet('SUMMARY').length, 2); assert.equal(s.sheet('FILES').length, 2);
  assert.match(s.sheet('RUNLOG')[1][3], / \| key:A1\.runlog\.1$/);
  const logs = (await q(db, 'SELECT count(*) FILTER (WHERE confirmed_utc IS NOT NULL) c, count(*) n FROM research.log_row')).rows[0];
  assert.equal(Number(logs.c), Number(logs.n));
  for (const tab of ['STORIES', 'STORY_TEXT']) {
    const live = await liveRows(db, tab);
    assert.equal(live.length, 2, tab);
    for (const r of live) assert.deepEqual(trackerRow(s, tab, r.row_key), r.row_raw, `${tab} ${r.row_key}`);
  }
  assert.ok(s.sheet('STORIES').some(r => r.includes("'Tis a note with a leading apostrophe")), 'the apostrophe survives the copy');
  const cur = (await q(db, 'SELECT tab, event_id FROM research.copy_cursor ORDER BY tab')).rows;
  assert.equal(cur.length, 2);
  assert.equal((await q(db, 'SELECT research.copy_fresh() f')).rows[0].f, true);
  // mirrorCheck at 6:30am: real row_hash against the export's canonical hash
  s.w.clock.t = Date.parse('2026-12-10T11:30:00Z');
  s.w.props['w.heartbeat'] = '2026-12-10T05:40:00Z';
  s.ctx.mirrorCheck();
  const runs = (await q(db, "SELECT tab, status, reason FROM research.nightly_run WHERE status LIKE 'MIRROR%' ORDER BY tab")).rows;
  assert.deepEqual(runs.map(r => [r.tab, r.status]), [['STORIES', 'MIRROR_OK'], ['STORY_TEXT', 'MIRROR_OK']], JSON.stringify(runs));
  const row = s.status.sheets.status[1].map(c => c.v);
  const tabs = JSON.parse(row[3]);
  assert.equal(tabs.STORIES.s, 'MIRROR_OK'); assert.equal(tabs.STORIES.o, 'w', 'tonight() names the owner (0009 as changed in PR 2)');
  assert.equal(tabs.DELIGHTS.o, undefined);
  assert.match(row[7], /^mirrorCheck STORIES MIRROR_OK; STORY_TEXT MIRROR_OK/);
});

test('end to end: an edit and its reverse in one file leave the tracker as it was; a link edit moves the cell link', async () => {
  const db = await freshDb9({ hook: true });
  const s = dbWorld(db);
  s.drop('result__A1.json', JSON.stringify(resultObj({ a: 1, n: 1 })));
  s.ctx.writer();
  const before = s.sheet('STORIES')[1];
  const id = before[0], notes = before[SHEET_HEADERS.STORIES.indexOf('notes')];
  const edit = { format: 'nyc-edit/1', editor: 'claude-2026-12-10', why: 'test',
    changes: [{ op: 'edit', tab: 'STORIES', key: id, col: 'notes', old: notes, new: 'changed' },
              { op: 'edit', tab: 'STORIES', key: id, col: 'notes', old: 'changed', new: notes },
              { op: 'edit', tab: 'STORIES', key: id, col: 'original_link', old: before[SHEET_HEADERS.STORIES.indexOf('original_link')], new: 'https://www.loc.gov/new/' }] };
  s.drop('edit__20261210-0110__claude-2026-12-10.json', JSON.stringify(edit), 'edits');
  s.later(10); s.ctx.writer();
  assert.deepEqual(s.inFolder('edits/done'), ['edit__20261210-0110__claude-2026-12-10.json']);
  const after = s.sheet('STORIES')[1];
  assert.equal(after[SHEET_HEADERS.STORIES.indexOf('notes')], notes);
  assert.equal(after[SHEET_HEADERS.STORIES.indexOf('original_link')], 'https://www.loc.gov/new/');
  assert.deepEqual(s.tr.sheets.STORIES[1][SHEET_HEADERS.STORIES.indexOf('original_link')].links, ['https://www.loc.gov/new/']);
  const live = (await liveRows(db, 'STORIES'))[0];
  assert.deepEqual(trackerRow(s, 'STORIES', id), live.row_raw);
  assert.equal(Number((await q(db, "SELECT count(*) n FROM research.write_event WHERE kind = 'edit'")).rows[0].n), 3, 'every event kept');
});

test('end to end 13: a lost put_result reply; the next run gets ALREADY with the stored logs and appends each row once', async () => {
  const db = await freshDb9({ hook: true });
  const s = dbWorld(db);
  s.drop('result__A1.json', JSON.stringify(resultObj({ a: 1, n: 1, files: 2 })));
  s.lose.add('put_result');
  s.ctx.writer();
  assert.equal(Number((await q(db, "SELECT count(*) n FROM research.import_batch WHERE unit_id = 'WR-A1'")).rows[0].n), 1, 'committed');
  assert.equal(s.sheet('RUNLOG').length, 1);
  s.later(31); s.ctx.writer();
  assert.equal(s.sheet('RUNLOG').length, 2); assert.equal(s.sheet('FILES').length, 3);
  assert.deepEqual(s.inFolder('results/done'), ['result__A1.json']);
  assert.equal((await q(db, "SELECT outcome FROM research.writer_log WHERE fn = 'put_result' ORDER BY log_id DESC LIMIT 1")).rows[0].outcome, 'ALREADY');
});

test('end to end: the stub hook (no test hook) STOPs every result: file to results/stopped, nothing stored (C9 2)', async () => {
  const db = await freshDb9({ hook: false });
  const s = dbWorld(db);
  s.drop('result__A1.json', JSON.stringify(resultObj({ a: 1, n: 1 })));
  s.ctx.writer();
  assert.deepEqual(s.inFolder('results/stopped'), ['result__A1.json']);
  const f = [...s.w.files.values()].find(x => x.name === 'result__A1.json');
  assert.match(f.description, /STOPPED: queue not installed/);
  assert.equal(Number((await q(db, 'SELECT count(*) n FROM research.write_event')).rows[0].n), 0);
  assert.equal(s.sheet('RUNLOG').length, 1);
});

test('end to end 27: a database whose environment marker is not the pinned environment: refused after whoami, nothing written', async () => {
  const db = await freshDb9({ env: 'rehearsal', hook: true });
  const s = dbWorld(db);
  s.drop('result__A1.json', JSON.stringify(resultObj({ a: 1, n: 1 })));
  assert.throws(() => s.ctx.writer(), /whoami\(\) answered "rehearsal", not local/);
  assert.deepEqual(s.w.calls.map(c => c.fn), ['whoami']);
  assert.equal(Number((await q(db, 'SELECT count(*) n FROM research.import_batch')).rows[0].n), 0);
});
