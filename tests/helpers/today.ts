import type { Page } from '@playwright/test';

// Today, with its sample places and older controls, has its own address since the page opens on every point of interest.
export const TODAY = '/?today';
export const openToday = (page: Page, options?: Parameters<Page['goto']>[1]) => page.goto(TODAY, options);
