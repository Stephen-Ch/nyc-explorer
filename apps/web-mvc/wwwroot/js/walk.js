// The route maker, shown in the story years (never in Today). One card with two lines, Start and End. A tap on a line opens
// a full search screen: a typed address, corner or place, My location, or a tap on the map. Once both are set the route
// draws itself, the card folds to one line, and the interests on the route sit between the map and the list (Stephen,
// Dec 27 2026). Everything is looked up on the phone; nothing typed or located is sent anywhere.
// The lookups come from the party's party-walk.js (docs/party-port.md says what differs, for copying a late fix across).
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
  let addresses = null; let addressesPromise = null;
  let pickingFor = null;
  let routeLine = null;
  let lastResult = null;
  const endMarkers = { from: null, to: null };
  const snapMarkers = [];

  // short: a well-known name without its corner. place: the story place this end was set to ({ id, name, lat, lng }), kept
  // through year changes and settled again (kind) once the new year's places have loaded.
  function newEnd() { return { kind: null, id: null, lat: null, lng: null, label: '', short: '', confirmed: false, place: null }; }
  const isSet = (which) => !!(ends[which].kind || ends[which].place);
  const labelOf = (which) => ends[which].label || (ends[which].place ? ends[which].place.name : '');
  const other = (which) => (which === 'from' ? 'to' : 'from');
  const sideName = (which) => (which === 'from' ? 'Start' : 'End');

  let panel = null; let ui = null; let results = null; // results (interests, list, Clear route) sit below the map

  const el = (tag, attrs, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (testId, text, onClick, attrs) => {
    const b = el('button', { type: 'button', 'data-testid': testId, ...attrs }, text);
    b.addEventListener('click', onClick);
    return b;
  };
  const clear = (node) => { while (node && node.firstChild) node.removeChild(node.firstChild); };
  const groups = () => (typeof window.__nycGetStoryGroups === 'function' ? window.__nycGetStoryGroups() : null) || [];
  const inStoryYears = () => window.__nycGetEra() !== 'today';
  const HOME = { center: map.getCenter(), zoom: map.getZoom() };
  const OUT_MSG = 'That spot is outside Manhattan. Pick one on the island.';
  const FAR_MSG = 'That spot is too far from a street. Pick one closer to a street.';
  const badSpot = (reason) => (reason === 'far' ? FAR_MSG : OUT_MSG);
  // No 'not found' style wording: typed text that matches nothing gets a hint
  const NO_NUMBER = 'That number is not on our address list. Try a nearby corner, or Pick on the map.';
  const TRY_HINT = 'Try an address, a corner like 5th Ave & 14th St, or Pick on the map.';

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
    .then((j) => { addresses = LK.prepareAddresses(j); return addresses; })
    .catch((e) => { addressesPromise = null; throw e; }));

  // ---- the card and the drawn route
  const goHome = () => map.setView(HOME.center, HOME.zoom, { animate: false });
  const cardOpen = () => !!document.querySelector('[data-testid="story-card"]');
  function drawCard(folded) {
    if (!ui) return;
    ['from', 'to'].forEach((which) => {
      ui[which].textContent = labelOf(which) || (which === 'from' ? 'Choose a start' : 'Choose an end');
      ui[which].classList.toggle('line-empty', !isSet(which));
      if (isSet(which)) ui[which].setAttribute('aria-label', `${sideName(which)}: ${labelOf(which)}. Change`);
      else ui[which].removeAttribute('aria-label');
    });
    ui.swap.disabled = !isSet('from') && !isSet('to');
    ui.lines.hidden = folded;
    ui.fold.hidden = !folded;
    ui.edit.hidden = !folded; // the card's focus fallback (stories.js) looks at this one
    ui.clearBtn.hidden = !isSet('from') && !isSet('to');
    ui.clearBtn.textContent = folded ? 'Clear route' : 'Start over';
    ui.summary.textContent = folded ? `${ends.from.short || labelOf('from')} to ${ends.to.short || labelOf('to')}` : '';
  }
  // The map is tall until there is a route, then makes room for the interests and the list.
  function roomForRoute(on) {
    if (document.body.classList.contains('has-route') === on) return;
    document.body.classList.toggle('has-route', on);
    map.invalidateSize({ animate: false });
  }
  let viewWaits = false; // a route arrived while a card was being read; it is brought into view when the card closes
  let rowCache = new Map(); // list rows of the drawn route by place, so a card opened from one returns focus to it
  function clearRoute() {
    const hadRoute = !!routeLine;
    if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    snapMarkers.splice(0).forEach((m) => map.removeLayer(m));
    window.__nycShowOnlyStoryPins(null);
    lastResult = null;
    viewWaits = false;
    rowCache = new Map();
    if (ui) {
      clear(ui.list); clear(ui.interestList);
      [ui.message, ui.slow, ui.count].forEach((n) => { n.textContent = ''; });
      [ui.confirm, ui.retry, ui.interestBox].forEach((n) => { n.hidden = true; });
    }
    return hadRoute;
  }
  function drawEndMarker(which) {
    if (endMarkers[which]) { map.removeLayer(endMarkers[which]); endMarkers[which] = null; }
    const e = ends[which];
    const at = e.kind === 'place' ? placeOf(e.id) : e.kind === 'point' ? e : null;
    if (at) {
      endMarkers[which] = L.circleMarker([at.lat, at.lng], { radius: 8, color: which === 'from' ? '#2e7d32' : '#b71c1c', weight: 3, fillOpacity: 0.6 }).addTo(map);
    }
  }
  // A story place as an end: remembered by id, name and spot. In a year without it, its spot is used as a map point.
  const placeOf = (id) => { const g = groups().find((x) => x.id === id); return g ? { id: g.id, name: g.name, lat: g.lat, lng: g.lng } : null; };
  function settlePlaces() {
    if (!groups().length) return;
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind || !e.place) continue;
      const p = e.place;
      const g = groups().find((x) => x.id === p.id) || groups().find((x) => x.name === p.name);
      Object.assign(e, g ? { kind: 'place', id: g.id, lat: null, lng: null, label: g.name }
        : { kind: 'point', id: null, lat: p.lat, lng: p.lng, label: `${p.name} (map point)`, confirmed: true });
      drawEndMarker(which);
    }
  }
  function setEnd(which, item) {
    Object.assign(ends[which], newEnd(), { kind: item.kind, id: item.id || null, lat: item.lat ?? null, lng: item.lng ?? null, label: item.label, short: item.short || '' });
    if (item.kind === 'place') ends[which].place = placeOf(item.id);
    drawEndMarker(which);
    endsChanged();
  }
  function endsChanged() {
    window.__nycCloseStoryCard();
    stopPick();
    drawCard(false);
    if (isSet('from') && isSet('to')) { makeRoute(false); return; }
    runId += 1;
    clearRoute();
    roomForRoute(false);
    const next = isSet('from') ? 'to' : 'from';
    if (ui) ui[next].focus({ preventScroll: true });
  }
  function swapEnds() {
    [ends.from, ends.to] = [ends.to, ends.from];
    ['from', 'to'].forEach(drawEndMarker);
    const { swap } = ui;
    endsChanged();
    if (!swap.closest('[hidden]')) swap.focus({ preventScroll: true });
  }
  function clearAll() {
    ends.from = newEnd(); ends.to = newEnd();
    picked.clear();
    ['from', 'to'].forEach(drawEndMarker);
    endsChanged();
    goHome();
    panel.scrollIntoView({ block: 'nearest' });
  }

  // ---- reading typed text: place, then corner, then address
  function placeMatches(text, list) {
    const t = text.trim().toLowerCase();
    if (!t) return [];
    const exact = list.filter((g) => g.name.toLowerCase() === t);
    if (exact.length) return exact;
    return list.filter((g) => g.name.toLowerCase().startsWith(t));
  }

  // resolveText -> Promise<{ status: 'one'|'choices'|'none'|'loading-failed', items: [{label, kind, id?, lat?, lng?}], reason }>
  function usable(items) {
    if (!graph || !outline) return items; // still loading: suggestions don't wait for them, makeRoute checks the spot again
    const checks = items.map((i) => (i.kind === 'point' ? R.checkPoint(W, graph, outline, i.lat, i.lng) : { ok: true }));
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
    return { status: 'one', items: [{ ...c.items[0], kind: 'point', label: `${hit[1]} (${hit[2]})`, short: hit[1] }] };
  }
  // While a name is being typed: well-known names with a word that starts that way ("washing", "square").
  async function landmarksLike(text) {
    const typed = words(text);
    if (typed.length < 4 || /^ \d/.test(typed)) return [];
    const near = LANDMARKS.filter(([, name]) => words(name).includes(typed))
      .sort((a, b) => words(b[1]).startsWith(typed) - words(a[1]).startsWith(typed)).slice(0, 5);
    if (!near.length) return [];
    const C = await ensureCorners();
    return near.flatMap(([, name, corner]) => {
      const c = LK.findCorner(C, corner);
      return c.status === 'one' ? [{ ...c.items[0], kind: 'point', label: `${name} (${corner})`, short: name }] : [];
    });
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
  const loadFailText = (r) => (r.what === 'streets' ? 'Street names could not load. Check your signal, or Pick on the map.' : 'Addresses could not load. Try a corner, or Pick on the map.');

  // ---- the search screen, one for both ends
  let search = null; // its parts, made on first use
  let searchFor = null; // 'from' or 'to' while it is open
  let searchSeq = 0; // bumped by typing and closing: a lookup or a location that comes back late is dropped
  let searchTimer = null;
  let found = []; // what the list shows now, for Return
  let foundFor = null; // the text it was looked up for
  function buildSearch() {
    const dialog = el('dialog', { 'data-testid': 'walk-search', class: 'end-search', 'aria-labelledby': 'walk-search-title' });
    const head = el('div', { class: 'search-head' });
    const title = el('label', { id: 'walk-search-title', for: 'walk-search-input' });
    head.append(button('walk-search-back', 'Back', () => dialog.close()), title);
    const input = el('input', { id: 'walk-search-input', 'data-testid': 'walk-search-input', type: 'text', autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off',
      enterkeyhint: 'go', spellcheck: 'false', placeholder: 'Address, corner or place', 'aria-describedby': 'walk-search-status' });
    input.addEventListener('input', () => { clearTimeout(searchTimer); searchSeq += 1; searchTimer = setTimeout(lookUp, 200); });
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); onEnter(); } });
    const status = el('p', { id: 'walk-search-status', 'data-testid': 'walk-search-status', class: 'end-status', 'aria-live': 'polite' });
    const choices = el('div', { 'data-testid': 'walk-choices', class: 'choices' });
    const ways = el('div', { class: 'search-ways' });
    ways.append(button('walk-locate', 'My location', locate, { class: 'way-locate' }), button('walk-pick', 'Pick on the map', () => startPick(searchFor), { class: 'way-pick' }));
    const heard = el('p', { class: 'only-read', role: 'status' }); // tells a screen reader that suggestions came
    dialog.append(head, input, status, heard, choices, ways,
      el('p', { class: 'privacy' }, 'Your location and what you type stay on your device. Map pictures come from OpenStreetMap, so it sees which part of the map you view.'));
    dialog.addEventListener('close', () => {
      searchFor = null; searchSeq += 1; clearTimeout(searchTimer);
      // The line that opened it may have folded away meanwhile
      const at = document.activeElement;
      if (ui && (!at || at === document.body || !at.getClientRects().length)) (ui.lines.hidden ? ui.edit : ui.from).focus({ preventScroll: true });
    });
    document.body.appendChild(dialog);
    return { dialog, title, input, status, heard, choices };
  }
  const searchSay = (text, problem) => { search.status.textContent = text; search.status.classList.toggle('end-problem', !!problem); };
  function openSearch(which) {
    search = search || buildSearch();
    window.__nycCloseStoryCard();
    stopPick();
    searchFor = which;
    search.title.textContent = sideName(which);
    search.input.value = '';
    showChoices([]);
    searchSay(isSet(which) ? `Now: ${labelOf(which)}` : '');
    if (!search.dialog.open) search.dialog.showModal();
    search.input.focus();
  }
  function choose(item) {
    const which = searchFor;
    if (search.dialog.open) search.dialog.close();
    if (which) setEnd(which, item);
  }
  function showChoices(items, heading) {
    found = items;
    clear(search.choices);
    search.heard.textContent = items.length ? `${heading || ''} ${items.length === 1 ? '1 suggestion' : `${Math.min(items.length, 12)} suggestions`}`.trim() : '';
    if (!items.length) return;
    if (heading) search.choices.appendChild(el('p', { class: 'choices-head' }, heading));
    items.slice(0, 12).forEach((it) => search.choices.appendChild(button('walk-choice', it.label, () => choose(it))));
  }
  const gone = (my) => my !== searchSeq || !search.dialog.open; // typed again, or left the screen
  // Suggestions while typing (all from the phone's own lists). Says how many matched, or null if it was overtaken.
  async function lookUp() {
    clearTimeout(searchTimer);
    searchSeq += 1;
    const my = searchSeq;
    const text = search.input.value;
    if (text.trim().length < 2) { showChoices([]); searchSay(''); return 0; }
    searchSay(window.StreetNorm.splitAddress(text) && !addresses ? 'Loading addresses...' : '');
    const r = await resolveText(text);
    if (gone(my)) return null;
    foundFor = text;
    const items = r.status === 'one' || r.status === 'choices' ? r.items : [];
    showChoices(items, r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : '');
    if (r.status === 'loading-failed') searchSay(loadFailText(r), true);
    else if (found.length) searchSay('');
    else if (r.reason === 'outside' || r.reason === 'far') searchSay(badSpot(r.reason), true);
    else if (r.reason === 'number-not-listed') searchSay(NO_NUMBER, true);
    else searchSay(TRY_HINT); // they may still be typing, so this is not a problem yet
    // Well-known names go below what is already on show, so nothing moves under a finger.
    const known = (await landmarksLike(text).catch(() => [])).filter((k) => !items.some((i) => i.label === k.label));
    if (gone(my)) return null;
    if (known.length) { showChoices([...items, ...known], r.reason === 'number-not-listed' ? 'That number is not on the list. Did you mean:' : ''); searchSay(''); }
    return found.length;
  }
  // Return takes the first suggestion on show. Quicker than the suggestions: only a single match is taken without asking.
  async function onEnter() {
    const text = search.input.value;
    if (found.length && foundFor === text) { choose(found[0]); return; }
    if (!text.trim()) return;
    const n = await lookUp();
    if (n === 1) choose(found[0]);
    else if (n === 0 && search.status.textContent === TRY_HINT) searchSay(`We couldn't place that. ${TRY_HINT}`, true);
  }

  // My location, asked only on the tap. The search screen stays until the answer; leaving it or typing drops the wait.
  function locate() {
    if (!navigator.geolocation) { searchSay('This device cannot share its location. Type a place, or Pick on the map.', true); return; }
    clearTimeout(searchTimer);
    searchSeq += 1;
    const my = searchSeq;
    showChoices([]);
    searchSay('Finding your location...');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      const island = await ensureOutline().catch(() => null); // makeRoute checks the spot again
      if (gone(my)) return;
      if (island && !R.inOutline(island, lat, lng)) searchSay("You're outside Manhattan right now. Type a place, or Pick on the map.", true);
      else if (accuracy > 200) searchSay('Location too rough. Type a corner, or Pick on the map.', true);
      else choose({ kind: 'point', lat, lng, label: 'My location' });
    }, (err) => {
      if (gone(my)) return;
      searchSay(err && err.code === 1
        ? 'Location is turned off for this page. Type a place, or Pick on the map.'
        : 'Could not find your location in time. Type a place, or Pick on the map.', true);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  // ---- Pick on the map: every pin shows, and a drawn route stays until a new point is chosen
  let hint = null;
  const pickText = (which) => `Tap the map or a pin to set your ${which === 'from' ? 'start' : 'end'}.`;
  function startPick(which) {
    search.dialog.close();
    if (!lastResult) { runId += 1; clearRoute(); } // a route still on its way would move the map under the finger
    pickingFor = which;
    document.body.classList.add('walk-picking'); // site.css: the hint takes the place of the card, and the list steps aside
    window.__nycShowOnlyStoryPins(null);
    hint = el('div', { id: 'pick-hint', class: 'pick-hint' });
    hint.append(el('span', { role: 'status' }, pickText(which)), button('walk-pick-cancel', 'Cancel', cancelPick));
    panel.appendChild(hint);
    hint.lastChild.focus({ preventScroll: true });
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function cancelPick() {
    const which = pickingFor;
    stopPick();
    if (lastResult) showResult();
    else if (isSet('from') && isSet('to')) makeRoute(false);
    ui[which].focus({ preventScroll: true });
  }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && pickingFor && !document.querySelector('dialog[open]')) cancelPick(); });
  function stopPick() {
    pickingFor = null;
    document.body.classList.remove('walk-picking');
    if (hint) { hint.remove(); hint = null; }
  }
  let tap = 0;
  map.on('click', async (ev) => {
    const which = pickingFor;
    const asked = hint;
    if (!which) return;
    const { lat, lng } = ev.latlng;
    tap += 1;
    const my = tap;
    if (!graph || !outline) hint.firstChild.textContent = 'Checking that spot...';
    const [G, O] = await Promise.all([ensureGraph(), ensureOutline()]).catch(() => []); // makeRoute checks the spot again
    if (hint !== asked || my !== tap) return; // cancelled, or tapped again
    const c = G ? R.checkPoint(W, G, O, lat, lng) : { ok: true };
    if (!c.ok) { hint.firstChild.textContent = badSpot(c.reason); return; } // still picking: the next tap counts
    setEnd(which, { kind: 'point', lat, lng, label: 'Picked on the map' });
  });
  // While picking, a pin means "this place", not "open its card".
  function pickPin(ev) {
    if (!pickingFor || (ev.type === 'keydown' && ev.key !== 'Enter' && ev.key !== ' ')) return;
    const pin = ev.target.closest('[data-testid="story-pin"]');
    const place = pin && placeOf(pin.getAttribute('data-point-id'));
    if (!place) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.detail > 0 && map.dragging.moved()) return; // the end of a drag, not a tap
    setEnd(pickingFor, { kind: 'place', id: place.id, label: place.name });
  }
  ['click', 'keydown'].forEach((type) => document.getElementById('story-overlay').addEventListener(type, pickPin, true));

  // ---- the route: made as soon as both ends are set, and again for new years
  async function makeRoute(confirmed) {
    runId += 1;
    const my = runId;
    const stale = () => my !== runId || !ui;
    clearRoute();
    ui.message.textContent = 'Making your route...';
    const slow = setTimeout(() => { if (!stale()) ui.slow.textContent = 'Weak signal can make this slow.'; }, 6000);
    let problem;
    try { problem = await tryRoute(confirmed, stale); } finally { clearTimeout(slow); }
    if (stale()) return;
    ui.slow.textContent = '';
    if (problem) roomForRoute(false);
    ui.message.textContent = problem || '';
  }
  // Draws the route, or returns what to tell the guest instead.
  async function tryRoute(confirmed, stale) {
    // Everything needed is asked for together; a file that failed before is asked for again.
    const stories = groups().length ? null : window.__nycLoadStories();
    let G; let O;
    try { [G, O] = await Promise.all([ensureGraph(), ensureOutline()]); } catch (e) {
      if (!stale()) ui.retry.hidden = false;
      return 'The map could not load. Check your signal, then try again.';
    }
    await stories;
    if (stale()) return '';
    if (!groups().length) { ui.retry.hidden = false; return 'Points of interest could not load. Check your signal, then try again.'; }
    settlePlaces();
    drawCard(false);
    const needConfirm = [];
    const snaps = [];
    for (const which of ['from', 'to']) {
      const e = ends[which];
      if (e.kind !== 'point') continue;
      const c = R.checkPoint(W, G, O, e.lat, e.lng);
      if (!c.ok) return `${sideName(which)}: ${badSpot(c.reason)}`;
      snaps.push(c.snap);
      if (c.confirm && !e.confirmed) needConfirm.push([which, Math.round(c.snap.metres)]);
    }
    snaps.forEach((p) => snapMarkers.push(L.circleMarker([p.lat, p.lng], { radius: 4, color: '#555', weight: 2 }).addTo(map)));
    if (needConfirm.length && !confirmed) {
      ui.confirm.hidden = false;
      map.setView([ends[needConfirm[0][0]].lat, ends[needConfirm[0][0]].lng], 17, { animate: false });
      return `${needConfirm.map(([w, m]) => `Your ${sideName(w).toLowerCase()} is ${m} m from the nearest street.`).join(' ')} Use the street point shown?`;
    }
    needConfirm.forEach(([w]) => { ends[w].confirmed = true; });
    const endFor = (w) => (ends[w].kind === 'place' ? { kind: 'place', id: ends[w].id } : { kind: 'point', lat: ends[w].lat, lng: ends[w].lng });
    const result = R.route(W, G, groups(), endFor('from'), endFor('to'));
    if (!result.ok) {
      return result.reason === 'same-place' || result.reason === 'same-point'
        ? 'Start and End are the same spot. Pick two different places.' : 'No route found between these places.';
    }
    lastResult = result;
    routeLine = L.polyline(result.line, { color: '#b5651d', weight: 5, opacity: 0.85, interactive: false }).addTo(map);
    const lineEl = routeLine.getElement(); if (lineEl) lineEl.setAttribute('data-testid', 'walk-line');
    const hadFocus = panel.contains(document.activeElement) || document.activeElement === document.body;
    drawCard(true);
    fillInterests(result);
    const shown = showResult();
    if (hadFocus) ui.edit.focus({ preventScroll: true });
    if (cardOpen()) viewWaits = true; // they are reading: leave the map and the page where they are
    else bringIntoView(shown);
    return '';
  }
  function bringIntoView(shown) {
    viewWaits = false;
    roomForRoute(true);
    const box = routeLine.getBounds();
    ['from', 'to'].forEach((w) => { const e = ends[w]; if (e.kind === 'point') box.extend([e.lat, e.lng]); });
    shown.storyPlaceIds.forEach((id) => { const g = lastResult.byId.get(id); box.extend([g.lat, g.lng]); });
    map.fitBounds(box, { padding: [32, 32], maxZoom: 17, animate: false }); // an animated zoom would finish over a Clear or Swap tapped meanwhile
    if (!shown.storyPlaceIds.length) sayNone();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.addEventListener('nyc:card-closed', () => { if (viewWaits) bringIntoView(showResult()); });
  function sayNone() {
    const seen = groups().some((g) => map.getBounds().contains([g.lat, g.lng]));
    ui.count.textContent = `No points of interest on this route yet. ${seen ? 'The pins show where they are.' : 'Zoom out to see the pins where they are.'}`;
  }
  // An interest tap runs only this: same route, the list and pins follow, and an open card stays open.
  function showResult() {
    const shown = R.arrange(W, lastResult, [...picked]);
    renderRows(shown.rows);
    window.__nycShowOnlyStoryPins(shown.storyPlaceIds.length ? shown.storyPlaceIds : null, shown.quietIds);
    const n = shown.storyPlaceIds.length;
    if (!n) sayNone();
    else if (shown.mode === 'filter') ui.count.textContent = `${shown.matchCount} of ${lastResult.stops} places on this route match.`;
    else if (shown.mode === 'sort' && shown.quietIds.length) ui.count.textContent = `${shown.matchCount} of ${n} places on this route match and come first. The numbers show walking order.`;
    else ui.count.textContent = `${n} ${n === 1 ? 'place' : 'places'} near this route`;
    return shown;
  }

  // ---- interests on the route, most places first; the rest wait behind one button, never in a scrolling box
  const SHOW_INTERESTS = 4;
  const labelFor = (slug) => (W.INTEREST_LABELS && W.INTEREST_LABELS[slug]) || slug;
  function fillInterests({ interestCounts, stops }) {
    clear(ui.interestList);
    const tags = Object.keys(interestCounts).sort((a, b) => interestCounts[b] - interestCounts[a] || labelFor(a).localeCompare(labelFor(b)));
    [...picked].forEach((t) => { if (!tags.includes(t)) picked.delete(t); }); // picks that this route still has stay
    ui.interestBox.hidden = !tags.length;
    ui.interestTitle.textContent = stops <= R.SORT_UP_TO ? 'Show first' : 'Show only';
    const waiting = [];
    tags.forEach((tag, n) => {
      const b = button('walk-interest', labelFor(tag), () => {
        if (picked.has(tag)) picked.delete(tag); else picked.add(tag);
        b.setAttribute('aria-pressed', picked.has(tag) ? 'true' : 'false');
        showResult();
      }, { 'data-tag': tag, 'aria-pressed': picked.has(tag) ? 'true' : 'false' });
      b.append(' ', el('span', { class: 'interest-n' }, String(interestCounts[tag])), el('span', { class: 'only-read' }, interestCounts[tag] === 1 ? ' place' : ' places'));
      ui.interestList.appendChild(b);
      if (n >= SHOW_INTERESTS && tags.length > SHOW_INTERESTS + 1 && !picked.has(tag)) { b.hidden = true; waiting.push(b); }
    });
    if (!waiting.length) return;
    const more = button('walk-interest-more', `${waiting.length} more`, () => {
      waiting.forEach((b) => { b.hidden = false; });
      waiting[0].focus({ preventScroll: true });
      more.remove();
    }, { 'aria-label': `Show ${waiting.length} more interests` });
    ui.interestList.appendChild(more);
  }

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
  function buildPanel() {
    const mapWrap = document.getElementById('map-wrap');
    panel = el('section', { 'data-testid': 'walk-panel', 'aria-labelledby': 'walk-title' });
    panel.appendChild(el('h2', { id: 'walk-title', class: 'only-read' }, `Make a route, ${window.__nycEraLabel(window.__nycGetEra())}`));
    const lines = el('div', { class: 'ends-card' });
    const both = el('div', { class: 'ends-lines' });
    const from = button('walk-from', '', () => openSearch('from'), { class: 'end-line' });
    const to = button('walk-to', '', () => openSearch('to'), { class: 'end-line end-to' });
    both.append(from, to);
    const swap = button('walk-swap', '\u21C5', swapEnds, { class: 'end-swap', 'aria-label': 'Swap start and end' });
    lines.append(both, swap);
    const fold = el('div', { class: 'ends-card ends-fold' });
    const summary = el('span', { 'data-testid': 'walk-summary' });
    const edit = button('walk-edit', 'Edit', () => { drawCard(false); ui.from.focus({ preventScroll: true }); }, { 'aria-label': 'Edit start and end' });
    fold.append(summary, edit);
    const message = el('div', { 'data-testid': 'walk-message', 'aria-live': 'polite' });
    const slow = el('div', { 'data-testid': 'walk-slow', class: 'walk-slow', 'aria-live': 'polite' });
    const confirm = button('walk-confirm', 'Yes, use the street point', () => makeRoute(true), { class: 'walk-wide' });
    const retry = button('walk-retry', 'Try again', () => makeRoute(false), { class: 'walk-wide' });
    panel.append(lines, fold, message, slow, confirm, retry);
    mapWrap.parentNode.insertBefore(panel, mapWrap);

    results = el('section', { class: 'walk-results', 'aria-label': 'Your route' });
    const interestBox = el('div', { role: 'group', 'aria-labelledby': 'walk-interests-title', 'data-testid': 'walk-interests' });
    const interestTitle = el('h3', { id: 'walk-interests-title' });
    const interestList = el('div', { class: 'interest-list' });
    interestBox.append(interestTitle, interestList);
    const count = el('p', { 'data-testid': 'walk-count', class: 'walk-count', 'aria-live': 'polite' });
    const list = el('ol', { 'data-testid': 'walk-list' });
    const clearBtn = button('walk-show-all', 'Clear route', clearAll, { class: 'walk-wide' });
    results.append(interestBox, count, list, clearBtn);
    mapWrap.parentNode.insertBefore(results, mapWrap.nextSibling);
    ui = { from, to, swap, lines, fold, summary, edit, message, slow, confirm, retry, interestBox, interestTitle, interestList, count, list, clearBtn };
    clearRoute();
    ['from', 'to'].forEach(drawEndMarker);
    drawCard(false);
  }

  // Every year change builds the panel again; Start and End stay, and a route between them is drawn for the new years.
  // Today has no panel and nothing of the route maker's on its map.
  function onEra() {
    runId += 1;
    stopPick();
    if (search && search.dialog.open) search.dialog.close();
    const hadRoute = clearRoute();
    window.__nycCloseStoryCard();
    ['from', 'to'].forEach((w) => {
      const e = ends[w];
      if (e.place) Object.assign(e, { kind: null, id: null, lat: null, lng: null, label: '', confirmed: false }); // settled again once the new year's places load
    });
    [panel, results].forEach((node) => { if (node) node.remove(); });
    panel = null; ui = null; results = null;
    if (!inStoryYears()) {
      roomForRoute(false);
      if (hadRoute) goHome();
      ['from', 'to'].forEach((w) => { if (endMarkers[w]) { map.removeLayer(endMarkers[w]); endMarkers[w] = null; } });
      return;
    }
    buildPanel();
    [ensureGraph, ensureCorners, ensureOutline].forEach((load) => load().catch(() => {})); // asked again, and said so, when needed
    if (isSet('from') && isSet('to')) makeRoute(false);
  }
  window.__nycOnEra(onEra);
  document.addEventListener('nyc:stories-loaded', () => {
    if (!ui) return;
    settlePlaces();
    if (!lastResult) drawCard(false);
    if (searchFor && search.input.value.trim()) lookUp(); // place names can be matched now
  });
  if (inStoryYears()) onEra();
})();
