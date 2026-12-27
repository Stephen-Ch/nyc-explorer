// A5 P4a quick tester. Test-only. node a5quick.cjs
const L = require('/home/user/nyc-explorer/tools/party/p4a/lib.cjs');
const { T, msg, rows, setEnd, go, routeState, BASE } = L;
const AREA = 'The party demo covers 9th St to 23rd St, between 6th Ave and 3rd Ave. Pick a start and end in that area.';
const out = []; const rec = (s, n, ok, d) => { out.push({ s, n, ok, d }); console.log(ok ? 'PASS' : 'FAIL', s, '|', n, ok ? '' : '| ' + JSON.stringify(d).slice(0, 600)); };
const logs = [];
async function page() { const r = await L.open({ noWaitInterests: true, grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 } }); logs.push(r); await r.p.waitForFunction(() => window.__nycGetStoryGroups && window.__nycGetStoryGroups()); return r; }
async function setYear(p, y) { await p.selectOption(T('era-picker'), y); await p.waitForFunction((yy) => document.querySelector('#walk-title') && document.querySelector('#walk-title').textContent.includes(yy) && window.__nycGetStoryGroups(), y); await p.waitForTimeout(400); }
const iState = (p) => p.evaluate(() => { const box = document.querySelector('[data-testid="walk-interests"]'); return { visible: !!box && !box.hidden && box.offsetParent !== null, note: (document.querySelector('[data-testid="walk-interest-note"]') || {}).textContent, btns: [...document.querySelectorAll('[data-testid="walk-interest"]')].map((b) => ({ tag: b.dataset.tag, text: b.textContent })) }; });
const storyRows = (p) => p.evaluate(() => { const gs = new Map(window.__nycGetStoryGroups().map((g) => [g.id, g])); return [...document.querySelectorAll('[data-testid="walk-item"]')].map((b) => { const g = gs.get(b.dataset.pointId) || {}; return { id: b.dataset.pointId, name: g.name, tags: g.interests || [] }; }); });
const INSIDE = { type: 'text', text: 'Broadway & E 14th St' };
const STREETS = ['E 9th St', 'E 10th St', 'E 11th St', 'E 12th St', 'E 13th St', 'E 14th St', 'E 15th St', 'E 16th St', 'E 17th St', 'E 18th St', 'E 19th St', 'E 20th St', 'E 21st St', 'E 22nd St', 'E 23rd St', 'W 10th St', 'W 12th St', 'W 14th St', 'W 16th St', 'W 18th St', 'W 20th St', 'W 22nd St'];
const AVES = { E: ['Broadway', '4th Ave', 'Park Ave S', 'Irving Pl', '3rd Ave', 'University Pl', '5th Ave'], W: ['5th Ave', '6th Ave'] };
const ord=(n)=>n+(n%100>=11&&n%100<=13?'th':['th','st','nd','rd'][n%10]||'th');
const VALID=[];for(let n=9;n<=23;n++){if(n!==15&&n!==16)VALID.push(`Broadway & E ${ord(n)} St`);VALID.push(`E ${ord(n)} St & 3rd Ave`,`W ${ord(n)} St & 6th Ave`,`E ${ord(n)} St & 5th Ave`);if(n<=14)VALID.push(`E ${ord(n)} St & University Pl`);if(n>=17)VALID.push(`E ${ord(n)} St & Park Ave S`);if(n>=15&&n<=19)VALID.push(`E ${ord(n)} St & Irving Pl`);}
function corners(seed) { let s = seed; const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; const c = () => VALID[Math.floor(r() * VALID.length)]; const res = []; while (res.length < 36) { const a = c(), b = c(); if (a !== b) res.push([a, b]); } return res; }

(async () => {
  await L.launch();
  if(!process.env.ONLY3){ const { p, ctx } = await page();
    const cases = [['typed Canal & Broadway', { type: 'text', text: 'Canal St & Broadway' }], ['typed Times Square', { type: 'text', text: 'Times Square' }], ['typed W 14th & 8th Ave', { type: 'text', text: 'W 14th St & 8th Ave' }], ['typed E 14th & 1st Ave', { type: 'text', text: 'E 14th St & 1st Ave' }],
      ['typed W 42nd & 7th Ave', { type: 'text', text: 'W 42nd St & 7th Ave' }], ['typed E 8th St & Broadway', { type: 'text', text: 'Broadway & E 8th St' }], ['typed E 26th & Broadway', { type: 'text', text: 'Broadway & E 26th St' }],
      ['tap Canal & Broadway', { type: 'map', lat: 40.7190, lng: -74.0016 }], ['tap Times Sq', { type: 'map', lat: 40.7580, lng: -73.9855 }], ['tap W 14th & 8th', { type: 'map', lat: 40.7397, lng: -74.0025 }], ['tap E 14th & 1st', { type: 'map', lat: 40.7316, lng: -73.9824 }],
      ['locate Canal & Broadway', { type: 'locate', lat: 40.7190, lng: -74.0016 }], ['locate Times Sq', { type: 'locate', lat: 40.7580, lng: -73.9855 }], ['locate W 14th & 8th', { type: 'locate', lat: 40.7397, lng: -74.0025 }], ['locate E 14th & 1st', { type: 'locate', lat: 40.7316, lng: -73.9824 }]];
    for (const which of ['from', 'to']) { const other = which === 'from' ? 'to' : 'from';
      for (const [n, spec] of cases) {
        await setEnd(p, ctx, other, INSIDE); await setEnd(p, ctx, which, spec); await p.waitForTimeout(400);
        const st = await p.textContent(T(`walk-${which}-status`)); const ch = await L.choices(p, which);
        await go(p, { confirm: false }); const m = await msg(p); const rs = await routeState(p);
        rec('1-area', `${which} ${n}`, st === AREA && ch.length === 0 && m === (which === 'from' ? 'From: ' : 'To: ') + AREA && !rs.hasLineEl, { status: st, choices: ch, msg: m, line: rs.hasLineEl });
      } }
    // (2) suggestions
    for (const y of ['1852', '1877', '1902']) {
      await setYear(p, y);
      const names = await p.evaluate(() => window.__nycGetStoryGroups().map((g) => ({ n: g.name, inA: window.PartyRoute.inArea(g.lat, g.lng) })));
      const outN = new Set(names.filter((x) => !x.inA).map((x) => x.n)); const pre = new Set();
      names.forEach((x) => { for (const k of [1, 2, 3, 4, 6, 9]) pre.add(x.n.slice(0, k)); }); ['St', 'The', 'Church', 'Hotel', 'Broadway', 'Union', 'Park', 'Grace', 'Tammany', 'Astor', 'Academy'].forEach((x) => pre.add(x));
      const bad = [];
      for (const q of pre) { await p.fill(T('walk-from'), q); await p.waitForTimeout(220); (await L.choices(p, 'from')).filter((c) => outN.has(c) || [...outN].some((o) => c.startsWith(o))).forEach((c) => bad.push(`${q} -> ${c}`)); }
      rec('2-suggest', `${y}: ${pre.size} prefixes, ${outN.size} outside places never offered (${names.length - outN.size} inside)`, bad.length === 0, bad.slice(0, 8));
    }
    await ctx.close(); }
  // (3) routes per year, in parallel
  await Promise.all(['1852', '1877', '1902'].map(async (y, yi) => {
    const { p, ctx } = await page(); await setYear(p, y);
    let tested = 0, withStory = 0, fails = [], noResolve = 0;
    for (const [f, t] of corners(17 + yi * 101)) {
      await setEnd(p, ctx, 'from', { type: 'text', text: f }); await setEnd(p, ctx, 'to', { type: 'text', text: t });
      await p.waitForTimeout(700);
      const pre = await iState(p);
      await go(p); const m = await msg(p); const rs = await routeState(p);
      if (!rs.hasLineEl) { noResolve++; console.log('  (skip, input not resolved)', y, f, '->', t, m); continue; }
      tested++;
      const sr = await storyRows(p); const real = sr.filter((r) => !(y === '1852' && /Spingler/.test(r.name || '')));
      const exp = {}; sr.forEach((r) => new Set(r.tags).forEach((x) => { exp[x] = (exp[x] || 0) + 1; }));
      const got = {}; pre.btns.forEach((b) => { const mm = b.text.match(/\((\d+) places?\)/); got[b.tag] = mm ? +mm[1] : -1; });
      if (real.length) withStory++; if (y === '1852' && sr.length && !real.length) console.log('  spingler-only', f, t, JSON.stringify(pre));
      const shownOk = !real.length || (pre.visible && pre.btns.length > 0);
      const countsOk = JSON.stringify(Object.entries(exp).sort()) === JSON.stringify(Object.entries(got).sort());
      if (!shownOk || (pre.btns.length && !countsOk)) fails.push({ f, t, pre: pre.note, btns: pre.btns.map((b) => b.text), rows: sr.map((r) => r.name + ':' + r.tags.join('/')) });
    }
    rec('3-interests', `${y}: ${tested} routes (${withStory} with story places), interests before Go + counts match`, fails.length === 0 && tested >= 30, fails);
    await ctx.close();
  }));
  if(!process.env.ONLY3){ const { p, ctx } = await page();
    const info = await p.evaluate(() => { const m = window.__nycMap; let poly = null; m.eachLayer((l) => { if (l instanceof L.Polygon && l.options.dashArray) poly = l; }); if (!poly) return null; const b = poly.getBounds(); const v = m.getBounds(); const pts = poly.getLatLngs()[0].map((q) => [+q.lat.toFixed(6), +q.lng.toFixed(6)]); return { pts, dash: poly._path && poly._path.getAttribute('stroke-dasharray'), shown: !!(poly._path && poly._path.getBoundingClientRect().width > 20), contains: v.contains(b), fLat: (b.getNorth() - b.getSouth()) / (v.getNorth() - v.getSouth()), fLng: (b.getEast() - b.getWest()) / (v.getEast() - v.getWest()), demo: window.PartyRoute.DEMO_AREA }; });
    rec('4-outline', 'dashed outline = DEMO_AREA, visible, map opens fitted on it', info && info.dash && info.shown && info.contains && Math.max(info.fLat, info.fLng) > 0.6 && JSON.stringify(info.pts) === JSON.stringify(info.demo), info);
    await p.$eval('#map', (m) => m.scrollIntoView({ block: 'center' })); await p.screenshot({ path: '/home/user/party-work/proof/a5/p4a/outline.png' });
    const s = await p.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie }));
    rec('5-privacy', 'no storage/cookies', !s.ls && !s.ss && !s.ck && (await ctx.cookies()).length === 0, s); }
  // (5) privacy + errors
  const badReq = [], navBad = [], errs = [];
  for (const { log } of logs) {
    for (const r of log.requests) { const u = new URL(r.url); if (!(u.host === 'localhost:8799' || /(^|\.)tile\.openstreetmap\.org$/.test(u.host))) badReq.push(r.url); if (u.host === 'localhost:8799' && (r.method !== 'GET' || u.search)) badReq.push(r.method + ' ' + r.url); }
    if (log.navs.some((n) => n !== BASE)) navBad.push(log.navs); errs.push(...log.errors, ...log.consoleErrors); }
  rec('5-privacy', 'only localhost + OSM tile requests', badReq.length === 0, [...new Set(badReq)].slice(0, 5));
  rec('5-privacy', 'URL unchanged', navBad.length === 0, navBad.slice(0, 2));
  rec('5-errors', 'no page/console errors', errs.length === 0, errs.slice(0, 5));
  require('fs').writeFileSync('/home/user/party-work/proof/a5/p4a/results.json', JSON.stringify(out, null, 1));
  await L.close();
})().catch((e) => { console.error(e); process.exit(1); });
