import 'leaflet/dist/leaflet.css';
import './main.css';
import L from 'leaflet';
import { PMTiles } from 'pmtiles';
import { leafletLayer } from 'protomaps-leaflet';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Geolocation } from '@capacitor/geolocation';
import { report } from './report.js';

const UNION_SQUARE = [40.7359, -73.9906];
const LOCATION_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const map = L.map('map', { minZoom: 14, maxZoom: 18 }).setView(UNION_SQUARE, 16);
let marker = null;

// Capacitor's App plugin makes Android's back button go to the previous page. Loading it is enough.
void App;

// Loads the map file once, then hands out slices of it. Asking the app for byte ranges works on iPhone,
// but Capacitor 9.2.1 on Android answers with the wrong bytes and most of the map stays blank.
function mapFile(url) {
  const file = fetch(url).then((response) => {
    if (!response.ok) throw new Error(`map file: status ${response.status}`);
    return response.blob();
  });
  return {
    getKey: () => url,
    getBytes: async (offset, length) => ({ data: await (await file).slice(offset, offset + length).arrayBuffer() }),
  };
}

function drawMap() {
  leafletLayer({
    url: new PMTiles(mapFile('/map-crop.pmtiles')),
    flavor: 'light',
    lang: 'en',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Protomaps',
  }).addTo(map);
}

// Splits the visible map into 12 parts and counts those with streets or buildings drawn in them.
// Counting the whole map at once is not enough: it passed with most of the map missing.
const COLUMNS = 4;
const ROWS = 3;
function partsDrawn() {
  const frame = document.getElementById('map').getBoundingClientRect();
  const colours = Array.from({ length: COLUMNS * ROWS }, () => new Set());
  document.querySelectorAll('#map canvas').forEach((canvas) => {
    if (!canvas.width || !canvas.height) return;
    const box = canvas.getBoundingClientRect();
    const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < canvas.height; y += 5) {
      for (let x = 0; x < canvas.width; x += 5) {
        const column = Math.floor(((box.left + (x / canvas.width) * box.width - frame.left) / frame.width) * COLUMNS);
        const row = Math.floor(((box.top + (y / canvas.height) * box.height - frame.top) / frame.height) * ROWS);
        const i = (y * canvas.width + x) * 4;
        if (column >= 0 && column < COLUMNS && row >= 0 && row < ROWS && data[i + 3] > 0) {
          colours[row * COLUMNS + column].add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
        }
      }
    }
  });
  return colours.filter((set) => set.size >= 5).length;
}

async function checkMap() {
  const all = COLUMNS * ROWS;
  let parts = 0;
  for (let tries = 0; tries < 40 && parts < all; tries += 1) {
    await wait(500);
    parts = partsDrawn();
  }
  report('map', parts === all, `${parts} of ${all} parts drawn`);
}

function checkNoOutsideRequests() {
  const outside = performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name))
    .filter((url) => url.host !== window.location.host && url.protocol.startsWith('http'));
  report('no-outside-requests', outside.length === 0, `${outside.length} outside requests`);
}

function describe(position) {
  const { latitude, longitude, accuracy } = position.coords;
  return `${latitude.toFixed(4)},${longitude.toFixed(4)} within ${Math.round(accuracy)} m`;
}

async function checkLocation() {
  try {
    const position = await Geolocation.getCurrentPosition(LOCATION_OPTIONS);
    const point = [position.coords.latitude, position.coords.longitude];
    if (marker) marker.remove();
    marker = L.circleMarker(point, { radius: 9, color: '#b5651d' }).addTo(map);
    report('location', true, describe(position));
  } catch (error) {
    report('location', false, error?.message || String(error));
  }
}

async function run() {
  if (sessionStorage.getItem('visited-second')) {
    sessionStorage.removeItem('visited-second');
    report('back', true, 'returned from the second page');
  }
  drawMap();
  await checkMap();
  await checkLocation();
  checkNoOutsideRequests();
  console.log(`SELFCHECK first-page DONE ${Capacitor.getPlatform()}`);
  await wait(30000); // time for a picture; GitHub's Mac can be slow
  // Nobody can tap on GitHub's pretend iPhone, so there the page follows its own link.
  if (Capacitor.getPlatform() === 'ios' && !sessionStorage.getItem('followed-link')) {
    sessionStorage.setItem('followed-link', '1');
    document.getElementById('second').click();
  }
}

document.getElementById('retry').addEventListener('click', checkLocation);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) report('back', true, 'returned from the second page');
});
run();
