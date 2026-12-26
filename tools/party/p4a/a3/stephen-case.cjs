// A3.1 named case: Stephen's report (1852, map taps E 12th St between 3rd and 4th Ave -> E 19th St & Park Ave S).
const { devices } = require('playwright'); const chromium = require('playwright')[process.env.PW_BROWSER || 'chromium']; // PW_BROWSER=webkit for Safari's engine
const BASE = process.argv[2] || 'http://localhost:8799/';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(BASE); await p.waitForSelector('[data-testid="walk-go"]');
  await p.selectOption('[data-testid="era-picker"]', '1852'); await p.waitForTimeout(1500);
  const tap = async (which, lat, lng) => {
    await p.click(`[data-testid="walk-${which}-pick"]`); await p.waitForTimeout(1000);
    await p.evaluate(([la, ln]) => window.__nycMap.setView([la, ln], 16, { animate: false }), [lat, lng]); await p.waitForTimeout(300);
    const pt = await p.evaluate(([la, ln]) => { const q = window.__nycMap.latLngToContainerPoint([la, ln]); const r = document.getElementById('map').getBoundingClientRect(); return [r.left + q.x, r.top + q.y]; }, [lat, lng]);
    await p.mouse.click(pt[0], pt[1]); await p.waitForTimeout(1200);
  };
  const note = () => p.textContent('[data-testid="walk-interest-note"]');
  const btns = () => p.$$eval('[data-testid="walk-interest"]', (l) => l.map((x) => x.textContent + (x.getAttribute('aria-pressed') === 'true' ? ' [on]' : '')));
  console.log('start note:', await note());
  await tap('from', 40.7325, -73.9895);
  console.log('after From tap:', await note(), await btns());
  await tap('to', 40.73773, -73.98816);
  const inView = await p.evaluate(() => { const r = document.querySelector('[data-testid="walk-interests"]').getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; });
  console.log('after To tap: note', JSON.stringify(await note()), 'buttons', await btns(), 'box in view', inView, 'line before Go', !!(await p.$('[data-testid="walk-line"]')));
  const first = await p.$('[data-testid="walk-interest"]');
  if (first) { await first.click(); console.log('picked:', await btns()); }
  await p.click('[data-testid="walk-go"]'); await p.waitForTimeout(2500);
  console.log('after Go:', await p.textContent('[data-testid="walk-message"]'), await p.$$eval('[data-testid="walk-list"] li', (l) => l.map((x) => x.textContent)), 'buttons', await btns());
  await p.click('[data-testid="walk-show-all"]'); await p.waitForTimeout(300);
  console.log('after Clear route: buttons', await btns());
  await p.selectOption('[data-testid="era-picker"]', '1877'); await p.waitForTimeout(2500);
  console.log('after year 1877:', JSON.stringify(await note()), await btns());
  console.log('errors', errs); await b.close();
})();
