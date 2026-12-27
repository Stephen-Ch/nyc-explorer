import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { STORIES, asPoints, items, json, openMap, pins, stub, walk } from '../helpers/route-maker';
import { openToday } from '../helpers/today';

// The page opens on every point of interest, all years. Today, with its sample places, has its own address; older share
// links still open it, and what people saved in the older version of the list still opens, or says it is not available.
const TODAY_ONLY = ['#route-inputs', '#geo-typeahead', '#geo-to-typeahead', '#search-input', 'label[for="search-input"]', '#poi-list'];
const save = (page: Page, item: object) => page.addInitScript((x) => localStorage.setItem('nyc-curious-list-v1', JSON.stringify([x])), item);

test('opens on everything: every place, all years and interests, and none of Today\'s controls', async ({ page }) => {
  await openMap(page);
  await expect(page.getByTestId('filter-open')).toHaveText('All years · All interestsFilter');
  for (const sel of [...TODAY_ONLY, '#route-steps']) await expect(page.locator(sel)).toBeHidden();
  await expect(page.locator('[data-testid="poi-marker"], .leaflet-marker-icon, [data-testid="era-picker"]')).toHaveCount(0);
  const panel = (await page.getByTestId('walk-panel').boundingBox())!;
  const filter = (await page.getByTestId('filter-open').boundingBox())!;
  const map = (await page.locator('#map-wrap').boundingBox())!;
  expect(panel.y + panel.height).toBeLessThanOrEqual(filter.y);
  expect(filter.y + filter.height).toBeLessThanOrEqual(map.y);
});

test('Today is behind a small link, says its places are samples, and leads back', async ({ page }) => {
  await openMap(page);
  await page.getByRole('link', { name: 'Test page with sample places' }).click();
  await expect(page.getByTestId('poi-item').first()).toBeVisible();
  await expect(page.getByTestId('today-note')).toContainText('Sample places, for trying things out.');
  for (const sel of TODAY_ONLY) await expect(page.locator(sel)).toBeVisible();
  await expect(page.getByTestId('walk-panel')).toHaveCount(0);
  await expect(page.getByTestId('curious-list-button')).toHaveCount(0);
  expect((await page.locator('#map').boundingBox())!.height).toBe(300);
  await page.getByRole('link', { name: 'Back to the points of interest' }).click();
  await expect(pins(page)).toHaveCount(12);
});

test('Today loads none of the route maker\'s files', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (/walk-graph|corners|addresses|outline|points-all|stories\..*json/.test(r.url())) asked.push(r.url()); });
  await openToday(page);
  await page.waitForLoadState('networkidle');
  expect(asked).toEqual([]);
});

for (const query of ['from=flatiron-001&to=union-square-park-001', 'gfrom=40.7616,-73.9747&gto=40.7506,-73.9935&gfl=From&gtl=To', 'from=nobody', 'gfrom=40.7&gfl=x']) {
  test(`an older share link opens Today, after a refresh and after Back too: ${query}`, async ({ page }) => {
    await stub(page);
    await page.goto(`/?${query}`);
    const today = async () => {
      await expect(page.getByTestId('route-find')).toBeVisible();
      await expect(page.getByTestId('walk-panel')).toHaveCount(0);
    };
    await today();
    await page.reload();
    await today();
    await page.goto('/');
    await expect(pins(page)).toHaveCount(12);
    await page.goBack();
    await today();
  });
}

test('an address with something else in it opens on everything', async ({ page }) => {
  await stub(page);
  await page.goto('/?utm_source=x');
  await expect(pins(page)).toHaveCount(12);
});

test('points of interest that fail: Try again brings them', async ({ page }) => {
  let down = true;
  await page.route('**/content/points-all.v1.json', (route) => route.fulfill(down ? { status: 500, body: 'down' } : json(STORIES)));
  await page.goto('/');
  await expect(page.getByTestId('stories-error')).toContainText('Points of interest could not load.');
  down = false;
  await page.getByTestId('stories-retry').click();
  await expect(pins(page)).toHaveCount(12);
  await expect(page.getByTestId('stories-error')).toBeHidden();
});

test('a place with several: earliest first; no year last, and said so', async ({ page }) => {
  const data = JSON.parse(STORIES);
  const cooper = data.groups.find((g: { id: string }) => g.id === 'fx-cooper');
  cooper.stories = [
    { id: 'c', headline: 'No year', text: ['x'], years: [], interests: [] },
    { id: 'b', headline: 'Later', text: ['Short.'], full: ['Long one.', 'Long two.'], years: [[1900, 1900]], interests: [] },
    { id: 'a', headline: 'First', hook: 'H.', text: ['One.', 'Two.'], years: [[1860, 1866]], interests: [], link: 'See a photo: https://example.org/p' }];
  await openMap(page, JSON.stringify(data));
  await walk(page, 'Astor Hall', 'Bowery Bank');
  await expect(items(page).nth(1)).toHaveText('2 First Cooper Club, 3 points of interest 1815 to 1864, 1865 to 1889, 1890 to 1913');
  await items(page).nth(1).click();
  await expect(page.getByTestId('story-headline')).toHaveText(['First', 'Later', 'No year']);
  await expect(page.getByTestId('story-years')).toHaveText(['1815 to 1864, 1865 to 1889', '1890 to 1913', 'Year not known']);
  const [first, later] = [page.getByTestId('story-item').nth(0), page.getByTestId('story-item').nth(1)];
  await expect(first.getByTestId('story-short')).toHaveText(['One.', 'Two.']);
  await expect(first.getByTestId('story-link')).toHaveText('See a photo ›');
  await later.getByTestId('story-more').click();
  await expect(later.getByTestId('story-text')).toHaveText(['Long one.', 'Long two.']);
  await expect(later.getByTestId('story-short')).toBeHidden(); // the long text starts from the beginning
  await expect(page.locator('.row-open, .dot-open')).toHaveCount(2); // its row and its dot are marked
});

test.describe('older saves', () => {
  const old = { kind: 'poi', title: 'Cooper Club fixture hook 1.', storyId: 'fx-cooper-1', groupId: 'fx-cooper', place: 'Cooper Club', era: '1877' };

  test('the same words: opens', async ({ page }) => {
    await save(page, old);
    await openMap(page);
    await page.getByTestId('curious-list-button').click();
    await expect(page.getByTestId('curious-item')).toContainText('Cooper Club, 1865 to 1889');
    await page.getByTestId('curious-open').click();
    await expect(page.getByTestId('story-card-title')).toHaveText('Cooper Club');
  });

  for (const [what, item] of [
    ['other words under the same id', { ...old, title: 'What it said before.' }],
    ['words changed since it was saved', { ...old, mark: 'other', years: '1865 to 1889' }],
    ['taken off the map', { ...old, storyId: 'gone', groupId: 'gone' }],
  ] as const) {
    test(`${what}: says it is not available, and shows no text`, async ({ page }) => {
      await save(page, item);
      await openMap(page);
      await page.getByTestId('curious-list-button').click();
      await expect(page.getByTestId('curious-item')).toContainText('Not available right now');
      await expect(page.getByTestId('curious-item')).not.toContainText(item.title);
      await page.getByTestId('curious-open').click();
      await expect(page.getByTestId('curious-list-note')).toHaveText('That one is not available right now. It stays on your list.');
      await expect(page.getByTestId('story-card')).toHaveCount(0);
    });
  }
});

test('asPoints keeps every place of the older sample file', () => {
  expect(JSON.parse(asPoints(STORIES)).groups).toHaveLength(12);
});
