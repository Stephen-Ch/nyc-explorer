#!/usr/bin/env node
// Plan 41 step 3 CLI (plan 60: also the all-era file and the hash manifest). Usage:
// node export.mjs --story-list <txt> --stories <csv> --story-text <csv> --points <csv> --latlon <csv> --era-names <csv> --index <csv> --extra-interests <csv> --out <json> (--previous <json> | --no-previous)
//   plan 62: --index (INDEX pull) is required; each place gets its era's interests.
//   plan 64: --extra-interests <csv> (tools/stories-export/extra-interests.csv) is required; its tags for this era join INDEX's.
//   [--areas <csv> --area-hooks <csv> --all-out <json>]      plan 60: the all-era file stories-all.v1.json (not served)
//   panel plan 3: --previous <last export json> is required, so a story that had a text and now has none stops the export
//   before anything is written (it may be the same file as --out). --allow-lost-text ST001,ST002 accepts exactly those ids.
//   --no-previous is for the first export of an era only: it stops if --out already exists.
// Always writes <out>.manifest.json: the SHA-256 of every input read and of each output file.
import fs from 'node:fs';
import path from 'node:path';
import { exportStories, exportAll, inputHashes, lostTexts, sha256File } from './lib.mjs';

const stop = (message, code = 2) => { console.error(message); process.exit(code); };
const REQUIRED = ['story-list', 'stories', 'story-text', 'points', 'latlon', 'era-names', 'index', 'extra-interests', 'out'];
const VALUED = new Set([...REQUIRED, 'areas', 'area-hooks', 'all-out', 'previous', 'allow-lost-text']);
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const name = process.argv[i].replace(/^--/, '');
  if (process.argv[i] === '--no-previous') { args[name] = true; continue; }
  if (!process.argv[i].startsWith('--') || !VALUED.has(name)) stop(`unknown option ${process.argv[i]}`);
  const value = process.argv[++i];
  if (!value || value.startsWith('--')) stop(`--${name} needs a value`);
  args[name] = value;
}
for (const k of REQUIRED) if (!args[k]) stop(`missing --${k}`);
const allParts = ['areas', 'area-hooks', 'all-out'].filter(k => args[k]);
if (allParts.length && allParts.length !== 3) stop('the all-era file needs --areas, --area-hooks and --all-out together');
if (!args.previous === !args['no-previous']) stop('give --previous <last export json>, or --no-previous for the first export of an era (one of the two)');
if (args['no-previous'] && args['allow-lost-text']) stop('--allow-lost-text needs --previous');
if (args['no-previous'] && fs.existsSync(args.out)) stop(`--no-previous, but ${args.out} already exists: give it as --previous`);
let previous = null, previousHash = null;
if (args.previous) {
  try { previous = JSON.parse(fs.readFileSync(args.previous, 'utf8')); } catch (e) { stop(`--previous ${args.previous} can't be read: ${e.message}`); }
  const isStory = s => typeof s?.id === 'string' && (s.text === null || typeof s.text === 'string');
  // an empty or odd file has no texts to lose, so it would pass the check below without checking anything
  if (previous?.version !== 1 || !Number.isInteger(previous.era) || !Array.isArray(previous.groups) || !previous.groups.length ||
      !previous.groups.every(g => Array.isArray(g?.stories) && g.stories.length && g.stories.every(isStory))) stop(`--previous ${args.previous} is not a stories export file`);
  previousHash = sha256File(args.previous);      // before the first write: it may be the --out file
}

const r = exportStories({ storyList: args['story-list'], storiesCsv: args.stories, storyTextCsv: args['story-text'],
  pointsCsv: args.points, latlonCsv: args.latlon, eraNamesCsv: args['era-names'], indexCsv: args.index,
  extraInterestsCsv: args['extra-interests'] });

console.log(`stories without text: ${r.noText.length}`);
for (const d of r.noText) console.log(`  ${d.id}: ${d.reason}`);
if (previous) {
  if (previous.era !== r.era) stop(`--previous is for era ${previous.era}, this export is for ${r.era}`);
  const lost = lostTexts(previous, r.groups);
  const allowed = [...new Set((args['allow-lost-text'] ?? '').split(',').map(s => s.trim()).filter(Boolean))];
  const why = id => r.noText.find(d => d.id === id)?.reason ?? (r.dropped.find(d => d.id === id) ? 'story dropped: ' + r.dropped.find(d => d.id === id).reason : 'not on the story list');
  const refused = lost.filter(id => !allowed.includes(id)), idle = allowed.filter(id => !lost.includes(id));
  if (refused.length) {
    stop(`STOPPED, nothing written: ${refused.length} stories had a text in ${args.previous} and have none now\n` +
      refused.map(id => `  ${id}: ${why(id)}`).join('\n') + `\nIf that is right, add --allow-lost-text ${lost.join(',')}`, 1);
  }
  if (idle.length) stop(`STOPPED, nothing written: --allow-lost-text names stories that lost no text: ${idle.join(', ')}`, 1);
  console.log(`texts lost since ${args.previous}: ${lost.length ? lost.join(', ') + ' (allowed)' : 'none'}`);
}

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
  ...(previousHash ? { previous: previousHash } : {}),
  outputs: Object.fromEntries(Object.entries(outputs).map(([k, f]) => [k, sha256File(f)])),
};
fs.writeFileSync(args.out + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
for (const [k, h] of Object.entries(manifest.outputs)) console.log(`sha256 ${k} ${h}`);
