'use strict';
// Plan 41 slice 1b step 1: build a walkable street network from OpenStreetMap streets.
// Plain CommonJS so tests/unit can require() it.

// D10: streets only. Footways (today's park paths, sidewalks), service roads and cycleways are left out.
const KINDS = new Set(['residential', 'primary', 'secondary', 'tertiary', 'living_street', 'unclassified', 'pedestrian']);

// Story area (34 places: lat 40.7312-40.7427, lng -73.9968 to -73.9863) plus about 250 m.
const DEFAULT_BOX = { minLat: 40.729, maxLat: 40.745, minLng: -73.9995, maxLng: -73.983 };

// Build stops if any story place is farther than this from a street (plan 41 slice 1b).
const MAX_PLACE_M = 150;

// Plan 61 step 3: a place on the approved allow-list (far-places.csv) may be farther, but its pin must be within this of its
// approach point (a public gate, path end or corner a person can use today), and the walk starts and ends there.
const MAX_ALLOW_M = 300;

// Same point-in-outline test as the address tool (GeoJSON Polygon or MultiPolygon, holes respected).
const { inOutline, parseCsv } = require('../place-points/lib.js');

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

function haversine(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function inBox(n, box) {
  return n.lat >= box.minLat && n.lat <= box.maxLat && n.lng >= box.minLng && n.lng <= box.maxLng;
}

// Plan 61 amendment 2 (outline builds only, so the launch-box build is unchanged): walk up to a bridge, not over it.
// Bridges are kept, except decks people may not walk on (foot=no/private) and the Broadway Bridge link to Marble Hill;
// then bridge and foot=no edges that end in a dead end are pruned again and again, so a river bridge is cut back to
// the last street junction on land and an in-island viaduct joining two streets stays.
const isBridge = (tags) => Boolean(tags.bridge) && tags.bridge !== 'no';
const isNoFoot = (tags) => tags.foot === 'no' || tags.foot === 'private';
// Broadway Bridge over the Harlem River Ship Canal: Marble Hill's only street link (OSM has no Marble Hill boundary).
const MAINLAND_LINK = { lat: 40.8735, lng: -73.911, m: 150 };
// River bridges (OSM names): each must end up pruned or dropped; any kept edge of one is printed with coordinates.
const RIVER_BRIDGES = ['Queensboro Bridge', 'Williamsburg Bridge', 'Manhattan Bridge', 'Willis Avenue Bridge', 'Third Avenue Bridge',
  'Madison Avenue Bridge', '145th Street Bridge', 'Macombs Dam Bridge', 'Washington Bridge', 'University Heights Bridge',
  'Broadway Bridge', 'Roosevelt Island Bridge'];

function wayList(map) {
  return [...map]
    .map(([name, ids]) => ({ name, ways: ids.size, wayIds: [...ids].sort((x, y) => x - y) }))
    .sort((x, y) => y.ways - x.ways || x.wayIds[0] - y.wayIds[0]);
}
const addWay = (map, name, id) => {
  if (!map.has(name)) map.set(name, new Set());
  map.get(name).add(id);
};

function buildGraph(osm, opts) {
  const box = (opts && opts.box) || DEFAULT_BOX;
  const outline = opts && opts.outline;
  // The outline (plan 61 step 3: all of Manhattan) wins over the box; box alone keeps plan 41's launch-area build.
  const insideCache = new Map();
  const inside = (n) => {
    if (!outline) return inBox(n, box);
    if (!insideCache.has(n.id)) insideCache.set(n.id, inOutline(n.lat, n.lng, outline));
    return insideCache.get(n.id);
  };
  const elements = Array.isArray(osm && osm.elements) ? osm.elements : [];
  const coords = new Map();
  for (const el of elements) {
    if (el && el.type === 'node' && Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
      coords.set(el.id, { id: el.id, lat: el.lat, lng: el.lon });
    }
  }

  const edgeMap = new Map();
  const nodeStreet = new Map();
  const noFootWays = new Map();
  const mainlandWays = new Map();
  for (const el of elements) {
    if (!el || el.type !== 'way' || !Array.isArray(el.nodes)) continue;
    const tags = el.tags || {};
    if (!KINDS.has(tags.highway)) continue;
    if (tags.area === 'yes') continue;
    const pairs = [];
    for (let i = 0; i + 1 < el.nodes.length; i += 1) {
      const p = coords.get(el.nodes[i]);
      const q = coords.get(el.nodes[i + 1]);
      if (!p || !q || p.id === q.id) continue;
      if (!inside(p) || !inside(q)) continue;
      pairs.push([p, q]);
    }
    if (!pairs.length) continue;
    const name = tags.name || '(no name)';
    const bridge = Boolean(outline) && isBridge(tags);
    const prunable = Boolean(outline) && (bridge || isNoFoot(tags));
    if (bridge && isNoFoot(tags)) { addWay(noFootWays, name, el.id); continue; }
    if (bridge) {
      const mid = coords.get(el.nodes[Math.floor(el.nodes.length / 2)]);
      if (mid && haversine(mid.lat, mid.lng, MAINLAND_LINK.lat, MAINLAND_LINK.lng) <= MAINLAND_LINK.m) {
        addWay(mainlandWays, name, el.id);
        continue;
      }
    }
    for (const [p, q] of pairs) {
      const a = Math.min(p.id, q.id);
      const b = Math.max(p.id, q.id);
      const key = `${a}-${b}`;
      if (!edgeMap.has(key)) {
        edgeMap.set(key, { a, b, m: haversine(p.lat, p.lng, q.lat, q.lng), bridge, prunable, name, ways: [el.id] });
      } else {
        // An edge shared with an ordinary street is ordinary (not a deck, never pruned).
        const e = edgeMap.get(key);
        e.bridge = e.bridge && bridge;
        e.prunable = e.prunable && prunable;
        e.ways.push(el.id);
      }
      if (tags.name) {
        if (!nodeStreet.has(p.id)) nodeStreet.set(p.id, tags.name);
        if (!nodeStreet.has(q.id)) nodeStreet.set(q.id, tags.name);
      }
    }
  }

  // Dead-end prune (outline builds): remove prunable edges with a dead end until none is left. The result is the same
  // whatever the order (removing one dead-end edge never gives another edge back its second neighbour).
  const prunedWays = new Map();
  if (outline) {
    const at = new Map();
    const link = (n, e) => { if (!at.has(n)) at.set(n, new Set()); at.get(n).add(e); };
    for (const e of edgeMap.values()) { link(e.a, e); link(e.b, e); }
    const stack = [...edgeMap.values()].filter((e) => e.prunable);
    while (stack.length) {
      const e = stack.pop();
      const key = `${e.a}-${e.b}`;
      if (edgeMap.get(key) !== e) continue;
      if (at.get(e.a).size > 1 && at.get(e.b).size > 1) continue;
      edgeMap.delete(key);
      at.get(e.a).delete(e);
      at.get(e.b).delete(e);
      for (const id of e.ways) addWay(prunedWays, e.name, id);
      // Edges at the freed ends may now be dead ends.
      for (const n of [e.a, e.b]) for (const other of at.get(n)) if (other.prunable) stack.push(other);
    }
  }

  // Connected pieces (union-find).
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const e of edgeMap.values()) {
    if (!parent.has(e.a)) parent.set(e.a, e.a);
    if (!parent.has(e.b)) parent.set(e.b, e.b);
    const ra = find(e.a);
    const rb = find(e.b);
    if (ra !== rb) parent.set(ra, rb);
  }
  const sizes = new Map();
  for (const id of parent.keys()) {
    const r = find(id);
    sizes.set(r, (sizes.get(r) || 0) + 1);
  }
  let best = null;
  for (const [r, n] of sizes) {
    if (best === null || n > sizes.get(best) || (n === sizes.get(best) && r < best)) best = r;
  }

  const keepIds = new Set();
  for (const id of parent.keys()) if (find(id) === best) keepIds.add(id);
  const nodes = [...keepIds].sort((x, y) => x - y).map((id) => coords.get(id));
  const edges = [...edgeMap.values()]
    .filter((e) => keepIds.has(e.a))
    .sort((x, y) => x.a - y.a || x.b - y.b);
  const firstNode = new Map();
  for (const id of [...parent.keys()].sort((x, y) => x - y)) {
    const r = find(id);
    if (!firstNode.has(r)) firstNode.set(r, id);
  }
  const pieceStreet = new Map();
  for (const id of [...parent.keys()].sort((x, y) => x - y)) {
    const r = find(id);
    if (!pieceStreet.has(r) && nodeStreet.has(id)) pieceStreet.set(r, nodeStreet.get(id));
  }
  const list = [...sizes]
    .filter(([r]) => r !== best)
    .map(([r, size]) => {
      const id = firstNode.get(r);
      const c = coords.get(id);
      // Plan 61 step 3: a street name and a point, so each dropped piece can be looked at (island, park cluster, cut bridge).
      const street = nodeStreet.get(id) || pieceStreet.get(r) || '';
      return { size, sampleNodeId: id, where: { lat: c.lat, lng: c.lng, street: street || '(no name)' } };
    })
    .sort((x, y) => y.size - x.size || x.sampleNodeId - y.sampleNodeId);
  // `list` keeps plan 41's shape; `where` (same order) adds the point and street for the step 3 report.
  const where = list.map((d) => ({ sampleNodeId: d.sampleNodeId, ...d.where }));
  for (const d of list) delete d.where;
  const keptWays = new Map();
  const riverKept = [];
  for (const e of edges) {
    if (!e.bridge) continue;
    for (const id of e.ways) addWay(keptWays, e.name, id);
    if (RIVER_BRIDGES.includes(e.name)) {
      const p = coords.get(e.a);
      const q = coords.get(e.b);
      riverKept.push({ name: e.name, wayId: Math.min(...e.ways), from: [p.lat, p.lng], to: [q.lat, q.lng] });
    }
  }
  const gone = new Set([...prunedWays.keys(), ...noFootWays.keys()]);
  if (mainlandWays.size) gone.add('Broadway Bridge');
  const bridges = {
    kept: wayList(keptWays),
    pruned: wayList(prunedWays),
    noFoot: wayList(noFootWays),
    mainland: wayList(mainlandWays),
    riverKept,
    riverMissing: outline ? RIVER_BRIDGES.filter((n) => !gone.has(n)) : [],
  };
  return {
    nodes,
    edges,
    dropped: { pieces: list.length, nodes: parent.size - keepIds.size, list, where },
    bridges,
  };
}

const ALLOW_COLUMNS = ['place_id', 'reason', 'approach_lat', 'approach_lng', 'approach_source', 'max_offset_m'];

// Plan 61 step 3: the allow-list Stephen approves. Every entry needs a reason, an approach point with its source,
// and a maximum offset of at most 300 m; anything missing stops the build.
function parseAllowList(text) {
  const rows = parseCsv(String(text || '')).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v])));
  const head = rows.length ? Object.keys(rows[0]) : String(text || '').split(/\r?\n/)[0].split(',').map((c) => c.replace(/^\uFEFF/, '').trim());
  if (ALLOW_COLUMNS.some((c) => !head.includes(c))) {
    throw new Error(`far-places.csv columns must be: ${ALLOW_COLUMNS.join(',')}`);
  }
  const seen = new Set();
  return rows.filter((r) => String(r.place_id || '').trim()).map((r) => {
    const id = String(r.place_id).trim();
    if (seen.has(id)) throw new Error(`far-places.csv: ${id}: listed twice`);
    seen.add(id);
    const num = (v) => (String(v == null ? '' : v).trim() === '' ? NaN : Number(v));
    const lat = num(r.approach_lat);
    const lng = num(r.approach_lng);
    const maxM = num(r.max_offset_m);
    if (!String(r.reason || '').trim()) throw new Error(`far-places.csv: ${id}: no reason`);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error(`far-places.csv: ${id}: no approach point`);
    if (!String(r.approach_source || '').trim()) throw new Error(`far-places.csv: ${id}: no approach source`);
    if (!Number.isFinite(maxM) || maxM <= 0 || maxM > MAX_ALLOW_M) {
      throw new Error(`far-places.csv: ${id}: max offset must be above 0 and at most ${MAX_ALLOW_M} m`);
    }
    return { place_id: id, reason: String(r.reason).trim(), lat, lng, source: String(r.approach_source).trim(), maxM };
  });
}

// Distance in metres from a point to the nearest point on any edge (local flat projection).
const nodeLookup = new WeakMap();
function distanceToGraph(graph, lat, lng) {
  return nearestEdge(graph, lat, lng).m;
}

// Nearest edge and its distance (plan 61 amendment 2: the deck guard needs to know whether it is a bridge deck).
function nearestEdge(graph, lat, lng) {
  if (!nodeLookup.has(graph)) nodeLookup.set(graph, new Map(graph.nodes.map((n) => [n.id, n])));
  const byId = nodeLookup.get(graph);
  const kx = Math.cos(rad(lat)) * (Math.PI / 180) * R;
  const ky = (Math.PI / 180) * R;
  let best = Infinity;
  let bestEdge = null;
  for (const e of graph.edges) {
    const p = byId.get(e.a);
    const q = byId.get(e.b);
    const ax = (p.lng - lng) * kx;
    const ay = (p.lat - lat) * ky;
    const bx = (q.lng - lng) * kx;
    const by = (q.lat - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : -(ax * dx + ay * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) { best = d; bestEdge = e; }
  }
  return { m: best, edge: bestEdge };
}

// Each place's distance to the network. Throws (naming the places) if any is over maxM.
// Plan 61 step 3: a place on the allow-list is measured from its approach point (which must be within maxM of a street),
// and its pin must be within the entry's max offset of that point. Returns the approaches the walk file carries.
// Plan 61 amendment 2 deck guard: a place (or approach point) whose nearest street is a bridge deck is listed in onDeck;
// with deckStop (default) a place with no approach point there stops the build, and so does an approach point on a deck.
function checkPlaces(graph, places, maxM = MAX_PLACE_M, allow = [], opts = {}) {
  const deckStop = opts.deckStop !== false;
  const onDeck = [];
  const byId = new Map((allow || []).map((a) => [a.place_id, a]));
  const problems = [];
  const approaches = [];
  const ids = places.map((p) => p.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) throw new Error(`Place listed twice: ${[...new Set(dup)].join(', ')}`);
  const rows = places.map((p) => {
    const near = nearestEdge(graph, p.lat, p.lng);
    const m = near.m;
    const entry = byId.get(p.id);
    if (!entry) {
      if (!(m <= maxM)) problems.push(`${p.id} (${Math.round(m)} m) is over ${maxM} m from any street`);
      if (near.edge && near.edge.bridge) {
        onDeck.push({ id: p.id, what: 'place', street: near.edge.name });
        if (deckStop) problems.push(`${p.id}: nearest street is a bridge deck (${near.edge.name})`);
      }
      return { id: p.id, name: p.name, m };
    }
    const offset = haversine(p.lat, p.lng, entry.lat, entry.lng);
    const nearApproach = nearestEdge(graph, entry.lat, entry.lng);
    const approachM = nearApproach.m;
    if (nearApproach.edge && nearApproach.edge.bridge) {
      onDeck.push({ id: p.id, what: 'approach', street: nearApproach.edge.name });
      if (deckStop) problems.push(`${p.id}: approach point nearest a bridge deck (${nearApproach.edge.name})`);
    }
    if (!(offset <= entry.maxM)) {
      problems.push(`${p.id}: pin ${Math.round(offset)} m from its approach point (limit ${entry.maxM} m)`);
    }
    if (!(approachM <= maxM)) problems.push(`${p.id}: approach point ${Math.round(approachM)} m from any street`);
    approaches.push({ place_id: p.id, lat: entry.lat, lng: entry.lng });
    return { id: p.id, name: p.name, m, approachM, allowed: true };
  });
  if (problems.length) {
    throw new Error(`Place check failed: ${problems.join(', ')}`);
  }
  const placeIds = new Set(places.map((p) => p.id));
  const unusedAllow = [...byId.keys()].filter((id) => !placeIds.has(id)).sort();
  const worst = rows.filter((r) => !r.allowed).reduce((w, r) => (w === null || r.m > w.m ? r : w), null);
  return { rows, worst, approaches, unusedAllow, onDeck };
}

const round6 = (x) => Math.round(x * 1e6) / 1e6;

function toOutput(graph, downloadDate, approaches) {
  const out = {
    version: 1,
    attribution: `Street network from OpenStreetMap data (downloaded ${downloadDate}), (c) OpenStreetMap contributors (ODbL).`,
    nodes: graph.nodes.map((n) => [n.id, round6(n.lat), round6(n.lng)]),
    edges: graph.edges.map((e) => [e.a, e.b, Math.round(e.m * 10) / 10]),
  };
  // Plan 61 step 3: approach points for allow-list places (walk-core snaps from these; the story pin stays put).
  // Left out when empty so a launch-area build is byte-identical to plan 41's file.
  if (Array.isArray(approaches) && approaches.length) {
    out.approaches = approaches
      .map((a) => ({ place_id: a.place_id, lat: round6(a.lat), lng: round6(a.lng) }))
      .sort((x, y) => (x.place_id < y.place_id ? -1 : x.place_id > y.place_id ? 1 : 0));
  }
  return out;
}

// Plan 61 step 4: the plain walk file plus a precompressed copy (<out>.gz) that the server sends to browsers accepting gzip.
// Same bytes every run (gzip header time is 0), so a stale .gz shows in git and in the committed-file test.
function writeWalkFiles(outPath, output) {
  const fs = require('fs');
  const zlib = require('zlib');
  const text = Buffer.from(`${JSON.stringify(output)}\n`, 'utf8');
  fs.writeFileSync(outPath, text);
  fs.writeFileSync(`${outPath}.gz`, zlib.gzipSync(text, { level: 9 }));
}

module.exports = {
  KINDS, MAX_PLACE_M, MAX_ALLOW_M, DEFAULT_BOX, MAINLAND_LINK, RIVER_BRIDGES, haversine, nearestEdge, inOutline, buildGraph, distanceToGraph, checkPlaces,
  parseAllowList, toOutput, writeWalkFiles,
};
