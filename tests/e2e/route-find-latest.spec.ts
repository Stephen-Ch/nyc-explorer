import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openToday } from '../helpers/today';

// Full-site panel plan 3: item 3 (Find Route uses what is in From and To, and only the newest Find).

const PROMPT = 'Select both From and To to see steps.';

// a search box that knows two places, and a route maker whose first answer can be held back
const open = async (page: Page) => {
  await page.addInitScript(() => {
    const w = window as any;
    const places = [
      { id: 'p1', label: 'Penn Station', lat: 40.7506, lng: -73.9935, kind: 'place' },
      { id: 'p2', label: 'Bryant Park', lat: 40.7536, lng: -73.9832, kind: 'place' },
    ];
    w.App = w.App || {};
    w.App.adapters = w.App.adapters || {};
    w.App.adapters.geo = {
      search: async (q: string) => places.filter((p) => p.label.toLowerCase().includes(q.toLowerCase())),
      reverse: async () => places[0],
    };
    w.__held = [];
    w.__hold = false;
    w.App.adapters.route = {
      path: async (from: any, to: any) => {
        const answer = [from, to];
        if (w.__hold) await new Promise((resolve) => w.__held.push(resolve));
        return answer;
      },
    };
  });
  await openToday(page);
  await page.waitForLoadState('networkidle');
};

const pick = async (page: Page, box: 'from' | 'to', text: string) => {
  await page.getByTestId(`geo-${box}`).fill(text);
  await page.getByTestId('ta-option').first().click();
};
const pickTrip = async (page: Page) => {
  await pick(page, 'from', 'Penn');
  await pick(page, 'to', 'Bryant');
};
const find = (page: Page) => page.getByTestId('route-find').click();
const dots = (page: Page) => page.locator('[data-testid="route-node"], [data-testid="route-node-active"]');
const line = (page: Page) => page.locator('[data-testid="route-path"] polyline');

const typeSecondTrip = async (page: Page) => {
  await page.getByTestId('route-from').fill('Flatiron Building');
  await page.getByTestId('route-to').fill('Union Square Park');
};
const expectSecondTrip = async (page: Page) => {
  await expect(page.getByTestId('route-msg')).toHaveText(/^Route: \d+ steps from Flatiron Building to Union Square Park\.$/);
  const steps = page.locator('#route-steps li');
  await expect(steps.first()).toContainText('Flatiron Building');
  await expect(steps.last()).toContainText('Union Square Park');
  await expect(dots(page)).toHaveCount(await steps.count());
  const params = new URL(page.url()).searchParams;
  expect(params.get('from')).toBeTruthy();
  expect(params.get('to')).toBeTruthy();
  expect(params.has('gfrom')).toBe(false);
};

test.describe('Panel plan 3 — Find Route uses the newest From and To', () => {
  test('a trip typed after a search-box trip is the one that shows', async ({ page }) => {
    await open(page);
    await pickTrip(page);
    await find(page);
    await expect(page.getByTestId('route-msg')).toHaveText('Route ready.');
    await expect(dots(page)).toHaveCount(2);

    await typeSecondTrip(page);
    await expect(page.getByTestId('geo-from')).toHaveValue('');
    await expect(page.getByTestId('geo-to')).toHaveValue('');
    await find(page);
    await expectSecondTrip(page);
  });

  test('typing over only To asks for both ends: no line, no steps, Share off, address kept', async ({ page }) => {
    await open(page);
    await pickTrip(page);
    await find(page);
    await expect(page.getByTestId('route-msg')).toHaveText('Route ready.');
    const url = page.url();

    await page.getByTestId('route-to').fill('Union Square Park');
    await find(page);
    await expect(page.getByTestId('route-msg')).toHaveText(PROMPT);
    await expect(page.getByTestId('route-path')).toHaveCount(0);
    await expect(page.locator('#route-steps li')).toHaveCount(0);
    await expect(page.getByTestId('share-link')).toBeDisabled();
    expect(page.url()).toBe(url);
  });

  test('typing in From closes an open From suggestion list', async ({ page }) => {
    await open(page);
    await page.getByTestId('geo-from').fill('Penn');
    await expect(page.getByTestId('ta-option')).toHaveCount(1);
    await page.getByTestId('route-from').pressSequentially('Fl');
    await expect(page.getByTestId('ta-option')).toHaveCount(0);
    await expect(page.getByTestId('route-from')).toHaveValue('Fl');
  });

  test('typing in From and To drops a suggestion search that is still on its way', async ({ page }) => {
    await open(page);
    for (const box of ['from', 'to'] as const) {
      // typed together, inside the search box's wait, and again with a slow answer
      for (const slow of [false, true]) {
        await page.evaluate((isSlow) => {
          const geo = (window as any).App.adapters.geo;
          (window as any).__fast = (window as any).__fast || geo.search;
          (window as any).__searches = 0;
          geo.search = async (q: string) => {
            (window as any).__searches += 1;
            if (isSlow) await new Promise((r) => setTimeout(r, 500));
            return (window as any).__fast(q);
          };
        }, slow);
        await page.getByTestId(`geo-${box}`).fill('Penn');
        if (slow) await page.waitForFunction(() => (window as any).__searches === 1);
        await page.getByTestId(`route-${box}`).fill('Flatiron Building');
        await page.waitForTimeout(900);
        await expect(page.getByTestId('ta-option')).toHaveCount(0);
        await expect(page.getByTestId('geo-status')).toHaveText('');
        await expect(page.getByTestId(`geo-${box}`)).toHaveValue('');
      }
    }
  });

  test('editing any of the four boxes drops an answer that is still on its way', async ({ page }) => {
    for (const box of ['route-from', 'route-to', 'geo-from', 'geo-to']) {
      await open(page);
      await pickTrip(page);
      await page.evaluate(() => { (window as any).__hold = true; });
      await find(page);
      await page.waitForFunction(() => (window as any).__held.length === 1);
      const url = page.url();
      await page.getByTestId(box).fill('Un');
      await page.evaluate(async () => {
        (window as any).__held.forEach((go: () => void) => go());
        await new Promise((r) => setTimeout(r, 200));
      });
      await expect(line(page)).toHaveCount(0);
      expect(page.url()).toBe(url);
    }
  });

  test('Back to the empty page drops an answer that is still on its way', async ({ page }) => {
    await open(page);
    await pickTrip(page);
    await find(page);
    await expect(line(page)).toHaveCount(1);
    await page.evaluate(() => { (window as any).__hold = true; });
    await find(page);
    await page.waitForFunction(() => (window as any).__held.length === 1);
    await page.goBack();
    await expect(page.getByTestId('route-msg')).toHaveText(PROMPT);
    const url = page.url();
    await page.evaluate(async () => {
      (window as any).__held.forEach((go: () => void) => go());
      await new Promise((r) => setTimeout(r, 200));
    });
    await expect(page.getByTestId('route-msg')).toHaveText(PROMPT);
    await expect(line(page)).toHaveCount(0);
    expect(page.url()).toBe(url);
  });

  test('a slow answer to an older Find is dropped', async ({ page }) => {
    await open(page);
    await pickTrip(page);
    await page.evaluate(() => { (window as any).__hold = true; });
    await find(page);
    await page.waitForFunction(() => (window as any).__held.length === 1);

    await typeSecondTrip(page);
    await find(page);
    await expectSecondTrip(page);
    const url = page.url();
    await page.evaluate(async () => {
      (window as any).__held.forEach((go: () => void) => go());
      await new Promise((r) => setTimeout(r, 200));
    });
    await expectSecondTrip(page);
    expect(page.url()).toBe(url);
  });
});
