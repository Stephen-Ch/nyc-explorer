// NYE party copy (amendment A1): one street-name reader for the build (Node) and the phone (browser).
// "W 4th St", "West 4 Street", "WEST 4 ST" -> { base: '4', type: 'ST', dir: 'W' }. No number words, no aliases
// beyond the few listed in ALIAS (deferred by the plan).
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

  const api = { readStreet, fits, splitCorner, splitAddress, tokens };
  if (typeof window !== 'undefined') window.StreetNorm = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
