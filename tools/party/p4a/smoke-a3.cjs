const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], geolocation: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 }, permissions: ['geolocation'] });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('http://localhost:8799/');
  await p.waitForSelector('[data-testid="walk-go"]'); await p.waitForTimeout(800);
  const msg = () => p.textContent('[data-testid="walk-message"]');
  const items = () => p.$$eval('[data-testid="walk-list"] li', (l) => l.map((x) => x.textContent));
  async function run(name, fromFn, toFn) {
    await p.click('[data-testid="walk-show-all"]').catch(() => {});
    await fromFn(); await toFn();
    await p.click('[data-testid="walk-go"]');
    await p.waitForFunction(() => { const t = document.querySelector('[data-testid="walk-message"]').textContent; return t && t !== 'Making your route...'; }, null, { timeout: 15000 });
    if (await p.isVisible('[data-testid="walk-confirm"]')) { console.log(name, 'CONFIRM:', await msg()); await p.click('[data-testid="walk-confirm"]'); await p.waitForTimeout(500); }
    const li = await items();
    console.log(name, '|', await msg(), '|', li.length, 'rows |', li[0], '...', li[li.length - 1], '| line', !!(await p.$('[data-testid="walk-line"]')));
  }
  const type = (w, t) => async () => { await p.fill(`[data-testid="walk-${w}"]`, t); await p.waitForTimeout(400); };
  await run('address->corner', type('from', '350 5th Ave'), type('to', 'Broadway & W 4th St'));
  await run('place->address', async () => { await p.fill('[data-testid="walk-from"]', 'Union'); await p.waitForTimeout(500); console.log(' choices:', await p.$$eval('[data-testid="walk-from-choice"]', (l) => l.map((x) => x.textContent))); const c = await p.$('[data-testid="walk-from-choice"]'); if (c) await c.click(); }, type('to', '1 Union Sq W'));
  await run('locate->map', async () => { await p.click('[data-testid="walk-from-locate"]'); await p.waitForTimeout(500); console.log(' from status:', await p.textContent('[data-testid="walk-from-status"]')); },
    async () => { await p.click('[data-testid="walk-to-pick"]'); await p.waitForTimeout(1000); const box = await p.$('#map'); const bb = await box.boundingBox(); await p.mouse.click(bb.x + bb.width * 0.6, bb.y + bb.height * 0.4); await p.waitForTimeout(300); console.log(' to status:', await p.textContent('[data-testid="walk-to-status"]')); });
  await run('unknown number', type('from', '9999 Broadway'), type('to', 'Union Square'));
  await run('unlisted mid', type('from', '351 5th Ave'), type('to', 'Union Square'));
  console.log(' from choices:', await p.$$eval('[data-testid="walk-from-choice"]', (l) => l.map((x) => x.textContent)));
  await run('choices corner', type('from', 'Broadway & 10th'), type('to', '350 5th Ave'));
  console.log(' from choices:', await p.$$eval('[data-testid="walk-from-choice"]', (l) => l.map((x) => x.textContent)));
  await p.selectOption('[data-testid="era-picker"]', '1852'); await p.waitForTimeout(800);
  console.log('after year change: from=', await p.inputValue('[data-testid="walk-from"]'), 'to=', await p.inputValue('[data-testid="walk-to"]'), 'msg=', await msg(), 'url=', p.url());
  await run('1852 corner->corner', type('from', '5th Ave & 14th St'), type('to', 'Canal St & Broadway'));
  console.log('try-route present:', !!(await p.$('[data-testid="try-route"]')), 'storage:', await p.evaluate(() => localStorage.length + sessionStorage.length));
  await p.screenshot({ path: 'shot.png', fullPage: true });
  console.log('errors:', errs);
  await b.close();
})();
// A3 extra
(async () => {
  await new Promise((r) => setTimeout(r, 60000)); // runs after the A1 smoke above
  const { chromium, devices } = require('playwright');
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], geolocation: { latitude: 40.8080, longitude: -73.9453, accuracy: 20 }, permissions: ['geolocation'] });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto('http://localhost:8799/'); await p.waitForSelector('[data-testid="walk-go"]'); await p.waitForTimeout(800);
  console.log('A3 interests hidden before Go:', await p.isHidden('[data-testid="walk-interests"]'));
  for (const t of ['Wall St & Broadway', 'Trinity Church', '1 Bowling Green']) { await p.fill('[data-testid="walk-from"]', t); await p.waitForTimeout(900); await p.fill('[data-testid="walk-to"]', 'Union Square park'); await p.click('[data-testid="walk-go"]'); await p.waitForTimeout(1500); console.log('A3', t, '->', await p.textContent('[data-testid="walk-message"]')); }
  await p.click('[data-testid="walk-from-locate"]'); await p.waitForTimeout(800); console.log('A3 Harlem location status:', await p.textContent('[data-testid="walk-from-status"]'));
  await p.fill('[data-testid="walk-from"]', 'Broadway & W 4th St'); await p.fill('[data-testid="walk-to"]', 'W 42nd St & 5th Ave'); await p.click('[data-testid="walk-go"]'); await p.waitForTimeout(2500);
  const btns = await p.$$eval('[data-testid="walk-interest"]', (l) => l.map((x) => x.textContent));
  console.log('A3 route msg:', await p.textContent('[data-testid="walk-message"]'), '| interests:', btns.length, btns.slice(0, 4));
  if (btns.length) { const before = await p.getAttribute('[data-testid="walk-line"]', 'd'); await p.click('[data-testid="walk-interest"]'); await p.waitForTimeout(500);
    console.log('A3 after interest tap:', await p.textContent('[data-testid="walk-message"]'), '| rows', (await p.$$('[data-testid="walk-list"] li')).length, '| line same:', before === await p.getAttribute('[data-testid="walk-line"]', 'd'));
    await p.fill('[data-testid="walk-to"]', 'x'); await p.waitForTimeout(300); console.log('A3 after edit: interests hidden', await p.isHidden('[data-testid="walk-interests"]'), 'line', !!(await p.$('[data-testid="walk-line"]'))); }
  console.log('A3 errors:', errs); await b.close();
})();
