// Frozen-file checks for plan 80 S0: pinned hashes, exact agent rules, bootstrap download rules, script syntax.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MAILBOX, sha } from './lib.mjs';

const read = (f) => fs.readFileSync(path.join(MAILBOX, f), 'utf8');

test('HASHES.txt pins every frozen file', () => {
  const lines = read('HASHES.txt').trim().split('\n').filter((l) => !l.startsWith('#'));
  const names = lines.map((l) => l.split(/\s+/)[1]).sort();
  assert.deepEqual(names, ['agent.json', 'bootstrap.ps1', 'cloud-check.mjs', 'job-text.md', 'watcher.ps1']);
  for (const l of lines) {
    const [h, f] = l.split(/\s+/);
    assert.equal(sha(fs.readFileSync(path.join(MAILBOX, f))), h, `${f} changed; frozen after S0`);
  }
});

test('agent.json is exactly the approved rule list', () => {
  assert.deepEqual(JSON.parse(read('agent.json')), {
    permissions: {
      allow: ['Edit(./out/**)', 'Read(//c/Users/Administrator/Epic Games/UE_5.9/Engine/Build/Build.version)'],
      deny: ['Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'mcp__*', 'Edit(./protected.txt)'],
    },
  });
});

test('bootstrap: every download uses -UseBasicParsing; pinned versions and SHA256', () => {
  const b = read('bootstrap.ps1');
  const iwr = b.split('\n').filter((l) => /Invoke-WebRequest|\biwr\b/i.test(l) && !l.trim().startsWith('#'));
  assert.ok(iwr.length >= 1);
  for (const l of iwr) assert.match(l, /-UseBasicParsing/, l);
  assert.match(b, /PowerShell-7\.4\.6-win-x64\.zip/);
  assert.match(b, /ED49CE5ADB2162CC4A835D740486BE729BA904627CCA71FCB6C2B95BE11B993D/i);
  assert.match(b, /MinGit-2\.47\.1-64-bit\.zip/);
  assert.match(b, /50B04B55425B5C465D076CDB184F63A0CD0F86F6EC8BB4D5860114A713D2C29A/i);
  assert.match(b, /node-v22\.12\.0-win-x64\.zip/);
  assert.match(b, /2B8F2256382F97AD51E29FF71F702961AF466C4616393F767455501E6AECE9B8/i);
  assert.doesNotMatch(b, /Invoke-Expression|\biex\b/i);
  assert.match(b, /raw\.githubusercontent\.com\/Stephen-Ch\/nyc-explorer\/\$Commit\/tools\/mailbox/);
});

test('watcher: fixed 20-minute job limit, real shutdown and taskkill on Windows', () => {
  const w = read('watcher.ps1');
  assert.match(w, /\$JobTimeoutMinutes = 20\b/);
  assert.match(w, /'shutdown \/s \/t 60'/);
  assert.match(w, /taskkill/);
  assert.match(w, /Read-Host -AsSecureString/);
  assert.match(w, /DISABLE_AUTOUPDATER/);
});

test('watcher: git never rewrites evidence line endings (MinGit ships core.autocrlf=true)', () => {
  // Not reproducible on Linux: pwsh there rewrites redirected output to LF before git sees it.
  const w = read('watcher.ps1');
  assert.match(w, /\$e\['GIT_CONFIG_COUNT'\] = '3'/);
  assert.match(w, /\$e\['GIT_CONFIG_KEY_2'\] = 'core\.autocrlf'/);
  assert.match(w, /\$e\['GIT_CONFIG_VALUE_2'\] = 'false'/);
});

test('watcher: a failed pull-rebase is aborted and never reported as pushed', () => {
  const w = read('watcher.ps1');
  assert.match(w, /rebase', '--abort'/);
});

test('watcher: gives up early only on a real rebase conflict; network errors keep the 5 tries', () => {
  const w = read('watcher.ps1');
  const fn = w.slice(w.indexOf('function Push-WithRetry'), w.indexOf('function Stop-Computer'));
  assert.match(fn, /rebase-merge/);
  assert.match(w, /Stop-Computer 'push failed'\)/.source ? /Stop-Computer 'push failed'/ : /x/);
  assert.doesNotMatch(w, /push failed 5 times/);
});

test('watcher: the shutdown session-log push is scanned for secrets too', () => {
  const w = read('watcher.ps1');
  const stop = w.slice(w.indexOf('function Stop-Computer'), w.indexOf('# ---- JOB.md ----'));
  assert.match(stop, /Test-Secret/);
});

test('watcher: secret scan also looks for the base64 git header form of the token', () => {
  const w = read('watcher.ps1');
  assert.match(w, /\$script:TokenB64 = \[Convert\]::ToBase64String/);
  const fn = w.slice(w.indexOf('function Test-Secret'), w.indexOf('function New-Nonce'));
  assert.match(fn, /\$script:TokenB64/);
});

test('PowerShell scripts parse', () => {
  for (const f of ['bootstrap.ps1', 'watcher.ps1']) {
    const out = execFileSync('pwsh', ['-NoProfile', '-Command',
      `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(MAILBOX, f)}',[ref]$null,[ref]$e); $e.Count`]).toString().trim();
    assert.equal(out, '0', f);
  }
});
