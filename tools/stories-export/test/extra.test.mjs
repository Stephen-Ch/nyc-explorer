// Plan 64 P1 + P2 + P5: four new interests from repo files (project doc plans/plan-64-new-interests-draft5.md).
// interests-extra.json = the catalog (new slugs and labels); extra-interests.csv = the tags (era, place_id, slugs).
// The exporter joins the tags file to the INDEX tags of the SAME era (exact 4-digit era string). INDEX is still
// checked against the 22 only; only the tags file may use the new slugs. Synthetic data only, except the last tests,
// which read the real repo files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as L from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const q = v => (/[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csv = (h, rows) => [h, ...rows.map(r => h.map(k => r[k] ?? ''))].map(r => r.map(q).join(',')).join('\n') + '\n';

const STORIES_H = ['story_id', 'hook (fresh wording)', 'original_source', 'original_link', 'notes'];
const TEXT_H = ['story_id', 'run_id', 'story_text', 'style_check'];
const POINTS_H = ['kind', 'id', 'place_id', 'name', 'confidence', 'in_box'];
const LATLON_H = ['kind', 'id', 'place_id', 'lat', 'lon', 'confidence'];
const INDEX_H = ['candidate_id', 'place_id', 'name', 'address_in_year', 'cd', 'year', 'disposition', 'importance_suggested',
  'unit_id', 'zone', 'interests', 'hold_reason'];
const EXTRA_H = ['era', 'place_id', 'slugs'];

let n = 0;
const ix = (place_id, year, interests, disposition = 'keep') =>
  ({ candidate_id: `c${++n}`, place_id, name: place_id, year, disposition, interests });
const ex = (era, place_id, slugs) => ({ era, place_id, slugs });

// 1877. ST001 at academy, ST002 at store, ST003 at statue (no INDEX row), ST004 at shut (hook_ok no: drops out).
// 'nowhere' has no point at all.
function world(indexRows, extraRows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se64-'));
  const ids = ['ST001', 'ST002', 'ST003', 'ST004'];
  const place = { ST001: 'academy', ST002: 'store', ST003: 'statue', ST004: 'shut' };
  const w = {
    dir,
    storyList: path.join(dir, 'story-list.txt'), storiesCsv: path.join(dir, 'stories.csv'), storyTextCsv: path.join(dir, 'text.csv'),
    pointsCsv: path.join(dir, 'points.csv'), latlonCsv: path.join(dir, 'latlon.csv'), eraNamesCsv: path.join(dir, 'era-names.csv'),
    indexCsv: path.join(dir, 'index.csv'), extraInterestsCsv: path.join(dir, 'extra.csv'),
  };
  fs.writeFileSync(w.storyList, `1877 ${ids.length} ${ids.join(' ')}\n`);
  fs.writeFileSync(w.storiesCsv, csv(STORIES_H, ids.map(id => ({ story_id: id, 'hook (fresh wording)': 'Hook ' + id,
    original_source: 'Tribune, 1 May 1877, p. 5', original_link: 'https://www.loc.gov/item/' + id,
    notes: id === 'ST004' ? 'hook_ok no' : 'hook_ok yes' }))));
  fs.writeFileSync(w.storyTextCsv, csv(TEXT_H, ids.map(id => ({ story_id: id, run_id: 'r1', story_text: 'Text ' + id, style_check: 'ok' }))));
  const pts = [
    ...['academy', 'store', 'statue', 'shut'].map(p => ({ kind: 'place', id: p, place_id: p, name: p, confidence: 'high', in_box: 'yes' })),
    ...ids.map(id => ({ kind: 'story', id, place_id: place[id], name: place[id], confidence: 'high', in_box: 'yes' })),
  ];
  fs.writeFileSync(w.pointsCsv, csv(POINTS_H, pts));
  fs.writeFileSync(w.latlonCsv, csv(LATLON_H, pts.map(p => ({ ...p, lat: '40.7340', lon: '-73.9885' }))));
  fs.writeFileSync(w.eraNamesCsv, csv(['place_id', 'era', 'name', 'evidence'], []));
  fs.writeFileSync(w.indexCsv, csv(INDEX_H, indexRows));
  fs.writeFileSync(w.extraInterestsCsv, csv(EXTRA_H, extraRows));
  return w;
}
const BASE = [ix('academy', '1877', 'religion'), ix('store', '1877', 'food-drink')];
const tagsOf = (out, id) => out.groups.find(g => g.id === id).interests;

// ------------------------------------------------------------------ P1 the catalog

test('P1: the catalog file holds exactly the 4 new slugs and labels Stephen approved (Dec 9, C1 + C2)', () => {
  const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'interests-extra.json'), 'utf8'));
  assert.deepEqual(cat, {
    'health-medicine': 'Health & Medicine',
    'charity-welfare': 'Charity & Social Welfare',
    'parks-public-space': 'Parks & Public Spaces',
    transit: 'Transit & Getting Around',
  });
  assert.deepEqual(L.EXTRA_LABELS, cat, 'lib exports the catalog as EXTRA_LABELS');
  for (const s of Object.keys(cat)) assert.ok(!L.INTEREST_SLUGS.includes(s), `${s} is new, not one of the 22`);
  assert.equal(L.INTEREST_SLUGS.length, 22, 'INDEX is still checked against the 22');
});

test('P1: a new slug on an INDEX row stops the export (only the tags file may use them)', () => {
  assert.throws(() => L.exportStories(world([...BASE, ix('statue', '1877', 'transit')], [])), /statue.*transit.*22/);
});

// ------------------------------------------------------------------ P2 the join

test('P2: a place gets the sorted union of its INDEX tags and its tags-file row for the same era', () => {
  const out = L.exportStories(world(BASE, [ex('1877', 'academy', 'health-medicine;charity-welfare'), ex('1877', 'store', 'transit')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['charity-welfare', 'health-medicine', 'religion']);
  assert.deepEqual(tagsOf(out, 'store'), ['food-drink', 'transit']);
});

test('P2: a row for another era is ignored, even with a place_id that has no point', () => {
  const out = L.exportStories(world(BASE, [ex('1852', 'academy', 'transit'), ex('1902', 'nowhere', 'transit')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
});

test('P2: the era must be an exact 4-digit string', () => {
  for (const era of ['1877.0', ' 1877', '1877 ', '77', '']) {
    assert.throws(() => L.exportStories(world(BASE, [ex(era, 'academy', 'transit')])), /extra interests.*era/, `era "${era}"`);
  }
});

test('P2: a row for this era whose place_id is not a place in the points file stops the export', () => {
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', 'nowhere', 'transit')])), /extra interests.*nowhere.*points/);
});

test('P2: a row for a place that dropped out of this export is skipped and reported, not an error', () => {
  const out = L.exportStories(world(BASE, [ex('1877', 'shut', 'transit'), ex('1877', 'store', 'transit')]));
  assert.ok(!out.groups.some(g => g.id === 'shut'));
  assert.deepEqual(out.extraSkipped, ['shut']);
  assert.deepEqual(tagsOf(out, 'store'), ['food-drink', 'transit']);
});

test('P2: an unknown slug stops the export; so does one of the old 22 (the file adds new slugs only)', () => {
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', 'academy', 'transit;bogus')])), /extra interests.*academy.*bogus/);
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', 'academy', 'religion')])), /extra interests.*academy.*religion/);
  assert.throws(() => L.exportStories(world(BASE, [ex('1852', 'academy', 'bogus')])), /extra interests.*bogus/);
});

test('P2: a duplicate (era, place_id) or a row with no slugs stops the export', () => {
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', 'academy', 'transit'), ex('1877', 'academy', 'charity-welfare')])),
    /extra interests.*duplicate.*1877.*academy/);
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', 'academy', ' ; ')])), /extra interests.*academy.*no slugs/);
});

test('P2: a blank place_id stops the export with a clear message, in any era (PR #36 Copilot note)', () => {
  assert.throws(() => L.exportStories(world(BASE, [ex('1877', '  ', 'transit')])), /extra interests.*blank place_id.*1877/);
  assert.throws(() => L.exportStories(world(BASE, [ex('1852', '', 'transit')])), /extra interests.*blank place_id.*1852/);
});

test('P2: a place with no kept INDEX row still gets its tags-file tags', () => {
  const out = L.exportStories(world(BASE, [ex('1877', 'statue', 'parks-public-space')]));
  assert.deepEqual(tagsOf(out, 'statue'), ['parks-public-space']);
});

test('P2: a tags file missing a header stops the export', () => {
  const w = world(BASE, []);
  fs.writeFileSync(w.extraInterestsCsv, 'era,place_id\n1877,academy\n');
  assert.throws(() => L.exportStories(w), /missing header "slugs"/);
});

test('P2: the tags file is optional in lib (old callers unchanged)', () => {
  const w = world(BASE, [ex('1877', 'academy', 'transit')]);
  const out = L.exportStories({ ...w, extraInterestsCsv: undefined });
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
  assert.deepEqual(out.extraSkipped, []);
});

const cli = (w, withExtra) => execFileSync(process.execPath, [path.join(ROOT, 'export.mjs'),
  '--story-list', w.storyList, '--stories', w.storiesCsv, '--story-text', w.storyTextCsv, '--points', w.pointsCsv,
  '--latlon', w.latlonCsv, '--era-names', w.eraNamesCsv, '--index', w.indexCsv,
  ...(withExtra ? ['--extra-interests', w.extraInterestsCsv] : []),
  '--out', path.join(w.dir, 'stories.v1.json'), '--no-previous'], { encoding: 'utf8', stdio: 'pipe' });

test('P2 CLI: --extra-interests is required', () => {
  assert.throws(() => cli(world(BASE, []), false), /missing --extra-interests/);
});

test('P2 CLI: writes the joined tags, prints skipped places, hashes the tags file in the manifest', () => {
  const w = world(BASE, [ex('1877', 'academy', 'transit'), ex('1877', 'shut', 'transit')]);
  const log = cli(w, true);
  const data = JSON.parse(fs.readFileSync(path.join(w.dir, 'stories.v1.json'), 'utf8'));
  assert.deepEqual(data.groups.find(g => g.id === 'academy').interests, ['religion', 'transit']);
  assert.match(log, /extra interests skipped \(place not in this export\): 1/);
  assert.match(log, /\n {2}shut\n/);
  const manifest = JSON.parse(fs.readFileSync(path.join(w.dir, 'stories.v1.json.manifest.json'), 'utf8'));
  assert.equal(manifest.inputs['extra-interests'], L.sha256File(w.extraInterestsCsv));
});

// ------------------------------------------------------------------ P5 check-extra.mjs

const check = (out, extra) => execFileSync(process.execPath, [path.join(ROOT, 'check-extra.mjs'), '--stories', out, '--extra-interests', extra],
  { encoding: 'utf8', stdio: 'pipe' });

test('P5: check-extra passes when each new slug sits on exactly the file places of the era (less dropped ones)', () => {
  const w = world(BASE, [ex('1877', 'academy', 'transit;charity-welfare'), ex('1877', 'shut', 'transit'), ex('1852', 'store', 'transit')]);
  cli(w, true);
  const log = check(path.join(w.dir, 'stories.v1.json'), w.extraInterestsCsv);
  assert.match(log, /PASS/);
  assert.match(log, /transit: 1 places/);
  assert.match(log, /not in this export: shut/);
});

test('P5: check-extra fails when a place carries a new slug the file does not give it, or misses one', () => {
  const w = world(BASE, [ex('1877', 'academy', 'transit')]);
  cli(w, true);
  const file = path.join(w.dir, 'stories.v1.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.groups.find(g => g.id === 'store').interests.push('transit');
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(() => check(file, w.extraInterestsCsv), /FAIL.*transit.*store/s);
  data.groups.find(g => g.id === 'store').interests.pop();
  data.groups.find(g => g.id === 'academy').interests = ['religion'];
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(() => check(file, w.extraInterestsCsv), /FAIL.*transit.*academy/s);
});

// ------------------------------------------------------------------ the real tags file (P4 rules)

test('P4: the real extra-interests.csv: header, exact eras, no duplicates, catalog slugs only', () => {
  const text = fs.readFileSync(path.join(ROOT, 'extra-interests.csv'), 'utf8');
  const [head, ...lines] = text.trim().split(/\r?\n/);
  assert.equal(head, 'era,place_id,slugs');
  const seen = new Set();
  for (const line of lines) {
    const [era, pid, slugs, ...rest] = line.split(',');
    assert.equal(rest.length, 0, line);
    assert.match(era, /^(1852|1877|1902)$/, line);
    assert.match(pid, /^[a-z0-9-]+$/, line);
    assert.ok(!seen.has(era + '|' + pid), `duplicate ${line}`);
    seen.add(era + '|' + pid);
    const list = slugs.split(';');
    assert.ok(list.length > 0 && list.every(s => s in L.EXTRA_LABELS), line);
  }
  assert.equal(lines.length, 35, 'plan 64 step 2: 35 place-years');
});
