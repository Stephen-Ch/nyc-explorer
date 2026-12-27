(function () {
  const mapWrap = document.getElementById('map-wrap');
  const map = window.__nycMap;
  const F = window.WalkFilter;
  if (!mapWrap || !map || !F) {
    return;
  }

  const storyError = ensureNode('stories-error', 'div', 'aria-live', 'polite');
  const storyStatus = ensureNode('story-status', 'div', 'aria-live', 'polite');
  const storyOverlay = ensureStoryOverlay();
  let storyGroups = [];
  let storyButtons = [];
  let storyPromise = null;
  let currentGroup = null;
  let openedId = null; // the place opened last keeps a ring on its dot
  let activeCard = null;
  let activePin = null;
  let storyData = null;
  let peekId = null; // a place opened from My curious list: its dot shows while its card is open, on the route or not
  let dots = null; // place id -> { number, quiet }, set by walk.js; a place not in it is hidden (null = all, plain)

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
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'load-again';
    again.setAttribute('data-testid', 'stories-retry');
    again.textContent = 'Try again';
    again.addEventListener('click', loadStories);
    storyError.append(' ', again);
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
      drawDots();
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

  const paragraphs = (value) => [].concat(value || []).filter((text) => String(text).trim());
  function addParagraphs(parent, texts, testId) {
    texts.forEach((text) => {
      const p = document.createElement('p');
      p.setAttribute('data-testid', testId);
      p.textContent = text;
      parent.appendChild(p);
    });
  }

  // One point of interest: years, headline and short text, then the full text behind "Learn more", closed until tapped.
  // All text goes in with textContent; a clipping is only ever a file of this app's own.
  function fillStory(item, story, group) {
    const years = document.createElement('p');
    years.setAttribute('data-testid', 'story-years');
    years.className = 'story-years';
    years.textContent = F.yearsLabel([story]);
    item.appendChild(years);
    const headline = document.createElement('h3');
    headline.setAttribute('data-testid', 'story-headline');
    headline.textContent = story.headline;
    item.appendChild(headline);

    const short = document.createElement('div');
    addParagraphs(short, paragraphs(story.hook), 'story-hook');
    addParagraphs(short, paragraphs(story.text), 'story-short');
    item.appendChild(short);

    const full = paragraphs(story.full);
    const sourceLabel = story.source_label || '';
    const panelId = `story-more-${group.id}-${story.id}`.replace(/[^A-Za-z0-9_-]/g, '-');

    // "See the painting: https://..."
    const [, linkText, linkUrl] = /^(.+?):\s*(https:\/\/\S+)$/.exec(story.link || '') || [];
    if (linkUrl) {
      const link = document.createElement('a');
      link.setAttribute('data-testid', 'story-link');
      link.href = linkUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `${linkText} ›`;
      item.appendChild(link);
    }

    const actions = document.createElement('div');
    actions.className = 'story-actions';
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'story-more';
    more.setAttribute('data-testid', 'story-more');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', panelId);
    const closedLabel = full.length || !sourceLabel ? 'Learn more ›' : 'Source ›';
    more.textContent = closedLabel;
    actions.appendChild(more);
    item.appendChild(actions);

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'story-panel';
    panel.setAttribute('data-testid', 'story-panel');
    panel.hidden = true;
    addParagraphs(panel, full, 'story-text');

    const source = document.createElement('p');
    source.setAttribute('data-testid', 'story-source');
    source.className = 'story-source';
    source.textContent = sourceLabel;
    source.hidden = !sourceLabel;
    panel.appendChild(source);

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
      short.hidden = open && full.length > 0; // the full text tells it from the start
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
    card.prepend(closeButton);

    // What fits the filter first, then what else happened here.
    const { matching, rest } = F.split([group], window.__nycChosen ? window.__nycChosen() : F.selection());
    const { points, others } = matching[0] || rest[0];
    const addItem = (story) => {
      const item = document.createElement('article');
      item.setAttribute('data-testid', 'story-item');
      item.setAttribute('data-story-id', story.id);

      fillStory(item, story, group);
      card.appendChild(item);
    };
    points.forEach(addItem);
    if (points.length && others.length) {
      const also = document.createElement('p');
      also.className = 'story-also';
      also.setAttribute('data-testid', 'story-also');
      also.textContent = 'Other points of interest here';
      card.appendChild(also);
    }
    others.forEach(addItem);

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
    document.dispatchEvent(new CustomEvent('nyc:card-opened', { detail: group.id }));
    openedId = group.id;
    drawDots();
  }

  function removeDots() {
    storyButtons = [];
    storyOverlay.replaceChildren();
  }

  const groupOf = (button) => storyGroups[storyButtons.indexOf(button)];

  // Where dots crowd, a button's clear edge can lie over a neighbor's dot: the dot under the finger counts, then the nearest.
  function dotAt(event, button) {
    if (!event.detail) {
      return button; // from the keyboard
    }
    const under = document.elementsFromPoint(event.clientX, event.clientY).filter((node) => storyOverlay.contains(node));
    const dot = under.find((node) => node.tagName === 'SPAN');
    if (dot) {
      return dot.parentNode;
    }
    const away = (node) => {
      const box = node.getBoundingClientRect();
      return Math.hypot(box.x + box.width / 2 - event.clientX, box.y + box.height / 2 - event.clientY);
    };
    return under.filter((node) => storyButtons.includes(node)).sort((a, b) => away(a) - away(b))[0] || button;
  }

  function createStoryButton(group) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-testid', 'story-pin');
    button.setAttribute('data-point-id', group.id);
    button.setAttribute('tabindex', '0');
    button.appendChild(document.createElement('span')); // the dot itself; the button around it is a bigger target
    button.addEventListener('click', (event) => {
      if (event.detail > 0 && map.dragging.moved()) {
        return; // the end of a drag, not a tap
      }
      const tapped = dotAt(event, button);
      openStoryCard(groupOf(tapped), tapped);
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openStoryCard(group, button);
      }
    });
    return button;
  }

  function positionDots() {
    storyButtons.forEach((button, index) => {
      const group = storyGroups[index];
      const point = map.latLngToContainerPoint([group.lat, group.lng]);
      button.style.left = `${point.x}px`;
      button.style.top = `${point.y}px`;
    });
  }
  // A tap just beside a dot is meant for it. (While picking a start or end, walk.js takes the tap.)
  const NEAR_TAP = 24;
  map.on('click', (event) => {
    if (document.body.classList.contains('walk-picking') || storyOverlay.contains(event.originalEvent.target)) {
      return; // the dot has taken this tap itself
    }
    const away = (button) => map.latLngToContainerPoint([groupOf(button).lat, groupOf(button).lng]).distanceTo(event.containerPoint);
    const near = storyButtons.filter((button) => !button.hidden && away(button) <= NEAR_TAP).sort((a, b) => away(a) - away(b))[0];
    if (near) {
      openStoryCard(groupOf(near), near);
    }
  });

  ['move', 'zoom', 'resize'].forEach((eventName) => map.on(eventName, positionDots));

  // Numbered: on the route and fits the filter. Quiet (small, plain): on the route, or anywhere before one, but does not fit.
  function drawDots() {
    storyButtons.forEach((button, index) => {
      const group = storyGroups[index];
      const state = dots ? dots.get(group.id) : {};
      const number = (state && state.number) || '';
      button.hidden = !state && group.id !== peekId;
      button.classList.toggle('dot-quiet', Boolean(state && state.quiet));
      button.classList.toggle('dot-numbered', Boolean(number));
      button.classList.toggle('dot-open', group.id === openedId);
      button.firstChild.textContent = number;
      const said = `${shownName(group)}, ${getStoryCountLabel(group.stories.length)}`;
      button.setAttribute('aria-label', number ? `${number}. ${said}` : said);
    });
    positionDots();
  }

  function renderDots(groups) {
    removeDots();
    storyGroups = groups;
    groups.forEach((group) => {
      const button = createStoryButton(group);
      storyButtons.push(button);
      storyOverlay.appendChild(button);
    });
    drawDots();
  }

  const FILE = '/content/points-all.v1.json';
  // Asked for once; after a failure, asked for again by Try again and by the next route.
  function loadStories() {
    if (!storyPromise) {
      clearStoryError();
      storyPromise = window.__nycFetch(FILE)
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`Points of interest request failed: ${response.status}`);
          }
          const payload = await response.json();
          if (!payload || !Array.isArray(payload.groups)) {
            throw new Error('Points of interest file is invalid');
          }
          storyData = payload;
          renderDots(payload.groups);
          document.dispatchEvent(new CustomEvent('nyc:stories-loaded'));
          return payload;
        })
        .catch((error) => {
          console.error('[story-fetch]', error);
          setStoryError('Points of interest could not load. Check your signal.');
          storyPromise = null;
          return null;
        });
    }
    return storyPromise;
  }

  window.__nycGetStoryGroups = () => (storyData && Array.isArray(storyData.groups) ? storyData.groups : null);
  window.__nycCloseStoryCard = () => closeCard(false);
  window.__nycLoadStories = loadStories;
  window.__nycDotAt = dotAt;
  window.__nycShowDots = (states) => {
    dots = states;
    drawDots();
  };
  window.__nycPeekStoryPin = (id) => {
    peekId = id;
    drawDots();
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

  loadStories();
})();
