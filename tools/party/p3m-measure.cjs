'use strict';
// Plan NYE-1 A5 P3m: 150 seeded random routes inside DEMO_AREA per year, as the app runs them (built story files,
// groups filtered by inArea). Prints empty-route share and story places per block (80 m). Usage: node p3m-measure.cjs <work>
const fs = require('fs'); const path = require('path');
const work = process.argv[2];
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const R = require('./site-src/js/party-route.js');
const G = W.prepareGraph(JSON.parse(fs.readFileSync(path.join(work, 'out', 'walk-graph.v1.json'), 'utf8')));
const O = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'walk-graph', 'manhattan-outline.geojson'), 'utf8'));
let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const la = R.DEMO_AREA.map((p) => p[0]); const ln = R.DEMO_AREA.map((p) => p[1]);
const pt = () => { for (;;) { const a = Math.min(...la) + rnd() * (Math.max(...la) - Math.min(...la)); const b = Math.min(...ln) + rnd() * (Math.max(...ln) - Math.min(...ln)); if (R.checkPoint(W, G, O, a, b).ok) return { kind: 'point', lat: a, lng: b }; } };
const pairs = []; while (pairs.length < 150) pairs.push([pt(), pt()]);
for (const [era, f] of [['1852', 'stories.1852.v1.json'], ['1877', 'stories.v1.json'], ['1902', 'stories.1902.v1.json']]) {
  const g = JSON.parse(fs.readFileSync(path.join(work, 'site', 'content', f), 'utf8')).groups.filter((x) => R.inArea(x.lat, x.lng));
  let zero = 0; let noInt = 0; const per = []; let longest = 0;
  for (const [a, b] of pairs) { const r = R.plan(W, G, g, a, b, []); if (!r.ok || r.metres < 300) continue; const n = r.storyPlaceIds.length; longest = Math.max(longest, n); per.push(n / (r.metres / 80)); if (!n) zero++; else if (!Object.keys(r.interestCounts).length) noInt++; }
  per.sort((x, y) => x - y);
  console.log(`${era}: routes ${per.length}, empty ${Math.round(100 * zero / per.length)}%, stories but no interests ${noInt}, places/block avg ${(per.reduce((x, y) => x + y, 0) / per.length).toFixed(2)}, worst 10% ${per[Math.floor(per.length * 0.1)].toFixed(2)}, longest list ${longest} places`);
}
