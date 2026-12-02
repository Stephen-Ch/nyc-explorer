// Plan 61 step 1: address tool tests (red first). Fixtures only, no network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const L = require('../lib.js');

const FIX = path.join(__dirname, 'fixtures');
const GEO = JSON.parse(fs.readFileSync(path.join(FIX, 'geosearch.json'), 'utf8'));
const OUTLINE = JSON.parse(fs.readFileSync(path.join(FIX, 'outline.json'), 'utf8'));
const RISKY = L.readRiskyStreets(fs.readFileSync(path.join(FIX, 'risky-streets.csv'), 'utf8'));
const cacheFromFixtures = () => Object.fromEntries(Object.entries(GEO).filter(([k]) => k !== '_note'));
const feat = (housenumber, street, borough = 'Manhattan', lon = -73.99, lat = 40.73) => ({
  properties: { housenumber, street, borough, label: `${housenumber} ${street}` },
  geometry: { type: 'Point', coordinates: [lon, lat] },
});
const row = (place_id, address_in_year = '', extra = {}) => ({ place_id, name: 'Name ' + place_id, address_in_year, cd: 'MN02', ...extra });

// ---- reading number and street from the place_id ----
test('reads number and street from the end of the place_id', () => {
  const cases = {
    'andrew-norwood-house-241-west-14th-street': ['241', 'west 14th street'],
    'new-york-hotel-721-broadway': ['721', 'broadway'],
    'church-of-the-holy-apostles-296-ninth-avenue': ['296', 'ninth avenue'],
    'stadt-theatre-45-bowery': ['45', 'bowery'],
    'st-alphonsus-church-312-west-broadway': ['312', 'west broadway'],
    'astor-place-opera-house-13-astor-place': ['13', 'astor place'],
    'church-of-the-transfiguration-1-east-29th-street': ['1', 'east 29th street'],
    'church-of-the-transfiguration-29-mott-street': ['29', 'mott street'],
    'st-patricks-old-cathedral-263-mulberry-street': ['263', 'mulberry street'],
  };
  for (const [pid, [number, street]] of Object.entries(cases)) {
    const r = L.parsePlaceId(pid);
    assert.equal(r.ok, true, pid + ' ' + JSON.stringify(r));
    assert.equal(r.number, number, pid);
    assert.equal(r.street, street, pid);
    assert.equal(r.query, `${number} ${street}, Manhattan`, pid);
  }
});

test('the 5 known bad ids are refused (company numbers, a year, no-N, park-row)', () => {
  const bad = {
    'engine-company-33-44': 'company-number',
    'london-terrace-1845-west-23rd-street': 'year-like',
    'blockhouse-no-1-central-park-west-109th-street': 'no-n',
    'new-york-times-building-41-park-row': 'park-row',
    'park-row-building-15-park-row': 'park-row',
  };
  for (const [pid, reason] of Object.entries(bad)) {
    const r = L.parsePlaceId(pid);
    assert.equal(r.ok, false, pid);
    assert.equal(r.reason, reason, pid);
  }
});

test('no house number, or a number with no street word after it, is refused', () => {
  for (const pid of [
    'manhattan-gas-light-company-works-west-18th-street',
    'fort-clinton-central-park-east-107th-street',
    'essex-market-essex-street-at-grand-street',
    'castle-clinton-battery-park',
  ]) {
    const r = L.parsePlaceId(pid);
    assert.equal(r.ok, false, pid);
    assert.equal(r.reason, 'no-number', pid);
  }
  const r = L.parsePlaceId('pier-12');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-street');
});

// ---- spelling table ----
test('spelling table: lookup spellings equal place_id spellings', () => {
  const same = [
    ["B'WAY", 'broadway'],
    ["WEST B'WAY", 'west broadway'],
    ['EAST 11 STREET', 'east 11th street'],
    ['SAINT MARKS PLACE', 'st marks place'],
    ['NINTH AVENUE', 'ninth avenue'],
    ['NINTH AVENUE', '9th avenue'],
    ['WEST 14 STREET', 'W 14th St'],
    ['SECOND AVENUE', '2nd ave'],
  ];
  for (const [a, b] of same) assert.equal(L.normStreet(a), L.normStreet(b), `${a} vs ${b}`);
  assert.notEqual(L.normStreet('PIKE STREET'), L.normStreet('park street'));
  assert.notEqual(L.normStreet('PARK AVENUE'), L.normStreet('park street'));
  assert.notEqual(L.normStreet('WEST BROADWAY'), L.normStreet('broadway'));
  assert.notEqual(L.normStreet('EAST 4 STREET'), L.normStreet('west 4th street'));
});

// ---- guards on the returned answer ----
test('a different house number is refused', () => {
  const asked = { number: '241', street: 'west 14th street' };
  const r = L.pickFeature([feat('240', 'WEST 14 STREET'), feat('14', 'WEST 14 STREET')], asked, OUTLINE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'number-differs');
});

test('61 Park Street returning 61 PIKE STREET (and Park Avenue) is refused', () => {
  const asked = L.parsePlaceId('five-points-mission-61-park-street');
  const r = L.pickFeature(GEO['61 park street, Manhattan'].features, asked, OUTLINE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'street-differs');
});

test('an answer outside Manhattan is refused', () => {
  const asked = L.parsePlaceId('new-york-marble-cemetery-41-second-avenue');
  const r = L.pickFeature(GEO['41 second avenue, Manhattan'].features, asked, OUTLINE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'not-manhattan');
});

test('a point outside the Manhattan outline is refused', () => {
  const asked = { number: '99', street: 'outside street' };
  const r = L.pickFeature(GEO['99 outside street, Manhattan'].features, asked, OUTLINE);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'outside-outline');
});

test('the first answer passing every guard is used (B\'WAY spelling accepted)', () => {
  const asked = L.parsePlaceId('new-york-hotel-721-broadway');
  const r = L.pickFeature(GEO['721 broadway, Manhattan'].features, asked, OUTLINE);
  assert.equal(r.ok, true);
  assert.equal(r.lat, 40.729623);
  assert.equal(r.lon, -73.99384);
  assert.equal(r.label, "721 B'WAY");
});

test('point in outline handles Polygon and MultiPolygon', () => {
  assert.equal(L.inOutline(40.75, -73.98, OUTLINE), true);
  assert.equal(L.inOutline(40.60, -73.98, OUTLINE), false);
  const multi = { type: 'MultiPolygon', coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]], OUTLINE.coordinates] };
  assert.equal(L.inOutline(40.75, -73.98, multi), true);
  assert.equal(L.inOutline(0.5, 0.5, multi), true);
  assert.equal(L.inOutline(5, 5, multi), false);
});

// ---- risky flag ----
test('risky: street on the renamed-streets list (155 Worth St)', () => {
  const asked = L.parsePlaceId('five-points-house-of-industry-155-worth-street');
  const r = L.riskyReasons(asked, '155 Worth Street', RISKY);
  assert.deepEqual(r, ['renamed-street']);
});

test('risky: address_in_year names another number, lacks the number, or names a cross street', () => {
  const gib = L.parsePlaceId('abby-hopper-gibbons-house-339-west-29th-street');
  assert.ok(L.riskyReasons(gib, '19 Lamartine Place (now 339 West 29th Street)', RISKY).includes('other-number'));
  const apo = L.parsePlaceId('church-of-the-holy-apostles-296-ninth-avenue');
  const ra = L.riskyReasons(apo, '300 Ninth Avenue at West 28th Street', RISKY);
  assert.ok(ra.includes('number-missing'), ra.join());
  assert.ok(ra.includes('cross-street'), ra.join());
  const fra = L.parsePlaceId('fraunces-tavern-54-pearl-street');
  assert.deepEqual(L.riskyReasons(fra, '54 Pearl Street (corner of Broad Street)', RISKY), ['cross-street']);
  const nor = L.parsePlaceId('andrew-norwood-house-241-west-14th-street');
  assert.deepEqual(L.riskyReasons(nor, '241 West 14th Street', RISKY), []);
  assert.deepEqual(L.riskyReasons(nor, '', RISKY), ['no-address']);
  // ordinals and years are not house numbers
  const mer = L.parsePlaceId('merchants-house-29-east-4th-street');
  assert.deepEqual(L.riskyReasons(mer, '29 East 4th Street (built 1832)', RISKY), []);
  // a half number keeps its whole part
  const mar = L.parsePlaceId('new-york-marble-cemetery-41-second-avenue');
  assert.deepEqual(L.riskyReasons(mar, '41 1/2 Second Avenue', RISKY), []);
});

// ---- whole run, cache and replay ----
test('lookupAll: methods, confidence medium, refusals kept with reasons, one call per query', async () => {
  const calls = [];
  const cache = {};
  const fetcher = async (q) => { calls.push(q); if (!GEO[q]) throw new Error('no fixture ' + q); return GEO[q]; };
  const rows = [
    row('andrew-norwood-house-241-west-14th-street', '241 West 14th Street'),
    row('five-points-mission-61-park-street', '61 Park Street (junction of Worth and Park streets)'),
    row('five-points-house-of-industry-155-worth-street', '155 Worth Street'),
    row('engine-company-33-44', ''),
    row('stadt-theatre-45-bowery', '45 Bowery'),
    row('second-andrew-norwood-241-west-14th-street', '241 West 14th Street'),
  ];
  const out = await L.lookupAll(rows, { cache, fetcher, outline: OUTLINE, riskyStreets: RISKY });
  assert.equal(out.length, 6);
  const by = Object.fromEntries(out.map((o) => [o.place_id, o]));
  const nor = by['andrew-norwood-house-241-west-14th-street'];
  assert.equal(nor.status, 'placed');
  assert.equal(nor.method, 'address');
  assert.equal(nor.confidence, 'medium');
  assert.equal(nor.lat, 40.739502);
  assert.equal(nor.risky, 'no');
  assert.equal(by['five-points-mission-61-park-street'].status, 'refused');
  assert.equal(by['five-points-mission-61-park-street'].reason, 'street-differs');
  assert.equal(by['five-points-house-of-industry-155-worth-street'].status, 'placed');
  assert.equal(by['five-points-house-of-industry-155-worth-street'].risky, 'yes');
  assert.equal(by['five-points-house-of-industry-155-worth-street'].risky_reasons, 'renamed-street');
  assert.equal(by['engine-company-33-44'].reason, 'company-number');
  assert.equal(by['stadt-theatre-45-bowery'].reason, 'not-manhattan');
  assert.equal(calls.filter((q) => q === '241 west 14th street, Manhattan').length, 1);
  assert.equal(new Set(calls).size, calls.length);
  assert.ok(cache['241 west 14th street, Manhattan']);
});

test('cache replay: a rerun from the cache alone gives identical output, with no network', async () => {
  const rows = [
    row('andrew-norwood-house-241-west-14th-street', '241 West 14th Street'),
    row('new-york-hotel-721-broadway', '721 Broadway'),
    row('five-points-mission-61-park-street', '61 Park Street'),
  ];
  const cache = {};
  const first = await L.lookupAll(rows, { cache, fetcher: async (q) => GEO[q], outline: OUTLINE, riskyStreets: RISKY });
  const again = await L.lookupAll(rows, { cache: JSON.parse(JSON.stringify(cache)), fetcher: null, outline: OUTLINE, riskyStreets: RISKY });
  assert.deepEqual(again, first);
  assert.equal(L.toCsv(again), L.toCsv(first));
  // offline with an empty cache refuses rather than guessing
  const empty = await L.lookupAll(rows.slice(0, 1), { cache: {}, fetcher: null, outline: OUTLINE, riskyStreets: RISKY });
  assert.equal(empty[0].status, 'refused');
  assert.equal(empty[0].reason, 'not-cached');
});

test('a lookup error stops the run (plan stop condition: the lookup refuses)', async () => {
  const rows = [row('andrew-norwood-house-241-west-14th-street', '241 West 14th Street')];
  await assert.rejects(
    L.lookupAll(rows, { cache: {}, fetcher: async () => { throw new Error('HTTP 429'); }, outline: OUTLINE, riskyStreets: RISKY }),
    /HTTP 429/,
  );
});

test('CSV in and out: quoted fields survive, output has fixed columns', () => {
  const rows = L.parseCsv('place_id,name,address_in_year,cd\nx-1-mott-street,"Church, Old","1 Mott St ""rear""",MN03\n');
  assert.deepEqual(rows, [{ place_id: 'x-1-mott-street', name: 'Church, Old', address_in_year: '1 Mott St "rear"', cd: 'MN03' }]);
  const csv = L.toCsv([{ place_id: 'a', name: 'A, b', cd: 'MN01', status: 'placed', method: 'address', lat: 1, lon: 2, confidence: 'medium',
    risky: 'no', risky_reasons: '', reason: '', query: 'q', label: 'L' }]);
  assert.equal(csv.split('\n')[0], L.OUT_COLUMNS.join(','));
  assert.ok(csv.includes('"A, b"'));
});

test('CLI offline run from a cache file writes the output CSV and the cache unchanged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'));
  const w = (f) => path.join(dir, f);
  fs.writeFileSync(w('in.csv'), 'place_id,name,address_in_year,cd\nandrew-norwood-house-241-west-14th-street,Norwood,241 West 14th Street,MN04\n');
  fs.writeFileSync(w('cache.json'), JSON.stringify(cacheFromFixtures()));
  const before = fs.readFileSync(w('cache.json'), 'utf8');
  execFileSync(process.execPath, [path.join(__dirname, '..', 'run.js'), '--in', w('in.csv'), '--cache', w('cache.json'),
    '--outline', path.join(FIX, 'outline.json'), '--risky', path.join(FIX, 'risky-streets.csv'), '--out', w('out.csv'), '--offline']);
  const out = L.parseCsv(fs.readFileSync(w('out.csv'), 'utf8'));
  assert.equal(out.length, 1);
  assert.equal(out[0].status, 'placed');
  assert.equal(out[0].lat, '40.739502');
  assert.equal(fs.readFileSync(w('cache.json'), 'utf8'), before);
});

// ---- review fixes (diff review Dec 2) ----
test('risky: the 1877 address names a different street than the place_id', () => {
  const del = L.parsePlaceId('delmonicos-56-beaver-street');
  assert.ok(L.riskyReasons(del, '56 Wall Street', RISKY).includes('street-differs'));
  assert.ok(L.riskyReasons(del, '2 South William Street', RISKY).includes('street-differs'));
  const nor = L.parsePlaceId('andrew-norwood-house-241-west-14th-street');
  assert.deepEqual(L.riskyReasons(nor, '241 W. 14th St.', RISKY), []);
});

test('risky: cross streets written with &, and, head of', () => {
  const sp = L.parsePlaceId('st-pauls-chapel-209-broadway');
  assert.ok(L.riskyReasons(sp, '209 Broadway & Fulton', RISKY).includes('cross-street'));
  const mt = L.parsePlaceId('mariners-temple-3-henry-street');
  assert.ok(L.riskyReasons(mt, '3 Henry St. and Oliver', RISKY).includes('cross-street'));
  const tr = L.parsePlaceId('trinity-church-74-broadway');
  assert.ok(L.riskyReasons(tr, '74 Broadway, head of Wall', RISKY).includes('cross-street'));
});

test('spelling table: Avenue of the Americas is Sixth Avenue', () => {
  assert.equal(L.normStreet('AVENUE OF THE AMERICAS'), L.normStreet('sixth avenue'));
  assert.equal(L.normStreet('AVENUE OF THE AMERICAS'), L.normStreet('6th ave'));
});

test('a pier number is not a house number', () => {
  const r = L.parsePlaceId('pier-17-south-street');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'pier');
});

test('each new answer is handed to onAnswer at once, so a later lookup error loses nothing', async () => {
  const rows = [row('andrew-norwood-house-241-west-14th-street', '241 West 14th Street'), row('new-york-hotel-721-broadway', '721 Broadway')];
  const saved = [];
  const fetcher = async (q) => { if (q.startsWith('721')) throw new Error('HTTP 503'); return GEO[q]; };
  await assert.rejects(L.lookupAll(rows, { cache: {}, fetcher, outline: OUTLINE, riskyStreets: RISKY,
    onAnswer: (q, a) => saved.push([q, a]) }), /HTTP 503/);
  assert.deepEqual(saved.map(([q]) => q), ['241 west 14th street, Manhattan']);
});
