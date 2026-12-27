// iPhone-only checks for the party map, run in Playwright's WebKit (Safari's engine). node iphone-extras.cjs <base url> <out dir>
// Not proven here: real iPhone touch, the real Safari toolbar, GPS, a slow phone network. Those stay with Stephen's phone check.
const { devices } = require('playwright'); const webkit = require('playwright')[process.env.PW_BROWSER || 'webkit'];
const fs = require('fs');
const BASE = process.argv[2] || 'http://localhost:8799/';
const OUT = process.argv[3] || '.';
fs.mkdirSync(OUT, { recursive: true });
const res = []; const rec = (n, ok, d) => { res.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, d === undefined ? '' : JSON.stringify(d).slice(0, 400)); };
(async () => {
  const b = await webkit.launch();
  for (const dev of ['iPhone SE', 'iPhone 13', 'iPhone 15 Pro Max', 'iPhone 13 landscape']) {
    const ctx = await b.newContext({ ...devices[dev] }); const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await p.goto(BASE); await p.waitForSelector('[data-testid="walk-go"]'); await p.waitForTimeout(2000);
    const tag = dev.replace(/ /g, '-');
    await p.screenshot({ path: `${OUT}/${tag}-home.png` });
    const lay = await p.evaluate(() => ({
      wide: document.documentElement.scrollWidth - innerWidth,
      small: [...document.querySelectorAll('input, select, textarea')].filter((el) => el.offsetParent && parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => (el.dataset.testid || el.id || el.name) + ' ' + getComputedStyle(el).fontSize),
      viewport: (document.querySelector('meta[name=viewport]') || {}).content || null,
      mapH: Math.round(document.getElementById('map').getBoundingClientRect().height),
      tiny: [...document.querySelectorAll('button, select, a, [role=button]')].filter((el) => { const r = el.getBoundingClientRect(); return el.offsetParent && r.width > 0 && (r.height < 32 || r.width < 32); }).map((el) => (el.dataset.testid || el.textContent.trim().slice(0, 20)) + ' ' + Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height)),
    }));
    rec(`${dev}: no sideways scrolling`, lay.wide <= 1, lay.wide);
    rec(`${dev}: text boxes at least 16px (else Safari zooms in when tapped)`, lay.small.length === 0, lay.small);
    rec(`${dev}: page has a phone viewport tag`, /width=device-width/.test(lay.viewport || ''), lay.viewport);
    rec(`${dev}: map has room (at least 200 px tall)`, lay.mapH >= 200, lay.mapH);
    console.log(`INFO ${dev}: controls under 32 px:`, JSON.stringify(lay.tiny).slice(0, 400));
    if (dev === 'iPhone 13') {
      // A typed route, then open the first place on it.
      await p.fill('[data-testid="walk-from"]', '5th Ave & 14th St'); await p.waitForTimeout(800);
      const fc = await p.$$('[data-testid="walk-from-choice"]'); if (fc.length) await fc[0].click();
      await p.fill('[data-testid="walk-to"]', 'Gramercy'); await p.waitForTimeout(800);
      const tc = await p.$$('[data-testid="walk-to-choice"]'); if (tc.length) await tc[0].click();
      await p.waitForTimeout(1000); await p.screenshot({ path: `${OUT}/${tag}-interests.png` });
      await p.click('[data-testid="walk-go"]'); await p.waitForTimeout(2500);
      const items = await p.$$('[data-testid="walk-item"]');
      rec('iPhone 13: typed route finds places', items.length > 0, { msg: await p.textContent('[data-testid="walk-message"]'), n: items.length });
      await p.screenshot({ path: `${OUT}/${tag}-route.png`, fullPage: true });
      if (items.length) {
        await items[0].tap().catch(() => items[0].click()); await p.waitForTimeout(1500);
        const card = await p.evaluate(() => { const c = document.querySelector('[data-testid="story-card"]'); const x = document.querySelector('[data-testid="story-card-close"]'); if (!c || !x) return null; const r = x.getBoundingClientRect(); const cr = c.getBoundingClientRect(); return { shown: getComputedStyle(c).display !== 'none' && cr.height > 0 && cr.top < innerHeight, closeInView: r.top >= 0 && r.bottom <= innerHeight && r.height > 0, closeH: Math.round(r.height) }; });
        rec('iPhone 13: tapping a place opens its card with Close in view', !!card && card.shown && card.closeInView, card);
        await p.screenshot({ path: `${OUT}/${tag}-card.png` });
        if (card) {
          await p.evaluate(() => { const c = document.querySelector('[data-testid="story-card"]'); c.scrollTop = c.scrollHeight; scrollTo(0, document.body.scrollHeight); }); await p.waitForTimeout(500);
          const still = await p.evaluate(() => { const r = document.querySelector('[data-testid="story-card-close"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
          rec('iPhone 13: Close still in view after scrolling the card', still, still);
          await p.screenshot({ path: `${OUT}/${tag}-card-scrolled.png` });
          await p.tap('[data-testid="story-card-close"]').catch(() => p.click('[data-testid="story-card-close"]')); await p.waitForTimeout(600);
          rec('iPhone 13: Close shuts the card', await p.evaluate(() => { const c = document.querySelector('[data-testid="story-card"]'); return !c || getComputedStyle(c).display === 'none' || c.hidden || c.getBoundingClientRect().height === 0 || c.getBoundingClientRect().top >= innerHeight; }));
        }
      }
    }
    rec(`${dev}: no page errors`, errs.length === 0, errs);
    await ctx.close();
  }
  await b.close();
  console.log(res.every(Boolean) ? 'ALL PASS' : 'SOME FAIL'); process.exit(res.every(Boolean) ? 0 : 1);
})();
