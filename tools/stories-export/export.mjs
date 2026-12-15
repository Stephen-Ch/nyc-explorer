#!/usr/bin/env node
// Plan 41 step 3 CLI (plan 60: also the all-era file and the hash manifest). Usage:
// node export.mjs --story-list <txt> --stories <csv> --story-text <csv> --points <csv> --latlon <csv> --era-names <csv> --index <csv> --extra-interests <csv> --out <json>
//   plan 62: --index (INDEX pull) is required; each place gets its era's interests.
//   plan 64: --extra-interests <csv> (tools/stories-export/extra-interests.csv) is required; its tags for this era join INDEX's.
//   [--areas <csv> --area-hooks <csv> --all-out <json>]      plan 60: the all-era file stories-all.v1.json (not served)
// Always writes <out>.manifest.json: the SHA-256 of every input read and of each output file.
import fs from 'node:fs';
import path from 'node:path';
import { exportStories, exportAll, inputHashes, sha256File } from './lib.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
for (const k of ['story-list', 'stories', 'story-text', 'points', 'latlon', 'era-names', 'index', 'extra-interests', 'out'])
  if (!args[k]) { console.error(`missing --${k}`); process.exit(2); }
const allParts = ['areas', 'area-hooks', 'all-out'].filter(k => args[k]);
if (allParts.length && allParts.length !== 3) { console.error('the all-era file needs --areas, --area-hooks and --all-out together'); process.exit(2); }

const r = exportStories({ storyList: args['story-list'], storiesCsv: args.stories, storyTextCsv: args['story-text'],
  pointsCsv: args.points, latlonCsv: args.latlon, eraNamesCsv: args['era-names'], indexCsv: args.index,
  extraInterestsCsv: args['extra-interests'] });

const data = { version: r.version, era: r.era,
  attribution: 'Map positions use OpenStreetMap data, (c) OpenStreetMap contributors (ODbL).', groups: r.groups };
fs.writeFileSync(args.out, JSON.stringify(data, null, 2) + '\n');

const n = r.groups.reduce((a, g) => a + g.stories.length, 0);
console.log(`era ${r.era}: ${n} stories on ${r.groups.length} points -> ${args.out}`);
console.log(`names replaced (era names file): ${r.namesReplaced}`);
console.log(`dropped: ${r.dropped.length}`);
for (const d of r.dropped) console.log(`  ${d.id}: ${d.reason}`);
console.log(`links dropped: ${r.linksDropped.length}`);
for (const d of r.linksDropped) console.log(`  ${d.id}: ${d.link}`);
console.log(`extra interests skipped (place not in this export): ${r.extraSkipped.length}`);
for (const pid of r.extraSkipped) console.log(`  ${pid}`);

const outputs = { [path.basename(args.out)]: args.out };
if (allParts.length) {
  const all = exportAll({ storiesCsv: args.stories, storyTextCsv: args['story-text'], areasCsv: args.areas, areaHooksCsv: args['area-hooks'],
    pointsCsv: args.points, latlonCsv: args.latlon });
  fs.writeFileSync(args['all-out'], JSON.stringify({ version: all.version, kind: all.kind, report: all.report, items: all.items }, null, 2) + '\n');
  outputs[path.basename(args['all-out'])] = args['all-out'];
  const p = all.report;
  console.log(`all eras: ${p.items} items (${p.stories} stories, ${p.areas} areas, ${p.area_hooks} area hooks); placed ${p.placed}; app_ok no ${p.app_ok_no} -> ${args['all-out']}`);
}

const manifest = {
  kind: 'stories-export', made_utc: new Date().toISOString(),
  inputs: inputHashes({ 'story-list': args['story-list'], stories: args.stories, 'story-text': args['story-text'], points: args.points,
    latlon: args.latlon, 'era-names': args['era-names'], index: args.index, 'extra-interests': args['extra-interests'], areas: args.areas, 'area-hooks': args['area-hooks'] }),
  outputs: Object.fromEntries(Object.entries(outputs).map(([k, f]) => [k, sha256File(f)])),
};
fs.writeFileSync(args.out + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
for (const [k, h] of Object.entries(manifest.outputs)) console.log(`sha256 ${k} ${h}`);
