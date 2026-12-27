import { test, expect } from '@playwright/test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { openToday } from '../helpers/today';

// Party port, foundations: page head, Leaflet served by the app, credits page, and the files the route maker reads.
const ROOT = path.join(__dirname, '..', '..');

test('page head: doctype, phone width, new name, nothing loaded from an outside script host', async ({ request }) => {
  for (const url of ['/', '/__view-home']) {
    const html = await (await request.get(url)).text();
    expect(html.trimStart().startsWith('<!DOCTYPE html>'), url).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(html).toContain('<title>New York City Explorer</title>');
    expect(html).toContain('<meta property="og:title" content="New York City Explorer">'); // link previews
    expect(html).toContain('<h1>New York City Explorer</h1>');
    expect(html).not.toContain('unpkg.com');
    expect([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1])).toEqual([]);
  }
});

test('Leaflet comes from the app, with its pin pictures and licence', async ({ page, request }) => {
  const outside: string[] = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).host;
    if (host !== '127.0.0.1:5000' && !host.endsWith('tile.openstreetmap.org')) outside.push(r.url());
  });
  await openToday(page);
  await expect(page.locator('.leaflet-marker-icon').first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { L: { version: string } }).L.version)).toBe('1.9.4');
  expect(await page.locator('.leaflet-marker-icon').first().getAttribute('src')).toContain('/vendor/leaflet/images/marker-icon');
  expect(await page.locator('.leaflet-marker-icon').first().evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(outside).toEqual([]);
  expect((await request.get('/vendor/leaflet/LICENSE.txt')).status()).toBe(200);
});

test('credits page opens from the map and goes back', async ({ page }) => {
  await openToday(page);
  await page.getByRole('link', { name: 'Credits and sources' }).click();
  await expect(page.getByRole('heading', { name: 'Credits and sources' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the map' }).click();
  await expect(page.locator('#map')).toBeVisible();
});

for (const name of ['corners.v1.json', 'addresses.v1.json', 'manhattan-outline.json']) {
  test(`content/${name} is served as committed, and its .gz is not stale`, async ({ request }) => {
    const plain = fs.readFileSync(path.join(ROOT, 'content', name));
    expect(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'content', `${name}.gz`))).equals(plain)).toBe(true);
    const zipped = await request.get(`/content/${name}`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(zipped.status()).toBe(200);
    expect(zipped.headers()['content-encoding']).toBe('gzip');
    expect((await zipped.body()).equals(plain)).toBe(true); // Playwright unzips it
    const raw = await request.get(`/content/${name}`, { headers: { 'Accept-Encoding': 'identity' } });
    expect(raw.headers()['content-encoding']).toBeUndefined();
    expect((await raw.body()).equals(plain)).toBe(true);
  });
}

test('Today is no wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openToday(page);
  await expect(page.getByTestId('poi-item').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
