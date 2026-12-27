(function () {
  const mapWrap = document.getElementById('map-wrap');
  const map = window.__nycMap || window.map;
  if (!mapWrap || !map) {
    return;
  }

  const storyError = ensureNode('stories-error', 'div', 'aria-live', 'polite');
  const storyStatus = ensureNode('story-status', 'div', 'aria-live', 'polite');
  const storyOverlay = ensureStoryOverlay();
  let storyGroups = [];
  let storyMarkers = [];
  let storyButtons = [];
  let storyPromise = null;
  let currentGroup = null;
  let activeCard = null;
  let activePin = null;
  let storyData = null;
  let quietIds = new Set();
  let peekId = null; // a place opened from My curious list: its pin shows while its card is open, on the route or not
  let keptIds = null; // A4: after a walk, only these group ids keep their pins (null = all)

  function ensureNode(testId, tagName, attrName, attrValue) {
    let node = document.querySelector(`[data-testid="${testId}"]`);
    if (!node) {
      node = document.createElement(tagName);
      node.setAttribute('data-testid', testId);
      if (attrName && attrValue) {
        node.setAttribute(attrName, attrValue);
      }
      const anchor = mapWrap.nextSibling;
      if (mapWrap.parentNode) {
        if (anchor) {
          mapWrap.parentNode.insertBefore(node, anchor);
        } else {
          mapWrap.parentNode.appendChild(node);
        }
      }
    }
    return node;
  }

  function ensureStoryOverlay() {
    let overlay = document.getElementById('story-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'story-overlay';
      overlay.setAttribute('style', 'position:absolute; inset:0; z-index:651; pointer-events:none; overflow:clip;');
      map.getContainer().appendChild(overlay); // inside the map, so a drag that starts on a pin still moves the map
    }
    return overlay;
  }

  function setStoryError(message) {
    storyError.textContent = message;
    storyError.style.display = 'block';
  }

  function clearStoryError() {
    storyError.textContent = '';
    storyError.style.display = 'none';
  }

  function setStatusText(text) {
    storyStatus.textContent = text;
  }

  function getStoryCountLabel(count) {
    return count === 1 ? '1 point of interest' : `${count} points of interest`;
  }

  // Places that are gone carry their years: "Clarendon Hotel, 1851–1909". The stored name never changes (typing a place
  // matches on it); `label` is the name to show where the stored one already carries dates.
  const shownName = (group) => (group.years ? `${group.label || group.name}, ${group.years}` : group.name);

  function closeCard(restoreFocus) {
    if (activeCard && activeCard.parentNode) {
      activeCard.parentNode.removeChild(activeCard);
    }

    const groupClosed = currentGroup;
    activeCard = null;
    currentGroup = null;

    const wasGroup = groupClosed ? groupClosed.id : null;
    if (peekId) {
      peekId = null;
      applyKept();
    }
    if (restoreFocus) {
      // Back to what opened the card; if that has gone (filtered out, off the route), the nearest thing still there.
      const usable = (node) => node && node.isConnected && !node.hidden;
      const sameId = (testId) => [...document.querySelectorAll(`[data-testid="${testId}"]`)].find((n) => n.getAttribute('data-point-id') === wasGroup);
      const target = [activePin, sameId('walk-item'), sameId('story-pin'), document.querySelector('[data-testid="walk-edit"]'), document.querySelector('[data-testid="walk-from"]')].find(usable);
      if (target) {
        target.focus();
      }
    }

    activePin = null;
    setStatusText('');
    if (groupClosed) document.dispatchEvent(new CustomEvent('nyc:card-closed'));
  }

  function getFocusableElements(cardElement) {
    const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    return Array.from(cardElement.querySelectorAll(selector)).filter((element) => {
      const tabIndex = element.getAttribute('tabindex');
      const disabled = element.disabled || element.getAttribute('aria-disabled') === 'true';
      return !disabled && !(tabIndex === '-1') && !element.closest('[hidden]');
    });
  }

  function handleCardKeydown(event) {
    if (!activeCard) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      closeCard(true);
      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const focusables = getFocusableElements(activeCard);
    if (!focusables.length) {
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!activeCard.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // One point of interest: its hook, then everything else behind "Learn more", closed until tapped.
  // All text goes in with textContent; a clipping is only ever a file of this app's own.
  function fillStory(item, story, group) {
    const hook = document.createElement('p');
    hook.setAttribute('data-testid', 'story-hook');
    hook.textContent = story.hook || '';
    item.appendChild(hook);

    const hasText = Boolean(story.text && String(story.text).trim());
    const sourceLabel = story.source_label || story.source || '';
    const panelId = `story-more-${group.id}-${story.id}`.replace(/[^A-Za-z0-9_-]/g, '-');

    const actions = document.createElement('div');
    actions.className = 'story-actions';
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'story-more';
    more.setAttribute('data-testid', 'story-more');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', panelId);
    const closedLabel = hasText ? 'Learn more ›' : 'Source ›';
    more.textContent = closedLabel;
    actions.appendChild(more);
    item.appendChild(actions);

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'story-panel';
    panel.setAttribute('data-testid', 'story-panel');
    panel.hidden = true;

    if (hasText) {
      const text = document.createElement('p');
      text.setAttribute('data-testid', 'story-text');
      text.textContent = story.text;
      panel.appendChild(text);
    }

    const source = document.createElement('p');
    source.setAttribute('data-testid', 'story-source');
    source.className = 'story-source';
    source.textContent = sourceLabel;
    panel.appendChild(source);

    if (typeof story.link === 'string' && story.link.startsWith('https://')) {
      const link = document.createElement('a');
      link.setAttribute('data-testid', 'story-link');
      link.href = story.link;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `${story.link_label || 'See the original'} ›`;
      panel.appendChild(link);
    }

    const clipPath = typeof story.clip === 'string' && /^clips\/[a-z0-9-]+\.jpg$/.test(story.clip) ? story.clip : '';
    more.addEventListener('click', () => {
      const open = more.getAttribute('aria-expanded') !== 'true';
      if (open && clipPath && !panel.querySelector('img')) {
        const img = document.createElement('img');
        img.setAttribute('data-testid', 'story-clip');
        img.className = 'story-clip';
        img.alt = `Clipping from ${sourceLabel || 'the original newspaper'}`;
        img.src = `/${clipPath}`;
        panel.insertBefore(img, source);
      }
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.textContent = open ? 'Show less' : closedLabel;
      panel.hidden = !open;
    });
    item.appendChild(panel);
    // Its script may still be on its way on a weak signal: the card must open without it.
    if (typeof window.__nycCuriousAdd === 'function') window.__nycCuriousAdd({ story, group, name: shownName(group), actions, panel });
  }

  function buildCard(group) {
    const card = document.createElement('div');
    card.setAttribute('data-testid', 'story-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');

    const titleId = `story-card-title-${group.id}`;
    const title = document.createElement('h2');
    title.setAttribute('data-testid', 'story-card-title');
    title.id = titleId;
    title.textContent = shownName(group);
    card.appendChild(title);

    if (typeof group.address === 'string' && group.address.trim()) {
      const address = document.createElement('p');
      address.setAttribute('data-testid', 'story-address');
      address.className = 'story-address';
      address.textContent = group.address;
      card.appendChild(address);
    }

    if (group.approx) {
      const approx = document.createElement('div');
      approx.setAttribute('data-testid', 'story-approx');
      approx.textContent = 'approx.';
      card.appendChild(approx);
    }

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.setAttribute('data-testid', 'story-card-close');
    closeButton.setAttribute('aria-label', 'Close');
    closeButton.textContent = 'Close';
    closeButton.addEventListener('click', () => {
      closeCard(true);
    });
    card.appendChild(closeButton);

    group.stories.forEach((story) => {
      const item = document.createElement('article');
      item.setAttribute('data-testid', 'story-item');
      item.setAttribute('data-story-id', story.id);

      fillStory(item, story, group);
      card.appendChild(item);
    });

    const attribution = document.createElement('div');
    attribution.setAttribute('data-testid', 'story-attribution');
    attribution.textContent = storyData && storyData.attribution ? storyData.attribution : '';
    card.appendChild(attribution);

    card.setAttribute('aria-labelledby', titleId);

    const parent = mapWrap.parentNode;
    if (parent) {
      parent.insertBefore(card, mapWrap.nextSibling);
    }

    const focusable = getFocusableElements(card);
    if (focusable.length) {
      focusable[0].focus();
    }

    activeCard = card;
    document.addEventListener('keydown', handleCardKeydown);
    setStatusText(`Showing ${getStoryCountLabel(group.stories.length)} at ${shownName(group)}`);
    closeButton.focus();
    return card;
  }

  function openStoryCard(group, pin) {
    if (activeCard && currentGroup && currentGroup.id === group.id) {
      return;
    }

    if (activeCard && activeCard.parentNode) {
      activeCard.parentNode.removeChild(activeCard);
    }

    activePin = pin;
    currentGroup = group;
    activeCard = buildCard(group);
  }

  function removeStoryMarkers() {
    storyMarkers.forEach((marker) => {
      map.removeLayer(marker);
    });
    storyMarkers = [];

    storyButtons.forEach((button) => {
      if (button.parentNode) {
        button.parentNode.removeChild(button);
      }
    });
    storyButtons = [];
    storyOverlay.innerHTML = '';
  }

  function createStoryButton(group) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-testid', 'story-pin');
    button.setAttribute('data-point-id', group.id);
    button.setAttribute('aria-label', `${shownName(group)}, ${getStoryCountLabel(group.stories.length)}`);
    button.setAttribute('tabindex', '0');
    button.style.cssText = 'position:absolute; width:25px; height:41px; border:none; border-radius:12px; background:transparent; pointer-events:auto; cursor:pointer; z-index:651;';
    button.addEventListener('click', (event) => {
      if (event.detail > 0 && map.dragging.moved()) {
        return; // the end of a drag, not a tap
      }
      openStoryCard(group, button);
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openStoryCard(group, button);
      }
    });
    return button;
  }

  function positionStoryButtons() {
    storyButtons.forEach((button, index) => {
      const group = storyGroups[index];
      if (!group) {
        return;
      }

      const point = map.latLngToContainerPoint([group.lat, group.lng]);
      // Cover the Leaflet pin picture (25x41, tip at the point), not just its tip.
      button.style.left = `${point.x - 12}px`;
      button.style.top = `${point.y - 41}px`;
      // Same stacking as Leaflet draws the pins: the lower pin is on top.
      const marker = storyMarkers[index];
      const iconZ = marker && marker._icon ? Number(marker._icon.style.zIndex) || 0 : 0;
      button.style.zIndex = String(100000 + iconZ);
    });
  }

  function renderStoryPins(groups) {
    if (!Array.isArray(groups) || !groups.length) {
      removeStoryMarkers();
      return;
    }

    storyGroups = groups;
    removeStoryMarkers();

    groups.forEach((group) => {
      const marker = L.marker([group.lat, group.lng], { keyboard: false, interactive: false });
      storyMarkers.push(marker);
      marker.addTo(map);

      const button = createStoryButton(group);
      storyButtons.push(button);
      storyOverlay.appendChild(button);
    });

    applyKept();
    if (typeof window.__nycMap === 'object') {
      ['move', 'zoom', 'resize'].forEach((eventName) => {
        map.on(eventName, positionStoryButtons);
      });
    }
  }

  function applyKept() {
    storyButtons.forEach((button, index) => {
      const group = storyGroups[index];
      const marker = storyMarkers[index];
      const show = !keptIds || (group && (keptIds.has(group.id) || group.id === peekId));
      if (marker) {
        if (show && !map.hasLayer(marker)) {
          marker.addTo(map);
        } else if (!show && map.hasLayer(marker)) {
          map.removeLayer(marker);
        }
        marker.setOpacity(group && quietIds.has(group.id) ? 0.5 : 1);
      }
      button.hidden = !show;
    });
    positionStoryButtons();
  }

  // Plan 63: 1877 keeps its old file address; other eras use stories.<era>.v1.json.
  const storyFileFor = (era) => (era === '1877' ? '/content/stories.v1.json' : `/content/stories.${era}.v1.json`);
  const currentEra = () => (window.__nycGetEra ? window.__nycGetEra() : 'today');
  let storyRequest = 0; // bumped on every era change; an answer for an older request is ignored

  function loadStories() {
    const era = currentEra();
    if (era === 'today') {
      return Promise.resolve(null);
    }
    if (!storyPromise) {
      storyRequest += 1;
      const request = storyRequest;
      const isStale = () => request !== storyRequest;
      storyPromise = window.__nycFetch(storyFileFor(era))
        .then(async (response) => {
          if (isStale()) {
            return null;
          }
          if (!response.ok) {
            throw new Error(`Stories request failed: ${response.status}`);
          }

          const payload = await response.json();
          if (isStale()) {
            return null;
          }
          if (!payload || !Array.isArray(payload.groups)) {
            throw new Error('Stories payload is invalid');
          }

          storyData = payload;
          document.dispatchEvent(new CustomEvent('nyc:stories-loaded'));
          return payload;
        })
        .catch((error) => {
          if (isStale()) {
            return null;
          }
          console.error('[story-fetch]', error);
          setStoryError(`Unable to load points of interest for ${window.__nycEraLabel(era)}.`);
          storyData = null;
          removeStoryMarkers();
          closeCard(false);
          storyPromise = null;
          document.dispatchEvent(new CustomEvent('nyc:stories-failed'));
          return null;
        });
    }

    const promise = storyPromise;
    return promise.then((payload) => {
      if (promise !== storyPromise || !payload || !Array.isArray(payload.groups)) {
        return null;
      }

      if (currentEra() === 'today') {
        return payload;
      }

      clearStoryError();
      renderStoryPins(payload.groups);
      return payload;
    });
  }

  function handleEraChange(newEra) {
    // Plan 63: every era change starts clean; a request still out for the old era is now stale.
    storyRequest += 1;
    storyPromise = null;
    storyData = null;
    keptIds = null;
    quietIds = new Set();
    clearStoryError();
    closeCard(false);
    removeStoryMarkers();
    if (newEra === 'today') {
      return;
    }

    loadStories();
  }

  window.__nycGetStoryGroups = () => (storyData && Array.isArray(storyData.groups) ? storyData.groups : null);
  window.__nycCloseStoryCard = () => closeCard(false);
  window.__nycLoadStories = loadStories; // Go asks again after a failed load
  window.__nycShowOnlyStoryPins = (ids, quiet) => {
    keptIds = Array.isArray(ids) ? new Set(ids) : null;
    quietIds = new Set(quiet || []); // still on the route, but not what was picked: a paler pin
    applyKept();
  };
  window.__nycPeekStoryPin = (id) => {
    peekId = id;
    applyKept();
  };
  window.__nycOpenStoryGroup = (id, openerEl) => {
    if (!storyData || !Array.isArray(storyData.groups)) {
      return false;
    }
    const group = storyData.groups.find((item) => item.id === id);
    if (!group) {
      return false;
    }
    if (activeCard && currentGroup && currentGroup.id === group.id) {
      activePin = openerEl || null;
      const closeButton = activeCard.querySelector('[data-testid="story-card-close"]');
      if (closeButton) {
        closeButton.focus();
      }
      return true;
    }
    openStoryCard(group, openerEl || null);
    return true;
  };

  window.__nycOnEra(handleEraChange);

  if (currentEra() !== 'today') {
    loadStories();
  }
})();
