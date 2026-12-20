'use strict';
// Plan NYE-1 A1 proofs P3e (end-to-end per endpoint type) and P3h (snapping). The phone code under test is
// party-route.js + lookup.js + walk-core.js; this file has its own snap, shortest path and 50 m search
// (copied from p3-routes.cjs, no walk-core code reused).
// Usage: node p3eh-endpoints.cjs <work dir>   (exit 1 on failure). P3_MUTATE=1 runs the self-test (must FAIL).
const fs = require('fs'); const path = require('path');
const work = process.argv[2];
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const PR = require('./site-src/js/party-route.js');
const LK = require('./site-src/js/lookup.js');
const out = path.join(work, 'out');
const gjson = JSON.parse(fs.readFileSync(path.join(out, 'walk-graph.v1.json'), 'utf8'));
const outline = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'walk-graph', 'manhattan-outline.geojson'), 'utf8'));
const C = LK.prepareCorners(JSON.parse(fs.readFileSync(path.join(out, 'corners.v1.json'), 'utf8')));
const A = LK.prepareAddresses(JSON.parse(fs.readFileSync(path.join(out, 'addresses.v1.json'), 'utf8')));
const rawAddr = JSON.parse(fs.readFileSync(path.join(work, 'in', 'addr', 'manhattan-address-points.json'), 'utf8'));
const cornerCases = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'p3c-corners.json'), 'utf8')).cases.filter((c) => c.expect === 'one');
const addrCases = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'p3f-addresses.json'), 'utf8')).cases.filter((c) => c.expect === 'one');

// ---- independent geometry (as p3-routes.cjs)
const R = 6371008.8; const rad = (d) => d * Math.PI / 180;
const latMean = gjson.nodes.reduce((s, n) => s + n[1], 0) / gjson.nodes.length;
const kx = rad(1) * R * Math.cos(rad(latMean)); const ky = rad(1) * R;
const xy = (lat, lng) => [lng * kx, lat * ky];
const node = new Map(gjson.nodes.map((n) => [n[0], xy(n[1], n[2])]));
const adj = new Map(); const segs = [];
for (const [a, b, m] of gjson.edges) {
  if (!adj.has(a)) adj.set(a, []); if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push([b, m]); adj.get(b).push([a, m]); segs.push([a, b, m]);
}
function onSeg(p, Aa, B) {
  const dx = B[0] - Aa[0], dy = B[1] - Aa[1], L2 = dx * dx + dy * dy;
  let t = L2 ? ((p[0] - Aa[0]) * dx + (p[1] - Aa[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
  const q = [Aa[0] + t * dx, Aa[1] + t * dy]; return { t, q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}
function mySnap(lat, lng) { const p = xy(lat, lng); let best = null; for (const [a, b, m] of segs) { const r = onSeg(p, node.get(a), node.get(b)); if (!best || r.d < best.d) best = { a, b, m, ...r }; } return best; }
function shortest(src, dst) {
  const dist = new Map(); const h = [];
  const push = (c, n) => { h.push([c, n]); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } };
  const pop = () => { const top = h[0], last = h.pop(); if (h.length) { h[0] = last; let i = 0; for (;;) { let s = i; const l = 2 * i + 1, r = l + 1; if (l < h.length && h[l][0] < h[s][0]) s = l; if (r < h.length && h[r][0] < h[s][0]) s = r; if (s === i) break; [h[s], h[i]] = [h[i], h[s]]; i = s; } } return top; };
  push(src.t * src.m, src.a); push((1 - src.t) * src.m, src.b); const done = new Set();
  while (h.length) { const [c, n] = pop(); if (done.has(n)) continue; done.add(n); dist.set(n, c); for (const [to, m] of adj.get(n) || []) if (!done.has(to)) push(c + m, to); }
  let best = Infinity;
  if (dist.has(dst.a)) best = Math.min(best, dist.get(dst.a) + dst.t * dst.m);
  if (dist.has(dst.b)) best = Math.min(best, dist.get(dst.b) + (1 - dst.t) * dst.m);
  if ((src.a === dst.a && src.b === dst.b) || (src.a === dst.b && src.b === dst.a)) best = Math.min(best, Math.abs((src.a === dst.a ? dst.t : 1 - dst.t) - src.t) * src.m);
  return best;
}
const distToLine = (p, line) => { let d = Infinity; for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, onSeg(p, line[i], line[i + 1]).d); return d; };
const m2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
let seed = 20261231;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const appGraph = W.prepareGraph(gjson);
if (process.env.P3_MUTATE) { const orig = PR.plan; PR.plan = (...a) => { const r = orig(...a); if (r.ok && r.storyIds.length) r.storyIds.pop(); else if (r.ok) r.metres += 5; return r; }; }
const approach = new Map((gjson.approaches || []).map((x) => [x.place_id, x]));
const report = []; let fails = 0; const fail = (m) => { fails++; if (fails <= 40) report.push('FAIL ' + m); };

// ---- endpoint makers. Each returns { label, end (for PR.plan), lat, lng (where the route must start) } or null.
function cornerEnd(c) {
  const r = LK.findCorner(C, c.text);
  if (r.status !== 'one') { fail(`corner "${c.text}": ${r.status}`); return null; }
  const p = r.items[0]; const d = LK.metres(p, c);
  if (d > 40) fail(`corner "${c.text}": ${d.toFixed(0)} m from hand point`);
  return { kind: 'corner', label: c.text, end: { kind: 'point', lat: p.lat, lng: p.lng }, lat: p.lat, lng: p.lng };
}
function addressEnd(c) {
  const r = LK.findAddress(A, c.text);
  if (r.status !== 'one') { fail(`address "${c.text}": ${r.status}`); return null; }
  const p = r.items[0];
  if (LK.metres(p, c) > 40) fail(`address "${c.text}": far from hand point`);
  const num = c.text.trim().split(/\s+/)[0];
  const raw = rawAddr.some((x) => x.house_number === num && LK.metres(p, { lat: x.the_geom.coordinates[1], lng: x.the_geom.coordinates[0] }) <= 1);
  if (!raw) fail(`address "${c.text}": point is not a source row with number ${num} (1 m)`);
  return { kind: 'address', label: c.text, end: { kind: 'point', lat: p.lat, lng: p.lng }, lat: p.lat, lng: p.lng };
}
function randomPoint(kind) {
  for (let i = 0; i < 200; i++) {
    const lat = 40.70 + rnd() * 0.17, lng = -74.02 + rnd() * 0.09;
    const c = PR.checkPoint(W, appGraph, outline, lat, lng);
    if (c.ok) return { kind, label: `${kind} ${lat.toFixed(5)},${lng.toFixed(5)}`, end: { kind: 'point', lat, lng }, lat, lng };
  }
  throw new Error('no random point');
}
const placeEnd = (g) => { const ap = approach.get(g.id) || g; return { kind: 'place', label: g.id, id: g.id, end: { kind: 'place', id: g.id }, lat: ap.lat, lng: ap.lng }; };

function check(era, groups, byId, F, T, picked, tagExtra) {
  const tag = `${era} ${F.kind}->${T.kind} ${F.label} -> ${T.label} [${picked.join(',')}]${tagExtra || ''}`;
  if (F.id && F.id === T.id) return 'skip';
  const sF = mySnap(F.lat, F.lng), sT = mySnap(T.lat, T.lng);
  const indep = shortest(sF, sT);
  const r = PR.plan(W, appGraph, groups, F.end, T.end, picked);
  if (!Number.isFinite(indep)) { if (r.ok) fail(`${tag}: app routed, independent says unjoinable`); return 'unjoinable'; }
  if (!r.ok) { if (indep < 1) return 'same'; fail(`${tag}: app says ${r.reason}, independent ${indep.toFixed(1)} m`); return 'fail'; }
  if (Math.abs(r.metres - indep) > 1) fail(`${tag}: length app ${r.metres.toFixed(1)} vs independent ${indep.toFixed(1)}`);
  const line = r.line.map(([a, b]) => xy(a, b));
  if (m2(line[0], sF.q) > 1) fail(`${tag}: start not at the snapped point (${m2(line[0], sF.q).toFixed(1)} m)`);
  if (m2(line[line.length - 1], sT.q) > 1) fail(`${tag}: end not at the snapped point`);
  // expected stories: brute force 50 m middle places + interest rule, applied to endpoint places too
  const P = new Set(picked); const ok = (g) => !P.size || (g.interests || []).some((t) => P.has(t));
  const want = new Set(); let ambiguous = false;
  for (const g of groups) {
    if (g.id === F.id || g.id === T.id) continue;
    const d = distToLine(xy(g.lat, g.lng), line);
    if (d > 49.5 && d < 50.5) { ambiguous = true; continue; }
    if (d <= 50 && ok(g)) g.stories.forEach((s) => want.add(s.id));
  }
  [F, T].forEach((E) => { if (E.id && ok(byId.get(E.id))) byId.get(E.id).stories.forEach((s) => want.add(s.id)); });
  const got = new Set(r.storyIds);
  if (!ambiguous) {
    const missing = [...want].filter((x) => !got.has(x)); const extra = [...got].filter((x) => !want.has(x));
    if (missing.length || extra.length) fail(`${tag}: stories missing ${missing.slice(0, 3)} extra ${extra.slice(0, 3)}`);
  }
  return got.size ? 'positive' : 'empty';
}

for (const era of ['1852', '1877', '1902']) {
  const groups = JSON.parse(fs.readFileSync(path.join(out, `stories.${era}.v1.json`), 'utf8')).groups;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const tags = [...new Set(groups.flatMap((g) => g.interests || []))].sort();
  const pickRandom = () => (rnd() < 0.5 ? [] : [tags[Math.floor(rnd() * tags.length)]]);
  const corners = cornerCases.map(cornerEnd).filter(Boolean);
  const addrs = addrCases.map(addressEnd).filter(Boolean);
  const makers = {
    place: () => placeEnd(groups[Math.floor(rnd() * groups.length)]),
    corner: () => corners[Math.floor(rnd() * corners.length)],
    address: () => addrs[Math.floor(rnd() * addrs.length)],
    map: () => randomPoint('map'),
    location: () => randomPoint('location'),
  };
  const kinds = Object.keys(makers);
  const tally = {};
  const count = (k) => { tally[k] = (tally[k] || 0) + 1; };
  // every type pair, both directions, 4 seeded runs each (half with an interest)
  for (const a of kinds) for (const b of kinds) for (let i = 0; i < 4; i++) count(check(era, groups, byId, makers[a](), makers[b](), pickRandom()));
  // every researched place as From and as To (against a random corner/address/map point)
  for (const g of groups) {
    const other = [makers.corner, makers.address, makers.map][Math.floor(rnd() * 3)]();
    count(check(era, groups, byId, placeEnd(g), other, pickRandom(), ' (each-place From)'));
    count(check(era, groups, byId, other, placeEnd(g), pickRandom(), ' (each-place To)'));
  }
  report.push(`${era}: ${groups.length} places; ${JSON.stringify(tally)}`);
}

// ---- P3h snapping
const H = [
  ['Hudson River off W 30s', 40.7560, -74.0150, 'reject'],
  ['East River off E 30s', 40.7420, -73.9650, 'reject'],
  ['Roosevelt Island', 40.7620, -73.9490, 'reject'],
  ['Hoboken, New Jersey', 40.7440, -74.0290, 'reject'],
  ['Jersey City, New Jersey', 40.7180, -74.0430, 'reject'],
  ['Brooklyn shore, DUMBO', 40.7035, -73.9890, 'reject'],
  ['Brooklyn Heights promenade', 40.6960, -73.9975, 'reject'],
  ['Central Park, Great Lawn', 40.7812, -73.9665, 'confirm'],
  ['The Battery lawn', 40.7033, -74.0170, 'confirm'],
  ['Union Square street corner', 40.7359, -73.9911, 'ok'],
];
for (const [name, lat, lng, want] of H) {
  const c = PR.checkPoint(W, appGraph, outline, lat, lng);
  const got = !c.ok ? 'reject' : c.confirm ? 'confirm' : 'ok';
  report.push(`P3h ${name}: ${got}${c.snap ? ` (${Math.round(c.snap.metres)} m)` : ''}${c.reason ? ` ${c.reason}` : ''}`);
  if (got !== want) fail(`P3h ${name}: wanted ${want}, got ${got}`);
}
report.push(fails ? `FAIL (${fails})` : 'PASS');
fs.mkdirSync(path.join(work, 'proof', 'a1'), { recursive: true });
fs.writeFileSync(path.join(work, 'proof', 'a1', process.env.P3_MUTATE ? 'p3eh-mutate.txt' : 'p3eh-report.txt'), report.join('\n') + '\n');
console.log(report.join('\n'));
process.exit(fails ? 1 : 0);
