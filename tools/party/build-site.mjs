// Plan NYE-1 step 2: build the static party site from an explicit file list. Nothing else goes in.
// Usage: node build-site.mjs <work dir>   -> <work>/site/ and <work>/site.zip (+ sha256)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { A2_EDITS } from './a2-card-patch.mjs';
import { PANEL_EDITS } from './stories-panel-patch.mjs';
import { WORDING_EDITS } from './wording-patch.mjs';
import { applyPlaceDates, unusedPlaceDates, STORIES_DATE_EDITS, ROUTE_DATE_EDITS } from './dates/place-dates.mjs';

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

// Amendment A5: interest tags for untagged places in the demo area (tools/party/a5/party-tags.json, approved by
// Stephen Dec 21). JSON step after A2/A4: each place id + year must be found exactly once; tags are only added.
const A5 = JSON.parse(fs.readFileSync(path.join(here, 'a5', 'party-tags.json'), 'utf8')).tags;
// Amendment A7: BOX-2 corner stories (tools/party/a7/box2-add.json, made by a7/convert.py), appended after A5 tags.
// Five Ws hook rule: replaced hooks and dropped stories (tools/party/five-ws/hooks.json). Each id must be found exactly once.
const FW = JSON.parse(fs.readFileSync(path.join(here, 'five-ws', 'hooks.json'), 'utf8'));
const fwSeen = new Map();
// Overnight rec 5 (Dec 22, needs Stephen's yes): fact-checked fixes to 5 odd story texts; replaces hook/text/source label
const STORYFIX = JSON.parse(fs.readFileSync(new URL('./storyfix/overnight-fixes.json', import.meta.url), 'utf8'));
const storyfixSeen = new Set();
function applyStoryfix(d) {
  for (const g of d.groups) for (const s of g.stories) {
    const f = STORYFIX[s.id]; if (!f) continue;
    if (f.hook) { s.hook = f.hook; delete s.short_hook; }
    if (f.text) s.text = f.text;
    if (f.append) s.text = `${s.text} ${f.append}`;
    if (f.source_label) { s.source_label = f.source_label; s.source = f.source_label; }
    storyfixSeen.add(s.id);
  }
}
// Place names with a leftover research note (code health panel, Dec 22). Each must be found exactly once.
const NAMEFIX = JSON.parse(fs.readFileSync(path.join(here, 'storyfix', 'name-fixes.json'), 'utf8'));
function applyNamefix(d, era) {
  for (const f of NAMEFIX.filter((x) => x.era === era)) {
    const hits = d.groups.filter((g) => g.id === f.id && g.name === f.from);
    if (hits.length !== 1) die(`Name fix: ${era} ${f.id} found ${hits.length} times`);
    hits[0].name = f.to;
  }
}
// Story polish round 1 (Stephen "Yes, use all 132", Dec 23 06:15Z; polish/round1.json md5 22854ada): applied LAST;
// old_hook/old_text must equal what the build would otherwise ship, or the build stops.
const POLISH = Object.assign({}, ...['round1.json', 'round2.json'].map((f) => JSON.parse(fs.readFileSync(new URL('./polish/' + f, import.meta.url), 'utf8')))); // round 2: Stephen "Yes, use all 137" Dec 23 06:15Z, md5 25c85797
const polishSeen = new Set();
function applyPolish(d) {
  for (const g of d.groups) for (const s of g.stories) {
    const f = POLISH[s.id]; if (!f) continue;
    if (f.hook !== null) { if (s.hook !== f.old_hook) die(`Polish: ${s.id} hook drifted`); s.hook = f.hook; delete s.short_hook; }
    if (f.text !== null) { if ((s.text || '') !== (f.old_text || '')) die(`Polish: ${s.id} text drifted`); s.text = f.text; }
    polishSeen.add(s.id);
  }
}
// Fact re-check fixes (16; Stephen "Yes, all 16" Dec 23 6:00am ET; plans/fact-recheck/fixes-approved.json md5 f966ed7e): applied after polish,
// old values must equal the b15 wording.
const FACTFIX = JSON.parse(fs.readFileSync(new URL('./polish/factfix.json', import.meta.url), 'utf8'));
const factSeen = new Set();
function applyFactfix(d) {
  for (const g of d.groups) for (const s of g.stories) {
    const f = FACTFIX[s.id]; if (!f) continue;
    if (f.hook !== null) { if (s.hook !== f.old_hook) die(`Factfix: ${s.id} hook drifted`); s.hook = f.hook; delete s.short_hook; }
    if (f.text !== null) { if ((s.text || '') !== (f.old_text || '')) die(`Factfix: ${s.id} text drifted`); s.text = f.text; }
    factSeen.add(s.id);
  }
}
// b18 small fixes (Stephen "Yes, all 10" Dec 23 12:48Z): exact phrase swaps, each must match once.
const B18F = JSON.parse(fs.readFileSync(new URL('./polish/b18-fixes.json', import.meta.url), 'utf8'));
const B18 = B18F.fixes; const B18DROP = B18F.drop || []; const b18Dropped = new Map(); // b19: dropped stories (wrong place)
const b18Seen = new Map();
function applyB18(d) {
  for (const g of d.groups) g.stories = g.stories.filter((st) => { if (B18DROP.includes(st.id)) { b18Dropped.set(st.id, (b18Dropped.get(st.id) || 0) + 1); return false; } return true; });
  d.groups = d.groups.filter((g) => g.stories.length);
  for (const g of d.groups) for (const s of g.stories) for (const [i, f] of B18.entries()) {
    if (f.id !== s.id) continue;
    const v = s[f.where] || '';
    if (f.old === '') { if (v !== '') die(`b18: ${f.id} ${f.where} expected empty`); s[f.where] = f.new; b18Seen.set(i, (b18Seen.get(i) || 0) + 1); continue; } // b26: fill an empty field
    if (v.split(f.old).length !== 2) die(`b18: ${f.id} ${f.where} phrase found ${v.split(f.old).length - 1} times`);
    s[f.where] = v.replace(f.old, () => f.new); if (f.where === 'hook') delete s.short_hook;
    b18Seen.set(i, (b18Seen.get(i) || 0) + 1);
  }
}
function applyFiveWs(d) {
  for (const g of d.groups) {
    g.stories = g.stories.filter((st) => { if (FW.drop.includes(st.id)) { fwSeen.set(st.id, (fwSeen.get(st.id) || 0) + 1); return false; } return true; });
    for (const st of g.stories) if (FW.replace[st.id]) { st.hook = FW.replace[st.id]; delete st.short_hook; fwSeen.set(st.id, (fwSeen.get(st.id) || 0) + 1); }
  }
  d.groups = d.groups.filter((g) => g.stories.length);
}
// Sizzle: approved extra stories on existing pins (tools/party/sizzle/stories-add.json). Each place must exist once.
const SZ = [path.join(here, 'sizzle', 'stories-add.json'), path.join(here, 'best12', 'best12-stories-add.json')].flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).stories); // best12 added Dec 23
const A7 = ['a7/box2-add.json', 'a7/box2r2-add.json', 'best12/best12-groups-add.json'].flatMap((f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8')).groups); // round 2 added Dec 22
const datesSeen = new Set();
function withTags(era) {
  const raw = fs.readFileSync(path.join(work, 'out-a2', `stories.${era}.v1.json`), 'utf8');
  const d = JSON.parse(raw);
  for (const t of A5.filter((x) => x.year === era)) {
    const hits = d.groups.filter((g) => g.id === t.id);
    if (hits.length !== 1) die(`A5 tags: ${era} ${t.id} found ${hits.length} times`);
    const have = new Set(hits[0].interests || []);
    t.tags.forEach((tag) => have.add(tag));
    hits[0].interests = [...have];
  }
  for (const g of A7.filter((x) => x.era === era)) {
    if (d.groups.some((x) => x.id === g.id)) die(`A7: ${era} ${g.id} already exists`);
    const { era: _e, ...rest } = g;
    d.groups.push(rest);
  }
  A7.forEach((g) => { if (!['1852', '1877', '1902'].includes(g.era)) die(`A7: bad era ${g.era}`); }); // best12 adds 1877 pins
  for (const e of SZ.filter((x) => x.era === era)) {
    const hits = d.groups.filter((g) => g.id === e.place_id);
    if (hits.length !== 1) die(`Sizzle: ${era} ${e.place_id} found ${hits.length} times`);
    if (d.groups.some((g) => g.stories.some((st) => st.id === e.story.id))) die(`Sizzle: ${e.story.id} already exists`);
    hits[0].stories.push(e.story);
  }
  applyFiveWs(d);
  applyStoryfix(d);
  applyPolish(d);
  applyFactfix(d);
  applyB18(d);
  applyNamefix(d, era);
  applyPlaceDates(d, datesSeen); // after the name fixes; adds fields only
  return JSON.stringify(d, null, 2) + (raw.endsWith('\n') ? '\n' : '');
}

// [served path, producer]
const FILES = [
  ['index.html', () => fs.readFileSync(path.join(src, 'index.html'))],
  ['404.html', () => fs.readFileSync(path.join(src, '404.html'))],
  ['credits.html', () => fs.readFileSync(path.join(src, 'credits.html'))],
  ['_headers', () => fs.readFileSync(path.join(src, '_headers'))],
  ['party.css', () => fs.readFileSync(path.join(src, 'party.css'))],
  ['js/party-home.js', () => fs.readFileSync(path.join(src, 'party-home.js'))],
  ['js/street-norm.js', () => fs.readFileSync(path.join(src, 'js', 'street-norm.js'))],
  ['js/lookup.js', () => fs.readFileSync(path.join(src, 'js', 'lookup.js'))],
  ['js/party-route.js', () => patch(fs.readFileSync(path.join(src, 'js', 'party-route.js'), 'utf8'), ROUTE_DATE_EDITS, 'party-route.js')],
  ['js/party-walk.js', () => fs.readFileSync(path.join(src, 'js', 'party-walk.js'))],
  ['js/walk-core.js', () => fs.readFileSync(path.join(appJs, 'walk-core.js'))],
  ['js/stories.js', () => patch(fs.readFileSync(path.join(appJs, 'stories.js'), 'utf8'), [
    ['let keptIds = null;', 'let keptIds = new Set(); // party: no story pins until a route is made'],
    ['    keptIds = null;\n', '    keptIds = new Set();\n'],
    ['keptIds = Array.isArray(ids) ? new Set(ids) : null;', 'keptIds = new Set(Array.isArray(ids) ? ids : []);'],
    ["walkScript.src = '/js/walk.js';", "walkScript.src = '/js/party-walk.js'; // party: amendment A1 route maker"],
    ...A2_EDITS,
    ...PANEL_EDITS,
    ...STORIES_DATE_EDITS,
    ...WORDING_EDITS,
  ], 'stories.js')],
  ['vendor/leaflet/leaflet.js', () => patch(fs.readFileSync(path.join(leaflet, 'dist', 'leaflet.js'), 'utf8'),
    [['//# sourceMappingURL=leaflet.js.map', '']], 'leaflet.js')],
  ['vendor/leaflet/leaflet.css', () => fs.readFileSync(path.join(leaflet, 'dist', 'leaflet.css'))],
  ['vendor/leaflet/LICENSE.txt', () => fs.readFileSync(path.join(leaflet, 'LICENSE'))],
  ...['marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png', 'layers.png', 'layers-2x.png'].map((f) =>
    [`vendor/leaflet/images/${f}`, () => fs.readFileSync(path.join(leaflet, 'dist', 'images', f))]),
  ['content/stories.v1.json', () => withTags('1877')],
  ['content/stories.1852.v1.json', () => withTags('1852')],
  ['content/stories.1902.v1.json', () => withTags('1902')],
  ['content/walk-graph.v1.json', () => fs.readFileSync(path.join(work, 'out', 'walk-graph.v1.json'))],
  ['content/corners.v1.json', () => fs.readFileSync(path.join(work, 'out', 'corners.v1.json'))],
  ['content/addresses.v1.json', () => fs.readFileSync(path.join(work, 'out', 'addresses.v1.json'))],
  ['content/manhattan-outline.json', () => fs.readFileSync(path.join(repo, 'tools', 'walk-graph', 'manhattan-outline.geojson'))],
];
// Amendment A2: clippings named in <work>/out-a2/clips/ (only files referenced by a story are copied).
const clipRefs = new Set();
for (const e of ['1852', '1877', '1902']) {
  for (const g of JSON.parse(fs.readFileSync(path.join(work, 'out-a2', `stories.${e}.v1.json`), 'utf8')).groups) {
    for (const s of g.stories) if (s.clip && !FW.drop.includes(s.id) && !B18DROP.includes(s.id)) clipRefs.add(s.clip); // dropped stories (Five Ws) ship no clip
  }
}
for (const rel of [...clipRefs].sort()) FILES.push([rel, () => fs.readFileSync(path.join(work, 'out-a2', rel))]);

const list = [];
for (const [rel, make] of FILES) {
  const dest = path.join(site, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const data = make();
  fs.writeFileSync(dest, data);
  list.push(`${crypto.createHash('sha256').update(data).digest('hex')}  ${rel}`);
}
for (const id of [...Object.keys(FW.replace), ...FW.drop]) if (fwSeen.get(id) !== 1) die(`Five Ws: ${id} found ${fwSeen.get(id) || 0} times`);
B18DROP.forEach((id) => { if (b18Dropped.get(id) !== 1) die(`b19 drop: ${id} found ${b18Dropped.get(id) || 0} times`); });
B18.forEach((f, i) => { if (b18Seen.get(i) !== 1) die(`b18: ${f.id} ${f.where} applied ${b18Seen.get(i) || 0} times`); });
for (const id of Object.keys(FACTFIX)) if (!factSeen.has(id)) die(`Factfix: ${id} not found`);
for (const id of Object.keys(POLISH)) if (!polishSeen.has(id)) die(`Polish: ${id} not found`);
for (const id of Object.keys(STORYFIX)) if (!storyfixSeen.has(id)) die(`Story fix: ${id} not found`);
if (unusedPlaceDates(datesSeen).length) die(`Place dates: not on the map: ${unusedPlaceDates(datesSeen).join(', ')}`);
fs.writeFileSync(path.join(work, 'site-files.txt'), list.join('\n') + '\n');
const zip = path.join(work, 'site.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-q', '-X', '-r', zip, '.'], { cwd: site });
const zsha = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
console.log(`built ${FILES.length} files -> ${site}; zip ${fs.statSync(zip).size} bytes sha256 ${zsha}`);
