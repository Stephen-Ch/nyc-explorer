import { test, expect } from '@playwright/test';
import { GRAPH, STORIES, choices, count, end, holdGraph, item, itemPlaces, items, json, line, message, openMap, POINTS_FILE, pins, search, setEnd, settle, shownPins, stub, walk } from '../helpers/route-maker';

// The route maker between two places of 1865 to 1889 (plan 41 slice 1b; rebuilt from the party's route maker, Dec 2026).
// Expected lists were worked out by hand from the fixture's layout, with the 100 m reach (tests/fixtures/walk/README.md).
const one = (name: string) => name;
const ASTOR_TO_BOWERY = [`Start: ${one('Astor Hall')}`, 'Cooper Club, 2 points of interest', one('Delmonico Room'), one('Grange Inn'), one('Echo Hall'), one('Fable House'), `End: ${one('Bowery Bank')}`];
const HUDSON_TO_KNICK = [`Start: ${one('Hudson Hotel')}`, one('Lafayette Hall'), `End: ${one('Knickerbocker')}`];

test.describe('panel and years', () => {

  test('labels: Start and End', async ({ page }) => {
    await openMap(page);
    const panel = page.getByTestId('walk-panel');
    await expect(panel.getByRole('button', { name: 'Choose a start' })).toHaveAttribute('data-testid', 'walk-from');
    await expect(panel.getByRole('button', { name: 'Choose an end' })).toHaveAttribute('data-testid', 'walk-to');
    await end(page, 'to').click();
    await expect(page.getByLabel('End', { exact: true }).and(search(page))).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(end(page, 'to')).toBeFocused();
    await setEnd(page, 'from', 'Astor Hall');
    await expect(panel.getByRole('button', { name: 'Start: Astor Hall. Change' })).toHaveText('Astor Hall');
  });

});

test.describe('making a route', () => {
  test('up one avenue: list in walking order, ties by distance then name', async ({ page }) => {
    await openMap(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(line(page)).toHaveCount(1);
    await expect(itemPlaces(page)).toHaveText(ASTOR_TO_BOWERY);
    await expect(count(page)).toHaveText('7 places near this route');
    await expect(message(page)).toHaveText('');
  });

  test('round a corner, then a new route replaces the old list and line', async ({ page }) => {
    await openMap(page);
    await walk(page, 'Astor Hall', 'Hudson Hotel');
    await expect(itemPlaces(page)).toHaveText([`Start: ${one('Astor Hall')}`, 'Cooper Club, 2 points of interest', one('Delmonico Room'), one('Jumel House'), one('Irving Place Inn'), `End: ${one('Hudson Hotel')}`]);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(itemPlaces(page)).toHaveText(HUDSON_TO_KNICK);
    await expect(line(page)).toHaveCount(1);
  });

  test('list button opens that place\'s card; Esc returns focus to the button', async ({ page }) => {
    await openMap(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    const cooper = item(page, 'fx-cooper');
    await cooper.click();
    const card = page.getByTestId('story-card');
    await expect(card.getByTestId('story-card-title')).toHaveText('Cooper Club');
    await expect(card.getByTestId('story-item')).toHaveCount(2);
    await expect(card.getByTestId('story-card-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(cooper).toBeFocused();

    await cooper.click();
    await cooper.evaluate((el) => (el as HTMLElement).click()); // same card already open
    await expect(card).toHaveCount(1);
    await expect(page.getByTestId('story-card-close')).toBeFocused();
  });

  test('keyboard: focus lands on Edit, then the map, the list and Clear route', async ({ page }) => {
    await openMap(page);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(items(page)).toHaveCount(3);
    await expect(page.getByTestId('walk-edit')).toBeFocused();
    const order: string[] = [];
    for (let i = 0; i < 40 && order[order.length - 1] !== 'walk-show-all'; i += 1) {
      await page.keyboard.press('Tab');
      const id = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      if (id && id !== order[order.length - 1]) order.push(id);
    }
    expect(order.filter((id) => id.startsWith('walk-'))).toEqual(['walk-item', 'walk-show-all']); // this fixture has no interests
  });

  test('messages: the same place twice; a name nobody knows stays on the search screen', async ({ page }) => {
    await openMap(page);
    await expect(message(page)).toHaveAttribute('aria-live', 'polite');
    await walk(page, 'Astor Hall', 'Astor Hall');
    await expect(message(page)).toHaveText('Start and End are the same spot. Pick two different places.');
    await end(page, 'to').click();
    await search(page).fill('zzzz');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('walk-search-status')).toHaveText(/^We couldn't place that\. Try an address, a corner like/);
    await expect(choices(page)).toHaveCount(0);
    await expect(line(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);
  });

  test('no street path between the two places', async ({ page }) => {
    const graph = JSON.parse(GRAPH);
    graph.nodes.push([90000000001, 40.7359, -73.9800], [90000000002, 40.7368, -73.9800]);
    graph.edges.push([90000000001, 90000000002, 100]);
    const stories = JSON.parse(STORIES);
    stories.groups.push({ id: 'fx-lonely', name: 'Lonely Pier', lat: 40.73635, lng: -73.98005, approx: false, stories: [{ id: 'fx-lonely-1', hook: 'h', text: 't', source: 's', link: null }] });
    await stub(page, JSON.stringify(stories), JSON.stringify(graph));
    await page.goto('/');
    await walk(page, 'Astor Hall', 'Lonely Pier');
    await expect(message(page)).toHaveText('No route found between these places.');
    await expect(line(page)).toHaveCount(0);
  });

  test('place names are never read as HTML', async ({ page }) => {
    const data = JSON.parse(STORIES);
    data.groups[0].name = 'Astor <img src=x onerror="window.__walkXss=1">';
    await openMap(page, JSON.stringify(data));
    await walk(page, 'Astor', 'Bowery Bank');
    await expect(items(page).first()).toContainText('<img');
    await expect(page.locator('[data-testid="walk-panel"] img, .walk-results img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __walkXss?: number }).__walkXss)).toBeUndefined();
  });
});

test.describe('pins', () => {
  test('every pin before a route; only the route\'s after; Clear route brings them all back and the map home', async ({ page }) => {
    await openMap(page);
    const view = () => page.evaluate(() => { const m = (window as any).__nycMap; const c = m.getCenter(); return [c.lat.toFixed(3), c.lng.toFixed(3), m.getZoom()]; });
    const home = await view();
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(3);
    expect((await shownPins(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-point-id')))).sort()).toEqual(['fx-hudson', 'fx-knick', 'fx-lafayette']);
    expect(await view()).not.toEqual(home);

    await item(page, 'fx-lafayette').click();
    await page.getByTestId('story-card-close').click();
    await page.getByTestId('walk-show-all').click();
    await expect(shownPins(page)).toHaveCount(12);
    await expect(line(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
    await expect(end(page, 'from')).toBeFocused();
    await expect(end(page, 'from')).toHaveText('Choose a start');
    await expect(end(page, 'to')).toHaveText('Choose an end');
    expect(await view()).toEqual(home);
  });

  test('a route that ends in a message shows every pin', async ({ page }) => {
    await openMap(page);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(3);
    await setEnd(page, 'from', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(12);
    await page.getByRole('button', { name: 'Start over' }).click();
    await expect(end(page, 'to')).toHaveText('Choose an end');
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
  });

});

test.describe('slow and missing files', () => {
  test('Swap twice while the street map is still loading: one line, full list', async ({ page }) => {
    const release = await holdGraph(page);
    await page.goto('/');
    await expect(pins(page)).toHaveCount(12);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await page.getByTestId('walk-swap').click();
    await page.getByTestId('walk-swap').click();
    await expect(message(page)).toHaveText('Loading the street map, then making your route. The first one can take a little while.');
    release();
    await expect(itemPlaces(page)).toHaveText(ASTOR_TO_BOWERY);
    await expect(line(page)).toHaveCount(1);
  });

  test('a street map that fails: pins still open cards, the page says so, and Try again works', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    let down = true;
    await page.route(POINTS_FILE, (route) => route.fulfill(json(STORIES)));
    await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill(down ? json('{"version":1,"nodes":[],"edges":[]}') : json(GRAPH)));
    await page.goto('/');
    await page.locator('[data-testid="story-pin"][data-point-id="fx-cooper"]').dispatchEvent('click');
    await expect(page.getByTestId('story-card-title')).toHaveText('Cooper Club');
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(message(page)).toHaveText('The map could not load. Check your signal, then try again.');
    down = false;
    await page.getByTestId('walk-retry').click();
    await expect(items(page)).toHaveCount(7);
    expect(errors).toEqual([]);
  });

  test('points of interest that fail: the page says so, and Try again works', async ({ page }) => {
    let down = true;
    await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill(json(GRAPH)));
    await page.route(POINTS_FILE, (route) => route.fulfill(down ? { status: 500, body: 'down' } : json(STORIES)));
    await page.goto('/');
    await expect(page.getByTestId('stories-error')).toHaveText('Points of interest could not load. Check your signal. Try again');
    await walk(page, 'Union Square', 'Irving Place');
    await expect(message(page)).toHaveText('Points of interest could not load. Check your signal, then try again.');
    down = false;
    await page.getByTestId('walk-retry').click();
    await expect(line(page)).toHaveCount(1);
    await expect(page.getByTestId('walk-retry')).toBeHidden();
    await expect(page.getByTestId('stories-error')).toHaveText('');
  });

  test('a dropped connection is tried once more, by itself', async ({ page }) => {
    let calls = 0;
    await page.route('**/content/walk-graph.v1.json', (route) => { calls += 1; return calls === 1 ? route.abort() : route.fulfill(json(GRAPH)); });
    await page.route(POINTS_FILE, (route) => route.fulfill(json(STORIES)));
    await page.goto('/');
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(items(page)).toHaveCount(7);
    expect(calls).toBe(2);
  });

  test('a file that stops arriving is given up after 12 quiet seconds and asked for again; the page says the signal is weak', async ({ page }) => {
    await page.clock.install();
    let calls = 0;
    await page.route('**/content/walk-graph.v1.json', async (route) => { calls += 1; if (calls > 1) await route.fulfill(json(GRAPH)); });
    await page.route(POINTS_FILE, (route) => route.fulfill(json(STORIES)));
    await page.goto('/');
    await expect(pins(page)).toHaveCount(12);
    for (const [which, name] of [['from', 'Astor Hall'], ['to', 'Bowery Bank']] as const) {
      await end(page, which).click();
      await search(page).fill(name);
      await page.clock.runFor(300);
      await choices(page).first().click();
    }
    await page.clock.runFor(7000);
    await expect(page.getByTestId('walk-slow')).toHaveText('Weak signal can make this slow.');
    expect(calls).toBe(1);
    await page.clock.runFor(8000);
    await expect(items(page)).toHaveCount(7);
    expect(calls).toBe(2);
    await expect(page.getByTestId('walk-slow')).toHaveText('');
  });
});
