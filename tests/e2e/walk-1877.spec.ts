import { test, expect } from '@playwright/test';
import { GRAPH, STORIES, choices, count, end, holdGraph, item, items, json, line, message, open1877, pickEra, pinIcons, pins, search, setEnd, settle, shownPins, stub, walk } from '../helpers/route-maker';

// The route maker between two places of 1865 to 1889 (plan 41 slice 1b; rebuilt from the party's route maker, Dec 2026).
// Expected lists were worked out by hand from the fixture's layout, with the 100 m reach (tests/fixtures/walk/README.md).
const one = (name: string) => `${name}, 1 point of interest`;
const ASTOR_TO_BOWERY = [`Start: ${one('Astor Hall')}`, 'Cooper Club, 2 points of interest', one('Delmonico Room'), one('Grange Inn'), one('Echo Hall'), one('Fable House'), `End: ${one('Bowery Bank')}`];
const HUDSON_TO_KNICK = [`Start: ${one('Hudson Hotel')}`, one('Lafayette Hall'), `End: ${one('Knickerbocker')}`];
const TODAY_ONLY = ['#route-inputs', '#geo-typeahead', '#geo-to-typeahead', '#search-input', 'label[for="search-input"]', '#poi-list'];

test.describe('panel and years', () => {
  test('shows only in the story years; Today\'s controls step aside and come back', async ({ page }) => {
    await stub(page);
    await page.goto('/');
    await expect(page.getByTestId('poi-item').first()).toBeVisible();
    await expect(page.getByTestId('walk-panel')).toHaveCount(0);
    for (const sel of TODAY_ONLY) await expect(page.locator(sel)).toBeVisible();

    await pickEra(page, '1877');
    const panel = page.getByTestId('walk-panel');
    await expect(panel.getByRole('heading', { name: 'Make a route, 1865 to 1889' })).toHaveCount(1); // for screen readers
    for (const sel of [...TODAY_ONLY, '#route-steps']) await expect(page.locator(sel)).toBeHidden();
    const panelBox = (await panel.boundingBox())!;
    const mapBox = (await page.locator('#map-wrap').boundingBox())!;
    expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(mapBox.y + 1);

    await pickEra(page, 'today');
    await expect(panel).toHaveCount(0);
    for (const sel of TODAY_ONLY) await expect(page.locator(sel)).toBeVisible();
    expect(await page.locator('#route-inputs').evaluate((e) => (e as HTMLElement).style.display)).toBe('flex');
    expect((await page.locator('#map').boundingBox())!.height).toBe(300);
  });

  test('Today loads none of the route maker\'s files', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (r) => { if (/walk-graph|corners|addresses|outline|stories\..*json/.test(r.url())) asked.push(r.url()); });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(asked).toEqual([]);
  });

  test('labels: Start, End and Years', async ({ page }) => {
    await open1877(page);
    const panel = page.getByTestId('walk-panel');
    await expect(panel.getByRole('button', { name: 'Choose a start' })).toHaveAttribute('data-testid', 'walk-from');
    await expect(panel.getByRole('button', { name: 'Choose an end' })).toHaveAttribute('data-testid', 'walk-to');
    await end(page, 'to').click();
    await expect(page.getByLabel('End', { exact: true }).and(search(page))).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(end(page, 'to')).toBeFocused();
    await setEnd(page, 'from', 'Astor Hall');
    await expect(panel.getByRole('button', { name: 'Start: Astor Hall. Change' })).toHaveText('Astor Hall');
    await expect(page.getByLabel('Years')).toHaveValue('1877');
  });

  test('Today clears the line, the dots, the list and an open card; the route is drawn again on the way back', async ({ page }) => {
    await open1877(page);
    await walk(page, 'Astor Hall', 'Union Square');
    await expect(line(page)).toHaveCount(1);
    await item(page, 'fx-astor').click();
    await expect(page.getByTestId('story-card')).toBeVisible();

    await pickEra(page, 'today');
    await expect(page.getByTestId('story-card')).toHaveCount(0);
    await expect(page.locator('#map path.leaflet-interactive, #map path[stroke]')).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);

    await pickEra(page, '1877');
    await expect(page.getByTestId('walk-summary')).toHaveText('Astor Hall to Union Square');
    await expect(line(page)).toHaveCount(1);
    await expect(items(page).first()).toHaveText(/^Start: Astor Hall/);
  });
});

test.describe('making a route', () => {
  test('up one avenue: list in walking order, ties by distance then name', async ({ page }) => {
    await open1877(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(line(page)).toHaveCount(1);
    await expect(items(page)).toHaveText(ASTOR_TO_BOWERY);
    await expect(count(page)).toHaveText('7 places near this route');
    await expect(message(page)).toHaveText('');
  });

  test('round a corner, then a new route replaces the old list and line', async ({ page }) => {
    await open1877(page);
    await walk(page, 'Astor Hall', 'Hudson Hotel');
    await expect(items(page)).toHaveText([`Start: ${one('Astor Hall')}`, 'Cooper Club, 2 points of interest', one('Delmonico Room'), one('Jumel House'), one('Irving Place Inn'), `End: ${one('Hudson Hotel')}`]);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(items(page)).toHaveText(HUDSON_TO_KNICK);
    await expect(line(page)).toHaveCount(1);
  });

  test('list button opens that place\'s card; Esc returns focus to the button', async ({ page }) => {
    await open1877(page);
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
    await open1877(page);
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
    await open1877(page);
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
    await pickEra(page, '1877');
    await walk(page, 'Astor Hall', 'Lonely Pier');
    await expect(message(page)).toHaveText('No route found between these places.');
    await expect(line(page)).toHaveCount(0);
  });

  test('place names are never read as HTML', async ({ page }) => {
    const data = JSON.parse(STORIES);
    data.groups[0].name = 'Astor <img src=x onerror="window.__walkXss=1">';
    await open1877(page, JSON.stringify(data));
    await walk(page, 'Astor', 'Bowery Bank');
    await expect(items(page).first()).toContainText('<img');
    await expect(page.locator('[data-testid="walk-panel"] img, .walk-results img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __walkXss?: number }).__walkXss)).toBeUndefined();
  });
});

test.describe('pins', () => {
  test('every pin before a route; only the route\'s after; Clear route brings them all back and the map home', async ({ page }) => {
    await open1877(page);
    const view = () => page.evaluate(() => { const m = (window as any).__nycMap; const c = m.getCenter(); return [c.lat.toFixed(3), c.lng.toFixed(3), m.getZoom()]; });
    const home = await view();
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(3);
    await expect(pinIcons(page)).toHaveCount(3);
    expect((await shownPins(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-point-id')))).sort()).toEqual(['fx-hudson', 'fx-knick', 'fx-lafayette']);
    expect(await view()).not.toEqual(home);

    await item(page, 'fx-lafayette').click();
    await page.getByTestId('story-card-close').click();
    await page.getByTestId('walk-show-all').click();
    await expect(shownPins(page)).toHaveCount(12);
    await expect(pinIcons(page)).toHaveCount(12);
    await expect(line(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
    await expect(end(page, 'from')).toBeFocused();
    await expect(end(page, 'from')).toHaveText('Choose a start');
    await expect(end(page, 'to')).toHaveText('Choose an end');
    expect(await view()).toEqual(home);
  });

  test('a route that ends in a message shows every pin', async ({ page }) => {
    await open1877(page);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(3);
    await setEnd(page, 'from', 'Knickerbocker');
    await expect(shownPins(page)).toHaveCount(12);
    await page.getByRole('button', { name: 'Start over' }).click();
    await expect(end(page, 'to')).toHaveText('Choose an end');
    await expect(page.getByTestId('walk-show-all')).toBeHidden();
  });

  test('picking the same years again keeps the route', async ({ page }) => {
    await open1877(page);
    await walk(page, 'Hudson Hotel', 'Knickerbocker');
    await expect(items(page)).toHaveCount(3);
    await page.evaluate(() => (window as any).__nycSetEra('1877'));
    await expect(items(page)).toHaveCount(3);
    await expect(shownPins(page)).toHaveCount(3);
  });
});

test.describe('slow and missing files', () => {
  test('Swap twice while the street map is still loading: one line, full list', async ({ page }) => {
    const release = await holdGraph(page);
    await page.goto('/');
    await pickEra(page, '1877');
    await expect(pins(page)).toHaveCount(12);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await page.getByTestId('walk-swap').click();
    await page.getByTestId('walk-swap').click();
    await expect(message(page)).toHaveText('Making your route...');
    release();
    await expect(items(page)).toHaveText(ASTOR_TO_BOWERY);
    await expect(line(page)).toHaveCount(1);
  });

  test('Today while a route waits: nothing is drawn', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const release = await holdGraph(page);
    await page.goto('/');
    await pickEra(page, '1877');
    await expect(pins(page)).toHaveCount(12);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await pickEra(page, 'today');
    const done = page.waitForResponse('**/content/walk-graph.v1.json');
    release();
    await done;
    await page.waitForTimeout(400);
    await settle(page);
    await expect(line(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('a street map that fails: pins still open cards, the page says so, and Try again works', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    let down = true;
    await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(STORIES)));
    await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill(down ? json('{"version":1,"nodes":[],"edges":[]}') : json(GRAPH)));
    await page.goto('/');
    await pickEra(page, '1877');
    await page.locator('[data-testid="story-pin"][data-point-id="fx-cooper"]').click();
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
    await page.route('**/content/stories.v1.json', (route) => route.fulfill(down ? { status: 500, body: 'down' } : json(STORIES)));
    await page.goto('/');
    await pickEra(page, '1877');
    await expect(page.getByTestId('stories-error')).toHaveText('Unable to load points of interest for 1865 to 1889.');
    await walk(page, 'Union Square', 'Irving Place');
    await expect(message(page)).toHaveText('Points of interest could not load. Check your signal, then try again.');
    down = false;
    await page.getByTestId('walk-retry').click();
    await expect(line(page)).toHaveCount(1);
    await expect(page.getByTestId('walk-retry')).toBeHidden();
    await expect(page.getByTestId('stories-error')).toHaveText('');
  });

  test('the street map is fetched once, however often the years are picked', async ({ page }) => {
    let fetches = 0;
    page.on('request', (r) => { if (r.url().includes('/content/walk-graph.v1.json')) fetches += 1; });
    await open1877(page);
    await pickEra(page, 'today');
    await pickEra(page, '1877');
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(items(page)).toHaveCount(7);
    expect(fetches).toBe(1);
  });

  test('a dropped connection is tried once more, by itself', async ({ page }) => {
    let calls = 0;
    await page.route('**/content/walk-graph.v1.json', (route) => { calls += 1; return calls === 1 ? route.abort() : route.fulfill(json(GRAPH)); });
    await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(STORIES)));
    await page.goto('/');
    await pickEra(page, '1877');
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(items(page)).toHaveCount(7);
    expect(calls).toBe(2);
  });

  test('a file that stops arriving is given up after 12 quiet seconds and asked for again; the page says the signal is weak', async ({ page }) => {
    await page.clock.install();
    let calls = 0;
    await page.route('**/content/walk-graph.v1.json', async (route) => { calls += 1; if (calls > 1) await route.fulfill(json(GRAPH)); });
    await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(STORIES)));
    await page.goto('/');
    await pickEra(page, '1877');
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
