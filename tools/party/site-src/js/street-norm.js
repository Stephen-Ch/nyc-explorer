// NYE party copy (amendment A1): one street-name reader for the build (Node) and the phone (browser).
// "W 4th St", "West 4 Street", "WEST 4 ST" -> { base: '4', type: 'ST', dir: 'W' }. No aliases beyond the few in ALIAS.
// Typed text only (readTyped, cleanTyped): number words First to Twenty-third, apartment and New York/zip endings.
(function () {
  const TYPES = {
    STREET: 'ST', ST: 'ST', STR: 'ST', AVENUE: 'AVE', AVE: 'AVE', AV: 'AVE', PLACE: 'PL', PL: 'PL',
    BOULEVARD: 'BLVD', BLVD: 'BLVD', ROAD: 'RD', RD: 'RD', DRIVE: 'DR', DR: 'DR', LANE: 'LN', LN: 'LN',
    SQUARE: 'SQ', SQ: 'SQ', TERRACE: 'TER', TER: 'TER', PARKWAY: 'PKWY', PKWY: 'PKWY', PLAZA: 'PLZ', PLZ: 'PLZ',
    SLIP: 'SLIP', ALLEY: 'ALY', ALY: 'ALY', COURT: 'CT', CT: 'CT', WAY: 'WAY', HIGHWAY: 'HWY', HWY: 'HWY',
    CIRCLE: 'CIR', CIR: 'CIR', ROW: 'ROW', WALK: 'WALK', LOOP: 'LOOP', EXPRESSWAY: 'EXPY', EXPY: 'EXPY',
  };
  const DIRS = { EAST: 'E', E: 'E', WEST: 'W', W: 'W', NORTH: 'N', N: 'N', SOUTH: 'S', S: 'S' };
  // Same street, two names (only what the plan allows: the official 6th Ave name in NYC's address list).
  const ALIAS = { 'OF THE AMERICAS|AVE': ['6', 'AVE'] };
  // Whole words NYC's address list writes short (A1 smoke test: "1 Bowling Green" was not found).
  const WORDS = { GREEN: 'GRN' };

  function tokens(text) {
    return String(text || '')
      .toUpperCase()
      .replace(/&/g, ' AND ')
      .replace(/[.,'’`]/g, '')
      .replace(/[^A-Z0-9\- ]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  }

  function readStreet(text) {
    let t = tokens(text);
    if (!t.length) return null;
    let dir = '';
    let type = '';
    if (t.length > 1 && DIRS[t[0]]) { dir = DIRS[t[0]]; t = t.slice(1); }
    if (t.length > 1 && DIRS[t[t.length - 1]] && TYPES[t[t.length - 2]]) { dir = dir || DIRS[t[t.length - 1]]; t = t.slice(0, -1); }
    // "Avenue A", "Ave of the Americas": type written first
    if (t.length > 1 && TYPES[t[0]] === 'AVE' && !TYPES[t[t.length - 1]]) { type = 'AVE'; t = t.slice(1); }
    if (!type && t.length > 1 && TYPES[t[t.length - 1]]) { type = TYPES[t[t.length - 1]]; t = t.slice(0, -1); }
    if (t.length > 1 && (t[0] === 'ST' || t[0] === 'SAINT')) t = ['SAINT', ...t.slice(1)];
    t = t.map((w) => { const m = /^(\d+)(ST|ND|RD|TH)$/.exec(w); return m ? m[1] : (WORDS[w] || w); });
    let base = t.join(' ');
    if (!base) return null;
    const alias = ALIAS[`${base}|${type}`];
    if (alias) { [base, type] = alias; }
    return { base, type, dir };
  }

  const NUMBER_WORDS = ['FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH', 'ELEVENTH',
    'TWELFTH', 'THIRTEENTH', 'FOURTEENTH', 'FIFTEENTH', 'SIXTEENTH', 'SEVENTEENTH', 'EIGHTEENTH', 'NINETEENTH', 'TWENTIETH',
    'TWENTYFIRST', 'TWENTYSECOND', 'TWENTYTHIRD'];
  // A street as a guest types it: "Fifth Avenue" is 5th Ave, "Twenty-third Street" is 23rd St.
  function readTyped(text) {
    const street = readStreet(text);
    if (!street) return null;
    const n = NUMBER_WORDS.indexOf(street.base.replace(/[- ]/g, ''));
    return n < 0 ? street : { ...street, base: String(n + 1) };
  }

  // "124 E 14th St Apt 4, New York, NY 10003" -> "124 E 14th St". Only New York endings and ONE short unit part go, so
  // "122 5th Ave Apt 4, Brooklyn, NY 11215" keeps its Brooklyn and is still refused.
  const CITY_END = /[\s,]+(?:new york city|new york|manhattan|nyc|n\.?y\.?|usa|10[0-2]\d\d)[\s.,]*$/i;
  const UNIT_END = /[\s,]+(?:(?:(?:apt|apartment|unit|suite|ste|floor|fl|room|rm)\b\.?|#)\s*#?[\w-]{1,6}|\d{1,3}(?:st|nd|rd|th)\s+(?:floor|fl)\.?)$/i;
  function cleanTyped(text) {
    let t = String(text || '').trim();
    for (let before = null; before !== t;) { before = t; t = t.replace(CITY_END, ''); }
    return t.replace(UNIT_END, '');
  }

  // Does a typed street (maybe without type/dir) fit a known street?
  function fits(typed, known) {
    if (!typed || !known || typed.base !== known.base) return false;
    if (typed.type && known.type && typed.type !== known.type) return false;
    if (typed.dir && known.dir && typed.dir !== known.dir) return false;
    if (typed.dir && !known.dir) return false;
    if (typed.type && !known.type) return false;
    return true;
  }

  // "A & B", "A and B", "A at B" -> [A, B] (null if not a corner)
  function splitCorner(text) {
    const m = /^(.+?)\s+(?:&|AND|AT)\s+(.+)$/i.exec(String(text || '').replace(/&/g, ' & ').replace(/\s+/g, ' ').trim());
    return m ? [m[1], m[2]] : null;
  }

  // "350 5th Ave", "159-48 X St", "12A Bowery" -> { number, suffix, street }
  function splitAddress(text) {
    const m = /^\s*(\d+(?:-\d+)?)([A-Za-z])?\s+(.+)$/.exec(String(text || ''));
    if (!m) return null;
    return { number: m[1], suffix: (m[2] || '').toUpperCase(), street: m[3] };
  }

  const api = { readStreet, readTyped, cleanTyped, fits, splitCorner, splitAddress, tokens };
  if (typeof window !== 'undefined') window.StreetNorm = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
