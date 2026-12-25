// Plan 47 stage 4 part 2 PR B: the queue tick (queue.gs) against the REAL queue door (migration 0010 on a throwaway
// local PostgreSQL, the test clock), through a synchronous psql bridge that plays the Data API (authenticator,
// SET ROLE nyc_writer, request.jwt.claims, test.now from the fake clock). Proves the tick's calls, file names and the
// assignment file fit 0010, with amendment 1's cut (M5, m3). Needs DB_TEST_ISOLATED=1; run with npm run test:db.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { makeWorld, loadAll } from './shim.mjs';
import { requireIsolated, cleanup } from '../../../db/test/0006/helpers.mjs';
import { freshDb10, seedQueue, dec3Units, dec3Stories, q, HOST } from '../../../db/test/0010/helpers10.mjs';

before(requireIsolated);
after(cleanup);
const FOLDERS = ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];
const TYPES = { drive_modified_utc: 'timestamptz' };
const MIN = 60000;

// one Data API call as nyc_writer, at the fake clock's time
function bridge(db, fn, body, nowIso) {
  const tag = '$q' + crypto.randomBytes(6).toString('hex') + '$';
  const lit = (k, v) => v === null || v === undefined ? 'NULL' : `${tag}${typeof v === 'string' ? v : JSON.stringify(v)}${tag}::${TYPES[k] || 'text'}`;
  const args = Object.entries(body || {}).map(([k, v]) => `${k} => ${lit(k, v)}`).join(', ');
  const sql = `SET statement_timeout = '8s'; SELECT set_config('test.now', '${nowIso}', false) IS NULL; SET ROLE nyc_writer;
    SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: 'nyc-writer', role: 'nyc_writer', aud: 'nyc-explorer-nightly' })}', false) IS NULL;
    SELECT 'RESULT:' || to_jsonb(api.${fn}(${args}))::text;`;
  const out = execFileSync('psql', ['-h', HOST, '-U', 'authenticator', '-d', db, '-At', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' });
  return JSON.parse(out.split('\n').find(l => l.startsWith('RESULT:')).slice(7));
}

async function setup({ holds = [], paused = true } = {}) {
  const db = await freshDb10({ stories: dec3Stories() });
  await seedQueue(db, { units: dec3Units(), paused, holds });
  const w = makeWorld({ now: '2026-12-10T18:00:00Z' });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  F['queue-edits/done'] = w.makeFolder('done', F['queue-edits'].getId());
  F['assignments/done'] = w.makeFolder('done', F['assignments'].getId());
  const ctx = loadAll(w, ['export.gs', 'queue.gs']);
  const calls = [];
  const s = {
    db, w, F, calls,
    tick: () => ctx.queueTick_({
      door: (fn, args) => { calls.push(fn); const r = bridge(db, fn, args, new Date(w.clock.t).toISOString()); w.clock.t += 300; return r; },
      env: 'local', folders: Object.fromEntries(Object.entries(F).map(([k, f]) => [k, f.getId()])),
      nowUtc: new Date(w.clock.t).toISOString(), msLeft: () => 200000, wakeLeft: () => 8, awake: false,
      copyFresh: true, copyFreshUtc: '2026-12-10T17:00:00Z', pendingResults: [], scanComplete: true, pendingEdits: 0, editsScanComplete: true }),
    at: t => { w.clock.t = Date.parse(t); },
    drop: (name, body) => w.makeFile(F['queue-edits'], name, JSON.stringify(body)),
    inFolder: f => [...w.files.values()].filter(x => x.kind === 'file' && x.parents.has(f.getId())).map(x => x.name).sort(),
    file: (f, n) => [...w.files.values()].find(x => x.kind === 'file' && x.parents.has(f.getId()) && x.name === n),
  };
  return s;
}
const unpause = { format: 'nyc-qedit/1', editor: 'stephen', why: 'start', changes: [{ op: 'setting', key: 'paused', old: 'true', new: 'false' }] };

test('end to end: an unpause file applies through the real door, then the 7:45pm slot is handed out and its file matches the database', async () => {
  const s = await setup();
  s.at('2026-12-11T00:10:00Z');                     // 7:10pm New York
  s.drop('qpause__20261210-1905__stephen.json', unpause);
  const r = s.tick();
  assert.deepEqual(s.calls, ['put_queue_edit', 'next_assignment'], r.statusText);
  assert.deepEqual(s.inFolder(s.F['queue-edits/done']), ['qpause__20261210-1905__stephen.json']);
  const st = (await q(s.db, `SELECT paused FROM research.queue_state`)).rows[0];
  assert.equal(st.paused, false);
  const qf = (await q(s.db, `SELECT outcome, file_name, drive_modified_utc IS NOT NULL m FROM research.queue_file`)).rows;
  assert.deepEqual(qf, [{ outcome: 'PASS', file_name: 'qpause__20261210-1905__stephen.json', m: true }]);
  const a = (await q(s.db, `SELECT handed FROM research.assignment`)).rows[0].handed;
  const f = JSON.parse(s.file(s.F.assignments, `assignment__${a.assignment_id}.json`).bytes.toString());
  assert.deepEqual(f, { format: 'nyc-assignment/1', ...a });
  assert.equal(f.unit.unit_id, 'ST-MN12-1852');
  assert.equal(f.unit.left_to_do, 'Pfaff', 'no hold: left_to_do as the notes say');
  // a lost file is rewritten from the cache with no call
  s.file(s.F.assignments, `assignment__${a.assignment_id}.json`).trashed = true;
  s.w.clock.t += 10 * MIN; s.calls.length = 0;
  s.tick();
  assert.deepEqual(s.calls, []);
  assert.ok(s.file(s.F.assignments, `assignment__${a.assignment_id}.json`));
});

test('M5, m3 (amendment 1): with a hold the file the night run reads holds empty focus and left_to_do', async () => {
  const s = await setup({ holds: ['ST959'] });
  s.at('2026-12-11T00:10:00Z');
  s.drop('qpause__20261210-1905__stephen.json', unpause);
  s.tick();
  const [name] = s.inFolder(s.F.assignments);
  const f = JSON.parse(s.file(s.F.assignments, name).bytes.toString());
  assert.equal(f.unit.left_to_do, ''); assert.equal(f.unit.focus, '');
});

test('S26b: a qpause__ file the database refuses (bad name) goes to stopped, blocks hand-outs and is named in alarmText', async () => {
  const s = await setup({ paused: false });
  s.at('2026-12-11T00:10:00Z');
  s.drop('qpause__2026-12-10__stephen.json', unpause);   // the name pattern needs yyyymmdd-hhmm
  const r = s.tick();
  assert.deepEqual(s.inFolder(s.F['queue-edits/stopped']), ['qpause__2026-12-10__stephen.json']);
  assert.match(r.alarmText, /pause request refused: qpause__2026-12-10__stephen.json/);
  assert.equal(s.calls.includes('next_assignment'), false);
  const qf = (await q(s.db, `SELECT outcome, reason FROM research.queue_file`)).rows;
  assert.equal(qf[0].outcome, 'STOPPED'); assert.match(qf[0].reason, /file name/);
  assert.equal((await q(s.db, `SELECT count(*)::int n FROM research.assignment`)).rows[0].n, 0);
});
