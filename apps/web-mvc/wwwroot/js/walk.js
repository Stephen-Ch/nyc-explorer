// The route maker, shown in the story years (never in Today). From/To: a typed address, corner or place (with
// suggestions), a tap on the map, or My location. Everything is looked up on the phone; nothing typed or located is sent
// anywhere. Comes from the party's party-walk.js (docs/party-port.md says what differs, for copying a late fix across).
(function () {
  const map = window.__nycMap;
  const W = window.WalkCore;
  const R = window.WalkRoute;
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
  let panel = null; let ui = null; let results = null; // results (route list, Clear route) sit below the map

  const sideName = (which) => (which === 'from' ? 'From' : 'To');
  // The line under From or To. A problem looks different from good news.
  const say = (which, text, problem) => { ui[which].status.textContent = text; ui[which].status.classList.toggle('end-problem', !!problem); };
  const usingText = (which) => (ends[which].label ? `Using: ${ends[which].label}` : '');
  const el = (tag, attrs, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text != null) node.textContent = text;
    return node;
  };
  const clear = (node) => { while (node && node.firstChild) node.removeChild(node.firstChild); };
  const groups = () => (typeof window.__nycGetStoryGroups === 'function' ? window.__nycGetStoryGroups() : null) || [];
  const inStoryYears = () => window.__nycGetEra() !== 'today';
  const HOME = { center: map.getCenter(), zoom: map.getZoom() };
  const OUT_MSG = 'That spot is outside Manhattan. Pick one on the island.';
  const FAR_MSG = 'That spot is too far from a street. Pick one closer to a street.';
  const badSpot = (reason) => (reason === 'far' ? FAR_MSG : OUT_MSG);
  // No 'not found' style wording: typed text that matches nothing gets a hint
  const NO_NUMBER = 'That number is not on our address list. Try a nearby corner, or Pick on map.';
  const TRY_HINT = 'Try an address, a corner like 5th Ave & 14th St, or Pick on map.';
  const LOCATE_OUT = "You're outside Manhattan right now. Type a place, or Pick on map.";
  let lastResult = null;

  const fetchJson = (url) => window.__nycFetch(url).then((r) => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
  const ensureGraph = () => graph ? Promise.resolve(graph) : (graphPromise = graphPromise || fetchJson('/content/walk-graph.v1.json')
    .then((j) => {
      const made = W.prepareGraph(j);
      if (!made.edges.length) throw new Error('walk graph has no streets');
      graph = made;
      return graph;
    }).catch((e) => { graphPromise = null; throw e; }));
  const ensureOutline = () => outline ? Promise.resolve(outline) : (outlinePromise = outlinePromise || fetchJson('/content/manhattan-outline.json')
    .then((j) => { outline = j; return j; }).catch((e) => { outlinePromise = null; throw e; }));
  const ensureCorners = () => corners ? Promise.resolve(corners) : (cornersPromise = cornersPromise || fetchJson('/content/corners.v1.json')
    .then((j) => { corners = LK.prepareCorners(j); return corners; }).catch((e) => { cornersPromise = null; throw e; }));
  const ensureAddresses = () => addresses ? Promise.resolve(addresses) : (addressesPromise = addressesPromise || fetchJson('/content/addresses.v1.json')
    .then((j) => { addresses = LK.prepareAddresses(j); addressesFailed = false; return addresses; })
    .catch((e) => { addressesPromise = null; addressesFailed = true; throw e; }));

  // ---- clearing: any change wipes the drawn route
  let rowCache = new Map(); // list rows of the drawn route by place, so a card opened from one returns focus to it
  function clearRoute(keepCard) {
    const hadRoute = !!routeLine;
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    snapMarkers.splice(0).forEach((m) => map.removeLayer(m));
    if (!keepCard) window.__nycCloseStoryCard();
    window.__nycShowOnlyStoryPins(null);
    if (ui) { clear(ui.list); ui.message.textContent = ''; ui.slow.textContent = ''; ui.confirm.hidden = true; ui.clearBtn.hidden = true; }
    lastResult = null;
    rowCache = new Map();
    return hadRoute;
  }
  const goHome = () => map.setView(HOME.center, HOME.zoom, { animate: false });
  // ---- interests are search criteria for the current From/To and year, chosen before Go
  let previewSeq = 0;
  let shownTags = new Set();
  const NOTE_SET = 'Set From and To to see the interests on that route.';
  function setInterestNote(text) {
    if (!ui) return;
    clear(ui.interestList);
    shownTags = new Set();
    ui.interestNote.textContent = text;
  }
  // any change to From, To or year: picks and old buttons go at once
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
      if (ui) say(which, `Using: ${e.label}`);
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
    if (r.status === 'choices') return { note: `Pick one of the choices for ${sideName(which)}.` };
    if (r.status === 'loading-failed') return { note: loadFailText(r) };
    if (r.reason === 'outside' || r.reason === 'far') return { note: badSpot(r.reason) };
    if (r.reason === 'number-not-listed') return { note: `${sideName(which)}: ${NO_NUMBER}` };
    return { note: `${sideName(which)}: keep typing, or try a corner like 5th Ave & 14th St.` };
  }
  async function preview(scrollAfter) {
    if (!ui) return;
    previewSeq += 1;
    const my = previewSeq;
    const stale = () => my !== previewSeq || !ui;
    if (!groups().length) { setInterestNote('Loading...'); return; }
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
      if (!c.ok) { setInterestNote(`${sideName(which)}: ${badSpot(c.reason)}`); return; }
    }
    const r = R.route(W, G, groups(), ends2.from, ends2.to);
    if (stale()) return;
    if (!r.ok) { setInterestNote(r.reason === 'same-place' || r.reason === 'same-point' ? 'From and To are the same spot. Pick two different places.' : 'No route found between these places.'); return; }
    fillInterests(r.interestCounts, r.stops);
    if (scrollAfter) ui.interestBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function stopPick() {
    if (pickingFor && ui) { say(pickingFor, usingText(pickingFor)); ui[pickingFor].pick.textContent = 'Pick on map'; }
    pickingFor = null;
    document.body.classList.remove('walk-picking');
    const hint = document.getElementById('pick-hint');
    if (hint) hint.remove();
  }
  // late: a My location answer, so a map pick for the other end goes on and a card being read stays open
  function changed(keepPick, keepCard) {
    runId += 1;
    goAsked = false;
    if (!keepPick) stopPick();
    return clearRoute(keepCard);
  }

  function drawEndMarker(which) {
    if (endMarkers[which]) { map.removeLayer(endMarkers[which]); endMarkers[which] = null; }
    const e = ends[which];
    const at = e.kind === 'place' ? placeOf(e.id) : e.kind === 'point' ? e : null;
    if (at) {
      endMarkers[which] = L.circleMarker([at.lat, at.lng], { radius: 8, color: which === 'from' ? '#2e7d32' : '#b71c1c', weight: 3, fillOpacity: 0.6 }).addTo(map);
    }
  }

  function setEnd(which, patch, scrollAfter, late) {
    dropLocate(which);
    if (!late) acts += 1;
    Object.assign(ends[which], newEnd(), patch);
    if (patch.kind === 'place') ends[which].place = placeOf(patch.id);
    endsChanged();
    if (ui) {
      ui[which].input.value = ends[which].text;
      say(which, usingText(which));
      clear(ui[which].choices);
    }
    drawEndMarker(which);
    changed(late, late);
    preview(scrollAfter);
  }

  // ---- reading typed text: place, then corner, then address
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
    const checks = items.map((i) => (i.kind === 'point' ? R.checkPoint(W, G, O, i.lat, i.lng) : { ok: true }));
    const kept = items.filter((_, n) => checks[n].ok);
    kept.why = (checks.find((c) => !c.ok) || {}).reason;
    return kept;
  }
  async function resolveText(text) {
    const r = await resolveRaw(text);
    if (r.status !== 'one' && r.status !== 'choices') return r;
    const items = await usable(r.reason === 'number-not-listed' ? nearestFirst(r.items, text.trim()) : r.items);
    if (!items.length) return { status: 'none', items: [], reason: r.reason === 'number-not-listed' ? r.reason : items.why };
    return { ...r, status: items.length === 1 && r.status === 'one' ? 'one' : (items.length === 1 ? 'choices' : r.status), items };
  }
  // Well-known names people type, each set to a nearby corner on today's streets (walk-landmarks.spec.ts checks them all)
  const LANDMARKS = window.WalkLandmarks || [];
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
    const near = nameMatches(text);
    if (near.length) return { status: near.length === 1 ? 'one' : 'choices', items: near.map((g) => ({ label: g.name, kind: 'place', id: g.id })) };
    return { status: 'none', items: [], reason: 'unknown' };
  }
  // Last try: a word from inside a place's name, however it is punctuated ("Macy's" finds "R. H. Macy & Co.")
  const words = (text) => ` ${text.toLowerCase().replace(/['\u2019]s\b/g, '').replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()}`;
  function nameMatches(text) {
    const typed = words(text);
    if (typed.length < 5) return [];
    const having = (t) => groups().filter((g) => words(g.name).includes(t));
    const found = having(typed);
    return found.length || !typed.endsWith('s') ? found : having(typed.slice(0, -1)); // "macys"
  }

  // Numbers near the one typed: closest first, taking turns between the streets that fit, so none is left out.
  function nearestFirst(items, text) {
    const want = parseInt(text, 10);
    const byStreet = new Map();
    items.forEach((it) => {
      const street = it.label.replace(/^\S+ /, '');
      byStreet.set(street, [...(byStreet.get(street) || []), it]);
    });
    const lists = [...byStreet.values()].map((list) => list.sort((a, b) => Math.abs(parseInt(a.label, 10) - want) - Math.abs(parseInt(b.label, 10) - want)));
    return lists.flatMap((list) => list.map((it, n) => ({ it, n }))).sort((a, b) => a.n - b.n).map((x) => x.it);
  }
  function showChoices(which, items, heading) {
    const box = ui[which].choices;
    clear(box);
    if (!items.length) return;
    box.appendChild(el('p', { class: 'choices-head' }, heading));
    items.slice(0, 12).forEach((it) => { // the list scrolls
      const b = el('button', { type: 'button', 'data-testid': `walk-${which}-choice` }, it.label);
      b.addEventListener('click', (ev) => {
        if (ev.detail === 0) ui[which].input.focus(); // by keyboard: this button is about to go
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
    say(which, '');
    changed();
    endsChanged();
    clearTimeout(suggestTimer[which]);
    suggestSeq[which] += 1;
    const my = suggestSeq[which];
    suggestTimer[which] = setTimeout(async () => {
      if (text.trim().length < 2) { clear(ui[which].choices); return; }
      if (window.StreetNorm.splitAddress(text) && !addresses) say(which, 'Loading addresses...');
      const r = await resolveText(text);
      if (my !== suggestSeq[which] || !ui || ui[which].input.value !== text) {
        if (ui && ui[which].status.textContent === 'Loading addresses...') say(which, '');
        return;
      }
      if (ends[which].kind) return; // Go was quicker and has settled this end
      const problem = r.status === 'loading-failed' ? loadFailText(r) : r.status !== 'none' ? ''
        : r.reason === 'outside' || r.reason === 'far' ? badSpot(r.reason) : r.reason === 'number-not-listed' ? NO_NUMBER : '';
      say(which, problem, true);
      ends[which].lost = r.status === 'none' && !problem; // said once they leave the box, not while they type
      if (document.activeElement !== ui[which].input) sayLost(which);
      if (r.status === 'one' || r.status === 'choices') showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Suggestions:');
      else clear(ui[which].choices);
      if (r.status === 'one' && r.items[0].kind === 'place' && !ends[which].kind) ends[which].seen = placeOf(r.items[0].id);
      preview(false);
    }, 200);
  }

  function sayLost(which) {
    const e = ends[which];
    if (e.lost && !e.kind) say(which, `We couldn't place that. ${TRY_HINT}`, true);
  }
  // Return: takes the first suggestion, or presses Go when this end is settled
  function onEnter(which) {
    const first = ui[which].choices.querySelector('button');
    if (first && !ends[which].kind) first.click();
    else go(false);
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
    if (!navigator.geolocation) { say(which, 'This device cannot share its location. Type a place or Pick on map.', true); return; }
    changed(pickingFor && pickingFor !== which);
    dropLocate(which);
    waiting[which] = true;
    acts += 1;
    const my = ticket[which];
    const myActs = acts;
    say(which, FINDING);
    const stale = () => { if (my !== ticket[which]) return true; waiting[which] = false; return false; };
    const failed = (text) => { say(which, text, true); if (goAsked) { goAsked = false; ui.message.textContent = ''; } };
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const island = await ensureOutline().catch(() => null); // Go checks the spot again
      if (stale()) return;
      if (island && !R.inOutline(island, pos.coords.latitude, pos.coords.longitude)) { failed(LOCATE_OUT); return; }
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
    if (pickingFor === which) { stopPick(); return; } // the button says Cancel while picking
    changed();
    dropLocate(which);
    acts += 1;
    pickingFor = which;
    document.body.classList.add('walk-picking');
    say(which, 'Tap the map or a pin to set this point.');
    ui[which].pick.textContent = 'Cancel picking';
    const wrap = document.getElementById('map-wrap');
    // The status line sits above the map, out of view once we scroll to it, so repeat it on the map
    let hint = document.getElementById('pick-hint');
    if (!hint) { hint = el('div', { id: 'pick-hint', class: 'pick-hint', role: 'status' }); wrap.appendChild(hint); }
    hint.textContent = `Tap the map or a pin to set your ${which === 'from' ? 'start' : 'end'}.`;
    wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  map.on('click', async (ev) => {
    if (!pickingFor) return;
    const which = pickingFor;
    stopPick();
    const mine = ticket[which];
    const island = await ensureOutline().catch(() => null); // Go checks the spot again
    if (!ui || mine !== ticket[which]) return;
    if (island && !R.inOutline(island, ev.latlng.lat, ev.latlng.lng)) {
      setEnd(which, {}, false);
      say(which, OUT_MSG, true);
      ui[which].status.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setEnd(which, { text: 'Picked on map', kind: 'point', lat: ev.latlng.lat, lng: ev.latlng.lng, label: 'Picked on map' }, true);
  });

  // The year's pins are on the map before Go: while picking, a pin means "this place", not "open its card".
  function pickPin(ev) {
    if (!pickingFor || (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ')) return;
    const pin = ev.target.closest('[data-testid="story-pin"]');
    const place = pin && placeOf(pin.getAttribute('data-point-id'));
    if (!place) return;
    ev.preventDefault();
    ev.stopPropagation();
    const which = pickingFor;
    stopPick();
    setEnd(which, { text: place.name, kind: 'place', id: place.id, label: place.name }, true);
  }
  ['click', 'keydown'].forEach((type) => document.getElementById('story-overlay').addEventListener(type, pickPin, true));

  // ---- Go
  async function go(confirmed) {
    acts += 1;
    if (waiting.from || waiting.to) {
      goAsked = true;
      ui.message.textContent = 'Still finding your location. Wait a moment, or type a place.';
      return;
    }
    previewSeq += 1; // no late preview may rebuild the box after Go
    changed();
    const my = runId;
    ui.message.textContent = 'Making your route...';
    const slow = setTimeout(() => { if (my === runId && ui) ui.slow.textContent = 'Weak signal can make this slow.'; }, 6000);
    try { await makeRoute(confirmed, my); } finally {
      clearTimeout(slow);
      if (my === runId && ui) ui.slow.textContent = '';
    }
  }
  async function makeRoute(confirmed, my) {
    // Everything Go needs is asked for together; a file that failed before is asked for again.
    const stories = groups().length ? null : window.__nycLoadStories();
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (e) {
      if (my === runId) ui.message.textContent = 'The map could not load. Check your signal, then press Go again.';
      return;
    }
    await stories;
    if (my !== runId) return;
    if (!groups().length) { ui.message.textContent = 'Points of interest could not load. Check your signal, then press Go again.'; return; }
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
          say(which, `Using: ${e.label}`);
          drawEndMarker(which);
          clear(ui[which].choices);
        } else if (r.status === 'choices') {
          showChoices(which, r.items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : 'Which one?');
          ui.message.textContent = `Pick one of the choices for ${sideName(which)}.`;
          return;
        } else if (r.status === 'loading-failed') {
          ui.message.textContent = loadFailText(r);
          return;
        } else {
          const why = r.reason === 'outside' || r.reason === 'far' ? badSpot(r.reason)
            : r.reason === 'number-not-listed' ? NO_NUMBER : `We couldn't place that ${r.reason === 'unknown' ? 'name' : 'address'}. ${TRY_HINT}`;
          ui.message.textContent = `${sideName(which)}: ${why}`;
          return;
        }
      }
    }
    // Check point ends
    const needConfirm = [];
    const snaps = [];
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind !== 'point') continue;
      const c = R.checkPoint(W, G, O, e.lat, e.lng);
      if (!c.ok) { ui.message.textContent = `${sideName(which)}: ${badSpot(c.reason)}`; return; }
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
    const result = R.route(W, G, groups(), endFor('from'), endFor('to'));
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
    if (!shownTags.size) fillInterests(result.interestCounts, result.stops); // Go was quicker than the preview
    const shown = showResult(result);
    shown.storyPlaceIds.forEach((id) => { const g = result.byId.get(id); box.extend([g.lat, g.lng]); });
    map.fitBounds(box, { padding: [32, 32], maxZoom: 17 });
    lastResult = result;
    ui.clearBtn.hidden = false;
    document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function showResult(route) {
    const goPicks = [...picked].filter((t) => shownTags.has(t));
    const shown = R.arrange(W, route, goPicks);
    renderRows(shown.rows);
    if (typeof window.__nycShowOnlyStoryPins === 'function') window.__nycShowOnlyStoryPins(shown.storyPlaceIds.length ? shown.storyPlaceIds : null, shown.quietIds);
    const n = shown.storyPlaceIds.length;
    if (!n) ui.message.textContent = 'No points of interest on this route yet. The pins show where they are.';
    else if (shown.mode === 'sort' && shown.quietIds.length) ui.message.textContent = `${shown.matchCount} of ${n} places on this route match and come first. The numbers show walking order.`;
    else ui.message.textContent = `${n} ${n === 1 ? 'place' : 'places'} near this route`;
    return shown;
  }
  // Interest tap: same route, only the list and pins follow. An open card stays open.
  function refilter() { if (lastResult) showResult(lastResult); }
  const endFor = (w) => (ends[w].kind === 'place' ? { kind: 'place', id: ends[w].id } : { kind: 'point', lat: ends[w].lat, lng: ends[w].lng });

  function renderRows(rows) {
    clear(ui.list);
    rows.forEach((row) => {
      const key = `${row.id}|${row.isStory}`;
      const li = rowCache.get(key) || newRow(row);
      rowCache.set(key, li);
      li.value = row.position;
      li.className = row.quiet ? 'walk-quiet' : row.match ? 'walk-match' : '';
      ui.list.appendChild(li);
    });
  }
  function newRow(row) {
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
    return li;
  }

  // ---- panel
  function endBlock(which, labelText) {
    const wrap = el('div', { class: 'end-block' });
    const label = el('label', { for: `walk-${which}` }, labelText);
    const input = el('input', { id: `walk-${which}`, 'data-testid': `walk-${which}`, type: 'text', autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off', enterkeyhint: 'go', spellcheck: 'false',
      placeholder: 'Address, corner or place' });
    input.value = ends[which].text;
    input.addEventListener('input', () => onType(which));
    input.addEventListener('blur', () => { if (ui) sayLost(which); });
    input.addEventListener('focus', () => { if (ends[which].kind) input.select(); }); // typing replaces a settled end
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); onEnter(which); } });
    const buttons = el('div', { class: 'end-buttons' });
    const loc = el('button', { type: 'button', 'data-testid': `walk-${which}-locate` }, 'My location');
    loc.addEventListener('click', () => locate(which));
    const pick = el('button', { type: 'button', 'data-testid': `walk-${which}-pick` }, 'Pick on map');
    pick.addEventListener('click', () => startPick(which));
    buttons.appendChild(loc); buttons.appendChild(pick);
    const status = el('div', { 'data-testid': `walk-${which}-status`, 'aria-live': 'polite', class: 'end-status' });
    status.textContent = usingText(which);
    const choices = el('div', { 'data-testid': `walk-${which}-choices`, class: 'choices' });
    [label, input, buttons, status, choices].forEach((n) => wrap.appendChild(n));
    return { wrap, input, pick, status, choices };
  }

  function buildPanel() {
    const mapWrap = document.getElementById('map-wrap');
    panel = el('section', { 'data-testid': 'walk-panel', 'aria-labelledby': 'walk-title' });
    panel.appendChild(el('h2', { id: 'walk-title' }, `Make a route, ${window.__nycEraLabel(window.__nycGetEra())}`));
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
    panel.appendChild(el('p', { class: 'privacy' }, 'Your location and what you type stay on your device. Map pictures come from OpenStreetMap, so it sees which part of the map you view.'));
    const goBtn = el('button', { type: 'button', 'data-testid': 'walk-go' }, 'Go');
    goBtn.addEventListener('click', () => go(false));
    const confirm = el('button', { type: 'button', 'data-testid': 'walk-confirm' }, 'Yes, start from the street point');
    confirm.hidden = true;
    confirm.addEventListener('click', () => { goBtn.focus({ preventScroll: true }); go(true); });
    const clearBtn = el('button', { type: 'button', 'data-testid': 'walk-show-all' }, 'Clear route');
    clearBtn.hidden = true;
    clearBtn.addEventListener('click', () => { if (changed()) goHome(); goBtn.focus({ preventScroll: true }); });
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
  // Buttons for the interests on the route between the current ends; 1 or more are shown
  function fillInterests(counts, storyPlaces) {
    clear(ui.interestList);
    const tags = Object.keys(counts || {});
    shownTags = new Set(tags);
    [...picked].forEach((t) => { if (!shownTags.has(t)) picked.delete(t); });
    if (!tags.length) {
      ui.interestNote.textContent = storyPlaces ? 'No interest tags on this route yet. Press Go to see its points of interest.' : 'No points of interest on this route yet. The pins on the map show where they are.';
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

  // Every year change builds the panel again; From and To stay. Today has no panel and nothing of the route maker's on its map.
  function onEra() {
    const hadRoute = changed();
    if (hadRoute) goHome();
    endsChanged();
    ['from', 'to'].forEach((w) => {
      const e = ends[w];
      if (!e.kind && !e.place) e.place = e.seen;
      if (e.place) Object.assign(e, { kind: null, id: null, lat: null, lng: null, label: '', confirmed: false }); // settled again once the new year's places load
    });
    [panel, results].forEach((node) => { if (node) node.remove(); });
    panel = null; ui = null; results = null;
    if (!inStoryYears()) {
      ['from', 'to'].forEach((w) => {
        dropLocate(w);
        clearTimeout(suggestTimer[w]);
        if (endMarkers[w]) { map.removeLayer(endMarkers[w]); endMarkers[w] = null; }
      });
      return;
    }
    buildPanel();
    ['from', 'to'].forEach((w) => { if (ends[w].text.trim() && !ends[w].kind) say(w, 'Press Go to use this for the new years.'); if (waiting[w]) say(w, FINDING); });
    if (hadRoute) ui.message.textContent = `Press Go to see this route in ${window.__nycEraLabel(window.__nycGetEra())}.`;
    // While the new year's points of interest load, say so; nyc:stories-failed says when they did not arrive
    if (ends.from.text.trim() && ends.to.text.trim()) setInterestNote('Loading...');
    [ensureGraph, ensureCorners, ensureOutline].forEach((load) => load().catch(() => {})); // Go asks again and says so
  }
  window.__nycOnEra(onEra);
  document.addEventListener('nyc:stories-loaded', () => preview(false));
  document.addEventListener('nyc:stories-failed', () => setInterestNote('Points of interest could not load. Check your signal, then press Go.'));
  if (inStoryYears()) onEra();
})();
