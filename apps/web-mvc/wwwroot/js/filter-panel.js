// The line "All years · All interests · Filter" and the panel behind it. The rules (what matches, what is counted) are in
// walk-filter.js. Ticks change a draft; only Show applies it. Back, Escape and a tap outside leave everything as it was.
// FilterPanel({ places: () => what is counted now, onRoute: () => is that a route, onOpen, onShow }) -> { line, chosen(), clear() }
window.FilterPanel = ({ places, onRoute, onOpen, onShow }) => {
  const F = window.WalkFilter;
  const el = (tag, attrs, ...children) => {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
    node.append(...children);
    return node;
  };
  const button = (testId, text, onClick, attrs) => {
    const b = el('button', { type: 'button', 'data-testid': testId, ...attrs }, text);
    b.addEventListener('click', onClick);
    return b;
  };
  const placeWord = (n) => (n === 1 ? 'place' : 'places');

  let applied = F.selection();
  let draft = applied;
  let opened = new Set(); // headings whose arrow is open

  // ---- the line, always in view
  const lineText = el('span', { 'data-testid': 'filter-summary' });
  const line = button('filter-open', '', open, { class: 'filter-line', 'aria-haspopup': 'dialog' });
  line.append(lineText, el('span', { class: 'filter-word' }, 'Filter'));
  function drawLine() {
    const { years, interests } = F.summary(applied);
    lineText.textContent = `${years} · ${interests}`;
  }

  // ---- the panel
  const yearRows = el('div', { role: 'group', 'aria-labelledby': 'filter-years' });
  const interestRows = el('div', { role: 'group', 'aria-labelledby': 'filter-interests' });
  const note = el('p', { class: 'filter-note', 'data-testid': 'filter-note' }, 'Only the years and interests found on this route are listed.');
  const show = button('filter-show', '', apply, { class: 'filter-show' });
  const heard = el('p', { class: 'only-read', role: 'status' }); // the new count, for a screen reader
  const dialog = el('dialog', { 'data-testid': 'filter-panel', class: 'filter-panel', 'aria-labelledby': 'filter-title' },
    el('div', { class: 'filter-sheet' },
      el('div', { class: 'filter-head' },
        button('filter-back', 'Back', () => dialog.close()),
        el('h2', { id: 'filter-title' }, 'Filter'),
        button('filter-clear', 'Clear', () => { draft = F.selection(); draw(); })),
      el('div', { class: 'filter-body' },
        el('h3', { id: 'filter-years' }, 'Years'), yearRows,
        el('h3', { id: 'filter-interests' }, 'Interests'), interestRows, note),
      el('div', { class: 'filter-foot' }, show, heard)));
  dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); }); // the grey part around the sheet
  document.body.appendChild(dialog);

  function open() {
    onOpen();
    draft = applied;
    opened = new Set(F.panel(places(), draft).headings.filter((h) => h.state === 'some').map((h) => h.id));
    note.hidden = !onRoute();
    draw();
    dialog.showModal();
    dialog.querySelector('.filter-body').scrollTop = 0;
  }
  function apply() {
    applied = draft;
    drawLine();
    dialog.close();
    onShow();
  }

  // Rows are kept and updated, never rebuilt, so focus stays on the box that was ticked.
  const rows = new Map();
  function tickRow(key, toggle) {
    if (!rows.has(key)) {
      const box = el('input', { type: 'checkbox', 'data-testid': 'filter-box', 'data-key': key });
      box.addEventListener('change', () => { draft = toggle(); draw(); });
      const name = el('span', { class: 'filter-name' });
      const inside = el('span', { class: 'filter-inside', 'aria-hidden': 'true' });
      const count = el('span', { class: 'filter-count', 'data-testid': 'filter-count' });
      const word = el('span', { class: 'only-read' });
      const label = el('label', {}, box, el('span', { class: 'filter-words' }, name, inside), ' ', count, word);
      rows.set(key, { box, name, inside, count, word, node: el('div', { class: 'filter-row' }, label) });
    }
    return rows.get(key);
  }
  function fill(row, { label, count }, checked, mixed, inside) {
    row.name.textContent = label;
    row.inside.textContent = inside || '';
    row.count.textContent = String(count);
    row.word.textContent = ` ${placeWord(count)}`;
    row.box.checked = checked;
    row.box.indeterminate = Boolean(mixed); // read out as "mixed"
    return row.node;
  }
  const put = (parent, nodes) => {
    if (nodes.length !== parent.children.length || nodes.some((node, n) => node !== parent.children[n])) parent.replaceChildren(...nodes);
  };

  function headingNode(heading) {
    const row = tickRow(heading.id, () => F.toggleHeading(draft, heading.id));
    const isOpen = opened.has(heading.id);
    fill(row, heading, heading.state === 'all', heading.state === 'some', isOpen ? '' : heading.interests.map((i) => i.label).join(', '));
    if (!row.group) {
      const listId = `filter-in-${heading.id}`;
      row.list = el('div', { id: listId, class: 'filter-in', role: 'group', 'aria-label': heading.label });
      row.arrow = button('filter-arrow', '', () => { if (!opened.delete(heading.id)) opened.add(heading.id); draw(); },
        { class: 'filter-arrow', 'data-key': heading.id, 'aria-controls': listId, 'aria-label': `${heading.label}: show each interest` });
      row.node.append(row.arrow);
      row.group = el('div', { class: 'filter-heading' }, row.node, row.list);
    }
    row.arrow.setAttribute('aria-expanded', String(isOpen));
    row.arrow.hidden = !heading.interests.length;
    row.list.hidden = !isOpen;
    put(row.list, heading.interests.map((i) => fill(tickRow(i.id, () => F.toggleInterest(draft, i.id)), i, i.chosen)));
    return row.group;
  }

  function draw() {
    const now = F.panel(places(), draft);
    put(yearRows, now.years.map((year) => {
      const row = tickRow(year.id, () => F.toggleYear(draft, year.id));
      row.box.disabled = year.disabled;
      row.node.classList.toggle('filter-off', year.disabled);
      return fill(row, year, year.chosen);
    }));
    put(interestRows, now.headings.map(headingNode));
    const text = now.count ? `Show ${now.count} ${placeWord(now.count)}` : 'No places match';
    if (heard.textContent !== text) heard.textContent = text;
    show.textContent = text;
    show.disabled = !now.count;
  }

  drawLine();
  return { line, chosen: () => applied, clear: () => { applied = F.selection(); drawLine(); } };
};
