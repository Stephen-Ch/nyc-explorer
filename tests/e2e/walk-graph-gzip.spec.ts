import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as zlib from 'node:zlib';

// Plan 61 step 4: WalkGraphController sends content/walk-graph.v1.json.gz with Content-Encoding: gzip only when the
// request's Accept-Encoding allows gzip (q above 0); otherwise, or when the .gz is missing, the plain file.
// Vary: Accept-Encoding on both. Raw node http, so nothing adds or undoes an encoding behind the test's back.
test.describe.configure({ mode: 'serial' });

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5000';
const ROOT = path.join(__dirname, '..', '..');
const PLAIN = path.join(ROOT, 'content', 'walk-graph.v1.json');
const GZ = `${PLAIN}.gz`;

function get(acceptEncoding?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const headers: Record<string, string> = {};
  if (acceptEncoding !== undefined) headers['Accept-Encoding'] = acceptEncoding;
  return new Promise((resolve, reject) => {
    const req = http.get(`${BASE}/content/walk-graph.v1.json`, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

// A run killed between the two renames below leaves the .gz hidden; put it back first.
test.beforeAll(() => {
  const hidden = `${GZ}.hidden-by-test`;
  if (fs.existsSync(hidden) && !fs.existsSync(GZ)) fs.renameSync(hidden, GZ);
});

// Kept in this serial file (not the parallel unit file) so the .gz-missing test below cannot race it.
test('committed content/walk-graph.v1.json.gz unzips to the committed plain file byte for byte (no stale .gz)', () => {
  expect(zlib.gunzipSync(fs.readFileSync(GZ)).equals(fs.readFileSync(PLAIN))).toBe(true);
});

const varyHasAcceptEncoding = (h: http.IncomingHttpHeaders) => String(h.vary || '').toLowerCase().includes('accept-encoding');

test('gzip accepted: gzip body that unzips to the plain file byte for byte, Vary: Accept-Encoding', async () => {
  for (const ae of ['gzip', 'gzip, deflate, br', 'deflate, GZIP;q=0.5', '*']) {
    const r = await get(ae);
    expect(r.status, ae).toBe(200);
    expect(r.headers['content-encoding'], ae).toBe('gzip');
    expect(String(r.headers['content-type']), ae).toContain('application/json');
    expect(varyHasAcceptEncoding(r.headers), ae).toBe(true);
    expect(zlib.gunzipSync(r.body).equals(fs.readFileSync(PLAIN)), ae).toBe(true);
  }
});

test('gzip;q=0, identity, or no Accept-Encoding: the plain file, Vary: Accept-Encoding', async () => {
  for (const ae of ['gzip;q=0', 'gzip; q = 0', 'identity', 'br', undefined]) {
    const r = await get(ae);
    expect(r.status, String(ae)).toBe(200);
    expect(r.headers['content-encoding'], String(ae)).toBeUndefined();
    expect(varyHasAcceptEncoding(r.headers), String(ae)).toBe(true);
    expect(r.body.equals(fs.readFileSync(PLAIN)), String(ae)).toBe(true);
  }
});

test('.gz missing: the plain file even when gzip is accepted', async () => {
  const hidden = `${GZ}.hidden-by-test`;
  fs.renameSync(GZ, hidden);
  try {
    const r = await get('gzip');
    expect(r.status).toBe(200);
    expect(r.headers['content-encoding']).toBeUndefined();
    expect(varyHasAcceptEncoding(r.headers)).toBe(true);
    expect(r.body.equals(fs.readFileSync(PLAIN))).toBe(true);
  } finally {
    fs.renameSync(hidden, GZ);
  }
});
