#!/usr/bin/env node
// Plan NYE-1 (party demo) step 1: party data from read-only copies. Writes only under <work>/out.
// Usage: node tools/party/step1-data.mjs <work dir>   (work dir has in/tracker/*.csv and in/pc/plan41, in/pc/plan61)
// Never commit the work dir: it holds tracker snapshots.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { lastHookOk, newestTexts } from '../stories-export/lib.mjs';

const W = process.argv[2];
if (!W) { console.error('usage: step1-data.mjs <work dir>'); process.exit(2); }
const IN = path.join(W, 'in'), OUT = path.join(W, 'out');
fs.mkdirSync(OUT, { recursive: true });
const pc = (...p) => path.join(IN, 'pc', ...p);
const read = f => parse(fs.readFileSync(f, 'utf8'), { bom: true, columns: true, relax_column_count: true });
const die = m => { console.error('STOP: ' + m); process.exit(1); };
const sha = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

// ---- A. merge points and latlon (stop on a conflicting duplicate)
const POINT_SRC = [
  ['plan41/snapshot-2026-11-16/points-pm.csv', 'plan41/fit/points-latlon.csv'],
  ['plan61/step2/out/points-new-rows.csv', 'plan61/step2/out/latlon-new-rows.csv'],
  ['plan61/amend1/out/points-new-rows.csv', 'plan61/amend1/out/latlon-new-rows.csv'],
  ['plan61/amend2/out/points-new-rows.csv', 'plan61/amend2/out/latlon-new-rows.csv'],
  ['plan61/amend3/out/points-new-rows.csv', 'plan61/amend3/out/latlon-new-rows.csv'],
];
const PCOLS = ['kind', 'id', 'place_id', 'name', 'confidence', 'in_box'], LCOLS = ['kind', 'id', 'place_id', 'lat', 'lon', 'confidence'];
function merge(files, cols, label) {
  const m = new Map();
  for (const f of files) {
    read(pc(f)).forEach((r, i) => {
      const k = r.kind + '|' + r.id, v = Object.fromEntries(cols.map(c => [c, (r[c] ?? '').trim()]));
      const cur = m.get(k);
      if (cur) {
        if (cols.some(c => cur.v[c] !== v[c])) die(`${label}: ${k} differs between ${cur.src} row ${cur.row} and ${f} row ${i + 2}`);
        return;
      }
      m.set(k, { v, src: f, row: i + 2 });
    });
  }
  return m;
}
const points = merge(POINT_SRC.map(x => x[0]), PCOLS, 'points');
const latlon = merge(POINT_SRC.map(x => x[1]), LCOLS, 'latlon');
const writeCsv = (f, cols, rows) => fs.writeFileSync(path.join(OUT, f), stringify(rows, { header: true, columns: cols }));
writeCsv('party-points.csv', PCOLS, [...points.values()].map(x => x.v));
writeCsv('party-latlon.csv', LCOLS, [...latlon.values()].map(x => x.v));

// ---- B. lists, overlay, publication rule
const LISTS = { 1877: 'plan61/step2/out/story-list-new.txt', 1852: 'plan61/amend3/out/story-list-1852.txt', 1902: 'plan61/amend1/out/story-list-1902.txt' };
const MARKS = ['plan61/step2/out/hook-ok-marks-step5.txt', 'plan61/amend1/out/hook-ok-marks.txt', 'plan61/amend2/out/hook-ok-marks.txt', 'plan61/amend3/out/hook-ok-marks.txt'];
const marks = new Set(MARKS.flatMap(f => fs.readFileSync(pc(f), 'utf8').split(/\s+/).filter(Boolean)));
const storiesRows = read(path.join(IN, 'tracker', 'STORIES-2026-12-20.csv'));
const stories = new Map(storiesRows.map(r => [r.story_id, r]));
const textRows = read(path.join(IN, 'tracker', 'STORY_TEXT-2026-12-20.csv'));
const newest = newestTexts(textRows.filter(r => r.story_id));

const FLAGS = /not opened|paywalled|not read|not found|not identified|not free/i;
// The last hand-read verdict in the notes: "hand-read ok <date>" or "hand-read fail..." (null if none).
function lastHandRead(notes) {
  let last = null;
  for (const m of String(notes).matchAll(/hand-read\s+(ok|fail)\w*(?:\s+(\d{4}-\d{2}-\d{2}))?/gi)) last = { v: m[1].toLowerCase(), date: m[2] || null, end: m.index + m[0].length };
  return last;
}
const runDate = run => { const m = /run-(\d{4})(\d{2})(\d{2})T/.exec(run || ''); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

const manifestRows = [], excluded = [], published = {}, textCleared = new Set();
const overlay = new Map();
for (const [era, f] of Object.entries(LISTS)) {
  const [e, n, ...ids] = fs.readFileSync(pc(f), 'utf8').trim().split(/\s+/);
  if (e !== era || Number(n) !== ids.length) die(`list ${f} header`);
  published[era] = [];
  for (const id of ids) {
    const s = stories.get(id);
    if (!s) die(`${id} listed for ${era} but not in STORIES copy`);
    const hk = lastHookOk(s.notes), hr = lastHandRead(s.notes);
    let kind = null;
    if (hk === 'yes') kind = 'hook_ok';
    else if (marks.has(id)) {
      if (hk !== null) die(`${id}: in hook-ok-marks but has a hook_ok ${hk} mark`);
      if (!hr || hr.v !== 'ok') die(`${id}: in hook-ok-marks but last hand-read is ${hr ? hr.v : 'missing'}`);
      // P2 finding (Dec 20): a hook changed after the hand-read is not the hook that was read. Left out.
      const tail = String(s.notes).slice(hr.end);
      if (/\bhook (reworded|and original_source fixed|rewritten|changed)/i.test(tail)) {
        excluded.push({ era, story_id: id, reason: 'hook changed after the last hand-read' }); continue;
      }
      kind = 'hand-read';
      overlay.set(id, `${s.notes} | hook_ok yes (party, hand-read ok)`);
    }
    if (!kind) { excluded.push({ era, story_id: id, reason: `no hook clearance (hook_ok ${hk})` }); continue; }
    const src = s.original_source || '';
    const years = [...src.matchAll(/\b(1[6-9]\d\d|20\d\d)\b/g)].map(m => Number(m[1]));
    if (!years.length || Math.max(...years) >= 1931 || FLAGS.test(src)) {
      excluded.push({ era, story_id: id, reason: `provenance: source "${src}"` }); continue;
    }
    // Text cleared: hand-read ok dated on/after the newest STORY_TEXT run date, and style ok.
    const t = newest.get(id);
    const styleOk = t && /^ok\b/i.test((t.style_check || '').trim()) && (t.story_text || '').trim();
    if (styleOk && hr && hr.v === 'ok' && hr.date && runDate(t.run_id) && hr.date >= runDate(t.run_id)) textCleared.add(id);
    published[era].push({ id, kind, textBy: textCleared.has(id) ? `${hr.date} ${t.run_id}` : '' });
  }
}

// Party STORIES copy (overlay) and STORY_TEXT copy (only rows of text-cleared stories).
const sCols = Object.keys(storiesRows[0]);
fs.writeFileSync(path.join(OUT, 'STORIES-party.csv'), stringify(storiesRows.map(r => overlay.has(r.story_id) ? { ...r, notes: overlay.get(r.story_id) } : r), { header: true, columns: sCols }));
const tCols = Object.keys(textRows[0]);
fs.writeFileSync(path.join(OUT, 'STORY_TEXT-party.csv'), stringify(textRows.filter(r => textCleared.has(r.story_id)), { header: true, columns: tCols }));
for (const [era, list] of Object.entries(published))
  fs.writeFileSync(path.join(OUT, `story-list-${era}.txt`), `${era} ${list.length} ${list.map(x => x.id).join(' ')}\n`);
fs.writeFileSync(path.join(OUT, 'publish.json'), JSON.stringify({ published, excluded }, null, 1));
fs.writeFileSync(path.join(OUT, 'point-sources.json'), JSON.stringify(Object.fromEntries([...points].map(([k, x]) => [k, `${x.src}#${x.row}`]).concat([...latlon].map(([k, x]) => ['ll|' + k, `${x.src}#${x.row}`])))));
for (const era of Object.keys(published)) {
  const p = published[era];
  console.log(`${era}: listed ${p.length + excluded.filter(x => x.era === era).length}, published ${p.length} (text ${p.filter(x => x.textBy).length}, hook only ${p.filter(x => !x.textBy).length}), excluded ${excluded.filter(x => x.era === era).length}`);
}
for (const x of excluded) console.log(`  excluded ${x.era} ${x.story_id}: ${x.reason}`);

// ---- C. party INDEX copy: drop the retired slug 19th-century-history (removed from the 22 in migration 0003;
// 5 kept 1852 rows still carry it on Dec 20). Nothing else changes.
const idxRows = read(path.join(IN, 'tracker', 'INDEX-2026-12-20.csv'));
let retired = 0;
const idxOut = idxRows.map(r => {
  const s = r.interests.split(';').map(x => x.trim()).filter(Boolean);
  const k = s.filter(x => x !== '19th-century-history');
  if (k.length !== s.length) { retired++; return { ...r, interests: k.join(';') }; }
  return r;
});
fs.writeFileSync(path.join(OUT, 'INDEX-party.csv'), stringify(idxOut, { header: true, columns: Object.keys(idxRows[0]) }));
console.log(`INDEX party copy: retired slug 19th-century-history removed from ${retired} rows`);
