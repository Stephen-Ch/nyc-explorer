// Plan 62 P2: interests on each exported place (project doc plans/plan-62-walk-builder-screen-draft3.md).
// Each group gets `interests`: the sorted union of the slugs on that place's INDEX rows for the export's era,
// leaving out rows whose disposition is `dropped`. A slug outside the 22 on an era row stops the export; on another
// year it is ignored. export.mjs needs --index (a re-export without it would ship no interests). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as L from '../lib.mjs';

const exportStories = (...a) => L.exportStories(...a);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const q = v => (/[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csv = (h, rows) => [h, ...rows.map(r => h.map(k => r[k] ?? ''))].map(r => r.map(q).join(',')).join('\n') + '\n';

const STORIES_H = ['story_id', 'hook (fresh wording)', 'original_source', 'original_link', 'notes'];
const TEXT_H = ['story_id', 'run_id', 'story_text', 'style_check'];
const POINTS_H = ['kind', 'id', 'place_id', 'name', 'confidence', 'in_box'];
const LATLON_H = ['kind', 'id', 'place_id', 'lat', 'lon', 'confidence'];
// The tracker's INDEX header (tab_schema on production, read Dec 3 2026).
const INDEX_H = ['candidate_id', 'place_id', 'name', 'address_in_year', 'cd', 'year', 'disposition', 'importance_suggested',
  'unit_id', 'zone', 'interests', 'hold_reason'];

let n = 0;
const ix = (place_id, year, interests, disposition = 'keep') =>
  ({ candidate_id: `c${++n}`, place_id, name: place_id, year, disposition, interests });

// ST001 + ST002 at academy, ST003 at store, ST004 at statue (no INDEX row in the era).
function world(indexRows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'se62-'));
  const ids = ['ST001', 'ST002', 'ST003', 'ST004'];
  const place = { ST001: 'academy', ST002: 'academy', ST003: 'store', ST004: 'statue' };
  const w = {
    dir,
    storyList: path.join(dir, 'story-list.txt'), storiesCsv: path.join(dir, 'stories.csv'), storyTextCsv: path.join(dir, 'text.csv'),
    pointsCsv: path.join(dir, 'points.csv'), latlonCsv: path.join(dir, 'latlon.csv'), eraNamesCsv: path.join(dir, 'era-names.csv'),
    indexCsv: path.join(dir, 'index.csv'),
  };
  fs.writeFileSync(w.storyList, `1877 ${ids.length} ${ids.join(' ')}\n`);
  fs.writeFileSync(w.storiesCsv, csv(STORIES_H, ids.map(id => ({ story_id: id, 'hook (fresh wording)': 'Hook ' + id,
    original_source: 'Tribune, 1 May 1877, p. 5', original_link: 'https://www.loc.gov/item/' + id, notes: 'hook_ok yes' }))));
  fs.writeFileSync(w.storyTextCsv, csv(TEXT_H, ids.map(id => ({ story_id: id, run_id: 'r1', story_text: 'Text ' + id, style_check: 'ok' }))));
  const pts = [
    ...['academy', 'store', 'statue'].map(p => ({ kind: 'place', id: p, place_id: p, name: p, confidence: 'high', in_box: 'yes' })),
    ...ids.map(id => ({ kind: 'story', id, place_id: place[id], name: place[id], confidence: 'high', in_box: 'yes' })),
  ];
  fs.writeFileSync(w.pointsCsv, csv(POINTS_H, pts));
  fs.writeFileSync(w.latlonCsv, csv(LATLON_H, pts.map(p => ({ ...p, lat: '40.7340', lon: '-73.9885' }))));
  fs.writeFileSync(w.eraNamesCsv, csv(['place_id', 'era', 'name', 'evidence'], []));
  fs.writeFileSync(w.indexCsv, csv(INDEX_H, indexRows));
  return w;
}
const tagsOf = (out, id) => out.groups.find(g => g.id === id).interests;

test('two era rows for one place: tags are the sorted union', () => {
  const out = exportStories(world([ix('academy', '1877', 'religion'), ix('academy', '1877', 'architecture;religion'), ix('store', '1877', 'food-drink')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['architecture', 'religion']);
  assert.deepEqual(tagsOf(out, 'store'), ['food-drink']);
});

test('rows of other years are ignored', () => {
  const out = exportStories(world([ix('academy', '1852', 'food-drink'), ix('academy', '1877', 'religion'), ix('store', '1902', 'commerce-industry')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
  assert.deepEqual(tagsOf(out, 'store'), []);
});

test('dropped rows are ignored; other dispositions (hold) count', () => {
  const out = exportStories(world([ix('academy', '1877', 'crime-scandal', 'dropped'), ix('academy', '1877', 'religion', 'hold-stephen'),
    ix('store', '1877', 'food-drink', 'dropped')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
  assert.deepEqual(tagsOf(out, 'store'), []);
});

test('a place with no row in the era gets an empty list; blank pieces are skipped', () => {
  const out = exportStories(world([ix('academy', '1877', 'religion;'), ix('store', '1877', '')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
  assert.deepEqual(tagsOf(out, 'store'), []);
  assert.deepEqual(tagsOf(out, 'statue'), []);
});

test('a slug outside the 22 on an era row stops the export; on another year it is ignored', () => {
  assert.throws(() => exportStories(world([ix('academy', '1877', 'religion;bogus-tag')])), /academy.*bogus-tag/);
  assert.throws(() => exportStories(world([ix('store', '1877', '19th-century-history')])), /19th-century-history/);
  const out = exportStories(world([ix('academy', '1852', '19th-century-history'), ix('academy', '1877', 'religion')]));
  assert.deepEqual(tagsOf(out, 'academy'), ['religion']);
});

test('INDEX with no kept rows for the era stops the export (year written another way, wrong file)', () => {
  assert.throws(() => exportStories(world([ix('academy', '1877.0', 'religion'), ix('store', '1852', 'food-drink')])), /INDEX.*no.*1877/);
  assert.throws(() => exportStories(world([ix('academy', '1877', 'religion', 'dropped')])), /INDEX.*no.*1877/);
});

test('a kept era row with a blank place_id stops the export (PR #29 Copilot note)', () => {
  assert.throws(() => exportStories(world([ix('academy', '1877', 'religion'), ix('  ', '1877', 'food-drink')])), /INDEX.*blank place_id/);
});

test('INDEX without the interests column stops the export', () => {
  const w = world([ix('academy', '1877', 'religion')]);
  fs.writeFileSync(w.indexCsv, csv(INDEX_H.filter(h => h !== 'interests'), [ix('academy', '1877', 'religion')]));
  assert.throws(() => exportStories(w), /missing header "interests"/);
});

test('interests sits between approx and stories, so removing it gives the old shape', () => {
  const out = exportStories(world([ix('academy', '1877', 'religion')]));
  for (const g of out.groups) assert.deepEqual(Object.keys(g), ['id', 'name', 'lat', 'lng', 'approx', 'interests', 'stories']);
});

test('INTEREST_SLUGS is the 22 from the database table (0001 + 0003, less 19th-century-history)', () => {
  const MIG = path.join(HERE, '..', '..', '..', 'db', 'migrations');
  const slugs = file => {
    const sql = fs.readFileSync(path.join(MIG, file), 'utf8');
    const block = sql.slice(sql.indexOf('INSERT INTO core.interest (slug, label) VALUES'));
    return [...block.slice(0, block.indexOf(';')).matchAll(/\('([a-z0-9-]+)','/g)].map(m => m[1]);
  };
  const want = [...slugs('0001_init.sql'), ...slugs('0003_research_import.sql')].filter(s => s !== '19th-century-history').sort();
  assert.equal(want.length, 22);
  assert.ok(Array.isArray(L.INTEREST_SLUGS), 'lib exports INTEREST_SLUGS');
  assert.deepEqual([...L.INTEREST_SLUGS].sort(), want);
});

// Plan 64: export.mjs also needs --extra-interests; a header-only tags file adds nothing.
const extraFile = w => { const f = path.join(w.dir, 'extra.csv'); fs.writeFileSync(f, 'era,place_id,slugs\n'); return f; };
const cli = (w, withIndex) => execFileSync(process.execPath, [path.join(HERE, '..', 'export.mjs'),
  '--story-list', w.storyList, '--stories', w.storiesCsv, '--story-text', w.storyTextCsv, '--points', w.pointsCsv,
  '--latlon', w.latlonCsv, '--era-names', w.eraNamesCsv, ...(withIndex ? ['--index', w.indexCsv] : []),
  '--extra-interests', extraFile(w),
  '--out', path.join(w.dir, 'stories.v1.json'), '--no-previous'], { encoding: 'utf8', stdio: 'pipe' });

test('CLI: --index is required', () => {
  assert.throws(() => cli(world([ix('academy', '1877', 'religion')]), false), /missing --index/);
});

test('CLI: writes interests and hashes the INDEX input in the manifest', () => {
  const w = world([ix('academy', '1877', 'religion')]);
  cli(w, true);
  const data = JSON.parse(fs.readFileSync(path.join(w.dir, 'stories.v1.json'), 'utf8'));
  assert.deepEqual(data.groups.find(g => g.id === 'academy').interests, ['religion']);
  const manifest = JSON.parse(fs.readFileSync(path.join(w.dir, 'stories.v1.json.manifest.json'), 'utf8'));
  assert.match(manifest.inputs.index, /^[0-9a-f]{64}$/);
});
