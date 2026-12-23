// Plan 60 test 7 (the parts with no database): column order and __urls dropping, row order, the refusal checks,
// the hashes. buildPull() is pure: it gets what the views returned and either refuses or returns the CSVs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { csvColumns, sortRows, rowHash, combinedHash, keysetHash, buildPull, toCsv } from '../lib.mjs';

const sha = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

test('7: csvColumns keeps sheet order and drops X__urls only straight after X', () => {
  assert.deepEqual(csvColumns(['id', 'link', 'link__urls', 'note']), ['id', 'link', 'note']);
  assert.deepEqual(csvColumns(['id', 'a', 'b__urls', 'b', 'a__urls']), ['id', 'a', 'b__urls', 'b', 'a__urls'], 'not after its column: kept');
  assert.deepEqual(csvColumns(['x', 'x__urls', 'y__urls']), ['x', 'y__urls'], 'only the one straight after its own column');
});

test('7: rows are ordered by key, byte-wise, id then run_id (never by sheet_row)', () => {
  const rows = [{ row_key: 'ST001@run-20261116T141651Z', sheet_row: 2 }, { row_key: 'ST0010@run-20261101T000000Z', sheet_row: 3 },
    { row_key: 'ST001@run-20261101T000000Z', sheet_row: 9 }, { row_key: 'Zz', sheet_row: 1 }, { row_key: 'a', sheet_row: 4 }];
  assert.deepEqual(sortRows(rows).map(r => r.row_key),
    ['ST001@run-20261101T000000Z', 'ST001@run-20261116T141651Z', 'ST0010@run-20261101T000000Z', 'Zz', 'a']);
});

test('7: rowHash is <utf8 bytes>:<text> per cell in header order; combinedHash sorts whole lines byte-wise; keysetHash sorts keys', () => {
  assert.equal(rowHash(['ab', 'é', '']), sha('2:ab2:é0:'));
  assert.equal(combinedHash([['ST001', 'b'], ['ST0010', 'a']]), sha('ST0010:a\nST001:b\n'));
  assert.equal(keysetHash(['b', 'B', 'a']), sha('B\na\nb'));
  assert.equal(keysetHash([]), sha(''));
});

test('7: toCsv quotes every cell, doubles quotes, keeps newlines and leading = or \' as stored', () => {
  assert.equal(toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['line1\nline2', "=1+1"], ["'kept", '']]),
    '"a","b"\n"x,y","say ""hi"""\n"line1\nline2","=1+1"\n"\'kept",""\n');
});

// a minimal good snapshot of one tab, as the views return it
function snap(over = {}) {
  const headers = ['story_id', 'run_id', 'story_text', 'link', 'link__urls'];
  const raws = [{ story_id: 'ST001', run_id: 'run-20261116T141651Z', story_text: 't1', link: 'l', link__urls: '["https://x"]' },
    { story_id: 'ST001', run_id: 'run-20261101T000000Z', story_text: 't0', link: '', link__urls: '[]' }];
  const rows = raws.map((r, i) => ({ tab: 'STORY_TEXT', row_key: `${r.story_id}@${r.run_id}`, sheet_row: i + 2, row_raw: r }));
  const keys = rows.map(r => r.row_key);
  return {
    lastCopy: [{ tab: 'STORY_TEXT', status: 'PASS', export_group: '2026-12-01', copy_id: 'c-1', copy_utc: '2026-12-01T06:05:00Z',
      row_count: 2, keyset_sha256: keysetHash(keys), base_batch_id: '7' }],
    tabBatch: [{ tab: 'STORY_TEXT', newest_applied_batch_id: '7' }],
    header: [{ tab: 'STORY_TEXT', headers, schema_version: '0008' }],
    rows, ...over,
  };
}

test('7: buildPull on a good snapshot: CSV in header order without __urls, rows by key, hashes over ALL columns', () => {
  const b = buildPull(snap(), { expectedTabs: ['STORY_TEXT'] });
  const t = b.tabs.STORY_TEXT;
  assert.equal(t.csv.split('\n')[0], '"story_id","run_id","story_text","link"');
  assert.match(t.csv.split('\n')[1], /^"ST001","run-20261101T000000Z","t0"/, 'older run first (key order)');
  const hashes = snap().rows.map(r => [r.row_key, rowHash(['story_id', 'run_id', 'story_text', 'link', 'link__urls'].map(h => r.row_raw[h]))]);
  assert.equal(t.combined_sha256, combinedHash(hashes), '__urls is in the hash');
  assert.equal(t.rows, 2); assert.equal(t.base_batch_id, '7'); assert.equal(t.copy_id, 'c-1');
  assert.equal(t.header_sha256, sha(['story_id', 'run_id', 'story_text', 'link', 'link__urls'].join('\n')));
  assert.equal(b.schema_version, '0008');
});

test('7 must-fail: buildPull refuses: tab not good tonight, tab missing, row count differs, key set differs, a later batch, an extra tab', () => {
  const s = snap();
  const cases = [
    [{ lastCopy: [{ ...s.lastCopy[0], status: 'STOPPED' }] }, /STORY_TEXT is not good tonight \(STOPPED\)/],
    [{ lastCopy: [{ ...s.lastCopy[0], status: 'UNDONE' }] }, /not good tonight \(UNDONE\)/],
    [{ lastCopy: [] }, /STORY_TEXT is not in tonight's list/],
    [{ lastCopy: [{ ...s.lastCopy[0], row_count: 3 }] }, /STORY_TEXT: 2 rows but the copy had 3/],
    [{ lastCopy: [{ ...s.lastCopy[0], keyset_sha256: '0'.repeat(64) }] }, /STORY_TEXT: key set differs from the copy/],
    [{ tabBatch: [{ tab: 'STORY_TEXT', newest_applied_batch_id: '8' }] }, /STORY_TEXT: newest applied batch 8 is not the copy's batch 7/],
    [{ tabBatch: [] }, /STORY_TEXT: newest applied batch none is not the copy's batch 7/],
    [{ lastCopy: [...s.lastCopy, { ...s.lastCopy[0], tab: 'AREAS' }] }, /AREAS is enabled tonight but not expected/],
    [{ header: [] }, /STORY_TEXT: no header list/],
  ];
  for (const [over, re] of cases) assert.throws(() => buildPull({ ...snap(), ...over }, { expectedTabs: ['STORY_TEXT'] }), re, String(re));
  // a NOTHING_NEW tab that never had a batch: base none and newest none agree
  const empty = { lastCopy: [{ ...s.lastCopy[0], status: 'NOTHING_NEW', row_count: 0, keyset_sha256: keysetHash([]), base_batch_id: null }],
    tabBatch: [{ tab: 'STORY_TEXT', newest_applied_batch_id: null }], rows: [] };
  assert.equal(buildPull({ ...snap(), ...empty }, { expectedTabs: ['STORY_TEXT'] }).tabs.STORY_TEXT.rows, 0);
});

test('7 must-fail: a stored row missing a header column refuses (no silent blank)', () => {
  const s = snap();
  delete s.rows[0].row_raw.link__urls;
  assert.throws(() => buildPull(s, { expectedTabs: ['STORY_TEXT'] }), /STORY_TEXT ST001@run-20261116T141651Z: no column link__urls/);
});

import { connectionFor, outFolder } from '../lib.mjs';
test('pull.mjs settings: only nyc_reader, only the pinned production endpoint, try never production; password required', () => {
  const cfg = { user: 'nyc_reader', targets: { try: { host: 'ep-ancient-mode-b4mlcp2h.c-6.us-east-2.aws.neon.tech', database: 'neondb' },
    prod: { host: 'ep-morning-hill-b4nfx1pk.c-6.us-east-2.aws.neon.tech', database: 'neondb' } } };
  const c = connectionFor(cfg, 'prod', 'pw');
  assert.equal(c.user, 'nyc_reader'); assert.deepEqual(c.ssl, { rejectUnauthorized: true }); assert.equal(c.host, cfg.targets.prod.host);
  assert.throws(() => connectionFor({ ...cfg, user: 'importer' }, 'prod', 'pw'), /nyc_reader/);
  assert.throws(() => connectionFor(cfg, 'prod', ''), /no password received/);   // plan 60 part 2: message changed on purpose (review 2 m11)
  assert.throws(() => connectionFor(cfg, 'staging', 'pw'), /try or prod/);
  assert.throws(() => connectionFor({ ...cfg, targets: { ...cfg.targets, try: cfg.targets.prod } }, 'try', 'pw'), /try host is the production endpoint/);
  assert.throws(() => connectionFor({ ...cfg, targets: { ...cfg.targets, prod: cfg.targets.try } }, 'prod', 'pw'), /not the production endpoint/);
  assert.throws(() => connectionFor({ ...cfg, targets: { ...cfg.targets, try: { ...cfg.targets.try, ssl: false } } }, 'try', 'pw'), /ssl/);
  assert.equal(outFolder('/r', 'prod', new Date('2026-12-06T15:04:05.123Z')), '/r/prod-20261206T150405Z');
});

test('review m6: the manifest facts say which copies were used and whether tabs came from different copies', () => {
  const one = buildPull(snap(), { expectedTabs: ['STORY_TEXT'] });
  assert.deepEqual(one.copies, ['c-1']); assert.equal(one.mixed_copies, false);
});

// ---- plan 47 stage 4 PR 3: writer-owned tabs (part 1 section 3, test 9) ----
// A writer-owned tab is read from the database as it is: no copy status, no copy batch. Its proof is the view
// research.writer_tab_pull (0009), read in the same snapshot: newest write_event id, live row count, key-set hash.
function wsnap(over = {}) {
  const s = snap();
  const keys = s.rows.map(r => r.row_key);
  return { ...s,
    lastCopy: [{ tab: 'STORY_TEXT', status: 'MISSING', export_group: '2026-12-01', copy_id: null, copy_utc: null, row_count: null, keyset_sha256: null, base_batch_id: null }],
    tabBatch: [{ tab: 'STORY_TEXT', newest_applied_batch_id: '7' }],
    writer: [{ tab: 'STORY_TEXT', write_event_id: '42', row_count: '2', keyset_sha256: keysetHash(keys) }], ...over };
}

test('9 (unit): a writer-owned tab passes with no good copy and an old TAB batch; the manifest records owner and the event id read', () => {
  const b = buildPull(wsnap(), { expectedTabs: ['STORY_TEXT'] });
  const t = b.tabs.STORY_TEXT;
  assert.equal(t.owner, 'writer'); assert.equal(t.write_event_id, '42'); assert.equal(t.rows, 2);
  assert.equal(t.copy_id, null); assert.equal(t.base_batch_id, 'none');
  // review 2: tonight's status (MISSING here) is not the pull's verdict on a writer tab; kept only as tonight_status
  assert.equal(t.status, null); assert.equal(t.tonight_status, 'MISSING');
  assert.deepEqual(b.copies, [], 'a writer tab names no copy'); assert.equal(b.mixed_copies, false);
  assert.equal(t.csv.split('\n')[0], '"story_id","run_id","story_text","link"');
  // copy-owned tabs say so too
  assert.equal(buildPull(snap(), { expectedTabs: ['STORY_TEXT'] }).tabs.STORY_TEXT.owner, 'copy');
  assert.equal(buildPull(snap(), { expectedTabs: ['STORY_TEXT'] }).tabs.STORY_TEXT.write_event_id, undefined);
});

test('9 must-fail (unit): a writer tab whose rows differ from the view, or that is not enabled tonight, refuses', () => {
  const w = wsnap().writer[0];
  const cases = [
    [{ writer: [{ ...w, row_count: '3' }] }, /STORY_TEXT: 2 rows but the database had 3 \(writer tab\)/],
    [{ writer: [{ ...w, keyset_sha256: '0'.repeat(64) }] }, /STORY_TEXT: key set differs from the database \(writer tab\)/],
    [{ lastCopy: [] }, /STORY_TEXT is not in tonight's list/],
    [{ writer: [{ ...w, write_event_id: null }] }, /STORY_TEXT: no write_event id/],
  ];
  for (const [over, re] of cases) assert.throws(() => buildPull(wsnap(over), { expectedTabs: ['STORY_TEXT'] }), re, String(re));
});

test('9 (unit): a snapshot from a database without 0009 (no writer list) behaves exactly as before', () => {
  const a = buildPull(snap(), { expectedTabs: ['STORY_TEXT'] }), b = buildPull({ ...snap(), writer: [] }, { expectedTabs: ['STORY_TEXT'] });
  assert.deepEqual(a, b);
});

// ---- plan 60 part 2: the dry run verdict, the password line, the identity check, the rehearsal config ----
import { dryRunVerdict, passwordLine, checkIdentity, NOT_PERMITTED } from '../lib.mjs';
import fs from 'node:fs';
test('rule V: DRY RUN OK only on 28000 with exactly the NOLOGIN message; anything else, a connection included, is STOP', () => {
  assert.equal(dryRunVerdict({ code: '28000', message: NOT_PERMITTED }), 'DRY RUN OK (28000)');
  assert.equal(dryRunVerdict({ code: '28000', message: 'role "nyc_reader" does not exist' }), 'STOP 28000');
  assert.equal(dryRunVerdict({ code: '28P01', message: 'password authentication failed for user "nyc_reader"' }), 'STOP 28P01');
  assert.equal(dryRunVerdict({ code: undefined, message: 'getaddrinfo ENOTFOUND' }), 'STOP no-sqlstate');
  assert.match(dryRunVerdict(null), /^STOP connected/);
});
test('rule W: the password line shows length and npg_ only; a TEST_ text also shows 8 hex of its sha256; never the text', () => {
  assert.equal(passwordLine('npg_abc123'), 'password received: 10 chars, starts with npg_');
  assert.equal(passwordLine('abc'), 'password received: 3 chars, does NOT start with npg_');
  const t = 'TEST_a^b&c%d!e"f|g<h>i';
  const line = passwordLine(t);
  assert.match(line, /^password received: 22 chars, does NOT start with npg_, test sha256 [0-9a-f]{8}$/);
  assert.ok(!line.includes('a^b'));
  assert.ok(!passwordLine('npg_SECRETVALUE').includes('SECRET'));
});
test('rule U: identity must be nyc_reader / nyc_reader / the configured database', () => {
  assert.deepEqual(checkIdentity({ session_user: 'nyc_reader', current_user: 'nyc_reader', current_database: 'neondb' }, 'neondb'),
    { session_user: 'nyc_reader', current_user: 'nyc_reader', current_database: 'neondb' });
  for (const r of [{ session_user: 'neondb_owner', current_user: 'nyc_reader', current_database: 'neondb' },
    { session_user: 'nyc_reader', current_user: 'nyc_loader', current_database: 'neondb' },
    { session_user: 'nyc_reader', current_user: 'nyc_reader', current_database: 'postgres' }, undefined]) {
    assert.throws(() => checkIdentity(r, 'neondb'), /refused: connected as/);
  }
});
test('plan 60 part 2: config try is the rehearsal endpoint, prod still the pinned production endpoint, and they pass connectionFor', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  assert.match(cfg.targets.try.host, /^ep-wild-violet-bo4ha81e\./);
  assert.match(cfg.targets.prod.host, /^ep-morning-hill-b4nfx1pk\./);
  assert.equal(connectionFor(cfg, 'try', 'x').host, cfg.targets.try.host);
});
test('launchers: three double-click files call _launch.cmd with real, dry, selftest; CRLF; the core always clears the variable first', () => {
  const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'latin1');
  for (const [f, m] of [['pull-try.cmd', 'real'], ['pull-try-dry.cmd', 'dry'], ['pull-selftest.cmd', 'selftest']]) {
    const t = rd(f);
    assert.ok(t.includes(`call "%~dp0_launch.cmd" ${m}\r\n`), f);
    assert.ok(!/\r?\n/.test(t.replace(/\r\n/g, '')), `${f} CRLF only`);
  }
  const core = rd('_launch.cmd');
  assert.ok(core.indexOf('set "NYC_READER_PW="') < core.indexOf('Read-Host -AsSecureString'), 'cleared before asking');
  assert.ok(core.indexOf('npm ci') < core.indexOf('Read-Host'), 'install before the prompt');
  assert.match(core, /choice \/c G \/n/);
  assert.ok(core.includes('if not "%ERRORLEVEL%"=="1" goto :nogo'), 'only G (errorlevel exactly 1) goes on');
  assert.ok(core.includes('if not defined NODEMAJOR goto :nonode'));
  assert.ok(!/echo[^\r\n]*%NYC_READER_PW%/i.test(core), 'never echoes the password');
  assert.ok(!/set \/p/i.test(core), 'no visible prompt');
  assert.match(core, /node pull\.mjs try --dry/);
});

import { spawnSync } from 'node:child_process';
test('rule W: --selftest prints only the line, exits 0, never loads pg (a stub that throws on load), and removes the variable', () => {
  const dir = fs.mkdtempSync(new URL('../', import.meta.url).pathname + '.st-');
  try {
    fs.mkdirSync(dir + '/node_modules/pg', { recursive: true });
    fs.writeFileSync(dir + '/node_modules/pg/package.json', '{"name":"pg","main":"i.js"}');
    fs.writeFileSync(dir + '/node_modules/pg/i.js', 'throw new Error("pg loaded")');
    for (const f of ['pull.mjs', 'lib.mjs', 'config.json']) fs.copyFileSync(new URL('../' + f, import.meta.url), dir + '/' + f);
    fs.appendFileSync(dir + '/pull.mjs', '\nif (process.env.NYC_READER_PW !== undefined) console.log("LEAK");\n');
    const r = spawnSync(process.execPath, ['pull.mjs', '--selftest'], { cwd: dir, env: { ...process.env, NYC_READER_PW: 'TEST_abc!' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ {2}password received: 9 chars, does NOT start with npg_, test sha256 [0-9a-f]{8}\n$/);
    assert.ok(!r.stdout.includes('abc!'));
    const d = spawnSync(process.execPath, ['pull.mjs', 'try', '--dry'], { cwd: dir, env: { ...process.env, NYC_READER_PW: '' }, encoding: 'utf8' });
    assert.equal(d.status, 1); assert.match(d.stdout.trim().split('\n').pop().trim(), /^STOP /, 'last line is STOP even before pg');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
