import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { STORIES, chip, go, items, json, line, message, open1877, pickEra, walk } from '../helpers/route-maker';

// From and To like a maps app: typed address, corner or well-known name, a tap on the map, a pin, My location.
// These use the app's real street map, corners and addresses; only the points of interest are the fixture's.
const open = async (page: Page) => {
  await page.route('**/content/stories.v1.json', (route) => route.fulfill(json(STORIES)));
  await page.goto('/');
  await pickEra(page, '1877');
  await expect(page.locator('[data-testid="story-pin"]')).toHaveCount(12);
};
// A tap this far from the middle of the map.
const tapMap = async (page: Page, dx: number, dy: number) => {
  const map = page.locator('#map');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 + dx, y: box.height / 2 + dy } });
};
const status = (page: Page, which: string) => page.getByTestId(`walk-${which}-status`);

test('typed corner and typed address, with suggestions; nothing typed leaves the page', async ({ page }) => {
  await open(page);
  const sent: string[] = [];
  page.on('request', (r) => sent.push(`${decodeURIComponent(r.url())} ${r.postData() ?? ''}`));
  await page.getByTestId('walk-from').fill('5th ave and 14th st');
  await page.getByTestId('walk-from-choice').first().click();
  await expect(status(page, 'from')).toHaveText(/^Using: 5th Ave & [EW] 14th St$/);
  await page.getByTestId('walk-to').fill('200 5th ave');
  await page.getByTestId('walk-to-choice').first().click();
  await expect(status(page, 'to')).toHaveText('Using: 200 5th Ave');
  await go(page);
  await expect(line(page)).toHaveCount(1);
  expect(sent.filter((u) => /14th|200 5th|200\+5th/i.test(u))).toEqual([]);
});

test('well-known names work anywhere in Manhattan, and say which corner is used', async ({ page }) => {
  await open(page);
  await walk(page, 'The Flatiron', 'Times Square');
  await expect(line(page)).toHaveCount(1);
  await expect(status(page, 'from')).toHaveText('Using: Flatiron Building (5th Ave & E 23rd St)');
  await expect(status(page, 'to')).toHaveText('Using: Times Square (7th Ave & W 44th St)');
});

test('an ending that fits several places asks which one', async ({ page }) => {
  await open(page);
  await walk(page, 'Union Square', '100 14th st');
  await expect(message(page)).toHaveText('Pick one of the choices for To.');
  await expect(line(page)).toHaveCount(0);
  await page.getByTestId('walk-to-choice').first().click();
  await go(page);
  await expect(line(page)).toHaveCount(1);
});

test('Pick on map: a tap sets the point, a pin sets that place without opening its card', async ({ page }) => {
  await open1877(page);
  await page.getByTestId('walk-from-pick').click();
  await expect(page.locator('#pick-hint')).toHaveText('Tap the map or a pin to set your start.');
  await page.locator('[data-testid="story-pin"][data-point-id="fx-astor"]').click();
  await expect(status(page, 'from')).toHaveText('Using: Astor Hall');
  await expect(page.getByTestId('story-card')).toHaveCount(0);
  await expect(page.locator('#pick-hint')).toHaveCount(0);
  await expect(page.locator('#map path[stroke]')).toHaveCount(1); // the start shows on the map

  await page.getByTestId('walk-to-pick').click();
  await tapMap(page, 12, 5);
  await expect(status(page, 'to')).toHaveText('Using: Picked on map');
  await expect(page.getByTestId('walk-interest-note')).not.toHaveText('Loading...');
  await go(page);
  await expect(line(page)).toHaveCount(1);
  // Not picking any more: a pin opens its card again.
  await page.locator('[data-testid="story-pin"][data-point-id="fx-astor"]').dispatchEvent('click');
  await expect(page.getByTestId('story-card')).toBeVisible();
});

test('a tap outside Manhattan is refused in plain words', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as any).__nycMap.setView([40.7300, -73.9400], 15, { animate: false })); // Brooklyn
  await page.getByTestId('walk-from-pick').click();
  await tapMap(page, 0, 0);
  await expect(status(page, 'from')).toHaveText('That spot is outside Manhattan. Pick one on the island.');
  await expect(status(page, 'from')).toHaveClass(/end-problem/);
  await expect(page.getByTestId('walk-from')).toHaveValue('');
  await expect(page.locator('#map path[stroke]')).toHaveCount(0);
});

test.describe('My location', () => {
  test.use({ permissions: ['geolocation'], geolocation: { latitude: 40.7484, longitude: -73.9857, accuracy: 20 } });

  test('is used anywhere in Manhattan', async ({ page }) => {
    await open(page);
    await page.getByTestId('walk-from-locate').click();
    await expect(status(page, 'from')).toHaveText('Using: My location');
    await page.getByTestId('walk-to').fill('Union Square');
    await go(page);
    await expect(line(page)).toHaveCount(1);
  });

  test('outside Manhattan says so', async ({ page, context }) => {
    await context.setGeolocation({ latitude: 40.69, longitude: -73.95, accuracy: 20 });
    await open(page);
    await page.getByTestId('walk-from-locate').click();
    await expect(status(page, 'from')).toHaveText("You're outside Manhattan right now. Type a place, or Pick on map.");
  });

  test('an answer that comes after going back to Today is dropped', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (ok) => {
        (window as any).__answer = () => ok({ coords: { latitude: 40.7359, longitude: -73.9906, accuracy: 10 } } as GeolocationPosition);
      };
    });
    await open(page);
    await page.getByTestId('walk-from-locate').click();
    await expect(status(page, 'from')).toHaveText('Finding your location...');
    await pickEra(page, 'today');
    await page.evaluate(() => (window as any).__answer());
    await page.waitForTimeout(300);
    await expect(page.locator('#map path[stroke]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test('the interests offered are the ones on the route between the current ends', async ({ page }) => {
  await page.goto('/');
  await pickEra(page, '1877');
  await expect(page.getByTestId('walk-interest-note')).toHaveText('Set From and To to see the interests on that route.');
  await page.getByTestId('walk-from').fill('Washington Square');
  await page.getByTestId('walk-to').fill('Flatiron');
  await expect(chip(page, 'religion')).toBeVisible();
  await page.getByTestId('walk-to').fill('');
  await expect(page.getByTestId('walk-interest')).toHaveCount(0);
  await expect(items(page)).toHaveCount(0);
});

test('phone size: the page is never wider than the screen, with a route drawn', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open1877(page);
  await walk(page, 'Hudson Hotel', 'Knickerbocker');
  await expect(items(page)).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('a point 50 to 150 m from any street asks before starting from the street', async ({ page }) => {
  await open(page);
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: 40.770, longitude: -73.970, accuracy: 10 }); // a lawn in Central Park, 86 m from a path
  await page.getByTestId('walk-from-locate').click();
  await expect(status(page, 'from')).toHaveText('Using: My location');
  await page.getByTestId('walk-to').fill('Columbus Circle');
  await go(page);
  await expect(message(page)).toHaveText(/^From is \d+ m from the nearest street\. Start from the street point shown\?$/);
  await expect(line(page)).toHaveCount(0);
  await page.getByTestId('walk-confirm').click();
  await expect(line(page)).toHaveCount(1);
});

test('Cancel picking, and typing in the other box, both end picking and its message', async ({ page }) => {
  await open(page);
  const pick = page.getByTestId('walk-from-pick');
  await pick.click();
  await expect(pick).toHaveText('Cancel picking');
  await pick.click();
  await expect(pick).toHaveText('Pick on map');
  await expect(page.locator('#pick-hint')).toHaveCount(0);
  await pick.click();
  await page.getByTestId('walk-to').fill('Union Square');
  await expect(status(page, 'from')).toHaveText('');
  await expect(pick).toHaveText('Pick on map');
});

test('names: a word from inside, any apostrophe; what cannot be placed says so under its own box', async ({ page }) => {
  await page.goto('/');
  await pickEra(page, '1877');
  const from = page.getByTestId('walk-from');
  for (const typed of ['macys', "Macy's", 'Macy\u2019s']) {
    await from.fill(typed);
    await expect(page.getByTestId('walk-from-choice').first()).toContainText('Macy');
  }
  await from.fill('zzzzzz');
  await page.waitForTimeout(400);
  await expect(status(page, 'from')).toHaveText(''); // not while still typing
  await page.getByTestId('walk-to').focus();
  await expect(status(page, 'from')).toHaveText(/^We couldn't place that\./);
});

test('a number that is not listed: the nearest ones, taking turns between the streets that fit', async ({ page }) => {
  await open(page);
  await page.getByTestId('walk-from').fill('8 park');
  const choices = page.getByTestId('walk-from-choice');
  await expect(choices.first()).toBeVisible();
  const streets = (await choices.allTextContents()).map((t) => t.replace(/^\S+ /, ''));
  expect(new Set(streets).size).toBeGreaterThan(2);
  expect(new Set(streets.slice(0, 3)).size).toBe(3);
});

test('Return takes the first suggestion, then makes the route', async ({ page }) => {
  await open1877(page);
  await page.getByTestId('walk-from').fill('Astor');
  await expect(page.getByTestId('walk-from-choice')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(status(page, 'from')).toHaveText('Using: Astor Hall');
  await page.getByTestId('walk-to').fill('Bowery');
  await expect(page.getByTestId('walk-to-choice')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(status(page, 'to')).toHaveText('Using: Bowery Bank');
  await page.keyboard.press('Enter');
  await expect(items(page)).toHaveCount(7);
});

test('a route that passes nothing keeps every pin, to show where the places are', async ({ page }) => {
  await open(page);
  await walk(page, 'Trinity Church', 'City Hall');
  await expect(line(page)).toHaveCount(1);
  await expect(message(page)).toHaveText('No points of interest on this route yet. The pins show where they are.');
  await expect(page.locator('[data-testid="story-pin"]:not([hidden])')).toHaveCount(12);
});

test('a location that arrives while a card is being read leaves the card and its text alone', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (ok) => {
      (window as any).__answer = () => ok({ coords: { latitude: 40.7359, longitude: -73.9906, accuracy: 10 } } as GeolocationPosition);
    };
  });
  await open(page);
  await page.getByTestId('walk-from-locate').click();
  await page.locator('[data-testid="story-pin"][data-point-id="fx-cooper"]').dispatchEvent('click');
  await page.getByTestId('story-more').first().click();
  await page.getByRole('button', { name: /Look into something else/ }).click();
  await page.getByTestId('curious-own').first().fill('half typed');
  await page.evaluate(() => (window as any).__answer());
  await expect(status(page, 'from')).toHaveText('Using: My location');
  await expect(page.getByTestId('curious-own').first()).toHaveValue('half typed');
  await expect(page.getByTestId('curious-own').first()).toBeFocused();
});

test('a drag that starts on a pin moves the map and opens no card; a tap still opens it', async ({ page }) => {
  await open(page);
  await page.locator('#map').scrollIntoViewIfNeeded();
  const pin = page.locator('[data-testid="story-pin"][data-point-id="fx-jumel"]');
  const at = (await pin.boundingBox())!;
  await page.mouse.move(at.x + 12, at.y + 12);
  await page.mouse.down();
  await page.mouse.move(at.x + 52, at.y + 42, { steps: 4 });
  await page.waitForTimeout(150); // no throw at the end
  await page.mouse.up();
  await expect.poll(async () => Math.round((await pin.boundingBox())!.x - at.x)).toBe(40);
  await expect(page.getByTestId('story-card')).toHaveCount(0);
  await page.mouse.click(at.x + 52, at.y + 42);
  await expect(page.getByTestId('story-card')).toBeVisible();
});
