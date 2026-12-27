import { test, expect } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

// Plan 61 step 4: faster walk search (binary heap, ties by node id, early stop), approach points, same-point message.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));

const R = 6371008.8;
const LAT0 = 40.7359;
const LNG0 = -73.9906;
const ll = (x: number, y: number): [number, number] => [
  LAT0 + (y / R) * (180 / Math.PI),
  LNG0 + (x / (R * Math.cos((LAT0 * Math.PI) / 180))) * (180 / Math.PI),
];
type Pt = [number, number];
const graphJson = (pts: Record<number, Pt>, links: [number, number][], extra: Record<string, unknown> = {}) => ({
  version: 1,
  attribution: 'unit fixture',
  nodes: Object.entries(pts).map(([id, [x, y]]) => [Number(id), ...ll(x, y)]),
  edges: links.map(([a, b]) => [a, b, Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1])]),
  ...extra,
});
const place = (id: string, name: string, x: number, y: number) => {
  const [lat, lng] = ll(x, y);
  return { id, name, lat, lng, approx: false, stories: [{ id: `${id}-0` }] };
};

// Local metres of a lat/lng (same projection idea as walk-core, centred on LAT0/LNG0).
const xy = ([lat, lng]: number[]) => ({
  x: ((lng - LNG0) * Math.PI / 180) * R * Math.cos((LAT0 * Math.PI) / 180),
  y: ((lat - LAT0) * Math.PI / 180) * R,
});
const distToSeg = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const t = d2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / d2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

// Every drawn segment is a graph edge, or part of an edge at either end (no straight jump across a block).
type GraphJson = { nodes: number[][]; edges: number[][] };
type GraphLookup = { byKey: Map<string, number>; pos: Map<number, { x: number; y: number }>; edgeSet: Set<string>; incident: Map<number, number[][]> };
const lookups = new WeakMap<GraphJson, GraphLookup>(); // made once per file: the full Manhattan map is big
function lookupOf(json: GraphJson): GraphLookup {
  const made = lookups.get(json);
  if (made) return made;
  const byKey = new Map<string, number>();
  const pos = new Map<number, { x: number; y: number }>();
  for (const [id, lat, lng] of json.nodes) {
    byKey.set(`${lat.toFixed(9)},${lng.toFixed(9)}`, id);
    pos.set(id, xy([lat, lng]));
  }
  const edgeSet = new Set<string>();
  const incident = new Map<number, number[][]>();
  for (const [a, b] of json.edges) {
    edgeSet.add(a < b ? `${a}|${b}` : `${b}|${a}`);
    incident.set(a, [...(incident.get(a) || []), [a, b]]);
    incident.set(b, [...(incident.get(b) || []), [a, b]]);
  }
  const lookup = { byKey, pos, edgeSet, incident };
  lookups.set(json, lookup);
  return lookup;
}
function checkContinuous(json: { nodes: number[][]; edges: number[][] }, line: number[][]): string | null {
  const { byKey, pos, edgeSet, incident } = lookupOf(json);
  const onEdgeOf = (p: number[], node: number) => (incident.get(node) || [])
    .some(([a, b]) => distToSeg(xy(p), pos.get(a)!, pos.get(b)!) < 0.05);
  if (line.length < 2) return 'line shorter than 2 points';
  if (line.length === 2) {
    const ok = json.edges.some(([a, b]) => distToSeg(xy(line[0]), pos.get(a)!, pos.get(b)!) < 0.05
      && distToSeg(xy(line[1]), pos.get(a)!, pos.get(b)!) < 0.05);
    return ok ? null : 'two-point line is not on one edge';
  }
  const inner = line.slice(1, -1).map((p) => byKey.get(`${p[0].toFixed(9)},${p[1].toFixed(9)}`));
  if (inner.some((id) => id === undefined)) return 'inner point is not a node';
  for (let i = 0; i < inner.length - 1; i += 1) {
    const a = inner[i] as number;
    const b = inner[i + 1] as number;
    if (!edgeSet.has(a < b ? `${a}|${b}` : `${b}|${a}`)) return `no edge ${a}-${b}`;
  }
  if (!onEdgeOf(line[0], inner[0] as number)) return 'start is not on an edge of the first node';
  if (!onEdgeOf(line[line.length - 1], inner[inner.length - 1] as number)) return 'end is not on an edge of the last node';
  return null;
}

// A straight street from (0,0) to (400,0), nodes every 100 m.
const LINE = graphJson({ 1: [0, 0], 2: [100, 0], 3: [200, 0], 4: [300, 0], 5: [400, 0] }, [[1, 2], [2, 3], [3, 4], [4, 5]]);

test('two routes of equal length: the one through the lower node id is drawn', () => {
  // Diamond 1-(2 north | 3 south)-4, listed so the old search met node 3 first.
  const json = graphJson(
    { 0: [-100, 0], 1: [0, 0], 2: [100, 100], 3: [100, -100], 4: [200, 0], 5: [300, 0] },
    [[0, 1], [1, 3], [3, 4], [1, 2], [2, 4], [4, 5]],
  );
  const g = W.prepareGraph(json);
  const groups = [place('a', 'A', -50, 5), place('b', 'B', 250, 5)];
  for (const [f, t] of [['a', 'b'], ['b', 'a']]) {
    const r = W.planWalk(g, groups, f, t);
    expect(r.ok).toBe(true);
    const north = ll(100, 100);
    expect(r.line.some((p: number[]) => Math.abs(p[0] - north[0]) < 1e-9 && Math.abs(p[1] - north[1]) < 1e-9), `${f}->${t}`).toBe(true);
    expect(checkContinuous(json, r.line)).toBeNull();
  }
});

test('From and To on the same edge, both orders: straight along the edge, same length', () => {
  const g = W.prepareGraph(LINE);
  const groups = [place('a', 'A', 120, 5), place('b', 'B', 180, -5)];
  const ab = W.planWalk(g, groups, 'a', 'b');
  const ba = W.planWalk(g, groups, 'b', 'a');
  expect(ab.ok && ba.ok).toBe(true);
  expect(ab.line.length).toBe(2);
  expect(Math.abs(ab.metres - 60)).toBeLessThan(0.01);
  expect(Math.abs(ba.metres - ab.metres)).toBeLessThan(1e-6);
  expect(checkContinuous(LINE, ab.line)).toBeNull();
  expect(checkContinuous(LINE, ba.line)).toBeNull();
});

test('From exactly on a node, and To exactly on a node', () => {
  const g = W.prepareGraph(LINE);
  const groups = [place('a', 'A', 100, 0), place('b', 'B', 300, 0)];
  const r = W.planWalk(g, groups, 'a', 'b');
  expect(r.ok).toBe(true);
  expect(Math.abs(r.metres - 200)).toBeLessThan(0.01);
  expect(checkContinuous(LINE, r.line)).toBeNull();
});

test('From and To snapping to the same point: a message, no line', () => {
  const g = W.prepareGraph(LINE);
  const groups = [place('a', 'A', 150, 20), place('b', 'B', 150, -30)];
  const r = W.planWalk(g, groups, 'a', 'b');
  expect(r.ok).toBe(false);
  expect(r.reason).toBe('same-point');
  expect(r.line).toBeUndefined();
});

test('the search stops once both ends of the destination street are settled', () => {
  const pts: Record<number, Pt> = {};
  const links: [number, number][] = [];
  for (let i = 1; i <= 300; i += 1) {
    pts[i] = [i * 100, 0];
    if (i > 1) links.push([i - 1, i]);
  }
  const g = W.prepareGraph(graphJson(pts, links));
  const r = W.planWalk(g, [place('a', 'A', 150, 5), place('b', 'B', 450, 5)], 'a', 'b');
  expect(r.ok).toBe(true);
  expect(Math.abs(r.metres - 300)).toBeLessThan(0.01);
  expect(r.settled).toBeLessThan(20);
});

test('approach points: a place with one is walked to and from its approach point; its pin is untouched', () => {
  const [alat, alng] = ll(380, 5);
  const json = graphJson({ 1: [0, 0], 2: [100, 0], 3: [200, 0], 4: [300, 0], 5: [400, 0] }, [[1, 2], [2, 3], [3, 4], [4, 5]],
    { approaches: [{ place_id: 'b', lat: alat, lng: alng }, { place_id: 'bad', lat: 'x', lng: null }] });
  const g = W.prepareGraph(json);
  const pinB = place('b', 'B', 100, 120);
  const groups = [place('a', 'A', 0, 10), pinB];
  const ab = W.planWalk(g, groups, 'a', 'b');
  expect(ab.ok).toBe(true);
  const end = xy(ab.line[ab.line.length - 1]);
  expect(Math.abs(end.x - 380)).toBeLessThan(0.05);
  expect(Math.abs(end.y)).toBeLessThan(0.05);
  expect(Math.abs(ab.metres - 380)).toBeLessThan(0.05);
  const ba = W.planWalk(g, groups, 'b', 'a');
  const start = xy(ba.line[0]);
  expect(Math.abs(start.x - 380)).toBeLessThan(0.05);
  expect(checkContinuous(json, ab.line)).toBeNull();
  expect(groups[1]).toEqual(pinB);
  expect(groups[1].lat).toBe(ll(100, 120)[0]);
  // Without an approach list the same place snaps from its pin (100 m along).
  const plain = W.planWalk(W.prepareGraph(LINE), groups, 'a', 'b');
  expect(Math.abs(plain.metres - 100)).toBeLessThan(0.05);
});

test('real file: all 1,122 ordered pairs of the 34 places keep their length (within 1 m) and draw a continuous line', () => {
  const root = path.join(__dirname, '..', '..');
  const json = JSON.parse(fs.readFileSync(path.join(root, 'content', 'walk-graph.v1.json'), 'utf8'));
  const before = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', 'walk', 'real-pairs-before.json'), 'utf8'));
  const g = W.prepareGraph(json);
  const groups = JSON.parse(fs.readFileSync(path.join(root, 'content', 'stories.v1.json'), 'utf8')).groups;
  expect(groups.map((x: { id: string }) => x.id)).toEqual(before.ids);
  expect(before.pairs.length).toBe(1122);
  let changedLists = 0;
  let changedLines = 0;
  for (const [fi, ti, metres, lineHash, list] of before.pairs as [number, number, number, string, string][]) {
    const r = W.planWalk(g, groups, before.ids[fi], before.ids[ti]);
    expect(r.ok, `${fi}->${ti}`).toBe(true);
    expect(Math.abs(r.metres - metres), `${fi}->${ti}`).toBeLessThanOrEqual(1);
    expect(checkContinuous(json, r.line), `${fi}->${ti}`).toBeNull();
    const nowList = r.list.map((p: { id: string }) => before.ids.indexOf(p.id)).join(' ');
    if (nowList !== list) changedLists += 1;
    if (crypto.createHash('sha256').update(JSON.stringify(r.line)).digest('hex').slice(0, 16) !== lineHash) changedLines += 1;
  }
  // Diff review Dec 2: the heap drew every real walk exactly as before. A future change must be looked at
  // (tools/walk-graph/compare-pairs.js lists old and new place lists for Stephen) before this count is changed.
  expect(changedLines).toBe(0);
  expect(changedLists).toBe(0);
});
