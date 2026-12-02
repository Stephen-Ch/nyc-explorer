import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Plan 61 step 4 (done-proof 6 fixed case): From and To that snap to the same street point get a message and no line.
const FIX = path.join(__dirname, '..', 'fixtures', 'walk');
const stories = JSON.parse(fs.readFileSync(path.join(FIX, 'stories-walk.fixture.json'), 'utf8'));
const jumel = stories.groups.find((g: { id: string }) => g.id === 'fx-jumel');
const irving = stories.groups.find((g: { id: string }) => g.id === 'fx-irving');
irving.lat = jumel.lat;
irving.lng = jumel.lng;
const STORIES = JSON.stringify(stories);
const GRAPH = fs.readFileSync(path.join(FIX, 'walk-graph.fixture.json'), 'utf8');

test('same street point: message, no line, no list', async ({ page }) => {
  await page.route('**/content/stories.v1.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: STORIES }));
  await page.route('**/content/walk-graph.v1.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: GRAPH }));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.locator('[data-testid="era-option"][data-era="1877"]').click();
  await page.getByTestId('walk-from').selectOption('fx-jumel');
  await page.getByTestId('walk-to').selectOption('fx-irving');
  await page.getByTestId('walk-go').click();
  await expect(page.getByTestId('walk-message')).toHaveText('These two places are at the same spot on the street map.');
  await expect(page.locator('[data-testid="walk-line"]')).toHaveCount(0);
  await expect(page.getByTestId('walk-item')).toHaveCount(0);
});
