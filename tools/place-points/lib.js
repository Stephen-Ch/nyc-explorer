// Plan 61 step 1: map points for unplaced 1877 places from the NYC city address lookup (geosearch.planninglabs.nyc).
// The modern address is read from the end of the place_id; an answer is used only if its borough, house number, street
// (after a spelling table) and point (inside the Manhattan outline) all match. Every answer is cached so reruns are identical.
'use strict';

const OUT_COLUMNS = ['place_id', 'name', 'cd', 'status', 'method', 'lat', 'lon', 'confidence', 'risky', 'risky_reasons',
  'reason', 'query', 'label'];

const SUFFIXES = new Set(['street', 'avenue', 'place', 'broadway', 'bowery', 'lane', 'slip']);
const ORDINAL_WORDS = {
  FIRST: '1', SECOND: '2', THIRD: '3', FOURTH: '4', FIFTH: '5', SIXTH: '6', SEVENTH: '7', EIGHTH: '8', NINTH: '9',
  TENTH: '10', ELEVENTH: '11', TWELFTH: '12',
};
const DIRECTIONS = { E: 'EAST', W: 'WEST', N: 'NORTH', S: 'SOUTH' };

// Spelling table: one canonical form for lookup and place_id spellings (B'WAY, EAST 11 STREET, SAINT MARKS, NINTH, AVE ...).
function normStreet(s) {
  const tokens = String(s || '').toUpperCase().replace(/B'WAY/g, 'BROADWAY').replace(/[.,]/g, ' ')
    .replace(/\bAVENUE OF THE AMERICAS\b/g, '6 AVENUE')
    .split(/[\s-]+/).filter(Boolean);
  const out = tokens.map((t, i) => {
    if (ORDINAL_WORDS[t]) return ORDINAL_WORDS[t];
    const m = /^(\d+)(ST|ND|RD|TH|D)$/.exec(t);
    if (m) return m[1];
    if (i === 0 && DIRECTIONS[t] && tokens.length > 1) return DIRECTIONS[t];
    if (t === 'AVE' || t === 'AV') return 'AVENUE';
    if (t === 'PL') return 'PLACE';
    if (t === 'ST') return i === tokens.length - 1 ? 'STREET' : 'SAINT';
    return t;
  });
  return out.join(' ');
}

// Reads "<number> <street>" from the end of a place_id, or refuses with a reason.
function parsePlaceId(pid) {
  const tokens = String(pid).toLowerCase().split('-').filter(Boolean);
  if (/(^|-)park-row$/.test(tokens.join('-')) && tokens.some((t) => /^\d+$/.test(t))) return { ok: false, reason: 'park-row' };
  let i = -1;
  for (let k = tokens.length - 1; k >= 0; k -= 1) {
    if (/^\d+$/.test(tokens[k])) { i = k; break; }
  }
  if (i < 0) return { ok: false, reason: 'no-number' };
  const prev = tokens[i - 1];
  if (prev === 'no') return { ok: false, reason: 'no-n' };
  if (prev === 'company' || /^\d+$/.test(prev || '') || tokens[i - 2] === 'company') return { ok: false, reason: 'company-number' };
  const number = tokens[i];
  if (/^1[6-9]\d\d$/.test(number)) return { ok: false, reason: 'year-like' };
  const rest = tokens.slice(i + 1);
  const avenueLetter = rest.length === 2 && rest[0] === 'avenue' && /^[a-d]$/.test(rest[1]);
  if (!rest.length || rest.length > 4 || (!SUFFIXES.has(rest[rest.length - 1]) && !avenueLetter)
    || rest.some((t) => /^\d+$/.test(t))) {
    return { ok: false, reason: 'no-street' };
  }
  if (prev === 'pier') return { ok: false, reason: 'pier' };
  const street = rest.join(' ');
  return { ok: true, number, street, query: `${number} ${street}, Manhattan` };
}

function ringContains(ring, x, y) {
  let inside = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a, a += 1) {
    const [xa, ya] = ring[a];
    const [xb, yb] = ring[b];
    if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
  }
  return inside;
}

// GeoJSON Polygon or MultiPolygon (or a Feature holding one); holes respected. Coordinates are [lon, lat].
function inOutline(lat, lon, outline) {
  const g = outline && outline.type === 'Feature' ? outline.geometry : outline;
  if (!g) return false;
  const polys = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : [];
  return polys.some((rings) => rings.length && ringContains(rings[0], lon, lat)
    && !rings.slice(1).some((hole) => ringContains(hole, lon, lat)));
}

function checkFeature(f, asked, outline) {
  const p = (f && f.properties) || {};
  if (p.borough !== 'Manhattan') return 'not-manhattan';
  if (String(p.housenumber || '').toUpperCase() !== String(asked.number).toUpperCase()) return 'number-differs';
  if (normStreet(p.street) !== normStreet(asked.street)) return 'street-differs';
  const c = f.geometry && f.geometry.coordinates;
  if (!Array.isArray(c) || !inOutline(Number(c[1]), Number(c[0]), outline)) return 'outside-outline';
  return null;
}

// First answer that passes every guard; otherwise the first answer's reason.
function pickFeature(features, asked, outline) {
  const list = Array.isArray(features) ? features : [];
  if (!list.length) return { ok: false, reason: 'no-answer' };
  let firstReason = null;
  for (const f of list) {
    const reason = checkFeature(f, asked, outline);
    if (!reason) {
      const [lon, lat] = f.geometry.coordinates;
      return { ok: true, lat: Number(lat), lon: Number(lon), label: String(f.properties.label || '').split(',')[0] };
    }
    if (!firstReason) firstReason = reason;
  }
  return { ok: false, reason: firstReason };
}

function addressNumbers(addr) {
  const cleaned = String(addr).replace(/\d+\s*\/\s*\d+/g, ' ').replace(/\b1[6-9]\d\d\b/g, ' ');
  const out = [];
  const re = /\b(\d+)(st|nd|rd|th|d)?\b/gi;
  let m;
  while ((m = re.exec(cleaned))) if (!m[2]) out.push(m[1]);
  return out;
}

function addressStreets(addr) {
  const found = new Set();
  const re = /\b((?:east|west|e|w)\.?\s+)?([a-z0-9']+)\s+(streets?|sts?|avenue|ave|av|place|pl)\b\.?/gi;
  let m;
  while ((m = re.exec(String(addr)))) {
    if (/^\d+$/.test(m[2]) && !m[1]) continue; // "339 West" is not a street; "339 Street" is not either
    found.add(normStreet(`${m[1] || ''}${m[2]} ${m[3].replace(/s$/i, '')}`));
  }
  for (const w of ['broadway', 'bowery']) if (new RegExp(`\\b${w}\\b`, 'i').test(addr)) found.add(w.toUpperCase());
  return found;
}

// Why a point needs the checker's old-to-new evidence: renamed street, or the 1877 address does not plainly give this number.
function riskyReasons(asked, addressInYear, riskyStreets) {
  const reasons = [];
  if (riskyStreets && riskyStreets.has(normStreet(asked.street))) reasons.push('renamed-street');
  const addr = String(addressInYear || '').trim();
  if (!addr) return reasons.concat('no-address');
  const nums = addressNumbers(addr);
  if (!nums.includes(String(asked.number))) reasons.push('number-missing');
  if (nums.some((n) => n !== String(asked.number))) reasons.push('other-number');
  const streets = addressStreets(addr);
  if (streets.size && !streets.has(normStreet(asked.street))) reasons.push('street-differs');
  if (/\b(corner|cor|between|junction|opposite|near|at|foot|head of|and)\b|&/i.test(addr) || streets.size > 1) {
    reasons.push('cross-street');
  }
  return reasons;
}

function readRiskyStreets(text) {
  return new Set(parseCsv(text).map((r) => normStreet(r.street)).filter(Boolean));
}

async function lookupAll(rows, { cache, fetcher, outline, riskyStreets, onAnswer }) {
  const out = [];
  for (const r of rows) {
    const base = { place_id: r.place_id, name: r.name || '', cd: r.cd || '', status: 'refused', method: '', lat: '', lon: '',
      confidence: '', risky: '', risky_reasons: '', reason: '', query: '', label: '' };
    const asked = parsePlaceId(r.place_id);
    if (!asked.ok) { out.push({ ...base, reason: asked.reason }); continue; }
    base.query = asked.query;
    let answer = cache[asked.query];
    if (answer === undefined) {
      if (!fetcher) { out.push({ ...base, reason: 'not-cached' }); continue; }
      answer = await fetcher(asked.query); // errors stop the run (plan stop condition)
      cache[asked.query] = answer;
      if (onAnswer) onAnswer(asked.query, answer);
    }
    const pick = pickFeature(answer && answer.features, asked, outline);
    if (!pick.ok) { out.push({ ...base, reason: pick.reason }); continue; }
    const risky = riskyReasons(asked, r.address_in_year, riskyStreets);
    out.push({ ...base, status: 'placed', method: 'address', lat: pick.lat, lon: pick.lon, confidence: 'medium',
      risky: risky.length ? 'yes' : 'no', risky_reasons: risky.join(';'), label: pick.label });
  }
  return out;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') q = false; else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter((r) => !(r.length === 1 && r[0] === ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ''])));
}

const csvCell = (v) => {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function toCsv(results) {
  return [OUT_COLUMNS.join(','), ...results.map((r) => OUT_COLUMNS.map((k) => csvCell(r[k])).join(','))].join('\n') + '\n';
}

module.exports = {
  OUT_COLUMNS, normStreet, parsePlaceId, inOutline, pickFeature, riskyReasons, readRiskyStreets, lookupAll, parseCsv, toCsv,
};
