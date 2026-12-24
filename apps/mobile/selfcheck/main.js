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

function drawMap() {
  // Read the map file piece by piece (byte ranges), the way the real 24 MB file would be read.
  leafletLayer({
    url: new PMTiles('/map-crop.pmtiles'),
    flavor: 'light',
    lang: 'en',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Protomaps',
  }).addTo(map);
}

// Counts the colours actually drawn. A blank or failed map is one flat colour, or none.
function coloursDrawn() {
  const colours = new Set();
  document.querySelectorAll('#map canvas').forEach((canvas) => {
    if (!canvas.width || !canvas.height) return;
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4 * 97) {
      if (data[i + 3] > 0) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    }
  });
  return colours.size;
}

async function checkMap() {
  let colours = 0;
  for (let tries = 0; tries < 40 && colours < 5; tries += 1) {
    await wait(500);
    colours = coloursDrawn();
  }
  report('map', colours >= 5, `${colours} colours drawn`);
}

async function checkRanges() {
  const response = await fetch('/map-crop.pmtiles', { headers: { Range: 'bytes=0-126' } });
  const size = (await response.arrayBuffer()).byteLength;
  report('map-pieces', response.status === 206 && size === 127, `asked for 127 bytes, got ${size} (status ${response.status})`);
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

function checkBrowserLocation() {
  return new Promise((resolve) => {
    const done = (ok, detail) => { report('browser-location', ok, detail, false); resolve(); };
    const timer = setTimeout(() => done(false, 'no answer in 15 seconds'), 15000);
    navigator.geolocation.getCurrentPosition(
      (position) => { clearTimeout(timer); done(true, describe(position)); },
      (error) => { clearTimeout(timer); done(false, error.message); },
      { ...LOCATION_OPTIONS, timeout: 10000 },
    );
  });
}

async function run() {
  if (sessionStorage.getItem('visited-second')) {
    sessionStorage.removeItem('visited-second');
    report('back', true, 'returned from the second page');
  }
  drawMap();
  await checkRanges().catch((error) => report('map-pieces', false, error.message));
  await checkMap();
  await checkLocation();
  checkNoOutsideRequests();
  console.log(`SELFCHECK first-page DONE ${Capacitor.getPlatform()}`);
  await wait(6000); // time for a picture before any browser permission question can cover the page
  await checkBrowserLocation();
  console.log('SELFCHECK all DONE');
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
