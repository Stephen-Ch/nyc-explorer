// For the curious reader: "What happened next" and "Look into something else" inside a point of interest's "Learn more",
// "I'm curious" beside it, and "My curious list". The list is kept on this device only; nothing is sent anywhere.
// "What happened next" comes from content/story-followups.v2.json, which holds only entries Stephen has approved.
(function () {
  const KEY = 'nyc-curious-list-v1';
  const el = (tag, attrs, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    if (text != null) node.textContent = text;
    return node;
  };

  // ---- the saved list: { kind: 'poi' | 'ask', title, storyId, groupId, place, era, years, mark }, newest first. Older saves
  // have the map year in era and no years or mark (the mark stands for the exact words of a point of interest).
  const OLD_YEARS = { 1852: '1815 to 1864', 1877: '1865 to 1889', 1902: '1890 to 1913' };
  let memory = []; // what we go by when the browser won't store anything (private window, storage switched off)
  let stored = true;
  const sameItem = (a, b) => a.kind === b.kind && a.storyId === b.storyId && (a.kind === 'poi' || a.title === b.title);
  const valid = (x) => x && (x.kind === 'poi' || x.kind === 'ask') && ['title', 'storyId', 'groupId', 'place', 'era'].every((k) => typeof x[k] === 'string');
  function read() {
    if (!stored) return memory;
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch { stored = false; return memory; }
    try {
      const list = JSON.parse(raw || '[]');
      memory = Array.isArray(list) ? list.filter(valid) : [];
    } catch { memory = []; }
    return memory;
  }
  function write(list) {
    memory = list;
    if (stored) {
      try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { stored = false; }
    }
    refresh();
  }
  const has = (item) => read().some((x) => sameItem(x, item));
  const add = (item) => { if (!has(item)) write([item, ...read()]); };
  const drop = (item) => write(read().filter((x) => !sameItem(x, item)));

  // Every button that shows whether something is saved follows the list.
  const watchers = new Map();
  function refresh() {
    watchers.forEach((update, node) => { if (node.isConnected) update(); else watchers.delete(node); });
    listButton.hidden = !read().length;
    listButton.textContent = `My curious list (${read().length})`;
  }
  function saveButton(item, off, on, attrs) {
    const button = el('button', { type: 'button', ...attrs });
    const update = () => {
      const saved = has(item);
      button.setAttribute('aria-pressed', saved ? 'true' : 'false');
      button.textContent = saved ? on : off;
    };
    button.addEventListener('click', () => { if (has(item)) drop(item); else add(item); });
    watchers.set(button, update);
    update();
    return button;
  }

  // ---- the approved follow-ups, asked for once; a failed answer is asked for again with the next card
  let followups = null;
  const loadFollowups = () => (followups = followups || window.__nycFetch('/content/story-followups.v2.json')
    .then((r) => { if (!r.ok) throw new Error(`follow-ups ${r.status}`); return r.json(); })
    .then((list) => new Map(list.map((x) => [x.story_id, x])))
    .catch((error) => { console.error('[followups-fetch]', error); followups = null; return new Map(); }));

  // A closed section: header button with one quiet line under it, body hidden until tapped.
  function section(id, name, title, hint) {
    const wrap = el('div', { class: 'curious-section', 'data-testid': name });
    const button = el('button', { type: 'button', class: 'curious-head', 'aria-expanded': 'false', 'aria-controls': id });
    button.appendChild(el('span', { class: 'curious-title' }, title));
    if (hint) button.appendChild(el('span', { class: 'curious-hint' }, hint));
    const body = el('div', { id, class: 'curious-body' });
    body.hidden = true;
    button.addEventListener('click', () => {
      body.hidden = !body.hidden;
      button.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
    });
    const heading = el('h3', {});
    heading.appendChild(button);
    wrap.appendChild(heading);
    wrap.appendChild(body);
    return { wrap, body };
  }

  const groupWith = (storyId) => (window.__nycGetStoryGroups() || []).find((g) => g.stories.some((s) => s.id === storyId));

  function nextSection(id, entry) {
    const { wrap, body } = section(id, 'curious-next', 'What happened next', entry.hint);
    const sources = new Map();
    entry.next.forEach((fact) => {
      const p = el('p', { 'data-testid': 'curious-fact' });
      p.appendChild(el('strong', {}, /[.!]["\u201d\u2019]?$/.test(fact.head) ? fact.head : `${fact.head}.`));
      p.appendChild(document.createTextNode(` ${fact.a}`));
      body.appendChild(p);
      fact.sources.forEach((s) => sources.set(`${s.label}|${s.url}`, s));
    });
    const line = el('p', { class: 'story-source', 'data-testid': 'curious-sources' }, 'Sources: ');
    [...sources.values()].forEach((s, n) => {
      if (n) line.appendChild(document.createTextNode('; '));
      line.appendChild(typeof s.url === 'string' && s.url.startsWith('https://')
        ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.label) : document.createTextNode(s.label));
    });
    body.appendChild(line);
    const linked = entry.linked_story;
    const group = linked && groupWith(linked.story_id); // only one that is on this map
    if (group) {
      const b = el('button', { type: 'button', class: 'curious-link', 'data-testid': 'curious-linked' }, linked.line);
      b.appendChild(el('span', {}, 'See it on the map \u203a'));
      b.addEventListener('click', () => open(group, linked.story_id));
      body.appendChild(b);
    }
    return wrap;
  }

  function askSection(id, base) {
    const { wrap, body } = section(id, 'curious-ask', 'Look into something else', 'Save it to your list for later');
    const phrases = el('div', { class: 'curious-phrases' });
    body.appendChild(phrases);
    const form = el('form', {});
    form.appendChild(el('label', { for: `${id}-own` }, 'A person, place or event you want to know more about'));
    const row = el('div', { class: 'curious-row' });
    const input = el('input', { id: `${id}-own`, type: 'text', maxlength: '200', autocomplete: 'off', 'data-testid': 'curious-own' });
    row.appendChild(input);
    row.appendChild(el('button', { type: 'submit', 'data-testid': 'curious-own-save' }, 'Save'));
    form.appendChild(row);
    const said = el('p', { 'aria-live': 'polite', class: 'curious-said', 'data-testid': 'curious-said' });
    form.appendChild(said);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const title = input.value.trim().replace(/\s+/g, ' ');
      if (!title) { said.textContent = 'Type something to save first.'; return; }
      add({ ...base, kind: 'ask', title });
      input.value = '';
      said.textContent = stored ? `Saved to your list: ${title}` : `Added to your list until you close this page: ${title}`;
    });
    body.appendChild(form);
    return { wrap, phrases };
  }

  // Called by stories.js for each point of interest on a card.
  window.__nycCuriousAdd = ({ story, group, name, actions, panel }) => {
    const base = { storyId: story.id, groupId: group.id, place: name, era: 'all', years: window.WalkFilter.yearsLabel([story]), mark: story.mark || '' };
    const curious = saveButton({ ...base, kind: 'poi', title: story.headline }, "I'm curious", 'On my list', { class: 'story-more', 'data-testid': 'curious-save' });
    actions.appendChild(curious);
    const id = `${panel.id}-curious`;
    const ask = askSection(`${id}-ask`, base);
    panel.appendChild(ask.wrap);
    loadFollowups().then((all) => {
      const entry = all.get(story.id);
      if (!entry || !panel.isConnected) return;
      if (entry.next && entry.next.length) panel.insertBefore(nextSection(`${id}-next`, entry), ask.wrap);
      if (entry.still_curious && entry.still_curious.length) {
        ask.phrases.appendChild(el('p', {}, "We don't know yet:"));
        entry.still_curious.forEach((phrase) => {
          const line = el('div', { class: 'curious-row' });
          line.appendChild(el('span', {}, phrase));
          line.appendChild(saveButton({ ...base, kind: 'ask', title: phrase }, 'Save', 'Saved', { 'data-testid': 'curious-phrase', 'aria-label': `Save to my list: ${phrase}` }));
          ask.phrases.appendChild(line);
        });
      }
    });
  };

  // ---- My curious list
  const listButton = el('button', { type: 'button', id: 'curious-list-button', 'data-testid': 'curious-list-button' });
  listButton.addEventListener('click', () => { window.__nycCloseStoryCard(); openList(); });
  document.querySelector('h1').insertAdjacentElement('afterend', listButton);
  const dialog = el('dialog', { 'data-testid': 'curious-list', 'aria-labelledby': 'curious-list-title', class: 'curious-list' });
  dialog.addEventListener('close', () => { if (listButton.hidden) document.querySelector('[data-testid="filter-open"]')?.focus(); });
  document.body.appendChild(dialog);

  function openList(note) {
    drawList(note);
    if (!dialog.open) dialog.showModal();
  }
  function drawList(note) {
    dialog.replaceChildren();
    const close = el('button', { type: 'button', class: 'curious-close', 'data-testid': 'curious-list-close' }, 'Close');
    close.addEventListener('click', () => dialog.close());
    dialog.appendChild(close);
    dialog.appendChild(el('h2', { id: 'curious-list-title', tabindex: '-1' }, 'My curious list'));
    const list = read();
    dialog.appendChild(el('p', { class: 'curious-note', 'data-testid': 'curious-list-note', role: 'status' }, note || (stored
      ? 'Kept on this device only. Nobody else can see it.'
      : "This browser won't let us keep your list. It will be gone when you close this page.")));
    if (!list.length) dialog.appendChild(el('p', {}, "Nothing here yet. Tap \u201cI'm curious\u201d on any point of interest."));
    list.forEach((item, n) => {
      const box = el('article', { 'data-testid': 'curious-item' });
      box.appendChild(el('p', { class: 'curious-kind' }, item.kind === 'poi' ? 'To come back to' : 'To look into'));
      box.appendChild(el('p', { class: 'curious-what' }, item.kind === 'poi' && gone(item) ? 'Not available right now' : item.title));
      box.appendChild(el('p', { class: 'curious-from' }, `${item.kind === 'poi' ? '' : 'From: '}${[item.place, item.years || OLD_YEARS[item.era]].filter(Boolean).join(', ')}`));
      const row = el('div', { class: 'story-actions' });
      const go = el('button', { type: 'button', class: 'story-more', 'data-testid': 'curious-open' }, 'See it on the map \u203a');
      go.addEventListener('click', () => { dialog.close(); show(item); });
      const remove = el('button', { type: 'button', class: 'story-more', 'data-testid': 'curious-remove', 'aria-label': `Remove: ${item.title}` }, 'Remove');
      remove.addEventListener('click', () => {
        drop(item);
        drawList();
        const left = dialog.querySelectorAll('[data-testid="curious-remove"]');
        (left[Math.min(n, left.length - 1)] || dialog.querySelector('h2')).focus();
      });
      row.appendChild(go);
      row.appendChild(remove);
      box.appendChild(row);
      dialog.appendChild(box);
    });
  }

  // Brings the map up and its pin into the part of the map that the card leaves free (on a phone the card covers the bottom).
  function putOnView(group) {
    const map = window.__nycMap;
    const box = map.getContainer();
    box.scrollIntoView({ block: 'start' });
    const m = box.getBoundingClientRect();
    const card = document.querySelector('[data-testid="story-card"]').getBoundingClientRect();
    const below = card.top > m.top && card.left < m.left + m.width / 3; // the card is a sheet along the bottom
    const beside = !below && card.left > m.left && card.left < m.right;
    const wantX = (beside ? card.left - m.left : m.width) / 2;
    const wantY = (below ? Math.min(m.height, card.top - m.top) : m.height) / 2;
    const at = map.latLngToContainerPoint([group.lat, group.lng]);
    map.panBy([at.x - wantX, at.y - wantY], { animate: false });
  }

  // An id alone proves nothing: the words must still be the ones that were saved.
  function find(item) {
    const all = window.__nycGetStoryGroups() || [];
    const same = (story) => story.id === item.storyId
      && (item.mark ? story.mark === item.mark : item.kind === 'poi' && [story.headline, story.hook].includes(item.title));
    return all.find((g) => g.id === item.groupId && g.stories.some(same)) || all.find((g) => g.stories.some(same));
  }
  const gone = (item) => Boolean(window.__nycGetStoryGroups()) && !find(item);

  async function show(item) {
    await window.__nycLoadStories();
    const group = find(item);
    if (group) open(group, item.storyId);
    else openList(window.__nycGetStoryGroups() ? 'That one is not available right now. It stays on your list.' : 'That one could not load. Check your signal, then try again.');
  }
  function open(group, storyId) {
    window.__nycPeekStoryPin(group.id);
    window.__nycOpenStoryGroup(group.id, [...document.querySelectorAll('[data-testid="story-pin"]')].find((p) => p.getAttribute('data-point-id') === group.id && !p.hidden));
    const item = [...document.querySelectorAll('[data-testid="story-item"]')].find((x) => x.getAttribute('data-story-id') === storyId);
    const more = item && item.querySelector('[data-testid="story-more"]');
    if (more && more.getAttribute('aria-expanded') === 'false') more.click();
    if (item && item.previousElementSibling && item.previousElementSibling.matches('[data-testid="story-item"], .story-also')) item.scrollIntoView({ block: 'start' });
    putOnView(group);
  }

  window.addEventListener('storage', (ev) => { if (ev.key === KEY || ev.key === null) refresh(); }); // changed in another tab
  refresh();
})();
