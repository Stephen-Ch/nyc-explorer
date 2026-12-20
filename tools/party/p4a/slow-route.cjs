// One full route on a throttled link (300 ms, 200 KB/s): address -> corner, typed right after load, Go at once.
const L = require('./lib.cjs'); const { T } = L;
(async () => {
  await L.launch();
  const { ctx, p, log } = await L.open({ throttle: L.SLOW, noWaitInterests: true });
  const t0 = Date.now();
  await p.fill(T('walk-from'), '350 5th Ave'); await p.fill(T('walk-to'), 'Broadway & W 4th St');
  await p.click(T('walk-go'));
  const seen = new Set();
  const iv = setInterval(async () => { try { seen.add(await L.msg(p)); seen.add('from:' + await L.status(p, 'from')); } catch (e) {} }, 300);
  await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 180000 });
  clearInterval(iv); await p.waitForTimeout(800);
  const st = await L.routeState(p); const r = await L.rows(p);
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s; msgs seen=${JSON.stringify([...seen])}; line=${st.hasLineEl} inView=${st.inView} start ${L.metres(st.first, { lat: 40.7484, lng: -73.9857 }).toFixed(0)} m end ${L.metres(st.last, { lat: 40.7290, lng: -73.9937 }).toFixed(0)} m; rows ${r[0]} .. ${r[r.length - 1]}; errors=${log.errors.length + log.consoleErrors.length}`);
  await p.screenshot({ path: __dirname + '/slow-route.png' });
  await ctx.close(); await L.close();
})();
