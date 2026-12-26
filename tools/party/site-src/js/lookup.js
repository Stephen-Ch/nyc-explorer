// NYE party copy (amendment A1): find a typed corner or address on the phone's own lists. Nothing leaves the phone.
// Answers: { status: 'one' | 'choices' | 'none', items: [{ label, lat, lng }] }. Never a silent guess.
(function () {
  const S = (typeof window !== 'undefined' && window.StreetNorm) || require('./street-norm.js');
  const R = 6371008.8;
  const metres = (a, b) => {
    const k = Math.PI / 180;
    return Math.hypot((b.lng - a.lng) * k * Math.cos(a.lat * k), (b.lat - a.lat) * k) * R;
  };
  const MERGE_M = 40;

  function prepare(data) {
    // streets: [display, base, type, dir]
    const streets = data.streets.map(([label, base, type, dir], i) => ({ i, label, base, type, dir }));
    return { ...data, streets };
  }

  const fitting = (prep, text) => {
    const typed = S.readTyped(text);
    if (!typed) return [];
    let list = prep.streets.filter((s) => S.fits(typed, s));
    // "Broadway" means Broadway, not E Broadway or Broadway Ter, when a plain Broadway exists.
    // (within one street type only: "10th" still means W 10th St, E 10th St and 10th Ave)
    if (!typed.dir) list = list.filter((s) => !s.dir || !list.some((o) => !o.dir && o.type === s.type));
    if (!typed.type && list.some((s) => !s.type)) list = list.filter((s) => !s.type);
    return list;
  };

  // Single-linkage groups of points within MERGE_M.
  function cluster(points) {
    const groups = [];
    points.forEach((p) => {
      const near = groups.filter((g) => g.some((q) => metres(p, q) <= MERGE_M));
      if (!near.length) groups.push([p]);
      else {
        const merged = near.reduce((acc, g) => acc.concat(g), [p]);
        near.forEach((g) => groups.splice(groups.indexOf(g), 1));
        groups.push(merged);
      }
    });
    return groups;
  }

  const orderNorthSouth = (items) => {
    const byLabel = new Map();
    items.forEach((it) => { if (!byLabel.has(it.label)) byLabel.set(it.label, []); byLabel.get(it.label).push(it); });
    byLabel.forEach((list) => {
      if (list.length < 2) return;
      list.sort((a, b) => b.lat - a.lat);
      list.forEach((it, n) => { it.label = `${it.label} (${n === 0 ? 'northern' : n === list.length - 1 ? 'southern' : 'middle'} one)`; });
    });
    return items;
  };

  function findCorner(cornerPrep, text) {
    const parts = S.splitCorner(S.cleanTyped(text));
    if (!parts) return { status: 'none', items: [], reason: 'not-corner' };
    const A = new Set(fitting(cornerPrep, parts[0]).map((s) => s.i));
    const B = new Set(fitting(cornerPrep, parts[1]).map((s) => s.i));
    if (!A.size || !B.size) return { status: 'none', items: [], reason: 'street-unknown' };
    const byPair = new Map();
    cornerPrep.corners.forEach(([lat, lng, ids]) => {
      const a = ids.filter((i) => A.has(i));
      const b = ids.filter((i) => B.has(i));
      if (!a.length || !b.length) return;
      const sa = cornerPrep.streets[a[0]];
      const sb = cornerPrep.streets[b.find((i) => i !== a[0]) ?? b[0]];
      if (sa.i === sb.i) return;
      const key = `${sa.base}|${sa.type}#${sb.base}|${sb.type}`;
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key).push({ lat, lng, label: `${sa.label} & ${sb.label}` });
    });
    const items = [];
    byPair.forEach((pts) => cluster(pts).forEach((g) => {
      const lat = g.reduce((t, p) => t + p.lat, 0) / g.length;
      const lng = g.reduce((t, p) => t + p.lng, 0) / g.length;
      items.push({ label: g[0].label, lat, lng });
    }));
    // The same corner reached through two readings (e.g. W/E 14th St at 5th Ave) counts once.
    const merged = cluster(items).map((g) => g[0]);
    if (!merged.length) return { status: 'none', items: [], reason: 'no-corner' };
    return { status: merged.length === 1 ? 'one' : 'choices', items: orderNorthSouth(merged) };
  }

  function prepareAddresses(data) {
    const prep = prepare(data);
    prep.byStreet = new Map();
    data.rows.forEach((r) => {
      if (!prep.byStreet.has(r[2])) prep.byStreet.set(r[2], []);
      prep.byStreet.get(r[2]).push(r);
    });
    return prep;
  }

  function findAddress(addrPrep, text) {
    const a = S.splitAddress(S.cleanTyped(text));
    if (!a) return { status: 'none', items: [], reason: 'not-address' };
    const streets = fitting(addrPrep, a.street);
    if (!streets.length) return { status: 'none', items: [], reason: 'street-unknown' };
    const exact = [];
    const near = [];
    const want = parseInt(a.number, 10);
    streets.forEach((s) => {
      const rows = addrPrep.byStreet.get(s.i) || [];
      const hits = rows.filter((r) => r[0] === a.number && (!a.suffix || r[1] === a.suffix));
      const plain = hits.filter((r) => !r[1]);
      (a.suffix ? hits : (plain.length ? plain : hits)).forEach((r) => exact.push({ label: `${r[0]}${r[1]} ${s.label}`, lat: r[3], lng: r[4] }));
      if (!hits.length && /^\d+$/.test(a.number)) {
        const same = rows.filter((r) => /^\d+$/.test(r[0]) && parseInt(r[0], 10) % 2 === want % 2 && !r[1]);
        const below = same.filter((r) => parseInt(r[0], 10) < want).slice(-2);
        const above = same.filter((r) => parseInt(r[0], 10) > want).slice(0, 2);
        [...below, ...above].forEach((r) => near.push({ label: `${r[0]} ${s.label}`, lat: r[3], lng: r[4] }));
      }
    });
    if (exact.length) {
      const groups = cluster(exact).map((g) => g[0]);
      return { status: groups.length === 1 ? 'one' : 'choices', items: groups };
    }
    if (near.length) return { status: 'choices', items: near, reason: 'number-not-listed' };
    return { status: 'none', items: [], reason: 'no-address' };
  }

  const api = { prepareCorners: prepare, prepareAddresses, findCorner, findAddress, metres };
  if (typeof window !== 'undefined') window.PartyLookup = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
