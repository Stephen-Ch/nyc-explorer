'use strict';
// Plan 61 step 4: compares today's walks on the real file with tests/fixtures/walk/real-pairs-before.json (walk-core at
// f6abd94, before the heap) and lists every pair whose line or place list changed, with old and new place lists.
// Usage: node tools/walk-graph/compare-pairs.js   (prints a plain report; exit 1 if any length moved more than 1 m)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..', '..');
const W = require(path.join(root, 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const before = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'walk', 'real-pairs-before.json'), 'utf8'));
const graph = W.prepareGraph(JSON.parse(fs.readFileSync(path.join(root, 'content', 'walk-graph.v1.json'), 'utf8')));
const groups = JSON.parse(fs.readFileSync(path.join(root, 'content', 'stories.v1.json'), 'utf8')).groups;
const name = (i) => (groups.find((g) => g.id === before.ids[i]) || {}).name || before.ids[i];

let lineChanged = 0;
let listChanged = 0;
let worst = 0;
const rows = [];
const t0 = Date.now();
for (const [fi, ti, metres, line, list] of before.pairs) {
  const r = W.planWalk(graph, groups, before.ids[fi], before.ids[ti]);
  const hash = crypto.createHash('sha256').update(JSON.stringify(r.line)).digest('hex').slice(0, 16);
  const nowList = r.list.map((p) => before.ids.indexOf(p.id)).join(' ');
  worst = Math.max(worst, Math.abs(r.metres - metres));
  if (hash !== line) lineChanged += 1;
  if (nowList !== list) {
    listChanged += 1;
    rows.push(`${name(fi)} -> ${name(ti)} (${Math.round(r.metres)} m)\n  old: ${list.split(' ').map(Number).map(name).join(', ')}`
      + `\n  new: ${nowList.split(' ').map(Number).map(name).join(', ')}`);
  }
}
console.log(`pairs ${before.pairs.length}, ${Date.now() - t0} ms; line changed ${lineChanged}; place list changed ${listChanged}; `
  + `largest length change ${worst.toFixed(3)} m`);
for (const r of rows) console.log(r);
process.exit(worst > 1 ? 1 : 0);
