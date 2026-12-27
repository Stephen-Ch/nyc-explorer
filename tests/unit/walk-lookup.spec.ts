import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Typed corners, addresses and well-known names against points placed by hand (from the party's checks P3c and P3f).
/* eslint-disable @typescript-eslint/no-var-requires */
const ROOT = path.join(__dirname, '..', '..');
const JS = path.join(ROOT, 'apps', 'web-mvc', 'wwwroot', 'js');
const L = require(path.join(JS, 'lookup.js'));
const LANDMARKS = require(path.join(JS, 'walk-landmarks.js')) as [RegExp, string, string][];
const R = require(path.join(JS, 'walk-route.js'));
const W = require(path.join(JS, 'walk-core.js'));
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const corners = L.prepareCorners(read('content/corners.v1.json'));

type Case = { text: string; expect: string; lat: number; lng: number };
const check = (file: string, find: (text: string) => { status: string; items: { lat: number; lng: number }[] }) => {
  const { cases } = read(`tests/fixtures/lookup/${file}`) as { cases: Case[] };
  expect(cases.length).toBeGreaterThan(10);
  const wrong = cases.filter((c) => {
    const r = find(c.text);
    return r.status !== c.expect || (c.expect === 'one' && L.metres(c, r.items[0]) > 40);
  });
  expect(wrong.map((c) => c.text)).toEqual([]);
};

test('typed corners land within 40 m of the hand-placed point', () => check('p3c-corners.json', (t) => L.findCorner(corners, t)));

test('typed addresses land within 40 m of the hand-placed point', () => {
  const addresses = L.prepareAddresses(read('content/addresses.v1.json'));
  check('p3f-addresses.json', (t) => L.findAddress(addresses, t));
});

test('every well-known name leads to exactly one corner, on a street in Manhattan', () => {
  const graph = W.prepareGraph(read('content/walk-graph.v1.json'));
  const outline = read('content/manhattan-outline.json');
  for (const [pattern, name, corner] of LANDMARKS) {
    const r = L.findCorner(corners, corner);
    expect(`${name}: ${r.status}`).toBe(`${name}: one`);
    expect(R.checkPoint(W, graph, outline, r.items[0].lat, r.items[0].lng)).toMatchObject({ ok: true, confirm: false });
    if (name !== 'Academy of Music site') expect(name.toLowerCase()).toMatch(pattern);
  }
});
