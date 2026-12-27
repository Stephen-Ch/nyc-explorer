import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { STORIES, asPoints, choices, count, end, itemPlaces, items, json, line, message, openMap, openSearch, POINTS_FILE, search, searchStatus, setEnd, walk } from '../helpers/route-maker';

// Start and End like a maps app, on a search screen of their own: typed address, corner or well-known name, a tap on the map, a pin, My location.
// These use the app's real street map, corners and addresses; only the points of interest are the fixture's.
const open = async (page: Page) => {
  await page.route(POINTS_FILE, (route) => route.fulfill(json(STORIES)));
  await page.goto('/');
  await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(12);
};
// A tap this far from the middle of the map.
const tapMap = async (page: Page, dx: number, dy: number) => {
  const map = page.locator('#map');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 + dx, y: box.height / 2 + dy } });
};
const pick = async (page: Page, which: 'from' | 'to') => { await openSearch(page, which); await page.getByTestId('walk-pick').click(); };
const hint = (page: Page) => page.locator('#pick-hint [role="status"]');

test('typed corner and typed address, with suggestions; nothing typed leaves the page', async ({ page }) => {
  await open(page);
  const sent: string[] = [];
  page.on('request', (r) => sent.push(`${decodeURIComponent(r.url())} ${r.postData() ?? ''}`));
  await setEnd(page, 'from', '5th ave and 14th st');
  await expect(end(page, 'from')).toHaveText(/^5th Ave & [EW] 14th St$/);
  await setEnd(page, 'to', '200 5th ave');
  await expect(line(page)).toHaveCount(1);
  await expect(page.getByTestId('walk-summary')).toHaveText(/^5th Ave & [EW] 14th St to 200 5th Ave$/);
  expect(sent.filter((u) => /14th|200 5th|200\+5th/i.test(u))).toEqual([]);
});

test('well-known names work anywhere in Manhattan, from the first letters, and say which corner is used', async ({ page }) => {
  await open(page);
  await openSearch(page, 'from');
  await search(page).fill('flati');
  await expect(choices(page)).toHaveText(['Flatiron Building (5th Ave & E 23rd St)']);
  await choices(page).click();
  await setEnd(page, 'to', 'Times Square');
  await expect(line(page)).toHaveCount(1);
  await expect(page.getByTestId('walk-summary')).toHaveText('Flatiron Building to Times Square');
  await page.getByTestId('walk-edit').click();
  await expect(end(page, 'to')).toHaveText('Times Square (7th Ave & W 44th St)');
});

test('typing that fits several places: Return shows them first, a second Return takes the top one', async ({ page }) => {
  await open(page);
  await openSearch(page, 'to');
  await search(page).fill('100 14th st');
  await page.keyboard.press('Enter');
  await expect(choices(page).nth(1)).toBeVisible(); // more than one, so it asks
  await expect(search(page)).toBeVisible();
  const top = (await choices(page).first().textContent())!;
  await page.keyboard.press('Enter');
  await expect(end(page, 'to')).toHaveText(top);
});

test('Return: takes the top suggestion, and the route draws itself after the second end', async ({ page }) => {
  await openMap(page);
  for (const [which, typed] of [['from', 'Astor'], ['to', 'Bowery']] as const) {
    await openSearch(page, which);
    await search(page).fill(typed);
    await expect(choices(page).first()).toBeVisible();
    await page.keyboard.press('Enter');
  }
  await expect(items(page)).toHaveCount(7);
  await expect(page.getByTestId('walk-summary')).toHaveText('Astor Hall to Bowery Bank');
});

test('Back leaves everything as it was, a drawn route too', async ({ page }) => {
  await openMap(page);
  await walk(page, 'Astor Hall', 'Bowery Bank');
  await openSearch(page, 'to');
  await expect(searchStatus(page)).toHaveText('Now: Bowery Bank');
  await search(page).fill('Hudson');
  await page.getByTestId('walk-search-back').click();
  await expect(end(page, 'to')).toHaveText('Bowery Bank');
  await expect(end(page, 'to')).toBeFocused();
  await expect(items(page)).toHaveCount(7);
});

test('Swap turns the route round', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('walk-swap')).toBeDisabled();
  await walk(page, 'Hudson Hotel', 'Knickerbocker');
  await page.getByTestId('walk-edit').click();
  await page.getByTestId('walk-swap').click();
  await expect(page.getByTestId('walk-summary')).toHaveText('Knickerbocker to Hudson Hotel');
  await expect(itemPlaces(page).first()).toHaveText(/^Start: Knickerbocker/);
});

test('Pick on the map: a tap sets the point, a pin sets that place without opening its card', async ({ page }) => {
  await openMap(page);
  await pick(page, 'from');
  await expect(hint(page)).toHaveText('Tap the map or a dot to set your start.');
  await page.locator('[data-testid="story-pin"][data-point-id="fx-astor"]').click();
  await expect(end(page, 'from')).toHaveText('Astor Hall');
  await expect(page.getByTestId('story-card')).toHaveCount(0);
  await expect(page.locator('#pick-hint')).toHaveCount(0);
  await expect(page.locator('#map path[stroke]')).toHaveCount(1); // the start shows on the map

  await pick(page, 'to');
  await page.evaluate(() => (window as any).__nycMap.setZoom(17, { animate: false })); // the made-up streets are few and close
  await tapMap(page, 48, 24);
  await expect(page.getByTestId('walk-summary')).toHaveText('Astor Hall to Picked on the map');
  await expect(line(page)).toHaveCount(1);
  // Not picking any more: a pin opens its card again.
  await page.locator('[data-testid="story-pin"][data-point-id="fx-astor"]').dispatchEvent('click');
  await expect(page.getByTestId('story-card')).toBeVisible();
});

test('picking while a route is drawn: every pin shows; Cancel brings the route\'s own back', async ({ page }) => {
  await openMap(page);
  await walk(page, 'Hudson Hotel', 'Knickerbocker');
  const shown = page.locator('[data-testid="story-pin"]:not([hidden])');
  await expect(shown).toHaveCount(3);
  await pick(page, 'to');
  await expect(shown).toHaveCount(12);
  await expect(page.getByTestId('walk-list')).toBeHidden();
  await expect(page.getByTestId('walk-pick-cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(shown).toHaveCount(3);
  await expect(line(page)).toHaveCount(1);
  await expect(page.locator('#pick-hint')).toHaveCount(0);
});

test('a tap outside Manhattan is refused in plain words, and the next tap still counts', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as any).__nycMap.setView([40.7300, -73.9400], 15, { animate: false })); // Brooklyn
  await pick(page, 'from');
  await tapMap(page, 0, 0);
  await expect(hint(page)).toHaveText('That spot is outside Manhattan. Pick one on the island.');
  await expect(page.locator('#map path[stroke]')).toHaveCount(0);
  await page.evaluate(() => (window as any).__nycMap.setView([40.7359, -73.9911], 17, { animate: false }));
  await tapMap(page, 0, 0);
  await expect(end(page, 'from')).toHaveText('Picked on the map');
});

test.describe('My location', () => {
  test.use({ permissions: ['geolocation'], geolocation: { latitude: 40.7484, longitude: -73.9857, accuracy: 20 } });
  const locate = async (page: Page) => { await openSearch(page, 'from'); await page.getByTestId('walk-locate').click(); };

  test('is used anywhere in Manhattan', async ({ page }) => {
    await open(page);
    await locate(page);
    await expect(end(page, 'from')).toHaveText('My location');
    await setEnd(page, 'to', 'Union Square');
    await expect(line(page)).toHaveCount(1);
  });

  test('outside Manhattan says so', async ({ page, context }) => {
    await context.setGeolocation({ latitude: 40.69, longitude: -73.95, accuracy: 20 });
    await open(page);
    await locate(page);
    await expect(searchStatus(page)).toHaveText("You're outside Manhattan right now. Type a place, or Pick on the map.");
    await expect(searchStatus(page)).toHaveClass(/end-problem/);
  });

  test('a point 50 to 150 m from any street asks before using the street point', async ({ page, context }) => {
    await context.setGeolocation({ latitude: 40.770, longitude: -73.970, accuracy: 10 }); // a lawn in Central Park, 86 m from a path
    await open(page);
    await locate(page);
    await setEnd(page, 'to', 'Columbus Circle');
    await expect(message(page)).toHaveText(/^Your start is \d+ m from the nearest street\. Use the street point shown\?$/);
    await expect(line(page)).toHaveCount(0);
    await page.getByTestId('walk-confirm').click();
    await expect(line(page)).toHaveCount(1);
  });

  for (const [what, act] of [
    ['Back', (page: Page) => page.getByTestId('walk-search-back').click()],
    ['typing', (page: Page) => search(page).fill('zz')],
  ] as const) {
    test(`an answer that comes after ${what} is dropped`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (ok) => {
          (window as any).__answer = () => ok({ coords: { latitude: 40.7359, longitude: -73.9906, accuracy: 10 } } as GeolocationPosition);
        };
      });
      await open(page);
      await locate(page);
      await expect(searchStatus(page)).toHaveText('Finding your location...');
      await act(page);
      await page.evaluate(() => (window as any).__answer());
      await page.waitForTimeout(300);
      await expect(page.locator('#map path[stroke]')).toHaveCount(0);
      await expect(end(page, 'from')).toHaveText('Choose a start');
      expect(errors).toEqual([]);
    });
  }
});

test('phone size: the whole search screen and the route page fit the width, and the map is on the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await openMap(page);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  const map = (await page.locator('#map').boundingBox())!;
  expect(map.height).toBeGreaterThan(350);
  expect(map.y + map.height).toBeLessThanOrEqual(740);
  await openSearch(page, 'from');
  expect((await page.getByTestId('walk-search').boundingBox())!).toMatchObject({ x: 0, y: 0, width: 360, height: 740 });
  await page.keyboard.press('Escape');
  await walk(page, 'Hudson Hotel', 'Knickerbocker');
  await expect(items(page)).toHaveCount(3);
  expect(await wide()).toBeLessThanOrEqual(360);
});

test('names: a word from inside, any apostrophe', async ({ page }) => {
  const real = asPoints(fs.readFileSync(path.join(__dirname, '..', '..', 'content', 'stories.v1.json'), 'utf8'));
  await page.route(POINTS_FILE, (route) => route.fulfill(json(real)));
  await page.goto('/');
  await openSearch(page, 'from');
  for (const typed of ['macys', "Macy's", 'Macy\u2019s']) {
    await search(page).fill(typed);
    await expect(choices(page).first()).toContainText('Macy');
  }
  await search(page).fill('zzzzzz');
  await expect(searchStatus(page)).toHaveText(/^Try an address/);
  await expect(searchStatus(page)).not.toHaveClass(/end-problem/); // they may still be typing
});

test('a number that is not listed: the nearest ones, taking turns between the streets that fit', async ({ page }) => {
  await open(page);
  await openSearch(page, 'from');
  await search(page).fill('8 park');
  await expect(choices(page).first()).toBeVisible();
  const streets = (await choices(page).allTextContents()).map((t) => t.replace(/^\S+ /, ''));
  expect(new Set(streets).size).toBeGreaterThan(2);
  expect(new Set(streets.slice(0, 3)).size).toBe(3);
});

test('a route that passes nothing keeps every pin, to show where the places are', async ({ page }) => {
  await open(page);
  await walk(page, 'Trinity Church', 'City Hall');
  await expect(line(page)).toHaveCount(1);
  await expect(count(page)).toHaveText('No points of interest near this route yet. Zoom out to see the dots where they are.');
  await expect(page.locator('[data-testid="story-pin"]:not([hidden])')).toHaveCount(12);
});

test('a route that arrives while a card is being read leaves the card, its text and the map alone', async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/content/walk-graph.v1.json', async (route) => { await gate; await route.continue(); });
  await open(page);
  await walk(page, 'Union Square', 'Astor Hall');
  await page.locator('[data-testid="story-pin"][data-point-id="fx-cooper"]').dispatchEvent('click');
  await page.getByTestId('story-more').first().click();
  await page.getByRole('button', { name: /Look into something else/ }).click();
  await page.getByTestId('curious-own').first().fill('half typed');
  const view = () => page.evaluate(() => { const m = (window as any).__nycMap; return [m.getCenter(), m.getZoom()]; });
  const before = await view();
  release();
  await expect(line(page)).toHaveCount(1);
  expect(await view()).toEqual(before);
  await expect(page.getByTestId('curious-own').first()).toHaveValue('half typed');
  await expect(page.getByTestId('curious-own').first()).toBeFocused();
  await page.getByTestId('story-card-close').click(); // now the route comes into view
  await expect.poll(view).not.toEqual(before);
});

test('picking while the street map is still loading: the route waits, and the last tap counts', async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/content/walk-graph.v1.json', async (route) => { await gate; await route.continue(); });
  await open(page);
  await walk(page, 'Union Square', 'Astor Hall');
  await pick(page, 'to');
  await tapMap(page, -90, 60);
  await expect(hint(page)).toHaveText('Checking that spot...');
  await expect(line(page)).toHaveCount(0);
  await tapMap(page, 90, 60);
  const want = await page.evaluate(() => { const m = (window as any).__nycMap; const s = m.getSize(); return m.containerPointToLatLng([s.x / 2 + 90, s.y / 2 + 60]); });
  release();
  await expect(line(page)).toHaveCount(1);
  await expect(page.getByTestId('walk-summary')).toHaveText('Union Square to Picked on the map');
  const near = await page.evaluate((w) => { const m = (window as any).__nycMap; let best = 1e9; m.eachLayer((l: any) => { if (l.options && l.options.color === '#b71c1c') best = l.getLatLng().distanceTo(w); }); return best; }, want);
  expect(near).toBeLessThan(8); // about one pixel: the page opens one zoom step further out than it did
});

test('Back after the route arrived behind the search screen: focus lands on Edit', async ({ page }) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route('**/content/walk-graph.v1.json', async (route) => { await gate; await route.continue(); });
  await open(page);
  await walk(page, 'Union Square', 'Astor Hall');
  await openSearch(page, 'to');
  release();
  await expect(line(page)).toHaveCount(1);
  await page.getByTestId('walk-search-back').click();
  await expect(page.getByTestId('walk-edit')).toBeFocused();
});

test('a drag that starts on a pin moves the map and opens no card; a tap still opens it', async ({ page }) => {
  await open(page);
  await page.locator('#map').scrollIntoViewIfNeeded();
  const pin = page.locator('[data-testid="story-pin"][data-point-id="fx-jumel"]');
  const at = (await pin.boundingBox())!;
  await page.mouse.move(at.x + 12, at.y + 12);
  await page.mouse.down();
  await page.mouse.move(at.x + 52, at.y + 42, { steps: 4 });
  await page.waitForTimeout(150); // no throw at the end
  await page.mouse.up();
  await expect.poll(async () => Math.round((await pin.boundingBox())!.x - at.x)).toBe(40);
  await expect(page.getByTestId('story-card')).toHaveCount(0);
  await page.mouse.click(at.x + 52, at.y + 42);
  await expect(page.getByTestId('story-card')).toBeVisible();
});

test('a well-known name that some places start with: the spot itself first, and no name twice', async ({ page }) => {
  const data = JSON.parse(STORIES);
  data.groups[0].name = 'Union Square Hotel';
  data.groups[1].name = 'Flatiron Building';
  await page.route(POINTS_FILE, (route) => route.fulfill(json(JSON.stringify(data))));
  await page.goto('/');
  await openSearch(page, 'from');
  await search(page).fill('union square');
  await expect(choices(page)).toHaveText(['Union Square (Broadway & E 17th St)', 'Union Square Hotel']);
  await search(page).fill('flatiron');
  await expect(choices(page).first()).toContainText('Flatiron Building');
  await search(page).fill('flatiron b');
  await expect(choices(page)).toHaveText(['Flatiron Building']);
});
