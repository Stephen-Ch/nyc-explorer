'use strict';
// Plan NYE-1 A1 proofs P3c (corners) and P3f (addresses): typed text vs hand points; P3g: address index integrity.
// Usage: node p3cf-lookup.cjs <work dir>   (exit 1 on failure)
const fs = require('fs'); const path = require('path');
const L = require('./site-src/js/lookup.js');
const work = process.argv[2];
const C = L.prepareCorners(JSON.parse(fs.readFileSync(path.join(work, 'out/corners.v1.json'), 'utf8')));
const Araw = JSON.parse(fs.readFileSync(path.join(work, 'out/addresses.v1.json'), 'utf8'));
const A = L.prepareAddresses(Araw);
let fails = 0; const out = [];
const fail = (m) => { fails++; out.push('FAIL ' + m); };
for (const [file, fn, tol] of [['p3c-corners.json', (t) => L.findCorner(C, t), 40], ['p3f-addresses.json', (t) => L.findAddress(A, t), 40]]) {
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', file), 'utf8'));
  let ok = 0;
  for (const c of fx.cases) {
    const r = fn(c.text);
    const got = r.items.map((i) => `${i.label} ${i.lat.toFixed(5)},${i.lng.toFixed(5)}`).join(' | ');
    if (r.status !== c.expect) { fail(`${file} "${c.text}": expected ${c.expect}, got ${r.status} ${got}`); continue; }
    if (c.expect === 'one') {
      const d = L.metres({ lat: c.lat, lng: c.lng }, r.items[0]);
      if (d > tol) { fail(`${file} "${c.text}": ${d.toFixed(0)} m from hand point (${got})`); continue; }
    }
    ok++;
  }
  out.push(`${file}: ${ok}/${fx.cases.length} pass`);
}
// P3g: address index integrity against the source download
const src = JSON.parse(fs.readFileSync(path.join(work, 'in/addr/manhattan-address-points.json'), 'utf8'));
if (src.length !== Araw.rows.length) fail(`P3g rows: source ${src.length} vs index ${Araw.rows.length}`);
const key = (num, suf, lat, lng) => `${num}|${suf}|${lat.toFixed(6)}|${lng.toFixed(6)}`;
const srcKeys = new Map();
for (const r of src) { const [lng, lat] = r.the_geom.coordinates; const k = key(r.house_number, (r.house_number_suffix || '').toUpperCase(), Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6); srcKeys.set(k, (srcKeys.get(k) || 0) + 1); }
for (const r of Araw.rows) { const k = key(r[0], r[1], r[3], r[4]); const n = srcKeys.get(k); if (!n) fail(`P3g row not in source: ${k}`); else srcKeys.set(k, n - 1); }
const outlineBox = [40.679, 40.882, -74.048, -73.906];
const outside = Araw.rows.filter((r) => r[3] < outlineBox[0] || r[3] > outlineBox[1] || r[4] < outlineBox[2] || r[4] > outlineBox[3]);
if (outside.length) fail(`P3g ${outside.length} points outside Manhattan box`);
const dupe = new Map();
for (const r of Araw.rows) { const k = `${r[0]}${r[1]}|${r[2]}`; dupe.set(k, (dupe.get(k) || 0) + 1); }
const dupes = [...dupe].filter(([, n]) => n > 1);
out.push(`P3g: rows ${Araw.rows.length}; same number+street more than once: ${dupes.length} (shown as choices when more than 40 m apart)`);
out.push(fails ? `FAIL (${fails})` : 'PASS');
console.log(out.join('\n'));
process.exit(fails ? 1 : 0);
