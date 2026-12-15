#!/usr/bin/env node
// Plan 64 P5: after a re-export, check that each new interest reached the app file exactly as the tags file says.
// Usage: node check-extra.mjs --stories <content/stories*.json> --extra-interests <extra-interests.csv>
// For each catalog slug: the groups carrying it in the stories file must equal the tags-file places of that file's era,
// less places with no group in the file (printed as not in this export). Exit 1 on any difference.
// Compare its 'not in this export' line with the exporter's 'extra interests skipped' list: they must name the same
// places. Era format and slugs are not re-checked here; the exporter already stopped on those before writing the file.
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { EXTRA_LABELS } from './lib.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
for (const k of ['stories', 'extra-interests']) if (!args[k]) { console.error(`missing --${k}`); process.exit(2); }

const data = JSON.parse(fs.readFileSync(args.stories, 'utf8'));
const era = String(data.era);
const groups = new Map(data.groups.map(g => [g.id, new Set(g.interests ?? [])]));
const rows = parse(fs.readFileSync(args['extra-interests'], 'utf8'), { bom: true, columns: true }).filter(r => r.era === era);
const missing = rows.map(r => r.place_id.trim()).filter(pid => !groups.has(pid)).sort();

let bad = 0;
console.log(`era ${era}: ${rows.length} tags-file places; not in this export: ${missing.join(', ') || 'none'}`);
for (const slug of Object.keys(EXTRA_LABELS)) {
  const want = new Set(rows.filter(r => r.slugs.split(';').map(s => s.trim()).includes(slug) && groups.has(r.place_id.trim())).map(r => r.place_id.trim()));
  const got = new Set([...groups].filter(([, tags]) => tags.has(slug)).map(([id]) => id));
  const extraGot = [...got].filter(id => !want.has(id)).sort(), lost = [...want].filter(id => !got.has(id)).sort();
  if (extraGot.length || lost.length) {
    bad++;
    console.error(`FAIL ${slug}: in the file but not the tags file: ${extraGot.join(', ') || '-'}; in the tags file but not the file: ${lost.join(', ') || '-'}`);
  } else console.log(`${slug}: ${want.size} places`);
}
if (bad) console.error(`FAIL: ${bad} slug(s) differ`); else console.log('PASS');
process.exit(bad ? 1 : 0);
