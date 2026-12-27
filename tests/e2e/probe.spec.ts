import { test, expect } from '@playwright/test';
import { openToday } from '../helpers/today';

test('smoke: home page title contains New York City Explorer', async ({ page }) => {
  try {
    await openToday(page, { timeout: 5000 });
    await expect(page).toHaveTitle(/New York City Explorer/, { timeout: 3000 });
  } catch (error) {
    const err = error as Error;
    if (err.message.includes('net::ERR') || err.message.includes('NS_ERROR')) {
      throw new Error('Server not reachable');
    }
    throw error;
  }
});
