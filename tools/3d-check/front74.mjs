// Plan 74 step 0a (tools/3d-check/PLAN-74.md): fronts, runs, windows, row order, doors and stoops for the 58 plan-73 houses.
// Read-only. Run from the repo root:  node tools/3d-check/front74.mjs
// Writes tools/3d-check/front74.csv, front74.json (the same values, for pinning) and front74.png (top view, drawn by Chrome).
// Method from the plan-74 review scripts (review3 runs.py and stoops3.py), with the draft-4 rules.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const WWW3D = join(ROOT, 'apps', 'web-mvc', 'wwwroot', '3d');
const J = JSON.parse(readFileSync(join(WWW3D, 'union-square-1854.json'), 'utf8'));
const html = readFileSync(join(WWW3D, 'union-square-1854.html'), 'utf8');
const hs = html.slice(html.indexOf('const HOUSES = {'), html.indexOf('const HOUSE_WALL'));
const PROF = new Map([...hs.matchAll(/(\d{8}):\s*\[[^,]+,\s*'([^']+)'/g)].map((m) => [Number(m[1]), m[2]]));
if (PROF.size !== 58) throw new Error('expected 58 houses, found ' + PROF.size);

// Same frame as the page.
const LON0 = -73.9905, LAT0 = 40.7355;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KZ = 110540;
const toX = (lon) => (lon - LON0) * KX, toZ = (lat) => -(lat - LAT0) * KZ;
const F = new Map(J.features.map((f) => [f.properties.id, f]));
const ringOf = (f) => f.geometry.coordinates[0].slice(0, -1).map(([lo, la]) => [toX(lo), toZ(la)]);
const adiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// ---- pinned rules (plan 74 draft 4, Terms and Design) ----
const NORTH = [51398835, 51398837, 51398839, 51398841, 51398833, 51398831];
const BWAY = [51398611, 51398615, 51398617, 51398619];
const WEST_UNNUM = [51399993, 51399995, 51399997, 51399987];
function group(id) {
  const p = F.get(id).properties, n = Number(p.number);
  if (BWAY.includes(id)) return ['bway', -165.0];
  if (NORTH.includes(id)) return ['north', 118.4];
  if (p.street === 'Fourth Avenue') return n <= 14 ? ['east-south', 173.4] : ['east-north', -151.0];
  if (p.street === 'Broadway' || WEST_UNNUM.includes(id)) return ['west', 29.1];
  return ['south', -61.2];
}
const SIDE = { 'east-south': 'east', 'east-north': 'east', west: 'west', north: 'north', south: 'south', bway: 'bway' };
const ZONE_DEG = 35, ZONE_DEPTH = 3.0, TURN_DEG = 30, WIN_MIN = 2.0, PITCH = 2.6;
const round = (x) => Math.floor(x + 0.5);           // same rounding as the page (Math.round)

// Edges of an outline, in ring order, zero-length skipped; k = index of the edge's first vertex in the ring.
export function edgesOf(r) {
  let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; }
  const out = [];
  for (let k = 0; k < r.length; k++) {
    const a = r[k], b = r[(k + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-9) continue;
    const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, n = s > 0 ? [dz, -dx] : [-dz, dx];
    out.push({ k, a, b, L, n, ang: Math.atan2(n[1], n[0]) * 180 / Math.PI });
  }
  return out;
}
// Front zone and runs for one house (the page uses the same steps).
export function frontOf(r, sd) {
  const th = sd * Math.PI / 180, d = [Math.cos(th), Math.sin(th)], po = (p) => p[0] * d[0] + p[1] * d[1];
  const most = Math.max(...r.map(po)), E = edgesOf(r);
  const inz = E.map((e) => adiff(e.ang, sd) <= ZONE_DEG && Math.min(po(e.a), po(e.b)) >= most - ZONE_DEPTH);
  const runs = []; let cur = null;
  const s0 = Math.max(0, inz.findIndex((z) => !z));
  for (let i = 0; i < E.length; i++) {
    const j = (s0 + i) % E.length, e = E[j];
    if (!inz[j]) { cur = null; continue; }
    const last = cur && cur[cur.length - 1];
    if (last && adiff(e.ang, last.ang) < TURN_DEG && Math.hypot(last.b[0] - e.a[0], last.b[1] - e.a[1]) < 1e-6) cur.push(e);
    else { cur = [e]; runs.push(cur); }
  }
  // Left to right as seen from the street: viewer faces -d, so right = (d.z, -d.x).
  const right = [d[1], -d[0]];
  const R = runs.map((es) => {
    const pr = (p) => p[0] * right[0] + p[1] * right[1];
    if (pr(es[es.length - 1].b) < pr(es[0].a)) es = es.slice().reverse().map((e) => ({ ...e, a: e.b, b: e.a, flip: true }));
    const L = es.reduce((t, e) => t + e.L, 0);
    const m = L >= WIN_MIN ? Math.max(1, round(L / PITCH)) : 0;
    const out = es.reduce((t, e) => t + e.L * (po(e.a) + po(e.b)) / 2, 0) / L;   // length-weighted street-ward position
    return { edges: es, ks: es.map((e) => e.k), L, m, k: m ? m * PITCH / L : 0, out };
  });
  return { d, right, most, zone: E.filter((e, i) => inz[i]).map((e) => e.k), runs: R };
}
// Point and edge at arc length s along a run (from its left end).
export function along(run, s) {
  let t = 0;
  for (const e of run.edges) {
    if (s <= t + e.L + 1e-9 || e === run.edges[run.edges.length - 1]) {
      const f = (s - t) / e.L; return { p: [e.a[0] + f * (e.b[0] - e.a[0]), e.a[1] + f * (e.b[1] - e.a[1])], e, ux: [(e.b[0] - e.a[0]) / e.L, (e.b[1] - e.a[1]) / e.L] };
    }
    t += e.L;
  }
}

// ---- per house ----
const ids = [...PROF.keys()];
const rows = new Map();
for (const id of ids) {
  const [g, sd] = group(id), r = ringOf(F.get(id)), fr = frontOf(r, sd);
  const cx = r.reduce((t, p) => t + p[0], 0) / r.length, cz = r.reduce((t, p) => t + p[1], 0) / r.length;
  rows.set(id, { id, number: F.get(id).properties.number || '', profile: PROF.get(id), group: g, sd, side: SIDE[g], ring: r, fr, cx, cz });
}
// Row order: position along the physical row (review 3 roworder.py keys); Everett House pinned at the east end of the north row.
const KEY = { east: (h) => -h.cz, west: (h) => -h.cz, north: (h) => h.cx, south: (h) => h.cx, bway: (h) => -h.cz };
for (const side of Object.keys(KEY)) {
  const L = [...rows.values()].filter((h) => h.side === side && h.id !== 51398831).sort((a, b) => KEY[side](a) - KEY[side](b));
  if (side === 'north') L.push(rows.get(51398831));
  L.forEach((h, i) => { h.row = i; h.sideList = L; });
}
// Build fold (Dec 15): the Design 4 rule puts No. 20's door on its short flat run (edges 3+4), and that stoop's back corner
// runs into its own bow wall and points 32 degrees off the street. Pinned instead: the bow run's right-hand window (clear,
// 1.7 degrees off the street). Its two runs are almost equally far forward (0.16 m), so the bay rule is borderline here.
const DOOR_OVERRIDE = { 51402607: { run: '0+1+2', j: 2, end: 'right (pinned)' } };
// Doors. Stoop houses: A, B, B0. Street doors: C. None: A-shop, E.
for (const h of rows.values()) {
  h.stoop = ['A', 'B', 'B0'].includes(h.profile);
  h.door = h.stoop || h.profile === 'C';
  if (!h.door) continue;
  const W = h.fr.runs.filter((r) => r.m > 0);
  if (!W.length) throw new Error(`${h.id}: no window run for its door`);
  if (h.profile === 'C') { h.doorRun = W.length === 1 ? W[0] : W.reduce((a, b) => (b.L > a.L ? b : a)); h.doorJ = 1; h.doorEnd = 'middle'; }
  else if (W.length === 1) {
    // Door end alternates along the row so doors pair up: even row numbers at the end towards the next house, odd at the end towards the one before.
    const nb = h.row % 2 === 0 ? h.sideList[h.row + 1] : h.sideList[h.row - 1];
    const ref = nb || h.sideList[h.row - 1];
    const toward = ((ref.cx - h.cx) * h.fr.right[0] + (ref.cz - h.cz) * h.fr.right[1]) > 0 ? 'right' : 'left';
    h.doorEnd = nb ? toward : (toward === 'right' ? 'left' : 'right');
    h.doorRun = W[0]; h.doorJ = h.doorEnd === 'left' ? 0 : W[0].m - 1;
  } else {
    const most = W.reduce((a, b) => (b.out > a.out ? b : a));
    const rest = W.filter((r) => r !== most), run = rest.reduce((a, b) => (b.L > a.L + 1e-9 ? b : a));
    let best = 0, bd = Infinity;
    for (let j = 0; j < run.m; j++) { const c = (1.3 + PITCH * j) / run.k, dd = Math.abs(c - run.L / 2); if (dd < bd - 1e-9) { bd = dd; best = j; } }
    h.doorRun = run; h.doorJ = best; h.doorEnd = 'bay';
  }
  const o = DOOR_OVERRIDE[h.id];
  if (o) { h.ruleDoor = `${h.fr.runs.indexOf(h.doorRun)}/${h.doorJ}`; h.doorRun = h.fr.runs.find((r) => r.ks.join('+') === o.run); h.doorJ = o.j; h.doorEnd = o.end; }
  const s = (1.3 + PITCH * h.doorJ) / h.doorRun.k, at = along(h.doorRun, s);
  h.doorAt = at; h.doorRunIdx = h.fr.runs.indexOf(h.doorRun);
}
// Stoop footprint check: 20 points (5 across, 4 out) outside every outline (own included).
const allRings = J.features.map((f) => [f.properties.id, ringOf(f)]);
const inside = ([x, z], r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
const bad = [];
for (const h of rows.values()) {
  if (!h.stoop) continue;
  const { p, e, ux } = h.doorAt, n = e.n; const pts = [];
  for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) for (const dd of [0.02, 1.1, 2.2, 3.3]) pts.push([p[0] + a * ux[0] + dd * n[0], p[1] + a * ux[1] + dd * n[1]]);
  h.stoopHits = [...new Set(allRings.filter(([, r]) => pts.some((q) => inside(q, r))).map(([id]) => id))];
  if (h.stoopHits.length) bad.push(`${h.id} stoop hits ${h.stoopHits.join(' ')}`);
  h.stoopPoly = [[-0.9, 0], [0.9, 0], [0.9, 3.3], [-0.9, 3.3]].map(([a, dd]) => [p[0] + a * ux[0] + dd * n[0], p[1] + a * ux[1] + dd * n[1]]);
}
// D1 (b): from the middle of the front zone, along the street direction, nearest other outline.
function rayClear(id, p, d) {
  let best = Infinity;
  for (const [j, r] of allRings) {
    if (j === id) continue;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], ex = b[0] - a[0], ez = b[1] - a[1], den = d[0] * ez - d[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den, u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
      if (t > 1e-3 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return best;
}
for (const h of rows.values()) {
  const zr = edgesOf(h.ring).filter((e) => h.fr.zone.includes(e.k));
  const pr = (q) => q[0] * h.fr.right[0] + q[1] * h.fr.right[1];
  const ss = zr.flatMap((e) => [pr(e.a), pr(e.b)]), mid = (Math.min(...ss) + Math.max(...ss)) / 2;
  const p = [mid * h.fr.right[0] + h.fr.most * h.fr.d[0], mid * h.fr.right[1] + h.fr.most * h.fr.d[1]];
  h.clear = rayClear(h.id, p, h.fr.d);
  if (h.clear < 10) bad.push(`${h.id} open street only ${h.clear.toFixed(1)} m`);
}

// ---- outputs ----
const list = [...rows.values()].sort((a, b) => (a.side + String(a.row).padStart(3, '0')).localeCompare(b.side + String(b.row).padStart(3, '0')));
const tints = 5, proj = [0.5, 0.6, 0.7];
const csv = ['id,number,profile,group,street_dir,side,row_order,tint,cornice_m,zone_edges,runs,window_runs,m,k,door_end,door_run,door_j,stoop,stoop_hits,open_street_m'];
const pin = {};
for (const h of list) {
  const runs = h.fr.runs.map((r) => `${r.ks.join('+')}:${r.L.toFixed(2)}`).join(' ');
  const wr = h.fr.runs.filter((r) => r.m > 0);
  csv.push([h.id, h.number, h.profile, h.group, h.sd, h.side, h.row, h.row % tints, proj[h.row % 3], h.fr.zone.join(' '), runs,
    wr.map((r) => r.ks.join('+')).join(' '), wr.map((r) => r.m).join(' '), wr.map((r) => r.k.toFixed(3)).join(' '),
    h.door ? h.doorEnd : '', h.door ? h.doorRunIdx : '', h.door ? h.doorJ : '', h.stoop ? 'yes' : 'no', (h.stoopHits || []).join(' '), h.clear.toFixed(1)].join(','));
  pin[h.id] = { g: h.group, sd: h.sd, row: h.row, zone: h.fr.zone, runs: h.fr.runs.map((r) => r.ks), win: wr.map((r) => [r.ks, r.m]),
    door: h.door ? [h.doorRunIdx, h.doorJ] : null, stoop: h.stoop };
}
writeFileSync(join(HERE, 'front74.csv'), csv.join('\n') + '\n');
writeFileSync(join(HERE, 'front74.json'), JSON.stringify(pin));

// Top view: outlines grey, front-zone edges red, window runs thick red, doors as dots, stoops as boxes.
const X0 = -230, X1 = 210, Z0 = -260, Z1 = 230, S = 4;   // metres, pixels per metre
const P = ([x, z]) => `${((x - X0) * S).toFixed(1)},${((z - Z0) * S).toFixed(1)}`;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${(X1 - X0) * S}" height="${(Z1 - Z0) * S}" style="background:#fff">`;
for (const [, r] of allRings) svg += `<polygon points="${r.map(P).join(' ')}" fill="#eee" stroke="#999" stroke-width="1"/>`;
for (const h of rows.values()) {
  for (const e of edgesOf(h.ring)) if (h.fr.zone.includes(e.k)) {
    const w = h.fr.runs.some((r) => r.m > 0 && r.ks.includes(e.k));
    svg += `<line x1="${P(e.a).split(',')[0]}" y1="${P(e.a).split(',')[1]}" x2="${P(e.b).split(',')[0]}" y2="${P(e.b).split(',')[1]}" stroke="${w ? '#d00' : '#f88'}" stroke-width="${w ? 4 : 2}"/>`;
  }
  if (h.stoopPoly) svg += `<polygon points="${h.stoopPoly.map(P).join(' ')}" fill="#7a5644" fill-opacity="0.7" stroke="#402010"/>`;
  if (h.door) { const [x, y] = P(h.doorAt.p).split(','); svg += `<circle cx="${x}" cy="${y}" r="4" fill="#06c"/>`; }
  const [lx, ly] = P([h.cx, h.cz]).split(',');
  svg += `<text x="${lx}" y="${ly}" font-size="11" text-anchor="middle" fill="#000">${h.number || String(h.id).slice(-3)}·${h.row}</text>`;
}
svg += `<text x="10" y="20" font-size="16">Plan 74 front74.png: grey outlines; red = front-zone edges (thick = window runs); blue dots = doors; brown boxes = stoops; labels = number (or last 3 of id) · row order. North up.</text></svg>`;
writeFileSync(join(HERE, 'front74.svg.tmp'), svg);
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: (X1 - X0) * S, height: (Z1 - Z0) * S } });
await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
await page.screenshot({ path: join(HERE, 'front74.png') });
await browser.close();
(await import('node:fs')).unlinkSync(join(HERE, 'front74.svg.tmp'));

const stoops = list.filter((h) => h.stoop).length, doors = list.filter((h) => h.door).length;
const ks = list.flatMap((h) => h.fr.runs.filter((r) => r.m).map((r) => r.k));
console.log(`houses ${list.length}, stoops ${stoops}, doors ${doors}, window runs ${ks.length}, k ${Math.min(...ks).toFixed(3)} to ${Math.max(...ks).toFixed(3)}`);
console.log(bad.length ? 'PROBLEMS:\n  ' + bad.join('\n  ') : 'no stoop hits; every front has 10 m or more of open street');
