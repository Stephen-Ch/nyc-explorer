// Plan 60 tests 8 and 13 and the 1877 rule change: newest text = highest run_id; the all-era file; a missing header stops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportStories, exportAll, newestTexts, inputHashes } from '../lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const q = v => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const csv = (h, rows) => [h, ...rows.map(r => h.map(k => r[k] ?? ''))].map(r => r.map(q).join(',')).join('\n') + '\n';
const STORIES_H = ['story_id', 'story_date', 'map_years (standing confirmed)', 'hook (fresh wording)', 'original_source', 'original_link', 'notes'];
const TEXT_H = ['story_id', 'run_id', 'story_text', 'style_check'];
const AREAS_H = ['area_id', 'era', 'name_shown', 'kind', 'first_year', 'last_year', 'area_ok', 'app_ok', 'checked_utc', 'run_id', 'notes'];
const HOOKS_H = ['area_hook_id', 'area_id', 'row_kind', 'era', 'story_date', 'hook', 'story_status', 'hook_ok', 'checked_utc', 'run_id'];

const story = (id, extra = {}) => ({ story_id: id, story_date: '1877', 'map_years (standing confirmed)': '1877', 'hook (fresh wording)': 'Hook ' + id,
  original_source: 'Tribune', original_link: 'https://www.loc.gov/item/' + id, notes: 'hook_ok yes', ...extra });
const area = (id, extra = {}) => ({ area_id: id, era: '1819', name_shown: 'Farm ' + id, kind: 'farm-or-estate', first_year: '1788', last_year: '',
  area_ok: 'yes', app_ok: 'no', checked_utc: '2026-11-19T17:12:00Z', run_id: 'plan48B-B2-20261119-a1', ...extra });
const hook = (id, areaId, extra = {}) => ({ area_hook_id: id, area_id: areaId, row_kind: 'hook', era: '1819', story_date: '1819', hook: 'Hook ' + id,
  story_status: 'pending', hook_ok: 'yes', checked_utc: '2026-11-19T17:12:00Z', run_id: 'plan48B-B2-20261119-a1', ...extra });

function world({ stories, texts, areas, hooks, areasHeader = AREAS_H } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'all-'));
  const w = f => path.join(dir, f);
  fs.writeFileSync(w('stories.csv'), csv(STORIES_H, stories ?? [story('ST001'), story('ST002'), story('ST100', { story_date: '1852' })]));
  fs.writeFileSync(w('text.csv'), csv(TEXT_H, texts ?? [{ story_id: 'ST001', run_id: 'run-20261116T141651Z', story_text: 'T1', style_check: 'ok' }]));
  fs.writeFileSync(w('areas.csv'), csv(areasHeader, areas ?? [area('AR0001'), area('AR0002', { app_ok: 'yes' })]));
  fs.writeFileSync(w('hooks.csv'), csv(HOOKS_H, hooks ?? [hook('AH0001', 'AR0001')]));
  fs.writeFileSync(w('points.csv'), 'kind,id,place_id,name,confidence,in_box\nplace,academy,academy,Academy,high,yes\nstory,ST001,academy,Academy,high,yes\nstory,ST002,,Spot,high,yes\n');
  fs.writeFileSync(w('latlon.csv'), 'kind,id,place_id,lat,lon,confidence\nplace,academy,academy,40.734,-73.9885,high\nstory,ST002,,40.735,-73.99,high\n');
  fs.writeFileSync(w('list.txt'), '1877 2 ST001 ST002\n');
  fs.writeFileSync(w('names.csv'), 'place_id,era,name,evidence\n');
  return { dir, args: { storiesCsv: w('stories.csv'), storyTextCsv: w('text.csv'), areasCsv: w('areas.csv'), areaHooksCsv: w('hooks.csv'),
    pointsCsv: w('points.csv'), latlonCsv: w('latlon.csv') }, list: w('list.txt'), names: w('names.csv') };
}

test('1877 rule (plan 60): newest text = highest run_id, whatever the row order; a repeated run_id for one story stops', () => {
  const rows = [{ story_id: 'ST001', run_id: 'run-20261116T141651Z', story_text: 'new' }, { story_id: 'ST001', run_id: 'run-20261101T000000Z', story_text: 'backfill' }];
  assert.equal(newestTexts(rows).get('ST001').story_text, 'new');
  assert.equal(newestTexts([...rows].reverse()).get('ST001').story_text, 'new');
  assert.throws(() => newestTexts([rows[0], { ...rows[0], story_text: 'again' }]), /ST001: two STORY_TEXT rows with run_id run-20261116T141651Z/);
  const w = world({ texts: [{ story_id: 'ST001', run_id: 'run-20261116T141651Z', story_text: 'New', style_check: 'ok' },
    { story_id: 'ST001', run_id: 'run-20261101T000000Z', story_text: 'Backfilled at the bottom', style_check: 'ok' }] });
  const out = exportStories({ storyList: w.list, storiesCsv: w.args.storiesCsv, storyTextCsv: w.args.storyTextCsv, pointsCsv: w.args.pointsCsv, latlonCsv: w.args.latlonCsv });
  assert.equal(out.groups.flatMap(g => g.stories).find(s => s.id === 'ST001').text, 'New');
});

test('8: all-era file: every STORIES row; latest checked_utc row per area id wins, older rows left out; two ids in one era both; placed only with a point; app_ok no kept and marked', () => {
  const w = world({ areas: [area('AR0001'), area('AR0001', { name_shown: 'Farm newer', checked_utc: '2026-11-20T16:10:00Z', run_id: 'plan48EE-E5-20261120-a1' }),
    area('AR0002', { app_ok: 'yes' })],
    hooks: [hook('AH0001', 'AR0001'), hook('AH0001', 'AR0001', { hook: 'Hook newer', checked_utc: '2026-11-29T12:00:00Z', run_id: 'plan48L1-L5-20261129' }),
      hook('AH0002', 'AR0002', { era: '1819' }), hook('AH0003', 'AR0009', { era: 'lenape-homeland', story_date: '' })] });
  const out = exportAll(w.args);
  assert.equal(out.kind, 'all-eras');
  const by = t => out.items.filter(i => i.type === t);
  assert.deepEqual(by('story').map(i => i.id), ['ST001', 'ST002', 'ST100'], 'every STORIES row, no filtering');
  assert.deepEqual(by('area').map(i => [i.id, i.name]), [['AR0001', 'Farm newer'], ['AR0002', 'Farm AR0002']]);
  assert.deepEqual(by('area_hook').map(i => [i.id, i.hook]), [['AH0001', 'Hook newer'], ['AH0002', 'Hook AH0002'], ['AH0003', 'Hook AH0003']]);
  const st = Object.fromEntries(by('story').map(i => [i.id, i]));
  assert.equal(st.ST001.placed, true); assert.deepEqual(st.ST001.point, { lat: 40.734, lng: -73.9885, group: 'academy' });
  assert.equal(st.ST002.placed, true); assert.equal(st.ST100.placed, false); assert.equal(st.ST100.point, undefined);
  assert.equal(st.ST001.text_status, 'ok'); assert.equal(st.ST002.text_status, 'none');
  assert.equal(st.ST001.hook_ok, 'yes'); assert.equal(st.ST001.app_ok, null);
  assert.deepEqual(st.ST100.era, { story_date: '1852', map_years: '1877' });
  const ar = Object.fromEntries(by('area').map(i => [i.id, i]));
  assert.equal(ar.AR0001.app_ok, 'no'); assert.equal(ar.AR0001.placed, false); assert.equal(ar.AR0002.app_ok, 'yes');
  const ah = Object.fromEntries(by('area_hook').map(i => [i.id, i]));
  assert.equal(ah.AH0001.app_ok, 'no', 'a hook takes its area app_ok'); assert.equal(ah.AH0003.app_ok, null, 'area missing');
  assert.deepEqual(out.report, { items: 8, stories: 3, areas: 2, area_hooks: 3, placed: 2, app_ok_no: 2 });
});

test('8 must-fail: one area id in two eras, a checked_utc tie, or a checked_utc in another format stops the export', () => {
  for (const [areas, re] of [
    [[area('AR0001'), area('AR0001', { era: '1767', checked_utc: '2026-11-20T16:10:00Z' })], /AREAS AR0001: one id in two eras \(1819, 1767\)/],
    [[area('AR0001'), area('AR0001', { run_id: 'plan48B-B3a-20261119-a1' })], /AREAS AR0001: two rows with checked_utc 2026-11-19T17:12:00Z/],
    [[area('AR0001', { checked_utc: '11/19/2026 17:12:00' })], /AREAS AR0001: checked_utc "11\/19\/2026 17:12:00" is not/]]) {
    assert.throws(() => exportAll(world({ areas }).args), re);
  }
  assert.throws(() => exportAll(world({ hooks: [hook('AH0001', 'AR0001'), hook('AH0001', 'AR0001', { era: '1782', checked_utc: '2026-11-21T00:25:00Z' })] }).args),
    /AREA_HOOKS AH0001: one id in two eras/);
});

test('13: a pulled CSV missing a header stops the export and names it', () => {
  const w = world({ areasHeader: AREAS_H.filter(h => h !== 'app_ok') });
  assert.throws(() => exportAll(w.args), /areas: missing header "app_ok"/);
  const w2 = world();
  fs.writeFileSync(w2.args.storyTextCsv, 'story_id,story_text,style_check\nST001,x,ok\n');
  assert.throws(() => exportAll(w2.args), /text: missing header "run_id"/);
});

test('CLI: --all-out writes stories-all.v1.json and a manifest with the SHA-256 of every input and output', () => {
  const w = world();
  const out = path.join(w.dir, 'stories.v1.json'), all = path.join(w.dir, 'stories-all.v1.json');
  // Plan 62: export.mjs needs --index; one kept 1877 row is enough here, and its hash must be in the manifest.
  const index = path.join(w.dir, 'index.csv');
  fs.writeFileSync(index, 'candidate_id,place_id,name,address_in_year,cd,year,disposition,importance_suggested,unit_id,zone,interests,hold_reason\nc1,academy,Academy,,,1877,keep,,,,,\n');
  // Plan 64: and --extra-interests; a header-only tags file is enough, and its hash must be in the manifest too.
  const extra = path.join(w.dir, 'extra.csv');
  fs.writeFileSync(extra, 'era,place_id,slugs\n');
  execFileSync(process.execPath, [path.join(HERE, '..', 'export.mjs'), '--story-list', w.list, '--stories', w.args.storiesCsv, '--story-text', w.args.storyTextCsv,
    '--points', w.args.pointsCsv, '--latlon', w.args.latlonCsv, '--era-names', w.names, '--index', index, '--extra-interests', extra, '--out', out, '--areas', w.args.areasCsv, '--area-hooks', w.args.areaHooksCsv, '--all-out', all, '--no-previous'], { encoding: 'utf8' });
  const m = JSON.parse(fs.readFileSync(out + '.manifest.json', 'utf8'));
  const want = inputHashes({ 'story-list': w.list, stories: w.args.storiesCsv, 'story-text': w.args.storyTextCsv, points: w.args.pointsCsv,
    latlon: w.args.latlonCsv, 'era-names': w.names, index, 'extra-interests': extra, areas: w.args.areasCsv, 'area-hooks': w.args.areaHooksCsv });
  assert.deepEqual(m.inputs, want);
  assert.deepEqual(Object.keys(m.outputs).sort(), ['stories-all.v1.json', 'stories.v1.json']);
  assert.equal(m.outputs['stories.v1.json'], inputHashes({ x: out }).x);
  assert.equal(JSON.parse(fs.readFileSync(all, 'utf8')).report.items, 6);
});

test('review m8: a STORY_TEXT row with a blank run_id stops with a clear message', () => {
  assert.throws(() => newestTexts([{ story_id: 'ST001', run_id: '', story_text: 'x' }]), /ST001: a STORY_TEXT row has no run_id/);
});
