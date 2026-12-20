// Year change: place names must be re-read for the new year on Go (plan item 7), also when Go is tapped at once.
const L = require('./lib.cjs'); const { T } = L;
(async () => {
  await L.launch();
  for (const [wait, thr] of [[0, null], [3000, null], [0, L.SLOW]]) {
    const { ctx, p, log } = await L.open({ throttle: thr || undefined, noWaitInterests: !!thr });
    await p.waitForSelector(T('walk-interest'), { timeout: 90000 });
    await L.typeText(p, 'from', 'Trinity Church'); await L.typeText(p, 'to', 'Houston & Bowery');
    await L.go(p); const r0 = await L.rows(p);
    await p.selectOption(T('era-picker'), '1852');
    if (wait) await p.waitForTimeout(wait);
    await p.click(T('walk-go'));
    await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 90000 });
    await p.waitForTimeout(800);
    const st = await L.routeState(p); const r = await L.rows(p);
    const groupsYear = await p.evaluate(() => window.__nycGetStoryGroups().some((g) => g.name === 'Trinity Church'));
    console.log(`wait=${wait} throttle=${!!thr}: 1877 rows[0]=${r0[0]} | after 1852 Go: msg="${await L.msg(p)}" line=${st.hasLineEl} rows[0]=${r[0]} | 1852 groups still have Trinity=${groupsYear} errors=${log.errors.length}`);
    await ctx.close();
  }
  await L.close();
})();
