'use strict';
// Plan NYE-1 amendment A1: build the phone's own corner and address lists (nothing typed leaves the phone).
// Corners: street-map nodes where two named streets meet (OSM download the street map was built from), plus a short
// hand-checked exception list. Addresses: NYC Open Data AddressPoint (uf93-f8nk), Manhattan rows.
// Usage: node build-lookup.cjs <work dir>  -> <work>/out/corners.v1.json, <work>/out/addresses.v1.json
const fs = require('fs');
const path = require('path');
const S = require('./site-src/js/street-norm.js');
const work = process.argv[2];
const out = path.join(work, 'out');
const osm = JSON.parse(fs.readFileSync(path.join(work, 'in/pc/plan61/step3/trial/osm-manhattan.json'), 'utf8'));
const graph = JSON.parse(fs.readFileSync(path.join(out, 'walk-graph.v1.json'), 'utf8'));
const graphNodes = new Map(graph.nodes.map((n) => [n[0], [n[1], n[2]]]));

const TYPE_WORD = { ST: 'St', AVE: 'Ave', PL: 'Pl', BLVD: 'Blvd', RD: 'Rd', DR: 'Dr', LN: 'Ln', SQ: 'Sq', TER: 'Ter',
  PKWY: 'Pkwy', PLZ: 'Plaza', SLIP: 'Slip', ALY: 'Alley', CT: 'Ct', WAY: 'Way', HWY: 'Hwy', CIR: 'Cir', ROW: 'Row',
  WALK: 'Walk', LOOP: 'Loop', EXPY: 'Expy' };
const ord = (n) => { const v = Number(n); const s = (v % 100 >= 11 && v % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[v % 10] || 'th'); return `${n}${s}`; };
const title = (w) => w.split(' ').map((x) => (x.length <= 2 && /^[A-Z]+$/.test(x) && x !== 'OF' ? x : x[0] + x.slice(1).toLowerCase())).join(' ');
function display(st) {
  const base = /^\d+$/.test(st.base) ? ord(st.base) : title(st.base);
  if (st.type === 'AVE' && /^[A-Z]$/.test(st.base)) return `Avenue ${st.base}`;
  return [st.dir && st.dir !== 'S' && st.dir !== 'N' ? st.dir : '', base, TYPE_WORD[st.type] || '', st.dir === 'S' || st.dir === 'N' ? st.dir : ''].filter(Boolean).join(' ');
}
function streetTable() {
  const keys = new Map(); const list = [];
  return { list, idx(st) { const k = `${st.base}|${st.type}|${st.dir}`; if (!keys.has(k)) { keys.set(k, list.length); list.push([display(st), st.base, st.type, st.dir]); } return keys.get(k); } };
}

// ---- corners
const T = streetTable();
const atNode = new Map();
let namedWays = 0;
for (const e of osm.elements) {
  if (e.type !== 'way' || !e.tags || !e.tags.highway || !e.tags.name) continue;
  const st = S.readStreet(e.tags.name);
  if (!st) continue;
  namedWays++;
  for (const n of e.nodes) {
    if (!graphNodes.has(n)) continue;
    if (!atNode.has(n)) atNode.set(n, new Set());
    atNode.get(n).add(`${st.base}|${st.type}|${st.dir}`);
    T.idx(st);
  }
}
const corners = [];
for (const [n, keys] of atNode) {
  if (keys.size < 2) continue;
  const [lat, lng] = graphNodes.get(n);
  corners.push([lat, lng, [...keys].map((k) => { const [base, type, dir] = k.split('|'); return T.idx({ base, type, dir }); }).sort((a, b) => a - b)]);
}
// Hand-checked exceptions: two streets that meet with no shared street-map node (plan A1 B4 fix).
const EXCEPTIONS = JSON.parse(fs.readFileSync(path.join(__dirname, 'corner-exceptions.json'), 'utf8'));
for (const x of EXCEPTIONS) {
  const ids = x.streets.map((name) => T.idx(S.readStreet(name)));
  corners.push([x.lat, x.lng, ids, 1]);
}
fs.writeFileSync(path.join(out, 'corners.v1.json'), JSON.stringify({ version: 1,
  attribution: 'Street corners from OpenStreetMap data, (c) OpenStreetMap contributors (ODbL).', streets: T.list, corners }));
console.log(`corners: named highway ways ${namedWays}, streets ${T.list.length}, corner nodes ${corners.length - EXCEPTIONS.length}, exceptions ${EXCEPTIONS.length}`);

// ---- addresses
const A = streetTable();
const src = JSON.parse(fs.readFileSync(path.join(work, 'in/addr/manhattan-address-points.json'), 'utf8'));
const rows = [];
let skipped = 0;
for (const r of src) {
  const st = S.readStreet(r.full_street_name);
  if (!st || !r.the_geom || !r.house_number) { skipped++; continue; }
  const [lng, lat] = r.the_geom.coordinates;
  rows.push([r.house_number, (r.house_number_suffix || '').toUpperCase(), A.idx(st), Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6]);
}
rows.sort((a, b) => a[2] - b[2] || parseInt(a[0], 10) - parseInt(b[0], 10) || a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
fs.writeFileSync(path.join(out, 'addresses.v1.json'), JSON.stringify({ version: 1,
  attribution: 'Addresses: NYC Open Data, AddressPoint (NYC Office of Technology and Innovation).', streets: A.list, rows }));
console.log(`addresses: source ${src.length}, kept ${rows.length}, skipped ${skipped}, streets ${A.list.length}`);
