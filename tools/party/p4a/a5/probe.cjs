const L = require('/home/user/nyc-explorer/tools/party/p4a/lib.cjs');
(async () => { await L.launch(); const { p, ctx } = await L.open({ noWaitInterests: true });
  for (const t of ['Broadway & E 8th St', 'Broadway & E 26th St', 'E 26th St & Broadway', '5th Ave & E 24th St', 'W 8th St & 6th Ave', 'E 24th St & 3rd Ave', 'Times Square', 'Empire State Building', 'W 12th St & 5th Ave', 'E 12th St & 5th Ave']) {
    await L.typeText(p, 'from', t); await L.typeText(p, 'to', 'Broadway & E 14th St');
    const st = await p.textContent(L.T('walk-from-status')); const ch = await L.choices(p, 'from');
    await L.go(p, { confirm: false }); const rs = await L.routeState(p);
    console.log(JSON.stringify({ t, st, ch, msg: await L.msg(p), first: rs.first, inA: rs.first ? await p.evaluate(([a, b]) => window.PartyRoute.inArea(a, b), [rs.first.lat, rs.first.lng]) : null }));
  } await L.close(); })();
