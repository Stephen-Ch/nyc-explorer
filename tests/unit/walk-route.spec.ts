import { test, expect } from '@playwright/test';
import * as path from 'node:path';

// The places a route passes, numbered in walking order.
/* eslint-disable @typescript-eslint/no-var-requires */
const JS = path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js');
const R = require(path.join(JS, 'walk-route.js'));
const W = require(path.join(JS, 'walk-core.js'));

type Stop = { place: { id: string }; role: string; number: number };
// One straight avenue with n places along it.
const make = (n: number, from: object = { kind: 'place', id: 'p0' }, to: object = { kind: 'place', id: `p${n - 1}` }) => {
  const lat = (i: number) => 40.73 + i * 0.0004;
  const graph = W.prepareGraph({ version: 1, nodes: [[1, lat(-1), -73.99], [2, lat(n), -73.99]], edges: [[1, 2, Math.round((n + 1) * 44.5)]] });
  const groups = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, lat: lat(i), lng: -73.9899, stories: [{}] }));
  return R.route(W, graph, groups, from, to);
};

const said = (stops: Stop[]) => stops.map((x) => [x.place.id, x.role, x.number]);

test('between two places: both are on the list, first and last', () => {
  expect(said(make(4).stops)).toEqual([['p0', 'start', 1], ['p1', 'place', 2], ['p2', 'place', 3], ['p3', 'end', 4]]);
});

test('between two points on the map: only the places are listed, numbered from 1', () => {
  const r = make(4, { kind: 'point', lat: 40.7299, lng: -73.99 }, { kind: 'point', lat: 40.7311, lng: -73.99 });
  expect(said(r.stops)).toEqual([['p0', 'place', 1], ['p1', 'place', 2], ['p2', 'place', 3], ['p3', 'place', 4]]);
});
