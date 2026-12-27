import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { POINTS_FILE, asPoints } from '../helpers/route-maker';
import { openToday } from '../helpers/today';

// Plan 41 step 4 (slice 1a): era picker, 1877 story pins and story card.
// Stories come from a fixture so the test does not depend on the real export.

const FIXTURE = asPoints(fs.readFileSync(
  path.join(__dirname, '..', 'fixtures', 'stories', 'stories-1877.fixture.json'),
  'utf8',
));

const stubStories = async (page: Page, status = 200) => {
  await page.route(POINTS_FILE, async (route) => {
    if (status === 200) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: FIXTURE });
    } else {
      await route.fulfill({ status, body: 'missing' });
    }
  });
};

const pin = (page: Page, id: string) => page.locator(`[data-testid="story-pin"][data-point-id="${id}"]`);
const card = (page: Page) => page.getByTestId('story-card');

test.describe('PLAN-41 slice 1a — points of interest and their card', () => {
  test('one dot per place and hides present-day pins (D1, D7)', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(3);
    await expect(page.locator('[data-testid="poi-marker"]')).toHaveCount(0);
    await expect(page.locator('.leaflet-marker-icon')).toHaveCount(0);
    await expect(pin(page, 'fixture-union-square')).toHaveAttribute('aria-label', /Union Square/);

    await pin(page, 'fixture-union-square').click();
    await expect(card(page)).toBeVisible();

    await openToday(page);
    await expect(page.locator('[data-testid="poi-marker"]').first()).toBeVisible();
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(0);
    expect(await page.locator('[data-testid="poi-marker"]').count()).toBeGreaterThan(0);
    await expect(card(page)).toBeHidden();
  });

  test('pin opens a card with every story at that point; Esc closes it (D3, D7)', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await pin(page, 'fixture-union-square').click();
    const c = card(page);
    await expect(c).toBeVisible();
    await expect(c).toHaveAttribute('role', 'dialog');
    await expect(c.getByTestId('story-card-title')).toHaveText('Union Square');

    const items = c.getByTestId('story-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0).getByTestId('story-hook')).toHaveText('A crowd filled the square for the fixture parade.');
    // Everything after the hook is closed until tapped.
    await expect(items.nth(0).getByTestId('story-panel')).toBeHidden();
    const more = items.nth(0).getByTestId('story-more');
    await expect(more).toHaveText('Learn more ›');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(items.nth(0).getByTestId('story-panel')).toBeVisible();
    await expect(items.nth(1).getByTestId('story-panel')).toBeHidden();
    await expect(items.nth(0).getByTestId('story-text')).toHaveText('Fixture text one. It is plain text.');
    await expect(items.nth(0).getByTestId('story-source')).toHaveText('The Sun (New York), 1877-05-01, page 2');
    // No text: the button says what is behind it, the source.
    await expect(items.nth(1).getByTestId('story-more')).toHaveText('Source ›');
    await expect(items.nth(1).getByTestId('story-text')).toHaveCount(0);
    await expect(items.nth(1).getByTestId('story-link')).toHaveCount(0);

    await expect(c.getByTestId('story-attribution')).toContainText('OpenStreetMap');

    await page.keyboard.press('Escape');
    await expect(c).toBeHidden();
    await expect(pin(page, 'fixture-union-square')).toBeFocused();
  });

  test('approx. label shows only on approximate points (D4)', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await pin(page, 'fixture-academy-of-music').click();
    await expect(card(page).getByTestId('story-approx')).toHaveText('approx.');
    await page.keyboard.press('Escape');

    await pin(page, 'fixture-union-square').click();
    await expect(card(page).getByTestId('story-approx')).toHaveCount(0);
  });

  test('keyboard: Tab reaches pins, Enter opens the card, focus moves into it, live region announces', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(3);
    await page.getByTestId('filter-open').focus();
    let reached = false;
    for (let i = 0; i < 60 && !reached; i += 1) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'story-pin');
    }
    expect(reached).toBe(true);

    await pin(page, 'fixture-union-square').focus();
    await page.keyboard.press('Enter');
    await expect(card(page)).toBeVisible();
    await expect(page.getByTestId('story-card-close')).toBeFocused();
    await expect(page.getByTestId('story-status')).toHaveAttribute('aria-live', 'polite');
    await expect(page.getByTestId('story-status')).toHaveText('Showing 2 points of interest at Union Square');

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focusedInCard = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="story-card"]'));
    expect(focusedInCard).toBe(true);
  });

  test('safety: story content is plain text, never HTML; unsafe links are not rendered', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    await pin(page, 'fixture-academy-of-music').click();
    const c = card(page);
    await expect(c.getByTestId('story-hook')).toHaveText('Bold <b>claim</b> <img src=x onerror="window.__storyXss=1">');
    await expect(c.getByTestId('story-text')).toContainText('<script>');
    await expect(c.locator('b, img, script')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await pin(page, 'fixture-tiffany').click();
    await expect(card(page).getByTestId('story-link')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await pin(page, 'fixture-union-square').click();
    const link = card(page).getByTestId('story-link');
    await expect(link).toHaveAttribute('href', 'https://www.loc.gov/resource/fixture-1/');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);

    // Story pins never use Leaflet popups or HTML tooltips.
    await expect(page.locator('.leaflet-popup')).toHaveCount(0);
    await expect(page.locator('.leaflet-tooltip *')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__storyXss)).toBeUndefined();
  });

  test('missing points file shows its own message; present-day map still works', async ({ page }) => {
    await stubStories(page, 404);
    await openToday(page);
    await page.waitForLoadState('networkidle');

    expect(await page.locator('[data-testid="poi-marker"]').count()).toBeGreaterThan(0);
    expect(await page.locator('[data-testid="poi-item"]').count()).toBeGreaterThan(0);
    await expect(page.getByTestId('poi-error')).toHaveText('');

    await page.goto('/');
    await expect(page.getByTestId('stories-error')).toHaveText('Points of interest could not load. Check your signal. Try again');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(0);
  });

  test('a failed POI file does not stop 1877 stories or wipe the page', async ({ page }) => {
    await stubStories(page);
    await page.route('**/content/poi.v1.json', (route) => route.fulfill({ status: 500, body: 'server error' }));
    await openToday(page);
    await page.waitForLoadState('networkidle');

    await expect(page.getByTestId('poi-error')).toContainText('Unable to load POIs.');
    await page.goto('/');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(3);
  });

  test('unreadable POI JSON shows the POI error instead of replacing the page', async ({ page }) => {
    await stubStories(page);
    await page.route('**/content/poi.v1.json', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{not json' }),
    );
    await openToday(page);
    await page.waitForLoadState('networkidle');

    await expect(page.getByTestId('route-find')).toBeVisible();
    await expect(page.getByTestId('poi-error')).toBeVisible();
    await expect(page.getByTestId('poi-error')).toContainText('Unable to load POIs.');
    await expect(page.locator('body')).not.toHaveText('Failed to load POIs');
  });
});

test.describe('PLAN-41 slice 1a — review fixes', () => {

  test('panning the map keeps the pin, so Esc returns focus to it', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const before = await pin(page, 'fixture-union-square').elementHandle();
    await pin(page, 'fixture-union-square').click();
    await expect(card(page)).toBeVisible();
    await page.evaluate(() => (window as any).__nycMap.panBy([40, 0], { animate: false }));
    const same = await page.evaluate((el) => el?.isConnected === true, before);
    expect(same).toBe(true);
    await page.keyboard.press('Escape');
    await expect(pin(page, 'fixture-union-square')).toBeFocused();
  });

  test('phone width: card sits at the bottom, at most 72% of the screen high', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await pin(page, 'fixture-union-square').dispatchEvent('click');

    const box = await card(page).boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box!.y + box!.height)).toBe(844);
    expect(box!.height).toBeLessThanOrEqual(844 * 0.72 + 1);
    expect(box!.width).toBeGreaterThanOrEqual(389);
  });

  test('opening cards adds no stylesheet (card styles are in site.css)', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    for (const id of ['fixture-union-square', 'fixture-academy-of-music', 'fixture-tiffany']) {
      await pin(page, id).click();
      await page.keyboard.press('Escape');
    }
    const styles = await page.evaluate(
      () => Array.from(document.querySelectorAll('style')).filter((s) => (s.textContent || '').includes('story-card')).length,
    );
    expect(styles).toBe(0);
  });

  test('focus trap: Shift+Tab from outside the open card lands inside it', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await pin(page, 'fixture-union-square').click();
    await page.locator('#map').focus();
    await page.keyboard.press('Shift+Tab');
    const inCard = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="story-card"]'));
    expect(inCard).toBe(true);
  });

  test('keyboard focus on a story pin shows an outline', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await pin(page, 'fixture-union-square').focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const style = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
    expect(style).toBe('solid');
  });

  test('present-day POI markers keep their name popups', async ({ page }) => {
    await openToday(page);
    await page.waitForLoadState('networkidle');
    const result = await page.evaluate(() => {
      let markers = 0;
      let withPopup = 0;
      (window as any).__nycMap.eachLayer((layer: any) => {
        if (layer.getLatLng) {
          markers += 1;
          if (layer.getPopup && layer.getPopup()) withPopup += 1;
        }
      });
      return { markers, withPopup };
    });
    expect(result.markers).toBeGreaterThan(0);
    expect(result.withPopup).toBe(result.markers);
  });

  test('clicking the visible pin picture opens its card (Stephen look, Nov 16)', async ({ page }) => {
    await stubStories(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(3);

    const icons = page.locator('[data-testid="story-pin"] span');
    await page.locator('#map').scrollIntoViewIfNeeded();
    for (let i = 0; i < 3; i += 1) {
      const box = await icons.nth(i).boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(card(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(card(page)).toBeHidden();
    }
  });

  test('real places: clicking any visible dot opens that dot\'s own card', async ({ page }) => {
    const real = asPoints(fs.readFileSync(path.join(__dirname, '..', '..', 'content', 'stories.v1.json'), 'utf8'));
    await page.route(POINTS_FILE, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: real }));
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const pins = page.locator('[data-testid="story-pin"]');
    await expect(pins).not.toHaveCount(0);
    const count = await pins.count();
    const names: string[] = [];
    for (let i = 0; i < count; i += 1) names.push((await pins.nth(i).getAttribute('aria-label'))!.split(',')[0]);

    await page.locator('#map').scrollIntoViewIfNeeded();
    const wrong: string[] = [];
    const icons = page.locator('[data-testid="story-pin"] span');
    for (let i = 0; i < count; i += 1) {
      // Bring the pin inside the map first: a pin past the map's edge is not visible and must not take taps.
      await page.evaluate((k) => {
        const map = (window as any).__nycMap;
        const m = map.getContainer().getBoundingClientRect();
        const r = document.querySelectorAll('[data-testid="story-pin"]')[k].getBoundingClientRect();
        map.panBy([0, r.top + r.height / 2 - (m.top + m.height / 2)], { animate: false });
      }, i);
      const b = (await icons.nth(i).boundingBox())!;
      const x = b.x + b.width / 2;
      const y = b.y + b.height / 2;
      // The pin drawn on top at this spot is the one the walker sees.
      const topIdx = await page.evaluate(([px, py]) => {
        const top = document.elementsFromPoint(px, py).find((e) => e.matches('[data-testid="story-pin"] span'))!.parentElement!;
        return Array.from(document.querySelectorAll('[data-testid="story-pin"]')).indexOf(top);
      }, [x, y]);
      await page.mouse.click(x, y);
      const title = await page.getByTestId('story-card-title').textContent({ timeout: 2000 }).catch(() => 'none');
      if (title !== names[topIdx]) wrong.push(`${names[topIdx]} -> ${title}`);
      await page.keyboard.press('Escape');
    }
    expect(wrong).toEqual([]);
  });
});


test('a tap just beside a dot opens it; further off it does not', async ({ page }) => {
  await stubStories(page);
  await page.goto('/');
  const at = (await pin(page, 'fixture-tiffany').boundingBox())!;
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.mouse.click(x - 30, y - 30);
  await expect(card(page)).toHaveCount(0);
  await page.mouse.click(x - 14, y - 14);
  await expect(card(page).getByTestId('story-card-title')).toHaveText('Tiffany & Co.');
});
