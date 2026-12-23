// Rehearsal rebuild (plans/plan-47-stage4-rehearsal-rebuild-draft5.md) step 2: the "NYC rehearsal 2" files loaded together,
// the pins filled, and the harness (rehearsal/harness.gs: P3c whoami, P3d S7b + control, P3e exportRehearsal) refusing
// before any call unless the pins and the kid are right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { makeWorld, loadAll, tracker, cell, testKeys } from './shim.mjs';

const KEYS = testKeys();
const DIR = path.resolve(import.meta.dirname, '..');
const REHEARSAL_FILES = ['export.gs', 'rehearsal/constants.gs', 'queue.stub.gs', 'writer.gs', 'rehearsal/harness.gs'];
const EIGHT = ['STORIES', 'DELIGHTS', 'INDEX', 'STORY_TEXT', 'PLACE_HOOKS', 'PEOPLE', 'NAME_LINKS', 'NUMBER_MAP'];
const FOLDERS = ['results', 'results/done', 'results/stopped', 'edits', 'edits/done', 'edits/stopped',
  'queue-edits', 'queue-edits/stopped', 'assignments', 'assignments/stopped', 'reports', 'overnight'];

function world({ kid = 'nyc-rehearsal-2', url = 'https://ep-test-1.apirest.c-6.example/neondb/rest/v1', statusTab = true,
  trackerName = 'SCRATCH-47s4-rehearsal-tracker-2', now = '2026-12-21T15:00:00Z' } = {}) {
  const w = makeWorld({ now });
  const tabs = { QUEUE: [['unit_id', 'status', 'claimed_at_utc']], STORY_QUEUE: [['unit_id', 'status', 'claimed_at_utc'], ['U1', 'claimed', '2026-12-19T19:00:00Z']],
    REWRITE_QUEUE: [['unit_id', 'status', 'claimed_at_utc']] };
  for (const t of EIGHT) tabs[t] = [['k_' + t], ['v1']];
  const tr = tracker(w, tabs, trackerName);
  const status = w.makeSpreadsheet('SCRATCH-47s4-rehearsal-status-2', statusTab ? { status: [[cell('run_utc')]] } : { Sheet1: [] });
  const F = {};
  for (const k of FOLDERS) F[k] = w.makeFolder(k);
  Object.assign(w.props, { DB_URL: url, PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  const ctx = loadAll(w, REHEARSAL_FILES);
  ctx.WRITER_PINS = { ...ctx.WRITER_PINS, endpoint: 'ep-test-1', trackerId: tr.id, statusSheetId: status.id,
    folders: Object.fromEntries(FOLDERS.map(k => [k, F[k].getId()])) };
  vm.runInContext(`TOKEN.kid = ${JSON.stringify(kid)};`, ctx);
  const state = Object.fromEntries(EIGHT.map(t => [t, 'MISSING']));
  w.db = (fn, body, _w, call) => {
    if (/\/write_event\?/.test(call.url)) return { code: 406, json: { code: 'PGRST106', details: null, hint: null, message: 'The schema must be one of the following: api' } };
    if (fn === 'whoami') return { code: 200, json: 'rehearsal' };
    if (fn === 'tonight') return { code: 200, json: { export_group: '2026-12-21', statement_timeout: '8s', open_batches: [],
      tabs: EIGHT.map(tab => ({ tab, status: state[tab], owner: 'copy', hours_since_good: null })) } };
    if (fn === 'put_tab') { state[body.tab] = 'PASS'; return { code: 200, json: { status: 'PASS' } }; }
    return { code: 200, json: { status: 'LOGGED', count: 1 } };
  };
  return { w, ctx, tr, status };
}
const jwt = call => JSON.parse(Buffer.from(call.opts.headers.Authorization.slice(7).split('.')[0], 'base64url').toString());

test('rehearsal/constants.gs: every pin filled (no null), env rehearsal, SCRATCH- prefix, exactly the writer folders', () => {
  const w = makeWorld();
  const ctx = loadAll(w, ['export.gs', 'rehearsal/constants.gs', 'queue.stub.gs', 'writer.gs']);
  const p = ctx.WRITER_PINS;
  assert.equal(p.env, 'rehearsal');
  assert.equal(p.trackerNamePrefix, 'SCRATCH-');
  assert.match(p.endpoint, /^ep-[a-z]+-[a-z]+-[a-z0-9]{8}$/);
  assert.match(p.trackerId, /^[A-Za-z0-9_-]{40,}$/); assert.match(p.statusSheetId, /^[A-Za-z0-9_-]{40,}$/);
  assert.deepEqual(Object.keys(p.folders).sort(), Array.from(ctx.WRITER.FOLDERS).sort());
  for (const [k, id] of Object.entries(p.folders)) assert.match(id, /^[A-Za-z0-9_-]{25,}$/, k);
  assert.equal(new Set(Object.values(p.folders)).size, FOLDERS.length, 'folder ids distinct');
  // never a production pin
  const prod = loadAll(makeWorld(), ['constants.gs']).WRITER_PINS;
  for (const k of ['endpoint', 'trackerId', 'statusSheetId']) assert.notEqual(p[k], prod[k], k);
});

test('db/jwks/nyc-rehearsal-2.json: exactly one public RSA key, kid nyc-rehearsal-2, no private fields', () => {
  const j = JSON.parse(fs.readFileSync(path.resolve(DIR, '../../db/jwks/nyc-rehearsal-2.json'), 'utf8'));
  assert.equal(j.keys.length, 1);
  const k = j.keys[0];
  assert.deepEqual(Object.keys(k).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use']);
  assert.equal(k.kid, 'nyc-rehearsal-2'); assert.equal(k.kty, 'RSA'); assert.equal(k.alg, 'RS256');
  for (const f of ['d', 'p', 'q', 'dp', 'dq', 'qi']) assert.equal(k[f], undefined, f);
});

test('harness refuses before any call: kid still export-1, another endpoint, tracker not SCRATCH-', () => {
  for (const [opts, re] of [[{ kid: 'export-1' }, /TOKEN.kid is export-1/], [{ url: 'https://ep-other-2.apirest.c-6.example/neondb/rest/v1' }, /another endpoint/],
    [{ trackerName: 'NYC Explorer tracker' }, /SCRATCH-/]]) {
    for (const fn of ['rehearsalWhoami', 'rehearsalS7b', 'exportRehearsal']) {
      const s = world(opts);
      assert.throws(() => s.ctx[fn](), re, fn);
      assert.equal(s.w.calls.length, 0, fn);
    }
  }
});

test('P3c and P3d: whoami PASS; S7b PASS on 406 PGRST106 without research, the control uses the same token; no redirects', () => {
  const s = world();
  assert.match(Array.from(s.ctx.rehearsalWhoami())[0], /^P3c PASS 200/);
  const out = Array.from(s.ctx.rehearsalS7b());
  assert.match(out[0], /^P3d S7b PASS 406 PGRST106 allowed schemas \["api"\]/);
  assert.match(out[1], /^P3d control PASS 200/);
  const [a, b] = s.w.calls.slice(1);
  assert.equal(a.opts.headers['Accept-Profile'], 'research'); assert.equal(a.opts.method, 'get');
  assert.equal(a.opts.headers.Authorization, b.opts.headers.Authorization, 'one token for both');
  assert.equal(jwt(a).kid, 'nyc-rehearsal-2');
  assert.ok(s.w.calls.every(c => c.opts.followRedirects === false && c.url.startsWith('https://ep-test-1.')));
  // research listed as allowed, or no list at all: FAIL
  for (const reply of [{ code: 'PGRST106', message: 'The schema must be one of the following: api, research' }, { code: 'PGRST106', message: 'Invalid schema' }]) {
    const f = world();
    f.w.db = (fn, body, _w, call) => /write_event/.test(call.url) ? { code: 406, json: reply } : { code: 200, json: 'rehearsal' };
    assert.match(Array.from(f.ctx.rehearsalS7b())[0], /^P3d S7b FAIL/);
  }
});

test('P3e exportRehearsal: refuses without a status tab; otherwise sends the 8 tabs despite a frozen claim, PASS', () => {
  const none = world({ statusTab: false });
  assert.throws(() => none.ctx.exportRehearsal(), /no "status" tab/);
  assert.equal(none.w.calls.length, 0);
  const s = world();
  const out = Array.from(s.ctx.exportRehearsal());
  assert.match(out[0], /^P3e PASS/);
  assert.deepEqual(s.w.calls.filter(c => c.fn === 'put_tab').map(c => c.body.tab).sort(), EIGHT.slice().sort());
  assert.ok(s.w.calls.every(c => c.opts.followRedirects === false));
  assert.equal(s.status.sheets.status.length, 2, 'one status row');
  const again = Array.from(s.ctx.exportRehearsal());
  assert.match(again[0], /^P3e FAIL/, 'nothing left to send is not a proof');
});

test('plan 60 part 2 B4 whereDoIWrite: host, kid and whoami PASS on the rehearsal; wrong host or kid: FAIL with no call; never logs the key', () => {
  const s = world();
  const out = Array.from(s.ctx.whereDoIWrite());
  assert.match(out[0], /^B4 host PASS - - ep-test-1\./);
  assert.match(out[1], /^B4 kid PASS - - nyc-rehearsal-2$/);
  assert.match(out[2], /^B4 whoami PASS 200 - "rehearsal"$/);
  assert.equal(s.w.calls.length, 1); assert.equal(jwt(s.w.calls[0]).kid, 'nyc-rehearsal-2');
  assert.ok(!out.join('\n').includes(KEYS.der64.slice(0, 40)), 'no key text');
  for (const opts of [{ url: 'https://ep-morning-hill-b4nfx1pk.apirest.c-6.example/neondb/rest/v1' }, { kid: 'export-1' }]) {
    const f = world(opts);
    const o = Array.from(f.ctx.whereDoIWrite());
    assert.ok(o.some(l => / FAIL /.test(l)), JSON.stringify(opts));
    assert.match(o[2], /^B4 whoami FAIL .*not called/);
    assert.equal(f.w.calls.length, 0);
  }
  const p = world();                                     // the database answers, but it is not the rehearsal
  p.w.db = () => ({ code: 200, json: 'production' });
  assert.match(Array.from(p.ctx.whereDoIWrite())[2], /^B4 whoami FAIL 200/);
});
