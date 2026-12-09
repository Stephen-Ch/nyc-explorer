import { test, expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Plan 63 (project doc plans/plan-63-era-dropdown-draft4.md): one era drop-down; pins and the walk panel follow the era.
// 1852 and 1902 are not on main yet: the test hook adds them, and their files are mocked here.
// Mocks are built from the walk fixture (tests/fixtures/walk) so walks can really be drawn.

const FIX = path.join(__dirname, '..', 'fixtures', 'walk');
const GRAPH = fs.readFileSync(path.join(FIX, 'walk-graph.fixture.json'), 'utf8');
const BASE = JSON.parse(fs.readFileSync(path.join(FIX, 'stories-walk.fixture.json'), 'utf8'));

type Group = { id: string; name: string; lat: number; lng: number; interests?: string[]; stories: unknown[] };
const baseGroups: Group[] = BASE.groups;

const make = (era: number, groups: Group[]) => JSON.stringify({ ...BASE, era, groups });

// 1877: the walk fixture with a few tags.
const G1877: Group[] = baseGroups.map((g, i) => ({ ...g, interests: i % 3 === 0 ? ['religion'] : [] }));
// 1902: first 6 places under new ids and names, plus one place 1877 lacks; its own interests.
const G1902: Group[] = [
  ...baseGroups.slice(0, 6).map((g, i) => ({
    ...g,
    id: `n02-${g.id}`,
    name: `${g.name} 1902`,
    interests: i % 2 === 0 ? ['food-drink'] : ['transit'],
  })),
  { ...baseGroups[6], id: 'n02-only', name: 'Only In 1902', interests: ['food-drink'] },
];
// 1852: 4 places, no tags at all.
const G1852: Group[] = baseGroups.slice(0, 4).map((g) => ({ ...g, id: `n52-${g.id}`, name: `${g.name} 1852`, interests: [] }));

const FILES: Record<string, string> = {
  '1877': make(1877, G1877),
  '1902': make(1902, G1902),
  '1852': make(1852, G1852),
};
const ids = (groups: Group[]) => groups.map((g) => g.id).sort();
const names = (groups: Group[]) => groups.map((g) => g.name).sort((a, b) => a.localeCompare(b));

// A held answer: the test decides when (and how) it is released. No timers.
type Held = { seen: Promise<void>; release: (status?: number) => void };
const holdRoute = async (page: Page, pattern: string, body: string): Promise<Held> => {
  let markSeen: () => void = () => {};
  const seen = new Promise<void>((resolve) => { markSeen = resolve; });
  let release: (status?: number) => void = () => {};
  const go = new Promise<number>((resolve) => { release = (status = 200) => resolve(status); });
  await page.route(pattern, async (route: Route) => {
    markSeen();
    const status = await go;
    if (status === 200) {
      await route.fulfill({ status: 200, contentType: 'application/json', body });
    } else {
      await route.fulfill({ status, body: 'error' });
    }
  });
  return { seen, release: (status) => release(status) };
};

const stubStory = (page: Page, era: string) =>
  page.route(era === '1877' ? '**/content/stories.v1.json' : `**/content/stories.${era}.v1.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: FILES[era] }),
  );
const stubGraph = (page: Page) =>
  page.route('**/content/walk-graph.v1.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: GRAPH }),
  );

const withTestEras = (page: Page) =>
  page.addInitScript(() => {
    (window as unknown as { __nycEraListForTest: unknown }).__nycEraListForTest = ['1902', '1852', 'abc', 19020, '19021'];
  });

const open = async (page: Page) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
};
// Lets the page finish handling an answer before a 'nothing happened' check (two frames, then a task).
const settle = (page: Page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const pickEra = (page: Page, era: string) => page.getByTestId('era-picker').selectOption(era);
const pinIds = async (page: Page) =>
  (await page.locator('[data-testid="story-pin"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-point-id') || ''))).sort();
const optionValues = (page: Page, testId: string) =>
  page.getByTestId(testId).locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value).filter(Boolean));
const optionTexts = (page: Page, testId: string) =>
  page.getByTestId(testId).locator('option').evaluateAll((els) =>
    els.filter((e) => (e as HTMLOptionElement).value).map((e) => e.textContent || ''));

test.describe('PLAN-63 era drop-down', () => {
  test('mock files have disjoint story ids and 1902 has a place 1877 lacks', () => {
    const a = new Set(ids(G1877));
    for (const id of [...ids(G1902), ...ids(G1852)]) {
      expect(a.has(id)).toBe(false);
    }
    expect(ids(G1902).filter((id) => !id.startsWith('n02-fx-'))).toEqual(['n02-only']);
  });

  test('P4: the drop-down shows exactly Today and 1877 without the test hook; Today is picked', async ({ page }) => {
    await stubStory(page, '1877');
    await open(page);
    const picker = page.getByTestId('era-picker');
    await expect(picker).toHaveValue('today');
    const options = await picker.locator('option').evaluateAll((els) =>
      els.map((e) => [(e as HTMLOptionElement).value, e.textContent]));
    expect(options).toEqual([['today', 'Today'], ['1877', '1877']]);
    await expect(page.getByLabel('Era')).toHaveCount(1);
  });

  test('test hook: only four-digit strings are added, oldest first', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await open(page);
    const values = await page.getByTestId('era-picker').locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    expect(values).toEqual(['today', '1852', '1877', '1902']);
  });

  test('P1: pins follow the era', async ({ page }) => {
    await withTestEras(page);
    for (const era of ['1877', '1902', '1852']) {
      await stubStory(page, era);
    }
    await stubGraph(page);
    await open(page);

    for (const [era, groups] of [['1877', G1877], ['1902', G1902], ['1852', G1852], ['1877', G1877]] as const) {
      await pickEra(page, era);
      await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(groups.length);
      expect(await pinIds(page)).toEqual(ids(groups));
      await expect(page.locator('.leaflet-marker-icon')).toHaveCount(groups.length); // map pictures too, no old-era leftovers
      await expect(page.locator('[data-testid="poi-marker"]')).toHaveCount(0);
    }

    await pickEra(page, 'today');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(0);
    expect(await page.locator('[data-testid="poi-marker"]').count()).toBeGreaterThan(0);
  });

  test('P2: the walk panel follows the era (title, From/To, chips, no walk)', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await stubStory(page, '1902');
    await stubGraph(page);
    await open(page);

    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    await page.getByTestId('walk-from').selectOption(G1877[0].id);
    await page.getByTestId('walk-to').selectOption(G1877[1].id);
    await page.getByTestId('walk-go').click();
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(1);

    await pickEra(page, '1902');
    await expect(page.locator('#walk-title')).toHaveText('Walk in 1902');
    await expect.poll(() => optionTexts(page, 'walk-from')).toEqual(names(G1902));
    expect(await optionTexts(page, 'walk-to')).toEqual(names(G1902));
    const chipTags = await page.getByTestId('walk-interest').evaluateAll((els) => els.map((e) => e.getAttribute('data-tag')).sort());
    expect(chipTags).toEqual(['food-drink', 'transit']);
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(0);
    await expect(page.getByTestId('walk-message')).toHaveText('');
    await expect(page.getByTestId('walk-from')).toHaveValue('');
  });

  test('P2: an open card and hidden pins are cleared when the era changes', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await stubStory(page, '1902');
    await stubGraph(page);
    await open(page);

    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    await page.locator(`[data-testid="story-pin"][data-point-id="${G1877[0].id}"]`).click();
    await expect(page.getByTestId('story-card')).toBeVisible();
    await page.evaluate((keep) => (window as unknown as { __nycShowOnlyStoryPins: (ids: string[]) => void }).__nycShowOnlyStoryPins(keep), [G1877[0].id]);
    await expect(page.locator('[data-testid="story-pin"]:visible')).toHaveCount(1);

    await pickEra(page, '1902');
    await expect(page.getByTestId('story-card')).toHaveCount(0);
    await expect(page.locator('[data-testid="story-pin"]:visible')).toHaveCount(G1902.length);
    expect(await pinIds(page)).toEqual(ids(G1902));
  });

  test('P3: fast switch, the late 1902 answer is ignored and a 1877 walk still works', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await stubGraph(page);
    const held = await holdRoute(page, '**/content/stories.1902.v1.json', FILES['1902']);
    await open(page);

    await pickEra(page, '1902');
    await held.seen; // the 1902 request was really made and is being held
    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    const late = page.waitForResponse('**/content/stories.1902.v1.json');
    held.release();
    await late;
    await settle(page);

    // Positive signal first: a 1877 walk draws after the late answer was handled.
    await page.getByTestId('walk-from').selectOption(G1877[0].id);
    await page.getByTestId('walk-to').selectOption(G1877[1].id);
    await page.getByTestId('walk-go').click();
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(1);

    expect(await pinIds(page)).toEqual(ids(G1877));
    expect((await optionValues(page, 'walk-from')).sort()).toEqual(ids(G1877));
    expect((await optionValues(page, 'walk-to')).sort()).toEqual(ids(G1877));
    await expect(page.locator('#walk-title')).toHaveText('Walk in 1877');
  });

  test('P3b: fast switch, a late 1902 failure shows no error and keeps 1877 pins', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await stubGraph(page);
    const held = await holdRoute(page, '**/content/stories.1902.v1.json', FILES['1902']);
    await open(page);

    await pickEra(page, '1902');
    await held.seen;
    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    const late = page.waitForResponse('**/content/stories.1902.v1.json');
    held.release(500);
    await late;
    await settle(page);

    expect(await pinIds(page)).toEqual(ids(G1877));
    await expect(page.getByTestId('stories-error')).toHaveText('');
  });

  test('P3: a failed era load shows its own error text', async ({ page }) => {
    await withTestEras(page);
    await page.route('**/content/stories.1902.v1.json', (route) => route.fulfill({ status: 500, body: 'error' }));
    await stubGraph(page);
    await open(page);
    await pickEra(page, '1902');
    await expect(page.getByTestId('stories-error')).toHaveText('Unable to load 1902 stories.');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(0);
  });

  test('P3c: a Go waiting for the walk file does not draw after 1877 -> 1902 -> 1877', async ({ page }) => {
    await withTestEras(page);
    await stubStory(page, '1877');
    await stubStory(page, '1902');
    const graph = await holdRoute(page, '**/content/walk-graph.v1.json', GRAPH);
    await open(page);

    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    await page.getByTestId('walk-from').selectOption(G1877[0].id);
    await page.getByTestId('walk-to').selectOption(G1877[1].id);
    await page.getByTestId('walk-go').click();
    await graph.seen; // the graph request (started when 1877 opened) is still open, so Go is waiting on it
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(0);
    await expect(page.getByTestId('walk-message')).toHaveText('');

    await pickEra(page, '1902');
    await expect(page.locator('#walk-title')).toHaveText('Walk in 1902');
    await pickEra(page, '1877');
    await expect.poll(() => optionTexts(page, 'walk-from')).toEqual(names(G1877));
    await page.getByTestId('walk-from').selectOption(G1877[0].id);
    await page.getByTestId('walk-to').selectOption(G1877[1].id);

    const done = page.waitForResponse('**/content/walk-graph.v1.json');
    graph.release();
    await done;
    await settle(page);

    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(0);
    await expect(page.getByTestId('walk-message')).toHaveText('');
  });

  test('picking the same era again does nothing (pins and picks kept)', async ({ page }) => {
    await stubStory(page, '1877');
    await stubGraph(page);
    await open(page);
    await pickEra(page, '1877');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
    await page.getByTestId('walk-from').selectOption(G1877[0].id);
    await page.evaluate(() => (window as unknown as { __nycSetEra: (e: string) => void }).__nycSetEra('1877'));
    await expect(page.getByTestId('walk-from')).toHaveValue(G1877[0].id);
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(G1877.length);
  });
});
