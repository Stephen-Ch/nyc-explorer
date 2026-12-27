import { test, expect } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

// Plan 41 slice 1b step 1: walk graph builder (tools/walk-graph, CommonJS).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const lib = require(path.join(__dirname, '..', '..', 'tools', 'walk-graph', 'lib.js'));

// Tiny fixture: nodes on a north-south line ~111 m apart (0.001 deg lat).
const LNG = -73.99;
const node = (id: number, lat: number, lng = LNG) => ({ type: 'node', id, lat, lon: lng });
const way = (id: number, nodes: number[], tags: Record<string, string>) => ({ type: 'way', id, nodes, tags });
const BOX = { minLat: 40.0, maxLat: 41.0, minLng: -74.5, maxLng: -73.5 };

const fixture = (elements: unknown[]) => ({ elements });

test('keeps every D10 street kind, drops footway, service, cycleway, secondary_link', () => {
  const kept = ['residential', 'primary', 'secondary', 'tertiary', 'living_street', 'unclassified', 'pedestrian'];
  const dropped = ['footway', 'service', 'cycleway', 'secondary_link'];
  for (const kind of kept) {
    const g = lib.buildGraph(fixture([node(1, 40.730), node(2, 40.731), way(10, [1, 2], { highway: kind })]), { box: BOX });
    expect(g.edges.length, kind).toBe(1);
  }
  for (const kind of dropped) {
    const g = lib.buildGraph(fixture([node(1, 40.730), node(2, 40.731), way(10, [1, 2], { highway: kind })]), { box: BOX });
    expect(g.edges.length, kind).toBe(0);
  }
  expect([...lib.KINDS].sort()).toEqual([...kept].sort());
});

test('skips pedestrian plaza outlines tagged area=yes, keeps plain pedestrian', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 40.732),
    way(10, [1, 2], { highway: 'pedestrian' }),
    way(11, [2, 3], { highway: 'pedestrian', area: 'yes' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.edges.length).toBe(1);
});

test('splits a way into one edge per node pair and joins ways at shared nodes', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 40.732), node(4, 40.731, -73.989),
    way(10, [1, 2, 3], { highway: 'primary' }),
    way(11, [2, 4], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.edges.length).toBe(3);
  const deg2 = g.edges.filter((e: { a: number; b: number }) => e.a === 2 || e.b === 2).length;
  expect(deg2).toBe(3);
});

test('drops edges with an end outside the box', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 41.5),
    way(10, [1, 2, 3], { highway: 'secondary' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.edges.length).toBe(1);
  expect(g.nodes.find((n: { id: number }) => n.id === 3)).toBeUndefined();
});

test('keeps only the largest connected piece and reports what was dropped', () => {
  const osm = fixture([
    node(7, 40.735, -73.98), node(8, 40.736, -73.98),
    way(11, [7, 8], { highway: 'residential' }),
    node(1, 40.730), node(2, 40.731), node(3, 40.732),
    way(10, [1, 2, 3], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.nodes.map((n: { id: number }) => n.id)).toEqual([1, 2, 3]);
  expect(g.dropped.pieces).toBe(1);
  expect(g.dropped.nodes).toBe(2);
  expect(g.dropped.list).toEqual([{ size: 2, sampleNodeId: 7 }]);
});

test('edge length is real distance: 0.001 deg latitude is about 111 m', () => {
  const osm = fixture([node(1, 40.730), node(2, 40.731), way(10, [1, 2], { highway: 'residential' })]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(Math.abs(g.edges[0].m - 111.2)).toBeLessThan(2);
});

test('a duplicate edge from two overlapping ways is kept once', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731),
    way(10, [1, 2], { highway: 'residential' }),
    way(11, [2, 1], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.edges.length).toBe(1);
});

test('place distance is measured to the nearest point on a street, not the nearest corner', () => {
  const osm = fixture([node(1, 40.730), node(2, 40.732), way(10, [1, 2], { highway: 'residential' })]);
  const g = lib.buildGraph(osm, { box: BOX });
  // Midway along the street, 0.0003 deg of longitude east (~25 m), ~111 m from either end node.
  const d = lib.distanceToGraph(g, 40.731, LNG + 0.0003);
  expect(Math.abs(d - 25.3)).toBeLessThan(2);
});

test('checkPlaces: 150 m limit is a named setting; about 140 m passes, about 160 m stops', () => {
  expect(lib.MAX_PLACE_M).toBe(150);
  const osm = fixture([node(1, 40.728), node(2, 40.734), way(10, [1, 2], { highway: 'residential' })]);
  const g = lib.buildGraph(osm, { box: BOX });
  const mPerDegLng = 111195 * Math.cos((40.731 * Math.PI) / 180);
  const at = (m: number, id: string) => ({ id, name: id, lat: 40.731, lng: LNG + m / mPerDegLng });
  const ok = lib.checkPlaces(g, [at(140, 'p140')], lib.MAX_PLACE_M);
  expect(Math.abs(ok.worst.m - 140)).toBeLessThan(1);
  expect(() => lib.checkPlaces(g, [at(140, 'p140'), at(160, 'p160')], lib.MAX_PLACE_M)).toThrow(/p160/);
});

test('output file has version, attribution and rounded coordinates, no secrets', () => {
  const osm = fixture([node(1, 40.7301234567, -73.9901234567), node(2, 40.731, LNG), way(10, [1, 2], { highway: 'residential' })]);
  const g = lib.buildGraph(osm, { box: BOX });
  const out = lib.toOutput(g, 'Mon Nov 16 15:11:26 UTC 2026');
  expect(out.version).toBe(1);
  expect(out.attribution).toMatch(/OpenStreetMap contributors/);
  expect(out.attribution).toMatch(/ODbL/);
  expect(out.nodes[0]).toEqual([1, 40.730123, -73.990123]);
  expect(out.edges[0][2]).toBe(Math.round(out.edges[0][2] * 10) / 10);
  expect(JSON.stringify(out)).not.toMatch(/password|token|apikey|secret/i);
});

test('committed content/walk-graph.v1.json: ends exist, one piece, all 34 places within the limit', () => {
  const root = path.join(__dirname, '..', '..');
  const out = JSON.parse(fs.readFileSync(path.join(root, 'content', 'walk-graph.v1.json'), 'utf8'));
  const stories = JSON.parse(fs.readFileSync(path.join(root, 'content', 'stories.v1.json'), 'utf8'));
  const ids = new Set(out.nodes.map((n: number[]) => n[0]));
  expect(ids.size).toBe(out.nodes.length);
  const seen = new Set<string>();
  const bad: string[] = [];
  const adj = new Map<number, number[]>();
  for (const [a, b, m] of out.edges as number[][]) {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    // Collected, not one expect per edge: the full Manhattan file has 34,000 edges.
    if (!ids.has(a) || !ids.has(b) || a === b || !(m > 0) || seen.has(key)) bad.push(key);
    seen.add(key);
    adj.set(a, [...(adj.get(a) || []), b]);
    adj.set(b, [...(adj.get(b) || []), a]);
  }
  expect(bad).toEqual([]);
  const start = out.nodes[0][0];
  const reached = new Set<number>([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.pop() as number;
    for (const nxt of adj.get(cur) || []) if (!reached.has(nxt)) { reached.add(nxt); queue.push(nxt); }
  }
  expect(reached.size).toBe(out.nodes.length);
  const graph = {
    nodes: out.nodes.map((n: number[]) => ({ id: n[0], lat: n[1], lng: n[2] })),
    edges: out.edges.map((e: number[]) => ({ a: e[0], b: e[1], m: e[2] })),
  };
  expect(stories.groups.length).toBe(34);
  // Plan 61 step 3: places on the approved allow-list may be farther, walked to from their approach point.
  const allow = lib.parseAllowList(fs.readFileSync(path.join(root, 'tools', 'walk-graph', 'far-places.csv'), 'utf8'));
  const res = lib.checkPlaces(graph, stories.groups, lib.MAX_PLACE_M, allow);
  expect(res.rows.length).toBe(34);
});

// Plan 61 step 4: the walk file is also written precompressed; the server sends the .gz when the browser accepts gzip.
test('writeWalkFiles writes the plain file and a .gz that unzips to it, the same bytes every time', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const zlib = require('zlib');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-'));
  const out = path.join(dir, 'walk-graph.v1.json');
  const body = { version: 1, attribution: 'x', nodes: [[1, 40.73, -73.99]], edges: [] };
  lib.writeWalkFiles(out, body);
  const plain = fs.readFileSync(out);
  expect(plain.toString('utf8')).toBe(`${JSON.stringify(body)}\n`);
  const gz1 = fs.readFileSync(`${out}.gz`);
  expect(zlib.gunzipSync(gz1).equals(plain)).toBe(true);
  lib.writeWalkFiles(out, body);
  expect(fs.readFileSync(`${out}.gz`).equals(gz1)).toBe(true);
});


// Plan 61 step 3: street map for all of Manhattan (outline clip, bridges dropped, allow-list with approach points).
// Square outline around lat 40.0-41.0, lng -74.5 to -73.5 with a hole; coordinates are [lng, lat].
const OUTLINE = {
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'MultiPolygon',
    coordinates: [[
      [[-74.5, 40.0], [-73.5, 40.0], [-73.5, 41.0], [-74.5, 41.0], [-74.5, 40.0]],
      [[-73.7, 40.9], [-73.6, 40.9], [-73.6, 40.95], [-73.7, 40.95], [-73.7, 40.9]],
    ]],
  },
};

test('outline: keeps an edge only if both ends are inside the outline (holes are outside)', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 41.5),
    node(4, 40.92, -73.65), node(5, 40.921, -73.65),
    way(10, [1, 2, 3], { highway: 'secondary' }),
    way(11, [4, 5], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { outline: OUTLINE });
  expect(g.edges.map((e: { a: number; b: number }) => [e.a, e.b])).toEqual([[1, 2]]);
});

test('outline wins over the box when both are given; box alone still clips as before', () => {
  const tiny = { minLat: 40.7305, maxLat: 40.7315, minLng: -74.0, maxLng: -73.98 };
  const osm = fixture([node(1, 40.730), node(2, 40.731), way(10, [1, 2], { highway: 'residential' })]);
  expect(lib.buildGraph(osm, { box: tiny }).edges.length).toBe(0);
  expect(lib.buildGraph(osm, { box: tiny, outline: OUTLINE }).edges.length).toBe(1);
});

test('dropped pieces name a street and a point so they can be looked at', () => {
  const osm = fixture([
    node(7, 40.735, -73.98), node(8, 40.736, -73.98),
    way(11, [7, 8], { highway: 'residential', name: 'Island Road' }),
    node(1, 40.730), node(2, 40.731), node(3, 40.732),
    way(10, [1, 2, 3], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { box: BOX });
  expect(g.dropped.list).toEqual([{ size: 2, sampleNodeId: 7 }]);
  expect(g.dropped.where).toEqual([{ sampleNodeId: 7, lat: 40.735, lng: -73.98, street: 'Island Road' }]);
});

// Allow-list: tools/walk-graph/far-places.csv (place_id, reason, approach_lat, approach_lng, approach_source, max_offset_m).
const ALLOW_HEAD = 'place_id,reason,approach_lat,approach_lng,approach_source,max_offset_m';
const mPerDegLng = 111195 * Math.cos((40.731 * Math.PI) / 180);
const street = () => lib.buildGraph(fixture([node(1, 40.728), node(2, 40.734), way(10, [1, 2], { highway: 'residential' })]), { box: BOX });
const east = (m: number) => LNG + m / mPerDegLng;

test('allow-list file: parses rows; an entry with no approach point, no source or an offset over 300 m stops', () => {
  expect(lib.MAX_ALLOW_M).toBe(300);
  const ok = lib.parseAllowList(`${ALLOW_HEAD}\ncastle-clinton,shore beside dropped West Street,40.731,${east(20)},park gate (Battery Park map),250\n`);
  expect(ok).toEqual([{ place_id: 'castle-clinton', reason: 'shore beside dropped West Street', lat: 40.731, lng: east(20),
    source: 'park gate (Battery Park map)', maxM: 250 }]);
  expect(lib.parseAllowList(`${ALLOW_HEAD}\n`)).toEqual([]);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,shore,,,gate,200\n`)).toThrow(/x: no approach point/);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,shore,40.731,-73.99,,200\n`)).toThrow(/x: no approach source/);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,shore,40.731,-73.99,gate,301\n`)).toThrow(/x: max offset/);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,shore,40.731,-73.99,gate,\n`)).toThrow(/x: max offset/);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,,40.731,-73.99,gate,200\n`)).toThrow(/x: no reason/);
  expect(() => lib.parseAllowList(`${ALLOW_HEAD}\nx,a,40.731,-73.99,gate,200\nx,b,40.731,-73.99,gate,200\n`)).toThrow(/x: listed twice/);
  expect(() => lib.parseAllowList('place_id,reason\nx,a\n')).toThrow(/columns/);
});

test('allow-list place over 150 m passes with its approach point; the same place off the list stops', () => {
  const g = street();
  const far = { id: 'far', name: 'far', lat: 40.731, lng: east(220) };
  const allow = lib.parseAllowList(`${ALLOW_HEAD}\nfar,park place,40.731,${east(40)},gate,300\n`);
  const res = lib.checkPlaces(g, [far], lib.MAX_PLACE_M, allow);
  expect(res.approaches).toEqual([{ place_id: 'far', lat: 40.731, lng: east(40) }]);
  expect(() => lib.checkPlaces(g, [far], lib.MAX_PLACE_M)).toThrow(/far \(220 m\)/);
  expect(() => lib.checkPlaces(g, [far], lib.MAX_PLACE_M, [])).toThrow(/far \(220 m\)/);
});

test('allow-list: pin farther from its approach point than the entry allows stops; approach over 150 m from a street stops', () => {
  const g = street();
  const far = { id: 'far', name: 'far', lat: 40.731, lng: east(260) };
  const tooFarFromApproach = lib.parseAllowList(`${ALLOW_HEAD}\nfar,park,40.731,${east(40)},gate,200\n`);
  expect(() => lib.checkPlaces(g, [far], lib.MAX_PLACE_M, tooFarFromApproach)).toThrow(/far: pin 220 m from its approach point \(limit 200 m\)/);
  const approachOffStreet = lib.parseAllowList(`${ALLOW_HEAD}\nfar,park,40.731,${east(170)},gate,300\n`);
  expect(() => lib.checkPlaces(g, [far], lib.MAX_PLACE_M, approachOffStreet)).toThrow(/far: approach point 170 m from any street/);
});

test('allow-list: a place within 150 m may also have an approach point (wrong side of a fence); unused entries are reported', () => {
  const g = street();
  const near = { id: 'near', name: 'near', lat: 40.731, lng: east(30) };
  const allow = lib.parseAllowList(`${ALLOW_HEAD}\nnear,fence,40.731,${east(5)},gate,300\ngone,old,40.731,${east(5)},gate,300\n`);
  const res = lib.checkPlaces(g, [near], lib.MAX_PLACE_M, allow);
  expect(res.approaches).toEqual([{ place_id: 'near', lat: 40.731, lng: east(5) }]);
  expect(res.unusedAllow).toEqual(['gone']);
});

test('walk file carries the approaches list (sorted by place_id) only when there is one', () => {
  const g = street();
  expect('approaches' in lib.toOutput(g, 'd')).toBe(false);
  expect('approaches' in lib.toOutput(g, 'd', [])).toBe(false);
  const out = lib.toOutput(g, 'd', [{ place_id: 'b', lat: 40.7311234567, lng: -73.99 }, { place_id: 'a', lat: 40.73, lng: -73.99 }]);
  expect(out.approaches).toEqual([{ place_id: 'a', lat: 40.73, lng: -73.99 }, { place_id: 'b', lat: 40.731123, lng: -73.99 }]);
});

test('committed far-places.csv parses and the Manhattan outline file is a MultiPolygon', () => {
  const root = path.join(__dirname, '..', '..', 'tools', 'walk-graph');
  const allow = lib.parseAllowList(fs.readFileSync(path.join(root, 'far-places.csv'), 'utf8'));
  expect(Array.isArray(allow)).toBe(true);
  const outline = JSON.parse(fs.readFileSync(path.join(root, 'manhattan-outline.geojson'), 'utf8'));
  expect(outline.geometry.type).toBe('MultiPolygon');
  // Union Square is inside; Hoboken and Long Island City are not.
  expect(lib.inOutline(40.7359, -73.9906, outline)).toBe(true);
  expect(lib.inOutline(40.7440, -74.0324, outline)).toBe(false);
  expect(lib.inOutline(40.7447, -73.9485, outline)).toBe(false);
});

test('Overpass query: the 7 street kinds, bridge tags kept, Manhattan box, a User-Agent', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const pull = require(path.join(__dirname, '..', '..', 'tools', 'walk-graph', 'pull-osm.js'));
  const q = pull.overpassQuery();
  for (const k of lib.KINDS) expect(q).toContain(k);
  expect(q).toMatch(/out body/);
  expect(q).toContain(`(${pull.BBOX.join(',')})`);
  expect(pull.BBOX).toEqual([40.679, -74.048, 40.883, -73.906]);
  expect(q).toContain('(._;>;);');
  expect(q).not.toMatch(/bridge/);
  expect(pull.USER_AGENT).toMatch(/nyc-explorer/);
  expect(pull.attributionDate(new Date(Date.UTC(2026, 10, 16, 15, 11, 26)))).toBe('Mon Nov 16 15:11:26 UTC 2026');
});

test('checkPlaces stops on a place listed twice; allow-list header with spaces and a BOM still reads', () => {
  const g = street();
  const p = { id: 'p', name: 'p', lat: 40.731, lng: east(10) };
  expect(() => lib.checkPlaces(g, [p, p], lib.MAX_PLACE_M, [])).toThrow(/listed twice: p/);
  const spaced = `\uFEFFplace_id, reason, approach_lat, approach_lng, approach_source, max_offset_m\np,fence,40.731,${east(5)},gate,100\n`;
  expect(lib.parseAllowList(spaced).map((a: { place_id: string }) => a.place_id)).toEqual(['p']);
});

test('build.js: --outline and --allow are used; an unused allow-list entry stops before any file is written', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { spawnSync } = require('child_process');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgb-'));
  const w = (n: string, t: string) => { fs.writeFileSync(path.join(dir, n), t); return path.join(dir, n); };
  const osmF = w('osm.json', JSON.stringify(fixture([node(1, 40.728), node(2, 40.734), way(10, [1, 2], { highway: 'residential' })])));
  const dateF = w('date.txt', 'Mon Nov 16 15:11:26 UTC 2026\n');
  const storiesF = w('stories.json', JSON.stringify({ groups: [{ id: 'far', name: 'far', lat: 40.731, lng: east(220) }] }));
  const outlineF = w('outline.json', JSON.stringify(OUTLINE));
  const okAllow = w('ok.csv', `${ALLOW_HEAD}\nfar,park,40.731,${east(40)},gate,300\n`);
  const badAllow = w('bad.csv', `${ALLOW_HEAD}\nfar,park,40.731,${east(40)},gate,300\nfra,typo,40.731,${east(40)},gate,300\n`);
  const build = path.join(__dirname, '..', '..', 'tools', 'walk-graph', 'build.js');
  const out = path.join(dir, 'walk.json');
  const ok = spawnSync(process.execPath, [build, osmF, dateF, storiesF, out, '--outline', outlineF, '--allow', okAllow], { encoding: 'utf8' });
  expect(ok.status, ok.stderr).toBe(0);
  expect(ok.stdout).toMatch(/area outline/);
  expect(JSON.parse(fs.readFileSync(out, 'utf8')).approaches).toEqual([{ place_id: 'far', lat: 40.731, lng: Math.round(east(40) * 1e6) / 1e6 }]);
  fs.unlinkSync(out);
  const bad = spawnSync(process.execPath, [build, osmF, dateF, storiesF, out, '--outline', outlineF, '--allow', badAllow], { encoding: 'utf8' });
  expect(bad.status).toBe(1);
  expect(bad.stderr).toMatch(/STOP: allow-list entries with no place in the stories file: fra/);
  expect(fs.existsSync(out)).toBe(false);
  const off = spawnSync(process.execPath, [build, osmF, dateF, storiesF, out, '--outline', outlineF], { encoding: 'utf8' });
  expect(off.status).toBe(1);
  expect(off.stderr).toMatch(/far \(220 m\)/);
});

// Plan 61 amendment 2: walk up to a bridge, not over it.
// Fixture "island": a north-south street 1-2-3; nodes 41.5 are outside the outline (another borough).
test('am2: a viaduct joining two streets is kept and listed as kept', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 40.732), node(4, 40.733), node(5, 40.731, -73.989),
    way(10, [1, 2], { highway: 'residential', name: 'A' }),
    way(11, [2, 3], { highway: 'primary', bridge: 'viaduct', name: 'Riverside Drive' }),
    way(12, [3, 4], { highway: 'residential', name: 'A' }),
    way(13, [1, 5, 4], { highway: 'residential', name: 'B' }),
  ]);
  const g = lib.buildGraph(osm, { outline: OUTLINE });
  expect(g.edges.length).toBe(5);
  expect(g.bridges.kept).toEqual([{ name: 'Riverside Drive', ways: 1, wayIds: [11] }]);
  expect(g.bridges.pruned).toEqual([]);
});

const riverOsm = () => fixture([
  node(1, 40.730), node(2, 40.731), node(3, 40.732),
  node(4, 40.733), node(5, 40.734), node(6, 41.5),
  way(10, [1, 2, 3], { highway: 'residential', name: 'Second Avenue' }),
  way(11, [3, 4], { highway: 'primary', bridge: 'yes', name: 'Queensboro Bridge' }),
  way(12, [4, 5, 6], { highway: 'primary', bridge: 'yes', name: 'Queensboro Bridge' }),
]);

test('am2: a river bridge is cut back to the last street junction on land; the street stays', () => {
  const g = lib.buildGraph(riverOsm(), { outline: OUTLINE });
  expect(g.edges.map((e: { a: number; b: number }) => [e.a, e.b])).toEqual([[1, 2], [2, 3]]);
  expect(g.bridges.pruned).toEqual([{ name: 'Queensboro Bridge', ways: 2, wayIds: [11, 12] }]);
  expect(g.bridges.kept).toEqual([]);
  expect(g.bridges.riverKept).toEqual([]);
  expect(g.bridges.riverMissing).toEqual(lib.RIVER_BRIDGES.filter((n: string) => n !== 'Queensboro Bridge'));
});

test('am2: prune result does not depend on input order', () => {
  const a = riverOsm();
  const b = { elements: [...a.elements].reverse() };
  const ga = lib.buildGraph(a, { outline: OUTLINE });
  const gb = lib.buildGraph(b, { outline: OUTLINE });
  expect(gb.edges).toEqual(ga.edges);
  expect(gb.bridges).toEqual(ga.bridges);
});

test('am2: an ordinary dead-end street is never pruned', () => {
  const osm = fixture([node(1, 40.730), node(2, 40.731), node(3, 40.732),
    way(10, [1, 2, 3], { highway: 'residential', name: 'Milligan Place' })]);
  expect(lib.buildGraph(osm, { outline: OUTLINE }).edges.length).toBe(2);
});

test('am2: a deck with foot=no is dropped and its stubs pruned; a foot=no street joined at both ends is kept', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 40.732), node(4, 40.733), node(5, 40.734),
    node(7, 40.731, -73.989), node(8, 40.733, -73.989),
    way(10, [1, 2], { highway: 'residential', name: 'Park Avenue' }),
    way(11, [2, 3], { highway: 'primary', foot: 'no', name: 'Park Avenue' }),
    way(12, [3, 4], { highway: 'primary', bridge: 'yes', foot: 'no', name: 'Park Avenue' }),
    way(13, [4, 5], { highway: 'residential', name: 'Park Avenue' }),
    way(14, [1, 7, 8, 5], { highway: 'residential', name: 'Lexington Avenue' }),
    way(15, [7, 8], { highway: 'primary', foot: 'no', name: 'Park Row' }),
  ]);
  const g = lib.buildGraph(osm, { outline: OUTLINE });
  const keys = g.edges.map((e: { a: number; b: number }) => `${e.a}-${e.b}`);
  expect(keys).not.toContain('3-4');
  expect(keys).not.toContain('2-3');
  expect(keys).toContain('7-8');
  expect(g.bridges.noFoot).toEqual([{ name: 'Park Avenue', ways: 1, wayIds: [12] }]);
  expect(g.bridges.pruned).toEqual([{ name: 'Park Avenue', ways: 1, wayIds: [11] }]);
});

test('am2: the Broadway Bridge link is dropped, so an area joined only by it (Marble Hill) drops out', () => {
  const [lat, lng] = [lib.MAINLAND_LINK.lat, lib.MAINLAND_LINK.lng];
  const osm = fixture([
    node(1, lat - 0.004, lng), node(2, lat - 0.003, lng), node(3, lat - 0.002, lng), node(4, lat - 0.0005, lng),
    node(5, lat + 0.0005, lng), node(6, lat + 0.001, lng), node(7, lat + 0.002, lng),
    way(10, [1, 2, 3, 4], { highway: 'primary', name: 'Broadway' }),
    way(11, [4, 5], { highway: 'primary', bridge: 'movable', name: 'Broadway' }),
    way(12, [5, 6, 7], { highway: 'residential', name: 'West 225th Street' }),
  ]);
  const g = lib.buildGraph(osm, { outline: OUTLINE });
  expect(g.nodes.map((n: { id: number }) => n.id)).toEqual([1, 2, 3, 4]);
  expect(g.dropped.where).toEqual([{ sampleNodeId: 5, lat: lat + 0.0005, lng, street: 'West 225th Street' }]);
  expect(g.bridges.mainland).toEqual([{ name: 'Broadway', ways: 1, wayIds: [11] }]);
});

test('am2: kept edges of a river-list bridge are printed with coordinates', () => {
  const osm = fixture([
    node(1, 40.730), node(2, 40.731), node(3, 40.732), node(4, 40.733), node(5, 40.731, -73.989),
    way(10, [1, 2], { highway: 'residential' }),
    way(11, [2, 3], { highway: 'primary', bridge: 'yes', name: 'Madison Avenue Bridge' }),
    way(12, [3, 4, 5, 1], { highway: 'residential' }),
  ]);
  const g = lib.buildGraph(osm, { outline: OUTLINE });
  expect(g.bridges.riverKept).toEqual([{ name: 'Madison Avenue Bridge', wayId: 11, from: [40.731, LNG], to: [40.732, LNG] }]);
});

test('am2: launch-box build unchanged: bridges, foot=no decks and Broadway Bridge kept, nothing pruned', () => {
  const g = lib.buildGraph(riverOsm(), { box: { minLat: 40.0, maxLat: 41.0, minLng: -74.5, maxLng: -73.5 } });
  expect(g.edges.length).toBe(4);
  expect(g.bridges).toEqual({ kept: [], pruned: [], noFoot: [], mainland: [], riverKept: [], riverMissing: [] });
});

// Deck guard: a place whose nearest street is a bridge deck.
const deckOsm = () => fixture([
  node(1, 40.728), node(2, 40.730), node(3, 40.732), node(4, 40.734), node(5, 40.730, -73.9875), node(6, 40.732, -73.9875),
  way(10, [1, 2], { highway: 'residential' }),
  way(11, [2, 3], { highway: 'primary', bridge: 'viaduct', name: 'Riverside Drive' }),
  way(12, [3, 4], { highway: 'residential' }),
  way(13, [2, 5, 6, 3], { highway: 'residential', name: 'Twelfth Avenue' }),
]);

test('am2: deck guard stops a place whose nearest street is a deck; an allow-list approach point passes it', () => {
  const g = lib.buildGraph(deckOsm(), { outline: OUTLINE });
  const under = { id: 'cotton-club', name: 'Cotton Club', lat: 40.731, lng: east(20) };
  expect(() => lib.checkPlaces(g, [under], lib.MAX_PLACE_M, [])).toThrow(/cotton-club: nearest street is a bridge deck \(Riverside Drive\)/);
  const allow = lib.parseAllowList(`${ALLOW_HEAD}\ncotton-club,under the viaduct,40.731,-73.9875,street corner,300\n`);
  const res = lib.checkPlaces(g, [under], lib.MAX_PLACE_M, allow);
  expect(res.onDeck).toEqual([]);
  const report = lib.checkPlaces(g, [under], lib.MAX_PLACE_M, [], { deckStop: false });
  expect(report.onDeck).toEqual([{ id: 'cotton-club', what: 'place', street: 'Riverside Drive' }]);
});

test('am2: deck guard reports an approach point that is itself nearest a deck', () => {
  const g = lib.buildGraph(deckOsm(), { outline: OUTLINE });
  const p = { id: 'p', name: 'p', lat: 40.731, lng: -73.9875 };
  const allow = lib.parseAllowList(`${ALLOW_HEAD}\np,fence,40.731,${east(5)},gate,300\n`);
  expect(() => lib.checkPlaces(g, [p], lib.MAX_PLACE_M, allow)).toThrow(/p: approach point nearest a bridge deck/);
  const report = lib.checkPlaces(g, [p], lib.MAX_PLACE_M, allow, { deckStop: false });
  expect(report.onDeck).toEqual([{ id: 'p', what: 'approach', street: 'Riverside Drive' }]);
});
