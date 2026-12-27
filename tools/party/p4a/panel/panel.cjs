// Proofs for the six code health panel fixes (plan party-panel-fixes, Dec 22). Chromium, iPhone 13 and Pixel 7 sizes.
// Usage: node panel.cjs <built site dir> [card locate signal typed year name]   (starts its own server; exit 1 on failure)
// PART=1/4 runs every 4th item of signal and year, from the 1st, so the slow ones can be split over several runs.
const { chromium, devices } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const site = path.resolve(process.argv[2]);
const want = process.argv.slice(3);
const [PART, PARTS] = (process.env.PART || '1/1').split('/').map(Number);
let item = 0; const mine = () => item++ % PARTS === PART - 1;
const T = (x) => `[data-testid="${x}"]`;
let fails = 0; let passes = 0;
const rec = (name, ok, detail) => { if (ok) passes++; else fails++; console.log(ok ? 'PASS' : 'FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 400)); };

// ---- server: gzip, plus faults per file: fail, stall (half the file, then silence), serial (all files through one slow pipe)
let faults = {}; let hits = {}; let pipe = Promise.resolve();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname; const file = path.join(site, p === '/' ? 'index.html' : p);
  if (!file.startsWith(site) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  hits[p] = (hits[p] || 0) + 1;
  const body = zlib.gzipSync(fs.readFileSync(file));
  const head = { 'content-type': TYPES[path.extname(file)] || 'text/plain', 'content-encoding': 'gzip', 'content-length': body.length };
  const key = Object.keys(faults).find((k) => p.includes(k)); const f = key && faults[key];
  if (f && (f.times === undefined || f.times-- > 0)) {
    if (f.mode === 'fail') { req.socket.destroy(); return; }
    if (f.mode === 'stall') { res.writeHead(200, head); res.write(body.subarray(0, body.length >> 1)); return; }
    if (f.mode === 'delay') { setTimeout(() => { res.writeHead(200, head); res.end(body); }, f.ms); return; }
    if (f.mode === 'serial') {
      pipe = pipe.then(async () => {
        res.writeHead(200, head); const step = f.kbps * 25;
        for (let i = 0; i < body.length && !res.destroyed; i += step) { res.write(body.subarray(i, i + step)); await new Promise((r) => setTimeout(r, 200)); }
        res.end();
      });
      return;
    }
  }
  res.writeHead(200, head); res.end(body);
});
let base; let browser;
const PHONES = { iphone: devices['iPhone 13'], pixel: devices['Pixel 7'] };
async function open(opts = {}) {
  const ctx = await browser.newContext({ ...PHONES[opts.phone || 'iphone'], ...(opts.geo ? { permissions: ['geolocation'] } : {}) });
  await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' }));
  if (opts.geo) await ctx.addInitScript((g) => {
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition: (ok, bad) => setTimeout(() => (g.code ? bad({ code: g.code }) : ok({ coords: { latitude: g.lat, longitude: g.lng, accuracy: 20 } })), g.ms) } });
  }, opts.geo);
  const p = await ctx.newPage(); p.setDefaultTimeout(15000);
  p.errs = []; p.on('pageerror', (e) => p.errs.push(String(e)));
  await p.goto(base); await p.waitForSelector(T('walk-go'), { timeout: 120000 });
  if (!opts.raw) await p.waitForFunction(() => window.__nycGetStoryGroups && window.__nycGetStoryGroups());
  return p;
}
const text = (p, id) => p.textContent(T(id));
const type = async (p, w, t) => { await p.fill(T(`walk-${w}`), t); await p.waitForTimeout(450); };
const settled = (p, ms = 20000) => p.waitForFunction(() => { const t = document.querySelector('[data-testid="walk-message"]').textContent; return t && t !== 'Making your route...' && !t.startsWith('Loading the street map'); }, null, { timeout: ms }).then(() => true, () => false);
const go = async (p, ms) => { await p.click(T('walk-go')); const ok = await settled(p, ms); await p.waitForTimeout(150); return ok ? text(p, 'walk-message') : 'HUNG: ' + await text(p, 'walk-message'); };
const year = async (p, y) => { await p.selectOption(T('era-picker'), y); await p.waitForFunction(() => window.__nycGetStoryGroups()); await p.waitForTimeout(250);
  // b28: a route on screen is made again in the new years; wait until that redo has finished
  await p.waitForFunction(() => { const m = document.querySelector('[data-testid="walk-message"]').textContent; const n = document.querySelector('[data-testid="walk-interest-note"]').textContent; return m !== 'Making your route...' && !m.startsWith('Loading the street map') && n !== 'Loading...'; }, null, { timeout: 15000 }).catch(() => {}); };
const ROUTED = /near this route|No stories on this route|No points of interest on this route/;
const lineOn = (p) => p.evaluate(() => !!document.querySelector('[data-testid="walk-line"]'));
const done = async (p) => { const e = p.errs; await p.context().close(); return e; };

const CASES = {
  async card() {
    const C = ['5th Ave & 10th St', 'Broadway & 17th St', 'Irving Pl & 14th St', '5th Ave & 21st St', '3rd Ave & 12th St', '6th Ave & 19th St', 'Park Ave S & 18th St', '4th Ave & 10th St'];
    const pairs = []; for (let i = 0; i < C.length; i++) for (let j = i + 1; j < C.length; j++) pairs.push([C[i], C[j]]);
    const ends = pairs.filter((_, n) => n % 3 !== 2).slice(0, 8);
    for (const phone of ['iphone', 'pixel']) {
      const bad = []; let routes = 0; let cards = 0; let shifted = 0; let cut = 0;
      const p = await open({ phone }); const width = p.viewportSize().width;
      for (const y of ['1877', '1852', '1902']) {
        await year(p, y);
        for (const [a, b] of ends) {
          await type(p, 'from', a); await type(p, 'to', b);
          const m = await go(p); if (!ROUTED.test(m)) { bad.push([y, a, b, m]); continue; }
          routes++; await p.waitForTimeout(500);
          for (const plus of [0, 1, 2]) {
            if (plus) { await p.evaluate(() => document.querySelector('.leaflet-control-zoom-in').click()); await p.waitForTimeout(400); }
            const s = await p.evaluate(() => {
              const map = document.getElementById('map').getBoundingClientRect(); const pins = [...document.querySelectorAll('[data-testid="story-pin"]')].filter((x) => !x.hidden);
              let stray = 0; let vis = null; let edge = null;
              for (const x of pins) {
                const r = x.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
                const inside = cx > map.left - 1 && cx < map.right + 1 && cy > map.top - 1 && cy < map.bottom + 1; // 1 px for rounding
                const hit = document.elementFromPoint(cx, cy) === x;
                if (!inside && hit) stray++;
                if (inside && hit && !vis) vis = x;
                if (r.top < map.bottom && r.bottom > map.bottom + 4) edge = x;
              }
              const use = edge || vis; if (use) { use.focus(); use.click(); }
              const c = document.querySelector('[data-testid="story-card-close"]'); const cr = c && c.getBoundingClientRect();
              return { page: document.documentElement.scrollWidth, stray, open: !!use, edge: !!edge, close: cr && [cr.left, cr.right, cr.top, cr.bottom], h: innerHeight };
            });
            if (s.page > width) bad.push([y, a, b, plus, 'page', s.page]);
            if (s.stray) bad.push([y, a, b, plus, 'stray pins', s.stray]);
            if (s.open) { cards++; if (!s.close || s.close[0] < 0 || s.close[1] > width || s.close[2] < 0 || s.close[3] > s.h) bad.push([y, a, b, plus, 'close', s.close]); }
            if (s.edge) cut++;
            const off = await p.evaluate(() => { const c = document.querySelector('[data-testid="story-card-close"]'); if (c) c.click(); const o = document.getElementById('story-overlay'); return o.scrollTop || o.scrollLeft; });
            if (off) shifted++;
          }
        }
      }
      rec(`card ${phone}: page fits, Close on screen, no pins off the map`, routes === 24 && !bad.length, { routes, cards, bad: bad.length, first: bad.slice(0, 3) });
      rec(`card ${phone}: pins stay on their spots after a cut-off pin is closed`, cut > 0 && shifted === 0, { cut, shifted });
      const errs = await done(p); rec(`card ${phone}: no page errors`, !errs.length, errs);
    }
  },
  async locate() {
    const G = { lat: 40.7359, lng: -73.9911 };
    const kept = async (p) => (await p.inputValue(T('walk-from'))) === 'My location';
    for (const ms of [500, 2000, 5000]) {
      let p = await open({ geo: { ...G, ms } });
      await p.click(T('walk-from-locate')); await p.waitForTimeout(300); await p.type(T('walk-to'), 'Irving Pl & 19th St', { delay: 30 });
      const y0 = await p.evaluate(() => scrollY); await p.waitForTimeout(ms + 600);
      const y1 = await p.evaluate(() => scrollY); const to = await p.inputValue(T('walk-to')); const m = await go(p);
      rec(`locate ${ms}: type To`, ms === 500 ? ROUTED.test(m) : ROUTED.test(m) && y0 === y1 && to === 'Irving Pl & 19th St', { m, y0, y1 }); await done(p);
      for (const when of ['before', 'after']) {
        p = await open({ geo: { ...G, ms } }); await p.click(T('walk-from-locate')); await p.click(T('walk-to-pick')); await p.waitForTimeout(when === 'after' ? ms + 700 : 200);
        await p.evaluate(() => { const map = window.__nycMap; map.fire('click', { latlng: L.latLng(40.7375, -73.987) }); });
        await p.waitForTimeout(ms + 500); const v = [await p.inputValue(T('walk-from')), await p.inputValue(T('walk-to'))]; const r = await go(p);
        rec(`locate ${ms}: pick To, tap ${when} the answer`, v.join() === 'My location,Picked on map' && ROUTED.test(r), { v, r }); await done(p);
      }
      p = await open({ geo: { ...G, ms } }); await type(p, 'to', 'Irving Pl & 19th St'); await p.click(T('walk-from-locate')); await p.click(T('walk-go')); await p.waitForTimeout(100);
      const w = await text(p, 'walk-message'); await p.waitForTimeout(ms + 400); const f = await text(p, 'walk-message'); const again = await go(p);
      rec(`locate ${ms}: Go while waiting`, /Still finding/.test(w) && /Location found/.test(f) && ROUTED.test(again), { w, f, again }); await done(p);
      p = await open({ geo: { ...G, ms } }); await p.click(T('walk-from-locate')); await p.selectOption(T('era-picker'), '1902'); await p.waitForTimeout(100);
      const st = await text(p, 'walk-from-status'); await p.waitForTimeout(ms + 500);
      rec(`locate ${ms}: change year`, /Finding/.test(st) && await kept(p), { st }); await done(p);
      p = await open({ geo: { ...G, ms } }); await p.click(T('walk-from-locate')); await type(p, 'from', '5th Ave & 14th St'); await p.waitForTimeout(ms + 300);
      if (ms > 500) rec(`locate ${ms}: typing in From drops the location`, (await p.inputValue(T('walk-from'))) === '5th Ave & 14th St'); await done(p);
    }
    for (const [name, geo, re] of [['denied', { code: 1, ms: 1500 }, /turned off/], ['timed out', { code: 3, ms: 1500 }, /in time/], ['outside', { lat: 40.758, lng: -73.9855, ms: 1500 }, /outside the party area/]]) {
      const p = await open({ geo }); await p.click(T('walk-from-locate')); await p.click(T('walk-go')); await p.waitForTimeout(100); const a = await text(p, 'walk-message'); await p.waitForTimeout(1800);
      const b = await text(p, 'walk-message'); const s = await text(p, 'walk-from-status');
      rec(`locate ${name}: waiting line goes, reason stays`, /Still finding/.test(a) && b === '' && re.test(s), { a, b, s }); const e = await done(p); if (e.length) rec('locate errors', false, e);
    }
  },
  async signal() {
    const FILES = ['stories.v1', 'walk-graph', 'manhattan-outline', 'corners', 'addresses'];
    const HONEST = /could not load/;
    for (const f of FILES) for (const mode of ['fail', 'stall']) {
      if (!mine()) continue;
      faults = { [f]: { mode } }; hits = {}; // every try is bad until the first Go has answered; then signal is back
      const p = await open({ raw: true });
      await type(p, 'from', f === 'addresses' ? '124 E 14th St' : '5th Ave & 14th St'); await type(p, 'to', 'Irving Pl & 19th St');
      const first = await go(p, 45000); faults = {}; const n1 = await lineOn(p);
      const second = n1 ? 'routed first time' : await go(p, 45000); const n2 = await lineOn(p);
      const honest = (m) => HONEST.test(m) || /\d+ (story places?|points? of interest) near/.test(m);
      rec(`signal ${f} ${mode}: honest, then works`, honest(first) && n2 && (n1 || /near this route/.test(second)), { first, second }); const e = await done(p); if (e.length) rec(`signal ${f} ${mode} errors`, false, e);
    }
    // once only: the guest never notices
    let p; let m;
    if (mine()) { faults = { 'stories.1902': { mode: 'fail', times: 1 } }; p = await open(); await type(p, 'from', '5th Ave & 14th St'); await type(p, 'to', 'Irving Pl & 19th St');
    await p.selectOption(T('era-picker'), '1902'); m = await go(p, 45000); rec('signal year change, one failure, Go at once', /\d+ (story places?|points? of interest) near/.test(m), m); await done(p); }
    if (mine()) { faults = { 'stories.1902': { mode: 'delay', ms: 4000 } }; p = await open(); await type(p, 'from', '5th Ave & 14th St'); await type(p, 'to', 'Irving Pl & 19th St');
    await p.selectOption(T('era-picker'), '1902'); await p.click(T('walk-go')); await p.waitForTimeout(300); m = await go(p, 45000);
    const pins = await p.$$eval(T('story-pin'), (l) => l.filter((x) => !x.hidden).length); const lines = await p.$$eval(T('walk-line'), (l) => l.length);
    rec('signal slow year file, double Go: one line, pins, right year', /\d+ (story places?|points? of interest) near/.test(m) && lines === 1 && pins > 0, { m, lines, pins }); await done(p);
    p = await open(); await type(p, 'from', '5th Ave & 14th St'); await type(p, 'to', 'Irving Pl & 19th St'); await p.selectOption(T('era-picker'), '1902'); await p.click(T('walk-go')); await p.waitForTimeout(200); await p.selectOption(T('era-picker'), '1852'); await p.waitForTimeout(5000);
    rec('signal Go then year change: old answer ignored', !(await lineOn(p)) && !HONEST.test(await text(p, 'walk-message')), await text(p, 'walk-message')); await done(p); }
    // all files at 200 kbps through one pipe, and shared evenly: no healthy file may be cut off
    if (mine()) { faults = { '/content/': { mode: 'serial', kbps: 200 } }; hits = {}; p = await open({ raw: true }); await type(p, 'from', '124 E 14th St'); await type(p, 'to', 'Irving Pl & 19th St'); m = await go(p, 120000);
    rec('signal 200 kbps, one file at a time', /\d+ (story places?|points? of interest) near/.test(m) && Object.entries(hits).filter(([k]) => k.includes('/content/')).every(([, n]) => n === 1), { m, hits }); await done(p); }
    if (mine()) { faults = {}; hits = {}; const ctx = await browser.newContext(PHONES.iphone); await ctx.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ status: 204, body: '' })); p = await ctx.newPage(); p.errs = [];
    const cdp = await ctx.newCDPSession(p); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: 25000, uploadThroughput: 25000 });
    await p.goto(base); await p.waitForSelector(T('walk-go'), { timeout: 120000 }); await type(p, 'from', '124 E 14th St'); await type(p, 'to', 'Irving Pl & 19th St'); await p.click(T('walk-go')); await p.waitForTimeout(6500);
    const slow = await p.$(T('walk-slow')) ? await text(p, 'walk-slow') : ''; await settled(p, 120000); m = await text(p, 'walk-message');
    rec('signal 200 kbps shared, with the slow notice', /near this route/.test(m) && /Weak signal/.test(slow) && Object.entries(hits).filter(([k]) => k.includes('/content/')).every(([, n]) => n === 1), { m, slow, hits }); await done(p); }
  },
  async typed() {
    const p = await open();
    await type(p, 'to', 'Irving Pl & 19th St');
    for (const [t, near] of [['100 Fifth Avenue', '100 5th Ave'], ['Fifth Avenue & 14th Street', '5th Ave & 14th St'], ['124 E 14th St Apt 4', '124 E 14th St'], ['124 E 14th St #4', '124 E 14th St'], ['124 E 14th St, 3rd Floor', '124 E 14th St'],
      ['124 East 14th Street, New York, NY 10003', '124 E 14th St'], ['124 E 14th St Apt 4, New York, NY 10003', '124 E 14th St'], ['Sixth Ave & 14th St', '6th Ave & 14th St'], ['Third Avenue and Twenty-third Street', '3rd Ave & 23rd St'], ['5th Ave & 14th St, New York', '5th Ave & 14th St']]) {
      const at = async (q) => { await type(p, 'from', q); const m = await go(p); const s = await text(p, 'walk-from-status'); return { m, s }; };
      const twin = await at(near); const mine = await at(t);
      rec(`typed "${t}"`, /^Using: /.test(mine.s) && mine.s === twin.s && ROUTED.test(mine.m), { mine, twin: twin.s });
    }
    for (const t of ['122 5th Ave, Brooklyn, NY 11215', '122 5th Ave Apt 4, Brooklyn, NY 11215', '122 5th Ave #4 Brooklyn', 'Times Square', '5th Ave & 14th St, Brooklyn']) {
      await type(p, 'from', t); const m = await go(p); const ch = await p.$$(T('walk-from-choice'));
      rec(`refused "${t}"`, /covers 9th St to 23rd St/.test(m) && !ch.length && !(await lineOn(p)) && (t === 'Times Square' || /couldn't place that address/.test(m)), m);
    }
    const e = await done(p); rec('typed: no page errors', !e.length, e);
  },
  async year() {
    const Y = ['1852', '1877', '1902']; const p = await open(); const bad = []; let n = 0;
    for (const y of Y) {
      await year(p, y);
      const places = await p.evaluate(() => window.__nycGetStoryGroups().filter((g) => window.PartyRoute.inArea(g.lat, g.lng)).map((g) => ({ name: g.name, lat: g.lat, lng: g.lng })));
      for (const [i, g] of places.entries()) {
        if (!mine()) continue;
        await year(p, y);
        const how = i % 3; // 0: tap the suggestion; 1: typed, then Go; 2: typed only
        await type(p, 'to', Math.abs(g.lat - 40.7317) < 0.002 ? 'Irving Pl & 19th St' : 'Broadway & 10th St'); if (await p.$(T('walk-to-choice'))) await p.click(T('walk-to-choice'));
        await type(p, 'from', g.name); if (how === 0) await p.click(T('walk-from-choice')); if (how === 1) await go(p);
        for (const o of [...Y.filter((x) => x !== y), y]) {
          n++; await year(p, o); const st = await text(p, 'walk-from-status'); const note = await text(p, 'walk-interest-note'); const btn = (await p.$$(T('walk-interest'))).length; const m = await go(p);
          const start = await p.evaluate(() => { let l = null; window.__nycMap.eachLayer((x) => { if (x._path && x._path.getAttribute('data-testid') === 'walk-line') l = x; }); return l && l.getLatLngs()[0]; });
          const d = start ? Math.hypot((start.lat - g.lat) * 111200, (start.lng - g.lng) * 84300) : 9999;
          if (!ROUTED.test(m) || !/^Using: /.test(st) || d > 100 || (!btn && !/No stor|No interest/.test(note)) || (o === y && st !== `Using: ${g.name}`)) bad.push([y, o, how, g.name, m, st, note, Math.round(d)]);
        }
      }
    }
    rec('year: every place, both other years and back', n > 250 / PARTS && !bad.length, { n, bad: bad.length, first: bad.slice(0, 3) });
    const e = await done(p); rec('year: no page errors', !e.length, e);
  },
  async name() {
    const bad = []; for (const f of ['stories.v1', 'stories.1852.v1', 'stories.1902.v1']) for (const g of JSON.parse(fs.readFileSync(path.join(site, 'content', `${f}.json`), 'utf8')).groups) if (/id\)/.test(g.name)) bad.push(g.name);
    rec('name: no research notes in place names', !bad.length, bad);
  },
};
(async () => {
  await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}/`; browser = await chromium.launch();
  for (const [k, fn] of Object.entries(CASES)) if (!want.length || want.includes(k)) { faults = {}; pipe = Promise.resolve(); const t = Date.now(); try { await fn(); } catch (e) { rec(`${k} stopped`, false, String(e).slice(0, 300)); } console.log(`-- ${k} ${Math.round((Date.now() - t) / 1000)} s`); }
  await browser.close(); server.closeAllConnections(); server.close();
  console.log(`${passes} passed, ${fails} failed`); process.exit(fails ? 1 : 0);
})();
