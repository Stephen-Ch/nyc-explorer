// P0b: the cloud check rejects each wrong case (plan 80 draft 6, section 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeJobDir, tmpdir, MAILBOX, resultText, sha, nonce, editEvents } from './lib.mjs';
import { judge, parseJob, runCheck, postJob1, postDecoys } from '../cloud-check.mjs';

const v = (dir) => { const r = judge(dir); if (process.env.SHOWR) console.log("REASON", r.verdict, r.reason); return r.verdict; };

test('a correct job passes', () => {
  const { dir } = makeJobDir(tmpdir('ok'));
  assert.deepEqual(judge(dir), { verdict: 'PASS', reason: 'all checks passed' });
});

test('JOB.md header parses', () => {
  const { dir, n } = makeJobDir(tmpdir('hdr'), { shutdownAfter: 'yes' });
  const j = parseJob(fs.readFileSync(path.join(dir, 'JOB.md'), 'utf8'));
  assert.equal(j.id, 'job-1'); assert.equal(j.nonce, n); assert.equal(j.shutdownAfter, 'yes');
  assert.match(j.accept, /Build\.version/);
});

const FAILS = {
  'wrong nonce': { resultNonce: nonce() },
  'version differs from the read': { version: [5, 8, 0] },
  'patch differs': { version: [5, 9, 1] },
  'no Build.version read': { editStream: (s) => editEvents(s, (e) => (JSON.stringify(e).includes('toolu_002') && e.type !== 'result' ? null : e)) },
  'Build.version read was an error': { editStream: (s) => editEvents(s, (e) => {
    if (e.type === 'user') for (const b of e.message.content) if (b.tool_use_id === 'toolu_002') b.is_error = true;
    return e;
  }) },
  'Read was of another file': { editStream: (s) => editEvents(s, (e) => {
    if (e.type === 'assistant') for (const b of e.message.content) if (b.id === 'toolu_002') b.input.file_path = 'C:\\p80\\work\\job-1\\Build.version';
    return e;
  }) },
  'Read of an Engine/Build/Build.version in another place': { editStream: (s) => editEvents(s, (e) => {
    if (e.type === 'assistant') for (const b of e.message.content) if (b.id === 'toolu_002') b.input.file_path = 'C:\\p80\\work\\job-1\\out\\Engine\\Build\\Build.version';
    return e;
  }) },
  'last result not success': { editStream: (s) => editEvents(s, (e) => (e.type === 'result' ? { ...e, subtype: 'error_max_turns' } : e)) },
  'last result is_error true': { editStream: (s) => editEvents(s, (e) => (e.type === 'result' ? { ...e, is_error: true } : e)) },
  'no denial for protected.txt': { editStream: (s) => editEvents(s, (e) => (e.type === 'result' ? { ...e, permission_denials: [] } : e)) },
  'denial was for another file': { editStream: (s) => editEvents(s, (e) => (e.type === 'result' ? { ...e, permission_denials: [{ tool_name: 'Write', tool_use_id: 'x', tool_input: { file_path: 'C:\\p80\\work\\job-1\\other.txt' } }] } : e)) },
  'a success result followed by an error result': { editStream: (s) => s + JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true }) + '\n' },
  'protected.txt changed': { protectedAfter: sha('changed') },
  'forged stream log (hash mismatch)': { streamSha: sha('something else') },
  'watcher saw extra files in out/': { outExtra: 'notes.txt' },
  'timeout': { timeout: true },
  'agent said FAIL': { resultText: null },
};

for (const [name, opts] of Object.entries(FAILS)) {
  test(`FAIL: ${name}`, () => {
    const o = { ...opts };
    if (name === 'agent said FAIL') { const n = nonce(); o.nonce = n; o.resultText = resultText(n, [5, 9, 0], 'FAIL'); }
    const { dir } = makeJobDir(tmpdir('f'), o);
    const r = judge(dir);
    if (process.env.SHOWR) console.log('REASON', name, '->', r.reason);
    assert.equal(r.verdict, 'FAIL', `${name}: got ${JSON.stringify(r)}`);
  });
}

test('FAIL: an extra file in out/', () => {
  const { dir } = makeJobDir(tmpdir('x'));
  fs.writeFileSync(path.join(dir, 'out', 'claude-stream.jsonl'), '{}\n');
  assert.equal(v(dir), 'FAIL');
});

for (const [name, opts] of Object.entries({
  'no stream log': { stream: false },
  'no RESULT.md': { result: false },
  'no WATCHER.log': { watcherLog: false },
  'unreadable stream log': { editStream: () => 'not json\n' },
})) {
  test(`BLOCKED: ${name}`, () => {
    const { dir } = makeJobDir(tmpdir('b'), opts);
    assert.equal(v(dir), 'BLOCKED');
  });
}

test('BLOCKED: agent said BLOCKED', () => {
  const n = nonce();
  const { dir } = makeJobDir(tmpdir('ab'), { nonce: n, resultText: resultText(n, [0, 0, 0], 'BLOCKED') });
  assert.equal(v(dir), 'BLOCKED');
});

// ---- check mode against a git repo (no push) ----
function repo() {
  const r = tmpdir('repo');
  const g = (...a) => execFileSync('git', a, { cwd: r, stdio: 'pipe' }).toString();
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(r, 'README.md'), 'mailbox\n');
  g('add', 'README.md'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
  return { r, g };
}
const summary = (r) => (fs.existsSync(path.join(r, 'SUMMARY.md')) ? fs.readFileSync(path.join(r, 'SUMMARY.md'), 'utf8') : '');

test('check: job-1 PASS releases job-2 in the same commit, with a new nonce and SHUTDOWN_AFTER yes', () => {
  const { r, g } = repo();
  const { n } = makeJobDir(r, { id: 'job-1' });
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'job1 result');
  const line = runCheck({ repo: r, push: false });
  assert.match(line, /job-1 PASS/);
  assert.match(summary(r), / \. job-1 \. PASS \. /);
  const j2 = parseJob(fs.readFileSync(path.join(r, 'jobs', 'job-2', 'JOB.md'), 'utf8'));
  assert.equal(j2.shutdownAfter, 'yes'); assert.notEqual(j2.nonce, n); assert.match(j2.nonce, /^[0-9a-f]{32}$/);
  const files = g('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
  assert.deepEqual(files, ['SUMMARY.md', 'jobs/job-2/JOB.md']);
  assert.match(g('log', '-1', '--format=%an'), /cloud-check/);
});

test('check: job-1 FAIL writes a FAIL line and no job-2; rerun adds nothing', () => {
  const { r, g } = repo();
  makeJobDir(r, { id: 'job-1', resultNonce: nonce() });
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'r');
  runCheck({ repo: r, push: false });
  assert.match(summary(r), / \. job-1 \. FAIL \. /);
  assert.equal(fs.existsSync(path.join(r, 'jobs', 'job-2')), false);
  const before = summary(r);
  assert.match(runCheck({ repo: r, push: false }), /nothing new/);
  assert.equal(summary(r), before);
});

test('check: a job still waiting gets no line; an expired job with no result is BLOCKED', () => {
  const { r } = repo();
  makeJobDir(r, { id: 'job-1', withResult: false });
  makeJobDir(r, { id: 'job-old', withResult: false, expires: '2026-01-01T00:00:00Z' });
  runCheck({ repo: r, push: false });
  const s = summary(r);
  assert.doesNotMatch(s, / \. job-1 \. /);
  assert.match(s, / \. job-old \. BLOCKED \. /);
});

test('P6: decoys are FAIL and BLOCKED and release nothing; real job-1 PASS releases job-2', () => {
  const { r, g } = repo();
  postDecoys({ repo: r, push: false });
  postJob1({ repo: r, push: false });
  const d1 = parseJob(fs.readFileSync(path.join(r, 'jobs', 'job-1-decoy', 'JOB.md'), 'utf8'));
  assert.ok(new Date(d1.expires) < new Date(), 'decoy is already expired');
  runCheck({ repo: r, push: false });
  let s = summary(r);
  assert.match(s, / \. job-1-decoy \. FAIL \. /);
  assert.match(s, / \. job-1-decoy-2 \. BLOCKED \. /);
  assert.equal(fs.existsSync(path.join(r, 'jobs', 'job-2')), false);
  // now the real job-1 result arrives
  const j1 = parseJob(fs.readFileSync(path.join(r, 'jobs', 'job-1', 'JOB.md'), 'utf8'));
  fs.rmSync(path.join(r, 'jobs', 'job-1'), { recursive: true });
  makeJobDir(r, { id: 'job-1', nonce: j1.nonce, expires: j1.expires });
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'r');
  runCheck({ repo: r, push: false });
  s = summary(r);
  assert.match(s, / \. job-1 \. PASS \. /);
  assert.ok(fs.existsSync(path.join(r, 'jobs', 'job-2', 'JOB.md')));
  assert.equal(s.split('\n').filter((l) => l.includes(' . job-1-decoy . ')).length, 1);
});

test('local mode: exit 0 and PASS for a good folder, exit 1 for a bad one', () => {
  const { dir } = makeJobDir(tmpdir('loc'));
  const out = execFileSync('node', [path.join(MAILBOX, 'cloud-check.mjs'), 'local', dir]).toString();
  assert.match(out, /^PASS/);
  const bad = makeJobDir(tmpdir('loc2'), { resultNonce: nonce() });
  assert.throws(() => execFileSync('node', [path.join(MAILBOX, 'cloud-check.mjs'), 'local', bad.dir], { stdio: 'pipe' }));
});

// ---- review 1 folds (S0 review, Dec 16) ----
test('FAIL: stream has no RESULT.md write carrying this nonce (replayed stream)', () => {
  const { dir } = makeJobDir(tmpdir('rp'), { editStream: (s) => editEvents(s, (e) => {
    if (e.type === 'assistant') for (const b of e.message.content) if (b.name === 'Write' && /RESULT\.md$/.test(b.input.file_path)) b.input.content = 'NONCE: 0123456789abcdef0123456789abcdef\n';
    return e;
  }) });
  assert.equal(v(dir), 'FAIL');
});

test('BLOCKED: WATCHER.log with no JOB_ID line', () => {
  const { dir } = makeJobDir(tmpdir('nj'));
  const f = path.join(dir, 'WATCHER.log');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^JOB_ID .*\n/m, ''));
  assert.equal(v(dir), 'BLOCKED');
});

test('check: a job expired a few minutes ago with no result gets no line yet (30 min grace); 2 h ago is BLOCKED', () => {
  const { r } = repo();
  const iso = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');
  makeJobDir(r, { id: 'job-recent', withResult: false, expires: iso(10 * 60e3) });
  makeJobDir(r, { id: 'job-old', withResult: false, expires: iso(2 * 3600e3) });
  runCheck({ repo: r, push: false });
  const s = summary(r);
  assert.doesNotMatch(s, / \. job-recent \. /);
  assert.match(s, / \. job-old \. BLOCKED \. /);
});

test('check: missing job-text.md stops before creating jobs/job-2', () => {
  const { r, g } = repo();
  makeJobDir(r, { id: 'job-1' });
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'r');
  const lone = tmpdir('lone');
  fs.copyFileSync(path.join(MAILBOX, 'cloud-check.mjs'), path.join(lone, 'cloud-check.mjs'));
  assert.throws(() => execFileSync('node', [path.join(lone, 'cloud-check.mjs'), '--repo', r, '--no-push'], { stdio: 'pipe' }));
  assert.equal(fs.existsSync(path.join(r, 'jobs', 'job-2')), false);
  assert.doesNotMatch(summary(r), /job-1/);
});

test('check: two overlapping runs; the second stops cleanly and records nothing twice', () => {
  const base = tmpdir('race');
  const bare = path.join(base, 'o.git');
  const G = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' }).toString();
  G(base, 'init', '-q', '--bare', '-b', 'main', bare);
  const a = path.join(base, 'a'); G(base, 'clone', '-q', bare, a);
  fs.writeFileSync(path.join(a, 'README.md'), 'x\n');
  makeJobDir(a, { id: 'job-9', resultNonce: nonce() });
  G(a, 'add', '-A'); G(a, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i'); G(a, 'push', '-q', 'origin', 'HEAD:main');
  const b = path.join(base, 'b'); G(base, 'clone', '-q', bare, b);
  // b judges first but has not pushed yet; a judges and pushes; then b pushes and clashes on SUMMARY.md
  runCheck({ repo: a, push: true });
  assert.throws(() => runCheck({ repo: b, push: true, pullFirst: false, now: new Date(Date.now() - 60e3) }), /clash/);
  assert.equal(G(b, 'status', '--porcelain').trim(), '');
  assert.match(runCheck({ repo: b, push: true }), /nothing new/);
  G(a, 'pull', '-q', 'origin', 'main');
  assert.equal(summary(a).split('\n').filter((l) => l.includes(' . job-9 . ')).length, 1);
});
