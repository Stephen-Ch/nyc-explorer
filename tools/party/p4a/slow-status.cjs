// Slow link: guest types an address (Loading addresses... shows), then Go. What does the From box say after the route?
const L = require('./lib.cjs'); const { T } = L;
(async () => {
  await L.launch();
  const { ctx, p } = await L.open({ throttle: L.SLOW, noWaitInterests: true });
  await p.waitForSelector(T('walk-interest'), { timeout: 90000 });
  await p.type(T('walk-from'), '350 5th Ave', { delay: 40 }); await p.waitForTimeout(800);
  const s1 = await L.status(p, 'from');
  await p.type(T('walk-to'), 'Houston & Bowery', { delay: 40 }); await p.waitForTimeout(800);
  const s2 = await L.status(p, 'from');
  await p.waitForTimeout(25000); const s3 = await L.status(p, "from"); const c3 = await L.choices(p, "from"); console.log(`25 s after typing To, no Go: From status="${s3}" suggestions=${JSON.stringify(c3)}`);
  await p.click(T("walk-go"));
  await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && t !== 'Making your route...'; }, T('walk-message'), { timeout: 180000 });
  await p.waitForTimeout(3000);
  console.log(`after typing From: "${s1}"; after typing To: "${s2}"; after route: From status="${await L.status(p, 'from')}" msg="${await L.msg(p)}" line=${(await L.routeState(p)).hasLineEl}`);
  await p.screenshot({ path: __dirname + '/slow-status.png' });
  await ctx.close(); await L.close();
})();
