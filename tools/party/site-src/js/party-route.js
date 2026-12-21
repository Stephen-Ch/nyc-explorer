// NYE party copy (amendment A1): route between any two ends, with the plan's checks. Pure functions, used by the
// phone (party-walk.js) and by the proofs (Node). walk-core.js is used unchanged.
(function () {
  const MAX_SNAP = 150;
  const PARK_SNAP = 300;
  const CONFIRM_SNAP = 50;
  // Central Park and the Battery: their lawns sit far from any path in the street map (plan A1 item 4).
  const PARK_BOXES = [
    { name: 'Central Park', s: 40.7644, n: 40.8005, w: -73.9820, e: -73.9492 },
    { name: 'the Battery', s: 40.7010, n: 40.7062, w: -74.0195, e: -74.0125 },
  ];

  // Party demo area (amendment A5): 9th St to 23rd St, 6th Ave to 3rd Ave. Each edge pushed 85 m outward at right
  // angles from the app's own corners (W 9th & 6th, E 9th & 3rd, E 23rd & 3rd, W 23rd & 6th). [lat, lng]
  const DEMO_AREA = [[40.733842, -74.000554], [40.729115, -73.989084], [40.739135, -73.981781], [40.74395, -73.993191]];
  const AREA_RING = DEMO_AREA.map(([la, ln]) => [ln, la]);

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
  const inArea = (lat, lng) => inRing(lat, lng, AREA_RING);
  const inPark = (lat, lng) => PARK_BOXES.some((b) => lat >= b.s && lat <= b.n && lng >= b.w && lng <= b.e);

  // Is a chosen point usable? { ok, reason: 'outside' | 'far', snap: { lat, lng, metres }, confirm: bool }
  function checkPoint(W, graph, outline, lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, reason: 'outside' };
    if (!inOutline(outline, lat, lng)) return { ok: false, reason: 'outside' };
    if (!inArea(lat, lng)) return { ok: false, reason: 'area' };
    const snap = W.snap(graph, lat, lng);
    const limit = inPark(lat, lng) ? PARK_SNAP : MAX_SNAP;
    if (snap.metres > limit) return { ok: false, reason: 'far', snap };
    return { ok: true, snap, confirm: snap.metres > CONFIRM_SNAP };
  }

  // Amendment A6: the party copy counts places about 1 block from the route (main app keeps walk-core's 50 m).
  const PARTY_NEAR_METRES = 100;

  const matches = (group, picked) => !picked.size || (group.interests || []).some((t) => picked.has(t));

  // end: { kind: 'place', id } or { kind: 'point', lat, lng }
  function plan(W, graph, groups, fromEnd, toEnd, pickedList) {
    const picked = new Set(pickedList || []);
    const extra = [];
    const idFor = (end, tag, name) => {
      if (end.kind === 'place') return end.id;
      extra.push({ id: tag, name, lat: end.lat, lng: end.lng, interests: [], stories: [] });
      return tag;
    };
    const fromId = idFor(fromEnd, '__from', 'Start');
    const toId = idFor(toEnd, '__to', 'End');
    const all = [...groups, ...extra];
    const r = W.planWalk(graph, all, fromId, toId, PARTY_NEAR_METRES);
    if (!r.ok) return { ok: false, reason: r.reason };
    const byId = new Map(all.map((g) => [g.id, g]));
    const shown = W.filterWalkList(r.list, byId, picked);
    const rows = shown.map((item, n) => {
      const g = byId.get(item.id);
      const role = n === 0 ? 'start' : n === shown.length - 1 ? 'end' : 'place';
      const isPoint = item.id === '__from' || item.id === '__to';
      const isStory = !isPoint && (role === 'place' || matches(g, picked));
      return { role, id: item.id, name: isPoint ? null : g.name, count: isStory ? g.stories.length : 0, isStory };
    });
    const storyIds = rows.filter((x) => x.isStory).flatMap((x) => byId.get(x.id).stories.map((s) => s.id));
    // Interests on this route (amendment A3): from every story place the route passes, before any pick.
    const all0 = W.filterWalkList(r.list, byId, new Set());
    const interestCounts = {};
    all0.forEach((item) => {
      if (item.id === '__from' || item.id === '__to') return;
      new Set(byId.get(item.id).interests || []).forEach((t) => { interestCounts[t] = (interestCounts[t] || 0) + 1; });
    });
    return { ok: true, line: r.line, metres: r.metres, rows, interestCounts, storyPlaceIds: rows.filter((x) => x.isStory).map((x) => x.id), storyIds };
  }

  const api = { checkPoint, plan, inOutline, inPark, inArea, DEMO_AREA, MAX_SNAP, PARK_SNAP, CONFIRM_SNAP };
  if (typeof window !== 'undefined') window.PartyRoute = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
