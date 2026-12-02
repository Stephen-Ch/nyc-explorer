'use strict';
// Plan 41 slice 1b step 1: writes content/walk-graph.v1.json (plan 61 step 4: and walk-graph.v1.json.gz).
// Usage: node tools/walk-graph/build.js <osm-streets.json> <osm-download-date.txt> <stories.v1.json> <out.json>
//          [--outline tools/walk-graph/manhattan-outline.geojson] [--allow tools/walk-graph/far-places.csv]
// Plan 61 step 3: with --outline the map covers the outline (all of Manhattan) instead of plan 41's launch box;
// bridges are dropped; places on the --allow list may be farther than 150 m and are walked to from their approach point.
const fs = require('fs');
const lib = require('./lib.js');

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const v = args[i + 1];
  args.splice(i, 2);
  if (!v) { console.error(`${name} needs a file`); process.exit(2); }
  return v;
};
const outlinePath = flag('--outline');
const allowPath = flag('--allow');
const [osmPath, datePath, storiesPath, outPath] = args;
if (!osmPath || !datePath || !storiesPath || !outPath) {
  console.error('Usage: node tools/walk-graph/build.js <osm-streets.json> <osm-download-date.txt> <stories.v1.json> <out.json>'
    + ' [--outline <geojson>] [--allow <far-places.csv>]');
  process.exit(2);
}

const osm = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const downloadDate = fs.readFileSync(datePath, 'utf8').trim();
const stories = JSON.parse(fs.readFileSync(storiesPath, 'utf8'));
const outline = outlinePath ? JSON.parse(fs.readFileSync(outlinePath, 'utf8')) : null;
const allow = allowPath ? lib.parseAllowList(fs.readFileSync(allowPath, 'utf8')) : [];
const graph = lib.buildGraph(osm, outline ? { outline } : { box: lib.DEFAULT_BOX });
const { rows, worst, approaches, unusedAllow } = lib.checkPlaces(graph, stories.groups, lib.MAX_PLACE_M, allow);

// A misspelled or stale entry would ship without its approach point: stop before writing anything.
if (unusedAllow.length) {
  console.error(`STOP: allow-list entries with no place in the stories file: ${unusedAllow.join(', ')}`);
  process.exit(1);
}
lib.writeWalkFiles(outPath, lib.toOutput(graph, downloadDate, approaches));
console.log(`area ${outline ? `outline ${outlinePath}` : 'launch box'}`);
console.log(`nodes ${graph.nodes.length}, edges ${graph.edges.length}`);
console.log(`dropped pieces ${graph.dropped.pieces} (${graph.dropped.nodes} nodes)`);
graph.dropped.list.forEach((d, i) => {
  const w = graph.dropped.where[i];
  console.log(`  dropped piece: ${d.size} nodes, e.g. node ${d.sampleNodeId} at ${w.lat},${w.lng} (${w.street})`
    + `${d.size > 20 ? '  <-- over 20 nodes: explain or fix' : ''}`);
});
console.log(`dropped bridges ${graph.bridges.reduce((n, b) => n + b.ways, 0)} ways`);
for (const b of graph.bridges) console.log(`  bridge: ${b.name} (${b.ways} ways: ${b.wayIds.join(' ')})`);
console.log(`places ${rows.length}, worst (not on the allow-list) ${worst ? `${worst.id} ${Math.round(worst.m)} m` : 'none'}`);
for (const r of rows.sort((a, b) => b.m - a.m)) {
  console.log(`  ${Math.round(r.m)} m  ${r.id}${r.allowed ? `  (allow-list; approach point ${Math.round(r.approachM)} m from a street)` : ''}`);
}
console.log(`approach points in the walk file ${approaches.length}`);

