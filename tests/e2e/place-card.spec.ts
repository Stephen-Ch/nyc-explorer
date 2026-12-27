import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

// Party port, step 2: the Place Card (address line, years on places that are gone, everything behind "Learn more",
// clippings, Close always in reach). Runs at phone size, where the card is used.
test.use({ viewport: { width: 390, height: 844 } });

const story = (id: string, more: Record<string, unknown> = {}) => ({ id, hook: `Hook ${id}.`, text: `Text ${id}.`, source: 'raw source', link: null, ...more });
const DATA = {
  era: 1877,
  attribution: 'Test (c) OpenStreetMap contributors',
  groups: [
    { id: 'gone', name: 'Clarendon Hotel', years: '1851\u20131909', address: 'Corner of Fourth Avenue and Eighteenth Street', approx: true, lat: 40.7365, lng: -73.9885,
      stories: [
        story('S1', { source_label: 'The Sun, 22 November 1871, page 1', link: 'https://www.loc.gov/x', link_label: 'See the full page', clip: 'clips/s1.jpg' }),
        story('S2', { text: '', clip: '../secret.jpg' }),
      ] },
    { id: 'dated', name: 'Hall (1850)', label: 'Hall', years: '1850\u20131901', approx: false, lat: 40.7359, lng: -73.9911, stories: [story('S3')] },
    { id: 'long', name: 'Long Place', approx: false, lat: 40.7350, lng: -73.9925, stories: Array.from({ length: 12 }, (_, i) => story(`L${i}`)) },
  ],
};

const open = async (page: Page, id: string) => {
  await page.route('**/content/stories.v1.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DATA) }));
  await page.route('**/clips/s1.jpg', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  await page.goto('/');
  await page.getByTestId('era-picker').selectOption('1877');
  await page.locator(`[data-testid="story-pin"][data-point-id="${id}"]`).dispatchEvent('click');
  await expect(page.getByTestId('story-card')).toBeVisible();
};

test('years and address show; the pin and the live region say the same name', async ({ page }) => {
  await open(page, 'gone');
  await expect(page.getByTestId('story-card-title')).toHaveText('Clarendon Hotel, 1851\u20131909');
  await expect(page.getByTestId('story-address')).toHaveText('Corner of Fourth Avenue and Eighteenth Street');
  await expect(page.locator('[data-testid="story-pin"][data-point-id="gone"]')).toHaveAttribute('aria-label', 'Clarendon Hotel, 1851\u20131909, 2 points of interest');
  await expect(page.locator('[data-testid="story-pin"][data-point-id="dated"]')).toHaveAttribute('aria-label', 'Hall, 1850\u20131901, 1 point of interest');
  await expect(page.getByTestId('story-status')).toHaveText('Showing 2 points of interest at Clarendon Hotel, 1851\u20131909');
});

test('Learn more opens and closes; the clipping is fetched only then, and only from this app', async ({ page }) => {
  const clips: string[] = [];
  page.on('request', (r) => { if (/\.jpg/.test(r.url())) clips.push(new URL(r.url()).pathname); });
  await open(page, 'gone');
  const items = page.getByTestId('story-item');
  expect(clips).toEqual([]);
  await items.nth(0).getByTestId('story-more').click();
  await expect(items.nth(0).getByTestId('story-clip')).toBeVisible();
  await expect(items.nth(0).getByTestId('story-source')).toHaveText('The Sun, 22 November 1871, page 1');
  await expect(items.nth(0).getByTestId('story-link')).toHaveText('See the full page \u203a');
  await items.nth(1).getByTestId('story-more').click();
  await expect(items.nth(1).locator('img')).toHaveCount(0);
  expect(clips).toEqual(['/clips/s1.jpg']);
  await items.nth(0).getByTestId('story-more').click();
  await expect(items.nth(0).getByTestId('story-panel')).toBeHidden();
});

test('Close stays in reach at the end of a long card, and Tab skips closed parts', async ({ page }) => {
  await open(page, 'long');
  const card = page.getByTestId('story-card');
  await card.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(page.getByTestId('story-card-close')).toBeInViewport();
  const box = (await card.boundingBox())!;
  const close = (await page.getByTestId('story-card-close').boundingBox())!;
  expect(close.y).toBeGreaterThanOrEqual(box.y);
  await page.getByTestId('story-card-close').focus();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !document.activeElement?.closest('[hidden]') && !!document.activeElement?.closest('[data-testid="story-card"]'))).toBe(true);
  await page.getByTestId('story-card-close').click();
  await expect(card).toHaveCount(0);
});

test('pins far off the map never make the page wider than the phone', async ({ page }) => {
  await open(page, 'gone');
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as { __nycMap: { setView: (c: number[], z: number, o: object) => void } }).__nycMap.setView([40.80, -74.1], 17, { animate: false }));
  expect(await page.evaluate(() => document.getElementById('story-overlay')!.scrollWidth > 0 && getComputedStyle(document.getElementById('story-overlay')!).overflow)).toBe('clip');
  const w = await page.evaluate(() => {
    // Today's own boxes are not part of this check: hide them and measure what the pins add.
    return document.documentElement.scrollWidth;
  });
  expect(w).toBeLessThanOrEqual(390);
});
