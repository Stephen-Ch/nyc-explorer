// Plan NYE-1 amendment A2 proof P4c: every Place Card in all 3 years, Chromium iPhone 13.
// Usage: node p4c-cards.cjs <base url, e.g. http://localhost:8799>   (exit 1 on any failure)
// Checks against the served story JSON: address line once (or absent when no address);
// per story: hook = short_hook || hook; a Learn more button, aria-expanded=false, panel hidden;
// Tab with all panels closed stays in the card; opening shows full hook (only if short differs),
// text (if any), clip img (if clip; src and alt), source = source_label, link label and href;
// Escape closes the card.
const { devices } = require('playwright'); const chromium = require('playwright')[process.env.PW_BROWSER || 'chromium']; // PW_BROWSER=webkit for Safari's engine

const base = process.argv[2] || 'http://localhost:8799';
const ERAS = [['1852', 'stories.1852.v1.json'], ['1877', 'stories.v1.json'], ['1902', 'stories.1902.v1.json']];
const fails = [];
const fail = (m) => { fails.push(m); if (fails.length < 40) console.log('FAIL', m); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(base + '/', { waitUntil: 'load' });
  await p.waitForFunction(() => typeof window.__nycSetEra === 'function' && typeof window.__nycOpenStoryGroup === 'function');
  let cards = 0, stories = 0, clipsOk = 0;
  for (const [era, file] of ERAS) {
    const data = await (await p.request.get(`${base}/content/${file}`)).json();
    await p.evaluate((e) => window.__nycSetEra(e), era);
    await p.waitForFunction((n) => { const g = window.__nycGetStoryGroups && window.__nycGetStoryGroups(); return g && g.length === n; }, data.groups.length, { timeout: 20000 });
    for (const g of data.groups) {
      const opened = await p.evaluate((id) => window.__nycOpenStoryGroup(id), g.id);
      if (!opened) { fail(`${era} ${g.id}: did not open`); continue; }
      const card = await p.waitForSelector('[data-testid="story-card"]');
      cards++;
      const info = await card.evaluate((c) => ({
        title: c.querySelector('[data-testid="story-card-title"]').textContent,
        addr: [...c.querySelectorAll('[data-testid="story-address"]')].map((x) => x.textContent),
        items: [...c.querySelectorAll('[data-testid="story-item"]')].map((it) => {
          const more = it.querySelector('[data-testid="story-more"]');
          const panel = it.querySelector('[data-testid="story-panel"]');
          return { hook: it.querySelector('[data-testid="story-hook"]').textContent, more: !!more,
            expanded: more && more.getAttribute('aria-expanded'), hidden: panel && panel.hidden,
            controls: more && panel && more.getAttribute('aria-controls') === panel.id };
        }),
      }));
      if (info.title !== (g.years ? `${g.label || g.name}, ${g.years}` : g.name)) fail(`${era} ${g.id}: title`);
      const wantAddr = g.address ? [g.address] : [];
      if (JSON.stringify(info.addr) !== JSON.stringify(wantAddr)) fail(`${era} ${g.id}: address ${JSON.stringify(info.addr)}`);
      if (info.items.length !== g.stories.length) { fail(`${era} ${g.id}: story count`); }
      // Tab cycle with everything closed: focus never leaves the card.
      for (let i = 0; i < g.stories.length * 2 + 4; i++) {
        await p.keyboard.press(process.env.PW_BROWSER === 'webkit' ? 'Alt+Tab' : 'Tab'); // Safari's Tab skips links unless Option is held
        const inside = await p.evaluate(() => { const c = document.querySelector('[data-testid="story-card"]'); return !!c && c.contains(document.activeElement) && !document.activeElement.closest('[hidden]'); });
        if (!inside) { fail(`${era} ${g.id}: Tab left the card or reached a closed panel`); break; }
      }
      const mores = await card.$$('[data-testid="story-more"]');
      for (let i = 0; i < g.stories.length; i++) {
        const s = g.stories[i], it = info.items[i];
        stories++;
        if (!it) continue;
        if (it.hook !== (s.short_hook || s.hook)) fail(`${s.id}: hook shown`);
        if (!it.more || it.expanded !== 'false' || it.hidden !== true || !it.controls) fail(`${s.id}: Learn more not closed/linked`);
        await mores[i].click();
        const open = await mores[i].evaluate((b) => {
          const panel = document.getElementById(b.getAttribute('aria-controls'));
          const q = (t) => panel.querySelector(`[data-testid="${t}"]`);
          const img = q('story-clip');
          return { expanded: b.getAttribute('aria-expanded'), hidden: panel.hidden,
            full: q('story-full-hook') && q('story-full-hook').textContent, text: q('story-text') && q('story-text').textContent,
            source: q('story-source') && q('story-source').textContent,
            link: q('story-link') && { href: q('story-link').getAttribute('href'), label: q('story-link').textContent },
            img: img && { src: img.getAttribute('src'), alt: img.alt },
            order: [...panel.children].map((x) => x.getAttribute('data-testid')) };
        });
        if (open.expanded !== 'true' || open.hidden) fail(`${s.id}: did not open`);
        const wantFull = s.short_hook && s.short_hook !== s.hook ? s.hook : null;
        if ((open.full || null) !== wantFull) fail(`${s.id}: full hook`);
        const wantText = s.text && String(s.text).trim() ? s.text : null;
        if ((open.text || null) !== wantText) fail(`${s.id}: text`);
        if (open.source !== (s.source_label || s.source || '')) fail(`${s.id}: source label`);
        if (s.link) {
          if (!open.link || open.link.href !== s.link || open.link.label !== `${s.link_label} \u203a`) fail(`${s.id}: link ${JSON.stringify(open.link)}`);
        }
        if (s.clip) {
          if (!open.img || open.img.src !== '/' + s.clip || !open.img.alt.startsWith('Clipping from ')) fail(`${s.id}: clip img`);
          else {
            const ok = await p.evaluate(async (src) => { const r = await fetch(src); return r.ok && (r.headers.get('content-type') || '').includes('image/jpeg'); }, open.img.src);
            if (!ok) fail(`${s.id}: clip not served`); else clipsOk++;
          }
        } else if (open.img) fail(`${s.id}: unexpected img`);
        const want = ['story-full-hook', 'story-text', 'story-clip', 'story-source', 'story-link'].filter((t) => open.order.includes(t));
        if (JSON.stringify(open.order) !== JSON.stringify(want)) fail(`${s.id}: order ${open.order}`);
        await mores[i].click();
        if ((await mores[i].getAttribute('aria-expanded')) !== 'false') fail(`${s.id}: did not close`);
      }
      await p.keyboard.press('Escape');
      if (await p.$('[data-testid="story-card"]')) fail(`${era} ${g.id}: Escape did not close`);
    }
  }
  await browser.close();
  if (errors.length) fail(`page/console errors: ${errors.slice(0, 5).join(' | ')}`);
  console.log(`cards ${cards}, stories ${stories}, clips served ${clipsOk}, failures ${fails.length}`);
  console.log(fails.length ? 'FAIL' : 'PASS');
  process.exit(fails.length ? 1 : 0);
})();
