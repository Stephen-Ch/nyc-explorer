#!/usr/bin/env node
// Plan 61 step 1 command line:
//   node run.js --in rows.csv --cache cache.json --outline manhattan.geojson --risky risky-streets.csv --out out.csv [--offline]
// rows.csv columns: place_id,name,address_in_year,cd. --offline never calls the lookup (a missing answer is refused as not-cached).
'use strict';
const fs = require('node:fs');
const https = require('node:https');
const L = require('./lib.js');

const args = {};
for (let i = 2; i < process.argv.length; i += 1) {
  const a = process.argv[i];
  if (a === '--offline') args.offline = true;
  else if (a.startsWith('--')) { args[a.slice(2)] = process.argv[i + 1]; i += 1; }
}
for (const k of ['in', 'cache', 'outline', 'risky', 'out']) {
  if (!args[k]) { console.error(`missing --${k}`); process.exit(2); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fetchJson(query) {
  const url = 'https://geosearch.planninglabs.nyc/v2/search?size=3&text=' + encodeURIComponent(query);
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'nyc-explorer-plan61/1.0' }, timeout: 20000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(`geosearch HTTP ${res.statusCode} for ${query}`)); return; }
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error(`geosearch bad JSON for ${query}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`geosearch timeout for ${query}`)));
    req.on('error', reject);
  });
}

(async () => {
  const rows = L.parseCsv(fs.readFileSync(args.in, 'utf8'));
  const cache = JSON.parse(fs.existsSync(args.cache) ? fs.readFileSync(args.cache, 'utf8') : '{}');
  const outline = JSON.parse(fs.readFileSync(args.outline, 'utf8'));
  const riskyStreets = L.readRiskyStreets(fs.readFileSync(args.risky, 'utf8'));
  const fetcher = args.offline ? null : async (q) => { await sleep(150); return fetchJson(q); };
  // Every new answer is saved at once (sorted keys), so a lookup error later in the run loses nothing.
  const saveCache = () => {
    const sorted = Object.fromEntries(Object.keys(cache).sort().map((k) => [k, cache[k]]));
    fs.writeFileSync(args.cache, JSON.stringify(sorted, null, 1) + '\n');
  };
  const results = await L.lookupAll(rows, { cache, fetcher, outline, riskyStreets, onAnswer: saveCache });
  fs.writeFileSync(args.out, L.toCsv(results));
  const placed = results.filter((r) => r.status === 'placed');
  console.log(`rows ${results.length}, placed ${placed.length} (risky ${placed.filter((r) => r.risky === 'yes').length}), `
    + `refused ${results.length - placed.length}`);
})().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });
