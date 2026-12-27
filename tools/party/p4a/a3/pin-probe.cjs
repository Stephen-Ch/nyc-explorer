const L = require('../lib.cjs'); const { T } = L;
(async () => {
  await L.launch(); const { p, ctx } = await L.open({ noWaitInterests: true });
  await p.waitForFunction(() => window.__nycGetStoryGroups && window.__nycGetStoryGroups());
  await p.selectOption(T('era-picker'), '1902'); await p.waitForTimeout(1500);
  await L.setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' }); await L.setEnd(p, ctx, 'to', { type: 'text', text: 'W 42nd St & 5th Ave' });
  await L.go(p);
  console.log('interests', await p.$$eval(T('walk-interest'), (l) => l.map((b) => b.textContent)));
  console.log('rows', await L.rows(p));
  for (const tapInterest of [false, true]) {
    if (tapInterest) { await p.click(T('walk-interest')); await p.waitForTimeout(300); console.log('rows after', await L.rows(p)); }
    const pins = await p.$$eval(T('story-pin'), (l) => l.filter((b) => !b.hidden).map((b) => b.dataset.pointId));
    for (const id of pins) {
      await p.evaluate((i) => { const g = window.__nycGetStoryGroups().find((x) => x.id === i); window.__nycMap.setView([g.lat, g.lng], 16, { animate: false }); }, id);
      await p.$eval('#map', (m) => m.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300);
      const info = await p.$eval(`${T('story-pin')}[data-point-id="${id}"]`, (b) => { const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { r: [r.left, r.top, r.width, r.height].map(Math.round), top: top && (top.dataset.pointId || top.className || top.tagName), z: b.style.zIndex }; });
      console.log(tapInterest, id, JSON.stringify(info));
      const ok = await p.click(`${T('story-pin')}[data-point-id="${id}"]`, { timeout: 3000 }).then(() => 'ok', (e) => String(e).split('\n').filter((x) => /intercept|visible|stable|outside/.test(x)).slice(0, 2).join(' / '));
      console.log('  click:', ok, await p.$eval(T('story-card-title'), (x) => x.textContent).catch(() => 'no card'));
      if (await p.$(T('story-card-close'))) await p.click(T('story-card-close'));
    }
  }
  await p.screenshot({ path: 'pins-1902.png' });
  await L.close();
})();
