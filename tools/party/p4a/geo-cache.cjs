// Checks the 1852/1877/1902 locate<->corner failures: is it Chromium's 60 s position cache (maximumAge 60000)?
const L = require('./lib.cjs'); const { T } = L;
(async () => {
  await L.launch();
  for (const year of ['1852', '1877', '1902']) {
    const { ctx, p } = await L.open({ grant: true, geo: { latitude: 40.7187, longitude: -73.998, accuracy: 20 } });
    if (year !== '1877') { await p.selectOption(T('era-picker'), year); await p.waitForTimeout(1200); }
    for (const [w, o] of [['from', 'to'], ['to', 'from']]) {
      await L.setEnd(p, ctx, w, { type: 'locate', lat: 40.7187, lng: -73.998 });
      await L.typeText(p, o, 'Broadway & W 4th St');
      await L.go(p);
      const st = await L.routeState(p); const r = await L.rows(p);
      const pt = w === 'from' ? st.first : st.last;
      console.log(year, w, 'fresh ctx: dist', pt && L.metres(pt, { lat: 40.7187, lng: -73.998 }).toFixed(0), 'inView', st.inView, r[0], '|', r[r.length - 1]);
    }
    // cache demo: move 2 km and tap again within 60 s
    await ctx.setGeolocation({ latitude: 40.7359, longitude: -73.9911, accuracy: 20 });
    await p.click(T('walk-from-locate')); await p.waitForTimeout(800);
    const mk = (await L.routeState(p)).markers.find((m) => m.color === '#2e7d32');
    console.log(year, 'after moving 2 km, marker at', mk, 'dist to new spot', mk && L.metres(mk, { lat: 40.7359, lng: -73.9911 }).toFixed(0));
    await ctx.close();
  }
  await L.close();
})();
