import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { STORIES, items, json, open1877, pickEra, stub, walk } from '../helpers/route-maker';

// "What happened next", "Look into something else", "I'm curious" and "My curious list". Sample text only: the app's own
// content/story-followups.v2.json stays empty until Stephen approves entries (tests/unit/story-followups.spec.ts).
test.use({ viewport: { width: 390, height: 844 } });

const FOLLOWUPS = JSON.stringify([{
  story_id: 'fx-cooper-1',
  hint: 'Where he went after that',
  next: [
    { head: 'He moved to <b>Paris</b>', a: 'He lived there for ten years.', sources: [{ label: 'Sample Paper', url: 'https://example.org/a' }] },
    { head: 'The club burned down.', a: 'Nobody was hurt.', sources: [{ label: 'Sample Paper', url: 'https://example.org/a' }, { label: 'Sample Book', url: 'javascript:alert(1)' }] },
  ],
  still_curious: ['Who paid for the new hall'],
  linked_story: { story_id: 'fx-hudson-1', line: 'He stayed at a hotel nearby.' },
}, { story_id: 'fx-grange-1', hint: 'h', next: [], still_curious: [], linked_story: { story_id: 'not-here', line: 'x' } }]);

const firstId = (group: string) => JSON.parse(STORIES).groups.find((g: { id: string }) => g.id === group).stories[0].id as string;
const open = async (page: Page) => {
  await page.route('**/content/story-followups.v2.json', (route) => route.fulfill(json(
    FOLLOWUPS.replace('fx-cooper-1', firstId('fx-cooper')).replace('fx-hudson-1', firstId('fx-hudson')).replace('fx-grange-1', firstId('fx-grange')))));
  await open1877(page);
};
const openPin = async (page: Page, id: string) => {
  await page.locator(`[data-testid="story-pin"][data-point-id="${id}"]`).dispatchEvent('click');
  await expect(page.getByTestId('story-card')).toBeVisible();
};
const first = (page: Page) => page.getByTestId('story-item').first();
const learnMore = async (page: Page) => { await first(page).getByTestId('story-more').click(); };
const listButton = (page: Page) => page.getByTestId('curious-list-button');

test('"What happened next": closed until tapped, statements with one list of sources, text only', async ({ page }) => {
  await open(page);
  await openPin(page, 'fx-cooper');
  await learnMore(page);
  const next = first(page).getByTestId('curious-next');
  const head = next.getByRole('button', { name: /What happened next/ });
  await expect(head).toContainText('Where he went after that');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(next.getByTestId('curious-fact').first()).toBeHidden();
  await head.click();
  await expect(next.getByTestId('curious-fact')).toHaveText(['He moved to <b>Paris</b>. He lived there for ten years.', 'The club burned down. Nobody was hurt.']);
  await expect(next.getByTestId('curious-sources')).toHaveText('Sources: Sample Paper; Sample Book');
  await expect(next.getByTestId('curious-sources').locator('a')).toHaveCount(1); // never a link that is not https
  await expect(page.getByTestId('story-item').nth(1).getByTestId('curious-next')).toHaveCount(0);

  await next.getByTestId('curious-linked').click();
  await expect(page.getByTestId('story-card-title')).toHaveText('Hudson Hotel');
  await expect(first(page).getByTestId('story-panel')).toBeVisible();
});

test('no approved entry: no "What happened next", but "Look into something else" is there', async ({ page }) => {
  await open(page);
  for (const id of ['fx-astor', 'fx-grange']) {
    await openPin(page, id);
    await learnMore(page);
    await expect(first(page).getByRole('button', { name: /Look into something else/ })).toBeVisible();
    await page.waitForTimeout(100);
    await expect(page.getByTestId('curious-next')).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
});

test('save, see the list, open it again after a reload, remove', async ({ page }) => {
  await open(page);
  await expect(listButton(page)).toHaveText('My curious list (0)');
  await openPin(page, 'fx-cooper');
  const save = first(page).getByTestId('curious-save');
  await expect(save).toHaveText("I'm curious");
  await save.click();
  await expect(save).toHaveText('On my list');
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await learnMore(page);
  await first(page).getByRole('button', { name: /Look into something else/ }).click();
  await first(page).getByTestId('curious-phrase').click();
  await first(page).getByTestId('curious-own').fill('  The  <i>owner</i> ');
  await page.keyboard.press('Enter');
  await expect(first(page).getByTestId('curious-said')).toHaveText('Saved to your list: The <i>owner</i>');
  await first(page).getByTestId('curious-own-save').click();
  await expect(first(page).getByTestId('curious-said')).toHaveText('Type something to save first.');

  await page.reload();
  await pickEra(page, '1877');
  await expect(listButton(page)).toHaveText('My curious list (3)');
  await listButton(page).click();
  const list = page.getByTestId('curious-list');
  await expect(list.getByTestId('curious-item')).toHaveCount(3);
  await expect(list.getByTestId('curious-item').nth(0)).toContainText('The <i>owner</i>');
  await expect(list.getByTestId('curious-item').nth(0)).toContainText('From: Cooper Club, 1865 to 1889');
  await expect(list.getByTestId('curious-list-note')).toHaveText('Kept on this device only. Nobody else can see it.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await list.getByTestId('curious-remove').nth(0).click();
  await expect(list.getByTestId('curious-item')).toHaveCount(2);
  await expect(list.getByTestId('curious-remove').nth(0)).toBeFocused();
  await list.getByTestId('curious-open').last().click();
  await expect(list).toBeHidden();
  await expect(page.getByTestId('story-card-title')).toHaveText('Cooper Club');
  await expect(first(page).getByTestId('story-panel')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('story-card')).toHaveCount(0);
});

test('something saved in other years changes the years, then opens; Today shows no list button', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__nycEraListForTest = ['1902']; });
  const later = JSON.parse(STORIES);
  later.era = 1902;
  later.groups = [{ ...later.groups[0], id: 'n02-only', name: 'Only Later', stories: [{ id: 'n02-1', hook: 'Later hook.', text: 't', source: 's', link: null }] }];
  await page.route('**/content/stories.1902.v1.json', (route) => route.fulfill(json(JSON.stringify(later))));
  await stub(page);
  await page.goto('/');
  await expect(listButton(page)).toBeHidden();
  await pickEra(page, '1902');
  await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(1);
  await openPin(page, 'n02-only');
  await first(page).getByTestId('curious-save').click();
  await page.keyboard.press('Escape');
  await pickEra(page, '1877');
  await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(12);
  await listButton(page).click();
  await page.getByTestId('curious-open').click();
  await expect(page.getByTestId('story-card-title')).toHaveText('Only Later');
  await expect(page.getByTestId('era-picker')).toHaveValue('1902');
});

test('a saved one that is no longer on the map says so and stays on the list', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nyc-curious-list-v1', JSON.stringify([
    { kind: 'poi', title: 'Gone.', storyId: 'gone-1', groupId: 'gone', place: 'Gone House', era: '1877' }, { kind: 'poi' }, 'junk'])));
  await open(page);
  await expect(listButton(page)).toHaveText('My curious list (1)');
  await listButton(page).click();
  await page.getByTestId('curious-open').click();
  await expect(page.getByTestId('curious-list-note')).toHaveText('That one is not on the map right now. It stays on your list.');
  await expect(page.getByTestId('curious-item')).toHaveCount(1);
});

test('a browser that stores nothing: the list works until the page closes, and says so', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }));
  await open(page);
  await openPin(page, 'fx-cooper');
  await first(page).getByTestId('curious-save').click();
  await page.keyboard.press('Escape');
  await expect(listButton(page)).toHaveText('My curious list (1)');
  await listButton(page).click();
  await expect(page.getByTestId('curious-list-note')).toHaveText("This browser won't let us keep your list. It will be gone when you close this page.");
  expect(errors).toEqual([]);
});

test('opening from the list keeps a drawn route', async ({ page }) => {
  await open(page);
  await openPin(page, 'fx-hudson');
  await first(page).getByTestId('curious-save').click();
  await page.keyboard.press('Escape');
  await walk(page, 'Astor Hall', 'Bowery Bank');
  await expect(items(page)).toHaveCount(7);
  await listButton(page).click();
  await page.keyboard.press('Escape');
  await expect(listButton(page)).toBeFocused();
  await listButton(page).click();
  await page.getByTestId('curious-open').click();
  await expect(page.getByTestId('story-card-title')).toHaveText('Hudson Hotel');
  await expect(items(page)).toHaveCount(7);
  // Its pin shows while the card is open, on screen and above the card, though it is not on the route.
  const pin = page.locator('[data-testid="story-pin"][data-point-id="fx-hudson"]');
  await expect(pin).toBeVisible();
  const at = (await pin.boundingBox())!;
  const card = (await page.getByTestId('story-card').boundingBox())!;
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.y + at.height).toBeLessThanOrEqual(card.y);
  await page.keyboard.press('Escape');
  await expect(pin).toBeHidden();
  await expect(page.getByTestId('walk-edit')).toBeFocused();
});

test('going to Today while a saved one is loading: no list, no error', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nyc-curious-list-v1', JSON.stringify([
    { kind: 'poi', title: 'Cooper.', storyId: 'x', groupId: 'fx-cooper', place: 'Cooper Club', era: '1877' }])));
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await stub(page);
  await page.route('**/content/stories.v1.json', async (route) => { await gate; await route.fulfill(json(STORIES)); });
  await page.goto('/');
  await pickEra(page, '1877');
  await listButton(page).click();
  await page.getByTestId('curious-open').click();
  await pickEra(page, 'today');
  release();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('curious-list')).toBeHidden();
});

test('cards open even if the curious script never arrives', async ({ page }) => {
  await page.route('**/js/curious.js', (route) => route.abort());
  await open1877(page);
  await openPin(page, 'fx-cooper');
  await learnMore(page);
  await expect(first(page).getByTestId('story-panel')).toBeVisible();
});
