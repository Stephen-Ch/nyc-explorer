'use strict';
// Plan NYE-1: pick 4 "Try this route" pairs per era: no interest picked, 4+ places on the route, 0.8-2.5 km, most stories,
// no place reused within an era. Usage: node pick-suggested.cjs <work dir>  -> <work>/proof/suggested.json
const fs = require('fs'); const path = require('path');
const work = process.argv[2];
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const g = W.prepareGraph(JSON.parse(fs.readFileSync(path.join(work, 'out', 'walk-graph.v1.json'), 'utf8')));
const out = {};
for (const era of ['1852', '1877', '1902']) {
  const groups = JSON.parse(fs.readFileSync(path.join(work, 'out', `stories.${era}.v1.json`), 'utf8')).groups;
  const byId = new Map(groups.map((x) => [x.id, x]));
  const cands = [];
  for (const a of groups) for (const b of groups) {
    if (a.id >= b.id) continue;
    const r = W.planWalk(g, groups, a.id, b.id);
    if (!r.ok || r.list.length < 4 || r.metres < 800 || r.metres > 2500) continue;
    cands.push({ from: a.id, to: b.id, picked: [], n: r.list.length, m: Math.round(r.metres), s: r.list.reduce((t, x) => t + byId.get(x.id).stories.length, 0), names: r.list.map((x) => x.name) });
  }
  cands.sort((x, y) => y.s - x.s || y.n - x.n);
  const used = new Set(); const pick = [];
  for (const c of cands) {
    if (pick.length === 4) break;
    if (used.has(c.from) || used.has(c.to)) continue;
    pick.push(c); used.add(c.from); used.add(c.to);
  }
  out[era] = pick;
  console.log(`${era}: ${cands.length} candidates`);
  for (const p of pick) console.log(`  ${p.names[0]} -> ${p.names[p.names.length - 1]}: ${p.m} m, ${p.n} places, ${p.s} stories`);
}
fs.writeFileSync(path.join(work, 'proof', 'suggested.json'), JSON.stringify(out, null, 1));
