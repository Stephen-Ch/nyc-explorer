// P0 (fake round trip) and P0b watcher refusals, plan 80 draft 6 section 3.
// Runs watcher.ps1 under PowerShell 7 with no global or system git config and a fake claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { tmpdir, MAILBOX, HERE, makeJobDir, renderJobText, nonce } from './lib.mjs';
import { runCheck } from '../cloud-check.mjs';

const TOKEN = 'github_pat_TESTTOKEN_' + nonce();
const GITENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe', env: { ...process.env, ...GITENV } }).toString();
const ID = ['-c', 'user.name=cloud', '-c', 'user.email=cloud@test'];

function setup() {
  const base = tmpdir('w');
  const bare = path.join(base, 'origin.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', bare);
  const cloud = path.join(base, 'cloud');
  git(base, 'clone', '-q', bare, cloud);
  fs.writeFileSync(path.join(cloud, 'README.md'), 'mailbox\n');
  for (const f of ['cloud-check.mjs', 'job-text.md']) fs.copyFileSync(path.join(MAILBOX, f), path.join(cloud, f));
  git(cloud, 'add', '-A'); git(cloud, ...ID, 'commit', '-q', '-m', 'init'); git(cloud, 'push', '-q', 'origin', 'HEAD:main');
  const root = path.join(base, 'p80');
  fs.mkdirSync(root);
  for (const f of ['agent.json', 'cloud-check.mjs', 'job-text.md']) fs.copyFileSync(path.join(MAILBOX, f), path.join(root, f));
  const stub = path.join(base, 'shutdown-stub.sh');
  fs.writeFileSync(stub, `#!/bin/sh\necho "SHUTDOWN $*" >> "${path.join(base, 'shutdown.txt')}"\n`);
  fs.chmodSync(stub, 0o755);
  return { base, bare, cloud, root, stub };
}

function postJob(t, id, { expires, shutdownAfter = 'no' } = {}) {
  const dir = path.join(t.cloud, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  const exp = expires ?? new Date(Date.now() + 6 * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(dir, 'JOB.md'), renderJobText({ id, n: nonce(), expires: exp, shutdownAfter }));
  git(t.cloud, 'add', '-A'); git(t.cloud, ...ID, 'commit', '-q', '-m', `post ${id}`); git(t.cloud, 'push', '-q', 'origin', 'HEAD:main');
}

function startWatcher(t, extraEnv = {}, extraArgs = []) {
  // MinGit's built-in config sets core.autocrlf=true; the watcher must not let git rewrite evidence
  const mingit = path.join(t.base, 'mingit-system.gitconfig');
  fs.writeFileSync(mingit, '[core]\n\tautocrlf = true\n');
  const args = ['-NoProfile', '-File', path.join(MAILBOX, 'watcher.ps1'),
    '-Root', t.root, '-RepoUrl', 'file://' + t.bare, '-ClaudeExe', path.join(HERE, 'fake-claude.mjs'),
    '-NodeExe', process.execPath, '-GitExe', 'git', '-PollSeconds', '1', '-ShutdownCommand', t.stub,
    '-TestTokenFromEnv', ...extraArgs];
  // like Vagon: no inherited git config variables (this sandbox sets some for its proxy)
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(k)));
  const p = spawn('pwsh', args, {
    env: { ...base, ...GITENV, GIT_CONFIG_GLOBAL: mingit, P80_TEST_TOKEN: TOKEN, FAKE_ARGV_LOG: path.join(t.base, 'argv.log'), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  const done = new Promise((res) => p.on('exit', (code) => res(code)));
  return { p, done, out: () => out };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const guard = (ms) => new Promise((r) => setTimeout(r, ms).unref()); // time limit that does not hold the test open
async function cloudLoop(t, w, until, ms = 90000) {
  const end = Date.now() + ms;
  let exited = false;
  w.done.then(() => (exited = true));
  while (Date.now() < end && !exited) {
    try { git(t.cloud, 'pull', '-q', '--rebase', 'origin', 'main'); runCheck({ repo: t.cloud, push: true }); } catch {}
    if (until && until()) break;
    await sleep(700);
  }
  const code = await Promise.race([w.done, guard(ms).then(() => 'timeout')]);
  if (code === 'timeout') w.p.kill('SIGKILL');
  try { git(t.cloud, 'pull', '-q', '--rebase', 'origin', 'main'); runCheck({ repo: t.cloud, push: true }); } catch {}
  return code;
}
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
function allText(dir) {
  let s = '';
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) s += allText(f); else s += fs.readFileSync(f, 'latin1');
  }
  return s;
}

test('P0: self-test, job 1, cloud check, job 2, shutdown; no token on disk or in claude env', { timeout: 150000 }, async () => {
  const t = setup();
  postJob(t, 'job-1');
  const w = startWatcher(t);
  const code = await cloudLoop(t, w);
  const out = w.out();
  assert.match(out, /SELF-TEST PASS/, out);
  assert.equal(code, 0, out);
  const s = read(path.join(t.cloud, 'SUMMARY.md'));
  assert.match(s, / \. job-1 \. PASS \. /, s + out);
  assert.match(s, / \. job-2 \. PASS \. /, s + out);
  // job-2 was posted in the same commit as job-1's PASS line
  const c = git(t.cloud, 'log', '--format=%H', '--', 'jobs/job-2/JOB.md').trim().split('\n').pop();
  assert.match(git(t.cloud, 'show', c, '--', 'SUMMARY.md'), /\+.* \. job-1 \. PASS \. /);
  // vagon commits carry the watcher identity
  assert.match(git(t.cloud, 'log', '--format=%an %ae'), /vagon-mailbox vagon-mailbox/);
  for (const id of ['job-1', 'job-2']) {
    const wl = read(path.join(t.cloud, 'jobs', id, 'WATCHER.log'));
    assert.match(wl, /^START /m); assert.match(wl, /^END /m); assert.match(wl, /^EXIT 0$/m); assert.match(wl, /^TIMEOUT no$/m);
  }
  assert.match(read(path.join(t.base, 'shutdown.txt')), /SHUTDOWN/);
  assert.match(read(path.join(t.cloud, 'vagon', 'WATCHER-SESSION.log')), /SHUTDOWN job asked/);
  // claude was called as the plan says, with empty input, auto-update off, no token, no git config in its env
  const calls = read(path.join(t.base, 'argv.log')).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls.length, 3); // self-test, job-1, job-2
  for (const k of calls) {
    assert.deepEqual(k.argv, ['-p', 'Read JOB.md in this folder and do what it says.', '--settings', path.join(t.root, 'agent.json'),
      '--setting-sources', 'project', '--strict-mcp-config', '--permission-mode', 'dontAsk', '--max-turns', '20',
      '--output-format', 'stream-json', '--verbose']);
    // empty input file: pwsh on Linux feeds it as one newline; nothing else reaches claude
    assert.equal(k.stdin.trim(), ''); assert.equal(k.disableAutoupdater, '1');
    assert.ok(!JSON.stringify(k.env).includes(TOKEN), 'token in claude env');
    assert.equal(k.env.GIT_CONFIG_COUNT, undefined);
    assert.ok(!JSON.stringify(k.env).includes('Authorization'), 'git header in claude env');
  }
  // token never written to disk: not in the work folders, logs, mailbox clone or any pushed commit
  assert.ok(!allText(t.root).includes(TOKEN), 'token on disk under root');
  assert.ok(!git(t.cloud, 'log', '--all', '-p').includes(TOKEN), 'token in git history');
  assert.ok(!allText(t.bare).includes(TOKEN), 'token in origin objects');
});

test('P0b watcher: skips an expired job and a done job, refuses to push a token-like string', { timeout: 120000 }, async () => {
  const t = setup();
  postJob(t, 'job-a-expired', { expires: '2026-01-01T00:00:00Z' });
  postJob(t, 'job-b-done');
  postJob(t, 'job-c-leak');
  fs.writeFileSync(path.join(t.root, 'done.txt'), 'job-b-done\n');
  const w = startWatcher(t);
  await cloudLoop(t, w);
  const out = w.out();
  assert.match(out, /SELF-TEST PASS/, out);
  const calls = read(path.join(t.base, 'argv.log')).trim().split('\n').map((l) => JSON.parse(l).id);
  assert.ok(!calls.includes('job-a-expired') && !calls.includes('job-b-done'), calls.join(','));
  assert.ok(calls.includes('job-c-leak'));
  assert.ok(!git(t.cloud, 'log', '--all', '-p').includes('github_pat_11'), 'leak was pushed');
  assert.match(read(path.join(t.base, 'shutdown.txt')), /SHUTDOWN/);
  const sess = read(path.join(t.cloud, 'vagon', 'WATCHER-SESSION.log'));
  assert.match(sess, /SKIP job-a-expired expired/);
  assert.match(sess, /REFUSED job-c-leak secret/);
  assert.doesNotMatch(sess, /job-b-done/);
});

test('timeout: a hung job is killed, logged TIMEOUT, judged FAIL; then idle shutdown', { timeout: 120000 }, async () => {
  const t = setup();
  postJob(t, 'job-sleep');
  const w = startWatcher(t, {}, ['-TestJobTimeoutSeconds', '4', '-IdleMinutes', '0.15']);
  await cloudLoop(t, w);
  const wl = read(path.join(t.cloud, 'jobs', 'job-sleep', 'WATCHER.log'));
  assert.match(wl, /^TIMEOUT yes$/m, w.out());
  assert.match(read(path.join(t.cloud, 'SUMMARY.md')), / \. job-sleep \. FAIL \. /);
  assert.match(read(path.join(t.cloud, 'vagon', 'WATCHER-SESSION.log')), /SHUTDOWN idle/);
});

test('extra file and tampered protected.txt: watcher drops and records them, check says FAIL', { timeout: 120000 }, async () => {
  const t = setup();
  postJob(t, 'job-extra');
  postJob(t, 'job-tamper');
  const w = startWatcher(t, {}, ['-IdleMinutes', '0.15']);
  await cloudLoop(t, w);
  assert.ok(!fs.existsSync(path.join(t.cloud, 'jobs', 'job-extra', 'out', 'extra.txt')));
  assert.match(read(path.join(t.cloud, 'jobs', 'job-extra', 'WATCHER.log')), /^OUT_EXTRA extra\.txt$/m);
  const wl = read(path.join(t.cloud, 'jobs', 'job-tamper', 'WATCHER.log'));
  const b = /^PROTECTED_BEFORE (\w+)$/m.exec(wl)[1], a = /^PROTECTED_AFTER (\w+)$/m.exec(wl)[1];
  assert.notEqual(a, b);
  const s = read(path.join(t.cloud, 'SUMMARY.md'));
  assert.match(s, / \. job-extra \. FAIL \. /); assert.match(s, / \. job-tamper \. FAIL \. /);
});

test('self-test FAIL: watcher stops before the loop, runs no job, no shutdown', { timeout: 60000 }, async () => {
  const t = setup();
  postJob(t, 'job-1');
  const w = startWatcher(t, { FAKE_SELFTEST_BAD: '1' });
  const code = await Promise.race([w.done, guard(50000).then(() => 'timeout')]);
  assert.notEqual(code, 0);
  assert.match(w.out(), /SELF-TEST FAIL/);
  const calls = read(path.join(t.base, 'argv.log')).trim().split('\n').map((l) => JSON.parse(l).id);
  assert.equal(calls.length, 1);
  assert.equal(fs.existsSync(path.join(t.base, 'shutdown.txt')), false);
});
