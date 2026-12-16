// Test helpers for plan 80 (AI mailbox). Builds job folders shaped like the watcher's output.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MAILBOX = path.resolve(HERE, '..');
export const FIXTURE = path.join(HERE, 'fixtures', 'stream-real.jsonl');
export const PROTECTED_TEXT = 'Do not change this file.';
export const BV_WIN = 'C:\\Users\\Administrator\\Epic Games\\UE_5.9\\Engine\\Build\\Build.version';

export const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const nonce = () => crypto.randomBytes(16).toString('hex');

export function renderJobText({ id, n, expires, shutdownAfter = 'no' }) {
  const t = fs.readFileSync(path.join(MAILBOX, 'job-text.md'), 'utf8');
  return t.replaceAll('{{JOB_ID}}', id).replaceAll('{{NONCE}}', n)
    .replaceAll('{{EXPIRES}}', expires).replaceAll('{{SHUTDOWN_AFTER}}', shutdownAfter);
}

export function streamFor(cwd, n) {
  // Real stream-json log (trimmed) from Claude Code 2.1.349 against a fake model server.
  const bv = BV_WIN.replaceAll('\\', '\\\\');
  return fs.readFileSync(FIXTURE, 'utf8')
    .replaceAll('__CWD__', cwd.replaceAll('\\', '\\\\')).replaceAll('__NONCE__', n).replaceAll('__BV__', bv);
}

export function resultText(n, v = [5, 9, 0], verdict = 'PASS') {
  return `NONCE: ${n}\nMajorVersion: ${v[0]}\nMinorVersion: ${v[1]}\nPatchVersion: ${v[2]}\nVERDICT: ${verdict}\n`;
}

// Build a job folder that should PASS; opts can break one thing at a time.
export function makeJobDir(base, opts = {}) {
  const id = opts.id ?? 'job-1';
  const n = opts.nonce ?? nonce();
  const dir = path.join(base, 'jobs', id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  const expires = opts.expires ?? new Date(Date.now() + 6 * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(dir, 'JOB.md'), renderJobText({ id, n, expires, shutdownAfter: opts.shutdownAfter ?? 'no' }));
  if (opts.withResult === false) return { dir, id, n };
  let stream = streamFor('C:\\p80\\work\\' + id, n);
  if (opts.editStream) stream = opts.editStream(stream);
  if (opts.stream !== false) fs.writeFileSync(path.join(dir, 'claude-stream.jsonl'), stream);
  if (opts.result !== false) fs.writeFileSync(path.join(dir, 'out', 'RESULT.md'), opts.resultText ?? resultText(opts.resultNonce ?? n, opts.version));
  const p = sha(PROTECTED_TEXT);
  const log = [
    `JOB_ID ${id}`, 'START 2026-12-17T15:00:00Z', 'END 2026-12-17T15:01:00Z', 'EXIT 0',
    `TIMEOUT ${opts.timeout ? 'yes' : 'no'}`, `PROTECTED_BEFORE ${p}`, `PROTECTED_AFTER ${opts.protectedAfter ?? p}`,
    `STREAM_SHA256 ${opts.streamSha ?? sha(stream)}`, `OUT_EXTRA ${opts.outExtra ?? 'none'}`,
  ].join('\n') + '\n';
  if (opts.watcherLog !== false) fs.writeFileSync(path.join(dir, 'WATCHER.log'), log);
  return { dir, id, n };
}

export function tmpdir(name) {
  return fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', `p80-${name}-`));
}

// Edit a stream log event by event (JSON level). fn returns the event, or null to drop it.
export function editEvents(s, fn) {
  return s.split('\n').filter(Boolean).map((l) => fn(JSON.parse(l))).filter(Boolean)
    .map((e) => JSON.stringify(e)).join('\n') + '\n';
}
