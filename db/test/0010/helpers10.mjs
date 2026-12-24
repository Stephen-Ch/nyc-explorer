// Shared helpers for the 0010 tests (plan 47 stage 4 part 2: the story queue moves into the database).
// Same rules as the 0006 and 0009 tests: a throwaway local PostgreSQL 16+ server only, DB_TEST_ISOLATED=1.
// The queue's clock is research.q_now(); test_clock.sql (local marker only) lets each session set it with test.now.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { HOST, SUPER, REPO, q, freshDb, loader, headersFor } from '../0006/helpers.mjs';
import { freshDb9, setWriterOwned, writer, md5, sha256, resultObj, fileArgs, putResult, storyObj, textObj,
  markEnv, dropWriterRoles, HOOK_SQL } from '../0009/helpers9.mjs';

export const M10 = '0010_queue.sql';
export const M10_DOWN = '0010_queue.down.sql';
const mig = f => fs.readFileSync(path.join(REPO, 'db/migrations', f), 'utf8');
export const CLOCK_SQL = fs.readFileSync(path.join(import.meta.dirname, 'test_clock.sql'), 'utf8');
export const applyFile = (db, f) => q(db, mig(f));

// ---- a database with 0001-0010 ----
// stories: STORIES rows loaded as a copy batch (TAB-STORIES) before the tabs become writer-owned (cutover item 11).
export async function freshDb10({ apply10 = true, stories = [], writerOwned = true, clock = true, seq = 2000, env = 'local' } = {}) {
  const db = await freshDb9({ env, apply9: true, writer: false });
  if (stories.length) await loadStories(db, stories);
  if (writerOwned) await setWriterOwned(db, seq);
  if (apply10) {
    await q(db, mig(M10));
    if (clock) await q(db, CLOCK_SQL);
  }
  return db;
}

// STORIES rows as the copy would have them: [{story_id, zone, story_date, tier, notes, added}]
export function storyRow(r) {
  const o = {};
  for (const h of headersFor('STORIES')) o[h] = h.endsWith('__urls') ? '[]' : '';
  o.story_id = r.story_id; o.zone = r.zone ?? 'MN12'; o.story_date = r.story_date ?? '1855-01-01';
  o['tier (delight/record)'] = r.tier ?? 'record'; o.notes = r.notes ?? ''; o.added = r.added ?? '2026-11-20';
  o.place = `place ${r.story_id}`;
  return o;
}
export async function loadStories(db, rows) {
  const raws = rows.map(storyRow);
  const c = new pg.Client({ host: HOST, user: SUPER, database: db });
  await c.connect();
  try {
    await c.query('BEGIN');
    const b = (await c.query(`SELECT research.begin_import('nyc', 'TAB-STORIES', $1::jsonb, now()) b`,
      [JSON.stringify({ tabs: { STORIES: raws.map(r => r.story_id) }, headers: { STORIES: headersFor('STORIES') } })])).rows[0].b;
    let sr = 2;
    for (const r of raws) await c.query(`INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw) VALUES ('nyc', $1, 'STORIES', $2, $3, $4)`, [b, r.story_id, sr++, JSON.stringify(r)]);
    await c.query('SELECT research.finish_import($1)', [b]);
    await c.query('COMMIT');
  } finally { await c.end(); }
}

// ---- the queue as the load would leave it (section 7), written directly by the owner ----
// units: [{unit_id, zone, year, status, runs, zero_runs, attempts, blocked_n, notes, focus, before_focus}]
// slots: ['19:45', ...] local New York times; cap, base, paused; seen: [ids done before cutover]; holds: [ids]
export async function seedQueue(db, { units = [], slots = ['19:45', '20:45', '21:45', '22:45', '23:45'], cap = 88, base = 80,
  paused = false, seen = [], holds = [], now = null, started = '2026-12-10T05:00:00Z' } = {}) {
  const c = await owner(db, now);
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('nyc.queue_source', 'load', true), set_config('nyc.queue_editor', 'test-load', true)`);
    await c.query(`UPDATE research.queue_state SET round_cap = $1, round_base = $2, paused = $3, paused_changed_utc = $4::timestamptz, started_utc = $4::timestamptz`, [cap, base, paused, started]);
    let order = 1;
    for (const u of units) {
      const m = /^ST-(SQ|N|S|E|W|MN\d\d)-(\d{4})$/.exec(u.unit_id);
      await c.query(`INSERT INTO research.story_unit (unit_id, zone, year, sheet_order, status, runs, zero_runs, attempts, blocked_n, notes, focus, before_focus)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [u.unit_id, u.zone ?? m[1], u.year ?? Number(m[2]), u.sheet_order ?? order++, u.status ?? 'open', u.runs ?? 0, u.zero_runs ?? 0,
         u.attempts ?? 0, u.blocked_n ?? 0, u.notes ?? '', u.focus ?? '', u.before_focus ?? '']);
    }
    for (const s of slots) await c.query(`INSERT INTO research.story_slot (local_time) VALUES ($1::time)`, [s]);
    for (const id of seen) await c.query(`INSERT INTO research.prescreen_seen (story_id, done_utc, assignment_id) VALUES ($1, research.q_now(), 'before-cutover')`, [id]);
    for (const id of holds) await c.query(`INSERT INTO research.story_hold (story_id, reason, source) VALUES ($1, 'plan 85 hold', 'test')`, [id]);
    await c.query('COMMIT');
  } finally { await c.end(); }
}

// ---- sessions ----
// owner (superuser) session with the queue clock set
export async function owner(db, now = null) {
  const c = new pg.Client({ host: HOST, user: SUPER, database: db });
  await c.connect();
  if (now) await c.query(`SELECT set_config('test.now', $1, false)`, [now]);
  return c;
}
// the writer through the Data API (authenticator, SET ROLE nyc_writer, sub nyc-writer), clock set
export async function wr(db, now = null, opts = {}) {
  const c = await writer(db, opts);
  if (now) await c.query(`SELECT set_config('test.now', $1, false)`, [now]);
  return c;
}
export async function withWr(db, now, fn, opts) {
  const c = await wr(db, now, opts);
  try { return await fn(c); } finally { await c.end(); }
}
export const setNow = (c, now) => c.query(`SELECT set_config('test.now', $1, false)`, [now]);
export async function nextAssignment(c) { return (await c.query('SELECT api.next_assignment() AS r')).rows[0].r; }
export async function qa(db, now) { return withWr(db, now, c => nextAssignment(c)); }

// ---- time: New York local slot times on a given New York date ----
// nyUtc('2026-12-23', '19:45') -> ISO UTC of that New York wall time
export async function nyUtc(db, date, time) {
  return (await q(db, `SELECT to_char((($1::date + $2::time) AT TIME ZONE 'America/New_York') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') t`, [date, time])).rows[0].t;
}
export const plusMin = (iso, m) => new Date(Date.parse(iso) + m * 60000).toISOString().replace('.000Z', 'Z');
export const runIdAt = iso => 'run-' + iso.replace(/[-:]/g, '').replace(/\.\d+/, '').replace('Z', 'Z');
// a fixed evening for most tests (EST, UTC-5): 7:45pm New York = 00:45Z next day
export const DAY = '2026-12-10';

// ---- queue edit files ----
export function qeditFile(changes, { kind = 'qedit', editor = 'claude', why = 'test', id, stamp = '20261210-1500', text } = {}) {
  const obj = { format: 'nyc-qedit/1', editor, why, changes };
  const content = text ?? JSON.stringify(obj);
  return { id: id ?? `qf-${process.pid}-${++qn}`, name: `${kind}__${stamp}__${editor}.json`, modified: '2026-12-10T20:00:00Z',
    md5: md5(content), sha: sha256(content), content };
}
let qn = 0;
export async function putQueueEdit(c, f) {
  return (await c.query('SELECT api.put_queue_edit($1, $2, $3::timestamptz, $4, $5, $6) AS r', [f.id, f.name, f.modified, f.md5, f.sha, f.content])).rows[0].r;
}

// ---- result files for the hook (contract C2), built on the 0009 helper ----
// story: {a, unit, run, stories: [{lead, zone, story_date, tier, notes}], queue: {...}}; prescreen: {a, run, done, skipped}
export function storyResult({ a, unit, run, stories = [], queue = {}, runlogNote, runlogUnit }) {
  const r = resultObj({ a, kind: 'story', run, n: 0, unit });
  r.stories = stories.map(s => storyObj(s.lead, run, { zone: s.zone ?? 'MN12', story_date: s.story_date ?? '1855-01-01',
    'tier (delight/record)': s.tier ?? 'record', notes: s.notes ?? `lead ${s.lead}` }));
  r.story_text = stories.map(s => textObj(s.lead, run));
  r.logs.runlog = [{ time: "'2026-12-11T01:20:00Z", run_id: run, unit_id: runlogUnit ?? unit,
    note: `${runlogNote ?? `story-run: unit ${unit}, delights A0 B0`} | key:A${a}.runlog.1` }];
  r.queue = { unit_id: unit, opened: 5, refused: 0, leads_to_skeptics: 6, left_to_do: [], not_reached: [], ...queue };
  return r;
}
export function prescreenResult({ a, run, done = [], skipped = [], startNote, endNote, rows }) {
  const r = resultObj({ a, kind: 'prescreen', run, n: 0, unit: 'prescreen', files: 1 });
  const ids = l => (l.length ? l.join(',') : '-');
  r.logs.runlog = rows ?? [
    { time: "'2026-12-11T01:46:00Z", run_id: run, unit_id: 'prescreen', note: `${startNote ?? 'prescreen-run: start'} | key:A${a}.runlog.1` },
    { time: "'2026-12-11T01:55:00Z", run_id: run, unit_id: 'prescreen', note: `${endNote ?? `prescreen-run: end done ${ids(done)} | skipped ${ids(skipped)}`} | key:A${a}.runlog.2` }];
  r.queue = { done, skipped };
  return r;
}
export async function sendResult(db, obj, now) {
  return withWr(db, now, c => putResult(c, fileArgs(obj)));
}

// ---- reads ----
export const unit = async (db, id) => (await q(db, `SELECT * FROM research.story_unit WHERE unit_id = $1`, [id])).rows[0];
export const assignments = async db => (await q(db, `SELECT * FROM research.assignment ORDER BY assignment_num`)).rows;
export const events = async (db, source) => (await q(db, `SELECT * FROM research.queue_event ${source ? 'WHERE source = $1' : ''} ORDER BY event_id`, source ? [source] : [])).rows;
export const state = async db => (await q(db, `SELECT * FROM research.queue_state`)).rows[0];
export async function alarm(db, now) {
  const c = await owner(db, now);
  try { return (await c.query('SELECT research.queue_alarm() AS a')).rows[0].a; } finally { await c.end(); }
}

// The Dec 3 style fixture (draft 11 section 9 start): every box unit done, ST-MN12-1852 partial and two later district
// units open, 13 rows pending hand-read (ST943 ... ST962) all added the same day; cap 88, base 80.
export const PENDING = ['ST943', 'ST945', 'ST947', 'ST949', 'ST950', 'ST951', 'ST952', 'ST953', 'ST955', 'ST956', 'ST958', 'ST959', 'ST962'];
export function dec3Units() {
  const u = [];
  for (const z of ['SQ', 'N', 'S', 'W', 'E']) for (const y of [1852, 1877, 1902]) u.push({ unit_id: `ST-${z}-${y}`, status: 'done', runs: 3 });
  u.push({ unit_id: 'ST-MN03-1852', status: 'wait-places' });
  u.push({ unit_id: 'ST-MN06-1852', status: 'wait-paywall' });
  u.push({ unit_id: 'ST-MN07-1877', status: 'stopped' });
  u.push({ unit_id: 'ST-MN12-1852', status: 'partial', runs: 2, notes: 'blocked:0 | left: Pfaff' });
  u.push({ unit_id: 'ST-MN12-1902', status: 'open' });
  u.push({ unit_id: 'ST-MN14-1877', status: 'open' });
  return u;
}
export const dec3Stories = () => PENDING.map(id => ({ story_id: id, zone: 'MN01', story_date: '1925-03-01', notes: `lead x | pending hand-read`, added: '2026-11-30' }));
export { q, HOST, SUPER, md5, sha256, fileArgs, putResult, headersFor };
// the sheet copy has caught up (as after mirrorCheck in queue.gs): copy cursors at the newest write events
export async function mirrored(db) {
  await q(db, `INSERT INTO research.copy_cursor (tab, event_id)
    SELECT t, coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = t), 0) FROM unnest(ARRAY['STORIES','STORY_TEXT']) t
    ON CONFLICT (tab) DO UPDATE SET event_id = excluded.event_id, utc = now()`);
}
