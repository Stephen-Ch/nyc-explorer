const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  await p.goto('http://localhost:8799/');
  for (const y of ['1877','1852','1902']) {
    await p.selectOption('[data-testid="era-picker"]', y);
    await p.waitForTimeout(1500);
    const g = await p.evaluate(() => window.__nycGetStoryGroups().map(g => [g.id, g.name, g.lat, g.lng, (g.interests||[]).join('/')]));
    console.log(y, g.length); g.slice(0, 200).forEach(x => console.log('  ', JSON.stringify(x)));
    console.log(await p.$$eval('[data-testid="walk-interest"]', l => l.map(x => x.dataset.tag + ':' + x.textContent)));
  }
  await b.close();
})();
