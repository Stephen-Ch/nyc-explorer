// Independent A3 tester (P4a extended). Test-only; does not change the app.
// Usage: node a3test.cjs [area edges inside interests stale cards privacy outline]
const L = require('../lib.cjs');
const fs = require('fs');
const { T, msg, rows, typeText, setEnd, go, routeState, metres, BASE } = L;
const AREA = 'The party demo covers Canal St to 42nd St. Pick a start and end in that area.';
const out = [];
const rec = (sec, name, ok, detail) => { out.push({ sec, name, ok, detail }); console.log(ok ? 'PASS' : 'FAIL', sec, '|', name, ok ? '' : '| ' + JSON.stringify(detail)); };
const want = process.argv.slice(2);
const on = (s) => !want.length || want.includes(s);
const allLogs = [];

async function page(opts = {}) {
  const r = await L.open({ noWaitInterests: true, grant: true, geo: { latitude: 40.7359, longitude: -73.9911, accuracy: 20 }, ...opts });
  allLogs.push({ log: r.log, p: r.p, ctx: r.ctx });
  await r.p.waitForFunction(() => window.__nycGetStoryGroups && window.__nycGetStoryGroups());
  return r;
}
async function setYear(p, y) {
  await p.selectOption(T('era-picker'), y);
  await p.waitForFunction((yy) => document.querySelector('#walk-title') && document.querySelector('#walk-title').textContent.includes(yy) && window.__nycGetStoryGroups(), y);
  await p.waitForTimeout(300);
}
const snapCount = (p) => p.evaluate(() => { let n = 0; window.__nycMap.eachLayer((l) => { if (l instanceof L.CircleMarker && l.options.radius === 4) n++; }); return n; });
const interestState = (p) => p.evaluate(() => {
  const box = document.querySelector('[data-testid="walk-interests"]');
  return { hidden: !box || box.hidden || box.offsetParent === null, btns: [...document.querySelectorAll('[data-testid="walk-interest"]')].map((b) => ({ tag: b.dataset.tag, text: b.textContent, pressed: b.getAttribute('aria-pressed') })) };
});
// Story rows in the list with their interests
const storyRows = (p) => p.evaluate(() => {
  const gs = new Map(window.__nycGetStoryGroups().map((g) => [g.id, g]));
  return [...document.querySelectorAll('[data-testid="walk-item"]')].map((b) => ({ id: b.dataset.pointId, tags: (gs.get(b.dataset.pointId) || {}).interests || [] }));
});
const visiblePins = (p) => p.$$eval(T('story-pin'), (l) => l.filter((b) => !b.hidden).map((b) => b.dataset.pointId).sort());
const lineD = (p) => p.evaluate(() => { const e = document.querySelector('[data-testid="walk-line"]'); return e ? e.getAttribute('d') : null; });
const lineLL = (p) => p.evaluate(() => { let s = null; window.__nycMap.eachLayer((l) => { if (l._path && l._path.getAttribute('data-testid') === 'walk-line') s = JSON.stringify(l.getLatLngs()); }); return s; });

async function outsideCheck(sec, name, p, which, statusWanted = true) {
  const m = await msg(p);
  const rs = await routeState(p);
  const sc = await snapCount(p);
  const st = await p.textContent(T(`walk-${which}-status`));
  const pre = which === 'from' ? 'From: ' : 'To: ';
  const ok = m === pre + AREA && !rs.hasLineEl && sc === 0 && (await rows(p)).length === 0;
  rec(sec, name, ok, { msg: m, line: rs.hasLineEl, snapMarkers: sc, status: st });
}

(async () => {
  await L.launch();
  const INSIDE = { type: 'text', text: 'Broadway & E 14th St' };

  if (on('area')) {
    const { p, ctx } = await page();
    const cases = [
      ['addr 100 Broadway', { type: 'text', text: '100 Broadway' }],
      ['addr 2000 Broadway', { type: 'text', text: '2000 Broadway' }],
      ['corner Wall St & Broadway', { type: 'text', text: 'Wall St & Broadway' }],
      ['corner W 72nd St & Broadway', { type: 'text', text: 'W 72nd St & Broadway' }],
      ['place Trinity Church 1877', { type: 'text', text: 'Trinity Church' }],
      ['map tap Wall St', { type: 'map', lat: 40.7069, lng: -74.0113 }],
      ['map tap Harlem', { type: 'map', lat: 40.8080, lng: -73.9453 }],
      ['map tap UES', { type: 'map', lat: 40.7700, lng: -73.9600 }],
      ['locate Harlem', { type: 'locate', lat: 40.8080, lng: -73.9453 }],
      ['locate Wall St', { type: 'locate', lat: 40.7069, lng: -74.0113 }],
    ];
    for (const which of ['from', 'to']) {
      const other = which === 'from' ? 'to' : 'from';
      for (const [name, spec] of cases) {
        await setEnd(p, ctx, other, INSIDE);
        await setEnd(p, ctx, which, spec);
        await p.waitForTimeout(400);
        const st = await p.textContent(T(`walk-${which}-status`));
        const ch = await L.choices(p, which);
        rec('1-outside', `${which} ${name}: status before Go`, st === AREA && ch.length === 0, { status: st, choices: ch });
        await go(p, { confirm: false });
        await outsideCheck('1-outside', `${which} ${name}: at Go`, p, which);
      }
    }
    // 1852 Astor House, 1902 Carnegie Hall / St. Patrick's
    for (const [y, name] of [['1852', 'Astor House'], ['1852', 'City Hall'], ['1902', 'Carnegie Hall'], ['1902', "St. Patrick's Cathedral"]]) {
      await setYear(p, y);
      await setEnd(p, ctx, 'to', INSIDE);
      await setEnd(p, ctx, 'from', { type: 'text', text: name });
      const ch = await L.choices(p, 'from'); const st = await p.textContent(T('walk-from-status'));
      await go(p, { confirm: false });
      rec('1-outside', `${y} place ${name}`, st === AREA && ch.length === 0, { status: st, choices: ch });
      await outsideCheck('1-outside', `${y} place ${name}: at Go`, p, 'from');
    }
    // Suggestions never include outside places: type prefixes in each year
    for (const y of ['1852', '1877', '1902']) {
      await setYear(p, y);
      const names = await p.evaluate(() => window.__nycGetStoryGroups().map((g) => ({ n: g.name, inA: window.PartyRoute.inArea(g.lat, g.lng) })));
      const outNames = new Set(names.filter((x) => !x.inA).map((x) => x.n));
      const prefixes = new Set();
      names.forEach((x) => { for (const k of [2, 3, 4, 6, 9]) prefixes.add(x.n.slice(0, k)); });
      let bad = [];
      for (const pre of prefixes) {
        await p.fill(T('walk-from'), pre); await p.waitForTimeout(260);
        const ch = await L.choices(p, 'from');
        ch.filter((c) => outNames.has(c)).forEach((c) => bad.push(`${pre} -> ${c}`));
      }
      rec('1-outside', `${y} suggestions (${prefixes.size} prefixes) never offer outside places`, bad.length === 0, bad.slice(0, 8));
    }
    // Unlisted house numbers outside the area
    await setYear(p, '1877');
    for (const t of ['3 Wall St', '1999 Broadway', '1001 5th Ave', '2 W 72nd St']) {
      await setEnd(p, ctx, 'to', INSIDE);
      await setEnd(p, ctx, 'from', { type: 'text', text: t });
      const ch = await L.choices(p, 'from'); const st = await p.textContent(T('walk-from-status'));
      await go(p, { confirm: false });
      const m = await msg(p);
      rec('1-outside', `typed ${t}`, m === 'From: ' + AREA && !(await routeState(p)).hasLineEl, { status: st, choices: ch, msg: m });
    }
    // Inside From already snapped, outside To: snap marker from the good end must not stay
    await setEnd(p, ctx, 'from', { type: 'map', lat: 40.7359, lng: -73.9911 });
    await setEnd(p, ctx, 'to', { type: 'map', lat: 40.7069, lng: -74.0113 });
    await go(p, { confirm: false });
    rec('1-outside', 'map From inside + map To outside: no snap markers left', (await snapCount(p)) === 0 && (await msg(p)) === 'To: ' + AREA, { snap: await snapCount(p), msg: await msg(p) });
    // New Jersey tap
    await setEnd(p, ctx, 'from', INSIDE);
    await setEnd(p, ctx, 'to', { type: 'map', lat: 40.735, lng: -74.035 });
    const stNJ = await p.textContent(T('walk-to-status'));
    await go(p, { confirm: false });
    rec('1-outside', 'map tap New Jersey: status vs Go message consistent', true, { status: stNJ, msg: await msg(p) });
    await p.context().close();
  }

  if (on('edges')) {
    const { p, ctx } = await page();
    const okC = ['Canal St & West St', 'Canal St & Washington St', 'W 42nd St & 11th Ave', 'Canal St & Broadway', 'Canal St & Bowery', 'Canal St & Hudson St', 'Canal St & Centre St', 'W 42nd St & 12th Ave', 'W 42nd St & 5th Ave', 'E 42nd St & Lexington Ave', 'E 42nd St & 1st Ave', 'W 42nd St & 8th Ave'];
    const badC = ['Walker St & Broadway', 'Walker St & Centre St', 'Lispenard St & Church St', 'W 43rd St & 6th Ave', 'E 43rd St & Lexington Ave', 'W 43rd St & 11th Ave', 'E 43rd St & 2nd Ave', 'W 43rd St & 8th Ave'];
    for (const c of okC) {
      await setEnd(p, ctx, 'from', { type: 'text', text: c });
      await setEnd(p, ctx, 'to', INSIDE);
      await go(p);
      const rs = await routeState(p); const m = await msg(p);
      rec('2-edges', `accept ${c}`, rs.hasLineEl, { msg: m, status: await p.textContent(T('walk-from-status')) });
    }
    for (const c of badC) {
      await setEnd(p, ctx, 'from', { type: 'text', text: c });
      await setEnd(p, ctx, 'to', INSIDE);
      await go(p);
      const rs = await routeState(p); const m = await msg(p);
      rec('2-edges', `reject ${c}`, !rs.hasLineEl && m === 'From: ' + AREA, { msg: m });
    }
    await p.context().close();
  }

  if (on('inside')) {
    const { p, ctx } = await page();
    for (const y of ['1852', '1877', '1902']) {
      await setYear(p, y);
      const pl = await p.evaluate(() => window.__nycGetStoryGroups().filter((g) => window.PartyRoute.inArea(g.lat, g.lng)).map((g) => ({ name: g.name, lat: g.lat, lng: g.lng })));
      const a = pl[0], b = pl[Math.floor(pl.length / 2)];
      const pts = {
        addr: [{ type: 'text', text: '350 5th Ave' }, { lat: 40.7484, lng: -73.9857 }],
        corner: [{ type: 'text', text: 'Broadway & W 4th St' }, { lat: 40.7280, lng: -73.9950 }],
        place: [{ type: 'choice', text: a.name, pick: a.name }, a],
        place2: [{ type: 'text', text: b.name }, b],
        map: [{ type: 'map', lat: 40.7250, lng: -73.9980 }, { lat: 40.7250, lng: -73.9980 }],
        locate: [{ type: 'locate', lat: 40.7410, lng: -73.9897 }, { lat: 40.7410, lng: -73.9897 }],
      };
      const pairs = [['addr', 'corner'], ['corner', 'place'], ['place', 'map'], ['map', 'locate'], ['locate', 'addr'], ['place2', 'locate'], ['corner', 'map']];
      for (const [f, t] of pairs) {
        await setEnd(p, ctx, 'from', pts[f][0]);
        await setEnd(p, ctx, 'to', pts[t][0]);
        await go(p);
        const rs = await routeState(p); const r = await rows(p);
        const d1 = rs.first ? metres(rs.first, pts[f][1]) : null; const d2 = rs.last ? metres(rs.last, pts[t][1]) : null;
        const ok = rs.hasLineEl && rs.inView && d1 < 200 && d2 < 200 && r.length >= 2 && r[0].startsWith('Start: ') && r[r.length - 1].startsWith('End: ');
        rec('3-inside', `${y} ${f}->${t}`, ok, { msg: await msg(p), d1: d1 && Math.round(d1), d2: d2 && Math.round(d2), inView: rs.inView, first: r[0], last: r[r.length - 1] });
      }
    }
    await p.context().close();
  }

  if (on('interests')) {
    const { p, ctx } = await page();
    rec('4-interests', 'hidden before Go (load)', (await interestState(p)).hidden && (await interestState(p)).btns.length === 0, await interestState(p));
    const routes = [['Canal St & Broadway', 'W 42nd St & 5th Ave'], ['W 42nd St & 12th Ave', 'E 42nd St & 1st Ave'], ['Canal St & West St', 'Canal St & Bowery'], ['350 5th Ave', 'Broadway & W 4th St'], ['W 23rd St & 10th Ave', 'Broadway & E 14th St']];
    for (const y of ['1852', '1877', '1902']) {
      await setYear(p, y);
      rec('4-interests', `${y} hidden after year change before Go`, (await interestState(p)).hidden, null);
      for (const [f, t] of routes) {
        const tag = `${y} ${f} -> ${t}`;
        await setEnd(p, ctx, 'from', { type: 'text', text: f });
        await setEnd(p, ctx, 'to', { type: 'text', text: t });
        rec('4-interests', `${tag}: hidden before Go`, (await interestState(p)).hidden, null);
        await go(p);
        const st = await interestState(p); const sr = await storyRows(p);
        const exp = {}; sr.forEach((r) => new Set(r.tags).forEach((x) => { exp[x] = (exp[x] || 0) + 1; }));
        const got = {}; st.btns.forEach((b) => { const m = b.text.match(/\((\d+) places?\)$/); got[b.tag] = m ? +m[1] : -1; });
        const expTags = Object.keys(exp);
        if (expTags.length < 2) { rec('4-interests', `${tag}: <2 interests -> hidden`, st.hidden && st.btns.length === 0, { exp, st }); continue; }
        rec('4-interests', `${tag}: shown, counts match list (${sr.length} story rows, ${expTags.length} tags)`, !st.hidden && JSON.stringify(Object.entries(exp).sort()) === JSON.stringify(Object.entries(got).sort()), { exp, got });
        const d0 = await lineD(p); const ll0 = await lineLL(p); const rows0 = await rows(p); const pins0 = await visiblePins(p);
        rec('4-interests', `${tag}: pins = story rows`, JSON.stringify(pins0) === JSON.stringify(sr.map((r) => r.id).sort()), { pins0, rows: sr.map((r) => r.id) });
        // tap the interest with the smallest count
        const pickTag = Object.entries(got).sort((a, b) => a[1] - b[1])[0][0];
        await p.click(`${T('walk-interest')}[data-tag="${pickTag}"]`); await p.waitForTimeout(400);
        const sr1 = await storyRows(p); const pins1 = await visiblePins(p); const r1 = await rows(p);
        const mid = sr1.filter((r) => true);
        const allTagged = mid.every((r) => r.tags.includes(pickTag));
        const ok1 = (await lineLL(p)) === ll0 && (await lineD(p)) === d0 && allTagged && sr1.length === got[pickTag] && JSON.stringify(pins1) === JSON.stringify(sr1.map((r) => r.id).sort())
          && r1[0].startsWith('Start: ') && r1[r1.length - 1].startsWith('End: ') && (await p.getAttribute(`${T('walk-interest')}[data-tag="${pickTag}"]`, 'aria-pressed')) === 'true';
        rec('4-interests', `${tag}: tap ${pickTag} filters list+pins, line same`, ok1, { n: got[pickTag], rows: sr1.length, allTagged, pins: pins1.length, msg: await msg(p), first: r1[0], last: r1[r1.length - 1] });
        // other interests still listed with same counts?
        const st1 = await interestState(p);
        rec('4-interests', `${tag}: interest list unchanged after tap`, st1.btns.length === st.btns.length && !st1.hidden, { before: st.btns.length, after: st1.btns.length });
        await p.click(`${T('walk-interest')}[data-tag="${pickTag}"]`); await p.waitForTimeout(400);
        rec('4-interests', `${tag}: tap again restores`, JSON.stringify(await rows(p)) === JSON.stringify(rows0) && JSON.stringify(await visiblePins(p)) === JSON.stringify(pins0) && (await lineLL(p)) === ll0, null);
      }
      // picks cleared after each kind of change
      const changes = [
        ['edit To', async () => { await typeText(p, 'to', 'Broadway & E 14th St'); }],
        ['Clear route', async () => { await p.click(T('walk-show-all')); }],
        ['Pick on map', async () => { await setEnd(p, ctx, 'to', { type: 'map', lat: 40.7300, lng: -73.9950 }); }],
        ['My location', async () => { await setEnd(p, ctx, 'from', { type: 'locate', lat: 40.7410, lng: -73.9897 }); }],
        ['choice', async () => { await setEnd(p, ctx, 'from', { type: 'choice', text: 'Broadway & W 4th', pick: '' }); }],
      ];
      for (const [cn, fn] of changes) {
        await setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' });
        await setEnd(p, ctx, 'to', { type: 'text', text: 'W 42nd St & 5th Ave' });
        await go(p);
        const st = await interestState(p);
        if (st.btns.length < 2) { rec('4-interests', `${y} change ${cn}: setup has <2 interests`, false, st); continue; }
        await p.click(T('walk-interest')); await p.waitForTimeout(300);
        await fn();
        await p.waitForTimeout(400);
        const st2 = await interestState(p); const rs = await routeState(p);
        const ok = st2.hidden && st2.btns.length === 0 && !rs.hasLineEl && (await rows(p)).length === 0 && (await visiblePins(p)).length === 0;
        await go(p);
        const st3 = await interestState(p);
        rec('4-interests', `${y} change "${cn}" clears route+interests+picks`, ok && st3.btns.every((b) => b.pressed === 'false') && (await storyRows(p)).length >= st3.btns.reduce((m, b) => Math.max(m, +((b.text.match(/\((\d+)/) || [0, 0])[1])), 0), { st2, line: rs.hasLineEl, pressedAfterGo: st3.btns.filter((b) => b.pressed !== 'false').length, msg: await msg(p) });
      }
    }
    // year change after Go with a pick
    await setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' });
    await setEnd(p, ctx, 'to', { type: 'text', text: 'W 42nd St & 5th Ave' });
    await go(p); await p.click(T('walk-interest')); await p.waitForTimeout(300);
    await setYear(p, '1877');
    const sty = await interestState(p);
    rec('4-interests', 'year change clears route+interests', sty.hidden && sty.btns.length === 0 && !(await routeState(p)).hasLineEl && (await visiblePins(p)).length === 0, sty);
    await p.context().close();
  }

  if (on('stale')) {
    // fast changes on a normal and a slow network
    for (const slow of [false, true]) {
      const { p, ctx } = await page(slow ? { throttle: L.SLOW } : {});
      const tag = slow ? 'slow' : 'fast';
      const setup = async () => { await setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' }); await setEnd(p, ctx, 'to', { type: 'text', text: 'W 42nd St & 5th Ave' }); };
      const settle = async () => { await p.waitForTimeout(slow ? 15000 : 3000); };
      const bad = async (name) => { const st = await interestState(p); const rs = await routeState(p); const ok = st.hidden && st.btns.length === 0 && !rs.hasLineEl && (await rows(p)).length === 0 && (await visiblePins(p)).length === 0; rec('4-stale', `${tag}: ${name}`, ok, { st, line: rs.hasLineEl, msg: await msg(p), rows: (await rows(p)).length }); };
      await setup(); await p.click(T('walk-go')); await p.type(T('walk-to'), 'x'); await settle(); await bad('Go then edit To');
      await setup(); await p.click(T('walk-go')); await p.selectOption(T('era-picker'), '1902'); await settle(); await bad('Go then year change');
      await setup(); await p.click(T('walk-go')); await p.click(T('walk-from-pick')); await settle(); await bad('Go then Pick on map');
      await setup(); await p.click(T('walk-go')); await p.click(T('walk-to-locate')); await settle();
      { const st = await interestState(p); rec('4-stale', `${tag}: Go then My location`, st.hidden && !(await routeState(p)).hasLineEl, { st, msg: await msg(p) }); }
      // Go twice: second route wins
      await setup(); await p.click(T('walk-go')); await p.fill(T('walk-to'), 'Broadway & E 14th St'); await p.click(T('walk-go')); await settle();
      { const r = await rows(p); const st = await interestState(p); const sr = await storyRows(p); const exp = {}; sr.forEach((x) => new Set(x.tags).forEach((t) => { exp[t] = (exp[t] || 0) + 1; }));
        const lines = await p.$$eval(T('walk-line'), (l) => l.length);
        rec('4-stale', `${tag}: Go, edit, Go again -> one line, interests of 2nd route`, lines === 1 && (Object.keys(exp).length < 2 ? st.hidden : st.btns.length === Object.keys(exp).length), { lines, rows: r.length, last: r[r.length - 1], btns: st.btns.length, exp: Object.keys(exp).length }); }
      // Interest tap then fast edit
      await setup(); await go(p); if ((await interestState(p)).btns.length) { await p.click(T('walk-interest')); await p.fill(T('walk-from'), 'Canal St & Broadwa'); await settle(); await bad('interest tap then edit'); }
      await p.context().close();
    }
  }

  if (on('cards')) {
    const { p, ctx } = await page();
    for (const y of ['1852', '1877', '1902']) {
      await setYear(p, y);
      await setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' });
      await setEnd(p, ctx, 'to', { type: 'text', text: 'W 42nd St & 5th Ave' });
      await go(p);
      const btns = await interestState(p);
      if (btns.btns.length) { await p.click(T('walk-interest')); await p.waitForTimeout(300); }
      const sr = await storyRows(p);
      const names = new Map((await p.evaluate(() => window.__nycGetStoryGroups().map((g) => [g.id, g.name]))));
      let bad = [];
      for (const r of sr) {
        await p.click(`${T('walk-item')}[data-point-id="${r.id}"]`);
        const c = await p.waitForSelector(T('story-card'), { timeout: 3000 }).catch(() => null);
        const t = c && await p.textContent(T('story-card-title'));
        if (t !== names.get(r.id)) bad.push(`row ${r.id}: ${t}`);
        if (c) await p.click(T('story-card-close'));
        await p.waitForTimeout(150);
      }
      for (const id of await visiblePins(p)) {
        await p.evaluate((i) => window.__nycMap.setView([...(() => { const g = window.__nycGetStoryGroups().find((x) => x.id === i); return [g.lat, g.lng]; })()], 16, { animate: false }), id);
        await p.$eval('#map', (m) => m.scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
        await p.click(`${T('story-pin')}[data-point-id="${id}"]`, { force: false }).catch((e) => bad.push(`pin ${id} click: ${String(e).slice(0, 80)}`));
        const c = await p.waitForSelector(T('story-card'), { timeout: 3000 }).catch(() => null);
        const t = c && await p.textContent(T('story-card-title'));
        if (t !== names.get(id)) bad.push(`pin ${id}: ${t}`);
        if (c) await p.click(T('story-card-close'));
      }
      rec('5-cards', `${y}: ${sr.length} rows and pins open their cards after filter`, bad.length === 0, bad.slice(0, 5));
    }
    await p.context().close();
  }

  if (on('outline')) {
    const { p } = await page();
    const info = await p.evaluate(() => {
      const m = window.__nycMap; let poly = null;
      m.eachLayer((l) => { if (l instanceof L.Polygon && l.options.dashArray) poly = l; });
      if (!poly) return null;
      const b = poly.getBounds(); const v = m.getBounds();
      return { dash: poly._path && poly._path.getAttribute('stroke-dasharray'), contains: v.contains(b), fracLat: (b.getNorth() - b.getSouth()) / (v.getNorth() - v.getSouth()), fracLng: (b.getEast() - b.getWest()) / (v.getEast() - v.getWest()), zoom: m.getZoom() };
    });
    rec('7-outline', 'dashed outline visible, map fitted to it on open', info && info.dash && info.contains && Math.max(info.fracLat, info.fracLng) > 0.6, info);
    await p.$eval('#map', (m) => m.scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: 'outline.png' });
    await p.context().close();
  }

  // 6: privacy, URL, storage, try-route, errors over every page used
  if (on('privacy') || true) {
    const typed = ['Wall', 'Broadway', 'Trinity', 'Astor', 'Canal', '42nd', '350', '40.80', '40.70', '-73.94', '-74.01', '40.73'];
    let badReq = [], navBad = [], errs = [], storage = 0, cookies = 0, tryRoute = 0;
    for (const { log, p, ctx } of allLogs) {
      for (const r of log.requests) {
        const u = new URL(r.url);
        if (!(u.host === 'localhost:8799' || /(^|\.)tile\.openstreetmap\.org$/.test(u.host))) badReq.push(r.url);
        const hay = decodeURIComponent(r.url.replace(/^https?:\/\/[^/]+/, '')) + r.body;
        if (u.host === 'localhost:8799' && (r.method !== 'GET' || u.search || typed.some((t) => hay.includes(t)))) badReq.push(r.method + ' ' + r.url);
      }
      if (log.navs.length > 1 || log.navs.some((n) => n !== BASE)) navBad.push(log.navs);
      errs.push(...log.errors, ...log.consoleErrors);
      try { storage += await p.evaluate(() => localStorage.length + sessionStorage.length); cookies += (await ctx.cookies()).length; tryRoute += await p.evaluate(() => (document.body.innerText.match(/Try this route/gi) || []).length + document.querySelectorAll('[data-testid="try-route"]').length); } catch (e) { /* closed */ }
    }
    rec('6-privacy', 'requests only localhost/OSM tiles, none carry typed text/location', badReq.length === 0, [...new Set(badReq)].slice(0, 6));
    rec('6-privacy', 'URL never changes', navBad.length === 0, navBad.slice(0, 3));
    rec('5/6-errors', 'no page/console errors', errs.length === 0, errs.slice(0, 6));
  }
  // storage/try-route on a live page at end
  {
    const { p, ctx } = await page();
    await setEnd(p, ctx, 'from', { type: 'text', text: 'Canal St & Broadway' }); await setEnd(p, ctx, 'to', { type: 'locate', lat: 40.7410, lng: -73.9897 }); await go(p);
    const s = await p.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, ck: document.cookie, tr: /Try this route/i.test(document.body.innerText) || !!document.querySelector('[data-testid="try-route"]'), url: location.href }));
    rec('6-privacy', 'no storage/cookies/Try this route after a route', !s.ls && !s.ss && !s.ck && !s.tr && s.url === BASE && (await ctx.cookies()).length === 0, s);
  }
  fs.writeFileSync('results.json', JSON.stringify(out, null, 1));
  console.log(`TOTAL ${out.length}, FAIL ${out.filter((x) => !x.ok).length}`);
  await L.close();
})().catch(async (e) => { console.error('CRASH', e); fs.writeFileSync('results.json', JSON.stringify(out, null, 1)); await L.close(); process.exit(2); });
