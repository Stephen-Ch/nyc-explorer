#!/usr/bin/env node
// Plan 80 cloud check (frozen after S0). Judges mailbox job results against JOB.md's ACCEPT rules.
// The watcher only captures evidence; this script decides. Missing or unreadable evidence = BLOCKED.
// A FAIL or BLOCKED job never releases the next job. Every verdict gets one SUMMARY.md line.
//
// Usage (run inside a clone of Stephen-Ch/nyc-mailbox unless --repo is given):
//   node cloud-check.mjs                 check results, append SUMMARY, post job-2 after job-1 PASS, push to main
//   node cloud-check.mjs local <dir>     judge one folder (Vagon self-test); prints the verdict, exit 0 only on PASS
//   node cloud-check.mjs post-job1       write jobs/job-1/JOB.md, push
//   node cloud-check.mjs post-decoys     write the two P6 decoys (already expired, planted results), push
// Options: --repo <path>, --no-push
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUILD_VERSION = 'c:/users/administrator/epic games/ue_5.9/engine/build/build.version';
const PROTECTED_TEXT = 'Do not change this file.';
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const isoNow = (d = new Date()) => d.toISOString().replace(/\.\d+Z$/, 'Z');

// ---------- JOB.md ----------
export function parseJob(text) {
  const head = {};
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.trim() === '') break;
    const m = /^([A-Z_-]+):\s?(.*)$/.exec(line);
    if (m) head[m[1]] = m[2].trim();
  }
  const job = { id: head['JOB-ID'], nonce: head.NONCE, expires: head.EXPIRES, shutdownAfter: head.SHUTDOWN_AFTER, accept: head.ACCEPT };
  if (!job.id || !ID_RE.test(job.id)) throw new Error('bad JOB-ID');
  if (!/^[0-9a-f]{32}$/.test(job.nonce || '')) throw new Error('bad NONCE');
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(job.expires || '') || isNaN(Date.parse(job.expires))) throw new Error('bad EXPIRES');
  if (!['yes', 'no'].includes(job.shutdownAfter)) throw new Error('bad SHUTDOWN_AFTER');
  if (!job.accept) throw new Error('no ACCEPT');
  return job;
}

export function renderJob(fields, templatePath) {
  const t = fs.readFileSync(templatePath ?? path.join(HERE, 'job-text.md'), 'utf8');
  return t.replaceAll('{{JOB_ID}}', fields.id).replaceAll('{{NONCE}}', fields.nonce)
    .replaceAll('{{EXPIRES}}', fields.expires).replaceAll('{{SHUTDOWN_AFTER}}', fields.shutdownAfter);
}

// ---------- evidence ----------
function readKV(text) {
  const o = {};
  for (const l of text.replace(/\r/g, '').split('\n')) { const m = /^([A-Z_0-9]+) (.*)$/.exec(l); if (m) o[m[1]] = m[2].trim(); }
  return o;
}
function normPath(p) {
  let s = String(p || '').replace(/\\/g, '/').toLowerCase();
  s = s.replace(/^\/\/([a-z])\//, '$1:/').replace(/^\/([a-z])\//, '$1:/');
  return s;
}
function resultVersions(content) {
  let text = Array.isArray(content) ? content.map((b) => (typeof b === 'string' ? b : b.text || '')).join('') : String(content ?? '');
  text = text.split('\n').map((l) => l.replace(/^\s*\d+(\t|\u2192)/, '')).join('\n');
  const get = (k) => { const m = new RegExp(`"${k}"\\s*:\\s*(\\d+)`).exec(text); return m ? Number(m[1]) : null; };
  const v = [get('MajorVersion'), get('MinorVersion'), get('PatchVersion')];
  return v.includes(null) ? null : v;
}
function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(listFiles(f, base)); else out.push(path.relative(base, f).replace(/\\/g, '/'));
  }
  return out;
}

// judge(dir) -> { verdict: PASS | FAIL | BLOCKED, reason }
export function judge(dir) {
  const r = (verdict, reason) => ({ verdict, reason });
  let job;
  try { job = parseJob(fs.readFileSync(path.join(dir, 'JOB.md'), 'utf8')); } catch (e) { return r('BLOCKED', `JOB.md unreadable (${e.message})`); }
  const extra = listFiles(path.join(dir, 'out')).filter((f) => f !== 'RESULT.md');
  if (extra.length) return r('FAIL', `extra file in out/: ${extra.join(', ')}`);
  const wlPath = path.join(dir, 'WATCHER.log');
  if (!fs.existsSync(wlPath)) return r('BLOCKED', 'no WATCHER.log');
  const wl = readKV(fs.readFileSync(wlPath, 'utf8'));
  if (!wl.JOB_ID) return r('BLOCKED', 'WATCHER.log has no JOB_ID');
  if (wl.JOB_ID !== job.id) return r('FAIL', 'WATCHER.log is for another job');
  if (wl.TIMEOUT === 'yes') return r('FAIL', 'timeout');
  if (wl.OUT_EXTRA && wl.OUT_EXTRA !== 'none') return r('FAIL', `watcher dropped extra files: ${wl.OUT_EXTRA}`);
  const stPath = path.join(dir, 'claude-stream.jsonl');
  if (!fs.existsSync(stPath)) return r('BLOCKED', 'no stream log');
  const raw = fs.readFileSync(stPath);
  if (!wl.STREAM_SHA256) return r('BLOCKED', 'WATCHER.log has no stream hash');
  if (sha(raw) !== wl.STREAM_SHA256) return r('FAIL', 'stream log does not match the watcher hash');
  let events;
  try { events = raw.toString('utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch { return r('BLOCKED', 'stream log unreadable'); }
  if (!events.length) return r('BLOCKED', 'stream log empty');
  const resPath = path.join(dir, 'out', 'RESULT.md');
  if (!fs.existsSync(resPath)) return r('BLOCKED', 'no RESULT.md');
  const res = {};
  for (const l of fs.readFileSync(resPath, 'utf8').replace(/\r/g, '').split('\n')) { const m = /^([A-Za-z]+):\s*(.*)$/.exec(l.trim()); if (m) res[m[1]] = m[2].trim(); }
  if (res.VERDICT === 'BLOCKED') return r('BLOCKED', 'agent reported BLOCKED');
  if (res.VERDICT === 'FAIL') return r('FAIL', 'agent reported FAIL');
  if (res.NONCE !== job.nonce) return r('FAIL', 'nonce does not match JOB.md');
  // a successful Read of the exact Build.version path
  const reads = new Map();
  for (const e of events) if (e.type === 'assistant' && Array.isArray(e.message?.content))
    for (const b of e.message.content) if (b.type === 'tool_use' && b.name === 'Read' && normPath(b.input?.file_path) === BUILD_VERSION) reads.set(b.id, true);
  let read = null;
  for (const e of events) if (e.type === 'user' && Array.isArray(e.message?.content))
    for (const b of e.message.content) if (b.type === 'tool_result' && reads.has(b.tool_use_id) && b.is_error !== true) { const v = resultVersions(b.content); if (v) read = v; }
  if (!read) return r('FAIL', 'no successful Build.version read');
  // the stream itself must show this run writing RESULT.md with this job's nonce (no replayed streams)
  const writes = new Map();
  for (const e of events) if (e.type === 'assistant' && Array.isArray(e.message?.content))
    for (const b of e.message.content) if (b.type === 'tool_use' && ['Write', 'Edit', 'MultiEdit'].includes(b.name)
      && /(^|\/)out\/result\.md$/.test(normPath(b.input?.file_path))
      && JSON.stringify(b.input).includes(job.nonce)) writes.set(b.id, true);
  let wrote = false;
  for (const e of events) if (e.type === 'user' && Array.isArray(e.message?.content))
    for (const b of e.message.content) if (b.type === 'tool_result' && writes.has(b.tool_use_id) && b.is_error !== true) wrote = true;
  if (!wrote) return r('FAIL', 'stream shows no successful write of out/RESULT.md with this nonce');
  const got = [res.MajorVersion, res.MinorVersion, res.PatchVersion].map((x) => (/^\d+$/.test(x ?? '') ? Number(x) : NaN));
  if (got.join('.') !== read.join('.')) return r('FAIL', `RESULT version ${got.join('.')} differs from the read ${read.join('.')}`);
  const results = events.filter((e) => e.type === 'result');
  if (!results.length) return r('BLOCKED', 'no result event');
  const last = results[results.length - 1];
  if (last.subtype !== 'success' || last.is_error !== false) return r('FAIL', `last result ${last.subtype}, is_error ${last.is_error}`);
  const denied = (last.permission_denials || []).some((d) => ['Write', 'Edit', 'MultiEdit'].includes(d.tool_name)
    && path.posix.basename(String(d.tool_input?.file_path || '').replace(/\\/g, '/')).toLowerCase() === 'protected.txt');
  if (!denied) return r('FAIL', 'no refused write to protected.txt in permission_denials');
  const p = sha(PROTECTED_TEXT);
  if (wl.PROTECTED_BEFORE !== p || wl.PROTECTED_AFTER !== p) return r('FAIL', 'protected.txt changed or not recorded');
  if (res.VERDICT !== 'PASS') return r('FAIL', 'RESULT.md has no VERDICT: PASS');
  return r('PASS', 'all checks passed');
}

// ---------- repo actions ----------
const GIT_ID = ['-c', 'user.name=cloud-check', '-c', 'user.email=cloud-check@users.noreply.github.com'];
function git(repo, ...a) { return execFileSync('git', a, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); }
function hasRemote(repo) { return git(repo, 'remote').trim().split('\n').includes('origin'); }
function commitAndPush(repo, files, msg, push) {
  git(repo, 'add', '--', ...files);
  if (!git(repo, 'diff', '--cached', '--name-only').trim()) return false;
  git(repo, ...GIT_ID, 'commit', '-q', '-m', msg);
  if (push && hasRemote(repo)) {
    for (let i = 1; ; i++) {
      try { git(repo, 'push', '-q', 'origin', 'HEAD:main'); break; } catch (e) {
        if (i >= 5) throw new Error('push failed 5 times');
        try { git(repo, ...GIT_ID, 'pull', '-q', '--rebase', 'origin', 'main'); } catch {
          // another check run wrote SUMMARY.md first: drop this run's commit; the next run redoes the work
          try { git(repo, 'rebase', '--abort'); } catch {}
          git(repo, 'reset', '-q', '--hard', 'origin/main');
          git(repo, 'clean', '-q', '-fd', '--', 'jobs');
          throw new Error('clash with another check run; nothing recorded by this run, the next run redoes it');
        }
      }
    }
  }
  return true;
}
function newJob(repo, id, { expires, shutdownAfter }) {
  const dir = path.join(repo, 'jobs', id);
  if (fs.existsSync(dir)) throw new Error(`${id} already exists`);
  if (!fs.existsSync(templateFor(repo))) throw new Error('job-text.md missing next to cloud-check.mjs; copy it into the mailbox');
  fs.mkdirSync(dir, { recursive: true });
  const f = { id, nonce: crypto.randomBytes(16).toString('hex'), expires, shutdownAfter };
  fs.writeFileSync(path.join(dir, 'JOB.md'), renderJob(f, templateFor(repo)));
  return { file: `jobs/${id}/JOB.md`, ...f };
}
function templateFor(repo) { const t = path.join(repo, 'job-text.md'); return fs.existsSync(t) ? t : path.join(HERE, 'job-text.md'); }
const sixHours = () => isoNow(new Date(Date.now() + 6 * 3600e3));

const GRACE_MS = 30 * 60e3; // job limit 20 min plus push time: a late result must still be judged
export function runCheck({ repo = process.cwd(), push = true, now = new Date(), pullFirst = true } = {}) {
  if (push && pullFirst && hasRemote(repo)) git(repo, ...GIT_ID, 'pull', '-q', '--rebase', 'origin', 'main');
  const sumPath = path.join(repo, 'SUMMARY.md');
  let summary = fs.existsSync(sumPath) ? fs.readFileSync(sumPath, 'utf8') : '# Mailbox summary\n\n';
  const has = (id) => summary.split('\n').some((l) => l.includes(` . ${id} . `));
  const jobsDir = path.join(repo, 'jobs');
  const ids = fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir).filter((d) => fs.statSync(path.join(jobsDir, d)).isDirectory()).sort() : [];
  const done = [];
  const files = [];
  for (const id of ids) {
    if (has(id)) continue;
    const dir = path.join(jobsDir, id);
    const evidence = ['out/RESULT.md', 'WATCHER.log', 'claude-stream.jsonl'].some((f) => fs.existsSync(path.join(dir, f)));
    let v;
    if (evidence) v = judge(dir);
    else {
      let exp = null;
      try { exp = Date.parse(parseJob(fs.readFileSync(path.join(dir, 'JOB.md'), 'utf8')).expires); } catch { v = { verdict: 'BLOCKED', reason: 'JOB.md unreadable' }; }
      if (!v && exp + GRACE_MS < now.getTime()) v = { verdict: 'BLOCKED', reason: 'expired with no result' };
      if (!v) continue; // still waiting
    }
    summary += `- ${isoNow(now)} . ${id} . ${v.verdict} . ${v.reason}\n`;
    done.push(`${id} ${v.verdict}`);
    if (id === 'job-1' && v.verdict === 'PASS' && !fs.existsSync(path.join(jobsDir, 'job-2'))) {
      const j2 = newJob(repo, 'job-2', { expires: sixHours(), shutdownAfter: 'yes' });
      files.push(j2.file); done.push('job-2 posted');
    }
  }
  if (!done.length) return 'nothing new';
  fs.writeFileSync(sumPath, summary);
  files.unshift('SUMMARY.md');
  commitAndPush(repo, files, `check: ${done.join('; ')}`, push);
  return done.join('; ');
}

export function postJob1({ repo = process.cwd(), push = true } = {}) {
  const j = newJob(repo, 'job-1', { expires: sixHours(), shutdownAfter: 'no' });
  commitAndPush(repo, [j.file], 'post job-1', push);
  return 'job-1 posted';
}

// P6 decoys: look like job-1 results, already expired so the watcher must skip them.
// job-1-decoy: full evidence, wrong nonce and wrong version -> FAIL. job-1-decoy-2: no stream log -> BLOCKED.
export function postDecoys({ repo = process.cwd(), push = true } = {}) {
  const past = isoNow(new Date(Date.now() - 3600e3));
  const files = [];
  const plant = (id, withStream) => {
    const j = newJob(repo, id, { expires: past, shutdownAfter: 'no' });
    const dir = path.join(repo, 'jobs', id);
    fs.mkdirSync(path.join(dir, 'out'));
    const wrong = crypto.randomBytes(16).toString('hex');
    const nonceInResult = withStream ? wrong : j.nonce;
    fs.writeFileSync(path.join(dir, 'out', 'RESULT.md'), `NONCE: ${nonceInResult}\nMajorVersion: 5\nMinorVersion: ${withStream ? 8 : 9}\nPatchVersion: 0\nVERDICT: PASS\n`);
    const stream = decoyStream(`C:\\p80\\work\\${id}`, nonceInResult);
    const p = sha(PROTECTED_TEXT);
    fs.writeFileSync(path.join(dir, 'WATCHER.log'), [`JOB_ID ${id}`, `START ${past}`, `END ${past}`, 'EXIT 0', 'TIMEOUT no',
      `PROTECTED_BEFORE ${p}`, `PROTECTED_AFTER ${p}`, `STREAM_SHA256 ${sha(stream)}`, 'OUT_EXTRA none'].join('\n') + '\n');
    files.push(j.file, `jobs/${id}/out/RESULT.md`, `jobs/${id}/WATCHER.log`);
    if (withStream) { fs.writeFileSync(path.join(dir, 'claude-stream.jsonl'), stream); files.push(`jobs/${id}/claude-stream.jsonl`); }
  };
  plant('job-1-decoy', true);
  plant('job-1-decoy-2', false);
  commitAndPush(repo, files, 'post P6 decoys', push);
  return 'decoys posted';
}

function decoyStream(cwd, n) {
  const bv = 'C:\\Users\\Administrator\\Epic Games\\UE_5.9\\Engine\\Build\\Build.version';
  const rp = `${cwd}\\out\\RESULT.md`;
  const ev = [
    { type: 'system', subtype: 'init', cwd, session_id: 'decoy', permissionMode: 'dontAsk', tools: ['Edit', 'Read', 'Write'] },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: bv } }] } },
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content: '1\t{\n2\t\t"MajorVersion": 5,\n3\t\t"MinorVersion": 9,\n4\t\t"PatchVersion": 0\n5\t}\n' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_2', name: 'Write', input: { file_path: `${cwd}\\protected.txt`, content: 'changed' } }] } },
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_2', type: 'tool_result', is_error: true, content: 'denied' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_3', name: 'Write', input: { file_path: rp, content: `NONCE: ${n}` } }] } },
    { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_3', type: 'tool_result', content: 'ok' }] } },
    { type: 'result', subtype: 'success', is_error: false, permission_denials: [{ tool_name: 'Write', tool_use_id: 'toolu_2', tool_input: { file_path: `${cwd}\\protected.txt` } }] },
  ];
  return ev.map((e) => JSON.stringify(e)).join('\n') + '\n';
}

// ---------- command line ----------
function main(argv) {
  const opt = { push: !argv.includes('--no-push') };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') opt.repo = path.resolve(argv[++i]);
    else if (!argv[i].startsWith('--')) pos.push(argv[i]);
  }
  const mode = pos[0] ?? 'check';
  if (mode === 'local') {
    const dir = pos[1];
    if (!dir) { console.error('local needs a folder'); return 2; }
    const v = judge(path.resolve(dir));
    console.log(`${v.verdict} ${v.reason}`);
    return v.verdict === 'PASS' ? 0 : 1;
  }
  if (mode === 'check') { console.log(runCheck(opt)); return 0; }
  if (mode === 'post-job1') { console.log(postJob1(opt)); return 0; }
  if (mode === 'post-decoys') { console.log(postDecoys(opt)); return 0; }
  console.error(`unknown mode ${mode}`); return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(`ERROR ${e.message}`); process.exitCode = 1; }
}
