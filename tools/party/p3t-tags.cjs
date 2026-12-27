'use strict';
// Plan NYE-1 A5 proof P3t, run on the BUILT site files: every party place inside DEMO_AREA has 1+ interests
// (except the approved exceptions; A7 corner groups checked against a7/box2-add.json), every tag is an app slug, and tags were only added (built vs out-a2).
// Usage: node p3t-tags.cjs <work dir>
const fs = require('fs'); const path = require('path');
const work = process.argv[2];
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const R = require('./site-src/js/party-route.js');
const EXCEPT = new Set(['1852|spingler-institute-union-square']); // no tag fits its shipped hook (checker, Dec 20)
const files = { 1852: 'stories.1852.v1.json', 1877: 'stories.v1.json', 1902: 'stories.1902.v1.json' };
const fails = []; const report = [];
for (const [era, f] of Object.entries(files)) {
  const built = JSON.parse(fs.readFileSync(path.join(work, 'site', 'content', f), 'utf8')).groups;
  const before = new Map(JSON.parse(fs.readFileSync(path.join(work, 'out-a2', `stories.${era}.v1.json`), 'utf8')).groups.map((g) => [g.id, g]));
  // A7: the corner groups must equal tools/party/a7/box2-add.json exactly (tags included).
  for (const g of ['a7/box2-add.json', 'a7/box2r2-add.json', 'best12/best12-groups-add.json'].flatMap((f) => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')).groups).filter((x) => x.era === era)) { const { era: _e, ...rest } = g; before.set(g.id, rest); }
  // Sizzle: extra stories on existing pins (tools/party/sizzle/stories-add.json), added before the hook swaps, as in the build.
  for (const e of [path.join(__dirname, 'sizzle', 'stories-add.json'), path.join(__dirname, 'best12', 'best12-stories-add.json')].flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).stories).filter((x) => x.era === era)) { const b = before.get(e.place_id); if (b) b.stories = [...b.stories, e.story]; }
  // Five Ws: apply the same approved hook swaps and drops to the before data.
  const FW = JSON.parse(fs.readFileSync(path.join(__dirname, 'five-ws', 'hooks.json'), 'utf8'));
  for (const [id, b] of [...before]) { b.stories = b.stories.filter((st) => !FW.drop.includes(st.id)); b.stories.forEach((st) => { if (FW.replace[st.id]) { st.hook = FW.replace[st.id]; delete st.short_hook; } }); if (!b.stories.length) before.delete(id); }
  const SF = JSON.parse(fs.readFileSync(path.join(__dirname, 'storyfix', 'overnight-fixes.json'), 'utf8'));
  for (const b of before.values()) b.stories.forEach((st) => { const f = SF[st.id]; if (!f) return; if (f.hook) { st.hook = f.hook; delete st.short_hook; } if (f.text) st.text = f.text; if (f.append) st.text = `${st.text} ${f.append}`; if (f.source_label) { st.source_label = f.source_label; st.source = f.source_label; } });
  const PO = Object.assign({}, ...['round1.json', 'round2.json'].map((f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'polish', f), 'utf8')))); // story polish rounds 1-2
  for (const b of before.values()) b.stories.forEach((st) => { const f = PO[st.id]; if (!f) return; if (f.hook !== null) { st.hook = f.hook; delete st.short_hook; } if (f.text !== null) st.text = f.text; });
  const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'polish', 'factfix.json'), 'utf8')); // fact re-check
  for (const b of before.values()) b.stories.forEach((st) => { const f = FX[st.id]; if (!f) return; if (f.hook !== null) { st.hook = f.hook; delete st.short_hook; } if (f.text !== null) st.text = f.text; });
  const B18F = JSON.parse(fs.readFileSync(path.join(__dirname, 'polish', 'b18-fixes.json'), 'utf8')); const B18 = B18F.fixes; // b18 small fixes
  for (const [id, b] of [...before]) { b.stories = b.stories.filter((st) => !(B18F.drop || []).includes(st.id)); if (!b.stories.length) before.delete(id); }
  for (const b of before.values()) b.stories.forEach((st) => { for (const f of B18) if (f.id === st.id) { st[f.where] = (st[f.where] || '').replace(f.old, () => f.new); if (f.where === 'hook') delete st.short_hook; } });
  // Name fixes: the same approved place-name corrections
  for (const f of JSON.parse(fs.readFileSync(path.join(__dirname, 'storyfix', 'name-fixes.json'), 'utf8')).filter((x) => x.era === era)) { const b = before.get(f.id); if (b && b.name === f.from) b.name = f.to; }
  // Place dates (tools/party/dates/place-dates.json): years/label fields added after the name fixes, as in the build.
  for (const pd of JSON.parse(fs.readFileSync(path.join(__dirname, 'dates', 'place-dates.json'), 'utf8')).places) for (const id of pd.ids) { const b = before.get(id); if (b) { b.years = pd.years; if (pd.label) b.label = pd.label; } }
  let inside = 0;
  for (const g of built) {
    (g.interests || []).forEach((t) => { if (!W.INTEREST_LABELS[t]) fails.push(`${era} ${g.id}: unknown tag ${t}`); });
    const b = before.get(g.id);
    if (!b) { fails.push(`${era} ${g.id}: not in out-a2`); continue; }
    (b.interests || []).forEach((t) => { if (!(g.interests || []).includes(t)) fails.push(`${era} ${g.id}: tag ${t} removed`); });
    if (JSON.stringify({ ...g, interests: null }) !== JSON.stringify({ ...b, interests: null })) fails.push(`${era} ${g.id}: something other than tags changed`);
    if (!R.inArea(g.lat, g.lng)) continue;
    inside++;
    if (!(g.interests || []).length && !EXCEPT.has(`${era}|${g.id}`)) fails.push(`${era} ${g.id}: inside the area with no interest`);
  }
  report.push(`${era}: ${inside} places inside the area`);
}
console.log(report.join('\n')); console.log(fails.length ? fails.join('\n') + '\nFAIL' : 'PASS');
process.exit(fails.length ? 1 : 0);
