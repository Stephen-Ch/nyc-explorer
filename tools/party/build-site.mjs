// Plan NYE-1 step 2: build the static party site from an explicit file list. Nothing else goes in.
// Usage: node build-site.mjs <work dir>   -> <work>/site/ and <work>/site.zip (+ sha256)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..');
const work = process.argv[2];
if (!work) { console.error('usage: node build-site.mjs <work dir>'); process.exit(2); }
const site = path.join(work, 'site');
fs.rmSync(site, { recursive: true, force: true });
const appJs = path.join(repo, 'apps', 'web-mvc', 'wwwroot', 'js');
const src = path.join(here, 'site-src');
const leaflet = path.join(work, 'vendor', 'x', 'package');
const die = (m) => { console.error('STOP: ' + m); process.exit(1); };

function patch(text, edits, name) {
  for (const [from, to, count = 1] of edits) {
    const n = text.split(from).length - 1;
    if (n !== count) die(`${name}: expected ${count} of ${JSON.stringify(from)}, found ${n}`);
    text = text.split(from).join(to);
  }
  return text;
}

const suggested = JSON.parse(fs.readFileSync(path.join(work, 'proof', 'suggested.json'), 'utf8'));
const tryPairs = Object.fromEntries(Object.entries(suggested).map(([era, list]) => [era,
  list.map((p) => ({ from: p.from, to: p.to, fromName: p.names[0], toName: p.names[p.names.length - 1] }))]));

// [served path, producer]
const FILES = [
  ['index.html', () => fs.readFileSync(path.join(src, 'index.html'))],
  ['404.html', () => fs.readFileSync(path.join(src, '404.html'))],
  ['credits.html', () => fs.readFileSync(path.join(src, 'credits.html'))],
  ['_headers', () => fs.readFileSync(path.join(src, '_headers'))],
  ['party.css', () => fs.readFileSync(path.join(src, 'party.css'))],
  ['js/party-home.js', () => patch(fs.readFileSync(path.join(src, 'party-home.js'), 'utf8'),
    [['__SUGGESTED__', JSON.stringify(tryPairs)]], 'party-home.js')],
  ['js/walk-core.js', () => fs.readFileSync(path.join(appJs, 'walk-core.js'))],
  ['js/stories.js', () => patch(fs.readFileSync(path.join(appJs, 'stories.js'), 'utf8'), [
    ['let keptIds = null;', 'let keptIds = new Set(); // party: no story pins until a route is made'],
    ['    keptIds = null;\n', '    keptIds = new Set();\n'],
    ['keptIds = Array.isArray(ids) ? new Set(ids) : null;', 'keptIds = new Set(Array.isArray(ids) ? ids : []);'],
  ], 'stories.js')],
  ['js/walk.js', () => patch(fs.readFileSync(path.join(appJs, 'walk.js'), 'utf8'), [
    ['title.textContent = `Walk in ${window.__nycGetEra()}`;', 'title.textContent = `Make a route in ${window.__nycGetEra()}`;'],
    ["showAllButton.textContent = 'Show all places';", "showAllButton.textContent = 'Clear route';"],
    ['places on this walk`', 'places on this route`'],
    ["'No walk found between these places.'", "'No route found between these places.'"],
    ["'Walks are not available right now.'", "'Routes are not available right now.'", 3],
    ['    drawWalk(plan.line);\n', '    drawWalk(plan.line);\n'
      + '    // party: fit the line and every place pin on it (P4: a short route left its From pin off screen), then show the map\n'
      + '    const fitBox = walkLine.getBounds();\n'
      + '    plan.list.forEach((item) => { const g = groups.find((x) => x.id === item.id); if (g) fitBox.extend([g.lat, g.lng]); });\n'
      + '    map.fitBounds(fitBox, { padding: [32, 32], maxZoom: 17 });\n'
      + "    document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });\n"],
  ], 'walk.js')],
  ['vendor/leaflet/leaflet.js', () => patch(fs.readFileSync(path.join(leaflet, 'dist', 'leaflet.js'), 'utf8'),
    [['//# sourceMappingURL=leaflet.js.map', '']], 'leaflet.js')],
  ['vendor/leaflet/leaflet.css', () => fs.readFileSync(path.join(leaflet, 'dist', 'leaflet.css'))],
  ['vendor/leaflet/LICENSE.txt', () => fs.readFileSync(path.join(leaflet, 'LICENSE'))],
  ...['marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png', 'layers.png', 'layers-2x.png'].map((f) =>
    [`vendor/leaflet/images/${f}`, () => fs.readFileSync(path.join(leaflet, 'dist', 'images', f))]),
  ['content/stories.v1.json', () => fs.readFileSync(path.join(work, 'out', 'stories.1877.v1.json'))],
  ['content/stories.1852.v1.json', () => fs.readFileSync(path.join(work, 'out', 'stories.1852.v1.json'))],
  ['content/stories.1902.v1.json', () => fs.readFileSync(path.join(work, 'out', 'stories.1902.v1.json'))],
  ['content/walk-graph.v1.json', () => fs.readFileSync(path.join(work, 'out', 'walk-graph.v1.json'))],
];

const list = [];
for (const [rel, make] of FILES) {
  const dest = path.join(site, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const data = make();
  fs.writeFileSync(dest, data);
  list.push(`${crypto.createHash('sha256').update(data).digest('hex')}  ${rel}`);
}
fs.writeFileSync(path.join(work, 'site-files.txt'), list.join('\n') + '\n');
const zip = path.join(work, 'site.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-X', '-r', zip, '.'], { cwd: site });
const zsha = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
console.log(`built ${FILES.length} files -> ${site}; zip ${fs.statSync(zip).size} bytes sha256 ${zsha}`);
