// NYE party copy (plan NYE-1): replaces the main app's home.js. Eras 1852, 1877, 1902; starts on 1877; no Today,
// no search, no POI list. stories.js and walk-core.js are the app's own (stories.js with small build-time patches in
// tools/party/build-site.mjs); the route maker is js/party-walk.js (amendment A1).
(function () {
  const ERAS = ['1852', '1877', '1902'];
  const START = '1877';
  // Stephen, Dec 24: show only the range, not the map year. The keys stay 1852/1877/1902 inside.
  const ERA_LABEL = { 1852: '1815 to 1864', 1877: '1865 to 1889', 1902: '1890 to 1913' };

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
  eraLabel.textContent = 'Years ';
  const eraSelect = document.createElement('select');
  eraSelect.id = 'era-select';
  eraSelect.setAttribute('data-testid', 'era-picker');
  ERAS.forEach((era) => {
    const option = document.createElement('option');
    option.value = era;
    option.textContent = ERA_LABEL[era] || era; // overnight rec 2: say which years the stories come from
    eraSelect.appendChild(option);
  });
  eraSelect.value = currentEra;
  eraSelect.addEventListener('change', () => window.__nycSetEra(eraSelect.value));
  eraRow.appendChild(eraLabel);
  eraRow.appendChild(eraSelect);
  title.insertAdjacentElement('afterend', eraRow);

  window.__nycMap = map;
  window.__nycGetEra = () => currentEra;
  window.__nycEraLabel = (era) => ERA_LABEL[era] || era;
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
  };

  // Weak signal (code health panel fix 3): every data file comes through here. A file is given up only when NO file has
  // received anything for 12 s (one shared count, so a file queued behind a big one is not cut off), then tried once more.
  // Ticks are counted, not clock time, so a locked phone does not use up the wait.
  const TICK_MS = 500;
  const IDLE_TICKS = 24;
  const pending = new Set();
  let idle = 0;
  let ticker = null;
  function watch(ac) {
    if (!pending.size) idle = 0;
    pending.add(ac);
    ticker = ticker || setInterval(() => {
      idle += 1;
      if (idle < IDLE_TICKS) return;
      idle = 0;
      [...pending].forEach((one) => one.abort());
    }, TICK_MS);
  }
  function unwatch(ac) {
    pending.delete(ac);
    if (!pending.size) { clearInterval(ticker); ticker = null; }
  }
  async function fetchWhole(url) {
    const ac = new AbortController();
    watch(ac);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: ac.signal });
      idle = 0;
      const reader = response.body.getReader();
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        idle = 0;
        if (done) break;
        parts.push(value);
      }
      return new Response(new Blob(parts), { status: response.status });
    } finally { unwatch(ac); }
  }
  window.__nycFetch = (url) => fetchWhole(url)
    .catch(() => new Promise((resolve) => setTimeout(resolve, 1000)).then(() => fetchWhole(url)));

  const storyScript = document.createElement('script');
  storyScript.src = '/js/stories.js';
  storyScript.async = false;
  document.body.appendChild(storyScript);
})();
