(function () {
  const map = window.__nycMap;
  const WalkCore = window.WalkCore;
  if (!map || !WalkCore || typeof window.__nycOnEra !== 'function') {
    return;
  }

  const HIDDEN_IDS = ['route-inputs', 'geo-typeahead', 'geo-to-typeahead'];
  const previousDisplay = new Map();

  let panel = null;
  let fromSelect = null;
  let toSelect = null;
  let goButton = null;
  let showAllButton = null;
  let message = null;
  let list = null;
  let walkLine = null;
  let graph = null;
  let graphPromise = null;
  let goRunToken = 0;
  // Plan 62: interest buttons. picked = slugs pressed; walkFull = the drawn walk's full list (null when none drawn).
  let interestBox = null;
  let interestList = null;
  const picked = new Set();
  let walkFull = null;
  // List rows of the drawn walk by place id, made once per walk, so a re-filter keeps the same buttons
  // (a card opened from a list button returns focus to that button when it closes).
  let walkRows = null;

  const byId = (id) => document.getElementById(id);
  const clearChildren = (element) => {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
  };

  const showAllPins = () => {
    if (typeof window.__nycShowOnlyStoryPins === 'function') {
      window.__nycShowOnlyStoryPins(null);
    }
    if (showAllButton) {
      showAllButton.hidden = true;
    }
  };

  const clearWalkVisuals = () => {
    walkFull = null;
    walkRows = null;
    showAllPins();
    if (walkLine) {
      map.removeLayer(walkLine);
      walkLine = null;
    }
    if (list) {
      clearChildren(list);
    }
  };

  const setMessage = (text) => {
    if (message) {
      message.textContent = text || '';
    }
  };

  const ensurePanel = () => {
    if (panel) {
      return panel;
    }

    const mapWrap = byId('map-wrap');
    if (!mapWrap || !mapWrap.parentNode) {
      return null;
    }

    panel = document.createElement('section');
    panel.setAttribute('data-testid', 'walk-panel');
    panel.setAttribute('aria-labelledby', 'walk-title');

    const title = document.createElement('h2');
    title.id = 'walk-title';
    title.textContent = `Walk in ${window.__nycGetEra()}`;
    panel.appendChild(title);

    // Plan 62: interests sit above From/To. Filled from the story file (fillInterests); hidden while it has none.
    interestBox = document.createElement('div');
    interestBox.setAttribute('role', 'group');
    interestBox.setAttribute('aria-labelledby', 'walk-interests-title');
    interestBox.hidden = true;
    const interestTitle = document.createElement('p');
    interestTitle.id = 'walk-interests-title';
    interestTitle.textContent = 'Interests (pick any)';
    interestTitle.style.margin = '0.25rem 0';
    interestBox.appendChild(interestTitle);
    interestList = document.createElement('div');
    interestList.style.display = 'flex';
    interestList.style.flexWrap = 'wrap';
    interestList.style.gap = '0.25rem';
    interestList.style.marginBottom = '0.5rem';
    interestBox.appendChild(interestList);
    panel.appendChild(interestBox);

    const fromLabel = document.createElement('label');
    fromLabel.setAttribute('for', 'walk-from');
    fromLabel.textContent = 'From';
    panel.appendChild(fromLabel);

    fromSelect = document.createElement('select');
    fromSelect.id = 'walk-from';
    fromSelect.setAttribute('data-testid', 'walk-from');
    panel.appendChild(fromSelect);

    const toLabel = document.createElement('label');
    toLabel.setAttribute('for', 'walk-to');
    toLabel.textContent = 'To';
    panel.appendChild(toLabel);

    toSelect = document.createElement('select');
    toSelect.id = 'walk-to';
    toSelect.setAttribute('data-testid', 'walk-to');
    panel.appendChild(toSelect);

    goButton = document.createElement('button');
    goButton.type = 'button';
    goButton.setAttribute('data-testid', 'walk-go');
    goButton.textContent = 'Go';
    panel.appendChild(goButton);

    showAllButton = document.createElement('button');
    showAllButton.type = 'button';
    showAllButton.setAttribute('data-testid', 'walk-show-all');
    showAllButton.textContent = 'Show all places';
    showAllButton.hidden = true;
    showAllButton.addEventListener('click', () => {
      goRunToken += 1;
      if (typeof window.__nycCloseStoryCard === 'function') {
        window.__nycCloseStoryCard();
      }
      clearWalkVisuals();
      setMessage('');
      if (goButton) {
        goButton.focus();
      }
    });
    panel.appendChild(showAllButton);

    message = document.createElement('div');
    message.setAttribute('data-testid', 'walk-message');
    message.setAttribute('aria-live', 'polite');
    panel.appendChild(message);

    list = document.createElement('ol');
    list.setAttribute('data-testid', 'walk-list');
    panel.appendChild(list);

    mapWrap.parentNode.insertBefore(panel, mapWrap);

    goButton.addEventListener('click', runWalk);
    resetSelectPlaceholder(fromSelect);
    resetSelectPlaceholder(toSelect);
    return panel;
  };

  const removePanel = () => {
    if (panel && panel.parentNode) {
      panel.parentNode.removeChild(panel);
    }
    panel = null;
    interestBox = null;
    interestList = null;
    picked.clear();
    fromSelect = null;
    toSelect = null;
    goButton = null;
    showAllButton = null;
    message = null;
    list = null;
  };

  const hideTodayControls = () => {
    HIDDEN_IDS.forEach((id) => {
      const element = byId(id);
      if (!element) {
        return;
      }
      if (!previousDisplay.has(id)) {
        previousDisplay.set(id, element.style.display);
      }
      element.style.display = 'none';
    });
  };

  const restoreTodayControls = () => {
    HIDDEN_IDS.forEach((id) => {
      const element = byId(id);
      // Plan 63: only put back what was hidden (an era change from Today must not wipe the inline display)
      if (!element || !previousDisplay.has(id)) {
        return;
      }
      element.style.display = previousDisplay.get(id);
      previousDisplay.delete(id);
    });
  };

  const resetSelectPlaceholder = (select) => {
    clearChildren(select);
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Choose a place';
    select.appendChild(option);
  };

  const fillSelects = (groups) => {
    if (!fromSelect || !toSelect || !Array.isArray(groups)) {
      return;
    }
    if (fromSelect.options.length !== 1 || toSelect.options.length !== 1) {
      return;
    }

    const sorted = [...groups].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    sorted.forEach((group) => {
      const fromOption = document.createElement('option');
      fromOption.value = group.id;
      fromOption.textContent = group.name;
      fromSelect.appendChild(fromOption);

      const toOption = document.createElement('option');
      toOption.value = group.id;
      toOption.textContent = group.name;
      toSelect.appendChild(toOption);
    });
  };

  const labelFor = (slug) => (WalkCore.INTEREST_LABELS && WalkCore.INTEREST_LABELS[slug]) || slug;

  const fillInterests = (groups) => {
    if (!interestList || !Array.isArray(groups) || interestList.childNodes.length) {
      return;
    }
    const counts = new Map();
    groups.forEach((group) => {
      const tags = group && Array.isArray(group.interests) ? group.interests : [];
      new Set(tags).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
    });
    const tags = [...counts.keys()].sort((a, b) => labelFor(a).localeCompare(labelFor(b)));
    tags.forEach((tag) => {
      const n = counts.get(tag);
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-testid', 'walk-interest');
      button.setAttribute('data-tag', tag);
      button.setAttribute('aria-pressed', 'false');
      button.textContent = `${labelFor(tag)} (${n} ${n === 1 ? 'place' : 'places'})`;
      button.addEventListener('click', () => {
        if (picked.has(tag)) {
          picked.delete(tag);
        } else {
          picked.add(tag);
        }
        button.setAttribute('aria-pressed', picked.has(tag) ? 'true' : 'false');
        // With a walk drawn, re-filter the drawn list only: no new walk, the card stays open, focus stays here.
        if (walkFull) {
          showWalkList(walkFull);
        }
      });
      interestList.appendChild(button);
    });
    if (interestBox) {
      interestBox.hidden = tags.length === 0;
    }
  };

  const getStoryGroups = () => {
    if (typeof window.__nycGetStoryGroups === 'function') {
      return window.__nycGetStoryGroups();
    }
    return null;
  };

  const ensureGraph = () => {
    if (graph) {
      return Promise.resolve(graph);
    }
    if (graphPromise) {
      return graphPromise;
    }

    graphPromise = fetch('/content/walk-graph.v1.json', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`walk graph request failed: ${response.status}`);
        }
        const payload = await response.json();
        const prepared = WalkCore.prepareGraph(payload);
        if (!prepared.edges.length) {
          throw new Error('walk graph has no streets');
        }
        graph = prepared;
        return graph;
      })
      .catch((error) => {
        console.error('[walk-graph-fetch]', error);
        graph = null;
        graphPromise = null;
        setMessage('Walks are not available right now.');
        throw error;
      });

    return graphPromise;
  };

  const drawWalk = (linePoints) => {
    walkLine = L.polyline(linePoints, {
      color: '#b5651d',
      weight: 5,
      opacity: 0.85,
      interactive: false,
    }).addTo(map);
    const element = walkLine.getElement();
    if (element) {
      element.setAttribute('data-testid', 'walk-line');
    }
  };

  const renderList = (items, rows) => {
    if (!list) {
      return;
    }
    items.forEach((item) => {
      if (rows && rows.has(item.id)) {
        list.appendChild(rows.get(item.id));
        return;
      }
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-testid', 'walk-item');
      button.setAttribute('data-point-id', item.id);
      const storyCountLabel = item.count === 1 ? '1 story' : `${item.count} stories`;
      button.textContent = `${item.name}, ${storyCountLabel}`;
      button.addEventListener('click', () => {
        if (typeof window.__nycOpenStoryGroup === 'function') {
          window.__nycOpenStoryGroup(item.id, button);
        }
      });
      li.appendChild(button);
      list.appendChild(li);
      if (rows) {
        rows.set(item.id, li);
      }
    });
  };

  // Plan 62: show the drawn walk's list through the interest filter; pins follow the shown list.
  const showWalkList = (full) => {
    const groups = getStoryGroups();
    const groupsById = new Map((Array.isArray(groups) ? groups : []).map((group) => [group.id, group]));
    const shown = WalkCore.filterWalkList(full, groupsById, picked);
    if (list) {
      clearChildren(list);
    }
    if (!walkRows) {
      walkRows = new Map();
    }
    renderList(shown, walkRows);
    if (typeof window.__nycShowOnlyStoryPins === 'function') {
      window.__nycShowOnlyStoryPins(shown.map((item) => item.id));
    }
    if (picked.size && shown.length <= 2) {
      const labels = [...picked].map(labelFor).sort((a, b) => a.localeCompare(b));
      setMessage(`No ${labels.join(' or ')} stories between these two places. Try another interest.`);
    } else {
      setMessage(`${shown.length} places on this walk`);
    }
  };

  const runWalk = async () => {
    goRunToken += 1;
    const runToken = goRunToken;

    if (typeof window.__nycCloseStoryCard === 'function') {
      window.__nycCloseStoryCard();
    }
    clearWalkVisuals();
    setMessage('');

    if (!fromSelect || !toSelect) {
      return;
    }

    const checkChoice = () => {
      if (!fromSelect.value || !toSelect.value) {
        setMessage('Pick a From and a To place.');
        return false;
      }
      if (fromSelect.value === toSelect.value) {
        setMessage('Pick two different places.');
        return false;
      }
      return true;
    };
    if (!checkChoice()) {
      return;
    }

    let graphData = graph;
    if (!graphData) {
      try {
        await ensureGraph();
      } catch {
        if (runToken !== goRunToken) {
          return;
        }
        if (goButton) {
          goButton.focus();
        }
        return;
      }
      if (runToken !== goRunToken || !panel || window.__nycGetEra() === 'today') {
        return;
      }
      clearWalkVisuals();
      // The walker may have changed From/To while the file loaded: use what is picked now.
      if (!checkChoice()) {
        return;
      }
      graphData = graph;
    }

    const fromId = fromSelect.value;
    const toId = toSelect.value;

    if (!graphData) {
      setMessage('Walks are not available right now.');
      if (goButton) {
        goButton.focus();
      }
      return;
    }

    const groups = getStoryGroups();
    if (!Array.isArray(groups)) {
      setMessage('Walks are not available right now.');
      if (goButton) {
        goButton.focus();
      }
      return;
    }

    const plan = WalkCore.planWalk(graphData, groups, fromId, toId, WalkCore.NEAR_METRES);
    if (!plan.ok) {
      if (plan.reason === 'no-walk') {
        setMessage('No walk found between these places.');
      } else if (plan.reason === 'same-place') {
        setMessage('Pick two different places.');
      } else if (plan.reason === 'same-point') {
        setMessage('These two places are at the same spot on the street map.');
      } else {
        setMessage('Pick a From and a To place.');
      }
      if (goButton) {
        goButton.focus();
      }
      return;
    }

    // A card may have been opened from a pin while the walk file loaded; its pin may now hide.
    if (typeof window.__nycCloseStoryCard === 'function') {
      window.__nycCloseStoryCard();
    }
    drawWalk(plan.line);
    walkFull = plan.list;
    showWalkList(walkFull);
    if (showAllButton) {
      showAllButton.hidden = false;
    }
    if (goButton) {
      goButton.focus();
    }
  };

  const onStoriesLoaded = () => {
    if (window.__nycGetEra && window.__nycGetEra() !== 'today') {
      fillSelects(getStoryGroups());
      fillInterests(getStoryGroups());
    }
  };

  const enterEra = () => {
    if (!ensurePanel()) {
      return;
    }
    hideTodayControls();
    fillSelects(getStoryGroups());
    fillInterests(getStoryGroups());
    // Failure is already shown in the message; catch so the browser sees no unhandled rejection.
    ensureGraph().catch(() => {});
  };

  const enterToday = () => {
    goRunToken += 1; // a Go still waiting for the walk file must not draw after leaving its era
    clearWalkVisuals();
    setMessage('');
    removePanel();
    restoreTodayControls();
  };

  // Plan 63: every era change drops the old panel (lists, chips, picks, line, waiting Go), then builds a fresh one.
  window.__nycOnEra((era) => {
    enterToday();
    if (era !== 'today') {
      enterEra();
    }
  });

  document.addEventListener('nyc:stories-loaded', onStoriesLoaded);

  if (window.__nycGetEra && window.__nycGetEra() !== 'today') {
    enterEra();
  }
})();
