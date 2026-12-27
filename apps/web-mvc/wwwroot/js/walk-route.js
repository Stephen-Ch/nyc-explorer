// The route between any two ends (a place, or any point in Manhattan), and what is listed along it. Pure functions, used
// by walk.js and by the tests (Node). walk-core.js does the street work. Comes from the party's party-route.js
// (docs/party-port.md says what differs).
(function () {
  const MAX_SNAP = 150;
  const PARK_SNAP = 300;
  const CONFIRM_SNAP = 50;
  // Central Park and the Battery: their lawns sit far from any path in the street map.
  const PARK_BOXES = [
    { name: 'Central Park', s: 40.7644, n: 40.8005, w: -73.9820, e: -73.9492 },
    { name: 'the Battery', s: 40.7010, n: 40.7062, w: -74.0195, e: -74.0125 },
  ];

  function inRing(lat, lng, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function inOutline(outline, lat, lng) {
    const geom = outline.geometry || outline;
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    return polys.some((poly) => inRing(lat, lng, poly[0]) && !poly.slice(1).some((hole) => inRing(lat, lng, hole)));
  }
  const inPark = (lat, lng) => PARK_BOXES.some((b) => lat >= b.s && lat <= b.n && lng >= b.w && lng <= b.e);

  // Is a chosen point usable? { ok, reason: 'outside' | 'far', snap: { lat, lng, metres }, confirm: bool }
  function checkPoint(W, graph, outline, lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, reason: 'outside' };
    if (!inOutline(outline, lat, lng)) return { ok: false, reason: 'outside' };
    const snap = W.snap(graph, lat, lng);
    const limit = inPark(lat, lng) ? PARK_SNAP : MAX_SNAP;
    if (snap.metres > limit) return { ok: false, reason: 'far', snap };
    return { ok: true, snap, confirm: snap.metres > CONFIRM_SNAP };
  }

  const NEAR_METRES = 100; // about one block (Stephen, Dec 22 2026)

  const isPoint = (id) => id === '__from' || id === '__to';

  // The route itself. end: { kind: 'place', id } or { kind: 'point', lat, lng }
  function route(W, graph, groups, fromEnd, toEnd) {
    const extra = [];
    const idFor = (end, tag, name) => {
      if (end.kind === 'place') return end.id;
      extra.push({ id: tag, name, lat: end.lat, lng: end.lng, stories: [] });
      return tag;
    };
    const fromId = idFor(fromEnd, '__from', 'Start');
    const toId = idFor(toEnd, '__to', 'End');
    const all = [...groups, ...extra];
    const r = W.planWalk(graph, all, fromId, toId, NEAR_METRES);
    if (!r.ok) return { ok: false, reason: r.reason };
    const byId = new Map(all.map((g) => [g.id, g]));
    // The places it passes, numbered in walking order. The numbers stay whatever the filter hides.
    const last = r.list.length - 1;
    const stops = r.list
      .map((item, n) => ({ place: byId.get(item.id), role: n === 0 ? 'start' : n === last ? 'end' : 'place' }))
      .filter((stop) => !isPoint(stop.place.id))
      .map((stop, n) => ({ ...stop, number: n + 1 }));
    return { ok: true, line: r.line, metres: r.metres, stops };
  }

  const api = { checkPoint, route, inOutline, inPark, MAX_SNAP, PARK_SNAP, CONFIRM_SNAP, NEAR_METRES };
  if (typeof window !== 'undefined') window.WalkRoute = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
