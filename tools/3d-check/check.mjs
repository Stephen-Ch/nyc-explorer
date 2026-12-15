// Plan 69 proof check: P1, P2, P2b, P2c, P3, P6 (see tools/3d-check/PLAN.md).
// Run from the repo root:  node tools/3d-check/check.mjs
// Serves apps/web-mvc/wwwroot with python3 http.server on 127.0.0.1 and drives
// /usr/bin/google-chrome through playwright-core. Exit code 0 only if every proof passes.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const WWW = join(ROOT, 'apps', 'web-mvc', 'wwwroot');
const PAGE_FILE = join(WWW, '3d', 'union-square-1854.html');
const JSON_FILE = join(WWW, '3d', 'union-square-1854.json');
const SHOT_FILE = join(HERE, 'screenshot.png');
const PORT = 8000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const PAGE_PATH = '/3d/union-square-1854.html';
const JSON_PATH = '/3d/union-square-1854.json';
const THREE_PATH = '/3d/three.module.min.js';
const ALLOWED_PATHS = new Set([PAGE_PATH, JSON_PATH, THREE_PATH]);

// Pinned in PLAN.md
const CLIP_SHA = 'cb88ff9c3a8f7ccc85b37669a2bd2961ca82d13c6bc3dae465c21ef4ff3b74f9';
const CLIP_COUNT = 610;
const CARD_IDS = [51398609, 51398627, 51400003];
const PLACE_IDS = { NW: 51400311, NE: 51401783, SW: 51462761, SE: 51403127, MID: 51402625 };
const LON0 = -73.9905, LAT0 = 40.7355;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KZ = 110540;
const toX = (lon) => (lon - LON0) * KX;          // metres east
const toZ = (lat) => -(lat - LAT0) * KZ;         // metres south
const WALK_START = { x: toX(-73.99075), z: toZ(40.7353) };
// Material colours the page must use for roofs (unlit), checked with tolerance 30 per channel.
const BRICK = [156, 74, 50];
const WOOD = [217, 183, 126];
const TOL = 30;

const results = {};   // proof -> { status: 'passed'|'failed'|'not run', detail }
const set = (k, ok, detail) => { results[k] = { status: ok ? 'passed' : 'failed', detail }; };
for (const k of ['P1', 'P2', 'P2b', 'P2c', 'P3', 'P6']) results[k] = { status: 'not run', detail: '' };

function finish(code) {
  console.log('\n=== RESULTS ===');
  for (const [k, v] of Object.entries(results)) console.log(`${k}: ${v.status.toUpperCase()}  ${v.detail}`);
  const allPass = Object.values(results).every((v) => v.status === 'passed');
  writeFileSync(join(tmpdir(), 'plan69-check-results.json'), JSON.stringify(results, null, 2));
  process.exit(code ?? (allPass ? 0 : 1));
}

// ---------- P1: data is the real clip ----------
const jsonBytes = readFileSync(JSON_FILE);
const sha = createHash('sha256').update(jsonBytes).digest('hex');
const clip = JSON.parse(jsonBytes.toString('utf8'));
const feats = clip.features || [];
set('P1', sha === CLIP_SHA && feats.length === CLIP_COUNT, `sha256 ${sha === CLIP_SHA ? 'matches' : 'MISMATCH ' + sha}; features ${feats.length}`);
const byId = new Map(feats.map((f) => [f.properties.id, f]));

// ---------- P6 (code part): no HTML injection sinks, no storage ----------
if (!existsSync(PAGE_FILE)) {
  set('P6', false, 'page file missing');
  for (const k of ['P2', 'P2b', 'P2c', 'P3']) results[k] = { status: 'failed', detail: 'page file missing' };
  finish(1);
}
const pageSrc = readFileSync(PAGE_FILE, 'utf8');
const sinks = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'localStorage', 'sessionStorage', 'document.cookie', 'indexedDB', 'WebSocket', 'EventSource', 'sendBeacon', 'http'];
const foundSinks = sinks.filter((s) => pageSrc.includes(s));
const p6code = foundSinks.length === 0;
let p6detail = p6code ? 'no innerHTML/outerHTML/insertAdjacentHTML/document.write/storage/cookie/WebSocket/EventSource/sendBeacon/http in page' : 'found: ' + foundSinks.join(', ');

// ---------- server ----------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: WWW, stdio: 'ignore' });
process.on('exit', () => { try { server.kill(); } catch {} });
async function waitServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + JSON_PATH, { method: 'HEAD' }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

const pass = [];
function assert(cond, msg, bag) { (bag || pass).push((cond ? 'ok   ' : 'FAIL ') + msg); return cond; }

async function main() {
  await waitServer();
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const requests = [];
  const responses = new Map();
  const consoleBad = [];
  ctx.on('request', (r) => requests.push(r.url()));
  ctx.on('response', (r) => responses.set(new URL(r.url()).pathname, { status: r.status(), type: r.headers()['content-type'] || '' }));

  async function open(query) {
    const page = await ctx.newPage();
    page.on('console', (m) => {
      const t = m.type(); const txt = m.text();
      if (t !== 'error' && t !== 'warning') return;
      if (/favicon/i.test(txt) && /404/.test(txt)) return;
      if (/GPU stall/i.test(txt)) return;
      consoleBad.push(`${t}: ${txt}`);
    });
    page.on('pageerror', (e) => consoleBad.push('pageerror: ' + e.message));
    await page.goto(BASE + PAGE_PATH + query, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__scene3d && window.__scene3d.ready === true, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    return page;
  }

  // Mesh census done by the check itself (not a number the page reports).
  const census = (page) => page.evaluate(() => {
    const out = [];
    window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true) out.push(o.userData.id); });
    return out;
  });
  // World bounding box (x, z) of a building mesh, from its vertices and matrixWorld.
  const worldBox = (page, id) => page.evaluate((id) => {
    let m = null;
    window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true && o.userData.id === id) m = o; });
    if (!m) return null;
    m.updateMatrixWorld(true);
    const e = m.matrixWorld.elements; const p = m.geometry.attributes.position;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
    }
    return { x0, x1, z0, z1 };
  }, id);
  const hideAllButCanvas = (page) => page.evaluate(() => {
    for (const el of document.body.querySelectorAll('*')) {
      if (el.tagName === 'CANVAS' || el.querySelector('canvas')) continue;
      el.style.visibility = 'hidden';
    }
  });
  const canvasShot = async (page) => (await page.locator('canvas').first().screenshot()).toString('base64');

  // Decode PNGs in a blank page (data URLs only, no network).
  const blank = await ctx.newPage();
  const analyse = (b64, brick, wood, tol) => blank.evaluate(async ({ b64, brick, wood, tol }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let nb = 0, nw = 0; const n = c.width * c.height;
    const near = (i, k) => Math.abs(d[i] - k[0]) <= tol && Math.abs(d[i + 1] - k[1]) <= tol && Math.abs(d[i + 2] - k[2]) <= tol;
    for (let i = 0; i < d.length; i += 4) { if (near(i, brick)) nb++; else if (near(i, wood)) nw++; }
    return { brick: nb / n, wood: nw / n, n };
  }, { b64, brick, wood, tol });
  const diffFrac = (a, b) => blank.evaluate(async ({ a, b }) => {
    const load = async (s) => { const img = new Image(); img.src = 'data:image/png;base64,' + s; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const da = await load(a), db = await load(b); let diff = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) diff++;
    }
    return diff / (da.length / 4);
  }, { a, b });

  // ---------- P3 + P2b: overview ----------
  try {
    const page = await open('?view=overview');
    const ids = await census(page);
    const bag = [];
    assert(ids.length === CLIP_COUNT, `building meshes counted by check: ${ids.length} (need ${CLIP_COUNT})`, bag);
    await hideAllButCanvas(page);
    await page.waitForTimeout(300);
    const b64 = await canvasShot(page);
    writeFileSync(SHOT_FILE, Buffer.from(b64, 'base64'));
    const a = await analyse(b64, BRICK, WOOD, TOL);
    assert(a.brick + a.wood >= 0.05, `brick+wood pixel cover ${(100 * (a.brick + a.wood)).toFixed(1)}% (need >= 5%)`, bag);
    assert(a.brick >= 0.005 && a.wood >= 0.005, `brick ${(100 * a.brick).toFixed(1)}%, wood ${(100 * a.wood).toFixed(1)}% (each must be >= 0.5%)`, bag);
    set('P3', bag.every((s) => s.startsWith('ok')), bag.join(' | '));

    // P2b
    const bag2 = [];
    const want = new Set(feats.map((f) => f.properties.id));
    const got = new Set(ids);
    const dup = ids.length - got.size;
    const missing = [...want].filter((i) => !got.has(i)).length;
    const extra = [...got].filter((i) => !want.has(i)).length;
    assert(dup === 0 && missing === 0 && extra === 0 && got.size === want.size, `mesh id set vs json: ${got.size}/${want.size}, missing ${missing}, extra ${extra}, duplicates ${dup}`, bag2);
    const centres = {};
    for (const [tag, id] of Object.entries(PLACE_IDS)) {
      const f = byId.get(id);
      const ring = f.geometry.coordinates[0];
      const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
      const ex = { x0: toX(Math.min(...lons)), x1: toX(Math.max(...lons)), z0: toZ(Math.max(...lats)), z1: toZ(Math.min(...lats)) };
      const wb = await worldBox(page, id);
      if (!wb) { assert(false, `${tag} ${id}: no mesh`, bag2); continue; }
      const dc = Math.hypot((wb.x0 + wb.x1) / 2 - (ex.x0 + ex.x1) / 2, (wb.z0 + wb.z1) / 2 - (ex.z0 + ex.z1) / 2);
      const dw = Math.abs((wb.x1 - wb.x0) - (ex.x1 - ex.x0));
      const dd = Math.abs((wb.z1 - wb.z0) - (ex.z1 - ex.z0));
      centres[tag] = { x: (wb.x0 + wb.x1) / 2, z: (wb.z0 + wb.z1) / 2 };
      assert(dc <= 1 && dw <= 1 && dd <= 1, `${tag} ${id}: centre off ${dc.toFixed(2)} m, width off ${dw.toFixed(2)} m, depth off ${dd.toFixed(2)} m`, bag2);
    }
    const c = centres;
    if (Object.keys(c).length === 5) {
      assert(c.NW.x < c.NE.x && c.SW.x < c.SE.x, 'west ids west of east ids', bag2);
      assert(c.NW.z < c.SW.z && c.NE.z < c.SE.z, 'north ids north of south ids', bag2);
      assert(c.SE.z > c.NW.z, 'E 14th St (SE) south of W 16th St (NW)', bag2);
      assert(c.SW.x < c.MID.x, 'University Pl (SW) west of Fourth Ave (MID)', bag2);
    }
    set('P2b', bag2.every((s) => s.startsWith('ok')), bag2.join(' | '));
    await page.close();
  } catch (e) { set('P3', false, 'error: ' + e.message); set('P2b', false, 'error: ' + e.message); }

  // ---------- P2: honest labels via ?focus + centre click ----------
  try {
    const bag = [];
    for (const id of CARD_IDS) {
      const page = await open('?focus=' + id);
      await page.mouse.click(640, 400);
      await page.waitForTimeout(400);
      const card = await page.evaluate(() => { const el = document.getElementById('card'); return el && !el.hidden ? el.textContent : ''; });
      const p = byId.get(id).properties;
      const need = [String(id), p.street, p.number, p.materials].filter((v) => v !== null && v !== undefined && v !== '');
      const miss = need.filter((v) => !card.includes(String(v)));
      const fixed = ['Outline: Perris atlas 1854 (NYPL, CC0)', 'Height: estimated'].filter((s) => !card.includes(s));
      if (p.name && !card.includes('as written in the atlas')) fixed.push('as written in the atlas');
      assert(miss.length === 0 && fixed.length === 0, `${id}: ${miss.length || fixed.length ? 'missing ' + [...miss, ...fixed].join(', ') : 'card has id, street, number, materials, source and height labels'}`, bag);
      await page.close();
    }
    set('P2', bag.every((s) => s.startsWith('ok')), bag.join(' | '));
  } catch (e) { set('P2', false, 'error: ' + e.message); }

  // ---------- P2c: walkable ----------
  try {
    const bag = [];
    const page = await open('');
    const cam = () => page.evaluate(() => {
      const c = window.__scene3d.camera; c.updateMatrixWorld(true); const e = c.matrixWorld.elements;
      return { x: e[12], y: e[13], z: e[14], heading: Math.atan2(-e[8], e[10]) * 180 / Math.PI /* forward = -col2; 0 = north (-z), positive = east */ };
    });
    const c0 = await cam();
    assert(Math.hypot(c0.x - WALK_START.x, c0.z - WALK_START.z) < 1 && Math.abs(c0.y - 1.7) < 0.01, `start at walk start (${c0.x.toFixed(1)}, ${c0.y.toFixed(2)}, ${c0.z.toFixed(1)}), eye 1.7 m`, bag);
    assert(Math.abs(c0.heading) < 1, `start heading ${c0.heading.toFixed(1)} deg (0 = north)`, bag);
    const ctrl = await page.evaluate(() => document.body.innerText);
    assert(ctrl.includes('W/S move, A/D or mouse turn'), 'controls line visible', bag);
    const shotPage = async () => { const s = await canvasShot(page); return s; };
    const before = await shotPage();
    await page.keyboard.down('KeyW'); await page.waitForTimeout(2000); await page.keyboard.up('KeyW');
    await page.waitForTimeout(200);
    const c1 = await cam();
    const north = c0.z - c1.z;
    assert(north >= 2 && Math.abs(c1.y - 1.7) < 0.01, `W 2 s: moved ${north.toFixed(1)} m north, eye ${c1.y.toFixed(2)} m`, bag);
    await page.keyboard.down('KeyD'); await page.waitForTimeout(1000); await page.keyboard.up('KeyD');
    await page.waitForTimeout(200);
    const c2 = await cam();
    let dh = Math.abs(c2.heading - c1.heading); if (dh > 180) dh = 360 - dh;
    assert(dh >= 20, `D 1 s: heading changed ${dh.toFixed(1)} deg`, bag);
    const after = await shotPage();
    const frac = await diffFrac(before, after);
    assert(frac >= 0.10, `canvas before/after differ in ${(100 * frac).toFixed(1)}% of pixels`, bag);
    set('P2c', bag.every((s) => s.startsWith('ok')), bag.join(' | '));
    await page.close();
  } catch (e) { set('P2c', false, 'error: ' + e.message); }

  // ---------- P6 (runtime part) + response checks + console ----------
  const bad = requests.filter((u) => {
    if (u.startsWith('data:')) return false;
    const url = new URL(u);
    return !(url.origin === BASE && ALLOWED_PATHS.has(url.pathname));
  });
  const cookies = await ctx.cookies();
  const rp = responses.get(PAGE_PATH), rj = responses.get(JSON_PATH), rt = responses.get(THREE_PATH);
  const respOk = rp && rp.status === 200 && /text\/html/.test(rp.type)
    && rj && rj.status === 200 && /application\/json/.test(rj.type)
    && rt && rt.status === 200 && /javascript/.test(rt.type);
  const p6bag = [];
  assert(p6code, p6detail, p6bag);
  assert(bad.length === 0, `requests: ${requests.length} total, ${bad.length} to other hosts/paths${bad.length ? ' ' + bad.slice(0, 5).join(' ') : ''}`, p6bag);
  assert(cookies.length === 0, `cookies: ${cookies.length}`, p6bag);
  assert(!!respOk, `responses: page ${rp && rp.status} ${rp && rp.type}; json ${rj && rj.status} ${rj && rj.type}; three ${rt && rt.status} ${rt && rt.type}`, p6bag);
  assert(consoleBad.length === 0, `console clean${consoleBad.length ? ': ' + consoleBad.slice(0, 5).join(' || ') : ''}`, p6bag);
  set('P6', p6bag.every((s) => s.startsWith('ok')), p6bag.join(' | '));
  // A dirty console also fails P3 (P3 requires a clean console).
  if (consoleBad.length && results.P3.status === 'passed') set('P3', false, results.P3.detail + ' | FAIL console not clean');

  await browser.close();
  server.kill();
  finish();
}

main().catch((e) => { console.error(e); finish(1); });
