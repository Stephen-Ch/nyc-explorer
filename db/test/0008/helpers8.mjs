// Shared helpers for the 0008 tests (plan 60, All-eras data feed): the two earlier-era tabs and the read-only reader.
import pg from 'pg';
import { HOST, q } from '../0006/helpers.mjs';

// Exact header rows, read from the tracker Dec 1 2026 (Sheets connector, plan 60 step 0).
export const AREA_SHEET_HEADERS = {
  AREAS: ['area_id','era','name_shown','period_name','name_note','kind','first_year','last_year','start_unknown','closed_unknown',
    'owner','owner_source','shape_type','shape_confidence','shape_geojson','radius_m','shape_source','source_licence',
    'placement_offset_m','counted_blocks','today_words','sources','source_file','checker_file','area_ok','app_ok','phaseA_id',
    'checked_utc','run_id','notes'],
  AREA_HOOKS: ['area_hook_id','area_id','row_kind','era','story_date','hook','story','story_status','source','source_file',
    'line_ref','link','exact_quote','verdict','lead_check','checker_file','hook_ok','topics','checked_utc','run_id','notes'],
};
// step 0: AREA_HOOKS has cell links in source_file and link; AREAS has none
export const AREA_LINK_COLUMNS = { AREA_HOOKS: ['source_file', 'link'] };
export function areaHeaders(tab) {
  const out = [];
  for (const h of AREA_SHEET_HEADERS[tab]) { out.push(h); if ((AREA_LINK_COLUMNS[tab] || []).includes(h)) out.push(h + '__urls'); }
  return out;
}
export const NEW_TABS = ['AREAS', 'AREA_HOOKS'];
export const OLD_TABS = ['STORIES', 'DELIGHTS', 'INDEX', 'STORY_TEXT', 'PLACE_HOOKS', 'PEOPLE', 'NAME_LINKS', 'NUMBER_MAP'];

// one AREAS or AREA_HOOKS row object; id number, run id, era and checked time can be chosen
export function areaRow(tab, i, { run = 'plan48B-B2-20261119-a1', era = '1819', checked = '2026-11-19T17:12:00Z', extra = {} } = {}) {
  const o = {};
  for (const h of areaHeaders(tab)) o[h] = h.endsWith('__urls') ? '[]' : `${h} ${i}`;
  const id = String(i).padStart(4, '0');
  if (tab === 'AREAS') Object.assign(o, { area_id: `AR${id}` });
  else Object.assign(o, { area_hook_id: `AH${id}`, area_id: `AR${id}` });
  return { ...o, era, run_id: run, checked_utc: checked, ...extra };
}
export const areaPayload = (tab, objs) => objs.map((o, k) => ({ r: o.__r ?? k + 2, c: areaHeaders(tab).map(h => o[h] ?? '') }));

export async function enableAreaTabs(db) { await q(db, `UPDATE research.tab_schema SET enabled = true WHERE tab IN ('AREAS','AREA_HOOKS')`); }

// a session logged in as nyc_reader (the test server uses trust auth; Claude turns LOGIN on for the session)
export async function asReader(db, fn) {
  await q(db, `ALTER ROLE nyc_reader LOGIN`);
  const c = new pg.Client({ host: HOST, user: 'nyc_reader', database: db });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); await q(db, `ALTER ROLE nyc_reader NOLOGIN`); }
}
