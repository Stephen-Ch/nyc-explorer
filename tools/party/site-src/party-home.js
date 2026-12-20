// NYE party copy (plan NYE-1): replaces the main app's home.js. Eras 1852, 1877, 1902; starts on 1877; no Today,
// no search, no POI list. stories.js, walk-core.js and walk.js are the app's own (walk.js and stories.js with small
// build-time patches listed in tools/party/build-site.mjs).
(function () {
  const ERAS = ['1852', '1877', '1902'];
  const START = '1877';
  const SUGGESTED = __SUGGESTED__;

  const map = L.map('map').setView([40.735, -73.99], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  let currentEra = START;
  const eraListeners = [];

  const title = document.querySelector('h1');
  const eraRow = document.createElement('div');
  eraRow.className = 'era-row';
  const eraLabel = document.createElement('label');
  eraLabel.htmlFor = 'era-select';
  eraLabel.textContent = 'Year ';
  const eraSelect = document.createElement('select');
  eraSelect.id = 'era-select';
  eraSelect.setAttribute('data-testid', 'era-picker');
  ERAS.forEach((era) => {
    const option = document.createElement('option');
    option.value = era;
    option.textContent = era;
    eraSelect.appendChild(option);
  });
  eraSelect.value = currentEra;
  eraSelect.addEventListener('change', () => window.__nycSetEra(eraSelect.value));
  eraRow.appendChild(eraLabel);
  eraRow.appendChild(eraSelect);
  title.insertAdjacentElement('afterend', eraRow);

  window.__nycMap = map;
  window.__nycGetEra = () => currentEra;
  window.__nycOnEra = (fn) => {
    eraListeners.push(fn);
    return () => {
      const i = eraListeners.indexOf(fn);
      if (i >= 0) eraListeners.splice(i, 1);
    };
  };
  window.__nycSetEra = (era) => {
    if (!ERAS.includes(era) || era === currentEra) return;
    currentEra = era;
    if (eraSelect.value !== era) eraSelect.value = era;
    eraListeners.forEach((fn) => {
      try { fn(currentEra); } catch (error) { console.error('[era-listener]', error); }
    });
    renderTry();
  };

  // "Try this route": a few From/To pairs per year; pressing one fills From and To and presses Go.
  const tryList = document.getElementById('try-list');
  function renderTry() {
    while (tryList.firstChild) tryList.removeChild(tryList.firstChild);
    (SUGGESTED[currentEra] || []).forEach((pair) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-testid', 'try-route');
      button.dataset.from = pair.from;
      button.dataset.to = pair.to;
      button.textContent = `${pair.fromName} to ${pair.toName}`;
      button.addEventListener('click', () => {
        const from = document.getElementById('walk-from');
        const to = document.getElementById('walk-to');
        const go = document.querySelector('[data-testid="walk-go"]');
        if (!from || !to || !go) return;
        from.value = pair.from;
        to.value = pair.to;
        if (from.value !== pair.from || to.value !== pair.to) return; // places not loaded yet
        go.click();
      });
      tryList.appendChild(button);
    });
  }
  renderTry();

  // After Go, bring the map into view (the route maker sits below the map on phones).
  document.addEventListener('click', (event) => {
    const go = event.target && event.target.closest && event.target.closest('[data-testid="walk-go"]');
    if (go) setTimeout(() => document.getElementById('map-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  });

  const storyScript = document.createElement('script');
  storyScript.src = '/js/stories.js';
  storyScript.async = false;
  document.body.appendChild(storyScript);
})();
