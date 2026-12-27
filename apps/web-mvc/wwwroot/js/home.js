const map = L.map('map').setView([40.7359, -73.9911], 15);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '© OpenStreetMap contributors'
}).addTo(map);

const CFG_ROUTE = { BLOCK_CAP: 3 };

let pois = [];
let poiMarkers = [];
const overlay = document.getElementById('poi-overlay');
const routeSteps = document.getElementById('route-steps');

// The page opens on every point of interest. Today (sample places, with the older controls) has its own address, /?today,
// and the older share links still open it.
const TODAY = ['today', 'from', 'to', 'gfrom', 'gto', 'gfl', 'gtl'].some((key) => new URLSearchParams(window.location.search).has(key));
window.__nycMap = map;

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

function placeButtons() {
  if (!overlay) {
    return;
  }

  overlay.innerHTML = '';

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

function startToday() {
  const note = document.createElement('p');
  note.className = 'site-note';
  note.setAttribute('data-testid', 'today-note');
  note.append('Sample places, for trying things out. ');
  note.appendChild(siteLink('/', 'Back to the points of interest'));
  document.querySelector('h1').insertAdjacentElement('afterend', note);

  fetch('/content/poi.v1.json')
    .then((res) => res.json())
    .then((data) => {
      pois = data;
      render(pois);

      poiMarkers = pois.map((poi) => {
        return L.marker([poi.coords.lat, poi.coords.lng]).bindPopup(poi.name).addTo(map);
      });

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
}

function startPoints() {
  document.body.classList.add('all-points'); // site.css: Today's controls step aside and the map is taller
  map.setView(map.getCenter(), 14, { animate: false });
  map.invalidateSize({ animate: false });
  const note = document.createElement('p');
  note.className = 'site-note';
  note.appendChild(siteLink('/?today', 'Test page with sample places'));
  document.body.appendChild(note);
  // Loaded in this order (async = false); each one needs the ones before it.
  ['data-fetch', 'walk-filter', 'curious', 'stories', 'walk-core', 'walk-route', 'street-norm', 'lookup', 'walk-landmarks', 'filter-panel', 'walk'].forEach((name) => {
    const script = document.createElement('script');
    script.src = `/js/${name}.js`;
    script.async = false;
    document.body.appendChild(script);
  });
}

function siteLink(href, text) {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = text;
  return link;
}

if (TODAY) {
  startToday();
} else {
  startPoints();
}
