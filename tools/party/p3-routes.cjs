'use strict';
// Plan NYE-1 proof P3: route fixtures. The app's planWalk/filterWalkList (walk-core.js, code under test) is checked
// against this file's own snap, shortest path and 50 m search (no walk-core code reused).
// Usage: node p3-routes.cjs <work dir> [suggested.json]   writes <work>/proof/p3-fixtures.json and p3-report.txt
const fs = require('fs');
const path = require('path');
const work = process.argv[2];
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const out = path.join(work, 'out');
const proofDir = path.join(work, 'proof');
const gjson = JSON.parse(fs.readFileSync(path.join(out, 'walk-graph.v1.json'), 'utf8'));
const suggested = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {};

// ---- independent geometry: local metres around the mean node latitude (small area, error well under 0.1%).
const R = 6371008.8;
const rad = (d) => d * Math.PI / 180;
const latMean = gjson.nodes.reduce((s, n) => s + n[1], 0) / gjson.nodes.length;
const kx = rad(1) * R * Math.cos(rad(latMean));
const ky = rad(1) * R;
const xy = (lat, lng) => [lng * kx, lat * ky];
const node = new Map(gjson.nodes.map((n) => [n[0], xy(n[1], n[2])]));
const adj = new Map();
const edgeSet = new Set();
const segs = [];
for (const [a, b, m] of gjson.edges) {
  if (!adj.has(a)) adj.set(a, []);
  if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push([b, m]);
  adj.get(b).push([a, m]);
  edgeSet.add(`${a}|${b}`); edgeSet.add(`${b}|${a}`);
  segs.push([a, b, m]);
}
function onSeg(p, A, B) {
  const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
  let t = L2 ? ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const q = [A[0] + t * dx, A[1] + t * dy];
  return { t, q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}
function mySnap(lat, lng) {
  const p = xy(lat, lng);
  let best = null;
  for (const [a, b, m] of segs) {
    const r = onSeg(p, node.get(a), node.get(b));
    if (!best || r.d < best.d) best = { a, b, m, ...r };
  }
  return best;
}
// own Dijkstra: sorted bucket-free simple binary heap
function shortest(src, dst) {
  const dist = new Map();
  const h = [];
  const push = (c, n) => { h.push([c, n]); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } };
  const pop = () => { const top = h[0], last = h.pop(); if (h.length) { h[0] = last; let i = 0; for (;;) { let s = i; const l = 2 * i + 1, r = l + 1; if (l < h.length && h[l][0] < h[s][0]) s = l; if (r < h.length && h[r][0] < h[s][0]) s = r; if (s === i) break; [h[s], h[i]] = [h[i], h[s]]; i = s; } } return top; };
  push(src.t * src.m, src.a); push((1 - src.t) * src.m, src.b);
  const done = new Set();
  while (h.length) {
    const [c, n] = pop();
    if (done.has(n)) continue;
    done.add(n); dist.set(n, c);
    for (const [to, m] of adj.get(n) || []) if (!done.has(to)) push(c + m, to);
  }
  let best = Infinity;
  if (dist.has(dst.a)) best = Math.min(best, dist.get(dst.a) + dst.t * dst.m);
  if (dist.has(dst.b)) best = Math.min(best, dist.get(dst.b) + (1 - dst.t) * dst.m);
  const same = (src.a === dst.a && src.b === dst.b) || (src.a === dst.b && src.b === dst.a);
  if (same) best = Math.min(best, Math.abs((src.a === dst.a ? dst.t : 1 - dst.t) - src.t) * src.m);
  return best;
}
function distToLine(p, line) {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, onSeg(p, line[i], line[i + 1]).d);
  return d;
}
// seeded PRNG (mulberry32), seed 20261231
let seed = 20261231;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const appGraph = W.prepareGraph(gjson);
if (process.env.P3_MUTATE) { const orig = W.planWalk; W.planWalk = (...a) => { const r = orig(...a); if (r.ok) { r.metres += 5; if (r.list.length > 2) r.list.splice(1, 1); } return r; }; } // self-test only
const approach = new Map((gjson.approaches || []).map((x) => [x.place_id, x]));
const report = [];
const fixtures = {};
let fails = 0;
const fail = (msg) => { fails++; report.push('FAIL ' + msg); };

for (const era of ['1852', '1877', '1902']) {
  const groups = JSON.parse(fs.readFileSync(path.join(out, `stories.${era}.v1.json`), 'utf8')).groups;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const tags = [...new Set(groups.flatMap((g) => g.interests || []))].sort();
  const pairs = [];
  for (let i = 0; i < 40; i++) {
    const f = groups[Math.floor(rnd() * groups.length)].id;
    let t = groups[Math.floor(rnd() * groups.length)].id;
    if (t === f) continue;
    const r = rnd();
    const picked = r < 0.4 ? [] : [tags[Math.floor(rnd() * tags.length)]];
    pairs.push({ from: f, to: t, picked, why: 'seed' });
  }
  if (byId.has('macombs-dam-bridge-west-155th-street')) {
    const other = groups.find((g) => g.id !== 'macombs-dam-bridge-west-155th-street').id;
    pairs.push({ from: 'macombs-dam-bridge-west-155th-street', to: other, picked: [], why: 'macombs-dam' });
  }
  for (const s of suggested[era] || []) pairs.push({ ...s, why: 'suggested' });

  // unjoinable: snap every place, find components of their snap edges
  const comp = new Map();
  let cid = 0;
  const compOf = (n) => {
    if (comp.has(n)) return comp.get(n);
    cid++; const st = [n]; comp.set(n, cid);
    while (st.length) { const x = st.pop(); for (const [y] of adj.get(x) || []) if (!comp.has(y)) { comp.set(y, cid); st.push(y); } }
    return cid;
  };
  const placeComp = new Map();
  for (const g of groups) {
    const ap = approach.get(g.id) || g;
    placeComp.set(g.id, compOf(mySnap(ap.lat, ap.lng).a));
  }
  const compCounts = {};
  for (const c of placeComp.values()) compCounts[c] = (compCounts[c] || 0) + 1;
  const main = Object.entries(compCounts).sort((a, b) => b[1] - a[1])[0][0];
  const lonely = groups.filter((g) => String(placeComp.get(g.id)) !== main);
  report.push(`${era}: ${groups.length} places; places off the main street network: ${lonely.map((g) => g.id).join(', ') || 'none'}`);
  if (lonely.length) pairs.push({ from: lonely[0].id, to: groups.find((g) => String(placeComp.get(g.id)) === main).id, picked: [], why: 'unjoinable' });

  const results = [];
  for (const pr of pairs) {
    const F = byId.get(pr.from), T = byId.get(pr.to);
    const apF = approach.get(F.id) || F, apT = approach.get(T.id) || T;
    const sF = mySnap(apF.lat, apF.lng), sT = mySnap(apT.lat, apT.lng);
    const indep = shortest(sF, sT);
    const app = W.planWalk(appGraph, groups, pr.from, pr.to, W.NEAR_METRES);
    const tag = `${era} ${pr.why} ${pr.from} -> ${pr.to} [${pr.picked.join(',')}]`;
    if (!Number.isFinite(indep)) {
      if (app.ok) fail(`${tag}: app found a route, independent says unjoinable`);
      results.push({ ...pr, kind: 'unjoinable', appReason: app.reason });
      continue;
    }
    if (!app.ok) { fail(`${tag}: app says ${app.reason}, independent ${indep.toFixed(1)} m`); continue; }
    if (Math.abs(app.metres - indep) > 1) fail(`${tag}: length app ${app.metres.toFixed(1)} vs independent ${indep.toFixed(1)}`);
    const line = app.line.map(([la, ln]) => xy(la, ln));
    if (Math.hypot(line[0][0] - sF.q[0], line[0][1] - sF.q[1]) > 0.5) fail(`${tag}: route start not at nearest street point`);
    const L = line[line.length - 1];
    if (Math.hypot(L[0] - sT.q[0], L[1] - sT.q[1]) > 0.5) fail(`${tag}: route end not at nearest street point`);
    // interior points must be graph nodes joined by edges
    const ids = [];
    const nodeAt = new Map();
    for (let i = 1; i + 1 < app.line.length; i++) {
      const p = line[i];
      const nId = [sF.a, sF.b, sT.a, sT.b].concat(ids.length ? (adj.get(ids[ids.length - 1]) || []).map((x) => x[0]) : []).find((n) => { const q = node.get(n); return q && Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05; });
      if (nId === undefined) { fail(`${tag}: route point ${i} is not a street node next to the last one`); break; }
      if (ids.length && !edgeSet.has(`${ids[ids.length - 1]}|${nId}`)) { fail(`${tag}: step ${i} is not a street`); break; }
      ids.push(nId);
    }
    // places within 50 m of the app's line, brute force; ambiguous band 49.5-50.5 m allowed either way
    const appMiddle = new Set(app.list.slice(1, -1).map((x) => x.id));
    const ambiguous = new Set();
    for (const g of groups) {
      if (g.id === pr.from || g.id === pr.to) continue;
      const d = distToLine(xy(g.lat, g.lng), line);
      if (d > 49.5 && d < 50.5) { ambiguous.add(g.id); continue; }
      if ((d <= 50) !== appMiddle.has(g.id)) fail(`${tag}: place ${g.id} at ${d.toFixed(1)} m, app ${appMiddle.has(g.id) ? 'lists' : 'leaves out'} it`);
    }
    const shown = W.filterWalkList(app.list, byId, pr.picked).map((x) => x.id);
    const want = [pr.from, ...[...appMiddle].filter((id) => !pr.picked.length || (byId.get(id).interests || []).some((t) => pr.picked.includes(t))), pr.to];
    if (shown.length !== want.length || !want.every((id) => shown.includes(id))) fail(`${tag}: filtered list differs`);
    const middleShown = shown.length - 2;
    const stories = shown.flatMap((id) => byId.get(id).stories.map((s) => s.id));
    results.push({ ...pr, kind: middleShown ? 'positive' : 'valid-empty', metres: Math.round(app.metres), places: shown, stories, ambiguous: [...ambiguous] });
  }
  fixtures[era] = results;
  const k = (x) => results.filter((r) => r.kind === x).length;
  report.push(`${era}: ${results.length} fixtures: positive ${k('positive')}, valid-empty ${k('valid-empty')}, unjoinable ${k('unjoinable')}, macombs-dam ${results.filter((r) => r.why === 'macombs-dam').length}, suggested ${results.filter((r) => r.why === 'suggested').length}`);
}
report.push(fails ? `FAIL (${fails})` : 'PASS');
fs.writeFileSync(path.join(proofDir, 'p3-fixtures.json'), JSON.stringify(fixtures, null, 1));
fs.writeFileSync(path.join(proofDir, 'p3-report.txt'), report.join('\n') + '\n');
console.log(report.join('\n'));
process.exit(fails ? 1 : 0);
