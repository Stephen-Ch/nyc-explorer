import { test, expect } from '@playwright/test';
import * as path from 'path';

// The filter's rules by themselves. Expected values are written by hand from the small map below, not computed.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const F = require(path.join(__dirname, '..', '..', 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-filter.js'));

type Years = [number, number][];
const point = (id: string, years: Years, ...interests: string[]) => ({ id, years, interests });
const place = (id: string, ...stories: unknown[]) => ({ id, name: `Place ${id}`, stories });
const WOMEN = 'womens-history';
const LGBTQ = 'lgbtq-history';
const POLITICS = 'politics-civic';
const MUSIC = 'music-nightlife';
const RIGHTS = 'civil-rights';

const HALL = place('hall', point('H2', [[1900, 1900]], MUSIC), point('H1', [[1860, 1860]], POLITICS));
const CLUB = place('club', point('C1', [[1889, 1890]], WOMEN, LGBTQ), point('C2', [[1864, 1864]], WOMEN));
const CHURCH = place('church', point('R1', [[1865, 1865]], RIGHTS, POLITICS), point('R2', []));
const TREE = place('tree', point('T1', [[1700, 1700]]), point('T0', [[1700, 1700]]));
const ROUTE = [HALL, CLUB, CHURCH, TREE];

const pick = (years: string[] = [], interests: string[] = []) => F.selection(years, interests);
const hits = (chosen: unknown, places: unknown[] = ROUTE) => F.split(places, chosen).matching
  .map((m: any) => `${m.place.id}: ${m.points.map((p: any) => p.id).join(' ')}`);
const yearLines = (chosen: unknown, places: unknown[] = ROUTE) => F.panel(places, chosen).years
  .map((y: any) => `${y.id} ${y.count}${y.chosen ? ' on' : ''}${y.disabled ? ' off' : ''}`);
const headingLines = (chosen: unknown, places: unknown[] = ROUTE) => F.panel(places, chosen).headings
  .map((h: any) => `${h.id} ${h.count} ${h.state}: ${h.interests.map((i: any) => `${i.id} ${i.count}${i.chosen ? ' on' : ''}`).join(', ')}`);

test.describe('Filter rules: matching', () => {
  test('nothing chosen shows everything, also points with no interest and no year; earliest first, no year last, ties by id', () => {
    expect(hits(pick())).toEqual(['hall: H1 H2', 'club: C2 C1', 'church: R1 R2', 'tree: T0 T1']);
    expect(F.split(ROUTE, pick()).rest).toEqual([]);
  });

  test('years and interests must fit the same point, not just the same place', () => {
    expect(hits(pick(['1890-1913'], [POLITICS]))).toEqual([]);
    expect(hits(pick(['1815-1864'], [POLITICS]))).toEqual(['hall: H1']);
  });

  test('any chosen interest will do, any chosen range will do', () => {
    expect(hits(pick([], [MUSIC, RIGHTS]))).toEqual(['hall: H2', 'church: R1']);
    expect(hits(pick(['1815-1864', '1890-1913'], [MUSIC, WOMEN]))).toEqual(['hall: H2', 'club: C2 C1']);
  });

  test('range edges: 1864 and 1865, 1889 and 1890; a span fits both sides', () => {
    expect(hits(pick(['1815-1864']))).toEqual(['hall: H1', 'club: C2']);
    expect(hits(pick(['1865-1889']))).toEqual(['club: C1', 'church: R1']);
    expect(hits(pick(['1890-1913']))).toEqual(['hall: H2', 'club: C1']);
  });

  test('a point with no year is left out once a range is chosen; places left over are kept apart, in order', () => {
    const { matching, rest } = F.split(ROUTE, pick(['1865-1889']));
    expect(matching[1].others.map((p: any) => p.id)).toEqual(['R2']);
    expect(rest.map((r: any) => r.place.id)).toEqual(['hall', 'tree']);
  });

  test('ids nobody knows are dropped, so an old link cannot hide everything', () => {
    expect(hits(pick(['1877'], ['stamps'])).length).toBe(4);
  });
});

test.describe('Filter rules: what the panel lists and counts', () => {
  test('opens with every range and interest on the route; a heading counts a place once', () => {
    expect(yearLines(pick())).toEqual(['before-1815 1', '1815-1864 2', '1865-1889 2', '1890-1913 2']);
    expect(headingLines(pick())).toEqual([
      'people 1 none: lgbtq-history 1, womens-history 1',
      'work 2 none: civil-rights 1, politics-civic 2',
      'arts 1 none: music-nightlife 1',
    ]);
  });

  test('the same place twice is still one place', () => {
    const view = F.panel([HALL, HALL, CLUB], pick());
    expect([view.total, view.count, view.headings[1].count]).toEqual([2, 2, 1]);
  });

  test('ticking an interest changes the year numbers but moves no line; an empty range turns off', () => {
    const chosen = pick([], [MUSIC]);
    expect(yearLines(chosen)).toEqual(['before-1815 0 off', '1815-1864 0 off', '1865-1889 0 off', '1890-1913 1']);
    expect(headingLines(chosen).map((l: string) => l.split(':')[0])).toEqual(['people 1 none', 'work 2 none', 'arts 1 some']);
    expect(F.panel(ROUTE, chosen).count).toBe(1);
  });

  test('choosing years drops interests with nothing in them; a chosen year at 0 can still be unticked', () => {
    expect(headingLines(pick(['1890-1913']))).toEqual([
      'people 1 none: lgbtq-history 1, womens-history 1',
      'arts 1 none: music-nightlife 1',
    ]);
    expect(yearLines(pick(['1865-1889'], [MUSIC]))[2]).toBe('1865-1889 0 on');
    expect(yearLines(pick(['after-1913']))).toContain('after-1913 0 on');
  });

  test('an interest chosen by itself stays listed at 0 on the next route', () => {
    expect(headingLines(pick([], [LGBTQ]), [HALL])).toContain('people 0 some: lgbtq-history 0 on');
    expect(F.panel([HALL], pick([], [LGBTQ])).count).toBe(0);
  });

  test('3 then 2 then 0 places', () => {
    const three = [CLUB, place('a', point('A', [[1870, 1870]], WOMEN)), place('b', point('B', [[1900, 1900]], WOMEN))];
    expect(F.panel(three, pick([], [WOMEN])).count).toBe(3);
    expect(F.panel(three, pick(['1890-1913'], [WOMEN])).count).toBe(2);
    expect(F.panel(three, pick(['before-1815'], [WOMEN])).count).toBe(0);
  });

  test('an empty route', () => {
    expect(F.panel([], pick())).toEqual({ total: 0, count: 0, years: [], headings: [] });
  });
});

test.describe('Filter rules: ticking', () => {
  test('one, a second, the whole heading, and back; unticking the last one is everything again', () => {
    let chosen = F.toggleInterest(pick(), LGBTQ);
    chosen = F.toggleInterest(chosen, WOMEN);
    expect(headingLines(chosen)[0]).toBe('people 1 some: lgbtq-history 1 on, womens-history 1 on');
    chosen = F.toggleHeading(chosen, 'people');
    expect(headingLines(chosen)[0]).toBe('people 1 all: lgbtq-history 1 on, womens-history 1 on');
    chosen = F.toggleHeading(chosen, 'people');
    expect(chosen.interests.size).toBe(0);
    expect(hits(F.toggleInterest(F.toggleInterest(chosen, MUSIC), MUSIC)).length).toBe(4);
  });

  test('a whole heading also covers interests this route does not have', () => {
    const chosen = F.toggleHeading(pick(), 'people');
    expect(hits(chosen, [place('x', point('X', [[1900, 1900]], 'irish-history'))])).toEqual(['x: X']);
  });

  test('a choice is never changed in place, so Cancel can go back to it', () => {
    const before = pick(['1865-1889'], [WOMEN]);
    F.toggleYear(before, '1865-1889');
    F.toggleInterest(before, WOMEN);
    F.toggleHeading(before, 'work');
    expect([[...before.years], [...before.interests]]).toEqual([['1865-1889'], [WOMEN]]);
  });

  test('every interest sits under exactly one heading', () => {
    const all = F.HEADINGS.flatMap((h: any) => h.interests.map((i: any) => i.id));
    expect(new Set(all).size).toBe(all.length);
    expect([F.HEADINGS.length, all.length]).toEqual([7, 27]);
  });
});

test.describe('Filter rules: the line above the list', () => {
  const line = (chosen: unknown) => { const s = F.summary(chosen); return `${s.years} · ${s.interests}`; };
  test('names what is chosen, and a heading only when all of it is', () => {
    expect(line(pick())).toBe('All years · All interests');
    expect(line(pick(['1865-1889'], [LGBTQ, MUSIC]))).toBe('1865 to 1889 · LGBTQ, Music');
    expect(line(F.toggleHeading(pick(), 'work'))).toBe('All years · Work, rights and politics');
    expect(line(F.toggleInterest(F.toggleHeading(pick(), 'faith'), 'religion'))).toBe('All years · Health, Charity');
    expect(line(pick(['1815-1864', '1865-1889', '1890-1913'], [LGBTQ, MUSIC, WOMEN]))).toBe('3 year ranges · 3 interests');
  });
});
