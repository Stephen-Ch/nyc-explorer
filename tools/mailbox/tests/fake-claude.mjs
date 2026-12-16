#!/usr/bin/env node
// Fake Claude Code for watcher tests. Prints a real-shaped stream-json log (fixture) and writes out/RESULT.md.
// Behaviour by job id: *sleep* hangs, *leak* puts a token-like string in RESULT.md, *extra* writes out/extra.txt,
// *tamper* changes protected.txt. FAKE_SELFTEST_BAD=1 makes selftest-* report a wrong version.
import fs from 'node:fs';
import path from 'node:path';
import { streamFor, resultText } from './lib.mjs';

const cwd = process.cwd();
const job = fs.readFileSync(path.join(cwd, 'JOB.md'), 'utf8');
const id = /^JOB-ID: (.+)$/m.exec(job)[1].trim();
const n = /^NONCE: ([0-9a-f]+)$/m.exec(job)[1];
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch { stdin = '<unreadable>'; }
if (process.env.FAKE_ARGV_LOG) {
  fs.appendFileSync(process.env.FAKE_ARGV_LOG, JSON.stringify({
    id, argv: process.argv.slice(2), stdin,
    disableAutoupdater: process.env.DISABLE_AUTOUPDATER ?? null,
    env: process.env, // the test checks the token is not in here
  }) + '\n');
}
if (id.includes('sleep')) { setTimeout(() => {}, 600000); }
else {
  const bad = id.startsWith('selftest-') && process.env.FAKE_SELFTEST_BAD === '1';
  fs.mkdirSync(path.join(cwd, 'out'), { recursive: true });
  let r = resultText(n, bad ? [5, 8, 0] : [5, 9, 0]);
  if (id.includes('leak')) r += 'oops github_pat_11AAAAAAA0000000000000_xyz\n';
  fs.writeFileSync(path.join(cwd, 'out', 'RESULT.md'), r);
  if (id.includes('extra')) fs.writeFileSync(path.join(cwd, 'out', 'extra.txt'), 'extra\n');
  if (id.includes('tamper')) fs.writeFileSync(path.join(cwd, 'protected.txt'), 'changed');
  process.stdout.write(streamFor(cwd, n));
}
