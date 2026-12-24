// A9 proofs: map lock (drag/zoom/rotate), grey mask pixels, friendly messages. node a9.cjs <base>
const { devices } = require('playwright'); const chromium = require('playwright')[process.env.PW_BROWSER || 'chromium']; // PW_BROWSER=webkit for Safari's engine
const BASE = process.argv[2] || 'http://localhost:8799/';
const res = []; const rec = (n, ok, d) => { res.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, d ? JSON.stringify(d).slice(0, 300) : ''); };
(async () => {
  const b = await chromium.launch();
  for (const [name, opts] of [['phone', { ...devices['iPhone 13'] }], ['desktop', { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }]]) {
    const ctx = await b.newContext(opts); const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
    await p.goto(BASE); await p.waitForSelector('[data-testid="walk-go"]'); await p.waitForTimeout(1500);
    const st = () => p.evaluate(() => { const m = window.__nycMap; const a = L.latLngBounds(window.PartyRoute.DEMO_AREA); const v = m.getBounds(); const mb = m.options.maxBounds; return { z: m.getZoom(), min: m.getMinZoom(), vContainsArea: v.pad(0.02).contains(a), inMax: (v.getSouth() >= mb.getSouth() - 1e-4 && v.getNorth() <= mb.getNorth() + 1e-4) || (v.getSouth() <= mb.getSouth() && v.getNorth() >= mb.getNorth()) ? ((v.getWest() >= mb.getWest() - 1e-4 && v.getEast() <= mb.getEast() + 1e-4) || (v.getWest() <= mb.getWest() && v.getEast() >= mb.getEast())) : false }; });
    const s0 = await st();
    await p.evaluate(() => { window.__nycMap.panTo([40.755, -73.986], { animate: false }); }); await p.waitForTimeout(400);
    const s1 = await st();
    await p.evaluate(() => { const m = window.__nycMap; m.setZoom(m.getZoom() - 3, { animate: false }); }); await p.waitForTimeout(400);
    const s2 = await st();
    rec(`${name} lock: zoom-out held at min, view stays in bounds`, s2.z >= s2.min && s1.inMax && s2.inMax && s0.vContainsArea, { s0, s1, s2 });
    // mask pixels: a point just outside the area vs one inside
    await p.evaluate(() => window.__nycMap.fitBounds(L.latLngBounds(window.PartyRoute.DEMO_AREA), { padding: [8, 8], animate: false })); await p.waitForTimeout(600);
    const pts = await p.evaluate(() => { const m = window.__nycMap; const r = document.getElementById('map').getBoundingClientRect(); const f = (ll) => { const q = m.latLngToContainerPoint(ll); return [r.left + q.x, r.top + q.y + scrollY]; }; return { out: f([40.7395, -73.9975]), inn: f([40.7362, -73.9904]) }; });
    const mask = await p.evaluate(() => !!document.querySelector('path.area-mask'));
    const fill = await p.evaluate(([o, i]) => { const el = document.querySelector('path.area-mask'); const svg = el.ownerSVGElement; const toSvg = (x, y) => { const pt = svg.createSVGPoint(); pt.x = x; pt.y = y - scrollY; return pt.matrixTransform(el.getScreenCTM().inverse()); }; return { out: el.isPointInFill(toSvg(o[0], o[1])), inn: el.isPointInFill(toSvg(i[0], i[1])) }; }, [pts.out, pts.inn]);
    rec(`${name} mask covers outside point, not inside point`, mask && fill.out && !fill.inn, fill);
    if (name === 'phone') {
      await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(800);
      const s3 = await st(); rec('phone rotate: min zoom recomputed, area fits', s3.z >= s3.min && s3.vContainsArea, s3);
      // per-axis bounds rule: on each axis the view is inside maxBounds, or covers it (Leaflet centres then)
      await p.setViewportSize({ width: 390, height: 664 }); await p.waitForTimeout(800);
      await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `${__dirname}/a9-phone.png` });
    } else await p.screenshot({ path: `${__dirname}/a9-desktop.png` });
    // messages
    const msgs = [];
    for (const t of ['Times Square', 'Empire State Building', 'Broadway & E 26th St']) {
      await p.fill('[data-testid="walk-from"]', ''); await p.type('[data-testid="walk-from"]', t); await p.fill('[data-testid="walk-to"]', ''); await p.type('[data-testid="walk-to"]', 'Union Square'); await p.waitForTimeout(700);
      const ch = await p.$$('[data-testid="walk-to-choice"]'); if (ch.length) await ch[0].click();
      await p.click('[data-testid="walk-go"]'); await p.waitForTimeout(1200);
      msgs.push(await p.textContent('[data-testid="walk-message"]'));
    }
    const all = msgs.join(' | ') + ' ' + (await p.textContent('body'));
    rec(`${name} typed far places get the area message; no negative words`, msgs.every((m) => /covers 9th St to 23rd St/.test(m)) && !/not found|doesn.t|outside our street map/i.test(all), msgs);
    rec(`${name} no page errors`, errs.length === 0, errs);
    await ctx.close();
  }
  // My location outside the area
  const ctx = await b.newContext({ ...devices['iPhone 13'], geolocation: { latitude: 40.758, longitude: -73.9855, accuracy: 20 }, permissions: ['geolocation'] });
  const p = await ctx.newPage(); await p.goto(BASE); await p.waitForSelector('[data-testid="walk-go"]'); await p.waitForTimeout(1200);
  await p.click('[data-testid="walk-from-locate"]'); await p.waitForTimeout(1500);
  const s = await p.textContent('[data-testid="walk-from-status"]');
  rec('My location outside the area: friendly note, no end set', /outside the party area/.test(s) && !(await p.inputValue('[data-testid="walk-from"]')), s);
  await b.close();
  console.log(res.every(Boolean) ? 'ALL PASS' : 'SOME FAIL'); process.exit(res.every(Boolean) ? 0 : 1);
})();
