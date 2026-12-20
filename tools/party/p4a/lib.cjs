// P4a independent tester helpers. Test-only; does not change the app.
const { chromium, devices } = require('playwright');
const BASE = 'http://localhost:8799/';
const R = 6371008.8;
const metres = (a, b) => { const k = Math.PI / 180; return Math.hypot((b.lng - a.lng) * k * Math.cos(a.lat * k), (b.lat - a.lat) * k) * R; };

let browser;
async function launch() { browser = await chromium.launch(); return browser; }
async function close() { if (browser) await browser.close(); }

// Throttle presets (CDP)
const SLOW = { offline: false, latency: 300, downloadThroughput: 200 * 1024, uploadThroughput: 100 * 1024 };

async function open(opts = {}) {
  const ctxOpts = { ...devices['iPhone 13'] };
  if (opts.geo) ctxOpts.geolocation = opts.geo;
  if (opts.grant) ctxOpts.permissions = ['geolocation'];
  const ctx = await browser.newContext(ctxOpts);
  const log = { requests: [], tiles: 0, errors: [], consoleErrors: [], urls: [], navs: [] };
  await ctx.route(/tile\.openstreetmap\.org/, (r) => { log.tiles += 1; r.fulfill({ status: 204, body: '' }); });
  if (opts.block) await ctx.route(opts.block, (r) => r.abort('failed'));
  if (opts.geoDelay) {
    // Delay the location answer (simulates a slow GPS fix). Test harness only.
    await ctx.addInitScript((ms) => {
      const g = navigator.geolocation; const orig = g.getCurrentPosition.bind(g);
      g.getCurrentPosition = (ok, bad, o) => orig((p) => setTimeout(() => ok(p), ms), (e) => setTimeout(() => bad && bad(e), ms), o);
    }, opts.geoDelay);
  }
  const p = await ctx.newPage();
  p.on('request', (rq) => log.requests.push({ url: rq.url(), method: rq.method(), body: rq.postData() || '', headers: rq.headers() }));
  p.on('pageerror', (e) => log.errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') log.consoleErrors.push(m.text()); });
  p.on('framenavigated', (f) => { if (f === p.mainFrame()) log.navs.push(f.url()); });
  if (opts.throttle) {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', opts.throttle);
  }
  await p.goto(BASE);
  await p.waitForSelector('[data-testid="walk-go"]');
  if (!opts.noWaitInterests) await p.waitForSelector('[data-testid="walk-interest"]', { timeout: 60000 });
  return { ctx, p, log };
}

const T = (id) => `[data-testid="${id}"]`;
const msg = (p) => p.textContent(T('walk-message'));
const status = (p, w) => p.textContent(T(`walk-${w}-status`));
const choices = (p, w) => p.$$eval(T(`walk-${w}-choice`), (l) => l.map((x) => x.textContent));
const rows = (p) => p.$$eval(`${T('walk-list')} li`, (l) => l.map((x) => x.textContent));

async function typeText(p, w, text) {
  await p.fill(T(`walk-${w}`), '');
  await p.type(T(`walk-${w}`), text, { delay: 15 });
  await p.waitForTimeout(500);
}

// Tap the map at a lat/lng: pan there first (as a guest would), then tap that pixel.
async function tapMap(p, lat, lng) {
  await p.evaluate(([la, ln]) => window.__nycMap.setView([la, ln], 16, { animate: false }), [lat, lng]);
  await p.$eval('#map', (m) => m.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(300);
  const pt = await p.evaluate(([la, ln]) => { const c = window.__nycMap.latLngToContainerPoint([la, ln]); const r = document.getElementById('map').getBoundingClientRect(); return { x: r.left + c.x, y: r.top + c.y }; }, [lat, lng]);
  await p.touchscreen.tap(pt.x, pt.y);
  await p.waitForTimeout(300);
}

async function setEnd(p, ctx, w, spec) {
  if (spec.type === 'text') await typeText(p, w, spec.text);
  else if (spec.type === 'choice') {
    await typeText(p, w, spec.text);
    await p.waitForSelector(T(`walk-${w}-choice`), { timeout: 30000 });
    const c = await p.$$(T(`walk-${w}-choice`));
    const labels = await choices(p, w);
    let i = 0;
    if (spec.pick) i = Math.max(0, labels.findIndex((l) => l.includes(spec.pick)));
    await c[i].click();
    await p.waitForTimeout(200);
  } else if (spec.type === 'map') {
    await p.click(T(`walk-${w}-pick`));
    await p.waitForTimeout(700);
    await tapMap(p, spec.lat, spec.lng);
  } else if (spec.type === 'locate') {
    await ctx.setGeolocation({ latitude: spec.lat, longitude: spec.lng, accuracy: spec.acc || 20 });
    await p.click(T(`walk-${w}-locate`));
    await p.waitForFunction((sel) => !/Finding/.test(document.querySelector(sel).textContent), T(`walk-${w}-status`), { timeout: 20000 });
  }
}

async function go(p, { confirm = true } = {}) {
  await p.click(T('walk-go'));
  await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 90000 });
  let asked = null;
  if (await p.isVisible(T('walk-confirm'))) {
    asked = await msg(p);
    if (confirm) {
      await p.click(T('walk-confirm'));
      await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 30000 });
    }
  }
  await p.waitForTimeout(800); // fitBounds animation
  return asked;
}

// Read the drawn route and markers straight from Leaflet's layers.
async function routeState(p) {
  return p.evaluate(() => {
    const map = window.__nycMap;
    let line = null; const markers = [];
    map.eachLayer((l) => {
      if (l instanceof L.Polyline && !(l instanceof L.Polygon) && l._path && l._path.getAttribute('data-testid') === 'walk-line') line = l;
      if (l instanceof L.CircleMarker && l.options.radius === 8) markers.push({ color: l.options.color, lat: l.getLatLng().lat, lng: l.getLatLng().lng });
    });
    const polylines = []; map.eachLayer((l) => { if (l instanceof L.Polyline && !(l instanceof L.Polygon)) polylines.push(1); });
    const out = { hasLineEl: !!document.querySelector('[data-testid="walk-line"]'), polylines: polylines.length, markers };
    if (line) {
      const ll = line.getLatLngs();
      out.first = { lat: ll[0].lat, lng: ll[0].lng }; out.last = { lat: ll[ll.length - 1].lat, lng: ll[ll.length - 1].lng };
      out.n = ll.length; out.inView = map.getBounds().contains(line.getBounds());
    }
    return out;
  });
}

async function placeLatLng(p, name) {
  return p.evaluate((n) => { const g = window.__nycGetStoryGroups().find((x) => x.name === n); return g ? { lat: g.lat, lng: g.lng } : null; }, name);
}

module.exports = { launch, close, open, T, msg, status, choices, rows, typeText, tapMap, setEnd, go, routeState, placeLatLng, metres, SLOW, BASE };
