import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Shared by the route maker's tests. The walk fixture is a small made-up grid (tests/fixtures/walk/README.md), so every
// expected list is known by hand.
const FIX = path.join(__dirname, '..', 'fixtures', 'walk');
export const GRAPH = fs.readFileSync(path.join(FIX, 'walk-graph.fixture.json'), 'utf8');
export const POINTS_FILE = '**/content/points-all.v1.json';
// The older sample files (one map year, a hook and one text) in the shape of the file with all years. The old text becomes
// the full text behind "Learn more".
export const asPoints = (stories: string) => {
  const data = JSON.parse(stories);
  for (const g of data.groups) {
    g.stories = g.stories.map((s: any) => ({
      ...s, headline: s.headline ?? `Headline ${s.id}`, text: [], full: s.text ? [s.text] : undefined, source_label: s.source_label ?? s.source,
      link: s.link ? `${s.link_label ?? 'See the original'}: ${s.link}` : undefined, years: s.years ?? [[1877, 1877]], interests: s.interests ?? g.interests ?? [],
    }));
  }
  return JSON.stringify(data);
};
export const STORIES = asPoints(fs.readFileSync(path.join(FIX, 'stories-walk.fixture.json'), 'utf8'));

export const json = (body: string) => ({ status: 200, contentType: 'application/json', body });
export const stub = async (page: Page, stories = STORIES, graph = GRAPH) => {
  await page.route(POINTS_FILE, (route) => route.fulfill(json(stories)));
  await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill(json(graph)));
};
export const openMap = async (page: Page, stories = STORIES) => {
  await stub(page, stories);
  await page.goto('/');
  await expect(pins(page)).toHaveCount(JSON.parse(stories).groups.length);
};
export type Side = 'from' | 'to';
export const openSearch = async (page: Page, which: Side) => {
  const edit = page.getByTestId('walk-edit');
  if (await edit.isVisible()) await edit.click();
  await end(page, which).click();
  await expect(search(page)).toBeFocused();
};
// Types into the search screen and takes the first thing it offers.
export const setEnd = async (page: Page, which: Side, text: string) => {
  await openSearch(page, which);
  await search(page).fill(text);
  await choices(page).first().click();
  await expect(search(page)).toBeHidden();
};
// Start, then End: the route draws itself. A route already there is cleared first.
export const walk = async (page: Page, from: string, to: string) => {
  const clear = page.getByTestId('walk-show-all');
  if (await clear.isVisible()) await clear.click();
  await setEnd(page, 'from', from);
  await setEnd(page, 'to', to);
};
export const end = (page: Page, which: Side) => page.getByTestId(`walk-${which}`);
export const search = (page: Page) => page.getByTestId('walk-search-input');
export const searchStatus = (page: Page) => page.getByTestId('walk-search-status');
export const choices = (page: Page) => page.getByTestId('walk-choice');
export const count = (page: Page) => page.getByTestId('walk-count');
export const pins = (page: Page) => page.locator('[data-testid="story-pin"]');
export const shownPins = (page: Page) => page.locator('[data-testid="story-pin"]:not([hidden])');
export const line = (page: Page) => page.locator('[data-testid="walk-line"]');
export const items = (page: Page) => page.getByTestId('walk-item');
export const itemPlaces = (page: Page) => page.getByTestId('walk-item').getByTestId('walk-item-place');
export const item = (page: Page, id: string) => page.locator(`[data-testid="walk-item"][data-point-id="${id}"]`);
export const message = (page: Page) => page.getByTestId('walk-message');
export const settle = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));

// A held answer: the test decides when it is released. No timers.
export const holdGraph = async (page: Page, graph = GRAPH) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(POINTS_FILE, (route) => route.fulfill(json(STORIES)));
  await page.route('**/content/walk-graph.v1.json', async (route) => { await gate; await route.fulfill(json(graph)); });
  return () => release();
};
