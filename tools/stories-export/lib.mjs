// Plan 41 step 3: export the frozen story list to content/stories.v1.json.
// Reads only the snapshot folder files and the fit. Never re-picks stories.
// Plan 60 (All-eras data feed): the same rules read the CSVs pulled from the database (tools/db-pull); the newest story
// text is now the row with the HIGHEST run_id (was: the last row in sheet order). exportAll() builds the all-era file
// stories-all.v1.json (not served). Every input and output is hashed (inputHashes).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { fileURLToPath } from 'node:url';

const HOOK = 'hook (fresh wording)';
const NEED = {
  stories: ['story_id', HOOK, 'original_source', 'original_link', 'notes'],
  text: ['story_id', 'run_id', 'story_text', 'style_check'],
  areas: ['area_id', 'era', 'name_shown', 'kind', 'first_year', 'last_year', 'area_ok', 'app_ok', 'checked_utc', 'run_id'],
  hooks: ['area_hook_id', 'area_id', 'row_kind', 'era', 'story_date', 'hook', 'story_status', 'hook_ok', 'checked_utc', 'run_id'],
  points: ['kind', 'id', 'place_id', 'name', 'confidence', 'in_box'],
  latlon: ['kind', 'id', 'place_id', 'lat', 'lon', 'confidence'],
  names: ['place_id', 'era', 'name', 'evidence'],
  index: ['candidate_id', 'place_id', 'year', 'disposition', 'interests'],
  extra: ['era', 'place_id', 'slugs'],
};

// Plan 62: the 22 interest slugs, as in core.interest (migrations 0001 + 0003; 19th-century-history removed there).
export const INTEREST_SLUGS = Object.freeze([
  'african-american-history', 'architecture', 'arts-bohemia', 'chinese-history', 'commerce-industry', 'crime-scandal',
  'food-drink', 'immigration', 'irish-history', 'italian-history', 'jewish-history', 'labor-history', 'lgbtq-history',
  'music-nightlife', 'native-american-history', 'politics-civic', 'protest-activism', 'public-art', 'religion',
  'theater-entertainment', 'waterfront-maritime', 'womens-history',
]);
const SLUG_SET = new Set(INTEREST_SLUGS);

// Plan 64: four more interests that live only in repo files (core.interest stays at 22). interests-extra.json is the
// catalog (slug -> label, also copied into walk-core.js INTEREST_LABELS); extra-interests.csv holds the tags.
export const EXTRA_LABELS = Object.freeze(JSON.parse(fs.readFileSync(fileURLToPath(new URL('./interests-extra.json', import.meta.url)), 'utf8')));
const EXTRA_SET = new Set(Object.keys(EXTRA_LABELS));
for (const s of EXTRA_SET) if (SLUG_SET.has(s)) throw new Error(`interests-extra.json: ${s} is already one of the 22`);

// Plan 64: the tags file (era, place_id, slugs). Every row is checked (exact 4-digit era, catalog slugs only, no
// duplicate (era, place_id), at least one slug); a row of THIS era must name a place in the points file. Rows of other
// eras are otherwise ignored. Returns Map place_id -> Set of slugs for this era.
function readExtra(file, era, points) {
  const out = new Map(), seen = new Set();
  for (const r of readCsv(file, 'extra')) {
    const e = r.era, pid = r.place_id.trim();
    if (!pid) throw new Error(`extra interests: blank place_id on a ${e} row`);
    if (!/^\d{4}$/.test(e)) throw new Error(`extra interests: bad era "${e}" for ${pid}`);
    if (seen.has(e + '|' + pid)) throw new Error(`extra interests: duplicate row ${e} ${pid}`);
    seen.add(e + '|' + pid);
    const slugs = r.slugs.split(';').map(x => x.trim()).filter(Boolean);
    if (!slugs.length) throw new Error(`extra interests: ${e} ${pid} has no slugs`);
    for (const slug of slugs) if (!EXTRA_SET.has(slug)) throw new Error(`extra interests: ${e} ${pid}: "${slug}" is not in interests-extra.json`);
    if (e !== String(era)) continue;
    if (!points.has('place|' + pid)) throw new Error(`extra interests: ${pid} (${e}) is not a place in the points file`);
    out.set(pid, new Set(slugs));
  }
  return out;
}

// Plan 62: place_id -> sorted interests, from the INDEX rows of this era that are not dropped. A slug outside the 22
// on one of those rows stops the export; other years are not read.
function readInterests(file, era) {
  const out = new Map();
  for (const r of readCsv(file, 'index')) {
    if (r.year.trim() !== String(era) || r.disposition.trim().toLowerCase() === 'dropped') continue;
    const pid = r.place_id.trim();
    if (!pid) throw new Error(`INDEX ${r.candidate_id}: blank place_id on a kept ${era} row`);
    if (!out.has(pid)) out.set(pid, new Set());
    for (const raw of r.interests.split(';')) {
      const slug = raw.trim();
      if (!slug) continue;
      if (!SLUG_SET.has(slug)) throw new Error(`${pid}: interest "${slug}" is not one of the 22 (INDEX ${r.candidate_id}; plan 64 slugs go in extra-interests.csv)`);
      out.get(pid).add(slug);
    }
  }
  // A year written another way (1877.0) or the wrong file would give every place an empty list: stop instead.
  if (!out.size) throw new Error(`INDEX: no kept rows for ${era} (check the year column and the file)`);
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

function readCsv(file, kind) {
  const rows = parse(fs.readFileSync(file, 'utf8'), { bom: true, relax_column_count: true });
  const header = rows[0] ?? [];
  const dup = header.find((h, i) => h !== '' && header.indexOf(h) !== i);
  if (dup) throw new Error(`${kind}: duplicate header "${dup}" in ${file}`);
  for (const h of NEED[kind]) if (!header.includes(h)) throw new Error(`${kind}: missing header "${h}" in ${file}`);
  return rows.slice(1).filter(r => r.some(c => c !== '')).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

function uniqueBy(rows, key, label) {
  const m = new Map();
  for (const r of rows) {
    if (m.has(r[key])) throw new Error(`${label}: duplicate id ${r[key]}`);
    m.set(r[key], r);
  }
  return m;
}

export function lastHookOk(notes) {
  // Every hook_ok marker must read cleanly as yes or no; one unreadable marker = not approved.
  const s = String(notes);
  const marks = [...s.matchAll(/\bhook_ok\b/gi)];
  let last = null;
  for (const m of marks) {
    const v = s.slice(m.index + m[0].length).match(/^[\s:=\-–—]*(yes|no)(?![\w/])/i);
    if (!v) return null;
    last = v[1].toLowerCase();
  }
  return last;
}

export function cleanLink(raw) {
  let s = String(raw ?? '').trim();
  if (s.startsWith('http://www.loc.gov/')) s = 'https://' + s.slice('http://'.length);
  if (!s.startsWith('https://') || /[\s"'<>`\\]/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  return u.href;
}

function readList(file) {
  const [era, count, ...ids] = fs.readFileSync(file, 'utf8').trim().split(/\s+/);
  if (!/^\d{4}$/.test(era)) throw new Error(`story list: bad era "${era}"`);
  if (Number(count) !== ids.length) throw new Error(`story list: count ${count} but ${ids.length} ids`);
  const seen = new Set();
  for (const id of ids) { if (seen.has(id)) throw new Error(`story list: duplicate id ${id}`); seen.add(id); }
  return { era: Number(era), ids };
}

const req = (v, what, id) => {
  const s = String(v ?? '').trim();
  if (!s) throw new Error(`${id}: empty required field ${what}`);
  return s;
};

// Amendment A1: per-era pin names. Returns Map place_id -> name for this era.
function readEraNames(file, era, points) {
  const out = new Map(), seen = new Set();
  if (!file) return out;
  for (const r of readCsv(file, 'names')) {
    const pid = r.place_id.trim(), e = r.era.trim();
    if (!/^\d{4}$/.test(e)) throw new Error(`era names: bad era "${r.era}" for ${pid}`);
    const name = req(r.name, 'name', pid);
    req(r.evidence, 'evidence', pid);
    if (seen.has(pid + '|' + e)) throw new Error(`era names: duplicate ${pid} ${e}`);
    seen.add(pid + '|' + e);
    if (!points.has('place|' + pid)) throw new Error(`era names: ${pid} is not a place in the points file`);
    if (Number(e) === era) out.set(pid, name);
  }
  return out;
}

// Plan 60: the newest STORY_TEXT row per story is the one with the highest run_id, compared byte-wise (run ids are
// run-YYYYMMDDTHHMMSSZ, so this is time order). Two rows of one story with the same run_id stop the export.
export function newestTexts(rows) {
  const out = new Map();
  for (const r of rows) {
    if (!String(r.run_id).trim()) throw new Error(`${r.story_id}: a STORY_TEXT row has no run_id (the newest text is picked by run_id)`);
    const cur = out.get(r.story_id);
    if (!cur) { out.set(r.story_id, r); continue; }
    const c = Buffer.compare(Buffer.from(r.run_id, 'utf8'), Buffer.from(cur.run_id, 'utf8'));
    if (c === 0) throw new Error(`${r.story_id}: two STORY_TEXT rows with run_id ${r.run_id}`);
    if (c > 0) out.set(r.story_id, r);
  }
  return out;
}

const textOk = t => /^ok\b/i.test(t.style_check.trim());
// Why a story goes out without its text (panel plan 3, A34). Leaving out a failed text is on purpose; saying nothing was not.
function noTextReason(newest, rows) {
  if (!newest) return 'no text row';
  const older = rows.filter(r => r !== newest && textOk(r) && r.story_text.trim()).map(r => r.run_id).sort().pop();
  return (textOk(newest) ? `newest text ok but blank (${newest.run_id})` : `newest text not ok (${newest.run_id}: "${newest.style_check.trim()}")`) +
    (older ? `; an older ok text exists (${older})` : '');
}

/** The ids that had a text in the previous export file and have none in the new groups (also when the story is gone). */
export function lostTexts(previous, groups) {
  const withText = gs => new Set(gs.flatMap(g => g.stories).filter(s => String(s.text ?? '').trim()).map(s => s.id));
  const now = withText(groups);
  return [...withText(previous.groups)].filter(id => !now.has(id)).sort();
}

export function exportStories({ storyList, storiesCsv, storyTextCsv, pointsCsv, latlonCsv, eraNamesCsv, indexCsv, extraInterestsCsv }) {
  const { era, ids } = readList(storyList);
  const stories = uniqueBy(readCsv(storiesCsv, 'stories'), 'story_id', 'stories');
  const textRows = readCsv(storyTextCsv, 'text');
  const newestText = newestTexts(textRows);
  const key = r => r.kind + '|' + r.id;
  const points = uniqueBy(readCsv(pointsCsv, 'points').map(r => ({ ...r, k: key(r) })), 'k', 'points');
  const latlon = uniqueBy(readCsv(latlonCsv, 'latlon').map(r => ({ ...r, k: key(r) })), 'k', 'latlon');

  const eraNames = readEraNames(eraNamesCsv, era, points);
  // Plan 62: interests only when the INDEX pull is given (export.mjs always gives it).
  const interests = indexCsv ? readInterests(indexCsv, era) : null;
  // Plan 64: extra tags only when the tags file is given (export.mjs always gives it).
  const extra = extraInterestsCsv ? readExtra(extraInterestsCsv, era, points) : null;
  const dropped = [], linksDropped = [], noText = [], groups = new Map();
  for (const id of ids) {
    const s = stories.get(id);
    if (!s) throw new Error(`${id}: listed but not in STORIES pull`);
    const hook = req(s[HOOK], 'hook', id);
    const source = req(s.original_source, 'source', id);
    const sp = points.get('story|' + id);
    if (!sp) throw new Error(`${id}: no story point in points file`);
    const gid = sp.place_id.trim() || id;
    const gp = sp.place_id.trim() ? points.get('place|' + gid) : sp;
    const gl = latlon.get(sp.place_id.trim() ? 'place|' + gid : 'story|' + id);
    if (!gp || !gl) throw new Error(`${id}: no point for group ${gid}`);

    if (lastHookOk(s.notes) !== 'yes') { dropped.push({ id, reason: 'hook_ok not yes' }); continue; }
    if (gp.in_box.trim().toLowerCase() !== 'yes') { dropped.push({ id, reason: 'outside box' }); continue; }

    const link = cleanLink(s.original_link);
    if (!link) linksDropped.push({ id, link: s.original_link });
    const t = newestText.get(id);
    const text = t && textOk(t) && t.story_text.trim() ? t.story_text : null;
    if (!text) noText.push({ id, reason: noTextReason(t, textRows.filter(x => x.story_id === id)) });

    if (!groups.has(gid)) {
      const lat = gl.lat.trim() === '' ? NaN : Number(gl.lat), lng = gl.lon.trim() === '' ? NaN : Number(gl.lon);
      // Launch area is around Union Square; anything far outside Manhattan is a data error.
      if (!(lat > 40.6 && lat < 40.9 && lng > -74.1 && lng < -73.9)) throw new Error(`${gid}: bad lat/lng "${gl.lat}", "${gl.lon}"`);
      const conf = req(gl.confidence, 'confidence', gid).toLowerCase();
      const group = { id: gid, name: req(gp.name, 'name', gid), lat, lng, approx: conf !== 'high' };
      if (interests || extra) group.interests = [...new Set([...(interests?.get(gid) ?? []), ...(extra?.get(gid) ?? [])])].sort();
      group.stories = [];
      groups.set(gid, group);
    }
    groups.get(gid).stories.push({ id, hook, text, source, link });
  }

  // Plan 64: a tags-file place with no exported group this era (its stories dropped out) is reported, not an error.
  const extraSkipped = extra ? [...extra.keys()].filter(pid => !groups.has(pid)).sort() : [];
  let namesReplaced = 0;
  for (const [pid, name] of eraNames) {
    const g = groups.get(pid);
    if (!g) throw new Error(`era names: ${pid} has no exported group in ${era}`);
    g.name = name; namesReplaced++;
  }
  const sorted = [...groups.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const g of sorted) g.stories.sort((a, b) => a.id.localeCompare(b.id));
  return { version: 1, era, groups: sorted, dropped, linksDropped, noText, namesReplaced, extraSkipped };
}

// ---------------------------------------------------------------- plan 60: hashes and the all-era file

export const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** SHA-256 of every input file given (name -> path); missing optional inputs are left out. */
export function inputHashes(files) {
  return Object.fromEntries(Object.entries(files).filter(([, f]) => f).map(([k, f]) => [k, sha256File(f)]));
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
// plan 48 phase B: one id = one area (or hook) in one era; every new row for an id is a full copy with changes, so the
// row with the latest checked_utc is the current one and older rows are history. Any other time format, a tie, or one
// id in two eras stops the export.
function latestById(rows, idCol, label) {
  const out = new Map();
  for (const r of rows) {
    const id = r[idCol].trim();
    if (!ISO_UTC.test(r.checked_utc.trim())) throw new Error(`${label} ${id}: checked_utc "${r.checked_utc}" is not YYYY-MM-DDTHH:MM:SSZ`);
    const cur = out.get(id);
    if (!cur) { out.set(id, r); continue; }
    if (cur.era.trim() !== r.era.trim()) throw new Error(`${label} ${id}: one id in two eras (${cur.era}, ${r.era})`);
    if (cur.checked_utc.trim() === r.checked_utc.trim()) throw new Error(`${label} ${id}: two rows with checked_utc ${r.checked_utc}`);
    if (r.checked_utc.trim() > cur.checked_utc.trim()) out.set(id, r);
  }
  return out;
}

/**
 * The all-era file (plan 60, not served): every STORIES row, and one item per area id and per area-hook id. No filtering:
 * items with app_ok no are kept and marked (Stephen, Dec 1). `placed` is true only where the points file has a point
 * (today the 1877 stories only). STORIES has no app_ok column, so a story's app_ok is null; an area hook takes its
 * area's app_ok (null if the area is missing).
 */
export function exportAll({ storiesCsv, storyTextCsv, areasCsv, areaHooksCsv, pointsCsv, latlonCsv }) {
  const stories = readCsv(storiesCsv, 'stories');
  uniqueBy(stories, 'story_id', 'stories');
  const texts = newestTexts(readCsv(storyTextCsv, 'text'));
  const key = r => r.kind + '|' + r.id;
  const points = uniqueBy(readCsv(pointsCsv, 'points').map(r => ({ ...r, k: key(r) })), 'k', 'points');
  const latlon = uniqueBy(readCsv(latlonCsv, 'latlon').map(r => ({ ...r, k: key(r) })), 'k', 'latlon');
  const areas = latestById(readCsv(areasCsv, 'areas'), 'area_id', 'AREAS');
  const hooks = latestById(readCsv(areaHooksCsv, 'hooks'), 'area_hook_id', 'AREA_HOOKS');
  const pointFor = id => {
    const sp = points.get('story|' + id);
    if (!sp) return null;
    const gl = latlon.get(sp.place_id.trim() ? 'place|' + sp.place_id.trim() : 'story|' + id);
    if (!gl || gl.lat.trim() === '' || gl.lon.trim() === '') return null;
    return { lat: Number(gl.lat), lng: Number(gl.lon), group: sp.place_id.trim() || id };
  };
  const textStatus = t => (!t ? 'none' : /^ok\b/i.test(t.style_check.trim()) && t.story_text.trim() ? 'ok' : 'not ok');
  const items = [];
  for (const s of stories) {
    const p = pointFor(s.story_id);
    items.push({ type: 'story', id: s.story_id, era: { story_date: s.story_date ?? '', map_years: s['map_years (standing confirmed)'] ?? '' },
      hook: s[HOOK], hook_ok: lastHookOk(s.notes), app_ok: null, text_status: textStatus(texts.get(s.story_id)),
      placed: !!p, ...(p ? { point: p } : {}) });
  }
  for (const [id, a] of areas) {
    items.push({ type: 'area', id, era: { era: a.era, first_year: a.first_year, last_year: a.last_year }, name: a.name_shown, kind: a.kind,
      area_ok: a.area_ok, hook_ok: null, app_ok: a.app_ok, text_status: null, placed: false, checked_utc: a.checked_utc, run_id: a.run_id });
  }
  for (const [id, h] of hooks) {
    const a = areas.get(h.area_id.trim());
    items.push({ type: 'area_hook', id, area_id: h.area_id, row_kind: h.row_kind, era: { era: h.era, story_date: h.story_date }, hook: h.hook,
      hook_ok: h.hook_ok, app_ok: a ? a.app_ok : null, text_status: h.story_status, placed: false, checked_utc: h.checked_utc, run_id: h.run_id });
  }
  const order = { story: 0, area: 1, area_hook: 2 };
  items.sort((x, y) => order[x.type] - order[y.type] || Buffer.compare(Buffer.from(x.id), Buffer.from(y.id)));
  const report = { items: items.length, stories: stories.length, areas: areas.size, area_hooks: hooks.size,
    placed: items.filter(i => i.placed).length, app_ok_no: items.filter(i => String(i.app_ok).trim().toLowerCase() === 'no').length };
  return { version: 1, kind: 'all-eras', items, report };
}
