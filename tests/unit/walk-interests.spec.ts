import { test, expect } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

// Plan 62 P1: the interests filter on a planned walk (project doc plans/plan-62-walk-builder-screen-draft3.md).
// filterWalkList keeps the first (From) and last (To) items always, and keeps a middle item only when its place
// carries at least one picked interest. planWalk is not changed (its 1,122-pair baseline lives in walk-core-plan61).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const W = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));

const item = (id: string) => ({ id, name: `Place ${id}`, count: 1, metres: 0, along: 0 });
// From untagged, To tagged; one untagged middle place, one middle place missing from the groups.
const LIST = ['from', 'm-religion', 'm-untagged', 'm-both', 'm-missing', 'to'].map(item);
const GROUPS = new Map<string, { id: string; interests?: string[] }>([
  ['from', { id: 'from', interests: [] }],
  ['m-religion', { id: 'm-religion', interests: ['religion'] }],
  ['m-untagged', { id: 'm-untagged' }],
  ['m-both', { id: 'm-both', interests: ['food-drink', 'religion'] }],
  ['to', { id: 'to', interests: ['food-drink'] }],
]);
const ids = (list: { id: string }[]) => list.map((x) => x.id);

test.describe('PLAN-62 P1 — filterWalkList', () => {
  test('is exported by walk-core', () => {
    expect(typeof W.filterWalkList).toBe('function');
  });

  test('one interest: middle keeps only places with it; untagged From and tagged To always kept', () => {
    expect(ids(W.filterWalkList(LIST, GROUPS, new Set(['religion'])))).toEqual(['from', 'm-religion', 'm-both', 'to']);
  });

  test('two interests: a middle place with either one is kept (pick any)', () => {
    expect(ids(W.filterWalkList(LIST, GROUPS, new Set(['food-drink', 'religion'])))).toEqual(['from', 'm-religion', 'm-both', 'to']);
    expect(ids(W.filterWalkList(LIST, GROUPS, ['food-drink']))).toEqual(['from', 'm-both', 'to']);
  });

  test('an interest no middle place has: only From and To remain (From/To matching does not count)', () => {
    expect(ids(W.filterWalkList(LIST, GROUPS, new Set(['theater-entertainment'])))).toEqual(['from', 'to']);
    // To carries food-drink, but only middle places decide: the one middle place is untagged, so it goes.
    const short = [item('from'), item('m-untagged'), item('to')];
    expect(ids(W.filterWalkList(short, GROUPS, new Set(['food-drink'])))).toEqual(['from', 'to']);
  });

  test('nothing picked: the list comes back unchanged', () => {
    expect(W.filterWalkList(LIST, GROUPS, new Set())).toEqual(LIST);
    expect(W.filterWalkList(LIST, GROUPS, [])).toEqual(LIST);
  });

  test('does not change the list it is given; items are the same objects', () => {
    const before = JSON.stringify(LIST);
    const out = W.filterWalkList(LIST, GROUPS, new Set(['religion']));
    expect(JSON.stringify(LIST)).toBe(before);
    expect(out[1]).toBe(LIST[1]);
  });

  test('a two-item walk (From, To) keeps both whatever is picked', () => {
    const two = [item('from'), item('to')];
    expect(ids(W.filterWalkList(two, GROUPS, new Set(['jewish-history'])))).toEqual(['from', 'to']);
  });
});

test.describe('PLAN-62 — interest labels reuse the database table (0001 + 0003)', () => {
  // The 22 slugs and labels: 0001 inserts 14 (incl. 19th-century-history), 0003 adds 9 and deletes 19th-century-history.
  const MIG = path.join(__dirname, '..', '..', 'db', 'migrations');
  const pairs = (file: string) => {
    const sql = fs.readFileSync(path.join(MIG, file), 'utf8');
    const block = sql.slice(sql.indexOf('INSERT INTO core.interest (slug, label) VALUES'));
    const values = block.slice(0, block.indexOf(';'));
    return [...values.matchAll(/\('([a-z0-9-]+)','((?:[^']|'')*)'\)/g)].map((m) => [m[1], m[2].replace(/''/g, "'")]);
  };
  const expected = Object.fromEntries(
    [...pairs('0001_init.sql'), ...pairs('0003_research_import.sql')].filter(([slug]) => slug !== '19th-century-history'),
  );
  // Plan 64: the 4 new interests live in the exporter's catalog file, not the database (core.interest stays at 22).
  const extra: Record<string, string> = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'stories-export', 'interests-extra.json'), 'utf8'),
  );

  test('INTEREST_LABELS has exactly the 22 database slugs plus the catalog file, with the same labels', () => {
    expect(Object.keys(expected)).toHaveLength(22);
    expect(Object.keys(extra)).toHaveLength(4);
    for (const slug of Object.keys(extra)) expect(expected[slug], `${slug} is not already a database slug`).toBeUndefined();
    expect(W.INTEREST_LABELS).toEqual({ ...expected, ...extra });
    expect(W.INTEREST_LABELS.religion).toBe('Religion & Faith');
    expect(W.INTEREST_LABELS.transit).toBe('Transit & Getting Around');
  });
});
