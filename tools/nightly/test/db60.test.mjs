// Plan 60 test 7c and the new tabs end to end: what export.gs sends for AREAS and AREA_HOOKS arrives through the real
// door (local PostgreSQL 16, 0001-0008, tabs enabled) cell for cell, and verifyRows_'s combined hash per tab equals
// verify-combined.sql's. Fixture: a STORIES row with links (so __urls is in the hash) and keys ST001 and ST0010.
// Needs the throwaway server of db/test (DB_TEST_ISOLATED=1); run with npm run test:db.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeWorld, load, tracker, cell, testKeys } from './shim.mjs';
import { requireIsolated, freshDb, cleanup, q, withLoader, nyDate, SHEET_HEADERS } from '../../../db/test/0006/helpers.mjs';
import { AREA_SHEET_HEADERS, enableAreaTabs } from '../../../db/test/0008/helpers8.mjs';

before(requireIsolated);
after(cleanup);
const KEYS = testKeys();
const COMBINED_SQL = fs.readFileSync(path.resolve(import.meta.dirname, '../verify-combined.sql'), 'utf8');
const VERIFY_SQL = fs.readFileSync(path.resolve(import.meta.dirname, '../verify.sql'), 'utf8');
const TABS = ['STORIES', 'AREAS', 'AREA_HOOKS'];

function world() {
  const w = makeWorld({ now: '2026-12-01T15:00:00Z' });
  const st = (id, over = {}) => SHEET_HEADERS.STORIES.map(h => h === 'story_id' ? id : (over[h] ?? cell(`${h} of ${id}`)));
  const ar = (id, run, over = {}) => AREA_SHEET_HEADERS.AREAS.map(h => h === 'area_id' ? id : h === 'run_id' ? run : (over[h] ?? `${h} ${id}`));
  const ah = (id, run, over = {}) => AREA_SHEET_HEADERS.AREA_HOOKS.map(h => h === 'area_hook_id' ? id : h === 'run_id' ? run : (over[h] ?? `${h} ${id}`));
  const tr = tracker(w, {
    STORIES: [SHEET_HEADERS.STORIES,
      st('ST001', { original_link: cell('see', { links: ['https://loc.gov/a', null, 'https://loc.gov/b'] }), notes: 'line1\nline2 é 🗽' }),
      st('ST0010', { 'pointer_source (modern, credit only)': cell('https://p.example', { links: ['https://p.example'] }) })],
    AREAS: [AREA_SHEET_HEADERS.AREAS, ar('AR0001', 'plan48B-B2-20261119-a1', { shape_geojson: '{"type":"Polygon","coordinates":[[[-73.99,40.73]]]}' }),
      ar('AR0001', 'plan48B-B3a-20261119-a1'), ar('AR0030', 'plan48L1-L2-20261126', { era: 'lenape-homeland' })],
    AREA_HOOKS: [AREA_SHEET_HEADERS.AREA_HOOKS,
      ah('AH0001', 'plan48B-B2-20261119-a1', { source_file: cell('https://archive.org/download/x.txt', { links: ['https://archive.org/download/x.txt'] }),
        link: cell('https://archive.org/details/x', { links: ['https://archive.org/details/x'], apiHyperlinkOnly: true }) }),
      ah('AH0034', 'plan48L1-L5-20261129', { hook: 'In 1922 the historian "Bolton" thought, a path ran here' })],
    QUEUE: [['status', 'claimed_at_utc']], STORY_QUEUE: [['status', 'claimed_at_utc']], REWRITE_QUEUE: [['status', 'claimed_at_utc']],
  });
  const status = w.makeSpreadsheet('NYC nightly status', { status: [[cell('run_utc')]], verify: [[cell('run')]],
    selftest: [[cell('time_utc'), cell('check'), cell('result'), cell('detail')]] });
  Object.assign(w.props, { DB_URL: 'https://db.example/rest/v1', PRIVATE_KEY: KEYS.der64, TRACKER_ID: tr.id, STATUS_SHEET_ID: status.id });
  const puts = [];
  w.db = (fn, body) => {
    if (fn === 'tonight') return { code: 200, json: { export_group: '2026-12-01', statement_timeout: '8s', open_batches: [],
      tabs: TABS.map(t => ({ tab: t, status: puts.some(p => p.tab === t) ? 'PASS' : 'MISSING', copy_id: 'c-20261201T150000Z-abcd1234' })) } };
    if (fn === 'put_tab') { puts.push(body); return { code: 200, json: { status: 'PASS' } }; }
    return { code: 200, json: { status: 'LOGGED' } };
  };
  return { w, tr, status, puts, ctx: load(w, 'export.gs') };
}
async function sendToDoor(db, body, group) {
  return withLoader(db, async c => (await c.query(`SELECT api.put_tab($1::date, $2, now() - interval '1 minute', $3, $4, $5::jsonb, $6::jsonb) AS r`,
    [group, body.copy_id, body.tab, body.client_version, JSON.stringify(body.headers), JSON.stringify(body.rows)])).rows[0].r);
}

test('plan 60: AREAS and AREA_HOOKS rows from export.gs arrive through the real door cell for cell, links in __urls', async () => {
  const { ctx, puts, tr } = world();
  ctx.verifyNow();
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await enableAreaTabs(db);
  for (const p of puts) assert.equal((await sendToDoor(db, p, g)).status, 'PASS', p.tab);
  for (const tab of ['AREAS', 'AREA_HOOKS']) {
    const stored = (await q(db, `SELECT row_key, row_raw FROM research.tab_row WHERE tab = $1 AND live ORDER BY sheet_row`, [tab])).rows;
    const sheet = tr.sheets[tab];
    assert.equal(stored.length, sheet.length - 1, tab);
    for (let i = 1; i < sheet.length; i++) AREA_SHEET_HEADERS[tab].forEach((h, k) => assert.equal(stored[i - 1].row_raw[h], sheet[i][k].v, `${tab} row ${i + 1} ${h}`));
  }
  const ah = (await q(db, `SELECT row_raw FROM research.tab_row WHERE tab = 'AREA_HOOKS' AND row_key = 'AH0001@plan48B-B2-20261119-a1'`)).rows[0].row_raw;
  assert.equal(ah.source_file__urls, '["https://archive.org/download/x.txt"]');
  assert.equal(ah.link__urls, '["https://archive.org/details/x"]');
});

test('7c: verifyRows_ combined hash per tab equals verify-combined.sql (row hashes equal verify.sql too)', async () => {
  const { ctx, puts, status } = world();
  ctx.verifyNow();
  const db = await freshDb({ with8: true }); const g = await nyDate(db);
  await enableAreaTabs(db);
  // only the three fixture tabs are enabled for this comparison
  await q(db, `UPDATE research.tab_schema SET enabled = (tab = ANY($1))`, [TABS]);
  for (const p of puts) assert.equal((await sendToDoor(db, p, g)).status, 'PASS', p.tab);
  const rows = status.sheets.verify.slice(1).map(r => r.map(c => c.v)).filter(r => r[1] !== '#complete');
  const fromDbRows = (await q(db, VERIFY_SQL)).rows.map(r => `${r.tab}|${r.row_key}|${r.sha256}`).sort();
  assert.deepEqual(rows.map(r => `${r[1]}|${r[2]}|${r[3]}`).sort(), fromDbRows);
  const sheetComb = Object.fromEntries(status.sheets.selftest.slice(1).map(r => r.map(c => c.v))
    .filter(r => r[1].startsWith('verify-combined ')).map(r => [r[1].slice('verify-combined '.length), r[3]]));
  const dbComb = Object.fromEntries((await q(db, COMBINED_SQL)).rows.map(r => [r.tab, r.combined_sha256]));
  assert.deepEqual(Object.keys(dbComb).sort(), [...TABS].sort());
  for (const t of TABS) assert.equal(sheetComb[t], dbComb[t], t);
  // the order trap: ST0010 sorts before ST001: in the whole-line order
  assert.ok(rows.some(r => r[2] === 'ST0010') && rows.some(r => r[2] === 'ST001'));
});
