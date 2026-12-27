import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { STORIES, count, item, items, line, openMap, setEnd, shownPins, walk } from '../helpers/route-maker';

// The filter on screen (its rules: tests/unit/walk-filter.spec.ts). Made-up places, so every number is known by hand.
test.use({ viewport: { width: 390, height: 844 } });

type Point = [years: number[][], interests: string[]];
// Astor Hall to Bowery Bank passes Astor 1, Cooper 2, Delmonico 3, Grange 4, Echo 5, Fable 6, Bowery 7.
const WHAT: Record<string, Point[]> = {
  'fx-astor': [[[[1850, 1850]], ['religion', 'theater-entertainment']]],
  'fx-cooper': [[[[1860, 1860]], ['politics-civic']], [[[1900, 1900]], ['music-nightlife', 'womens-history']]],
  'fx-delmonico': [[[[1870, 1870]], ['food-drink']]],
  'fx-grange': [[[[1880, 1880]], ['food-drink']]],
  'fx-echo': [[[], ['religion']]],
  'fx-fable': [[[[1905, 1905]], ['lgbtq-history', 'womens-history']]],
  'fx-bowery': [[[[1866, 1866]], []]],
};
const DATA = (() => {
  const data = JSON.parse(STORIES);
  for (const g of data.groups) {
    g.stories = (WHAT[g.id] ?? [[[[1920, 1920]], ['transit']] as Point]).map(([years, interests], n) => (
      { id: `${g.id}-${n + 1}`, headline: `${g.name} ${n + 1}`, text: ['Text.'], years, interests }));
  }
  return JSON.stringify(data);
})();

const box = (page: Page, key: string) => page.locator(`[data-testid="filter-box"][data-key="${key}"]`);
const arrow = (page: Page, key: string) => page.locator(`[data-testid="filter-arrow"][data-key="${key}"]`);
const rowCount = (page: Page, key: string) => page.locator('label').filter({ has: box(page, key) }).getByTestId('filter-count');
const listed = (page: Page) => page.getByTestId('filter-box').evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.getAttribute('data-key')));
const show = (page: Page) => page.getByTestId('filter-show');
const lineText = (page: Page) => page.getByTestId('filter-summary');
const open = async (page: Page) => { await page.getByTestId('filter-open').click(); await expect(page.getByTestId('filter-panel')).toBeVisible(); };
const onRoute = async (page: Page) => { await openMap(page, DATA); await walk(page, 'Astor Hall', 'Bowery Bank'); await expect(items(page)).toHaveCount(7); };
const numbers = (page: Page) => page.getByTestId('walk-list').getByTestId('walk-item-number').allTextContents();
const others = (page: Page) => page.getByTestId('walk-others');

test('years, then headings that name what is inside; an arrow opens one to each interest', async ({ page }) => {
  await onRoute(page);
  await open(page);
  expect(await listed(page)).toEqual(['1815-1864', '1865-1889', '1890-1913', 'people', 'work', 'shops', 'arts', 'faith']);
  await expect(page.getByRole('checkbox', { name: /^Arts and nightlife \d+ places$/ })).toBeVisible();
  await expect(page.locator('.filter-row').filter({ has: box(page, 'arts') })).toContainText('Theater, Music');
  await expect(rowCount(page, 'arts')).toHaveText('2');
  await expect(page.getByTestId('filter-note')).toBeVisible(); // why an interest may not be there
  await expect(show(page)).toHaveText('Show 7 places');
  await expect(arrow(page, 'people')).toHaveAttribute('aria-expanded', 'false');
  await arrow(page, 'people').click();
  await expect(arrow(page, 'people')).toHaveAttribute('aria-expanded', 'true');
  await expect(arrow(page, 'people')).toBeFocused();
  await expect(rowCount(page, 'lgbtq-history')).toHaveText('1');
  await expect(rowCount(page, 'womens-history')).toHaveText('2');
});

test('Show: matches first with their walking numbers, the rest folded; the route stays', async ({ page }) => {
  await onRoute(page);
  await open(page);
  await arrow(page, 'people').click();
  await box(page, 'womens-history').check();
  await expect(box(page, 'womens-history')).toBeFocused();
  expect(await box(page, 'people').evaluate((e) => (e as HTMLInputElement).indeterminate)).toBe(true);
  await expect(show(page)).toHaveText('Show 2 places');
  await expect(items(page)).toHaveCount(7); // nothing changes before Show
  await show(page).click();
  await expect(page.getByTestId('filter-open')).toBeFocused();
  await expect(lineText(page)).toHaveText('All years · Women');
  await expect(count(page)).toHaveText('2 of 7 places');
  expect(await numbers(page)).toEqual(['2', '6']);
  await expect(item(page, 'fx-cooper')).toContainText('Cooper Club 2'); // the point that fits, not the earliest
  await expect(item(page, 'fx-cooper').getByTestId('walk-item-years')).toHaveText('1890 to 1913');
  await expect(line(page)).toHaveCount(1);
  await expect(shownPins(page)).toHaveCount(7);
  await expect(page.locator('.dot-numbered')).toHaveCount(2);
  await expect(page.locator('.dot-quiet:not([hidden])')).toHaveCount(5);
  await expect(others(page).locator('summary')).toHaveText('5 others on this route');
  await expect(item(page, 'fx-astor')).toBeHidden();
  await others(page).locator('summary').click();
  await expect(item(page, 'fx-astor')).toBeVisible();

  await item(page, 'fx-cooper').click();
  await expect(page.getByTestId('story-headline')).toHaveText(['Cooper Club 2', 'Cooper Club 1']);
  await expect(page.getByTestId('story-also')).toHaveText('Other points of interest here');
});

test('years and interests must fit the same point of interest', async ({ page }) => {
  await onRoute(page);
  await open(page);
  await box(page, '1890-1913').check();
  // politics was 1860, so work is not listed for these years
  expect(await listed(page)).toEqual(['1815-1864', '1865-1889', '1890-1913', 'people', 'arts']);
  await box(page, 'arts').check();
  await expect(show(page)).toHaveText('Show 1 place');
  await expect(box(page, '1865-1889')).toBeDisabled(); // nothing for the arts there
  await show(page).click();
  await expect(items(page).first()).toContainText('Cooper Club 2');
});

for (const [how, leave] of [
  ['Back', (page: Page) => page.getByTestId('filter-back').click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['a tap outside', (page: Page) => page.mouse.click(5, 5)],
] as const) {
  test(`${how} leaves everything as it was`, async ({ page }) => {
    await onRoute(page);
    await open(page);
    await box(page, 'shops').check();
    await leave(page);
    await expect(page.getByTestId('filter-panel')).toBeHidden();
    await expect(page.getByTestId('filter-open')).toBeFocused();
    await expect(lineText(page)).toHaveText('All years · All interests');
    await expect(count(page)).toHaveText('7 places near this route');
    await open(page);
    await expect(box(page, 'shops')).not.toBeChecked();
  });
}

test('Clear empties the panel; only Show applies it', async ({ page }) => {
  await onRoute(page);
  await open(page);
  await box(page, 'shops').check();
  await show(page).click();
  await expect(count(page)).toHaveText('2 of 7 places');
  await open(page);
  await page.getByTestId('filter-clear').click();
  await expect(show(page)).toHaveText('Show 7 places');
  await page.keyboard.press('Escape');
  await expect(count(page)).toHaveText('2 of 7 places');
  await open(page);
  await page.getByTestId('filter-clear').click();
  await show(page).click();
  await expect(count(page)).toHaveText('7 places near this route');
  await expect(others(page)).toBeHidden();
});

test('a new route keeps the choice; nothing on it: say so, and Show everything clears the filter, not the route', async ({ page }) => {
  await onRoute(page);
  await open(page);
  await box(page, 'arts').check();
  await show(page).click();
  await setEnd(page, 'from', 'Hudson Hotel');
  await expect(lineText(page)).toHaveText('All years · Arts and nightlife');
  await setEnd(page, 'to', 'Knickerbocker');
  await expect(count(page)).toHaveText('Nothing on this route matches');
  await expect(show(page)).toBeHidden();
  await expect(others(page).locator('summary')).toHaveText('See the 3 places on this route anyway');
  await open(page);
  await expect(show(page)).toBeDisabled();
  await expect(show(page)).toHaveText('No places match');
  await expect(box(page, 'arts')).toBeChecked(); // still listed at 0, so it can be unticked
  await page.keyboard.press('Escape');
  await page.getByTestId('walk-everything').click();
  await expect(count(page)).toHaveText('3 places near this route');
  await expect(lineText(page)).toHaveText('All years · All interests');
  await expect(line(page)).toHaveCount(1);
});

test('before a route it counts every place, wherever the map is, and pales the others', async ({ page }) => {
  await openMap(page, DATA);
  await page.evaluate(() => (window as any).__nycMap.setView([40.80, -73.95], 16, { animate: false }));
  await open(page);
  await expect(show(page)).toHaveText('Show 12 places');
  await expect(page.getByTestId('filter-note')).toBeHidden();
  await arrow(page, 'shops').click();
  await expect(rowCount(page, 'transit')).toHaveText('5');
  await box(page, 'food-drink').check();
  await show(page).click();
  await expect(count(page)).toHaveText('2 of 12 places');
  await expect(page.locator('.dot-quiet')).toHaveCount(10);
  await expect(page.locator('.dot-numbered')).toHaveCount(0);
});

test('large text on a small phone: every row can be reached and Show stays in view; boxes and arrows are big enough', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await onRoute(page);
  await page.addStyleTag({ content: '.filter-panel { font-size: 32px !important; }' });
  await open(page);
  for (const key of ['people', 'work', 'shops', 'arts', 'faith']) await arrow(page, key).click();
  await expect(show(page)).toBeInViewport();
  await page.locator('label').filter({ has: box(page, 'religion') }).scrollIntoViewIfNeeded();
  await expect(box(page, 'religion')).toBeInViewport();
  const last = (await page.locator('label').filter({ has: box(page, 'religion') }).boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual((await show(page).boundingBox())!.y);
  expect(last.height).toBeGreaterThanOrEqual(44);
  const a = (await arrow(page, 'faith').boundingBox())!;
  expect(Math.min(a.width, a.height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.querySelector('.filter-body')!.scrollWidth <= document.querySelector('.filter-body')!.clientWidth)).toBe(true);
});
