'use strict';
// Plan 61 step 3: pull the 7 street kinds (D10) for Manhattan from Overpass. Runs from Stephen's PC shell
// (Overpass refuses the cloud shell). Writes <out.json> and <out-date.txt>, the date that goes into the attribution.
// Usage: node tools/walk-graph/pull-osm.js <out.json> <out-date.txt>
const fs = require('fs');
const { KINDS } = require('./lib.js');

const ENDPOINT = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'nyc-explorer walk-graph builder (plan 61; github.com/Stephen-Ch/nyc-explorer)';
// Box around the Manhattan outline (OSM relation 8398124); the build clips to the outline itself.
const BBOX = [40.679, -74.048, 40.883, -73.906];

// Same form as plan 41's date file (`date -u`): "Mon Nov 16 15:11:26 UTC 2026".
function attributionDate(d) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  return `${days[d.getUTCDay()]} ${months[d.getUTCMonth()]} ${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
    + `:${p(d.getUTCSeconds())} UTC ${d.getUTCFullYear()}`;
}

function overpassQuery() {
  const kinds = [...KINDS].sort().join('|');
  return `[out:json][timeout:180];\nway["highway"~"^(${kinds})$"](${BBOX.join(',')});\n(._;>;);\nout body;\n`;
}

async function main() {
  const [outPath, datePath] = process.argv.slice(2);
  if (!outPath || !datePath) {
    console.error('Usage: node tools/walk-graph/pull-osm.js <out.json> <out-date.txt>');
    process.exit(2);
  }
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(overpassQuery())}`,
  });
  if (!res.ok) throw new Error(`Overpass answered ${res.status}: stop and ask (plan 61 stop conditions)`);
  const text = await res.text();
  const json = JSON.parse(text);
  const ways = json.elements.filter((e) => e.type === 'way').length;
  const nodes = json.elements.filter((e) => e.type === 'node').length;
  // A timed-out query can still answer 200 with a `remark` and only part of the streets: never save that.
  if (json.remark) throw new Error(`Overpass remark (partial answer, not saved): ${String(json.remark).slice(0, 200)}`);
  if (!ways || !nodes) throw new Error('Overpass returned no streets: stop and ask');
  fs.writeFileSync(outPath, text);
  fs.writeFileSync(datePath, `${attributionDate(new Date())}\n`);
  console.log(`ways ${ways}, nodes ${nodes}, OSM base ${(json.osm3s && json.osm3s.timestamp_osm_base) || '?'}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { ENDPOINT, USER_AGENT, BBOX, overpassQuery, attributionDate };
