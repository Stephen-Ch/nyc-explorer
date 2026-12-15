(function () {
  const R = 6371008.8;
  const NEAR_METRES = 50;
  const TIE_METRES = 1;
  const EPSILON = 1e-9;
  const SAME_POINT_METRES = 0.01;

  const toRadians = (value) => value * Math.PI / 180;
  const toDegrees = (value) => value * 180 / Math.PI;

  const keyForPair = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const projectFactory = (lat0) => {
    const cosLat0 = Math.cos(toRadians(lat0 || 0));
    return {
      toXY(lat, lng) {
        return {
          x: toRadians(lng) * R * cosLat0,
          y: toRadians(lat) * R,
        };
      },
      toLatLng(x, y) {
        return {
          lat: toDegrees(y / R),
          lng: toDegrees(x / (R * cosLat0)),
        };
      },
    };
  };

  const nearestPointOnSegment = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const denom = dx * dx + dy * dy;
    if (denom <= EPSILON) {
      const ddx = px - ax;
      const ddy = py - ay;
      return {
        t: 0,
        x: ax,
        y: ay,
        metres: Math.hypot(ddx, ddy),
      };
    }

    const tRaw = ((px - ax) * dx + (py - ay) * dy) / denom;
    const t = Math.min(1, Math.max(0, tRaw));
    const x = ax + t * dx;
    const y = ay + t * dy;
    return {
      t,
      x,
      y,
      metres: Math.hypot(px - x, py - y),
    };
  };

  const nearestOnPolyline = (lineXY, pointXY) => {
    if (!lineXY.length) {
      return { metres: Infinity, along: 0 };
    }
    if (lineXY.length === 1) {
      return {
        metres: Math.hypot(pointXY.x - lineXY[0].x, pointXY.y - lineXY[0].y),
        along: 0,
      };
    }

    let best = { metres: Infinity, along: 0 };
    let walked = 0;
    for (let i = 0; i < lineXY.length - 1; i += 1) {
      const a = lineXY[i];
      const b = lineXY[i + 1];
      const nearest = nearestPointOnSegment(pointXY.x, pointXY.y, a.x, a.y, b.x, b.y);
      const segmentLength = Math.hypot(b.x - a.x, b.y - a.y);
      const along = walked + nearest.t * segmentLength;
      if (nearest.metres < best.metres - EPSILON) {
        best = { metres: nearest.metres, along };
      }
      walked += segmentLength;
    }
    return best;
  };

  const polylineLength = (lineXY) => {
    let total = 0;
    for (let i = 0; i < lineXY.length - 1; i += 1) {
      total += Math.hypot(lineXY[i + 1].x - lineXY[i].x, lineXY[i + 1].y - lineXY[i].y);
    }
    return total;
  };

  const prepareGraph = (json) => {
    const rawNodes = Array.isArray(json && json.nodes) ? json.nodes : [];
    const rawEdges = Array.isArray(json && json.edges) ? json.edges : [];
    const lat0 = rawNodes.length
      ? rawNodes.reduce((sum, node) => sum + Number(node[1]), 0) / rawNodes.length
      : 0;
    const projector = projectFactory(lat0);

    const nodeMap = new Map();
    rawNodes.forEach((node) => {
      if (!Array.isArray(node) || node.length < 3) {
        return;
      }
      const id = Number(node[0]);
      const lat = Number(node[1]);
      const lng = Number(node[2]);
      if (!Number.isFinite(id) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return;
      }
      const xy = projector.toXY(lat, lng);
      nodeMap.set(id, { id, lat, lng, x: xy.x, y: xy.y });
    });

    const edges = [];
    const edgeMetresByKey = new Map();
    const adjacency = new Map();
    nodeMap.forEach((_, id) => {
      adjacency.set(id, []);
    });

    rawEdges.forEach((edge) => {
      if (!Array.isArray(edge) || edge.length < 3) {
        return;
      }
      const a = Number(edge[0]);
      const b = Number(edge[1]);
      const metres = Number(edge[2]);
      const nodeA = nodeMap.get(a);
      const nodeB = nodeMap.get(b);
      if (!nodeA || !nodeB || !Number.isFinite(metres) || metres < 0) {
        return;
      }
      const edgeIndex = edges.length;
      const entry = { a, b, metres, ax: nodeA.x, ay: nodeA.y, bx: nodeB.x, by: nodeB.y };
      edges.push(entry);
      edgeMetresByKey.set(keyForPair(a, b), metres);
      adjacency.get(a).push({ to: b, metres, edgeIndex });
      adjacency.get(b).push({ to: a, metres, edgeIndex });
    });

    // Plan 61 step 4: places with an approach point (a gate, path end or corner) are walked to and from it, not their pin.
    const approaches = new Map();
    (Array.isArray(json && json.approaches) ? json.approaches : []).forEach((entry) => {
      const lat = Number(entry && entry.lat);
      const lng = Number(entry && entry.lng);
      if (entry && typeof entry.place_id === 'string' && Number.isFinite(lat) && Number.isFinite(lng)) {
        approaches.set(entry.place_id, { lat, lng });
      }
    });

    return {
      lat0,
      projector,
      approaches,
      nodeMap,
      edges,
      edgeMetresByKey,
      adjacency,
    };
  };

  const snap = (graph, lat, lng) => {
    const pointXY = graph.projector.toXY(lat, lng);
    let best = null;
    graph.edges.forEach((edge) => {
      const nearest = nearestPointOnSegment(
        pointXY.x,
        pointXY.y,
        edge.ax,
        edge.ay,
        edge.bx,
        edge.by,
      );
      if (!best || nearest.metres < best.metres - EPSILON) {
        best = {
          a: edge.a,
          b: edge.b,
          t: nearest.t,
          x: nearest.x,
          y: nearest.y,
          metres: nearest.metres,
        };
      }
    });

    if (!best) {
      throw new Error('Graph has no usable edges');
    }

    const latLng = graph.projector.toLatLng(best.x, best.y);
    return {
      a: best.a,
      b: best.b,
      t: best.t,
      lat: latLng.lat,
      lng: latLng.lng,
      metres: best.metres,
    };
  };

  // Binary heap ordered by cost, then node id (plan 61 step 4: ties broken by node id, so equal routes draw the same way).
  const heapBefore = (p, q) => (Math.abs(p.cost - q.cost) > EPSILON ? p.cost < q.cost : p.nodeId < q.nodeId);
  const heapPush = (heap, item) => {
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!heapBefore(heap[i], heap[parent])) {
        break;
      }
      [heap[i], heap[parent]] = [heap[parent], heap[i]];
      i = parent;
    }
  };
  const heapPop = (heap) => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let best = i;
        if (l < heap.length && heapBefore(heap[l], heap[best])) {
          best = l;
        }
        if (r < heap.length && heapBefore(heap[r], heap[best])) {
          best = r;
        }
        if (best === i) {
          break;
        }
        [heap[i], heap[best]] = [heap[best], heap[i]];
        i = best;
      }
    }
    return top;
  };

  // Stops once every target node is settled (both ends of the destination street), when targets are given.
  const dijkstra = (graph, sourceCosts, targets) => {
    const dist = new Map();
    const prev = new Map();
    const settled = new Set();
    const heap = [];
    const waiting = new Set(targets || []);

    sourceCosts.forEach((cost, nodeId) => {
      const known = dist.get(nodeId);
      if (known === undefined || cost < known - EPSILON) {
        dist.set(nodeId, cost);
        heapPush(heap, { nodeId, cost });
      }
    });

    while (heap.length) {
      const current = heapPop(heap);
      if (settled.has(current.nodeId)) {
        continue;
      }
      const known = dist.get(current.nodeId);
      if (known === undefined || current.cost > known + EPSILON) {
        continue;
      }
      settled.add(current.nodeId);
      waiting.delete(current.nodeId);
      if (targets && !waiting.size) {
        break;
      }
      const neighbors = graph.adjacency.get(current.nodeId) || [];
      neighbors.forEach((neighbor) => {
        if (settled.has(neighbor.to)) {
          return;
        }
        const nextCost = current.cost + neighbor.metres;
        const oldCost = dist.get(neighbor.to);
        if (oldCost === undefined || nextCost < oldCost - EPSILON) {
          dist.set(neighbor.to, nextCost);
          prev.set(neighbor.to, current.nodeId);
          heapPush(heap, { nodeId: neighbor.to, cost: nextCost });
        }
      });
    }

    return { dist, prev, settled: settled.size };
  };

  const buildNodePath = (prev, start, end) => {
    const out = [end];
    let cursor = end;
    while (cursor !== start) {
      if (!prev.has(cursor)) {
        return null;
      }
      cursor = prev.get(cursor);
      out.push(cursor);
    }
    out.reverse();
    return out;
  };

  const buildNodePathFromEnd = (prev, end) => {
    const out = [end];
    let cursor = end;
    while (prev.has(cursor)) {
      cursor = prev.get(cursor);
      out.push(cursor);
    }
    out.reverse();
    return out;
  };

  const planWalk = (graph, groups, fromId, toId, nearMetres = NEAR_METRES) => {
    const groupList = Array.isArray(groups) ? groups : [];
    const groupById = new Map(groupList.map((group) => [group.id, group]));
    const fromGroup = groupById.get(fromId);
    const toGroup = groupById.get(toId);

    if (!fromGroup || !toGroup) {
      return { ok: false, reason: 'unknown-place' };
    }
    if (fromId === toId) {
      return { ok: false, reason: 'same-place' };
    }
    if (!graph || !Array.isArray(graph.edges) || !graph.edges.length) {
      return { ok: false, reason: 'no-walk' };
    }

    const snapPlace = (group) => {
      const approach = graph.approaches && graph.approaches.get(group.id);
      return approach ? snap(graph, approach.lat, approach.lng) : snap(graph, group.lat, group.lng);
    };
    const fromSnap = snapPlace(fromGroup);
    const toSnap = snapPlace(toGroup);
    const fromXY = graph.projector.toXY(fromSnap.lat, fromSnap.lng);
    const toXY = graph.projector.toXY(toSnap.lat, toSnap.lng);
    if (Math.hypot(fromXY.x - toXY.x, fromXY.y - toXY.y) < SAME_POINT_METRES) {
      return { ok: false, reason: 'same-point' };
    }

    const fromEdgeMetres = graph.edgeMetresByKey.get(keyForPair(fromSnap.a, fromSnap.b));
    const toEdgeMetres = graph.edgeMetresByKey.get(keyForPair(toSnap.a, toSnap.b));
    if (!Number.isFinite(fromEdgeMetres) || !Number.isFinite(toEdgeMetres)) {
      return { ok: false, reason: 'no-walk' };
    }

    const sourceCosts = new Map();
    sourceCosts.set(fromSnap.a, fromSnap.t * fromEdgeMetres);
    sourceCosts.set(fromSnap.b, (1 - fromSnap.t) * fromEdgeMetres);
    const { dist, prev, settled } = dijkstra(graph, sourceCosts, [toSnap.a, toSnap.b]);

    let bestGraph = null;
    const candidates = [
      { end: toSnap.a, extra: toSnap.t * toEdgeMetres },
      { end: toSnap.b, extra: (1 - toSnap.t) * toEdgeMetres },
    ];
    candidates.forEach((candidate) => {
      const d = dist.get(candidate.end);
      if (!Number.isFinite(d)) {
        return;
      }
      const total = d + candidate.extra;
      if (!bestGraph || total < bestGraph.metres - EPSILON) {
        bestGraph = { end: candidate.end, metres: total };
      }
    });

    let bestDirect = null;
    if (keyForPair(fromSnap.a, fromSnap.b) === keyForPair(toSnap.a, toSnap.b)) {
      const edgeMetres = graph.edgeMetresByKey.get(keyForPair(fromSnap.a, fromSnap.b));
      if (Number.isFinite(edgeMetres)) {
        bestDirect = Math.abs(fromSnap.t - toSnap.t) * edgeMetres;
      }
    }

    let chosenLine = null;
    let chosenMetres = null;
    if (
      Number.isFinite(bestDirect)
      && (!bestGraph || bestDirect <= bestGraph.metres + EPSILON)
    ) {
      chosenLine = [
        [fromSnap.lat, fromSnap.lng],
        [toSnap.lat, toSnap.lng],
      ];
      chosenMetres = bestDirect;
    } else if (bestGraph) {
      const pathNodes = buildNodePathFromEnd(prev, bestGraph.end);
      chosenLine = [[fromSnap.lat, fromSnap.lng]];
      pathNodes.forEach((nodeId) => {
        const node = graph.nodeMap.get(nodeId);
        if (node) {
          chosenLine.push([node.lat, node.lng]);
        }
      });
      chosenLine.push([toSnap.lat, toSnap.lng]);
      chosenMetres = bestGraph.metres;
    } else {
      return { ok: false, reason: 'no-walk' };
    }

    const lineXY = chosenLine.map(([lat, lng]) => graph.projector.toXY(lat, lng));
    const totalLineLength = polylineLength(lineXY);

    const middle = [];
    groupList.forEach((group) => {
      if (!group || typeof group.id !== 'string') {
        return;
      }
      if (group.id === fromId || group.id === toId) {
        return;
      }
      const nearest = nearestOnPolyline(lineXY, graph.projector.toXY(group.lat, group.lng));
      if (nearest.metres <= nearMetres + EPSILON) {
        middle.push({
          id: group.id,
          name: group.name,
          count: Array.isArray(group.stories) ? group.stories.length : 0,
          metres: nearest.metres,
          along: nearest.along,
        });
      }
    });

    middle.sort((a, b) => a.along - b.along);
    const tieSorted = [];
    for (let i = 0; i < middle.length; ) {
      const baseAlong = middle[i].along;
      const run = [middle[i]];
      i += 1;
      while (i < middle.length && middle[i].along <= baseAlong + TIE_METRES + EPSILON) {
        run.push(middle[i]);
        i += 1;
      }
      run.sort((a, b) => {
        const da = Math.round(a.metres);
        const db = Math.round(b.metres);
        if (da !== db) {
          return da - db;
        }
        return (a.name || '').localeCompare(b.name || '');
      });
      tieSorted.push(...run);
    }

    const list = [
      {
        id: fromGroup.id,
        name: fromGroup.name,
        count: Array.isArray(fromGroup.stories) ? fromGroup.stories.length : 0,
        metres: fromSnap.metres,
        along: 0,
      },
      ...tieSorted,
      {
        id: toGroup.id,
        name: toGroup.name,
        count: Array.isArray(toGroup.stories) ? toGroup.stories.length : 0,
        metres: toSnap.metres,
        along: totalLineLength,
      },
    ];

    return {
      ok: true,
      line: chosenLine,
      metres: chosenMetres,
      list,
      settled,
    };
  };

  // Plan 62: the 22 interests, slug -> label, as in core.interest (db/migrations 0001 + 0003).
  // Plan 64: plus the 4 in tools/stories-export/interests-extra.json (not in the database); a unit test keeps them equal.
  const INTEREST_LABELS = Object.freeze({
    'lgbtq-history': 'LGBTQ History',
    'labor-history': "Labor & Workers' Rights",
    'politics-civic': 'Politics & Civic History',
    'public-art': 'Public Art & Monuments',
    architecture: 'Architecture & Landmarks',
    'music-nightlife': 'Music & Nightlife',
    'arts-bohemia': 'Arts & Bohemian Culture',
    'crime-scandal': 'Crime & Scandal',
    'commerce-industry': 'Commerce & Industry',
    'protest-activism': 'Protest & Free Expression',
    'african-american-history': 'African American History',
    'irish-history': 'Irish History & Immigration',
    immigration: 'Immigration & Ethnic Communities',
    'chinese-history': 'Chinese History',
    'womens-history': "Women's History",
    religion: 'Religion & Faith',
    'native-american-history': 'Native American History',
    'jewish-history': 'Jewish History',
    'italian-history': 'Italian History & Immigration',
    'food-drink': 'Food & Drink',
    'theater-entertainment': 'Theater & Entertainment',
    'waterfront-maritime': 'Waterfront & Maritime',
    'health-medicine': 'Health & Medicine',
    'charity-welfare': 'Charity & Social Welfare',
    'parks-public-space': 'Parks & Public Spaces',
    transit: 'Transit & Getting Around',
  });

  // Plan 62: keep From (first) and To (last) always; keep a middle item only when its place has a picked interest.
  // Nothing picked: the same items back. planWalk is not changed.
  const filterWalkList = (list, groupsById, picked) => {
    const items = Array.isArray(list) ? list : [];
    const wanted = new Set(picked || []);
    if (!wanted.size || items.length <= 2) {
      return items.slice();
    }
    const groupOf = (id) => (groupsById && typeof groupsById.get === 'function' ? groupsById.get(id) : groupsById && groupsById[id]);
    const matches = (item) => {
      const group = groupOf(item.id);
      const tags = group && Array.isArray(group.interests) ? group.interests : [];
      return tags.some((tag) => wanted.has(tag));
    };
    return [items[0], ...items.slice(1, -1).filter(matches), items[items.length - 1]];
  };

  const api = {
    NEAR_METRES,
    TIE_METRES,
    INTEREST_LABELS,
    prepareGraph,
    snap,
    planWalk,
    filterWalkList,
  };

  if (typeof window !== 'undefined') {
    window.WalkCore = api;
  }
  if (typeof module !== 'undefined') {
    module.exports = api;
  }
})();
