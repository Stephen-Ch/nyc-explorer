import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Shared by the route maker's tests. The walk fixture is a small made-up grid (tests/fixtures/walk/README.md), so every
// expected list is known by hand.
const FIX = path.join(__dirname, '..', 'fixtures', 'walk');
export const GRAPH = fs.readFileSync(path.join(FIX, 'walk-graph.fixture.json'), 'utf8');
export const STORIES = fs.readFileSync(path.join(FIX, 'stories-walk.fixture.json'), 'utf8');

export const json = (body: string) => ({ status: 200, contentType: 'application/json', body });
export const stub = async (page: Page, stories = STORIES, graph = GRAPH) => {
  await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(stories)));
  await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill(json(graph)));
};
export const pickEra = (page: Page, era: string) => page.getByTestId('era-picker').selectOption(era);
export const open1877 = async (page: Page, stories = STORIES) => {
  await stub(page, stories);
  await page.goto('/');
  await pickEra(page, '1877');
  await expect(pins(page)).toHaveCount(JSON.parse(stories).groups.length);
};
export const setEnds = async (page: Page, from: string, to: string) => {
  await page.getByTestId('walk-from').fill(from);
  await page.getByTestId('walk-to').fill(to);
};
export const go = (page: Page) => page.getByTestId('walk-go').click();
export const walk = async (page: Page, from: string, to: string) => {
  await setEnds(page, from, to);
  await go(page);
};
export const pins = (page: Page) => page.locator('[data-testid="story-pin"]');
export const shownPins = (page: Page) => page.locator('[data-testid="story-pin"]:not([hidden])');
export const pinIcons = (page: Page) => page.locator('.leaflet-marker-icon');
export const line = (page: Page) => page.locator('[data-testid="walk-line"]');
export const items = (page: Page) => page.getByTestId('walk-item');
export const item = (page: Page, id: string) => page.locator(`[data-testid="walk-item"][data-point-id="${id}"]`);
export const message = (page: Page) => page.getByTestId('walk-message');
export const chip = (page: Page, slug: string) => page.locator(`[data-testid="walk-interest"][data-tag="${slug}"]`);
export const settle = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));

// A held answer: the test decides when it is released. No timers.
export const holdGraph = async (page: Page, graph = GRAPH) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(STORIES)));
  await page.route('**/content/walk-graph.v1.json', async (route) => { await gate; await route.fulfill(json(graph)); });
  return () => release();
};
