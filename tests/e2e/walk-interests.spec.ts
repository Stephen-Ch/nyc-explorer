import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chip, count, item, items, line, open1877, pickEra, setEnd, shownPins, walk } from '../helpers/route-maker';

// Interest buttons: the ones on the drawn route, between the map and the list (Stephen, Dec 27 2026: no Go button). They
// sort a short route and filter a long one (Stephen, Dec 23 2026; the rule itself: tests/unit/walk-route.spec.ts).
// Part 1 uses the walk fixture with interests added here, so lists are known by hand. Part 2 uses the real files.

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'walk');

// Labels: the database table (0001 + 0003, less 19th-century-history), read from the migrations, plus the plan 64 catalog.
const LABELS: Record<string, string> = (() => {
  const pairs = (file: string) => {
    const sql = fs.readFileSync(path.join(ROOT, 'db', 'migrations', file), 'utf8');
    const block = sql.slice(sql.indexOf('INSERT INTO core.interest (slug, label) VALUES'));
    return [...block.slice(0, block.indexOf(';')).matchAll(/\('([a-z0-9-]+)','((?:[^']|'')*)'\)/g)].map((m) => [m[1], m[2].replace(/''/g, "'")]);
  };
  const db = Object.fromEntries([...pairs('0001_init.sql'), ...pairs('0003_research_import.sql')].filter(([s]) => s !== '19th-century-history'));
  // Plan 64: plus the 4 new interests from the exporter's catalog file.
  const extra = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'stories-export', 'interests-extra.json'), 'utf8'));
  return { ...db, ...extra };
})();
const chipText = (slug: string, n: number) => `${LABELS[slug]} ${n} ${n === 1 ? 'place' : 'places'}`;

// Astor Hall to Bowery Bank passes Cooper, Delmonico, Grange, Echo, Fable. fx-knick has no interests key at all.
const TAGS: Record<string, string[] | undefined> = {
  'fx-astor': ['religion', 'theater-entertainment'],
  'fx-bowery': [],
  'fx-cooper': ['religion'],
  'fx-delmonico': ['food-drink'],
  'fx-echo': ['religion'],
  'fx-fable': ['food-drink', 'religion'],
  'fx-grange': ['food-drink'],
  'fx-hudson': [],
  'fx-irving': [],
  'fx-jumel': [],
  'fx-knick': undefined,
  'fx-lafayette': [],
};
const STORIES = (() => {
  const data = JSON.parse(fs.readFileSync(path.join(FIX, 'stories-walk.fixture.json'), 'utf8'));
  for (const g of data.groups) {
    const t = TAGS[g.id];
    if (t !== undefined) g.interests = t;
  }
  return JSON.stringify(data);
})();

const open = (page: import('@playwright/test').Page) => open1877(page, STORIES);
const ids = (page: import('@playwright/test').Page) => items(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-point-id')));
const numbers = (page: import('@playwright/test').Page) => page.getByTestId('walk-list').locator('li').evaluateAll((els) => els.map((e) => (e as HTMLLIElement).value));
const WALKING_ORDER = ['fx-astor', 'fx-cooper', 'fx-delmonico', 'fx-grange', 'fx-echo', 'fx-fable', 'fx-bowery'];

test.describe('interest buttons (fixture)', () => {
  test('one button per interest on the route, most places first, none pressed, between the map and the list', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('walk-interests')).toBeHidden();
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(page.getByRole('heading', { name: 'Show first' })).toBeVisible();
    await expect(page.getByTestId('walk-interest')).toHaveText([chipText('religion', 4), chipText('food-drink', 3), chipText('theater-entertainment', 1)]);
    for (const slug of ['food-drink', 'religion', 'theater-entertainment']) await expect(chip(page, slug)).toHaveAttribute('aria-pressed', 'false');
    const y = async (sel: string) => (await page.locator(sel).boundingBox())!.y;
    expect(await y('#map')).toBeLessThan(await y('[data-testid="walk-interests"]'));
    expect(await y('[data-testid="walk-interests"]')).toBeLessThan(await y('[data-testid="walk-list"]'));
  });

  test('a tap sorts at once: picks first, the rest paler but still there', async ({ page }) => {
    await open(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await expect(items(page)).toHaveCount(7);
    expect(await ids(page)).toEqual(WALKING_ORDER);
    await chip(page, 'religion').click();
    await expect(chip(page, 'religion')).toHaveAttribute('aria-pressed', 'true');
    expect(await ids(page)).toEqual(['fx-astor', 'fx-cooper', 'fx-echo', 'fx-fable', 'fx-delmonico', 'fx-grange', 'fx-bowery']);
    expect(await numbers(page)).toEqual([1, 2, 5, 6, 3, 4, 7]);
    await expect(count(page)).toHaveText('4 of 7 places on this route match and come first. The numbers show walking order.');
    await expect(shownPins(page)).toHaveCount(7); // sorted, not hidden
    const pale = await page.locator('.leaflet-marker-icon').evaluateAll((els) => els.filter((e) => getComputedStyle(e).opacity !== '1').length);
    expect(pale).toBe(3);
  });

  test('any of the picks counts, and unpicking all gives the walking order back', async ({ page }) => {
    await open(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await chip(page, 'theater-entertainment').click();
    expect(await ids(page)).toEqual(WALKING_ORDER); // only the Start matches, and it is already first
    await expect(count(page)).toHaveText(/^1 of 7 places/);
    await chip(page, 'food-drink').click();
    expect(await ids(page)).toEqual(['fx-astor', 'fx-delmonico', 'fx-grange', 'fx-fable', 'fx-cooper', 'fx-echo', 'fx-bowery']);
    await chip(page, 'food-drink').click();
    await chip(page, 'theater-entertainment').click();
    expect(await ids(page)).toEqual(WALKING_ORDER);
    await expect(count(page)).toHaveText('7 places near this route');
    await expect(line(page)).toHaveCount(1);
  });

  test('a new End keeps the picks the new route still has, and drops the others', async ({ page }) => {
    await open(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await chip(page, 'religion').click();
    await chip(page, 'food-drink').click();
    await setEnd(page, 'to', 'Cooper Club');
    await expect(chip(page, 'religion')).toHaveAttribute('aria-pressed', 'true');
    await setEnd(page, 'from', 'Hudson Hotel');
    await setEnd(page, 'to', 'Knickerbocker');
    await expect(page.getByTestId('walk-interests')).toBeHidden();
    await expect(count(page)).toHaveText('3 places near this route');
  });

  test('more than five: four on show, the rest behind one button', async ({ page }) => {
    const data = JSON.parse(STORIES);
    data.groups.find((g: { id: string }) => g.id === 'fx-cooper').interests = ['religion', 'food-drink', 'theater-entertainment', 'transit', 'music-nightlife', 'womens-history', 'public-art'];
    await open1877(page, JSON.stringify(data));
    await walk(page, 'Astor Hall', 'Bowery Bank');
    const shown = page.locator('[data-testid="walk-interest"]:not([hidden])');
    await expect(shown).toHaveCount(4);
    await page.getByTestId('walk-interest-more').click();
    await expect(shown).toHaveCount(7);
    await expect(shown.nth(4)).toBeFocused();
    await expect(page.getByTestId('walk-interest-more')).toHaveCount(0);
  });

  test('pressing a button keeps focus on it and the open card open; closing the card goes back to its list item', async ({ page }) => {
    await open(page);
    await walk(page, 'Astor Hall', 'Bowery Bank');
    await item(page, 'fx-grange').click();
    await expect(page.getByTestId('story-card-title')).toHaveText('Grange Inn');
    const food = chip(page, 'food-drink');
    await expect(food).toBeVisible();
    await food.focus();
    await page.keyboard.press('Enter');
    await expect(food).toHaveAttribute('aria-pressed', 'true');
    await expect(food).toBeFocused();
    await expect(page.getByTestId('story-card-title')).toHaveText('Grange Inn');
    await page.getByTestId('story-card-close').click();
    await expect(item(page, 'fx-grange')).toBeFocused();
  });
});

test('real files: buttons are labelled, and a pick on a real route sorts it without losing a place', async ({ page }) => {
  await page.goto('/');
  await pickEra(page, '1877');
  await walk(page, 'Washington Square', 'Flatiron');
  await expect(page.getByTestId('walk-interest').first()).toBeVisible();
  const tags = await page.getByTestId('walk-interest').evaluateAll((els) => els.map((e) => [e.getAttribute('data-tag')!, e.textContent!]));
  for (const [tag, text] of tags) expect(text.startsWith(`${LABELS[tag]} `)).toBe(true);
  await expect(line(page)).toHaveCount(1);
  const before = await ids(page);
  expect(before.length).toBeGreaterThan(1);
  await page.getByTestId('walk-interest').first().click();
  const tag = tags[0][0];
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'stories.v1.json'), 'utf8')).groups as { id: string; interests?: string[] }[];
  const has = (id: string | null) => !!real.find((g) => g.id === id)!.interests?.includes(tag);
  expect(before.some(has) && !before.every(has)).toBe(true);
  expect(await ids(page)).toEqual([...before.filter(has), ...before.filter((id) => !has(id))]);
});
