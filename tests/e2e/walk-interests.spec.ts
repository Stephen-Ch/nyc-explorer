import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Plan 62 P5 + P6: interest buttons on the 1877 walk panel (project doc plans/plan-62-walk-builder-screen-draft3.md).
// Part 1 uses the walk fixture (12 places, tests/fixtures/walk) with interests added here, so lists are known by hand.
// Part 2 uses the real content/stories.v1.json and content/walk-graph.v1.json; every expected value is computed from
// those files, not fixed numbers.

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(ROOT, 'tests', 'fixtures', 'walk');
const GRAPH = fs.readFileSync(path.join(FIX, 'walk-graph.fixture.json'), 'utf8');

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
const chipText = (slug: string, n: number) => `${LABELS[slug]} (${n} ${n === 1 ? 'place' : 'places'})`;

// Fixture interests. Walk astor -> bowery lists Astor, Cooper, Grange, Echo, Fable, Bowery (walk-1877.spec.ts walk 1).
// Astor (From) has theater-entertainment; no middle place on that walk has it. fx-knick has no interests key at all.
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

const open1877 = async (page: Page) => {
  await page.route('**/content/stories.v1.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: STORIES }));
  await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: GRAPH }));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByTestId('era-picker').selectOption('1877');
  await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(12);
};
const walk = async (page: Page, fromId: string, toId: string) => {
  await page.getByTestId('walk-from').selectOption(fromId);
  await page.getByTestId('walk-to').selectOption(toId);
  await page.getByTestId('walk-go').click();
};
const chip = (page: Page, slug: string) => page.locator(`[data-testid="walk-interest"][data-tag="${slug}"]`);
const items = (page: Page) => page.getByTestId('walk-item');
const itemIds = (page: Page) => items(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-point-id')));
const visiblePins = (page: Page) => page.locator('[data-testid="story-pin"]:not([hidden])');
const ALL_ON_WALK = ['Astor Hall, 1 story', 'Cooper Club, 2 stories', 'Grange Inn, 1 story', 'Echo Hall, 1 story', 'Fable House, 1 story', 'Bowery Bank, 1 story'];

test.describe('PLAN-62 P5 — interest buttons (fixture)', () => {
  test('one button per interest present, label + place count, sorted by label, none pressed', async ({ page }) => {
    await open1877(page);
    const panel = page.getByTestId('walk-panel');
    await expect(panel.getByText('Interests (pick any)')).toBeVisible();
    const chips = page.getByTestId('walk-interest');
    await expect(chips).toHaveText([chipText('food-drink', 3), chipText('religion', 4), chipText('theater-entertainment', 1)]);
    for (const slug of ['food-drink', 'religion', 'theater-entertainment']) {
      await expect(chip(page, slug)).toHaveAttribute('aria-pressed', 'false');
    }
    // Interests sit above From/To.
    const chipBox = await chip(page, 'religion').boundingBox();
    const fromBox = await page.getByTestId('walk-from').boundingBox();
    expect(chipBox!.y).toBeLessThan(fromBox!.y);
  });

  test('with no walk drawn, a button only toggles: no list, no message, pins unchanged', async ({ page }) => {
    await open1877(page);
    await chip(page, 'religion').click();
    await expect(chip(page, 'religion')).toHaveAttribute('aria-pressed', 'true');
    await expect(items(page)).toHaveCount(0);
    await expect(page.getByTestId('walk-message')).toHaveText('');
    await expect(visiblePins(page)).toHaveCount(12);
    await chip(page, 'religion').click();
    await expect(chip(page, 'religion')).toHaveAttribute('aria-pressed', 'false');
  });

  test('pick Religion, then Go: only religion places between From and To; pins follow the list', async ({ page }) => {
    await open1877(page);
    await chip(page, 'religion').click();
    await walk(page, 'fx-astor', 'fx-bowery');
    await expect(items(page)).toHaveText(['Astor Hall, 1 story', 'Cooper Club, 2 stories', 'Echo Hall, 1 story', 'Fable House, 1 story', 'Bowery Bank, 1 story']);
    await expect(page.getByTestId('walk-message')).toHaveText('5 places on this walk');
    await expect(visiblePins(page)).toHaveCount(5);
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(1);
  });

  test('walk drawn, then buttons: list re-filters (any picked), untick all gives the full walk back', async ({ page }) => {
    await open1877(page);
    await walk(page, 'fx-astor', 'fx-bowery');
    await expect(items(page)).toHaveText(ALL_ON_WALK);
    await chip(page, 'food-drink').click();
    await expect(items(page)).toHaveText(['Astor Hall, 1 story', 'Grange Inn, 1 story', 'Fable House, 1 story', 'Bowery Bank, 1 story']);
    await expect(page.getByTestId('walk-message')).toHaveText('4 places on this walk');
    await chip(page, 'religion').click();
    await expect(items(page)).toHaveText(ALL_ON_WALK);
    await chip(page, 'food-drink').click();
    await chip(page, 'religion').click();
    await expect(items(page)).toHaveText(ALL_ON_WALK);
    await expect(page.getByTestId('walk-message')).toHaveText('6 places on this walk');
    await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(1);
  });

  test('no middle place matches: From and To stay, message says so (From matching does not count)', async ({ page }) => {
    await open1877(page);
    await walk(page, 'fx-astor', 'fx-bowery');
    await chip(page, 'theater-entertainment').click();
    await expect(items(page)).toHaveText(['Astor Hall, 1 story', 'Bowery Bank, 1 story']);
    await expect(page.getByTestId('walk-message')).toHaveText('No Theater & Entertainment stories between these two places. Try another interest.');
  });

  test('Show all places after a filtered walk: every pin back, buttons stay pressed', async ({ page }) => {
    await open1877(page);
    await chip(page, 'religion').click();
    await walk(page, 'fx-astor', 'fx-bowery');
    await page.getByTestId('walk-show-all').click();
    await expect(visiblePins(page)).toHaveCount(12);
    await expect(chip(page, 'religion')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('PLAN-62 P6 — keyboard and an open card', () => {
  test('pressing a button with a walk drawn keeps focus on it and leaves the open card open', async ({ page }) => {
    await open1877(page);
    await walk(page, 'fx-astor', 'fx-bowery');
    await page.locator('[data-testid="walk-item"][data-point-id="fx-cooper"]').click();
    await expect(page.getByTestId('story-card')).toBeVisible();
    await expect(page.getByTestId('story-card-title')).toHaveText('Cooper Club');

    const food = chip(page, 'food-drink');
    await food.focus();
    await page.keyboard.press('Enter');
    await expect(food).toHaveAttribute('aria-pressed', 'true');
    await expect(food).toBeFocused();
    await expect(page.getByTestId('story-card')).toBeVisible();
    await expect(page.getByTestId('story-card-title')).toHaveText('Cooper Club');
    await expect(items(page)).toHaveText(['Astor Hall, 1 story', 'Grange Inn, 1 story', 'Fable House, 1 story', 'Bowery Bank, 1 story']);

    await page.keyboard.press('Space');
    await expect(food).toHaveAttribute('aria-pressed', 'false');
    await expect(food).toBeFocused();
    await expect(items(page)).toHaveText(ALL_ON_WALK);
  });
});

test.describe('PLAN-62 review fix — focus back to the list after a re-filter', () => {
  test('open a kept place from the list, press a button, close the card: that list item has focus', async ({ page }) => {
    await open1877(page);
    await walk(page, 'fx-astor', 'fx-bowery');
    const grange = page.locator('[data-testid="walk-item"][data-point-id="fx-grange"]');
    await grange.click();
    await expect(page.getByTestId('story-card-title')).toHaveText('Grange Inn');
    await chip(page, 'food-drink').focus();
    await page.keyboard.press('Enter');
    await expect(items(page)).toHaveText(['Astor Hall, 1 story', 'Grange Inn, 1 story', 'Fable House, 1 story', 'Bowery Bank, 1 story']);
    await page.getByTestId('story-card-close').click();
    await expect(page.getByTestId('story-card')).toHaveCount(0);
    await expect(grange).toBeFocused();
  });
});

// ---------------------------------------------------------------- real files
type Group = { id: string; name: string; lat: number; lng: number; interests?: string[]; stories: unknown[] };
// eslint-disable-next-line @typescript-eslint/no-var-requires
const W = require(path.join(ROOT, 'apps', 'web-mvc', 'wwwroot', 'js', 'walk-core.js'));
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'stories.v1.json'), 'utf8')) as { groups: Group[] };

const realCounts = () => {
  const counts = new Map<string, number>();
  for (const g of REAL.groups) for (const t of g.interests ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
};

// A pair whose walk has a middle place with the tag and one without it, for the most common tag.
const realCase = () => {
  const counts = realCounts();
  if (!counts.size) throw new Error('content/stories.v1.json carries no interests yet (plan 62 step 2 re-export)');
  const tag = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const graph = W.prepareGraph(JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'walk-graph.v1.json'), 'utf8')));
  const byId = new Map(REAL.groups.map((g) => [g.id, g]));
  const ids = REAL.groups.map((g) => g.id).sort();
  for (const a of ids) {
    for (const b of ids) {
      if (a === b) continue;
      const plan = W.planWalk(graph, REAL.groups, a, b, W.NEAR_METRES);
      if (!plan.ok) continue;
      const middle = plan.list.slice(1, -1).map((x: { id: string }) => x.id);
      const has = (id: string) => (byId.get(id)!.interests ?? []).includes(tag);
      if (middle.some(has) && middle.some((id: string) => !has(id))) {
        const all = plan.list.map((x: { id: string }) => x.id);
        return { tag, from: a, to: b, all, filtered: [all[0], ...middle.filter(has), all[all.length - 1]] };
      }
    }
  }
  throw new Error(`no walk in the real files has both ${tag} and non-${tag} places in the middle`);
};

test.describe('PLAN-62 P5 — real files', () => {
  test('buttons equal the interests and place counts in content/stories.v1.json', async ({ page }) => {
    const counts = realCounts();
    expect(counts.size, 'the real file carries interests').toBeGreaterThan(0);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('era-picker').selectOption('1877');
    const want = [...counts.entries()].sort((a, b) => LABELS[a[0]].localeCompare(LABELS[b[0]])).map(([t, n]) => chipText(t, n));
    await expect(page.getByTestId('walk-interest')).toHaveText(want);
  });

  test('a real walk: picked interest keeps only matching middle places; untick gives the full walk back', async ({ page }) => {
    const c = realCase();
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('era-picker').selectOption('1877');
    await walk(page, c.from, c.to);
    await expect(items(page)).toHaveCount(c.all.length);
    expect(await itemIds(page)).toEqual(c.all);
    await chip(page, c.tag).click();
    await expect(items(page)).toHaveCount(c.filtered.length);
    expect(await itemIds(page)).toEqual(c.filtered);
    await chip(page, c.tag).click();
    await expect(items(page)).toHaveCount(c.all.length);
    expect(await itemIds(page)).toEqual(c.all);
  });
});
