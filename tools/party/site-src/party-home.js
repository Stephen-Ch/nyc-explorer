// NYE party copy (plan NYE-1): replaces the main app's home.js. Eras 1852, 1877, 1902; starts on 1877; no Today,
// no search, no POI list. stories.js and walk-core.js are the app's own (stories.js with small build-time patches in
// tools/party/build-site.mjs); the route maker is js/party-walk.js (amendment A1).
(function () {
  const ERAS = ['1852', '1877', '1902'];
  const START = '1877';
  const ERA_LABEL = { 1852: '1852 (stories 1815-1864)', 1877: '1877 (stories 1865-1889)', 1902: '1902 (stories 1890-1913)' };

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

  const storyScript = document.createElement('script');
  storyScript.src = '/js/stories.js';
  storyScript.async = false;
  document.body.appendChild(storyScript);
})();
