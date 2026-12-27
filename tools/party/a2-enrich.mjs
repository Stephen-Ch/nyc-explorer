// Plan NYE-1 amendment A2 (Place Card): add card fields to the published party story files.
// Usage: node a2-enrich.mjs <work dir> <a2 dir>
//   reads  <work>/out/stories.{1852,1877,1902}.v1.json   (the published A1 files, unchanged)
//          <a2>/addresses.json   {"<era>|<place id>": "<address>"}  (Stephen-reviewed; missing = no line)
//          <a2>/short-hooks.json {"<story id>": "<short hook>"}     (optional, stage 2)
//          <a2>/clips.json       {"<story id>": "clips/<file>.jpg"} (optional, stage 2)
//   writes <work>/out-a2/stories.<era>.v1.json
// Rules: no existing field changes; with every new field removed the output is byte-identical to the input.
import fs from 'node:fs';
import path from 'node:path';

const [work, a2] = process.argv.slice(2);
if (!work || !a2) { console.error('usage: node a2-enrich.mjs <work dir> <a2 dir>'); process.exit(2); }
const die = (m) => { console.error('STOP: ' + m); process.exit(1); };
const readJson = (f, dflt) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : dflt);
const write = (o) => JSON.stringify(o, null, 2) + '\n';

const addresses = readJson(path.join(a2, 'addresses.json'), null);
if (!addresses) die('addresses.json missing');
const shortHooks = readJson(path.join(a2, 'short-hooks.json'), {});
const clips = readJson(path.join(a2, 'clips.json'), {});
const NEW_GROUP = ['address'];
const NEW_STORY = ['short_hook', 'source_label', 'link_label', 'clip'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
function monthIndex(s) {
  let i = MONTHS.indexOf(s);
  if (i < 0) i = MON3.indexOf(s);
  return i;
}
// "<Paper>, <date>, <page>" with nothing left over, else null.
export function parseSource(src) {
  const m = /^([^,]+(?:\([^)]*\))?), (.+?), (?:p\. ?|p\.|p|page )(\d+)$/.exec(src);
  if (!m) return null;
  const [, paper, date, page] = m;
  let d = null;
  let x;
  if ((x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date))) d = [Number(x[3]), Number(x[2]) - 1, x[1]];
  else if ((x = /^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/.exec(date))) d = [Number(x[1]), monthIndex(x[2]), x[3]];
  else if ((x = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(date))) d = [Number(x[2]), monthIndex(x[1]), x[3]];
  if (!d || d[1] < 0 || d[1] > 11 || d[0] < 1 || d[0] > 31) return null;
  return { label: `${paper.trim()}, ${d[0]} ${MONTHS[d[1]]} ${d[2]}, page ${Number(page)}`, page: Number(page) };
}
function locSp(link) {
  try {
    const u = new URL(link);
    if (u.hostname !== 'www.loc.gov' && u.hostname !== 'loc.gov') return null;
    const sp = u.searchParams.get('sp');
    return sp && /^\d+$/.test(sp) ? Number(sp) : null;
  } catch { return null; }
}
function hostOf(link) {
  try { return new URL(link).hostname.toLowerCase(); } catch { return ''; }
}

const usedAddr = new Set(), usedHook = new Set(), usedClip = new Set();
const report = { parsed: 0, asStored: 0, addr: 0, noAddr: [], short: 0, clip: 0 };
for (const era of ['1852', '1877', '1902']) {
  const inFile = path.join(work, 'out', `stories.${era}.v1.json`);
  const raw = fs.readFileSync(inFile, 'utf8');
  const d = JSON.parse(raw);
  if (write(d) !== raw) die(`${inFile}: writer does not reproduce the input bytes`);
  for (const g of d.groups) {
    for (const k of NEW_GROUP) if (k in g) die(`${era} ${g.id}: already has ${k}`);
    const key = `${era}|${g.id}`;
    if (typeof addresses[key] === 'string' && addresses[key].trim()) {
      g.address = addresses[key].trim(); usedAddr.add(key); report.addr++;
    } else report.noAddr.push(key);
    for (const s of g.stories) {
      for (const k of NEW_STORY) if (k in s) die(`${era} ${s.id}: already has ${k}`);
      if (shortHooks[s.id] !== undefined) {
        if (typeof shortHooks[s.id] !== 'string' || !shortHooks[s.id].trim()) die(`${s.id}: empty short hook`);
        if (shortHooks[s.id] !== s.hook) { s.short_hook = shortHooks[s.id]; report.short++; }
        usedHook.add(s.id);
      }
      const p = parseSource(s.source || '');
      const sp = locSp(s.link || '');
      if (p && sp !== null && p.page === sp) { s.source_label = p.label; report.parsed++; }
      else { s.source_label = s.source || ''; report.asStored++; }
      const host = hostOf(s.link || '');
      if (host === 'www.loc.gov' || host === 'loc.gov') s.link_label = 'See the full page (Library of Congress)';
      else if (host === 'archive.org' || host.endsWith('.archive.org')) s.link_label = 'See the issue (Internet Archive)';
      else if (s.link) s.link_label = 'See the original';
      if (clips[s.id] !== undefined) {
        if (!/^clips\/[a-z0-9-]+\.jpg$/.test(clips[s.id])) die(`${s.id}: bad clip path`);
        s.clip = clips[s.id]; usedClip.add(s.id); report.clip++;
      }
    }
  }
  // Parity: strip new fields and compare bytes.
  const strip = JSON.parse(JSON.stringify(d));
  for (const g of strip.groups) { for (const k of NEW_GROUP) delete g[k]; for (const s of g.stories) for (const k of NEW_STORY) delete s[k]; }
  if (write(strip) !== raw) die(`${era}: parity failed (an existing field changed)`);
  fs.mkdirSync(path.join(work, 'out-a2'), { recursive: true });
  fs.writeFileSync(path.join(work, 'out-a2', `stories.${era}.v1.json`), write(d));
}
for (const k of Object.keys(addresses)) if (!usedAddr.has(k) && addresses[k]) die(`address for unknown place ${k}`);
for (const k of Object.keys(shortHooks)) if (!usedHook.has(k)) die(`short hook for unknown story ${k}`);
for (const k of Object.keys(clips)) if (!usedClip.has(k)) die(`clip for unknown story ${k}`);
console.log(JSON.stringify(report, null, 1));
