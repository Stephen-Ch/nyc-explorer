// P4a independent phone run. Usage: node p4a.cjs [section...]  (sections: routes choices unknown geo stale addr privacy water)
const L = require('./lib.cjs');
const { T } = L;
const fs = require('fs');
const OUT = process.env.P4A_OUT || process.cwd(); // results go where you run it, not into the repo
const results = [];
const typed = new Set();
const located = [];
const allLogs = [];
function rec(area, name, pass, detail) { results.push({ area, name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'} [${area}] ${name}${detail ? ' :: ' + detail : ''}`); }

const HAND = {
  '350 5th Ave': { lat: 40.7484, lng: -73.9857 },
  '1 Broadway': { lat: 40.7054, lng: -74.0139 },
  '89 E 42nd St': { lat: 40.7527, lng: -73.9772 },
  'Broadway & W 4th St': { lat: 40.7290, lng: -73.9937 },
  '5th Ave & 14th St': { lat: 40.7357, lng: -73.9941 },
  'Wall St & Broadway': { lat: 40.7074, lng: -74.0113 },
  'Houston & Bowery': { lat: 40.7244, lng: -73.9925 },
};
const MAPPTS = [{ lat: 40.7428, lng: -73.9928 }, { lat: 40.7263, lng: -73.9967 }];
const LOCPTS = [{ lat: 40.7359, lng: -73.9911 }, { lat: 40.7187, lng: -73.9980 }];

async function pickPlaces(p) {
  return p.evaluate(() => window.__nycGetStoryGroups().filter((g) => g.lat > 40.705 && g.lat < 40.755 && g.lng < -73.975)
    .filter((g, i, a) => a.filter((x) => x.name.toLowerCase().startsWith(g.name.toLowerCase())).length === 1).map((g) => g.name));
}

async function check(p, area, name, expFrom, expTo, extra = {}) {
  const st = await L.routeState(p);
  const rws = await L.rows(p);
  const m = await L.msg(p);
  const errs = [];
  if (!st.hasLineEl || !st.first) errs.push(`no line (msg "${m}")`);
  else {
    const dF = L.metres(st.first, expFrom); const dT = L.metres(st.last, expTo);
    if (dF > 150) errs.push(`line start ${dF.toFixed(0)} m from From`);
    if (dT > 150) errs.push(`line end ${dT.toFixed(0)} m from To`);
    if (!st.inView) errs.push('line not inside map view');
  }
  if (!rws.length || !rws[0].startsWith('Start:')) errs.push(`first row "${rws[0]}"`);
  if (!rws.length || !rws[rws.length - 1].startsWith('End:')) errs.push(`last row "${rws[rws.length - 1]}"`);
  if (!(await p.isVisible(T('walk-show-all')))) errs.push('Clear route hidden');
  rec(area, name, !errs.length, errs.length ? errs.join('; ') : `${rws.length} rows, ${m}`);
}

function endSpec(kind, i, places) {
  if (kind === 'addr') { const t = ['350 5th Ave', '1 Broadway', '89 E 42nd St'][i % 3]; return { spec: { type: 'text', text: t }, exp: HAND[t], t }; }
  if (kind === 'corner') { const t = ['Broadway & W 4th St', '5th Ave & 14th St', 'Wall St & Broadway', 'Houston & Bowery'][i % 4]; return { spec: { type: 'text', text: t }, exp: HAND[t], t }; }
  if (kind === 'place') { const t = places[(i * 7) % places.length]; return { spec: { type: 'text', text: t }, place: t, t }; }
  if (kind === 'map') { const pt = MAPPTS[i % 2]; return { spec: { type: 'map', ...pt }, exp: pt }; }
  if (kind === 'locate') { const pt = LOCPTS[i % 2]; located.push(pt); return { spec: { type: 'locate', ...pt }, exp: pt }; }
}

async function routes() {
  const combos = [['addr', 'corner'], ['corner', 'place'], ['place', 'addr'], ['map', 'locate'], ['locate', 'map'], ['place', 'place'], ['addr', 'addr'], ['locate', 'corner'], ['corner', 'locate']];
  for (const year of ['1852', '1877', '1902']) {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 } });
    allLogs.push(log);
    if (year !== '1877') { await p.selectOption(T('era-picker'), year); await p.waitForTimeout(1500); }
    const places = await pickPlaces(p);
    for (let c = 0; c < combos.length; c++) {
      for (const withInterest of [false, true]) {
        const [fk, tk] = combos[c];
        const f = endSpec(fk, c, places); const t = endSpec(tk, c + 1, places);
        if (fk === tk && fk !== 'place' && fk !== 'addr') continue;
        if (f.t) typed.add(f.t); if (t.t) typed.add(t.t);
        const name = `${year} ${fk}(${f.t || JSON.stringify(f.exp)}) -> ${tk}(${t.t || JSON.stringify(t.exp)})${withInterest ? ' +interest' : ''}`;
        try {
          if (await p.isVisible(T('walk-show-all'))) await p.click(T('walk-show-all'));
          // interests: reset all, then maybe pick one
          for (const b of await p.$$(`${T('walk-interest')}[aria-pressed="true"]`)) await b.click();
          if (withInterest) { const bs = await p.$$(T('walk-interest')); await bs[c % bs.length].click(); }
          await L.setEnd(p, ctx, 'from', f.spec);
          await L.setEnd(p, ctx, 'to', t.spec);
          const asked = await L.go(p);
          const ef = f.exp || await L.placeLatLng(p, f.place);
          const et = t.exp || await L.placeLatLng(p, t.place);
          await check(p, 'routes', name + (asked ? ' [confirm asked]' : ''), ef, et);
          if (withInterest === false && c === 0) await p.screenshot({ path: `${OUT}/route-${year}.png` });
        } catch (e) { rec('routes', name, false, 'exception ' + String(e).split('\n')[0]); }
      }
    }
    // every place in the year as From (to a fixed corner) and as To: spot check 6
    for (const pl of places.slice(0, 6)) {
      try {
        await L.setEnd(p, ctx, 'from', { type: 'text', text: pl });
        await L.setEnd(p, ctx, 'to', { type: 'text', text: '5th Ave & 14th St' });
        await L.go(p);
        await check(p, 'routes', `${year} place-from ${pl}`, await L.placeLatLng(p, pl), HAND['5th Ave & 14th St']);
      } catch (e) { rec('routes', `${year} place-from ${pl}`, false, String(e).split('\n')[0]); }
    }
    await ctx.close();
  }
}

async function choiceTests() {
  const { ctx, p, log } = await L.open({}); allLogs.push(log);
  for (const [txt, other] of [['Broadway & 10th', '350 5th Ave'], ['351 5th Ave', 'Houston & Bowery']]) {
    typed.add(txt); typed.add(other);
    await L.typeText(p, 'from', txt);
    await p.waitForTimeout(3000);
    const sugg = await L.choices(p, 'from');
    await L.typeText(p, 'to', other);
    await p.click(T('walk-go'));
    await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 60000 });
    await p.waitForTimeout(500);
    const m = await L.msg(p); const ch = await L.choices(p, 'from'); const st = await L.routeState(p);
    const ok = ch.length >= 2 && !st.hasLineEl && /choices/i.test(m);
    rec('choices', `"${txt}" Go gives choices`, ok, `suggest-while-typing=${JSON.stringify(sugg)} | go msg="${m}" choices=${JSON.stringify(ch)} line=${st.hasLineEl}`);
    // pick the 2nd choice, then Go
    const btns = await p.$$(T('walk-from-choice'));
    if (btns.length) {
      const label = await btns[Math.min(1, btns.length - 1)].textContent();
      await btns[Math.min(1, btns.length - 1)].click();
      await p.waitForTimeout(300);
      const fromVal = await p.inputValue(T('walk-from'));
      const mk = (await L.routeState(p)).markers.find((x) => x.color === '#2e7d32');
      await L.go(p);
      const st2 = await L.routeState(p); const r2 = await L.rows(p);
      const ok2 = st2.hasLineEl && mk && L.metres(st2.first, mk) < 150 && r2[0].startsWith('Start:') && r2[r2.length - 1].startsWith('End:') && st2.inView;
      rec('choices', `"${txt}" pick "${label}" then Go`, !!ok2, `box="${fromVal}" msg="${await L.msg(p)}" rows=${r2.length} first=${r2[0]}`);
    }
    await p.click(T('walk-show-all')).catch(() => {});
  }
  await ctx.close();
}

async function unknown() {
  const { ctx, p, log } = await L.open({}); allLogs.push(log);
  for (const txt of ['zzzz', 'Main St & Elm St', '12 Zzzz St', '<img src=x onerror=alert(1)>']) {
    typed.add(txt);
    for (const w of ['from', 'to']) {
      await L.typeText(p, 'from', w === 'from' ? txt : '350 5th Ave');
      await L.typeText(p, 'to', w === 'to' ? txt : '350 5th Ave');
      await p.click(T('walk-go'));
      await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 60000 });
      await p.waitForTimeout(400);
      const m = await L.msg(p); const st = await L.routeState(p); const r = await L.rows(p);
      const ok = !st.hasLineEl && !r.length && /not found|Corner not found/i.test(m);
      rec('unknown', `"${txt}" as ${w}`, ok, `msg="${m}" line=${st.hasLineEl} rows=${r.length}`);
    }
  }
  await ctx.close();
}

async function geo() {
  // inside
  for (const w of ['from', 'to']) {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 } }); allLogs.push(log);
    located.push({ lat: 40.7359, lng: -73.9911 });
    const other = w === 'from' ? 'to' : 'from';
    await L.setEnd(p, ctx, w, { type: 'locate', lat: 40.7359, lng: -73.9911 });
    await L.typeText(p, other, 'Wall St & Broadway');
    await L.go(p);
    const st = await L.routeState(p);
    const pt = w === 'from' ? st.first : st.last;
    rec('geo', `inside Manhattan as ${w}`, st.hasLineEl && L.metres(pt, { lat: 40.7359, lng: -73.9911 }) < 150, `status="${await L.status(p, w)}" msg="${await L.msg(p)}"`);
    await ctx.close();
  }
  // outside (NJ)
  {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.744, longitude: -74.029, accuracy: 20 } }); allLogs.push(log);
    located.push({ lat: 40.744, lng: -74.029 });
    await p.click(T('walk-from-locate')); await p.waitForTimeout(800);
    const s1 = await L.status(p, 'from');
    await L.typeText(p, 'to', 'Wall St & Broadway');
    await L.go(p);
    const m = await L.msg(p); const st = await L.routeState(p);
    rec('geo', 'New Jersey rejected as outside', !st.hasLineEl && /outside/i.test(m), `status after locate="${s1}" go msg="${m}"`);
    await ctx.close();
  }
  // 500 m accuracy
  {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 500 } }); allLogs.push(log);
    await p.click(T('walk-from-locate')); await p.waitForTimeout(800);
    const s = await L.status(p, 'from'); const v = await p.inputValue(T('walk-from'));
    rec('geo', '500 m accuracy rejected', /too rough/i.test(s) && v === '', `status="${s}" box="${v}"`);
    await ctx.close();
  }
  // denied
  {
    const { ctx, p, log } = await L.open({}); allLogs.push(log);
    await ctx.clearPermissions();
    await p.click(T('walk-from-locate')); await p.waitForTimeout(1500);
    const s = await L.status(p, 'from');
    rec('geo', 'permission denied gives clear message', /turned off|not allowed|denied/i.test(s), `status="${s}"`);
    await ctx.close();
  }
  // slow answer, then user types before it arrives
  {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 }, geoDelay: 4000 }); allLogs.push(log);
    await p.click(T('walk-from-locate')); await p.waitForTimeout(300);
    const s0 = await L.status(p, 'from');
    await L.typeText(p, 'from', 'Houston & Bowery');
    await L.typeText(p, 'to', 'Wall St & Broadway');
    await p.waitForTimeout(5000);
    const v = await p.inputValue(T('walk-from')); const st = await L.routeState(p);
    rec('geo', 'slow answer then typing: typed value kept, no route', v === 'Houston & Bowery' && !st.hasLineEl && !st.markers.some((m) => m.color === '#2e7d32'), `status before="${s0}" box="${v}" line=${st.hasLineEl} markers=${JSON.stringify(st.markers)} status now="${await L.status(p, 'from')}"`);
    // variant: tap My location on From, then tap an interest / type in To (not From) while waiting
    await p.fill(T('walk-from'), '');
    await p.click(T('walk-from-locate')); await p.waitForTimeout(300);
    await L.typeText(p, 'to', 'Houston & Bowery');
    await p.waitForTimeout(5000);
    const s2 = await L.status(p, 'from'); const v2 = await p.inputValue(T('walk-from'));
    rec('geo', 'slow answer then typing in the OTHER box: From status resolves', !/Finding/.test(s2), `From status="${s2}" From box="${v2}" (location answer was dropped)`);
    await p.click(T('walk-from-locate')); await p.waitForTimeout(300);
    await (await p.$(T('walk-interest'))).click();
    await p.waitForTimeout(5000);
    rec('geo', 'slow answer then interest tap: From status resolves', !/Finding/.test(await L.status(p, 'from')), `From status="${await L.status(p, 'from')}" box="${await p.inputValue(T('walk-from'))}"`);
    await ctx.close();
  }
}

async function stale() {
  // a) Go then change From quickly (graph still loading on a slow link)
  {
    const { ctx, p, log } = await L.open({ throttle: L.SLOW, noWaitInterests: true }); allLogs.push(log);
    await p.waitForSelector(T('walk-interest'), { timeout: 90000 });
    await p.fill(T('walk-from'), 'Houston & Bowery'); await p.fill(T('walk-to'), 'Wall St & Broadway');
    await p.click(T('walk-go')); await p.waitForTimeout(150);
    await p.fill(T('walk-from'), '5th Ave & 14th St');
    await p.waitForTimeout(40000);
    const st = await L.routeState(p); const r = await L.rows(p); const m = await L.msg(p);
    rec('stale', 'Go then change From quickly (slow net): no route/list', !st.hasLineEl && !r.length && !/Making/.test(m), `line=${st.hasLineEl} rows=${r.length} msg="${m}"`);
    // b) Go then change year mid-route
    await p.fill(T('walk-from'), 'Houston & Bowery');
    await p.waitForTimeout(400);
    await p.click(T('walk-go')); await p.waitForTimeout(50);
    await p.selectOption(T('era-picker'), '1902');
    await p.waitForTimeout(15000);
    const st2 = await L.routeState(p); const r2 = await L.rows(p);
    rec('stale', 'Go then change year at once: no route/list', !st2.hasLineEl && !r2.length, `line=${st2.hasLineEl} rows=${r2.length} msg="${await L.msg(p)}" from="${await p.inputValue(T('walk-from'))}"`);
    await ctx.close();
  }
  // c) after a drawn route: every change clears it
  {
    const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 } }); allLogs.push(log);
    const steps = [
      ['type in From', async () => { await p.type(T('walk-from'), 'x'); await p.waitForTimeout(400); }],
      ['type in To', async () => { await p.type(T('walk-to'), 'x'); await p.waitForTimeout(400); }],
      ['year change', async () => { await p.selectOption(T('era-picker'), (await p.inputValue(T('era-picker'))) === '1877' ? '1852' : '1877'); await p.waitForTimeout(1500); }],
      ['interest tap', async () => { await (await p.$(T('walk-interest'))).click(); }],
      ['My location', async () => { await p.click(T('walk-to-locate')); await p.waitForTimeout(800); }],
      ['Pick on map', async () => { await p.click(T('walk-to-pick')); await p.waitForTimeout(400); }],
      ['Clear route', async () => { await p.click(T('walk-show-all')); }],
    ];
    for (const [label, act] of steps) {
      await L.typeText(p, 'from', 'Houston & Bowery'); await L.typeText(p, 'to', 'Wall St & Broadway');
      await L.go(p);
      const before = await L.routeState(p);
      await act();
      const st = await L.routeState(p); const r = await L.rows(p); const m = await L.msg(p);
      const pins = await p.$$eval('.leaflet-marker-icon', (l) => l.filter((x) => x.style.display !== 'none' && x.style.opacity !== '0').length);
      rec('stale', `route then ${label}: cleared`, before.hasLineEl && !st.hasLineEl && !r.length && !m.trim(), `before line=${before.hasLineEl}; after line=${st.hasLineEl} rows=${r.length} msg="${m}" visible pins=${pins}`);
      if (label === 'year change') {
        // year change keeps typed text
        rec('stale', 'year change keeps typed text', (await p.inputValue(T('walk-from'))) === 'Houston & Bowery', `from="${await p.inputValue(T('walk-from'))}"`);
      }
    }
    // d) Pick on map pending, then guest types instead; a later map tap must not overwrite the typed text
    await p.click(T('walk-from-pick')); await p.waitForTimeout(400);
    await L.typeText(p, 'from', 'Houston & Bowery');
    await L.tapMap(p, 40.7428, -73.9928);
    const v = await p.inputValue(T('walk-from'));
    rec('stale', 'Pick on map, then type, then tap map (pan): typed text kept', v === 'Houston & Bowery', `From box after tap="${v}" status="${await L.status(p, 'from')}"`);
    // e) Pick on map for From, then press Go with typed values; tapping the map after the route
    await L.typeText(p, 'from', 'Houston & Bowery'); await L.typeText(p, 'to', 'Wall St & Broadway');
    await p.click(T('walk-to-pick')); await p.waitForTimeout(300);
    await L.typeText(p, 'to', 'Wall St & Broadway');
    await L.go(p);
    const had = (await L.routeState(p)).hasLineEl;
    await L.tapMap(p, 40.72, -74.0);
    rec('stale', 'Pick on map abandoned, Go, then map tap: route survives & To kept', had && (await L.routeState(p)).hasLineEl && (await p.inputValue(T('walk-to'))) === 'Wall St & Broadway', `route before tap=${had}; after: line=${(await L.routeState(p)).hasLineEl} To="${await p.inputValue(T('walk-to'))}"`);
    await ctx.close();
  }
}

async function addr() {
  // slow load: "Loading addresses..." shows, then resolves
  {
    const { ctx, p, log } = await L.open({ throttle: L.SLOW, noWaitInterests: true }); allLogs.push(log);
    await p.waitForSelector(T('walk-interest'), { timeout: 90000 });
    await p.type(T('walk-from'), '350 5th Ave', { delay: 30 });
    await p.waitForTimeout(600);
    const s = await L.status(p, 'from');
    rec('addr', 'slow net: "Loading addresses..." shows', /Loading addresses/.test(s), `status="${s}"`);
    await p.waitForFunction((sel) => !/Loading/.test(document.querySelector(sel).textContent), T('walk-from-status'), { timeout: 120000 }).catch(() => {});
    const sugg = await L.choices(p, 'from');
    rec('addr', 'slow net: address resolves after load', sugg.length > 0, `status="${await L.status(p, 'from')}" suggestions=${JSON.stringify(sugg)}`);
    // change text to a corner while a fresh load would be running: tested in failing case below
    await ctx.close();
  }
  // failing load
  {
    const { ctx, p, log } = await L.open({ block: /addresses\.v1\.json/ }); allLogs.push(log);
    await L.typeText(p, 'from', '350 5th Ave'); await p.waitForTimeout(1500);
    const s = await L.status(p, 'from');
    rec('addr', 'blocked: typing message says try a corner / Pick on map', /could not load.*corner.*Pick on map/i.test(s) && !/not found/i.test(s), `status="${s}"`);
    await L.typeText(p, 'to', 'Houston & Bowery');
    await p.click(T('walk-go'));
    await p.waitForFunction((x) => { const t = document.querySelector(x).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 30000 });
    const m = await L.msg(p);
    rec('addr', 'blocked: Go message says try a corner / Pick on map, no route', /could not load.*corner.*Pick on map/i.test(m) && !(await L.routeState(p)).hasLineEl, `msg="${m}"`);
    await L.typeText(p, 'from', 'Wall St & Broadway');
    await L.go(p);
    const st = await L.routeState(p);
    rec('addr', 'blocked: corners still route', st.hasLineEl, `msg="${await L.msg(p)}"`);
    await ctx.close();
  }
}

async function water() {
  const { ctx, p, log } = await L.open({}); allLogs.push(log);
  for (const [w, other] of [['from', 'to'], ['to', 'from']]) {
    await L.setEnd(p, ctx, w, { type: 'map', lat: 40.745, lng: -74.0185 });
    await L.typeText(p, other, 'Houston & Bowery');
    await p.click(T('walk-go'));
    await p.waitForFunction((x) => { const t = document.querySelector(x).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 30000 });
    const m = await L.msg(p); const st = await L.routeState(p);
    rec('water', `Hudson pick as ${w} rejected`, /outside/i.test(m) && !st.hasLineEl && !(await p.isVisible(T('walk-confirm'))), `msg="${m}"`);
  }
  for (const [w, other] of [['from', 'to'], ['to', 'from']]) {
    await L.setEnd(p, ctx, w, { type: 'map', lat: 40.7812, lng: -73.9665 });
    await L.typeText(p, other, '5th Ave & 59th St');
    const asked = await L.go(p, { confirm: false });
    const noLineYet = !(await L.routeState(p)).hasLineEl;
    rec('water', `Great Lawn as ${w} asks confirm`, !!asked && noLineYet, `asked="${asked}" line before yes=${!noLineYet}`);
    if (asked) {
      await p.click(T('walk-confirm'));
      await p.waitForTimeout(1500);
      const st = await L.routeState(p); const r = await L.rows(p);
      rec('water', `Great Lawn as ${w} routes after Yes`, st.hasLineEl && st.inView && r[0].startsWith('Start:') && r[r.length - 1].startsWith('End:'), `msg="${await L.msg(p)}" confirmHidden=${!(await p.isVisible(T('walk-confirm')))}`);
    }
  }
  // East River and Brooklyn
  for (const [n, la, ln] of [['East River', 40.7300, -73.9680], ['Brooklyn', 40.7000, -73.9900]]) {
    await L.setEnd(p, ctx, 'from', { type: 'map', lat: la, lng: ln });
    await L.typeText(p, 'to', 'Houston & Bowery');
    await p.click(T('walk-go'));
    await p.waitForFunction((x) => { const t = document.querySelector(x).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 30000 });
    rec('water', `${n} pick rejected`, /outside/i.test(await L.msg(p)), `msg="${await L.msg(p)}"`);
  }
  await ctx.close();
}

async function privacy() {
  // Global checks across every page opened in this run.
  const tryText = [];
  const { ctx, p, log } = await L.open({ grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 } }); allLogs.push(log);
  const url0 = p.url();
  for (const y of ['1852', '1902', '1877']) {
    await p.selectOption(T('era-picker'), y); await p.waitForTimeout(1200);
    tryText.push(await p.evaluate(() => ({ text: /try this route/i.test(document.body.innerText), tid: !!document.querySelector('[data-testid="try-route"]') })));
    await L.typeText(p, 'from', '350 5th Ave'); await L.typeText(p, 'to', 'Broadway & 10th');
    await p.click(T('walk-go')); await p.waitForTimeout(1500);
    const c = await p.$(T('walk-to-choice')); if (c) await c.click();
    await L.setEnd(p, ctx, 'to', { type: 'locate', lat: 40.7359, lng: -73.9911 });
    await L.go(p);
    tryText.push(await p.evaluate(() => ({ text: /try this route/i.test(document.body.innerText), tid: !!document.querySelector('[data-testid="try-route"]') })));
  }
  const html = await (await fetch(L.BASE)).text();
  rec('privacy', 'no "Try this route" text or try-route testid', tryText.every((x) => !x.text && !x.tid) && !/try this route|try-route/i.test(html), JSON.stringify(tryText.filter((x) => x.text || x.tid)));
  const stor = await p.evaluate(async () => ({ ls: localStorage.length, ss: sessionStorage.length, cookie: document.cookie, idb: indexedDB.databases ? (await indexedDB.databases()).length : 'n/a', caches: (await caches.keys()).length }));
  const cookies = await ctx.cookies();
  rec('privacy', 'no storage/cookies written (this page)', !stor.ls && !stor.ss && !stor.cookie && !cookies.length && !stor.idb && !stor.caches, JSON.stringify(stor) + ` ctxCookies=${cookies.length}`);
  rec('privacy', 'URL never changed', p.url() === url0 && log.navs.every((u) => u === url0), `navs=${JSON.stringify([...new Set(log.navs)])}`);
  await ctx.close();
}

function globalNet() {
  const reqs = allLogs.flatMap((l) => l.requests);
  const bad = reqs.filter((r) => { const u = new URL(r.url); return !(u.origin === 'http://localhost:8799' || /^[a-z]\.tile\.openstreetmap\.org$|^tile\.openstreetmap\.org$/.test(u.hostname)); });
  rec('privacy', 'requests only to localhost:8799 and OSM tiles', !bad.length, `${reqs.length} requests, tiles routed=${allLogs.reduce((t, l) => t + l.tiles, 0)}; bad=${JSON.stringify(bad.slice(0, 5).map((r) => r.url))}`);
  const needles = [];
  typed.forEach((t) => { needles.push(t, encodeURIComponent(t), t.replace(/ /g, '+')); });
  located.forEach((pt) => { needles.push(String(pt.lat), String(pt.lng), pt.lat.toFixed(3), pt.lng.toFixed(3)); });
  const leak = [];
  reqs.forEach((r) => { const hay = r.url + ' ' + r.body + ' ' + JSON.stringify(r.headers); needles.forEach((n) => { if (n.length > 2 && hay.toLowerCase().includes(n.toLowerCase())) leak.push(`${n} in ${r.url}`); }); });
  rec('privacy', 'no request carries typed text or location', !leak.length, leak.slice(0, 5).join(' | '));
  const methods = [...new Set(reqs.map((r) => r.method))];
  rec('privacy', 'only GET requests', methods.every((m) => m === 'GET'), methods.join(','));
  const errs = allLogs.flatMap((l) => l.errors); const cons = allLogs.flatMap((l) => l.consoleErrors);
  rec('errors', 'no page errors', !errs.length, errs.slice(0, 5).join(' | '));
  const consReal = cons.filter((c) => !/addresses\.v1\.json|ERR_FAILED/.test(c));
  rec('errors', 'no console errors (excl. the deliberately blocked file)', !consReal.length, `${cons.length} total; ${consReal.slice(0, 5).join(' | ')}`);
}

(async () => {
  const want = process.argv.slice(2);
  const all = { routes, choices: choiceTests, unknown, geo, stale, addr, water, privacy };
  await L.launch();
  for (const [k, fn] of Object.entries(all)) {
    if (want.length && !want.includes(k)) continue;
    try { await fn(); } catch (e) { rec(k, 'section crashed', false, String(e).split('\n').slice(0, 3).join(' ')); }
  }
  globalNet();
  await L.close();
  fs.writeFileSync(`${OUT}/results-${want.join('-') || 'all'}.json`, JSON.stringify(results, null, 1));
  const fails = results.filter((r) => !r.pass);
  console.log(`\n${results.length - fails.length}/${results.length} pass`);
})();
// Dec 20 (builder): case 2 changed from '9999 Broadway' to '351 5th Ave' after fix F1: 9999 Broadway's nearest numbers are all in Marble Hill (off the street map), so it now says the number is not listed instead of offering choices.
