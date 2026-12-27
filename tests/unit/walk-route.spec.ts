import { test, expect } from '@playwright/test';
import * as path from 'node:path';

// How picked interests change a route's list (Stephen, Dec 23 2026): few stops, they sort; many stops, they filter.
/* eslint-disable @typescript-eslint/no-var-requires */
const JS = path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js');
const R = require(path.join(JS, 'walk-route.js'));
const W = require(path.join(JS, 'walk-core.js'));

type Row = { id: string; position: number; quiet: boolean; isStory: boolean };
// One straight avenue with n places along it; every third one is tagged.
const make = (n: number) => {
  const lat = (i: number) => 40.73 + i * 0.0004;
  const graph = W.prepareGraph({ version: 1, nodes: [[1, lat(-1), -73.99], [2, lat(n), -73.99]], edges: [[1, 2, Math.round((n + 1) * 44.5)]] });
  const groups = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, lat: lat(i), lng: -73.9899, interests: i % 3 === 1 ? ['religion'] : [], stories: [{}] }));
  return R.route(W, graph, groups, { kind: 'place', id: 'p0' }, { kind: 'place', id: `p${n - 1}` });
};

test('no picks: everything, in walking order', () => {
  const r = make(8);
  const a = R.arrange(W, r, []);
  expect(a.mode).toBe('all');
  expect(a.rows.map((x: Row) => x.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(a.quietIds).toEqual([]);
  expect(r.interestCounts).toEqual({ religion: 3 });
});

test('up to 12 stops: picks first, nothing hidden, Start first, End last, numbers keep the walking order', () => {
  const a = R.arrange(W, make(12), ['religion']);
  expect(a.mode).toBe('sort');
  expect(a.rows.map((x: Row) => x.id)).toEqual(['p0', 'p1', 'p4', 'p7', 'p10', 'p2', 'p3', 'p5', 'p6', 'p8', 'p9', 'p11']);
  expect(a.rows.map((x: Row) => x.position)).toEqual([1, 2, 5, 8, 11, 3, 4, 6, 7, 9, 10, 12]);
  expect(a.storyPlaceIds).toHaveLength(12);
  expect(a.quietIds.sort()).toEqual(['p0', 'p11', 'p2', 'p3', 'p5', 'p6', 'p8', 'p9']);
});

test('13 stops: only the picks stay, numbered 1, 2, 3; Start and End stay as plain ends', () => {
  const a = R.arrange(W, make(13), ['religion']);
  expect(a.mode).toBe('filter');
  expect(a.rows.map((x: Row) => [x.id, x.position, x.isStory])).toEqual([['p0', 1, false], ['p1', 2, true], ['p4', 3, true], ['p7', 4, true], ['p10', 5, true], ['p12', 6, false]]);
  expect(a.quietIds).toEqual([]);
});

test('years go with the name', () => {
  const r = make(4);
  r.byId.get('p1').years = '1851\u20131909';
  expect(R.arrange(W, r, []).rows[1].name).toBe('P1, 1851\u20131909');
});
