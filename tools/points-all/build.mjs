#!/usr/bin/env node
// One data file with all years, from the checked table of approved texts.
// Usage: node tools/points-all/build.mjs <table.json> <approved entries folder> [out, default content/points-all.v1.json]
// Only rows marked "in" go out, with the approved words as they stand. Any doubt stops the build and writes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { HEADINGS } = require('../../apps/web-mvc/wwwroot/js/walk-filter.js');
const known = new Set(HEADINGS.flatMap((heading) => heading.interests.map((interest) => interest.id)));
const SLUG = {
  'african-american': 'african-american-history', lgbtq: 'lgbtq-history', women: 'womens-history', irish: 'irish-history',
  italian: 'italian-history', jewish: 'jewish-history', chinese: 'chinese-history', 'native-american': 'native-american-history',
  labor: 'labor-history', protest: 'protest-activism', politics: 'politics-civic', parks: 'parks-public-space',
  'shops-trade': 'commerce-industry', food: 'food-drink', waterfront: 'waterfront-maritime', theater: 'theater-entertainment',
  music: 'music-nightlife', 'artists-writers': 'arts-bohemia', faith: 'religion', health: 'health-medicine',
  charity: 'charity-welfare', crime: 'crime-scandal',
};

const stop = (message) => { console.error(`STOPPED, nothing written: ${message}`); process.exit(1); };
const [tablePath, entriesDir, out = path.join('content', 'points-all.v1.json')] = process.argv.slice(2);
if (!tablePath || !entriesDir) stop('usage: build.mjs <table.json> <approved entries folder> [out]');

const rows = JSON.parse(fs.readFileSync(tablePath, 'utf8')).filter((row) => row.status === 'in');
const held = JSON.parse(fs.readFileSync(path.join(entriesDir, '..', 'hold.json'), 'utf8'));
const seen = new Set();
const groups = new Map();
for (const row of rows) {
  if (seen.has(row.id)) stop(`${row.id} is in the table twice`);
  seen.add(row.id);
  if (held[row.id]) stop(`${row.id} is on hold`);
  const entry = JSON.parse(fs.readFileSync(path.join(entriesDir, row.file), 'utf8'));
  if (entry.id !== row.id || entry.kind !== 'map') stop(`${row.file} is not the approved map text of ${row.id}`);
  if (entry.mark !== row.mark) stop(`${row.id}: the approved words changed after the table was made`);
  const { headline, hook, text, full, link } = entry.wording;
  if (!headline || !Array.isArray(text) || !text.length) stop(`${row.id} has no headline or text`);
  const interests = row.interests.map((name) => SLUG[name] ?? name);
  const odd = interests.find((slug) => !known.has(slug));
  if (odd) stop(`${row.id}: unknown interest ${odd}`);
  if (!row.years.every(([from, to]) => Number.isInteger(from) && Number.isInteger(to) && from <= to)) stop(`${row.id}: bad years`);
  if (!(row.lat > 40.68 && row.lat < 40.89 && row.lng > -74.03 && row.lng < -73.9)) stop(`${row.id}: not in Manhattan`);
  const place = groups.get(row.place_id) ?? { id: row.place_id, name: row.place, lat: row.lat, lng: row.lng, approx: Boolean(row.approx), stories: [] };
  if (place.lat !== row.lat || place.lng !== row.lng || place.name !== row.place) stop(`${row.place_id} has two spots or names`);
  place.stories.push({ id: row.id, mark: entry.mark, headline, ...(hook && { hook }), text, ...(full && { full }), ...(link && { link }), years: row.years, interests });
  groups.set(row.place_id, place);
}
const places = [...groups.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
places.forEach((place) => place.stories.sort((a, b) => (a.id < b.id ? -1 : 1)));
fs.writeFileSync(out, `${JSON.stringify({ version: 1, attribution: 'Map positions use OpenStreetMap data, (c) OpenStreetMap contributors (ODbL).', groups: places })}\n`);
console.log(`${out}: ${seen.size} points of interest at ${places.length} places`);
