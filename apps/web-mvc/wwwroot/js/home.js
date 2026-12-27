const map = L.map('map').setView([40.7359, -73.9911], 15);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© OpenStreetMap contributors'
}).addTo(map);

const CFG_ROUTE = { BLOCK_CAP: 3 };

let pois = [];
let poiMarkers = [];
let currentEra = 'today';
const overlay = document.getElementById('poi-overlay');
const routeSteps = document.getElementById('route-steps');
const eraListeners = [];

// Plan 63: one era drop-down. ERAS lists the story eras, oldest first; install (step 4) adds '1852' and '1902'.
const ERAS = ['1877'];
// Test-only hook: tests may add four-digit eras before this script runs (Playwright addInitScript).
if (Array.isArray(window.__nycEraListForTest)) {
  window.__nycEraListForTest.forEach((era) => {
    if (typeof era === 'string' && /^\d{4}$/.test(era) && !ERAS.includes(era)) {
      ERAS.push(era);
    }
  });
}
ERAS.sort(); // oldest first, whatever order the list is written in
// Show only the range the points of interest come from, never the map year (Stephen, Dec 24 2026). The keys stay as they are.
const ERA_LABEL = { today: 'Today', 1852: '1815 to 1864', 1877: '1865 to 1889', 1902: '1890 to 1913' };
window.__nycEraLabel = (era) => ERA_LABEL[era] || era;

const eraTitleEl = document.querySelector('h1');
let eraSelect = null;
if (eraTitleEl) {
  const eraRow = document.createElement('div');
  eraRow.setAttribute('style', 'display:flex; align-items:center; gap:0.5rem; margin:0.5rem 0 1rem;');
  const eraLabel = document.createElement('label');
  eraLabel.htmlFor = 'era-select';
  eraLabel.textContent = 'Years';
  eraRow.appendChild(eraLabel);

  eraSelect = document.createElement('select');
  eraSelect.id = 'era-select';
  eraSelect.setAttribute('data-testid', 'era-picker');
  ['today', ...ERAS].forEach((era) => {
    const option = document.createElement('option');
    option.value = era;
    option.textContent = window.__nycEraLabel(era);
    eraSelect.appendChild(option);
  });
  eraSelect.value = currentEra;
  eraSelect.addEventListener('change', () => window.__nycSetEra(eraSelect.value));
  eraRow.appendChild(eraSelect);
  eraTitleEl.insertAdjacentElement('afterend', eraRow);
}

window.__nycMap = map;
window.__nycGetEra = () => currentEra;
window.__nycOnEra = (fn) => {
  eraListeners.push(fn);
  return () => {
    const index = eraListeners.indexOf(fn);
    if (index >= 0) {
      eraListeners.splice(index, 1);
    }
  };
};
let eraStarted = false;
window.__nycSetEra = (era) => {
  const nextEra = ERAS.includes(era) ? era : 'today';
  if (eraStarted && nextEra === currentEra) {
    return; // plan 63: picking the same era again does nothing
  }
  eraStarted = true;
  currentEra = nextEra;

  if (eraSelect && eraSelect.value !== currentEra) {
    eraSelect.value = currentEra;
  }

  // The story years have their own layout (site.css): Today's controls are hidden and the map is taller.
  document.body.classList.toggle('story-years', currentEra !== 'today');
  map.invalidateSize({ animate: false });

  erasForMarkers();
  placeButtons();

  eraListeners.forEach((listener) => {
    try {
      listener(currentEra);
    } catch (error) {
      console.error('[era-listener]', error);
    }
  });
};

const buildRoute = (list) => {
  const seen = new Map();
  return [...list]
    .sort((a, b) => {
      const routeA = a.route_id ?? 'zzz';
      const routeB = b.route_id ?? 'zzz';
      if (routeA !== routeB) return routeA.localeCompare(routeB);
      const orderA = typeof a.order === 'number' ? a.order : 999999;
      const orderB = typeof b.order === 'number' ? b.order : 999999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.name ?? '').localeCompare(b.name ?? '');
    })
    .filter((poi) => {
      const block = typeof poi.block === 'string' ? poi.block : '';
      const count = seen.get(block) ?? 0;
      if (count >= CFG_ROUTE.BLOCK_CAP) return false;
      seen.set(block, count + 1);
      return true;
    });
};

const renderRoute = (list) => {
  if (!routeSteps) {
    return;
  }

  routeSteps.innerHTML = '';
  list.forEach((poi) => {
    const li = document.createElement('li');
    li.setAttribute('data-testid', 'route-step');
    li.textContent = poi.name;
    routeSteps.appendChild(li);
  });
};

const erasForMarkers = () => {
  poiMarkers.forEach((marker) => {
    if (currentEra !== 'today') {
      map.removeLayer(marker);
      return;
    }

    if (!map.hasLayer(marker)) {
      marker.addTo(map);
    }
  });
};

function placeButtons() {
  if (!overlay) {
    return;
  }

  overlay.innerHTML = '';

  if (currentEra !== 'today') {
    return;
  }

  pois.forEach((poi) => {
    const point = map.latLngToContainerPoint([poi.coords.lat, poi.coords.lng]);
    const btn = document.createElement('button');
    btn.setAttribute('data-testid', 'poi-marker');
    btn.setAttribute('data-poi-id', poi.id);
    btn.setAttribute('data-id', poi.id);
    btn.setAttribute('aria-label', poi.name);
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    btn.style.cssText = `position:absolute; left:${point.x - 14}px; top:${point.y - 14}px; width:28px; height:28px; border:none; border-radius:50%; background:transparent; pointer-events:auto; cursor:pointer; z-index:651;`;
    btn.addEventListener('click', () => window.location.assign(`/poi/${poi.id}`));
    overlay.appendChild(btn);
  });
}

function render(listData) {
  const list = document.getElementById('poi-list');
  if (!list) {
    return;
  }

  list.innerHTML = '';
  listData.forEach((poi) => {
    const li = document.createElement('li');
    li.setAttribute('data-testid', 'poi-item');
    const a = document.createElement('a');
    a.setAttribute('data-testid', 'poi-link');
    a.href = `/poi/${poi.id}`;
    a.textContent = poi.name;
    li.appendChild(a);
    list.appendChild(li);
  });
}

const poiErrorEl = document.querySelector('[data-testid="poi-error"]');

fetch('/content/poi.v1.json')
  .then((res) => res.json())
  .then((data) => {
    pois = data;
    render(pois);

    poiMarkers = pois.map((poi) => {
      return L.marker([poi.coords.lat, poi.coords.lng]).bindPopup(poi.name);
    });

    erasForMarkers();
    placeButtons();
    ['move', 'zoom', 'resize'].forEach((evt) => map.on(evt, placeButtons));
    renderRoute(buildRoute(pois));

    document.getElementById('search-input')?.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      const filtered = pois.filter((p) => p.name.toLowerCase().includes(q));
      render(filtered);
      renderRoute(buildRoute(filtered));
    });
  })
  .catch((error) => {
    console.error('[poi-fetch]', error);
    if (poiErrorEl) {
      poiErrorEl.textContent = 'Unable to load POIs.';
      poiErrorEl.style.removeProperty('display');
    }
  });

// Loaded in this order (async = false); each one needs the ones before it.
['data-fetch', 'stories', 'curious', 'walk-core', 'walk-route', 'street-norm', 'lookup', 'walk-landmarks', 'walk'].forEach((name) => {
  const script = document.createElement('script');
  script.src = `/js/${name}.js`;
  script.async = false;
  document.body.appendChild(script);
});

window.__nycSetEra(currentEra);
