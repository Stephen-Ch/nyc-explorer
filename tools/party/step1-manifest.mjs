// Plan NYE-1 step 1: release manifest + excluded list (private, never committed or uploaded) and proof P1 (story sets).
// Usage: node step1-manifest.mjs <work dir>   (reads <work>/out, <work>/in/pc; writes <work>/proof)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const work = process.argv[2];
if (!work) { console.error('usage: node step1-manifest.mjs <work dir>'); process.exit(2); }
const out = path.join(work, 'out');
const proof = path.join(work, 'proof');
fs.mkdirSync(proof, { recursive: true });
const sha = (s) => (s == null ? '' : crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
const publish = JSON.parse(fs.readFileSync(path.join(out, 'publish.json'), 'utf8'));
const pointSrc = JSON.parse(fs.readFileSync(path.join(out, 'point-sources.json'), 'utf8'));
const LISTS = {
  1852: 'in/pc/plan61/amend3/out/story-list-1852.txt',
  1877: 'in/pc/plan61/step2/out/story-list-new.txt',
  1902: 'in/pc/plan61/amend1/out/story-list-1902.txt',
};
const readList = (f) => fs.readFileSync(path.join(work, f), 'utf8').split(/\s+/).filter((s) => /^ST\d+$/.test(s));
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n|]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

const rows = [['era', 'story_id', 'place_id', 'lat', 'lng', 'point_source', 'tags', 'shows', 'sha256_hook', 'sha256_text', 'clearance_kind', 'text_cleared_by']];
const fails = [];
for (const era of ['1852', '1877', '1902']) {
  const json = JSON.parse(fs.readFileSync(path.join(out, `stories.${era}.v1.json`), 'utf8'));
  const pub = new Map(publish.published[era].map((p) => [p.id, p]));
  const inJson = new Map();
  for (const g of json.groups) {
    for (const s of g.stories) {
      if (inJson.has(s.id)) fails.push(`${era} ${s.id} in two places`);
      inJson.set(s.id, true);
      const p = pub.get(s.id);
      if (!p) { fails.push(`${era} ${s.id} in JSON but not in publish list`); continue; }
      const shows = s.text ? 'text' : 'hook';
      if ((shows === 'text') !== Boolean(p.textBy)) fails.push(`${era} ${s.id} shows ${shows} but textBy="${p.textBy}"`);
      rows.push([era, s.id, g.id, g.lat, g.lng, pointSrc[`place|${g.id}`] || '?', (g.interests || []).join(' '), shows,
        sha(s.hook), sha(s.text), p.kind, p.textBy]);
      if (!pointSrc[`place|${g.id}`]) fails.push(`${era} ${g.id} has no point source`);
    }
  }
  // P1: manifest ids + excluded ids = plan 61 list exactly; JSON holds exactly the manifest ids.
  const list = new Set(readList(LISTS[era]));
  const excl = new Set(publish.excluded.filter((e) => e.era === era).map((e) => e.story_id));
  const man = new Set(inJson.keys());
  const both = [...man].filter((id) => excl.has(id));
  const union = new Set([...man, ...excl]);
  const missing = [...list].filter((id) => !union.has(id));
  const extra = [...union].filter((id) => !list.has(id));
  const pubNotJson = [...pub.keys()].filter((id) => !man.has(id));
  const ok = !both.length && !missing.length && !extra.length && !pubNotJson.length;
  console.log(`P1 ${era}: list ${list.size}, published ${man.size}, excluded ${excl.size} -> ${ok ? 'PASS' : 'FAIL'}`);
  if (!ok) fails.push(`P1 ${era}: both ${both} missing ${missing} extra ${extra} publishedNotInJson ${pubNotJson}`);
}
fs.writeFileSync(path.join(proof, 'release-manifest.csv'), rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n');
fs.writeFileSync(path.join(proof, 'excluded.csv'), ['era,story_id,reason', ...publish.excluded.map((e) => [e.era, e.story_id, e.reason].map(csvCell).join(','))].join('\n') + '\n');
console.log(`manifest rows ${rows.length - 1}, excluded ${publish.excluded.length}`);
if (fails.length) { console.log('FAIL\n' + fails.join('\n')); process.exit(1); }
console.log('PASS');
