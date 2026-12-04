// Shared helpers for the 0009 tests (plan 47 stage 4 part 1: story rows go through the database).
// Same rules as the 0006 tests: a throwaway local PostgreSQL 16+ server only, DB_TEST_ISOLATED=1.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { HOST, SUPER, REPO, q, freshDb, loader, headersFor } from '../0006/helpers.mjs';

export const M9 = '0009_writers.sql';
export const M9_DOWN = '0009_writers.down.sql';
const mig = f => fs.readFileSync(path.join(REPO, 'db/migrations', f), 'utf8');
export const HOOK_SQL = fs.readFileSync(path.join(import.meta.dirname, 'test_hook.sql'), 'utf8');

export async function dropWriterRoles() {
  for (const r of ['nyc_writer', 'nyc_wdoor']) await q('postgres', `DROP ROLE IF EXISTS ${r}`);
}

// ---- environment marker (contract C11, amendment 3: a one-row table tied to neon.branch_id) ----
// Locally neon.branch_id is a placeholder: the superuser sets it per database, so every connection (the writer's too)
// sees one branch id. 'local' keeps none. The marker itself is written by db/guard/env_mark.sql as the owner of research.
export const PROD_BRANCH = 'br-empty-recipe-b4exxhcy';
export const FAKE_BRANCH = 'br-test-rehearsal-000001';
const guardFile = f => fs.readFileSync(path.join(REPO, 'db/guard', f), 'utf8');
export const markSql = (env, branch = '') => guardFile('env_mark.sql').replaceAll('__ENV__', env).replaceAll('__BRANCH__', branch);
export const unmarkSql = (env, branch = '') => guardFile('env_unmark.sql').replaceAll('__ENV__', env).replaceAll('__BRANCH__', branch);
export const guardSql = target => guardFile('env_guard.sql').replaceAll('__TARGET__', target);
export const branchFor = env => (env === 'production' ? PROD_BRANCH : env === 'local' ? '' : FAKE_BRANCH);
// the database-level placeholder, as the superuser; '' or null removes it
export async function setBranch(db, id) {
  if (id) await q(db, `ALTER DATABASE "${db}" SET neon.branch_id = '${id}'`);
  else await q(db, `ALTER DATABASE "${db}" RESET neon.branch_id`);
}
export async function markEnv(db, env, { branch = branchFor(env), user = SUPER } = {}) {
  await setBranch(db, branch);
  await q(db, markSql(env, branch), [], user);
}
export const envNow = async db => (await q(db, `SELECT research.env_now() e`)).rows[0].e;

// 0001-0008, then the environment marker (contract C11, amendment 3), then 0009. writer: STORIES and STORY_TEXT owner = writer.
export async function freshDb9({ env = 'local', apply9 = true, writer = true, hook = false, seq = 900 } = {}) {
  const db = await freshDb({ with8: true });
  await dropWriterRoles();
  if (env) await markEnv(db, env);
  if (apply9) {
    await q(db, mig(M9));
    if (writer) await setWriterOwned(db, seq);
    if (hook) await q(db, HOOK_SQL);
  }
  return db;
}
export async function applyFile(db, f) { return q(db, mig(f)); }

// cutover item 11 in one transaction: the import lock first (round 2), then sequence restart + both owners
export async function setWriterOwned(db, seq = 900) {
  await q(db, `BEGIN; SELECT pg_advisory_xact_lock(hashtext('research.import')); ALTER SEQUENCE research.story_id_seq RESTART WITH ${seq};
    UPDATE research.tab_schema SET owner = 'writer' WHERE tab IN ('STORIES','STORY_TEXT'); COMMIT;`);
}

// A Data API call as the writer: authenticator, SET ROLE nyc_writer, sub nyc-writer.
export async function writer(db, opts = {}) {
  return loader(db, { sub: 'nyc-writer', role: 'nyc_writer', ...opts });
}
export async function withWriter(db, fn, opts) {
  const c = await writer(db, opts);
  try { return await fn(c); } finally { await c.end(); }
}

// ---- files ----
export const md5 = s => crypto.createHash('md5').update(Buffer.from(s, 'utf8')).digest('hex');
export const sha256 = s => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
const STORY_SKIP = h => h === 'story_id' || h === 'map_years (standing confirmed)' || h.endsWith('__urls');
export const STORY_FIELDS = headersFor('STORIES').filter(h => !STORY_SKIP(h));
export const TEXT_FIELDS = headersFor('STORY_TEXT').filter(h => h !== 'story_id');

export function storyObj(lead, run, extra = {}) {
  const o = { lead_id: lead };
  for (const h of STORY_FIELDS) o[h] = `${h} ${lead}`;
  o.original_link = `https://www.loc.gov/resource/${lead}/`;
  o['pointer_source (modern, credit only)'] = '';
  o.index_place_id = '';
  o.run_id = run;
  return { ...o, ...extra };
}
export function textObj(lead, run, extra = {}) {
  const o = {};
  for (const h of TEXT_FIELDS) o[h] = `${h} ${lead}`;
  return { ...o, lead_id: lead, run_id: run, ...extra };
}
// a result file (contract C2 + amendment 1): story or prescreen, n stories
export function resultObj({ a = 1, kind = 'story', run = 'run-20261201T234500Z', n = 2, unit = 'ST-MN10-1902', files = 1, summary = 1 } = {}) {
  const leads = Array.from({ length: kind === 'story' ? n : 0 }, (_, i) => `l${a}-${i + 1}`);
  const key = (d, i) => `A${a}.${d}.${i}`;
  const runlog = kind === 'story'
    ? [{ time: "'2026-12-01T23:59:00Z", run_id: run, unit_id: unit, note: `story-run: unit ${unit}, delights A0 B0 | key:${key('runlog', 1)}` }]
    : [{ time: "'2026-12-01T23:46:00Z", run_id: run, unit_id: 'prescreen', note: `prescreen-run: start | key:${key('runlog', 1)}` },
       { time: "'2026-12-01T23:55:00Z", run_id: run, unit_id: 'prescreen', note: `prescreen-run: end done - | skipped - | key:${key('runlog', 2)}` }];
  return {
    format: 'nyc-result/2', assignment_id: `A${a}`, kind, run_id: run,
    stories: leads.map(l => storyObj(l, run)),
    story_text: leads.map(l => textObj(l, run)),
    logs: {
      runlog,
      summary: Array.from({ length: kind === 'story' ? summary : 0 }, (_, i) => ({ counts: 'D0 R2', log_key: key('summary', i + 1) })),
      files: Array.from({ length: files }, (_, i) => ({ key: unit, file: `f${i}`, log_key: key('files', i + 1) })),
    },
    queue: { unit, note: 'opaque' },
  };
}
let fileN = 0;
export function fileArgs(obj, { id = `drv-${process.pid}-${++fileN}`, name, text } = {}) {
  const content = text ?? JSON.stringify(obj);
  return { id, name: name ?? (obj.format === 'nyc-edit/1' ? `edit__20261204-0900__claude.json` : `result__${obj.assignment_id}.json`),
    modified: '2026-12-02T05:00:00Z', md5: md5(content), sha: sha256(content), content };
}
export async function putResult(c, f) {
  const r = await c.query('SELECT api.put_result($1, $2, $3::timestamptz, $4, $5, $6) AS r', [f.id, f.name, f.modified, f.md5, f.sha, f.content]);
  return r.rows[0].r;
}
export async function putEdit(c, f) {
  const r = await c.query('SELECT api.put_edit($1, $2, $3::timestamptz, $4, $5, $6) AS r', [f.id, f.name, f.modified, f.md5, f.sha, f.content]);
  return r.rows[0].r;
}
export const call = async (c, fn, args = []) =>
  (await c.query(`SELECT api.${fn}(${args.map((_, i) => '$' + (i + 1)).join(', ')}) AS r`, args)).rows[0].r;

// INDEX rows loaded by the owner (a TAB-INDEX batch); rows: [{candidate_id, place_id, year, disposition}]
export async function loadIndex(db, rows) {
  const hs = headersFor('INDEX');
  const raws = rows.map(r => { const o = {}; for (const h of hs) o[h] = r[h] ?? ''; return o; });
  const c = new pg.Client({ host: HOST, user: SUPER, database: db });
  await c.connect();
  try {
    await c.query('BEGIN');
    const b = (await c.query(`SELECT research.begin_import('nyc', 'TAB-INDEX', $1::jsonb, now()) b`,
      [JSON.stringify({ tabs: { INDEX: raws.map(r => r.candidate_id) }, headers: { INDEX: hs } })])).rows[0].b;
    let sr = 2;
    for (const r of raws) await c.query(`INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw) VALUES ('nyc', $1, 'INDEX', $2, $3, $4)`, [b, r.candidate_id, sr++, JSON.stringify(r)]);
    await c.query('SELECT research.finish_import($1)', [b]);
    await c.query('COMMIT');
  } finally { await c.end(); }
}
export async function liveRows(db, tab) {
  return (await q(db, `SELECT t.row_key, t.row_raw FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id
     AND b.state = 'applied' WHERE t.tab = $1 AND t.live ORDER BY t.row_key`, [tab])).rows;
}
export { q, HOST, SUPER, headersFor };
