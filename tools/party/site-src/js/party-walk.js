// NYE party copy (amendment A1): the route maker. Replaces the app's walk.js in the party copy only.
// From/To: typed address, corner or researched place (with suggestions), a tap on the map, or My location.
// Everything is looked up on the phone; nothing typed or located is sent anywhere.
(function () {
  const map = window.__nycMap;
  const W = window.WalkCore;
  const R = window.PartyRoute;
  const LK = window.PartyLookup;
  if (!map || !W || !R || !LK || typeof window.__nycOnEra !== 'function') return;

  // ---- state that survives a year change
  const ends = { from: newEnd(), to: newEnd() };
  const picked = new Set();
  let runId = 0; // bumped by every change; async answers with an old runId are ignored
  let graph = null; let graphPromise = null;
  let outline = null; let outlinePromise = null;
  let corners = null; let cornersPromise = null;
  let addresses = null; let addressesPromise = null; let addressesFailed = false;
  let pickingFor = null;
  let routeLine = null;
  const endMarkers = { from: null, to: null };
  const snapMarkers = [];

  function newEnd() { return { text: '', kind: null, id: null, lat: null, lng: null, label: '', confirmed: false }; }

  // ---- panel elements (rebuilt on each year change, as the app does)
  let panel = null; let ui = null;

  const el = (tag, attrs, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text != null) node.textContent = text;
    return node;
  };
  const clear = (node) => { while (node && node.firstChild) node.removeChild(node.firstChild); };
  const allGroups = () => (typeof window.__nycGetStoryGroups === 'function' ? window.__nycGetStoryGroups() : null) || [];
  // Amendment A3: only places inside the party demo area (Canal St to 42nd St) are offered or shown.
  const groups = () => allGroups().filter((g) => R.inArea(g.lat, g.lng));
  const AREA_MSG = 'The party demo covers Canal St to 42nd St. Pick a start and end in that area.';
  let lastResult = null;

  const fetchJson = (url) => fetch(url, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
  const ensureGraph = () => graph ? Promise.resolve(graph) : (graphPromise = graphPromise || fetchJson('/content/walk-graph.v1.json')
    .then((j) => { graph = W.prepareGraph(j); return graph; }).catch((e) => { graphPromise = null; throw e; }));
  const ensureOutline = () => outline ? Promise.resolve(outline) : (outlinePromise = outlinePromise || fetchJson('/content/manhattan-outline.json')
    .then((j) => { outline = j; return j; }).catch((e) => { outlinePromise = null; throw e; }));
  const ensureCorners = () => corners ? Promise.resolve(corners) : (cornersPromise = cornersPromise || fetchJson('/content/corners.v1.json')
    .then((j) => { corners = LK.prepareCorners(j); return corners; }).catch((e) => { cornersPromise = null; throw e; }));
  const ensureAddresses = () => addresses ? Promise.resolve(addresses) : (addressesPromise = addressesPromise || fetchJson('/content/addresses.v1.json')
    .then((j) => { addresses = LK.prepareAddresses(j); addressesFailed = false; return addresses; })
    .catch((e) => { addressesPromise = null; addressesFailed = true; throw e; }));

  // ---- clearing: any change wipes the drawn route (plan A1 item 6)
  function clearRoute() {
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    snapMarkers.splice(0).forEach((m) => map.removeLayer(m));
    if (typeof window.__nycCloseStoryCard === 'function') window.__nycCloseStoryCard();
    if (typeof window.__nycShowOnlyStoryPins === 'function') window.__nycShowOnlyStoryPins([]);
    if (ui) { clear(ui.list); ui.message.textContent = ''; ui.confirm.hidden = true; ui.clearBtn.hidden = true; clear(ui.interestList); ui.interestBox.hidden = true; }
    picked.clear();
    lastResult = null;
  }
  function changed() { runId += 1; pickingFor = null; clearRoute(); }

  function drawEndMarker(which) {
    if (endMarkers[which]) { map.removeLayer(endMarkers[which]); endMarkers[which] = null; }
    const e = ends[which];
    if (e.kind === 'point' && Number.isFinite(e.lat)) {
      endMarkers[which] = L.circleMarker([e.lat, e.lng], { radius: 8, color: which === 'from' ? '#2e7d32' : '#b71c1c', weight: 3, fillOpacity: 0.6 }).addTo(map);
    }
  }

  function setEnd(which, patch) {
    Object.assign(ends[which], newEnd(), patch);
    if (ui) {
      ui[which].input.value = ends[which].text;
      ui[which].status.textContent = ends[which].label ? `Using: ${ends[which].label}` : '';
      if (ends[which].kind === 'point') {
        const e = ends[which];
        if (outline && !R.inOutline(outline, e.lat, e.lng)) ui[which].status.textContent = 'That spot is outside our street map.';
        else if (!R.inArea(e.lat, e.lng)) ui[which].status.textContent = AREA_MSG;
      }
      clear(ui[which].choices);
    }
    drawEndMarker(which);
    changed();
  }

  // ---- reading typed text: place, then corner, then address (plan A1 item 2)
  function placeMatches(text, list) {
    const t = text.trim().toLowerCase();
    if (!t) return [];
    const exact = list.filter((g) => g.name.toLowerCase() === t);
    if (exact.length) return exact;
    return list.filter((g) => g.name.toLowerCase().startsWith(t));
  }

  // -> Promise<{ status: 'one'|'choices'|'none'|'loading-failed', items: [{label, kind, id?, lat?, lng?}], reason }>
  async function usable(items) {
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (e) { return items; }
    const kept = items.filter((i) => i.kind !== 'point' || R.checkPoint(W, G, O, i.lat, i.lng).ok);
    kept.areaDropped = items.some((i) => i.kind === 'point' && R.checkPoint(W, G, O, i.lat, i.lng).reason === 'area');
    return kept;
  }
  async function resolveText(text) {
    const r = await resolveRaw(text);
    if (r.status !== 'one' && r.status !== 'choices') return r;
    const items = await usable(r.items);
    if (!items.length) return { status: 'none', items: [], reason: items.areaDropped ? 'area' : r.reason === 'number-not-listed' ? 'number-not-listed' : 'outside' };
    return { ...r, status: items.length === 1 && r.status === 'one' ? 'one' : (items.length === 1 ? 'choices' : r.status), items };
  }
  async function resolveRaw(text) {
    const places = placeMatches(text, groups());
    if (!places.length && placeMatches(text, allGroups()).length) return { status: 'none', items: [], reason: 'area' };
    if (places.length) return { status: places.length === 1 ? 'one' : 'choices', items: places.map((g) => ({ label: g.name, kind: 'place', id: g.id })) };
    if (window.StreetNorm.splitCorner(text)) {
      const c = LK.findCorner(await ensureCorners(), text);
      if (c.status !== 'none') return { status: c.status, items: c.items.map((i) => ({ ...i, kind: 'point' })) };
      if (!window.StreetNorm.splitAddress(text)) return { status: 'none', items: [], reason: 'corner' };
    }
    if (window.StreetNorm.splitAddress(text)) {
      let A;
      try { A = await ensureAddresses(); } catch (e) { return { status: 'loading-failed', items: [] }; }
      const a = LK.findAddress(A, text);
      return { status: a.status, items: a.items.map((i) => ({ ...i, kind: 'point' })), reason: a.reason || 'address' };
    }
    return { status: 'none', items: [], reason: 'unknown' };
  }

  function showChoices(which, items, heading) {
    const box = ui[which].choices;
    clear(box);
    if (!items.length) return;
    box.appendChild(el('p', { class: 'choices-head' }, heading));
    items.slice(0, 6).forEach((it) => {
      const b = el('button', { type: 'button', 'data-testid': `walk-${which}-choice` }, it.label);
      b.addEventListener('click', () => {
        setEnd(which, { text: it.label, kind: it.kind, id: it.id || null, lat: it.lat ?? null, lng: it.lng ?? null, label: it.label });
      });
      box.appendChild(b);
    });
  }

  // Suggestions while typing (all from the phone's own lists)
  const suggestTimer = { from: null, to: null };
  const suggestSeq = { from: 0, to: 0 };
  function onType(which) {
    const text = ui[which].input.value;
    Object.assign(ends[which], newEnd(), { text });
    drawEndMarker(which);
    ui[which].status.textContent = '';
    changed();
    clearTimeout(suggestTimer[which]);
    suggestSeq[which] += 1;
    const my = suggestSeq[which];
    suggestTimer[which] = setTimeout(async () => {
      if (text.trim().length < 2) { clear(ui[which].choices); return; }
      if (window.StreetNorm.splitAddress(text) && !addresses) ui[which].status.textContent = 'Loading addresses...';
      const r = await resolveText(text);
      if (my !== suggestSeq[which] || !ui || ui[which].input.value !== text) {
        if (ui && ui[which].status.textContent === 'Loading addresses...') ui[which].status.textContent = '';
        return;
      }
      ui[which].status.textContent = r.status === 'loading-failed' ? 'Addresses could not load. Try a corner or Pick on map.' : r.reason === 'area' ? AREA_MSG : '';
      if (r.status === 'one' || r.status === 'choices') showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Suggestions:');
      else clear(ui[which].choices);
    }, 200);
  }

  // ---- My location (asked only on the tap)
  function locate(which) {
    if (!navigator.geolocation) { ui[which].status.textContent = 'This phone cannot share its location. Type a place or Pick on map.'; return; }
    changed();
    const my = runId;
    ui[which].status.textContent = 'Finding your location...';
    const stale = () => { if (my === runId) return false; if (ui && ui[which].status.textContent === 'Finding your location...') ui[which].status.textContent = ''; return true; };
    navigator.geolocation.getCurrentPosition((pos) => {
      if (stale()) return;
      if (pos.coords.accuracy > 200) { ui[which].status.textContent = 'Location too rough. Type a corner or Pick on map.'; return; }
      setEnd(which, { text: 'My location', kind: 'point', lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'My location' });
    }, (err) => {
      if (stale()) return;
      ui[which].status.textContent = err && err.code === 1
        ? 'Location is turned off for this page. Type a place or Pick on map.'
        : 'Could not find your location in time. Type a place or Pick on map.';
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // ---- Pick on map
  function startPick(which) {
    changed();
    pickingFor = which;
    ui[which].status.textContent = 'Tap the map to set this point.';
    document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  map.on('click', (ev) => {
    if (!pickingFor) return;
    const which = pickingFor;
    pickingFor = null;
    setEnd(which, { text: 'Picked on map', kind: 'point', lat: ev.latlng.lat, lng: ev.latlng.lng, label: 'Picked on map' });
  });

  // ---- Go
  async function go(confirmed) {
    changed();
    const my = runId;
    ui.message.textContent = 'Making your route...';
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (e) {
      if (my === runId) ui.message.textContent = 'Routes are not available right now.';
      return;
    }
    if (my !== runId) return;
    // Resolve typed text that has not been resolved yet (or a place name in a new year).
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind === 'place' && !groups().some((g) => g.id === e.id)) { e.kind = null; e.id = null; }
      if (!e.kind) {
        if (!e.text.trim()) { ui.message.textContent = 'Pick a From and a To.'; return; }
        const r = await resolveText(e.text);
        if (my !== runId) return;
        if (r.status === 'one') {
          Object.assign(e, { kind: r.items[0].kind, id: r.items[0].id || null, lat: r.items[0].lat ?? null, lng: r.items[0].lng ?? null, label: r.items[0].label });
          ui[which].status.textContent = `Using: ${e.label}`;
          drawEndMarker(which);
          clear(ui[which].choices);
        } else if (r.status === 'choices') {
          showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Which one?');
          ui.message.textContent = `Pick one of the choices for ${which === 'from' ? 'From' : 'To'}.`;
          return;
        } else if (r.status === 'loading-failed') {
          ui.message.textContent = 'Addresses could not load. Try a corner or Pick on map.';
          return;
        } else {
          ui.message.textContent = `${which === 'from' ? 'From' : 'To'}: ${r.reason === 'area' ? AREA_MSG : r.reason === 'number-not-listed' ? 'That number is not on our address list. Try a nearby corner, or Pick on map.' : r.reason === 'outside' ? 'That spot is outside our street map. Try another, or Pick on map.' : r.reason === 'corner' ? 'Corner not found. Try another way of writing it, or Pick on map.' : 'Not found. Try an address, a corner like 5th Ave & 14th St, or Pick on map.'}`;
          return;
        }
      }
    }
    // Check point ends (plan A1 item 4)
    const needConfirm = [];
    const snaps = [];
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind !== 'point') continue;
      const c = R.checkPoint(W, G, O, e.lat, e.lng);
      if (!c.ok) { ui.message.textContent = c.reason === 'area' ? `${which === 'from' ? 'From' : 'To'}: ${AREA_MSG}` : `${which === 'from' ? 'From' : 'To'}: that spot is outside our street map.`; return; }
      snaps.push(c.snap);
      if (c.confirm && !e.confirmed) needConfirm.push([which, Math.round(c.snap.metres)]);
    }
    snaps.forEach((p) => snapMarkers.push(L.circleMarker([p.lat, p.lng], { radius: 4, color: '#555', weight: 2 }).addTo(map)));
    if (needConfirm.length && !confirmed) {
      ui.message.textContent = needConfirm.map(([w, m]) => `${w === 'from' ? 'From' : 'To'} is ${m} m from the nearest street.`).join(' ') + ' Start from the street point shown?';
      ui.confirm.hidden = false;
      return;
    }
    needConfirm.forEach(([w]) => { ends[w].confirmed = true; });
    const result = R.plan(W, G, groups(), endFor('from'), endFor('to'), []);
    if (my !== runId) return;
    if (!result.ok) {
      ui.message.textContent = result.reason === 'same-place' || result.reason === 'same-point'
        ? 'From and To are the same spot. Pick two different places.' : 'No route found between these places.';
      return;
    }
    routeLine = L.polyline(result.line, { color: '#b5651d', weight: 5, opacity: 0.85, interactive: false }).addTo(map);
    const lineEl = routeLine.getElement(); if (lineEl) lineEl.setAttribute('data-testid', 'walk-line');
    const box = routeLine.getBounds();
    ['from', 'to'].forEach((w) => { const e = ends[w]; if (e.kind === 'point') box.extend([e.lat, e.lng]); });
    result.storyPlaceIds.forEach((id) => { const g = groups().find((x) => x.id === id); if (g) box.extend([g.lat, g.lng]); });
    map.fitBounds(box, { padding: [32, 32], maxZoom: 17 });
    lastResult = { G, from: endFor('from'), to: endFor('to'), runId: my };
    showResult(result);
    fillInterests(result.interestCounts);
    ui.clearBtn.hidden = false;
    document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function showResult(result) {
    renderRows(result.rows);
    if (typeof window.__nycShowOnlyStoryPins === 'function') window.__nycShowOnlyStoryPins(result.storyPlaceIds);
    const n = result.storyPlaceIds.length;
    if (n) ui.message.textContent = `${n} story ${n === 1 ? 'place' : 'places'} on this route`;
    else if (picked.size) ui.message.textContent = 'No stories for those interests on this route. Try another interest.';
    else ui.message.textContent = 'No stories on this route yet. Try another start or end.';
  }
  // Interest tap (A3): same route, re-filter the list and pins only. Does not call changed().
  function refilter() {
    if (!lastResult || lastResult.runId !== runId) return;
    const r = R.plan(W, lastResult.G, groups(), lastResult.from, lastResult.to, [...picked]);
    if (!r.ok) return;
    if (typeof window.__nycCloseStoryCard === 'function') window.__nycCloseStoryCard();
    showResult(r);
  }
  const endFor = (w) => (ends[w].kind === 'place' ? { kind: 'place', id: ends[w].id } : { kind: 'point', lat: ends[w].lat, lng: ends[w].lng });

  function renderRows(rows) {
    clear(ui.list);
    rows.forEach((row) => {
      const li = el('li');
      const prefix = row.role === 'start' ? 'Start: ' : row.role === 'end' ? 'End: ' : '';
      const name = row.name || ends[row.role === 'start' ? 'from' : 'to'].label || 'your point';
      if (row.isStory) {
        const b = el('button', { type: 'button', 'data-testid': 'walk-item', 'data-point-id': row.id }, `${prefix}${name}, ${row.count === 1 ? '1 story' : `${row.count} stories`}`);
        b.addEventListener('click', () => window.__nycOpenStoryGroup && window.__nycOpenStoryGroup(row.id, b));
        li.appendChild(b);
      } else {
        li.appendChild(el('span', { 'data-testid': 'walk-endpoint', 'data-point-id': row.id }, `${prefix}${name}`));
      }
      ui.list.appendChild(li);
    });
  }

  // ---- panel
  function endBlock(which, labelText) {
    const wrap = el('div', { class: 'end-block' });
    const label = el('label', { for: `walk-${which}` }, labelText);
    const input = el('input', { id: `walk-${which}`, 'data-testid': `walk-${which}`, type: 'text', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false',
      placeholder: 'Address, corner or place' });
    input.value = ends[which].text;
    input.addEventListener('input', () => onType(which));
    const buttons = el('div', { class: 'end-buttons' });
    const loc = el('button', { type: 'button', 'data-testid': `walk-${which}-locate` }, 'My location');
    loc.addEventListener('click', () => locate(which));
    const pick = el('button', { type: 'button', 'data-testid': `walk-${which}-pick` }, 'Pick on map');
    pick.addEventListener('click', () => startPick(which));
    buttons.appendChild(loc); buttons.appendChild(pick);
    const status = el('div', { 'data-testid': `walk-${which}-status`, 'aria-live': 'polite', class: 'end-status' });
    status.textContent = ends[which].label ? `Using: ${ends[which].label}` : '';
    const choices = el('div', { 'data-testid': `walk-${which}-choices`, class: 'choices' });
    [label, input, buttons, status, choices].forEach((n) => wrap.appendChild(n));
    return { wrap, input, status, choices };
  }

  function buildPanel() {
    const mapWrap = document.getElementById('map-wrap');
    panel = el('section', { 'data-testid': 'walk-panel', 'aria-labelledby': 'walk-title' });
    panel.appendChild(el('h2', { id: 'walk-title' }, `Make a route in ${window.__nycGetEra()}`));
    // From and To first (like a maps app), then interests
    const from = endBlock('from', 'From');
    const to = endBlock('to', 'To');
    panel.appendChild(from.wrap); panel.appendChild(to.wrap);
    const interestBox = el('div', { role: 'group', 'aria-labelledby': 'walk-interests-title', 'data-testid': 'walk-interests' });
    interestBox.appendChild(el('p', { id: 'walk-interests-title' }, 'On this route: pick an interest to see only those'));
    const interestList = el('div', { class: 'interest-list' });
    interestBox.appendChild(interestList);
    interestBox.hidden = true;
    panel.appendChild(el('p', { class: 'privacy' }, 'Your location and what you type stay on your phone. Map pictures come from OpenStreetMap, so it sees which part of the map you view.'));
    const goBtn = el('button', { type: 'button', 'data-testid': 'walk-go' }, 'Go');
    goBtn.addEventListener('click', () => go(false));
    const confirm = el('button', { type: 'button', 'data-testid': 'walk-confirm' }, 'Yes, start from the street point');
    confirm.hidden = true;
    confirm.addEventListener('click', () => go(true));
    const clearBtn = el('button', { type: 'button', 'data-testid': 'walk-show-all' }, 'Clear route');
    clearBtn.hidden = true;
    clearBtn.addEventListener('click', () => changed());
    const message = el('div', { 'data-testid': 'walk-message', 'aria-live': 'polite' });
    const list = el('ol', { 'data-testid': 'walk-list' });
    [goBtn, confirm, clearBtn, message, interestBox, list].forEach((n) => panel.appendChild(n));
    mapWrap.parentNode.insertBefore(panel, mapWrap);
    ui = { from, to, message, list, confirm, clearBtn, interestList, interestBox, goBtn };
    ['from', 'to'].forEach(drawEndMarker);
  }

  const labelFor = (slug) => (W.INTEREST_LABELS && W.INTEREST_LABELS[slug]) || slug;
  // A3: interests come from the drawn route; shown only when the route has 2 or more.
  function fillInterests(counts) {
    clear(ui.interestList);
    const tags = Object.keys(counts || {});
    if (tags.length < 2) { ui.interestBox.hidden = true; return; }
    tags.sort((a, b) => labelFor(a).localeCompare(labelFor(b))).forEach((tag) => {
      const n = counts[tag];
      const b = el('button', { type: 'button', 'data-testid': 'walk-interest', 'data-tag': tag, 'aria-pressed': 'false' },
        `${labelFor(tag)} (${n} ${n === 1 ? 'place' : 'places'})`);
      b.addEventListener('click', () => {
        if (picked.has(tag)) picked.delete(tag); else picked.add(tag);
        b.setAttribute('aria-pressed', picked.has(tag) ? 'true' : 'false');
        refilter();
      });
      ui.interestList.appendChild(b);
    });
    ui.interestBox.hidden = false;
  }

  window.__nycOnEra(() => {
    changed();
    pickingFor = null;
    // interests are per year: drop picks the new year does not have (re-checked when its places load)
    picked.clear();
    ['from', 'to'].forEach((w) => { if (ends[w].kind === 'place') { ends[w].kind = null; ends[w].id = null; ends[w].label = ''; } });
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null; ui = null;
    buildPanel();
  });
  const areaLine = L.polygon(R.DEMO_AREA, { color: '#b5651d', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(map);
  map.fitBounds(areaLine.getBounds(), { padding: [8, 8] });
  buildPanel();
  ensureGraph().catch(() => {});
  ensureCorners().catch(() => {});
  ensureOutline().catch(() => {});
})();
