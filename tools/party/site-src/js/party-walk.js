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

  // place: the story place this end was set to ({ id, name, lat, lng }), kept through year changes; seen: one typed but not yet used
  function newEnd() { return { text: '', kind: null, id: null, lat: null, lng: null, label: '', confirmed: false, place: null, seen: null }; }

  // ---- panel elements (rebuilt on each year change, as the app does)
  let panel = null; let ui = null; let results = null; // A10: results (route list, Clear route) sit below the map

  const el = (tag, attrs, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text != null) node.textContent = text;
    return node;
  };
  const clear = (node) => { while (node && node.firstChild) node.removeChild(node.firstChild); };
  const allGroups = () => (typeof window.__nycGetStoryGroups === 'function' ? window.__nycGetStoryGroups() : null) || [];
  // Amendment A3/A5: only places inside the party demo area (9th-23rd St, 6th-3rd Ave) are offered or shown.
  const groups = () => allGroups().filter((g) => R.inArea(g.lat, g.lng));
  const AREA_MSG = 'The party demo covers 9th St to 23rd St, between 6th Ave and 3rd Ave. Pick a start and end in that area.';
  // A9: no 'not found' style wording; typed text that matches nothing gets the area message plus a hint
  const TRY_HINT = 'Try an address, a corner like 5th Ave & 14th St, or Pick on map.';
  const LOCATE_OUT = "You're outside the party area right now. Type a place in it, or Pick on map.";
  let lastResult = null;

  const fetchJson = (url) => window.__nycFetch(url).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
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
    if (ui) { clear(ui.list); ui.message.textContent = ''; ui.slow.textContent = ''; ui.confirm.hidden = true; ui.clearBtn.hidden = true; }
    lastResult = null;
  }
  // ---- A3.1: interests are search criteria for the current From/To and year, chosen before Go
  let previewSeq = 0;
  let shownTags = new Set();
  const NOTE_SET = 'Set From and To to see the interests on that route.';
  function setInterestNote(text) {
    if (!ui) return;
    clear(ui.interestList);
    shownTags = new Set();
    ui.interestNote.textContent = text;
  }
  // any change to From, To or year: picks and old buttons go at once (plan A3.1 step 5)
  function endsChanged() {
    previewSeq += 1;
    picked.clear();
    setInterestNote(NOTE_SET);
  }
  // A story place as an end: remembered by id, name and spot. In a year without it, its spot is used as a map point.
  const placeOf = (id) => { const g = groups().find((x) => x.id === id); return g ? { id: g.id, name: g.name, lat: g.lat, lng: g.lng } : null; };
  function settlePlaces() {
    if (!groups().length) return;
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind || !e.place || waiting[which]) continue; // a location on its way replaces this end
      const p = e.place;
      const g = groups().find((x) => x.id === p.id) || groups().find((x) => x.name === p.name);
      Object.assign(e, g ? { kind: 'place', id: g.id, lat: null, lng: null, label: g.name }
        : { kind: 'point', id: null, lat: p.lat, lng: p.lng, label: `${p.name} (map point)`, confirmed: true });
      if (ui) ui[which].status.textContent = `Using: ${e.label}`;
      drawEndMarker(which);
    }
  }
  const loadFailText = (r) => (r.what === 'streets' ? 'Street names could not load. Check your signal, or Pick on map.' : 'Addresses could not load. Try a corner or Pick on map.');
  async function previewEnd(which) {
    const e = ends[which];
    if (e.kind === 'place') return groups().some((g) => g.id === e.id) ? { end: { kind: 'place', id: e.id } } : { note: NOTE_SET };
    if (e.kind === 'point') return { end: { kind: 'point', lat: e.lat, lng: e.lng } };
    if (!e.text.trim()) return { note: NOTE_SET };
    const r = await resolveText(e.text);
    if (r.status === 'one') { const it = r.items[0]; return { end: it.kind === 'place' ? { kind: 'place', id: it.id } : { kind: 'point', lat: it.lat, lng: it.lng } }; }
    if (r.status === 'choices') return { note: `Pick one of the choices for ${which === 'from' ? 'From' : 'To'}.` };
    if (r.status === 'loading-failed') return { note: loadFailText(r) };
    if (r.reason === 'area') return { note: AREA_MSG };
    return { note: `${which === 'from' ? 'From' : 'To'}: keep typing, or try a corner like 5th Ave & 14th St.` };
  }
  async function preview(scrollAfter) {
    if (!ui) return;
    previewSeq += 1;
    const my = previewSeq;
    const stale = () => my !== previewSeq || !ui;
    if (!allGroups().length) { setInterestNote('Loading...'); return; }
    settlePlaces();
    const ends2 = {};
    for (const which of ['from', 'to']) {
      const p2 = await previewEnd(which);
      if (stale()) return;
      if (p2.note) { setInterestNote(p2.note); return; }
      ends2[which] = p2.end;
    }
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (err) { if (!stale()) setInterestNote('Routes are not available right now.'); return; }
    if (stale()) return;
    for (const which of ['from', 'to']) {
      const e = ends2[which];
      if (e.kind !== 'point') continue;
      const c = R.checkPoint(W, G, O, e.lat, e.lng);
      if (!c.ok) { setInterestNote(c.reason === 'area' ? `${which === 'from' ? 'From' : 'To'}: ${AREA_MSG}` : `${which === 'from' ? 'From' : 'To'}: ${AREA_MSG}`); return; }
    }
    const r = R.plan(W, G, groups(), ends2.from, ends2.to, []);
    if (stale()) return;
    if (!r.ok) { setInterestNote(r.reason === 'same-place' || r.reason === 'same-point' ? 'From and To are the same spot. Pick two different places.' : 'No route found between these places.'); return; }
    fillInterests(r.interestCounts, r.storyPlaceIds.length);
    if (scrollAfter) ui.interestBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function changed(keepPick) {
    runId += 1;
    goAsked = false;
    if (!keepPick) { pickingFor = null; const ph = document.getElementById('pick-hint'); if (ph) ph.remove(); }
    clearRoute();
  }

  function drawEndMarker(which) {
    if (endMarkers[which]) { map.removeLayer(endMarkers[which]); endMarkers[which] = null; }
    const e = ends[which];
    if (e.kind === 'point' && Number.isFinite(e.lat)) {
      endMarkers[which] = L.circleMarker([e.lat, e.lng], { radius: 8, color: which === 'from' ? '#2e7d32' : '#b71c1c', weight: 3, fillOpacity: 0.6 }).addTo(map);
    }
  }

  // late: a My location answer that came while the guest was doing something else; a map pick for the other end goes on
  function setEnd(which, patch, scrollAfter, late) {
    dropLocate(which);
    if (!late) acts += 1;
    Object.assign(ends[which], newEnd(), patch);
    if (patch.kind === 'place') ends[which].place = placeOf(patch.id);
    endsChanged();
    if (ui) {
      ui[which].input.value = ends[which].text;
      ui[which].status.textContent = ends[which].label ? `Using: ${ends[which].label}` : '';
      if (ends[which].kind === 'point') {
        const e = ends[which];
        if (outline && !R.inOutline(outline, e.lat, e.lng)) ui[which].status.textContent = AREA_MSG;
        else if (!R.inArea(e.lat, e.lng)) ui[which].status.textContent = AREA_MSG;
      }
      clear(ui[which].choices);
    }
    drawEndMarker(which);
    changed(late);
    preview(scrollAfter);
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
  // Overnight rec 1: well-known names guests type, mapped to a nearby corner (today's streets)
  const LANDMARKS = [
    [/^(the )?flat ?iron( building| district)?$/, 'Flatiron Building', '5th Ave & E 23rd St'],
    [/^(the )?gramercy( park)?$/, 'Gramercy Park', 'Irving Pl & E 19th St'],
    [/^(the )?madison (square|sq)( park)?$/, 'Madison Square', 'Madison Ave & E 23rd St'],
    [/^(the )?union (square|sq)( park)?$/, 'Union Square', 'Broadway & E 17th St'],
    [/^(the )?ladies'? mile$/, "Ladies' Mile", 'Broadway & E 18th St'],
    [/^irving (place|pl)$/, 'Irving Place', 'Irving Pl & E 15th St'],
    [/^(the )?academy of music$/, 'Academy of Music site', 'Irving Pl & E 14th St'],
    [/^grace church$/, 'Grace Church', 'Broadway & E 10th St'],
  ];
  async function landmark(text) {
    const t = text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.,!]+$/, '');
    const hit = LANDMARKS.find(([re]) => re.test(t));
    if (!hit) return null;
    const c = LK.findCorner(await ensureCorners(), hit[2]);
    if (c.status !== 'one') return null;
    return { status: 'one', items: [{ ...c.items[0], kind: 'point', label: `${hit[1]} (${hit[2]})` }] };
  }
  async function resolveRaw(text) {
    const places = placeMatches(text, groups());
    if (!places.length && placeMatches(text, allGroups()).length) return { status: 'none', items: [], reason: 'area' };
    if (places.length) return { status: places.length === 1 ? 'one' : 'choices', items: places.map((g) => ({ label: g.name, kind: 'place', id: g.id })) };
    const typed = window.StreetNorm.cleanTyped(text);
    const isCorner = !!window.StreetNorm.splitCorner(typed);
    let lm; let c;
    try {
      lm = await landmark(text);
      if (!lm && isCorner) c = LK.findCorner(await ensureCorners(), text);
    } catch (e) { return { status: 'loading-failed', what: 'streets', items: [] }; }
    if (lm) return lm;
    if (isCorner) {
      if (c.status !== 'none') return { status: c.status, items: c.items.map((i) => ({ ...i, kind: 'point' })) };
      if (!window.StreetNorm.splitAddress(typed)) return { status: 'none', items: [], reason: 'corner' };
    }
    if (window.StreetNorm.splitAddress(typed)) {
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
    dropLocate(which);
    acts += 1;
    Object.assign(ends[which], newEnd(), { text });
    drawEndMarker(which);
    ui[which].status.textContent = '';
    changed();
    endsChanged();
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
      ui[which].status.textContent = r.status === 'loading-failed' ? loadFailText(r) : r.reason === 'area' ? AREA_MSG : '';
      if (r.status === 'one' || r.status === 'choices') showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Suggestions:');
      else clear(ui[which].choices);
      if (r.status === 'one' && r.items[0].kind === 'place' && !ends[which].kind) ends[which].seen = placeOf(r.items[0].id);
      preview(false);
    }, 200);
  }

  // ---- My location (asked only on the tap). Each end has its own ticket: only a change to that same end drops the wait,
  // so typing or picking the other end, Go and a year change do not lose the answer.
  const ticket = { from: 0, to: 0 };
  const waiting = { from: false, to: false };
  let acts = 0; // counts what the guest does, so a late answer never scrolls the page under them
  let goAsked = false; // Go was pressed while a location was on its way
  const FINDING = 'Finding your location...';
  function dropLocate(which) { ticket[which] += 1; waiting[which] = false; }
  function locate(which) {
    if (!navigator.geolocation) { ui[which].status.textContent = 'This phone cannot share its location. Type a place or Pick on map.'; return; }
    changed(pickingFor && pickingFor !== which);
    dropLocate(which);
    waiting[which] = true;
    acts += 1;
    const my = ticket[which];
    const myActs = acts;
    ui[which].status.textContent = FINDING;
    const stale = () => { if (my !== ticket[which]) return true; waiting[which] = false; return false; };
    const failed = (text) => { ui[which].status.textContent = text; if (goAsked) { goAsked = false; ui.message.textContent = ''; } };
    navigator.geolocation.getCurrentPosition((pos) => {
      if (stale()) return;
      if (!R.inArea(pos.coords.latitude, pos.coords.longitude)) { failed(LOCATE_OUT); return; }
      if (pos.coords.accuracy > 200) { failed('Location too rough. Type a corner or Pick on map.'); return; }
      const asked = goAsked;
      setEnd(which, { text: 'My location', kind: 'point', lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'My location' }, myActs === acts, true);
      if (asked) ui.message.textContent = 'Location found. Press Go.';
    }, (err) => {
      if (stale()) return;
      failed(err && err.code === 1
        ? 'Location is turned off for this page. Type a place or Pick on map.'
        : 'Could not find your location in time. Type a place or Pick on map.');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // ---- Pick on map
  function startPick(which) {
    changed();
    dropLocate(which);
    acts += 1;
    pickingFor = which;
    ui[which].status.textContent = 'Tap the map to set this point.';
    const wrap = document.getElementById('map-wrap');
    // Overnight fix: the status line sits above the map, out of view once we scroll to it, so repeat it on the map
    let hint = document.getElementById('pick-hint');
    if (!hint) { hint = el('div', { id: 'pick-hint', class: 'pick-hint', role: 'status' }); wrap.appendChild(hint); }
    hint.textContent = `Tap the map to set your ${which === 'from' ? 'start' : 'end'}.`;
    wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  map.on('click', (ev) => {
    if (!pickingFor) return;
    const which = pickingFor;
    pickingFor = null;
    const hint = document.getElementById('pick-hint'); if (hint) hint.remove();
    setEnd(which, { text: 'Picked on map', kind: 'point', lat: ev.latlng.lat, lng: ev.latlng.lng, label: 'Picked on map' }, true);
  });

  // ---- Go
  async function go(confirmed) {
    acts += 1;
    if (waiting.from || waiting.to) {
      goAsked = true;
      ui.message.textContent = 'Still finding your location. Wait a moment, or type a place.';
      return;
    }
    previewSeq += 1; // no late preview may rebuild the box after Go (A3.1 step 6)
    changed();
    const my = runId;
    ui.message.textContent = graph ? 'Making your route...' : 'Loading the street map, then making your route. The first one can take a little while.';
    const slow = setTimeout(() => { if (my === runId && ui) ui.slow.textContent = 'Weak signal can make this slow.'; }, 6000);
    try { await makeRoute(confirmed, my); } finally {
      clearTimeout(slow);
      if (my === runId && ui) ui.slow.textContent = '';
    }
  }
  async function makeRoute(confirmed, my) {
    // Everything Go needs is asked for together; a file that failed before is asked for again.
    const stories = allGroups().length ? null : window.__nycLoadStories();
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (e) {
      if (my === runId) ui.message.textContent = 'The map could not load. Check your signal, then press Go again.';
      return;
    }
    await stories;
    if (my !== runId) return;
    if (!allGroups().length) { ui.message.textContent = 'Stories could not load. Check your signal, then press Go again.'; return; }
    settlePlaces();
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
          if (e.kind === 'place') e.place = placeOf(e.id);
          ui[which].status.textContent = `Using: ${e.label}`;
          drawEndMarker(which);
          clear(ui[which].choices);
        } else if (r.status === 'choices') {
          showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Which one?');
          ui.message.textContent = `Pick one of the choices for ${which === 'from' ? 'From' : 'To'}.`;
          return;
        } else if (r.status === 'loading-failed') {
          ui.message.textContent = loadFailText(r);
          return;
        } else {
          ui.message.textContent = `${which === 'from' ? 'From' : 'To'}: ${r.reason === 'area' ? AREA_MSG : r.reason === 'number-not-listed' ? 'That number is not on our address list. Try a nearby corner, or Pick on map.' : r.reason !== 'outside' ? `We couldn't place that ${r.reason === 'unknown' ? 'name' : 'address'}. ${AREA_MSG.split('. ')[0]}. Try a corner like 5th Ave & 14th St, or Pick on map.` : `${AREA_MSG} ${TRY_HINT}`}`;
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
      if (!c.ok) { ui.message.textContent = c.reason === 'area' ? `${which === 'from' ? 'From' : 'To'}: ${AREA_MSG}` : `${which === 'from' ? 'From' : 'To'}: ${AREA_MSG}`; return; }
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
    const goPicks = [...picked].filter((t) => shownTags.has(t));
    const result = R.plan(W, G, groups(), endFor('from'), endFor('to'), goPicks);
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
    ui.clearBtn.hidden = false;
    document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function showResult(result) {
    renderRows(result.rows);
    if (typeof window.__nycShowOnlyStoryPins === 'function') window.__nycShowOnlyStoryPins(result.storyPlaceIds);
    const n = result.storyPlaceIds.length;
    if (n) ui.message.textContent = `${n} ${n === 1 ? 'point' : 'points'} of interest near this route`;
    else if (picked.size) ui.message.textContent = 'Nothing for those interests on this route. Try another interest.';
    else ui.message.textContent = 'No points of interest on this route yet. Try another start or end.';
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
        const b = el('button', { type: 'button', 'data-testid': 'walk-item', 'data-point-id': row.id }, `${prefix}${name}, ${row.count === 1 ? '1 point of interest' : `${row.count} points of interest`}`);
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
    const input = el('input', { id: `walk-${which}`, 'data-testid': `walk-${which}`, type: 'text', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', autocorrect: 'off', enterkeyhint: 'go', // rehearsal Dec 27: Return presses Go
      placeholder: 'Address, corner or place' });
    input.value = ends[which].text;
    input.addEventListener('input', () => onType(which));
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); input.blur(); go(false); } });
    const buttons = el('div', { class: 'end-buttons' });
    const loc = el('button', { type: 'button', 'data-testid': `walk-${which}-locate` }, 'My location');
    loc.addEventListener('click', () => locate(which));
    const pick = el('button', { type: 'button', 'data-testid': `walk-${which}-pick` }, 'Pick on map');
    pick.addEventListener('click', () => startPick(which));
    buttons.appendChild(loc); buttons.appendChild(pick);
    const status = el('div', { 'data-testid': `walk-${which}-status`, 'aria-live': 'polite', class: 'end-status' });
    status.textContent = ends[which].label ? `Using: ${ends[which].label}` : '';
    // rehearsal Dec 27: a problem must not look like success; any other message shows in dark red
    const fine = (t) => !t || /^(Using: |Loading addresses|Finding your location|Tap the map|Press Go)/.test(t);
    const mark = () => status.classList.toggle('problem', !fine(status.textContent));
    new MutationObserver(mark).observe(status, { childList: true, characterData: true, subtree: true }); mark();
    const choices = el('div', { 'data-testid': `walk-${which}-choices`, class: 'choices' });
    [label, input, buttons, status, choices].forEach((n) => wrap.appendChild(n));
    return { wrap, input, status, choices };
  }

  function buildPanel() {
    const waitNote = document.getElementById('walk-loading'); if (waitNote) waitNote.remove(); // rehearsal Dec 27
    const mapWrap = document.getElementById('map-wrap');
    panel = el('section', { 'data-testid': 'walk-panel', 'aria-labelledby': 'walk-title' });
    const routeTitle = () => `Make a route, ${window.__nycEraLabel ? window.__nycEraLabel(window.__nycGetEra()) : window.__nycGetEra()}`;
    panel.appendChild(el('h2', { id: 'walk-title' }, routeTitle()));
    window.__nycOnEra(() => { const t = document.getElementById('walk-title'); if (t) t.textContent = routeTitle(); });
    // From and To first (like a maps app), then interests
    const from = endBlock('from', 'From');
    const to = endBlock('to', 'To');
    panel.appendChild(from.wrap); panel.appendChild(to.wrap);
    const interestBox = el('div', { role: 'group', 'aria-labelledby': 'walk-interests-title', 'data-testid': 'walk-interests', class: 'interest-box' });
    interestBox.appendChild(el('p', { id: 'walk-interests-title' }, 'Interests on this route (pick any, then Go)'));
    const interestNote = el('p', { 'data-testid': 'walk-interest-note', class: 'interest-note', 'aria-live': 'polite' }, NOTE_SET);
    interestBox.appendChild(interestNote);
    const interestList = el('div', { class: 'interest-list' });
    interestBox.appendChild(interestList);
    panel.appendChild(interestBox);
    panel.appendChild(el('p', { class: 'privacy' }, 'Your location and what you type stay on your phone. Map pictures come from OpenStreetMap, so it sees which part of the map you view.'));
    const goBtn = el('button', { type: 'button', 'data-testid': 'walk-go' }, 'Go');
    goBtn.addEventListener('click', () => go(false));
    const confirm = el('button', { type: 'button', 'data-testid': 'walk-confirm' }, 'Yes, start from the street point');
    confirm.hidden = true;
    confirm.addEventListener('click', () => go(true));
    const clearBtn = el('button', { type: 'button', 'data-testid': 'walk-show-all' }, 'Clear route');
    clearBtn.hidden = true;
    clearBtn.addEventListener('click', () => { changed(); map.fitBounds(areaLine.getBounds(), { padding: [4, 4] }); });
    const message = el('div', { 'data-testid': 'walk-message', 'aria-live': 'polite' });
    const slow = el('div', { 'data-testid': 'walk-slow', class: 'interest-note', 'aria-live': 'polite' });
    const list = el('ol', { 'data-testid': 'walk-list' });
    [goBtn, confirm, message, slow].forEach((n) => panel.appendChild(n));
    mapWrap.parentNode.insertBefore(panel, mapWrap);
    results = el('section', { class: 'walk-results', 'aria-label': 'Your route' });
    [list, clearBtn].forEach((n) => results.appendChild(n));
    mapWrap.parentNode.insertBefore(results, mapWrap.nextSibling);
    ui = { from, to, message, slow, list, confirm, clearBtn, interestList, interestBox, interestNote, goBtn };
    ['from', 'to'].forEach(drawEndMarker);
  }

  const labelFor = (slug) => (W.INTEREST_LABELS && W.INTEREST_LABELS[slug]) || slug;
  // A3.1: buttons for the interests on the route between the current ends; 1 or more are shown
  function fillInterests(counts, storyPlaces) {
    clear(ui.interestList);
    const tags = Object.keys(counts || {});
    shownTags = new Set(tags);
    [...picked].forEach((t) => { if (!shownTags.has(t)) picked.delete(t); });
    if (!tags.length) {
      ui.interestNote.textContent = storyPlaces ? 'No interest tags on this route yet. Press Go to see its points of interest.' : 'No points of interest on this route yet. Try another start or end.';
      return;
    }
    ui.interestNote.textContent = '';
    tags.sort((a, b) => labelFor(a).localeCompare(labelFor(b))).forEach((tag) => {
      const n = counts[tag];
      const b = el('button', { type: 'button', 'data-testid': 'walk-interest', 'data-tag': tag, 'aria-pressed': picked.has(tag) ? 'true' : 'false' },
        `${labelFor(tag)} (${n} ${n === 1 ? 'place' : 'places'})`);
      b.addEventListener('click', () => {
        if (picked.has(tag)) picked.delete(tag); else picked.add(tag);
        b.setAttribute('aria-pressed', picked.has(tag) ? 'true' : 'false');
        refilter(); // after Go: same route, re-filtered in place; before Go: just a pick
      });
      ui.interestList.appendChild(b);
    });
  }

  let redoAfterEra = null; // rehearsal Dec 27: a route on screen is made again in the new years, with the same picks where they exist
  window.__nycOnEra(() => {
    redoAfterEra = lastResult ? [...picked] : null;
    changed();
    pickingFor = null;
    endsChanged();
    ['from', 'to'].forEach((w) => {
      const e = ends[w];
      if (!e.kind && !e.place) e.place = e.seen;
      if (e.place) Object.assign(e, { kind: null, id: null, lat: null, lng: null, label: '', confirmed: false }); // settled again once the new year's places load
    });
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    if (results && results.parentNode) results.parentNode.removeChild(results);
    panel = null; ui = null; results = null;
    buildPanel();
    ['from', 'to'].forEach((w) => { if (ends[w].text.trim() && !ends[w].kind) ui[w].status.textContent = 'Press Go to use this for the new year.'; if (waiting[w]) ui[w].status.textContent = FINDING; });
    map.fitBounds(areaLine.getBounds(), { padding: [4, 4] }); // overnight rec 6: back to the whole area
    // A3.1 7c: while the new year's stories load say so; nyc:stories-failed says when they did not arrive
    if (ends.from.text.trim() && ends.to.text.trim()) setInterestNote('Loading...');
  });
  const areaLine = L.polygon(R.DEMO_AREA, { color: '#b5651d', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(map);
  map.options.zoomSnap = 0.25; // A10: fractional zoom so the first view fills the map with the demo area
  map.fitBounds(areaLine.getBounds(), { padding: [4, 4] });
  buildPanel();
  // A9: the map shows only the demo area: grey mask outside, no dragging away, no zooming out past the area
  const areaBounds = areaLine.getBounds();
  const c0 = areaBounds.getCenter();
  L.polygon([[[c0.lat - 0.5, c0.lng - 0.5], [c0.lat - 0.5, c0.lng + 0.5], [c0.lat + 0.5, c0.lng + 0.5], [c0.lat + 0.5, c0.lng - 0.5]], R.DEMO_AREA],
    { stroke: false, fillColor: '#6b6b6b', fillOpacity: 0.55, interactive: false, className: 'area-mask' }).addTo(map);
  map.options.maxBoundsViscosity = 1;
  map.setMaxBounds(areaBounds.pad(0.12));
  let minZ = null;
  const lockZoom = () => {
    const wasAtMin = minZ === null || map.getZoom() <= minZ + 0.01; // guest had not zoomed in
    map.options.minZoom = 0; // getBoundsZoom clamps to minZoom, so lift it before measuring
    const z = map.getBoundsZoom(areaBounds, false, L.point(8, 8)); // snapped to 0.25 by zoomSnap
    minZ = z;
    map.setMinZoom(z);
    if (map.getZoom() < z || wasAtMin) map.fitBounds(areaBounds, { padding: [4, 4] });
  };
  lockZoom();
  map.on('resize', lockZoom);
  document.addEventListener('nyc:stories-loaded', async () => {
    const keep = redoAfterEra; redoAfterEra = null;
    if (!keep || !ui) { preview(false); return; }
    keep.forEach((t) => picked.add(t)); // fillInterests keeps only the ones this year has
    const seq = previewSeq + 1;
    await preview(false);
    if (previewSeq === seq) go(false); // nothing else changed meanwhile
  }); // A3.1: year change preview once its places load
  document.addEventListener('nyc:stories-failed', () => { redoAfterEra = null; }); // the note below says what to do
  document.addEventListener('nyc:stories-failed', () => setInterestNote('Stories could not load. Check your signal, then press Go.'));
  ensureGraph().catch(() => {});
  ensureCorners().catch(() => {});
  ensureOutline().catch(() => {});
})();
