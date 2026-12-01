// Plan 60 tests 6, 7 and 7d with a real database: a fixture goes through the real door (put_tab), then the 0008 views,
// then the pull AS nyc_reader, then the exporter; the JSON equals the exporter run straight on the fixture CSVs.
// Needs the throwaway server of db/test (DB_TEST_ISOLATED=1). Run with npm run test:db.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { requireIsolated, freshDb, cleanup, q, withLoader, putTab, nyDate, ago, HOST, SHEET_HEADERS, headersFor } from '../../../db/test/0006/helpers.mjs';
import { runPull, toCsv, csvColumns } from '../lib.mjs';
import { exportStories, exportAll } from '../../stories-export/lib.mjs';
import { AREA_SHEET_HEADERS, areaHeaders } from '../../../db/test/0008/helpers8.mjs';

before(requireIsolated);
after(cleanup);
const VERIFY_SQL = fs.readFileSync(path.resolve(import.meta.dirname, '../../nightly/verify.sql'), 'utf8');
const TABS = ['STORIES', 'STORY_TEXT', 'AREAS', 'AREA_HOOKS'];
const COMBINED_SQL = fs.readFileSync(path.resolve(import.meta.dirname, '../../nightly/verify-combined.sql'), 'utf8');
const HDR = { ...SHEET_HEADERS, ...AREA_SHEET_HEADERS };
// review m2: the "sheet" CSVs are written by an independent writer in Google's export style (quote only when needed),
// not by the pull's own toCsv, so a quoting bug in toCsv cannot hide in test 6
const gq = v => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
const gcsv = (h, rows) => [h, ...rows].map(r => r.map(v => gq(String(v ?? ''))).join(',')).join('\r\n') + '\r\n';

// ---- fixture: STORIES and STORY_TEXT as the sheet holds them (sheet rows in order), links per cell ----
const RUN = n => `run-202611${String(n).padStart(2, '0')}T120000Z`;
function storiesSheet(variant = 1) {
  const base = id => ({ ...Object.fromEntries(SHEET_HEADERS.STORIES.map(h => [h, `${h} of ${id}`])), story_id: id });
  const rows = [
    { ...base('ST001'), 'hook (fresh wording)': 'A hook, with "quotes", commas\nand a newline', original_source: 'Tribune, 1 May 1877, p. 5',
      original_link: 'https://www.loc.gov/item/a', notes: 'checked; hook_ok yes', __links: { original_link: ['https://www.loc.gov/item/a', 'https://www.loc.gov/item/b'] } },
    { ...base('ST0010'), 'hook (fresh wording)': '=SUM(1,2) looks like a formula', original_source: "'Sun', 2 June 1877", original_link: 'http://www.loc.gov/item/c',
      notes: 'hook_ok yes', __links: { 'pointer_source (modern, credit only)': ['https://p.example/1'] } },
    { ...base('ST002'), 'hook (fresh wording)': 'Unicode é 中 🗽 👨‍👩‍👧‍👦', original_source: 'Herald', original_link: 'https://www.loc.gov/item/d', notes: 'hook_ok yes' },
  ];
  if (variant === 2) {
    rows[0]['hook (fresh wording)'] = 'An edited hook';                                   // one edited
    rows.unshift({ ...base('ST003'), 'hook (fresh wording)': 'Inserted above the others', original_source: 'World', original_link: 'https://www.loc.gov/item/e', notes: 'hook_ok yes' });
    rows.reverse();                                                                        // re-sorted
  }
  return rows;
}
// review m3: the earlier-era tabs too, through door, views, pull and exportAll
function areasSheet(variant = 1) {
  const a = (id, run, checked, over = {}) => ({ ...Object.fromEntries(AREA_SHEET_HEADERS.AREAS.map(h => [h, `${h} of ${id}`])),
    area_id: id, run_id: run, checked_utc: checked, era: '1819', app_ok: 'no', ...over });
  const rows = [a('AR0001', 'plan48B-B2-20261119-a1', '2026-11-19T17:12:00Z', { shape_geojson: '{"type":"Polygon","coordinates":[[[-73.99,40.73]]]}' }),
    a('AR0002', 'plan48B-B2-20261119-a1', '2026-11-19T17:12:00Z', { name_shown: 'Burling farm, "two strips"' })];
  if (variant === 2) rows.push(a('AR0001', 'plan48B-B3a-20261119-a1', '2026-11-19T23:50:00Z', { name_shown: 'Spingler farm (newer)' }));
  return rows;
}
function hooksSheet(variant = 1) {
  const h = (id, area, run, checked, over = {}) => ({ ...Object.fromEntries(AREA_SHEET_HEADERS.AREA_HOOKS.map(x => [x, `${x} of ${id}`])),
    area_hook_id: id, area_id: area, run_id: run, checked_utc: checked, era: '1819', hook_ok: 'yes', ...over });
  const rows = [h('AH0001', 'AR0001', 'plan48B-B2-20261119-a1', '2026-11-19T17:12:00Z',
    { source_file: 'https://archive.org/download/x.txt', link: 'https://archive.org/details/x', __links: { source_file: ['https://archive.org/download/x.txt'], link: ['https://archive.org/details/x'] } })];
  if (variant === 2) rows.unshift(h('AH0001', 'AR0001', 'plan48L1-L5-20261129', '2026-11-29T12:00:00Z', { hook: 'newer hook\nline 2' }));
  return rows;
}
const sheets = night => ({ STORIES: storiesSheet(night), STORY_TEXT: textSheet(night), AREAS: areasSheet(night), AREA_HOOKS: hooksSheet(night) });
function textSheet(variant = 1) {
  const r = (id, n, text, style = 'ok') => ({ story_id: id, run_id: RUN(n), lead_id: `L${n}`, story_text: text, date_note: '', style_check: style, followup_status: '' });
  const rows = [r('ST001', 16, 'Newer text for ST001'), r('ST0010', 10, 'Text for ST0010, "quoted"'), r('ST001', 3, 'Older text for ST001'),
    r('ST002', 12, 'Failed text', 'fail rule 4'), r('ST002', 5, 'Older ok text')];
  if (variant === 2) { rows.push(r('ST001', 1, 'Backfilled OLD text added at the bottom')); rows.push(r('ST003', 20, 'Text for ST003')); rows.reverse(); }
  return rows;
}
// the payload put_tab gets: headers with __urls, each X__urls straight after X
function payload(tab, rows) {
  const h = SHEET_HEADERS[tab] ? headersFor(tab) : areaHeaders(tab);
  return { headers: h, rows: rows.map((o, k) => ({ r: k + 2, c: h.map(x => x.endsWith('__urls') ? JSON.stringify((o.__links || {})[x.slice(0, -6)] || []) : o[x] ?? '') })) };
}
function writeWorld(dir, all) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [tab, rows] of Object.entries(all)) fs.writeFileSync(path.join(dir, `${tab}.csv`), gcsv(HDR[tab], rows.map(o => HDR[tab].map(h => o[h]))));
}
function fixedFiles(dir, ids) {
  fs.writeFileSync(path.join(dir, 'story-list.txt'), `1877 ${ids.length} ${ids.join(' ')}\n`);
  const pts = ids.map(id => `story,${id},,Place ${id},high,yes`).join('\n');
  fs.writeFileSync(path.join(dir, 'points.csv'), `kind,id,place_id,name,confidence,in_box\n${pts}\n`);
  const ll = ids.map((id, i) => `story,${id},,40.73${i},-73.99${i},high`).join('\n');
  fs.writeFileSync(path.join(dir, 'latlon.csv'), `kind,id,place_id,lat,lon,confidence\n${ll}\n`);
}
const expAll = (dir, csvDir) => exportAll({ storiesCsv: path.join(csvDir, 'STORIES.csv'), storyTextCsv: path.join(csvDir, 'STORY_TEXT.csv'),
  areasCsv: path.join(csvDir, 'AREAS.csv'), areaHooksCsv: path.join(csvDir, 'AREA_HOOKS.csv'), pointsCsv: path.join(dir, 'points.csv'), latlonCsv: path.join(dir, 'latlon.csv') });
const exp = (dir, csvDir) => exportStories({ storyList: path.join(dir, 'story-list.txt'), storiesCsv: path.join(csvDir, 'STORIES.csv'),
  storyTextCsv: path.join(csvDir, 'STORY_TEXT.csv'), pointsCsv: path.join(dir, 'points.csv'), latlonCsv: path.join(dir, 'latlon.csv') });

async function onlyTabs(db, tabs) { await q(db, `UPDATE research.tab_schema SET enabled = (tab = ANY($1))`, [tabs]); }
async function send(db, g, tab, rows, utc) {
  const p = payload(tab, rows);
  return withLoader(db, c => putTab(c, { group: g, tab, headers: p.headers, rows: p.rows, utc }));
}
async function pullAsReader(db, outDir, opts = {}) {
  await q(db, `ALTER ROLE nyc_reader LOGIN`);
  const c = new pg.Client({ host: HOST, user: 'nyc_reader', database: db });
  await c.connect();
  try { return await runPull({ client: c, outDir, expectedTabs: TABS, meta: { host: 'local-test' }, ...opts }); }
  finally { await c.end(); await q(db, `ALTER ROLE nyc_reader NOLOGIN`); }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pull-'));

test('6: night 1 and night 2 (re-sorted, edited, inserted, backfilled older text): door -> views -> pull as nyc_reader -> exporter equals the exporter on the sheet CSVs', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await onlyTabs(db, TABS);
  const ids = ['ST001', 'ST0010', 'ST002'];
  for (const [night, utc] of [[1, ago(60)], [2, ago(30)]]) {
    const all = sheets(night);
    const allIds = night === 1 ? ids : [...ids, 'ST003'];
    for (const [tab, rows] of Object.entries(all)) { const r = await send(db, g, tab, rows, utc); assert.equal(r.status, 'PASS', `${night} ${tab} ${r.reason}`); }
    const dir = tmp(), sheetDir = path.join(dir, 'sheet'), pullDir = path.join(dir, 'pull');
    writeWorld(sheetDir, all); fixedFiles(dir, allIds);
    const m = await pullAsReader(db, pullDir);
    assert.deepEqual(Object.keys(m.tabs).sort(), [...TABS].sort());
    const direct = exp(dir, sheetDir), pulled = exp(dir, pullDir);
    assert.deepEqual(pulled, direct, `night ${night}: same JSON`);
    const st1 = pulled.groups.flatMap(x => x.stories).find(s => s.id === 'ST001');
    assert.equal(st1.text, 'Newer text for ST001', 'highest run_id text, not the backfill at the bottom');
    assert.equal(pulled.groups.flatMap(x => x.stories).find(s => s.id === 'ST002').text, null, 'newest text failed style: hook only');
    const allDirect = expAll(dir, sheetDir), allPulled = expAll(dir, pullDir);
    assert.deepEqual(allPulled, allDirect, `night ${night}: same all-era JSON`);
    if (night === 2) {
      assert.equal(allPulled.items.find(i => i.id === 'AR0001').name, 'Spingler farm (newer)');
      assert.equal(allPulled.items.find(i => i.id === 'AH0001').hook, 'newer hook\nline 2');
    }
    // the pulled STORIES columns are the sheet's, in sheet order, no __urls
    assert.equal(fs.readFileSync(path.join(pullDir, 'STORIES.csv'), 'utf8').split('\n')[0], toCsv(SHEET_HEADERS.STORIES, []).trimEnd());
    // the manifest file and its per-tab facts
    const mf = JSON.parse(fs.readFileSync(path.join(pullDir, 'manifest.json'), 'utf8'));
    assert.equal(mf.schema_version, '0008'); assert.equal(mf.host, 'local-test');
    assert.equal(mf.tabs.STORIES.rows, allIds.length); assert.match(mf.tabs.STORIES.csv_sha256, /^[0-9a-f]{64}$/);
  }
});

test('7: the pull per-row hashes equal verify.sql on the fixture; column order is the sheet order; refuses a tab not good tonight', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await onlyTabs(db, TABS);
  for (const [tab, rows] of Object.entries(sheets(1))) await send(db, g, tab, rows, ago(30));
  const m = await pullAsReader(db, tmp(), { keepRowHashes: true });
  // review m1: the pull's combined hash per tab equals verify-combined.sql (and so export.gs, test 7c)
  const comb = Object.fromEntries((await q(db, COMBINED_SQL)).rows.map(r => [r.tab, r.combined_sha256]));
  for (const t of TABS) assert.equal(m.tabs[t].combined_sha256, comb[t], t);
  assert.equal(m.mixed_copies, true, 'each tab was sent with its own copy id here');
  const fromPull = Object.entries(m.rowHashes).flatMap(([tab, list]) => list.map(([k, h]) => `${tab}|${k}|${h}`)).sort();
  const fromDb = (await q(db, VERIFY_SQL)).rows.map(r => `${r.tab}|${r.row_key}|${r.sha256}`).sort();
  assert.deepEqual(fromPull, fromDb);
  assert.deepEqual(csvColumns(headersFor('STORIES')), SHEET_HEADERS.STORIES);
  // a later STOPPED for STORY_TEXT makes tonight() show STOPPED: the pull refuses, writes nothing
  await withLoader(db, c => putTab(c, { group: g, tab: 'STORY_TEXT', headers: payload('STORY_TEXT', []).headers, rows: [], utc: ago(10) }));
  assert.equal((await q(db, `SELECT status FROM research.raw_last_copy WHERE tab = 'STORY_TEXT'`)).rows[0].status, 'STOPPED');
  const out = tmp();
  await assert.rejects(pullAsReader(db, out), /STORY_TEXT is not good tonight \(STOPPED\)/);
  assert.deepEqual(fs.readdirSync(out), [], 'nothing written');
});

// an import that is NOT through the door and leaves no nightly_run row (the owner, attended), like a plan 40 import
async function ownerImport(db, tab, rows) {
  const p = payload(tab, rows);
  const keys = rows.map(o => tab === 'STORY_TEXT' ? `${o.story_id}@${o.run_id}` : o.story_id);
  const b = (await q(db, `SELECT research.begin_import('nyc', $1, $2::jsonb, now()) b`,
    [`TAB-${tab}`, JSON.stringify({ tabs: { [tab]: keys }, headers: { [tab]: p.headers } })])).rows[0].b;
  await q(db, `UPDATE research.tab_row SET live = false, superseded_by_batch_id = $1,
      removed_from_tab = NOT (row_key = ANY($3)) WHERE tab = $2 AND live`, [b, tab, keys]);
  for (const [i, r] of p.rows.entries()) {
    await q(db, `INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw) VALUES ('nyc',$1,$2,$3,$4,jsonb_object($5::text[], $6::text[]))`,
      [b, tab, keys[i], r.r, p.headers, r.c]);
  }
  await q(db, `SELECT research.finish_import($1)`, [b]);
  return b;
}

test('7d: the pull refuses after (a) a later import that changes a cell, (b) a later import that removes a key; accepts after (c) a later import then undone, rows equal; refuses after (d) an undo of the copy\'s own batch', async () => {
  const setupDb = async () => {
    const db = await freshDb({ with8: true }); const g = await nyDate(db);
    await onlyTabs(db, TABS);
    for (const [tab, rows] of Object.entries(sheets(1))) assert.equal((await send(db, g, tab, rows, ago(30))).status, 'PASS');
    return db;
  };
  // (a)
  let db = await setupDb();
  const edited = storiesSheet(); edited[1]['hook (fresh wording)'] = 'changed later';
  await ownerImport(db, 'STORIES', edited);
  await assert.rejects(pullAsReader(db, tmp()), /STORIES: newest applied batch \d+ is not the copy's batch \d+/);
  // (b)
  db = await setupDb();
  await ownerImport(db, 'STORIES', storiesSheet().slice(0, 2));
  await assert.rejects(pullAsReader(db, tmp()), /STORIES: newest applied batch/);
  // (c)
  db = await setupDb();
  const before = await pullAsReader(db, path.join(tmp(), 'a'), { keepRowHashes: true });
  const later = await ownerImport(db, 'STORIES', edited);
  await q(db, `SELECT research.undo_import($1)`, [later]);
  const dirC = path.join(tmp(), 'c');
  const afterUndo = await pullAsReader(db, dirC, { keepRowHashes: true });
  assert.deepEqual(afterUndo.rowHashes, before.rowHashes, 'cell for cell the copy\'s rows');
  assert.equal(afterUndo.tabs.STORIES.combined_sha256, before.tabs.STORIES.combined_sha256);
  // (d)
  db = await setupDb();
  const own = (await q(db, `SELECT batch_id FROM research.nightly_run WHERE tab = 'STORIES' AND status = 'PASS'`)).rows[0].batch_id;
  await q(db, `SELECT research.undo_import($1)`, [own]);
  await assert.rejects(pullAsReader(db, tmp()), /STORIES is not good tonight \(UNDONE\)/);
});

test('7b + pull: the pull needs only nyc_reader rights (runs as nyc_reader; the session is read-only)', async () => {
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await onlyTabs(db, TABS);
  for (const [tab, rows] of Object.entries(sheets(1))) await send(db, g, tab, rows, ago(30));
  await q(db, `ALTER ROLE nyc_reader LOGIN`);
  const c = new pg.Client({ host: HOST, user: 'nyc_reader', database: db });
  await c.connect();
  try {
    const seen = [];
    const spy = { query: (...a) => { seen.push(String(a[0])); return c.query(...a); } };
    await runPull({ client: spy, outDir: tmp(), expectedTabs: TABS, meta: { host: 'local-test' } });
    assert.match(seen[0], /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
    assert.ok(seen.every(s => !/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|GRANT)\b/i.test(s)), seen.join('\n'));
  } finally { await c.end(); await q(db, `ALTER ROLE nyc_reader NOLOGIN`); }
});
