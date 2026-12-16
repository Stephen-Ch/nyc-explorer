// Plan 69 proof check: P1, P2, P2b, P2c, P3, P6 (see tools/3d-check/PLAN.md).
// Plan 70 adds F1, F2, F3, F5, F6 (see tools/3d-check/PLAN-70.md); F4 = all plan 69 proofs still pass.
// Plan 71 adds K1, K2, K3, K5 and changes F3 per K4 (see tools/3d-check/PLAN-71.md); K7 = everything above still passes.
// Plan 72 replaces F6's frame-gap median with drawing time (see tools/3d-check/PLAN-72.md).
// Plan 73 adds H2, H3, H4, T1 (PLAN-73.md). Plan 74 adds D1-D5 and updates H4's About sentences (PLAN-74.md; values pinned from front74.csv).
// Plan 75 adds L1-L3 (the Church of the Puritans) and changes P2, H2, H4 for it (PLAN-75.md; values pinned from landmarks75.csv).
// Run from the repo root:  node tools/3d-check/check.mjs
// Serves apps/web-mvc/wwwroot with python3 http.server on 127.0.0.1 and drives
// /usr/bin/google-chrome through playwright-core. Exit code 0 only if every proof passes.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const WWW = join(ROOT, 'apps', 'web-mvc', 'wwwroot');
const PAGE_FILE = join(WWW, '3d', 'union-square-1854.html');
const JSON_FILE = join(WWW, '3d', 'union-square-1854.json');
const SHOT_FILE = join(HERE, 'screenshot.png');
const PORT = 8000 + Math.floor(Math.random() * 900);
const BASE = `http://127.0.0.1:${PORT}`;
const PAGE_PATH = '/3d/union-square-1854.html';
const JSON_PATH = '/3d/union-square-1854.json';
const THREE_PATH = '/3d/three.module.min.js';
const ALLOWED_PATHS = new Set([PAGE_PATH, JSON_PATH, THREE_PATH]);

// Pinned in PLAN.md
const CLIP_SHA = 'cb88ff9c3a8f7ccc85b37669a2bd2961ca82d13c6bc3dae465c21ef4ff3b74f9';
const CLIP_COUNT = 610;
const CARD_IDS = [51398609, 51398627, 51400003];
const PLACE_IDS = { NW: 51400311, NE: 51401783, SW: 51462761, SE: 51403127, MID: 51402625 };
const LON0 = -73.9905, LAT0 = 40.7355;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KZ = 110540;
const toX = (lon) => (lon - LON0) * KX;          // metres east
const toZ = (lat) => -(lat - LAT0) * KZ;         // metres south
const WALK_START = { x: toX(-73.99075), z: toZ(40.7353) };
// Material colours the page must use for roofs (unlit), checked with tolerance 30 per channel.
const BRICK = [156, 74, 50];
const WOOD = [217, 183, 126];
const TOL = 30;
// ---- Plan 70 (tools/3d-check/PLAN-70.md) ----
const OVAL = { cx: 10, cn: 40, a: 55, b: 114, rotDeg: 25 };   // x east, n north (= -z); a across, b along; long axis 25 deg east of north
const F2_CAM = { x: 35, z: 107.5, bearing: 192.5 };             // bearing: degrees clockwise from north
const F2_WOOD = 51424327, F2_BRICK = 51423569;
// On-screen colours, measured in the pinned F2 view (see RUN-NOTES-70.md); tolerance TOL per channel.
const PANE_SCREEN = [18, 23, 27];
const BRICK_WALL_SCREEN = [95, 48, 32];
const WOOD_WALL_SCREEN = [118, 98, 66];
const STORES = 'with stores under';
// ---- Plan 71 (tools/3d-check/PLAN-71.md): pinned park rows, built here with the check's own code ----
const RAD = OVAL.rotDeg * Math.PI / 180;
function ovalPt(t, inset = 0) {          // same meaning as the page's ovalPoint: t = 0 across-axis end, pi/2 north end
  const u = (OVAL.a - inset) * Math.cos(t), v = (OVAL.b - inset) * Math.sin(t);
  const dx = u * Math.cos(RAD) + v * Math.sin(RAD), dn = -u * Math.sin(RAD) + v * Math.cos(RAD);
  return [OVAL.cx + dx, -(OVAL.cn + dn)];
}
const uvToXZ = (u, v) => [OVAL.cx + u * Math.cos(RAD) + v * Math.sin(RAD), -(OVAL.cn - u * Math.sin(RAD) + v * Math.cos(RAD))];
const xzToUV = (x, z) => { const dx = x - OVAL.cx, dn = -z - OVAL.cn; return [dx * Math.cos(RAD) - dn * Math.sin(RAD), dx * Math.sin(RAD) + dn * Math.cos(RAD)]; };
const GATES = [0, 1, 2, 3].map((q) => ovalPt(q * Math.PI / 2));
function arcRow(inset) {                 // every 8 m of arc, first point 4 m past each axis end, quarter by quarter
  const out = [], N = 4000;
  for (let q = 0; q < 4; q++) {
    const t0 = q * Math.PI / 2; let run = 0, next = 4, prev = ovalPt(t0, inset);
    for (let i = 1; i <= N; i++) { const p = ovalPt(t0 + i / N * Math.PI / 2, inset); run += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p; if (run >= next) { out.push(p); next += 8; } }
  }
  return out;
}
function walkRows() {                    // both sides of each walk, 3 m off its centre line, every 8 m from 26 m out
  const out = [];
  for (const [sgn, along] of [[1, true], [-1, true], [1, false], [-1, false]]) {
    const lim = along ? OVAL.b - 13 : OVAL.a - 17;
    for (let s = 26; s <= lim + 1e-9; s += 8) for (const off of [-3, 3]) out.push(along ? uvToXZ(off, sgn * s) : uvToXZ(sgn * s, off));
  }
  return out;
}
const onWalkUV = (u, v) => (Math.abs(u) < 1.5 && Math.abs(v) >= 15 && Math.abs(v) <= OVAL.b) || (Math.abs(v) < 1.5 && Math.abs(u) >= 15 && Math.abs(u) <= OVAL.a);
const onRingUV = (u, v) => (u / (OVAL.a - 3)) ** 2 + (v / (OVAL.b - 3)) ** 2 <= 1 && (u / (OVAL.a - 6)) ** 2 + (v / (OVAL.b - 6)) ** 2 >= 1;
const OPEN_R = 25, JET_MIN_TOP = 10;
// ---- Plan 73 (tools/3d-check/PLAN-73.md): house heights and fronts, pinned here from the plan, not read from the page ----
const PROFILE73 = {   // height m, card height sentence, T1 sample row (m above ground, in a window storey above any shop band)
  'A':      { h: 15.5, sent: '4 storeys over a raised basement, about 15.5 m', row: 6.8, rows: [3.3, 6.8, 10.3, 13.8] },
  'A-shop': { h: 15.5, sent: 'a shop front and sign band, then 3 storeys, about 15.5 m', row: 6.8, rows: [6.8, 10.3, 13.8] },
  'B':      { h: 14.0, sent: '3 storeys and an attic over a raised basement, about 14.0 m', row: 6.8, rows: [3.3, 6.8, 10.3] },
  'B0':     { h: 12.0, sent: '3 storeys over a raised basement, about 12.0 m', row: 6.8, rows: [3.3, 6.8, 10.3] },
  'C':      { h: 14.0, sent: '4 storeys, no basement, about 14.0 m', row: 5.3, rows: [5.3, 8.8, 12.3] },
  'E':      { h: 17.5, sent: '5 storeys with a shop front on the ground floor, about 17.5 m', row: 5.3, rows: [5.3, 8.8, 12.3, 15.8] },
};
const TWO = 'Two sources', BEST = 'Best reading', ONE = 'One source';
const ROWP = 'Row prints (Bachmann, Bornet)';
const WEST = 'Ad for No. 3 and Daytonian on No. 35 say 3 storeys and attic; row prints and the later atlas (No. 27) say 4';
const UNNUM = 'As the row (ad for No. 3, Daytonian on No. 35); the later atlas shows No. 27 at 4 storeys. Number not in the atlas (likely 25, 27 or 29)';
const SALE = "Courier Dec 8 1851 sheriff's sale (3 storeys and attic; bow fronts not drawn); row prints show 4 storeys";
const E3648 = 'Ads for Nos. 40, 44 and 48 say 3 storeys; later atlas (Nos. 36-42) and row prints show 4';
const NORTH = 'Smillie 1849 shows a mix of 3 and 4 storeys on this side';
const TERRACE = 'Row prints (Bachmann, Bornet: a uniform terrace, 4 storeys over a basement)';
const DAYW = 'Daytonian (4 storeys); Wikipedia ("three- and four-story"). No-basement is a guess';
// [id, profile, colour, label, source line]
const HOUSES73 = [
  [51402641, 'A', 'brick', BEST, 'Row prints (Bachmann, Bornet); ads for Nos. 6, 8 and 12'],
  [51402639, 'A', 'brick', BEST, 'Later atlas shows 4 storeys; row prints (Bachmann, Bornet)'],
  [51402637, 'A', 'brick', TWO, 'Courier 1855 auction (4 storeys, store under); later atlas shows 4 storeys. Brick or brownstone disputed (Courier 1854); the store is not drawn'],
  [51402635, 'A-shop', 'brick', BEST, 'Courier 1847 (4 storeys, marble basement); row prints (Bachmann, Bornet). Brick: NYT and Courier 1861. The later atlas lot was no longer a home, so it is not counted'],
  [51402633, 'A', 'brick', BEST, 'Courier 1851 ad for a house 4 doors above 14th St (4 storeys, basement and attic; attic not drawn); row prints (Bachmann, Bornet)'],
  [51402631, 'A', 'brick', BEST, 'One ad (Courier 1855, reprinted in the Express 1856-57); row prints (Bachmann, Bornet)'],
  [51402629, 'B', 'brick', BEST, SALE],
  [51402625, 'B', 'brick', BEST, SALE],
  [51402623, 'B', 'brick', BEST, "Courier Dec 8 1851 sheriff's sale (SE corner of 15th St, 3 storeys and attic); row prints show 4 storeys"],
  [51402607, 'A', 'brick', BEST, ROWP], [51402605, 'A', 'brick', BEST, ROWP], [51402601, 'A', 'brick', BEST, ROWP],
  [51402599, 'A', 'brick', BEST, ROWP], [51402597, 'A', 'brick', BEST, ROWP], [51402593, 'A', 'brick', BEST, ROWP],
  [51402603, 'A', 'brick', TWO, 'Ruggles house 1839 (Wikipedia); later atlas shows 4 storeys'],
  [51402595, 'A', 'brick', TWO, 'Tighe house (NYT 1888 via Daytonian, brick); later atlas shows 4 storeys'],
  [51402581, 'B', 'brick', BEST, E3648], [51402579, 'B', 'brick', BEST, E3648], [51402575, 'B', 'brick', BEST, E3648], [51402569, 'B', 'brick', BEST, E3648],
  [51402577, 'B', 'brick', BEST, 'Courier 1858 (3 storeys and attic, basement); later atlas shows 4 storeys'],
  [51402571, 'B', 'brick', BEST, 'Courier 1847 (3 storeys); later atlas shows it higher'],
  [51402567, 'B', 'brick', BEST, 'Courier 1847-48 (3 storeys, OCR text only); row prints (Bachmann, Bornet) show 4'],
  [51400015, 'B', 'brick', BEST, WEST], [51399985, 'B', 'brick', BEST, WEST], [51399991, 'B', 'brick', BEST, WEST], [51399971, 'B', 'brick', BEST, WEST],
  [51399969, 'B', 'brick', BEST, WEST], [51399961, 'B', 'brick', BEST, WEST], [51399959, 'B', 'brick', BEST, WEST],
  [51399957, 'B', 'brown', BEST, WEST + '. Brownstone front: one source, Courier 1851 ("new free stone house")'],
  [51400013, 'B', 'brick', BEST, 'NYT 1862 ad (3 storeys, high basement, attics); Daytonian on No. 35 says the same; row prints and the later atlas (No. 27) say 4'],
  [51399965, 'B', 'brick', BEST, 'Daytonian (three and a half storeys over an English basement); later atlas shows 4 storeys'],
  [51399993, 'B', 'brick', BEST, UNNUM], [51399995, 'B', 'brick', BEST, UNNUM], [51399997, 'B', 'brick', BEST, UNNUM],
  [51399987, 'B0', 'brick', ONE, 'Smillie 1849 (a lower corner house). Number not in the atlas'],
  [51400007, 'A', 'brick', TWO, 'Smillie 1849; Bornet. Attic in one print, not drawn'],
  [51400005, 'A', 'brick', TWO, 'Smillie 1849; Bornet. Attic in one print, not drawn'],
  [51398835, 'B', 'brick', ONE, NORTH], [51398837, 'B', 'brick', ONE, NORTH], [51398839, 'B', 'brick', ONE, NORTH],
  [51398841, 'A', 'brick', ONE, 'Hayward 1856 (brick, 4 storeys over a basement)'],
  [51398833, 'A-shop', 'brown', TWO, 'Hayward 1856; LoC stereograph c. 1860 (Moffat house, brownstone, 4 storeys over a basement). The atlas says stores under'],
  [51398831, 'E', 'cream', TWO, 'Hayward 1856; Clapp & Joslin ad 1856. Cream value a guess'],
  [51406905, 'A', 'brick', BEST, TERRACE], [51416441, 'A', 'brick', BEST, TERRACE], [51406901, 'A', 'brick', BEST, TERRACE], [51406903, 'A', 'brick', BEST, TERRACE],
  [51406917, 'A', 'brick', BEST, TERRACE], [51416417, 'A', 'brick', BEST, TERRACE], [51416421, 'A', 'brick', BEST, TERRACE], [51416423, 'A', 'brick', BEST, TERRACE],
  [51398611, 'C', 'brick', BEST, DAYW], [51398615, 'C', 'brick', BEST, DAYW], [51398617, 'C', 'brick', BEST, DAYW],
  [51398619, 'C', 'brick', ONE, 'Daytonian (4 storeys). No-basement is a guess'],
];
const H73 = new Map(HOUSES73.map(([id, profile, colour, label, src]) => [id, { profile, colour, label, src }]));
const H3_PINNED = [51399987, 51399993, 51399995, 51399997, 51398831, 51398833, 51398835, 51398837, 51398839, 51398841,
  51406905, 51416441, 51406901, 51406903, 51406917, 51416417, 51416421, 51416423];
const H3_BROADWAY = ['1', '3', '5', '7', '19', '23', '31', '33', '35', '37', '39', '41', '862', '864', '866', '868'];
const matName73 = (h) => `wall:house-${h.profile.replace('-shop', '')}${h.colour === 'brick' ? '' : '-' + h.colour}:${/shop|^E$/.test(h.profile) ? 'shop' : 'plain'}`;
const OLD_HEIGHT = (m) => (m === 'brick' || m === 'brick or stone' ? 10.5 : 7);
const TEX_W_M = 7.8, PANE73 = [40, 48, 56], TOL73 = 12, GAP73 = 0.3;
// Review fold: wall base colours, read in a strip between windows (2.4 to 3.0 m) over the T1 sample storey; at least half its pixels within TOL73.
const WALL73 = { brick: [168, 90, 64], brown: [122, 86, 68], cream: [228, 216, 188] };
const ABOUT73 = [
  'Heights are estimated: the atlas has no height or storey field. The 58 listed houses, those facing the square plus Broadway 862 to 868, take their heights from prints, newspaper ads and later atlases; each of their cards names its sources and says how sure it is (Two sources, Best reading or One source). Their sizes use guessed measures: 3.5 m a storey, 1.5 m a raised basement, 2.0 m an attic. Every other building is a guess by material: brick or stone 3 storeys, wood or framed 2, unknown 2, at 3.5 m per storey.',
  "Facades of those 58 houses follow their sources: storeys, raised basement, attic, shop front, about 3 shuttered windows per 7.8 m of wall, and brick, brownstone or cream walls; the window spacing, basement doors and exact colours are guesses. Every other facade is a generic pattern chosen by the atlas's material and 'with stores under' fields. All these facades, the 58 included, are not drawings of the real buildings.",
  // plan 74
  "Stoops, doors and cornices follow the general look of the Bornet, Bachmann and Hayward prints; their sizes and positions, and each house's tint, are guesses.",
];
// ---- Plan 74 (tools/3d-check/PLAN-74.md): pinned from tools/3d-check/front74.csv (step 0a), not read from the page ----
// id: [street direction, row order, front-zone edges (ring vertex index), window runs [edges left to right, m], door [run edges, window] or null]
const PIN74 = {
  51398611: [-165, 0, [2], [[[2], 3]], [[2], 1]],
  51398615: [-165, 1, [1], [[[1], 3]], [[1], 1]],
  51398617: [-165, 2, [2], [[[2], 3]], [[2], 1]],
  51398619: [-165, 3, [2], [[[2], 3]], [[2], 1]],
  51402625: [-151, 7, [0, 2, 3, 4], [[[2, 3, 4], 1], [[0], 1]], [[0], 0]],
  51402623: [-151, 8, [4, 5, 7], [[[7], 2]], [[7], 0]],
  51402607: [-151, 9, [0, 1, 2, 3, 4], [[[0, 1, 2], 3], [[3, 4], 1]], [[0, 1, 2], 2]],
  51402605: [-151, 10, [1, 6], [[[1], 1], [[6], 1]], [[6], 0]],
  51402603: [-151, 11, [0, 2, 3, 4], [[[2, 3, 4], 1], [[0], 2]], [[0], 0]],
  51402601: [-151, 12, [0, 2, 3, 4], [[[2, 3, 4], 2], [[0], 1]], [[0], 0]],
  51402599: [-151, 13, [0, 2, 3, 4], [[[2, 3, 4], 3]], [[2, 3, 4], 2]],
  51402597: [-151, 14, [0, 2, 3, 4], [[[2, 3, 4], 3]], [[2, 3, 4], 0]],
  51402595: [-151, 15, [0, 1, 2, 3, 4], [[[2, 3, 4], 2]], [[2, 3, 4], 1]],
  51402593: [-151, 16, [4, 6, 8], [[[6], 1], [[8], 1]], [[8], 0]],
  51402581: [-151, 17, [0], [[[0], 3]], [[0], 2]],
  51402579: [-151, 18, [2], [[[2], 3]], [[2], 0]],
  51402577: [-151, 19, [2], [[[2], 3]], [[2], 2]],
  51402575: [-151, 20, [3], [[[3], 3]], [[3], 0]],
  51402571: [-151, 21, [3], [[[3], 3]], [[3], 2]],
  51402569: [-151, 22, [3], [[[3], 3]], [[3], 0]],
  51402567: [-151, 23, [2], [[[2], 3]], [[2], 2]],
  51402641: [173.4, 0, [0], [[[0], 3]], [[0], 0]],
  51402639: [173.4, 1, [1], [[[1], 3]], [[1], 2]],
  51402637: [173.4, 2, [1], [[[1], 3]], [[1], 0]],
  51402635: [173.4, 3, [0], [[[0], 3]], null],
  51402633: [173.4, 4, [0], [[[0], 3]], [[0], 0]],
  51402631: [173.4, 5, [3], [[[3], 3]], [[3], 2]],
  51402629: [173.4, 6, [0], [[[0], 6]], [[0], 0]],
  51398835: [118.4, 0, [1, 3, 5], [[[1], 2], [[3], 1], [[5], 2]], [[1], 0]],
  51398837: [118.4, 1, [2, 4, 5, 7, 9], [[[9], 1]], [[9], 0]],
  51398839: [118.4, 2, [3], [[[3], 3]], [[3], 2]],
  51398841: [118.4, 3, [1], [[[1], 5]], [[1], 0]],
  51398833: [118.4, 4, [1], [[[1], 3]], null],
  51398831: [118.4, 5, [4], [[[4], 6]], null],
  51416441: [-61.2, 0, [3], [[[3], 3]], [[3], 0]],
  51406901: [-61.2, 1, [2], [[[2], 3]], [[2], 2]],
  51406905: [-61.2, 2, [6], [[[6], 3]], [[6], 0]],
  51406903: [-61.2, 3, [7], [[[7], 5]], [[7], 4]],
  51406917: [-61.2, 4, [3], [[[3], 4]], [[3], 0]],
  51416417: [-61.2, 5, [3], [[[3], 3]], [[3], 2]],
  51416421: [-61.2, 6, [4], [[[4], 3]], [[4], 0]],
  51416423: [-61.2, 7, [4], [[[4], 3]], [[4], 2]],
  51400015: [29.1, 0, [2], [[[2], 3]], [[2], 2]],
  51400013: [29.1, 1, [1], [[[1], 3]], [[1], 0]],
  51400007: [29.1, 2, [1], [[[1], 4]], [[1], 3]],
  51400005: [29.1, 3, [2], [[[2], 4]], [[2], 0]],
  51399987: [29.1, 4, [1], [[[1], 3]], [[1], 2]],
  51399985: [29.1, 5, [1], [[[1], 3]], [[1], 0]],
  51399991: [29.1, 6, [2], [[[2], 5]], [[2], 4]],
  51399993: [29.1, 7, [2], [[[2], 4]], [[2], 0]],
  51399995: [29.1, 8, [1], [[[1], 4]], [[1], 3]],
  51399997: [29.1, 9, [2], [[[2], 4]], [[2], 0]],
  51399971: [29.1, 10, [2], [[[2], 4]], [[2], 3]],
  51399969: [29.1, 11, [1], [[[1], 4]], [[1], 0]],
  51399965: [29.1, 12, [1], [[[1], 4]], [[1], 3]],
  51399961: [29.1, 13, [4], [[[4], 4]], [[4], 0]],
  51399959: [29.1, 14, [1], [[[1], 3]], [[1], 2]],
  51399957: [29.1, 15, [3], [[[3], 4]], [[3], 0]],
};
function ovalRadialOff(x, z) {          // signed distance along the ray from the oval centre (m): + outside
  const n = -z; const dx = x - OVAL.cx, dn = n - OVAL.cn; const t = OVAL.rotDeg * Math.PI / 180;
  const u = dx * Math.cos(t) - dn * Math.sin(t);   // across
  const v = dx * Math.sin(t) + dn * Math.cos(t);   // along
  const r = Math.hypot(u, v); if (r === 0) return -Math.min(OVAL.a, OVAL.b);
  const re = 1 / Math.sqrt((u / r / OVAL.a) ** 2 + (v / r / OVAL.b) ** 2);
  return r - re;
}
const outlinesXZ = () => feats.map((f) => f.geometry.coordinates[0].map(([lo, la]) => [toX(lo), toZ(la)]));
function inPoly(x, z, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function distToSeg(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz; if (L2 === 0) return Math.hypot(px - ax, pz - az);   // zero-length (vertical) edge
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2));
  return Math.hypot(px - ax - t * vx, pz - az - t * vz);
}

// ---- Plan 75 (plans/plan-75 draft 9; values pinned from tools/3d-check/landmarks75.csv, step 0): the Church of the Puritans ----
const CH = {
  id: 51400003,
  ring: { back: 25, edgeA: 28, edgeB: 29, rear0: 0, rear1: 1, crossS: 21, crossN: 23, pinFront: [24, 29] }, depth: 7.0,
  h: { southEave: 20.6, spireApex: 25.55, gablePeak: 18.47, gableEave: 14.6, naveRidge: 18.47, naveEave: 14.6, northTop: 26.79, pinnacleTop: 27.04 },
  rose: { u: 0.5, h: 11.82 }, door: { u: 0.5, h: 1.8 },
  focusY: 50,
  sentence: 'Shape from the 1849 Smillie print and an 1858-65 photo; heights estimated',
  csv: join(HERE, 'landmarks75.csv'),
};
CH.top = Math.max(CH.h.spireApex, CH.h.pinnacleTop);   // H2: the church's highest point (no finial). Measured: the north tower pinnacles stand above the spire apex.
const CH_CSV_KEYS = { southEave: 'south_tower_eave', spireApex: 'spire_apex', gablePeak: 'gable_peak', gableEave: 'gable_eave', naveRidge: 'nave_ridge', naveEave: 'nave_eave', northTop: 'north_tower_top', pinnacleTop: 'north_pinnacle_top' };
// Half-plane clip (keep n.(p - a) >= 0). A ring vertex lying on the line is kept only where the ring enters or leaves (a neighbour strictly inside).
function clipHalf(poly, a, n) {
  const side = (p) => n[0] * (p[0] - a[0]) + n[1] * (p[1] - a[1]), E = 1e-9, out = [];
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length], O = poly[(i - 1 + poly.length) % poly.length];
    const dp = side(P), dq = side(Q);
    if (dp > E) out.push(P); else if (Math.abs(dp) <= E && (side(O) > E || dq > E)) out.push(P);
    if ((dp > E && dq < -E) || (dp < -E && dq > E)) { const t = dp / (dp - dq); out.push([P[0] + t * (Q[0] - P[0]), P[1] + t * (Q[1] - P[1])]); }
  }
  const o = []; for (const p of out) if (!o.length || Math.hypot(p[0] - o[o.length - 1][0], p[1] - o[o.length - 1][1]) > 1e-6) o.push(p);
  if (o.length > 1 && Math.hypot(o[0][0] - o[o.length - 1][0], o[0][1] - o[o.length - 1][1]) < 1e-6) o.pop();
  return o;
}
const polyArea = (p) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
function churchPieces() {               // the check's own pieces, from the json and the pinned ring indexes
  const R = byId.get(CH.id).geometry.coordinates[0].slice(0, -1).map(([lo, la]) => [toX(lo), toZ(la)]);
  const A = R[CH.ring.edgeA], B = R[CH.ring.edgeB], L = Math.hypot(B[0] - A[0], B[1] - A[1]), u = [(B[0] - A[0]) / L, (B[1] - A[1]) / L];
  let nb = [-u[1], u[0]];
  const rm = [(R[CH.ring.rear0][0] + R[CH.ring.rear1][0]) / 2, (R[CH.ring.rear0][1] + R[CH.ring.rear1][1]) / 2], V = R[CH.ring.back];
  if (nb[0] * (rm[0] - V[0]) + nb[1] * (rm[1] - V[1]) < 0) nb = [-nb[0], -nb[1]];
  const cut = [V[0] + CH.depth * nb[0], V[1] + CH.depth * nb[1]], neg = (v) => [-v[0], -v[1]];
  const front = clipHalf(R, cut, neg(nb)), nave = clipHalf(R, cut, nb);
  const south = clipHalf(front, R[CH.ring.crossS], neg(u)), rest = clipHalf(front, R[CH.ring.crossS], u);
  const gable = clipHalf(rest, R[CH.ring.crossN], neg(u)), north = clipHalf(rest, R[CH.ring.crossN], u);
  return { R, u, nb, cut, pieces: { nave, south, gable, north } };
}
function polyHealth(p) {                // simple polygon, no zero-length edge, no turn sharper than 150 degrees
  let minEdge = Infinity, worst = 0, crossings = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
    const v1 = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    minEdge = Math.min(minEdge, Math.hypot(...v2));
    worst = Math.max(worst, Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1])) * 180 / Math.PI);
  }
  const X = (a, b, c, d) => { const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; };
  for (let i = 0; i < p.length; i++) for (let k = i + 2; k < p.length; k++) { if (i === 0 && k === p.length - 1) continue; if (X(p[i], p[(i + 1) % p.length], p[k], p[(k + 1) % p.length])) crossings++; }
  return { minEdge, worst, crossings, ok: minEdge > 0.01 && worst <= 150 && crossings === 0 };
}

const results = {};   // proof -> { status: 'passed'|'failed'|'not run', detail }
const set = (k, ok, detail) => { results[k] = { status: ok ? 'passed' : 'failed', detail }; };
for (const k of ['P1', 'P2', 'P2b', 'P2c', 'P3', 'P6', 'F1', 'F2', 'F3', 'F5', 'F6', 'K1', 'K2', 'K3', 'K5', 'H2', 'H3', 'H4', 'T1', 'D1', 'D2', 'D3', 'D4', 'D5', 'L1', 'L2', 'L3']) results[k] = { status: 'not run', detail: '' };

function finish(code) {
  console.log('\n=== RESULTS ===');
  for (const [k, v] of Object.entries(results)) console.log(`${k}: ${v.status.toUpperCase()}  ${v.detail}`);
  const allPass = Object.values(results).every((v) => v.status === 'passed');
  writeFileSync(join(tmpdir(), 'plan69-check-results.json'), JSON.stringify(results, null, 2));
  process.exit(code ?? (allPass ? 0 : 1));
}

// ---------- P1: data is the real clip ----------
const jsonBytes = readFileSync(JSON_FILE);
const sha = createHash('sha256').update(jsonBytes).digest('hex');
const clip = JSON.parse(jsonBytes.toString('utf8'));
const feats = clip.features || [];
set('P1', sha === CLIP_SHA && feats.length === CLIP_COUNT, `sha256 ${sha === CLIP_SHA ? 'matches' : 'MISMATCH ' + sha}; features ${feats.length}`);
const byId = new Map(feats.map((f) => [f.properties.id, f]));

// ---------- P6 (code part): no HTML injection sinks, no storage ----------
if (!existsSync(PAGE_FILE)) {
  set('P6', false, 'page file missing');
  for (const k of ['P2', 'P2b', 'P2c', 'P3', 'F1', 'F2', 'F3', 'F5', 'F6', 'K1', 'K2', 'K3', 'K5', 'H2', 'H3', 'H4', 'T1', 'D1', 'D2', 'D3', 'D4', 'D5', 'L1', 'L2', 'L3']) results[k] = { status: 'failed', detail: 'page file missing' };
  finish(1);
}
const pageSrc = readFileSync(PAGE_FILE, 'utf8');
const sinks = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'localStorage', 'sessionStorage', 'document.cookie', 'indexedDB', 'WebSocket', 'EventSource', 'sendBeacon', 'http'];
const foundSinks = sinks.filter((s) => pageSrc.includes(s));
const p6code = foundSinks.length === 0;
let p6detail = p6code ? 'no innerHTML/outerHTML/insertAdjacentHTML/document.write/storage/cookie/WebSocket/EventSource/sendBeacon/http in page' : 'found: ' + foundSinks.join(', ');

// ---------- server ----------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: WWW, stdio: 'ignore' });
process.on('exit', () => { try { server.kill(); } catch {} });
async function waitServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + JSON_PATH, { method: 'HEAD' }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

const pass = [];
function assert(cond, msg, bag) { (bag || pass).push((cond ? 'ok   ' : 'FAIL ') + msg); return cond; }

async function main() {
  await waitServer();
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome', headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const requests = [];
  const responses = new Map();
  const consoleBad = [];
  ctx.on('request', (r) => requests.push(r.url()));
  ctx.on('response', (r) => responses.set(new URL(r.url()).pathname, { status: r.status(), type: r.headers()['content-type'] || '' }));

  async function open(query) {
    const page = await ctx.newPage();
    page.on('console', (m) => {
      const t = m.type(); const txt = m.text();
      if (t !== 'error' && t !== 'warning') return;
      if (/favicon/i.test(txt) && /404/.test(txt)) return;
      if (/GPU stall/i.test(txt)) return;
      consoleBad.push(`${t}: ${txt}`);
    });
    page.on('pageerror', (e) => consoleBad.push('pageerror: ' + e.message));
    await page.goto(BASE + PAGE_PATH + query, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__scene3d && window.__scene3d.ready === true, null, { timeout: 30000 });
    await page.waitForTimeout(500);
    return page;
  }

  // Mesh census done by the check itself (not a number the page reports).
  const census = (page) => page.evaluate(() => {
    const out = [];
    window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true) out.push(o.userData.id); });
    return out;
  });
  // World bounding box (x, z) of a building mesh, from its vertices and matrixWorld.
  const worldBox = (page, id) => page.evaluate((id) => {
    let m = null;
    window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true && o.userData.id === id) m = o; });
    if (!m) return null;
    m.updateMatrixWorld(true);
    const e = m.matrixWorld.elements; const p = m.geometry.attributes.position;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const wx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
    }
    return { x0, x1, z0, z1 };
  }, id);
  const hideAllButCanvas = (page) => page.evaluate(() => {
    for (const el of document.body.querySelectorAll('*')) {
      if (el.tagName === 'CANVAS' || el.querySelector('canvas')) continue;
      el.style.visibility = 'hidden';
    }
  });
  const canvasShot = async (page) => (await page.locator('canvas').first().screenshot()).toString('base64');

  // Decode PNGs in a blank page (data URLs only, no network).
  const blank = await ctx.newPage();
  const analyse = (b64, brick, wood, tol) => blank.evaluate(async ({ b64, brick, wood, tol }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let nb = 0, nw = 0; const n = c.width * c.height;
    const near = (i, k) => Math.abs(d[i] - k[0]) <= tol && Math.abs(d[i + 1] - k[1]) <= tol && Math.abs(d[i + 2] - k[2]) <= tol;
    for (let i = 0; i < d.length; i += 4) { if (near(i, brick)) nb++; else if (near(i, wood)) nw++; }
    return { brick: nb / n, wood: nw / n, n };
  }, { b64, brick, wood, tol });
  const diffFrac = (a, b) => blank.evaluate(async ({ a, b }) => {
    const load = async (s) => { const img = new Image(); img.src = 'data:image/png;base64,' + s; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const da = await load(a), db = await load(b); let diff = 0;
    for (let i = 0; i < da.length; i += 4) {
      if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) diff++;
    }
    return diff / (da.length / 4);
  }, { a, b });

  // ---------- P3 + P2b: overview ----------
  try {
    const page = await open('?view=overview');
    const ids = await census(page);
    const bag = [];
    assert(ids.length === CLIP_COUNT, `building meshes counted by check: ${ids.length} (need ${CLIP_COUNT})`, bag);
    await hideAllButCanvas(page);
    await page.waitForTimeout(300);
    const b64 = await canvasShot(page);
    writeFileSync(SHOT_FILE, Buffer.from(b64, 'base64'));
    const a = await analyse(b64, BRICK, WOOD, TOL);
    assert(a.brick + a.wood >= 0.05, `brick+wood pixel cover ${(100 * (a.brick + a.wood)).toFixed(1)}% (need >= 5%)`, bag);
    assert(a.brick >= 0.005 && a.wood >= 0.005, `brick ${(100 * a.brick).toFixed(1)}%, wood ${(100 * a.wood).toFixed(1)}% (each must be >= 0.5%)`, bag);
    set('P3', bag.every((s) => s.startsWith('ok')), bag.join(' | '));

    // P2b
    const bag2 = [];
    const want = new Set(feats.map((f) => f.properties.id));
    const got = new Set(ids);
    const dup = ids.length - got.size;
    const missing = [...want].filter((i) => !got.has(i)).length;
    const extra = [...got].filter((i) => !want.has(i)).length;
    assert(dup === 0 && missing === 0 && extra === 0 && got.size === want.size, `mesh id set vs json: ${got.size}/${want.size}, missing ${missing}, extra ${extra}, duplicates ${dup}`, bag2);
    const centres = {};
    for (const [tag, id] of Object.entries(PLACE_IDS)) {
      const f = byId.get(id);
      const ring = f.geometry.coordinates[0];
      const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
      const ex = { x0: toX(Math.min(...lons)), x1: toX(Math.max(...lons)), z0: toZ(Math.max(...lats)), z1: toZ(Math.min(...lats)) };
      const wb = await worldBox(page, id);
      if (!wb) { assert(false, `${tag} ${id}: no mesh`, bag2); continue; }
      const dc = Math.hypot((wb.x0 + wb.x1) / 2 - (ex.x0 + ex.x1) / 2, (wb.z0 + wb.z1) / 2 - (ex.z0 + ex.z1) / 2);
      const dw = Math.abs((wb.x1 - wb.x0) - (ex.x1 - ex.x0));
      const dd = Math.abs((wb.z1 - wb.z0) - (ex.z1 - ex.z0));
      centres[tag] = { x: (wb.x0 + wb.x1) / 2, z: (wb.z0 + wb.z1) / 2 };
      assert(dc <= 1 && dw <= 1 && dd <= 1, `${tag} ${id}: centre off ${dc.toFixed(2)} m, width off ${dw.toFixed(2)} m, depth off ${dd.toFixed(2)} m`, bag2);
    }
    const c = centres;
    if (Object.keys(c).length === 5) {
      assert(c.NW.x < c.NE.x && c.SW.x < c.SE.x, 'west ids west of east ids', bag2);
      assert(c.NW.z < c.SW.z && c.NE.z < c.SE.z, 'north ids north of south ids', bag2);
      assert(c.SE.z > c.NW.z, 'E 14th St (SE) south of W 16th St (NW)', bag2);
      assert(c.SW.x < c.MID.x, 'University Pl (SW) west of Fourth Ave (MID)', bag2);
    }
    set('P2b', bag2.every((s) => s.startsWith('ok')), bag2.join(' | '));
    await page.close();
  } catch (e) { set('P3', false, 'error: ' + e.message); set('P2b', false, 'error: ' + e.message); }

  // ---------- P2: honest labels via ?focus + centre click ----------
  try {
    const bag = [];
    for (const id of CARD_IDS) {
      const page = await open('?focus=' + id);
      await page.mouse.click(640, 400);
      await page.waitForTimeout(400);
      const card = await page.evaluate(() => { const el = document.getElementById('card'); return el && !el.hidden ? el.textContent : ''; });
      const p = byId.get(id).properties;
      const camY = await page.evaluate(() => window.__scene3d.camera.position.y);   // plan 75: focus camera raised for the church only
      const wantY = id === CH.id ? CH.focusY : 40;
      assert(Math.abs(camY - wantY) < 0.01, `${id}: focus camera at ${camY.toFixed(1)} m (need ${wantY})`, bag);
      const need = [String(id), p.street, p.number, p.materials].filter((v) => v !== null && v !== undefined && v !== '');
      if (id === CH.id) need.push(CH.sentence);
      const miss = need.filter((v) => !card.includes(String(v)));
      const fixed = ['Outline: Perris atlas 1854 (NYPL, CC0)', 'Height: estimated'].filter((s) => !card.includes(s));
      if (p.name && !card.includes('as written in the atlas')) fixed.push('as written in the atlas');
      assert(miss.length === 0 && fixed.length === 0, `${id}: ${miss.length || fixed.length ? 'missing ' + [...miss, ...fixed].join(', ') : 'card has id, street, number, materials, source and height labels'}`, bag);
      await page.close();
    }
    set('P2', bag.every((s) => s.startsWith('ok')), bag.join(' | '));
  } catch (e) { set('P2', false, 'error: ' + e.message); }

  // ---------- P2c: walkable ----------
  try {
    const bag = [];
    const page = await open('');
    const cam = () => page.evaluate(() => {
      const c = window.__scene3d.camera; c.updateMatrixWorld(true); const e = c.matrixWorld.elements;
      return { x: e[12], y: e[13], z: e[14], heading: Math.atan2(-e[8], e[10]) * 180 / Math.PI /* forward = -col2; 0 = north (-z), positive = east */ };
    });
    const c0 = await cam();
    assert(Math.hypot(c0.x - WALK_START.x, c0.z - WALK_START.z) < 1 && Math.abs(c0.y - 1.7) < 0.01, `start at walk start (${c0.x.toFixed(1)}, ${c0.y.toFixed(2)}, ${c0.z.toFixed(1)}), eye 1.7 m`, bag);
    assert(Math.abs(c0.heading) < 1, `start heading ${c0.heading.toFixed(1)} deg (0 = north)`, bag);
    const ctrl = await page.evaluate(() => document.body.innerText);
    assert(ctrl.includes('W/S move, A/D or mouse turn'), 'controls line visible', bag);
    const shotPage = async () => { const s = await canvasShot(page); return s; };
    const before = await shotPage();
    await page.keyboard.down('KeyW'); await page.waitForTimeout(2000); await page.keyboard.up('KeyW');
    await page.waitForTimeout(200);
    const c1 = await cam();
    const north = c0.z - c1.z;
    assert(north >= 2 && Math.abs(c1.y - 1.7) < 0.01, `W 2 s: moved ${north.toFixed(1)} m north, eye ${c1.y.toFixed(2)} m`, bag);
    await page.keyboard.down('KeyD'); await page.waitForTimeout(1000); await page.keyboard.up('KeyD');
    await page.waitForTimeout(200);
    const c2 = await cam();
    let dh = Math.abs(c2.heading - c1.heading); if (dh > 180) dh = 360 - dh;
    assert(dh >= 20, `D 1 s: heading changed ${dh.toFixed(1)} deg`, bag);
    const after = await shotPage();
    const frac = await diffFrac(before, after);
    assert(frac >= 0.10, `canvas before/after differ in ${(100 * frac).toFixed(1)}% of pixels`, bag);
    set('P2c', bag.every((s) => s.startsWith('ok')), bag.join(' | '));
    await page.close();
  } catch (e) { set('P2c', false, 'error: ' + e.message); }


  // ---------- F1: every building has a facade; shopfront only where the atlas says so ----------
  try {
    const bag = [];
    const page = await open('?view=overview');
    const info = await page.evaluate(() => {
      const out = [];
      window.__scene3d.scene.traverse((o) => {
        if (!(o.isMesh && o.userData && o.userData.building === true)) return;
        const m = Array.isArray(o.material) ? o.material[1] : null;
        out.push({ id: o.userData.id, map: !!(m && m.map), name: m ? m.name : '' });
      });
      return out;
    });
    const noMap = info.filter((i) => !i.map).length;
    assert(info.length === CLIP_COUNT && noMap === 0, `wall textures: ${info.length - noMap}/${info.length} building meshes`, bag);
    let wrongShop = 0;
    for (const i of info) {
      const want = byId.get(i.id).properties.stores === STORES;
      if (want !== /:shop$/.test(i.name)) wrongShop++;
    }
    const shops = info.filter((i) => /:shop$/.test(i.name)).length;
    assert(wrongShop === 0, `shopfront material on ${shops} meshes, ${wrongShop} disagree with the json stores field`, bag);
    set('F1', bag.every((s) => s.startsWith('ok')), bag.join(' | '));

    // ---------- F3: park in the open ----------
    const bag3 = [];
    const park = await page.evaluate((OC) => {
      const res = { fence: [], fountain: [], trees: [], trunks: [], fountainCount: 0, fenceCount: 0, buildingTagged: 0, fenceEdges: [], pathEdges: [], posts: [], jets: [], openSpace: 0 };
      const edgesOf = (o, world, e) => {   // horizontal (x, z) triangle edges of an indexed or plain mesh, in world space
        const p = o.geometry.attributes.position, ix = o.geometry.index, out = [];
        const n = ix ? ix.count : p.count, at = (k) => (ix ? ix.getX(k) : k);
        for (let k = 0; k + 2 < n; k += 3) { const t = [at(k), at(k + 1), at(k + 2)].map((i) => world(p.getX(i), p.getY(i), p.getZ(i), e)); out.push([t[0], t[1]], [t[1], t[2]], [t[2], t[0]]); }
        return out;
      };
      const box = (arr, ys) => ({ cx: (Math.min(...arr.map((q) => q[0])) + Math.max(...arr.map((q) => q[0]))) / 2, cz: (Math.min(...arr.map((q) => q[1])) + Math.max(...arr.map((q) => q[1]))) / 2, top: Math.max(...ys), bottom: Math.min(...ys) });
      window.__scene3d.scene.traverse((o) => {
        if (!o.userData || !o.userData.park) return;
        if (o.userData.building) res.buildingTagged++;
        o.updateMatrixWorld(true);
        const e = o.matrixWorld.elements;
        const world = (x, y, z, m) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[2] * x + m[6] * y + m[10] * z + m[14]];
        if (o.isInstancedMesh) {
          if (o.userData.park === 'trees' || o.userData.park === 'trunks') {
            const m = new o.matrixWorld.constructor(), into = o.userData.park === 'trees' ? res.trees : res.trunks;
            for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.premultiply(o.matrixWorld); into.push([m.elements[12], m.elements[14]]); }
          }
          return;
        }
        if (!o.isMesh) return;
        const p = o.geometry.attributes.position; const arr = [];
        for (let i = 0; i < p.count; i++) arr.push(world(p.getX(i), p.getY(i), p.getZ(i), e));
        if (o.userData.park === 'fence') { res.fenceCount++; res.fence.push(...arr); res.fenceEdges.push(...edgesOf(o, world, e)); }
        if (o.userData.park === 'paths') res.pathEdges.push(...edgesOf(o, world, e));
        if (o.userData.park === 'openSpace') { res.openSpace++; res.openR = Math.max(...arr.map(([x, z]) => Math.hypot(x - OC.x, z - OC.z))); res.openTris = (o.geometry.index ? o.geometry.index.count : p.count) / 3; }
        if (o.userData.park === 'gatePost' || o.userData.park === 'jet') {
          const ys = []; for (let i = 0; i < p.count; i++) ys.push(e[1] * p.getX(i) + e[5] * p.getY(i) + e[9] * p.getZ(i) + e[13]);
          (o.userData.park === 'jet' ? res.jets : res.posts).push(box(arr, ys));
        }
        if (o.userData.park === 'fountain') { res.fountainCount++; res.fountain.push(...arr); }
      });
      return res;
    }, { x: OVAL.cx, z: -OVAL.cn });
    const rings = outlinesXZ();
    const hitsBuilding = (x, z) => rings.some((r) => inPoly(x, z, r));
    assert(park.buildingTagged === 0, `park parts tagged as buildings: ${park.buildingTagged}`, bag3);
    const fenceOff = park.fence.reduce((m, [x, z]) => Math.max(m, Math.abs(ovalRadialOff(x, z))), 0);
    assert(park.fenceCount >= 1 && park.fence.length > 0 && fenceOff <= 0.5, `fence meshes ${park.fenceCount}, max distance from pinned oval ${fenceOff.toFixed(2)} m`, bag3);
    assert(park.fountainCount === 1, `fountain meshes: ${park.fountainCount}`, bag3);
    if (park.fountain.length) {
      const fx = park.fountain.map((p) => p[0]), fz = park.fountain.map((p) => p[1]);
      const fcx = (Math.min(...fx) + Math.max(...fx)) / 2, fcz = (Math.min(...fz) + Math.max(...fz)) / 2;
      const dc = Math.hypot(fcx - OVAL.cx, fcz + OVAL.cn);
      const fin = park.fountain.every(([x, z]) => ovalRadialOff(x, z) < 0 && !hitsBuilding(x, z));
      assert(dc <= 1 && fin, `fountain centre ${dc.toFixed(2)} m from pinned centre; all of it inside the oval and off buildings: ${fin}`, bag3);
    }
    const sideRow = arcRow(-3);   // K4: a tree may also stand on a pinned sidewalk-row point
    const isSide = ([x, z]) => sideRow.some(([sx, sz]) => Math.hypot(x - sx, z - sz) <= 0.5);
    const tIn = park.trees.filter(([x, z]) => (ovalRadialOff(x, z) < 0 || isSide([x, z])) && !hitsBuilding(x, z)).length;
    const walkEnd = { x: WALK_START.x, z: WALK_START.z - 100 };
    const tNear = park.trees.filter(([x, z]) => distToSeg(x, z, WALK_START.x, WALK_START.z, walkEnd.x, walkEnd.z) < 5).length;
    assert(park.trees.length >= 60 && tIn === park.trees.length, `trees ${park.trees.length} (need >= 60), inside oval or on the sidewalk row, and off buildings: ${tIn}`, bag3);
    assert(tNear === 0, `trees within 5 m of the walk line: ${tNear}`, bag3);
    const toUV = (x, z) => { const dx = x - OVAL.cx, dn = -z - OVAL.cn, t = OVAL.rotDeg * Math.PI / 180; return [dx * Math.cos(t) - dn * Math.sin(t), dx * Math.sin(t) + dn * Math.cos(t)]; };
    const onPath = ([x, z]) => { const [u, v] = toUV(x, z);
      const eo = (u / (OVAL.a - 3)) ** 2 + (v / (OVAL.b - 3)) ** 2, ei = (u / (OVAL.a - 6)) ** 2 + (v / (OVAL.b - 6)) ** 2;
      return (eo <= 1 && ei >= 1) || Math.abs(u) < 1.5 || Math.abs(v) < 1.5; };
    const nearFountain = ([x, z]) => Math.hypot(x - OVAL.cx, z + OVAL.cn) < 15 + 5;
    const tPath = park.trees.filter(onPath).length, tFount = park.trees.filter(nearFountain).length;
    assert(tPath === 0 && tFount === 0, `trees on a path: ${tPath}; within 5 m of the fountain: ${tFount}`, bag3);
    set('F3', bag3.every((s) => s.startsWith('ok')), bag3.join(' | '));

    // ---------- K1: real gaps at the gates, posts, walks reach the gates ----------
    const bagK1 = [];
    const edgeDist = (g, edges) => edges.reduce((m, [a, b]) => Math.min(m, distToSeg(g[0], g[1], a[0], a[1], b[0], b[1])), Infinity);
    GATES.forEach((g, i) => {
      const fd = edgeDist(g, park.fenceEdges);
      assert(fd >= 1.5, `gate ${i}: nearest fence edge ${fd.toFixed(2)} m from the gate centre (need >= 1.5)`, bagK1);
      const near = park.posts.filter((p) => Math.hypot(p.cx - g[0], p.cz - g[1]) <= 3 && p.top - p.bottom >= 2).length;
      assert(near === 2, `gate ${i}: posts within 3 m and at least 2 m tall: ${near} (need 2)`, bagK1);
      const wd = edgeDist(g, park.pathEdges);
      assert(wd <= 0.5, `gate ${i}: walk reaches ${wd.toFixed(2)} m from the gate centre (need <= 0.5)`, bagK1);
    });
    assert(park.posts.length === 8, `gate posts in all: ${park.posts.length} (need 8)`, bagK1);
    set('K1', bagK1.every((s) => s.startsWith('ok')), bagK1.join(' | '));

    // ---------- K2: fountain has a jet ----------
    const bagK2 = [];
    assert(park.jets.length === 1, `jet meshes: ${park.jets.length} (need 1)`, bagK2);
    if (park.jets.length) {
      const j = park.jets[0], dj = Math.hypot(j.cx - OVAL.cx, j.cz + OVAL.cn);
      assert(dj <= 1 && j.top >= JET_MIN_TOP, `jet centre ${dj.toFixed(2)} m from the oval centre, top ${j.top.toFixed(1)} m (need <= 1 m and >= ${JET_MIN_TOP} m)`, bagK2);
    }
    assert(park.openSpace === 1 && park.openTris >= 32 && Math.abs(park.openR - OPEN_R) <= 0.5, `open space meshes ${park.openSpace}, triangles ${park.openTris}, radius ${(park.openR || 0).toFixed(1)} m (need 1, >= 32, ${OPEN_R} m)`, bagK2);
    set('K2', bagK2.every((s) => s.startsWith('ok')), bagK2.join(' | '));

    // ---------- K3: trees in rows, clear of paths and gates ----------
    const bagK3 = [];
    const ringRow = arcRow(9), wRows = walkRows(), pinned = [...ringRow, ...sideRow, ...wRows];
    const offRow = park.trees.filter(([x, z]) => !pinned.some(([px, pz]) => Math.hypot(x - px, z - pz) <= 0.5)).length;
    assert(park.trees.length > 0 && offRow === 0, `crowns off every pinned row point: ${offRow} of ${park.trees.length}`, bagK3);
    const unmatched = park.trunks.filter(([x, z]) => !park.trees.some(([cx, cz]) => Math.hypot(x - cx, z - cz) <= 0.1)).length;
    assert(park.trunks.length === park.trees.length && unmatched === 0, `trunks ${park.trunks.length}, crowns ${park.trees.length}, trunks not under a crown: ${unmatched}`, bagK3);
    const nSide = park.trees.filter(isSide).length;
    assert(park.trees.length >= 150 && nSide >= 40, `crowns ${park.trees.length} (need >= 150), sidewalk row ${nSide} (need >= 40)`, bagK3);
    const walkEnd2 = { x: WALK_START.x, z: WALK_START.z - 100 };
    const bad = { gate: 0, walkLine: 0, walk: 0, ring: 0, open: 0, building: 0 };
    for (const [x, z] of park.trees) {
      const [u, v] = xzToUV(x, z);
      if (GATES.some((g) => Math.hypot(x - g[0], z - g[1]) < 6)) bad.gate++;
      if (distToSeg(x, z, WALK_START.x, WALK_START.z, walkEnd2.x, walkEnd2.z) < 5) bad.walkLine++;
      if (onWalkUV(u, v)) bad.walk++;
      if (onRingUV(u, v)) bad.ring++;
      if (Math.hypot(u, v) < OPEN_R) bad.open++;
      if (hitsBuilding(x, z)) bad.building++;
    }
    assert(Object.values(bad).every((n) => n === 0), `crowns within 6 m of a gate ${bad.gate}, within 5 m of the walk line ${bad.walkLine}, on a walk ${bad.walk}, on the ring band ${bad.ring}, on the open space ${bad.open}, in a building ${bad.building}`, bagK3);
    const isWalkRow = ([x, z]) => wRows.some(([px, pz]) => Math.hypot(x - px, z - pz) <= 0.5);
    let close = 0, minD = Infinity;
    for (let i = 0; i < park.trees.length; i++) for (let k = i + 1; k < park.trees.length; k++) {
      const a = park.trees[i], b = park.trees[k], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const facing = isWalkRow(a) && isWalkRow(b) && Math.abs(d - 6) < 0.5;   // the pair either side of one walk
      if (facing) continue;
      minD = Math.min(minD, d); if (d < 6) close++;
    }
    assert(close === 0, `crown pairs closer than 6 m (pairs facing across a walk excepted): ${close}; closest ${minD.toFixed(2)} m`, bagK3);
    set('K3', bagK3.every((s) => s.startsWith('ok')), bagK3.join(' | '));

    // ---------- F5: honest labels ----------
    const bag5 = [];
    const about = await page.evaluate(() => (document.getElementById('about') || {}).textContent || '');
    for (const s of ['not drawings of the real buildings', 'Sizes, positions', 'Washington statue (1856) is not shown']) assert(about.includes(s), `About has "${s}"`, bag5);
    assert(!about.includes('the park are not drawn'), 'old "park not drawn" line gone', bag5);
    set('F5', bag5.every((s) => s.startsWith('ok')), bag5.join(' | '));

    // ---------- K5: honest labels for plan 71 ----------
    const bagK5 = [];
    for (const s of ['Bachmann', 'Smillie', 'National Park Service', 'NYC Parks', '1842 Croton', 'Sizes, positions, counts', 'Washington statue (1856) is not shown']) assert(about.includes(s), `About has "${s}"`, bagK5);
    set('K5', bagK5.every((s) => s.startsWith('ok')), bagK5.join(' | '));
    await page.close();
  } catch (e) { for (const k of ['F1', 'F3', 'F5', 'K1', 'K2', 'K3', 'K5']) if (results[k].status === 'not run') set(k, false, 'error: ' + e.message); }

  // ---------- Plan 73: H3 coverage, H2 heights, T1 fronts, H4 cards ----------
  try {
    const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
    const tableIds = new Set(H73.keys());
    // H3: the check builds the list itself from the json with the plan's rule, then compares with the pinned table and the page.
    const bagH3 = [];
    const ruleIds = new Set(H3_PINNED);
    for (const f of feats) {
      const p = f.properties; if (/wood/.test(p.materials || '')) continue;
      const n = /^\d+$/.test(p.number || '') ? Number(p.number) : NaN;
      if (p.street === 'Fourth Avenue' && n % 2 === 0 && n >= 2 && n <= 48) ruleIds.add(p.id);
      if (p.street === 'Broadway' && H3_BROADWAY.includes(p.number)) ruleIds.add(p.id);
    }
    assert(ruleIds.size === 58 && tableIds.size === 58 && same(ruleIds, tableIds), `rule list ${ruleIds.size} ids, pinned table ${tableIds.size}, equal: ${same(ruleIds, tableIds)}`, bagH3);
    const meshInfo = (page) => page.evaluate(() => {
      const out = [];
      window.__scene3d.scene.traverse((o) => {
        if (!(o.isMesh && o.userData && o.userData.building === true)) return;
        o.updateMatrixWorld(true); const e = o.matrixWorld.elements, p = o.geometry.attributes.position; let top = -Infinity;
        for (let i = 0; i < p.count; i++) top = Math.max(top, e[1] * p.getX(i) + e[5] * p.getY(i) + e[9] * p.getZ(i) + e[13]);
        const m = Array.isArray(o.material) ? o.material[1] : null;
        out.push({ id: o.userData.id, house: o.userData.house === true, top, name: m ? m.name : '', rep: m && m.map ? [m.map.repeat.x, m.map.repeat.y] : null });
      });
      return out;
    });
    const page = await open('?view=overview');
    const full = await meshInfo(page);
    const pageHouses = new Set(full.filter((i) => i.house).map((i) => i.id));
    assert(same(pageHouses, tableIds), `meshes marked as plan-73 houses: ${pageHouses.size}, equal to the pinned 58: ${same(pageHouses, tableIds)}`, bagH3);
    set('H3', bagH3.every((s) => s.startsWith('ok')), bagH3.join(' | '));

    // H2: every mesh top, full and plain views.
    const bagH2 = [];
    const heightCheck = (info, tag) => {
      let offH = 0, offO = 0, nH = 0; const ex = [];
      for (const i of info) {
        const h = H73.get(i.id), want = h ? PROFILE73[h.profile].h : (i.id === CH.id && tag === 'full view' ? CH.top : OLD_HEIGHT(byId.get(i.id).properties.materials));   // plan 75: the church's highest point in the full view
        if (h) nH++;
        if (Math.abs(i.top - want) > 0.05) { h ? offH++ : offO++; if (ex.length < 5) ex.push(`${i.id} ${i.top.toFixed(2)}/${want}`); }
      }
      assert(info.length === CLIP_COUNT && nH === 58 && offH === 0 && offO === 0, `${tag}: ${nH} listed houses, ${offH} off their pinned height; ${info.length - nH} others, ${offO} off the old rule${ex.length ? ' e.g. ' + ex.join(', ') : ''}`, bagH2);
    };
    heightCheck(full, 'full view');
    const pp = await open('?view=overview&plain=1');
    heightCheck(await meshInfo(pp), 'plain view');
    await pp.close();
    set('H2', bagH2.every((s) => s.startsWith('ok')), bagH2.join(' | '));

    // T1 (a): material name and texture repeat per house.
    const bagT1 = [];
    let badName = 0, badRep = 0; const exT = [];
    for (const i of full.filter((x) => H73.has(x.id))) {
      const h = H73.get(i.id), want = matName73(h), H = PROFILE73[h.profile].h;
      if (i.name !== want) { badName++; if (exT.length < 3) exT.push(`${i.id} ${i.name || '-'} (want ${want})`); }
      if (!i.rep || Math.abs(i.rep[0] - 1 / TEX_W_M) > 1e-6 || Math.abs(i.rep[1] - 1 / H) > 1e-6) badRep++;
    }
    assert(badName === 0 && badRep === 0, `house materials: ${badName} wrong names, ${badRep} wrong texture repeats${exT.length ? ' e.g. ' + exT.join(', ') : ''}`, bagT1);
    // T1 (b): read each house material's texture canvas.
    const want = {};
    for (const h of H73.values()) want[matName73(h)] = { h: PROFILE73[h.profile].h, row: PROFILE73[h.profile].row, rows: PROFILE73[h.profile].rows, colour: h.colour };
    const tex = await page.evaluate(({ names }) => {
      const out = {};
      window.__scene3d.scene.traverse((o) => {
        if (!(o.isMesh && o.userData && o.userData.house === true)) return;
        const m = o.material[1]; if (!names[m.name] || out[m.name] || !m.map || !m.map.image) return;
        const cv = m.map.image, cp = document.createElement('canvas'); cp.width = cv.width; cp.height = cv.height;
        const g = cp.getContext('2d', { willReadFrequently: true }); g.drawImage(cv, 0, 0);   // read a copy: many reads on the page's canvas print a browser warning
        const ppm = cv.width / 7.8, yOf = (mm) => Math.round(cv.height - mm * ppm);
        const y = yOf(names[m.name].row);
        const rows = names[m.name].rows.map((mm) => Array.from(g.getImageData(0, yOf(mm), cv.width, 1).data));
        const sy = yOf(names[m.name].row + 1.0), strip = Array.from(g.getImageData(Math.round(2.4 * ppm), sy, Math.round(0.6 * ppm), Math.round(2.0 * ppm)).data);
        out[m.name] = { w: cv.width, hgt: cv.height, y, px: Array.from(g.getImageData(0, y, cv.width, 1).data), rows, strip };
      });
      return out;
    }, { names: want });
    for (const [name, w] of Object.entries(want)) {
      const t = tex[name];
      if (!t) { assert(false, `${name}: no texture canvas found`, bagT1); continue; }
      const hgt = Math.round(w.h * 256 / TEX_W_M);
      const near = (d, i, k) => Math.abs(d[i] - k[0]) <= TOL73 && Math.abs(d[i + 1] - k[1]) <= TOL73 && Math.abs(d[i + 2] - k[2]) <= TOL73;
      const count = (px) => {
        const isPane = []; for (let i = 0; i < px.length; i += 4) isPane.push(near(px, i, PANE73));
        const gapPx = GAP73 * t.w / TEX_W_M; let groups = 0, last = -Infinity;
        isPane.forEach((p, x) => { if (!p) return; if (x - last > gapPx) groups++; last = x; });
        return { groups, edgeOk: !isPane[0] && !isPane[isPane.length - 1] };
      };
      const { groups, edgeOk } = count(t.px);
      assert(t.w === 256 && t.hgt === hgt && groups === 3 && edgeOk, `${name}: canvas ${t.w}x${t.hgt} (need 256x${hgt}); windows on the ${w.row} m row: ${groups} (need 3 per 7.8 m); clear of both edges: ${edgeOk}`, bagT1);
      const per = t.rows.map((r) => count(r)), allOk = per.every((r) => r.groups === 3 && r.edgeOk);
      assert(allOk, `${name}: windows on each window storey (${w.rows.join(', ')} m): ${per.map((r) => r.groups).join(', ')} (need 3 each, clear of the edges)`, bagT1);
      let nw = 0; for (let i = 0; i < t.strip.length; i += 4) if (near(t.strip, i, WALL73[w.colour])) nw++;
      const wf = nw / (t.strip.length / 4);
      assert(wf >= 0.5, `${name}: ${w.colour} wall colour in ${(100 * wf).toFixed(0)}% of the strip between windows (need >= 50%)`, bagT1);
    }
    set('T1', bagT1.every((s) => s.startsWith('ok')), bagT1.join(' | '));

    // H4: card wording for every listed house, two unlisted cards, About sentences.
    const bagH4 = [];
    const cards = await page.evaluate(() => {
      const out = {}, others = {};
      window.__scene3d.scene.traverse((o) => {
        if (!(o.isMesh && o.userData && o.userData.building === true)) return;
        if (!(o.userData.house === true || o.userData.id === 51398609 || o.userData.id === 51424327)) return;
        window.__scene3d.showCard(o);
        const lines = [...document.querySelectorAll('#card .src > div')].map((d) => d.textContent);
        (o.userData.house ? out : others)[o.userData.id] = lines;
      });
      return { out, others };
    });
    let badCard = 0; const exC = [];
    for (const [id, h] of H73) {
      const lines = cards.out[id] || [];
      const need = [`Height: ${PROFILE73[h.profile].sent}`, `How sure: ${h.label}`, `Sources: ${h.src}`];
      const miss = need.filter((s) => !lines.includes(s));
      if (lines.some((s) => s.startsWith('Height: estimated'))) miss.push('(old Height: estimated line still shown)');
      if (miss.length) { badCard++; if (exC.length < 3) exC.push(`${id} missing "${miss[0]}"`); }
    }
    assert(badCard === 0, `house cards with pinned height sentence, label and source line word for word: ${58 - badCard}/58${exC.length ? '; ' + exC.join('; ') : ''}`, bagH4);
    const o1 = cards.others[51398609] || [], o2 = cards.others[51424327] || [];
    assert(o1.includes('Height: estimated (3 storeys at 3.5 m, by material)') && o2.includes('Height: estimated (2 storeys at 3.5 m, by material)') && ![...o1, ...o2].some((s) => s.startsWith('How sure')),
      `unlisted cards keep today's wording (51398609 brick, 51424327 wood)`, bagH4);
    const about73 = await page.evaluate(() => (document.getElementById('about') || {}).textContent || '');
    ABOUT73.forEach((s, i) => assert(about73.includes(s), `About has the pinned sentence ${i + 1} (plans 73, 74)`, bagH4));
    assert(about73.includes(CH.sentence), `About has the pinned church sentence (plan 75)`, bagH4);
    set('H4', bagH4.every((s) => s.startsWith('ok')), bagH4.join(' | '));
    await page.close();
  } catch (e) { for (const k of ['H2', 'H3', 'H4', 'T1']) if (results[k].status === 'not run') set(k, false, 'error: ' + e.message); }

  // ---------- Plan 74 (tools/3d-check/PLAN-74.md): D1 fronts, D2 whole windows, D3 separate houses, D4 stoops and doors, D5 cornice ----------
  try {
    const page = await open('?view=overview');
    const pg = await page.evaluate(() => {
      const out = { houses: {}, details: null };
      window.__scene3d.scene.traverse((o) => {
        if (o.isMesh && o.userData && o.userData.house === true) {
          const c = o.material[1].color.clone().convertLinearToSRGB();
          out.houses[o.userData.id] = { pos: Array.from(o.geometry.attributes.position.array), uv: Array.from(o.geometry.attributes.uv.array), tint: [c.r, c.g, c.b] };
        }
        if (o.isMesh && o.name === 'house-details') { o.updateMatrixWorld(true); out.details = { pos: Array.from(o.geometry.attributes.position.array), nor: Array.from(o.geometry.attributes.normal.array), world: o.matrixWorld.elements.slice(), side: o.material.side }; }
      });
      out.front74 = window.__scene3d.front74 || null; out.parts = window.__scene3d.parts || null;
      return out;
    });
    await page.close();
    const ringW = (id) => byId.get(id).geometry.coordinates[0].slice(0, -1).map(([lo, la]) => [toX(lo), toZ(la)]);
    const edges74 = (r) => {             // the check's own edge list: ring index k, ends, length, outward normal
      let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; }
      const out = new Map();
      for (let k = 0; k < r.length; k++) {
        const a = r[k], b = r[(k + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-9) continue;
        const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L; out.set(k, { k, a, b, L, ux: [dx, dz], n: s > 0 ? [dz, -dx] : [-dz, dx] });
      }
      return out;
    };
    const runEdges = (E, ks, sd) => {    // a run's edges oriented left to right as seen from the street
      const th = sd * Math.PI / 180, right = [Math.sin(th), -Math.cos(th)], pr = (p) => p[0] * right[0] + p[1] * right[1];
      const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
      return ks.map((k, i) => {
        const e = E.get(k); let flip;
        if (ks.length === 1) flip = pr(e.b) < pr(e.a);
        else if (i < ks.length - 1) { const nx = E.get(ks[i + 1]); flip = !(same(e.b, nx.a) || same(e.b, nx.b)); }
        else { const pv = E.get(ks[i - 1]); flip = !(same(e.a, pv.a) || same(e.a, pv.b)); }
        return flip ? { ...e, a: e.b, b: e.a, ux: [-e.ux[0], -e.ux[1]] } : e;
      });
    };
    // u at the two bottom corners of an edge's wall quad, read from the mesh's own uv and position
    const quadU = (h, A, B) => {
      const near = (i, P) => Math.abs(h.pos[i * 3] - P[0]) < 2e-3 && Math.abs(h.pos[i * 3 + 2] - P[1]) < 2e-3;
      const ua = [], ub = [];
      for (let t = 0; t < h.pos.length / 9; t++) {       // the wall quad's triangles: every corner on A or B, both present
        const vs = [t * 3, t * 3 + 1, t * 3 + 2];
        if (!vs.every((i) => near(i, A) || near(i, B)) || !vs.some((i) => near(i, A)) || !vs.some((i) => near(i, B))) continue;
        for (const i of vs) if (Math.abs(h.pos[i * 3 + 1]) < 1e-3) (near(i, A) ? ua : ub).push(h.uv[i * 2]);
      }
      if (ua.length && ub.length) return [ua[0], ub[0]];
      return null;
    };
    // D1: (a) fronts the page used vs pinned; (b) open street in front of each pinned front (json only)
    const bagD1 = []; let badA = 0, badB = 0; const exA = [], exB = [];
    const ringsAll = feats.map((f) => [f.properties.id, f.geometry.coordinates[0].map(([lo, la]) => [toX(lo), toZ(la)])]);
    for (const [idS, [sd, , zone, win]] of Object.entries(PIN74)) {
      const id = Number(idS), f = pg.front74 && pg.front74[id];
      const pz = f ? [...f.zone].sort((a, b) => a - b).join(' ') : '-', wz = [...zone].sort((a, b) => a - b).join(' ');
      const pw = f ? JSON.stringify(f.runs.filter((r) => r.m > 0).map((r) => [r.edges, r.m])) : '-', ww = JSON.stringify(win);
      if (pz !== wz || pw !== ww) { badA++; if (exA.length < 3) exA.push(`${id} zone ${pz}/${wz} runs ${pw}/${ww}`); }
      const E = edges74(ringW(id)), th = sd * Math.PI / 180, d = [Math.cos(th), Math.sin(th)], right = [d[1], -d[0]];
      const ze = zone.map((k) => E.get(k)), po = (p) => p[0] * d[0] + p[1] * d[1], pr = (p) => p[0] * right[0] + p[1] * right[1];
      const most = Math.max(...ringW(id).map(po)), ss = ze.flatMap((e) => [pr(e.a), pr(e.b)]), mid = (Math.min(...ss) + Math.max(...ss)) / 2;
      const p0 = [mid * right[0] + most * d[0], mid * right[1] + most * d[1]]; let best = Infinity;
      for (const [j, r] of ringsAll) { if (j === id) continue; for (let i = 0; i + 1 < r.length; i++) {
        const a = r[i], b = r[i + 1], ex = b[0] - a[0], ez = b[1] - a[1], den = d[0] * ez - d[1] * ex; if (Math.abs(den) < 1e-12) continue;
        const t = ((a[0] - p0[0]) * ez - (a[1] - p0[1]) * ex) / den, u = ((a[0] - p0[0]) * d[1] - (a[1] - p0[1]) * d[0]) / den;
        if (t > 1e-3 && u >= 0 && u <= 1 && t < best) best = t; } }
      if (best < 10) { badB++; if (exB.length < 3) exB.push(`${id} ${best.toFixed(1)} m`); }
    }
    assert(!!pg.front74 && badA === 0, `(a) front-zone edges and window runs the page used equal the pinned lists: ${58 - badA}/58${exA.length ? ' e.g. ' + exA.join('; ') : ''}`, bagD1);
    assert(badB === 0, `(b) open street of 10 m or more in front of every front: ${58 - badB}/58${exB.length ? ' e.g. ' + exB.join(', ') : ''}`, bagD1);
    set('D1', bagD1.every((s) => s.startsWith('ok')), bagD1.join(' | '));

    // D2: whole windows per window run, from the mesh's uv and position
    const bagD2 = []; let runsOk = 0, runsN = 0, plainOk = 0, plainN = 0; const exD2 = [];
    const uvOf = new Map();               // id -> Map(edge k -> [u at left, u at right]) for window-run edges
    for (const [idS, [sd, , zone, win]] of Object.entries(PIN74)) {
      const id = Number(idS), h = pg.houses[id], E = edges74(ringW(id)), inWin = new Set(win.flatMap(([ks]) => ks)), m74 = new Map();
      for (const [ks, m] of win) {
        runsN++;
        const es = runEdges(E, ks, sd), L = es.reduce((t, e) => t + e.L, 0), k = m * 2.6 / L, us = h ? es.map((e) => quadU(h, e.a, e.b)) : [null];
        let ok = us.every(Boolean) && k >= 0.65 && k <= 1.34 && Math.abs(us[0][0]) <= 0.05 && Math.abs(us[us.length - 1][1] - m * 2.6) <= 0.05;
        for (let i = 0; ok && i + 1 < us.length; i++) ok = Math.abs(us[i][1] - us[i + 1][0]) <= 0.05;
        if (ok) { runsOk++; es.forEach((e, i) => m74.set(e.k, { e, u: us[i] })); } else if (exD2.length < 3) exD2.push(`${id} run ${ks.join('+')} m ${m} k ${k.toFixed(2)} u ${JSON.stringify(us.map((u) => u && u.map((x) => +x.toFixed(2))))}`);
      }
      for (const kz of zone) {
        if (inWin.has(kz)) continue; plainN++;
        const e = E.get(kz), u = h ? quadU(h, e.a, e.b) : null;
        if (u && u.every((x) => x >= 2.30 && x <= 2.90)) plainOk++; else if (exD2.length < 3) exD2.push(`${id} plain edge ${kz} u ${JSON.stringify(u)}`);
      }
      uvOf.set(id, m74);
    }
    assert(runsN > 0 && runsOk === runsN, `window runs with whole windows (u 0 to m x 2.6 within 0.05, continuous, k 0.65 to 1.34): ${runsOk}/${runsN}`, bagD2);
    assert(plainOk === plainN, `short front edges with u in 2.30 to 2.90: ${plainOk}/${plainN}${exD2.length ? '; e.g. ' + exD2.join('; ') : ''}`, bagD2);
    set('D2', bagD2.every((s) => s.startsWith('ok')), bagD2.join(' | '));

    // Parts of the details mesh, measured here from its vertices
    const W = pg.details ? pg.details.world : null, dp = pg.details ? pg.details.pos : [];
    const vtx = (i) => { const x = dp[i * 3], y = dp[i * 3 + 1], z = dp[i * 3 + 2]; return [W[0] * x + W[4] * y + W[8] * z + W[12], W[1] * x + W[5] * y + W[9] * z + W[13], W[2] * x + W[6] * y + W[10] * z + W[14]]; };
    const partsOf = (kind) => (pg.parts || []).filter((p) => p.kind === kind && p.count > 0 && pg.details);
    const vertsOf = (p) => Array.from({ length: p.count }, (_, i) => vtx(p.start + i));
    const frame = (e, q) => (v) => [(v[0] - q[0]) * e.ux[0] + (v[2] - q[1]) * e.ux[1], (v[0] - q[0]) * e.n[0] + (v[2] - q[1]) * e.n[1], v[1]];   // along, out, up

    // D5: a cornice block on every pinned front-zone edge, projecting its pinned depth; projections kept for D3
    const bagD5 = []; let cOk = 0, cN = 0; const exD5 = [], proj = new Map(), cornice = partsOf('cornice');
    for (const [idS, [, row, zone]] of Object.entries(PIN74)) {
      const id = Number(idS), E = edges74(ringW(id)), H = PROFILE73[H73.get(id).profile].h, want = [0.5, 0.6, 0.7][row % 3];
      for (const kz of zone) {
        cN++; const e = E.get(kz), f = frame(e, e.a);
        const hit = cornice.filter((p) => p.id === id).map((p) => vertsOf(p).map(f)).find((vs) => {
          const s = vs.map((v) => v[0]), d = vs.map((v) => v[1]), y = vs.map((v) => v[2]);
          return Math.min(...s) <= 0.05 && Math.max(...s) >= e.L - 0.05 && Math.abs(Math.min(...d)) <= 0.02 && Math.abs(Math.max(...d) - want) <= 0.02 && Math.abs(Math.min(...y) - (H - 0.3)) <= 0.02 && Math.abs(Math.max(...y) - H) <= 0.02;
        });
        if (hit) { cOk++; proj.set(id, want); } else if (exD5.length < 3) exD5.push(`${id} edge ${kz}`);
      }
    }
    assert(cN > 0 && cOk === cN, `front-zone edges with a cornice block 0.3 m deep at the wall top, projecting the pinned 0.5/0.6/0.7 m: ${cOk}/${cN}${exD5.length ? ' e.g. missing ' + exD5.join(', ') : ''}`, bagD5);
    set('D5', bagD5.every((s) => s.startsWith('ok')), bagD5.join(' | '));

    // D3: consecutive houses in pinned row order differ in tint and cornice projection; 5 or more tints in use
    const bagD3 = []; let pairs = 0, same = 0; const exD3 = [];
    const sideOf = (sd) => (sd === 173.4 || sd === -151 ? 'east' : String(sd));
    const bySide = new Map();
    for (const [idS, [sd, row]] of Object.entries(PIN74)) { const s = sideOf(sd); if (!bySide.has(s)) bySide.set(s, []); bySide.get(s)[row] = Number(idS); }
    for (const L of bySide.values()) for (let i = 0; i + 1 < L.length; i++) {
      const a = L[i], b = L[i + 1], ta = pg.houses[a] && pg.houses[a].tint, tb = pg.houses[b] && pg.houses[b].tint; pairs++;
      const tintSame = !ta || !tb || ta.every((c, j) => Math.abs(c - tb[j]) < 0.01), projSame = !proj.has(a) || !proj.has(b) || proj.get(a) === proj.get(b);
      if (tintSame || projSame) { same++; if (exD3.length < 3) exD3.push(`${a}/${b}${tintSame ? ' tint' : ''}${projSame ? ' cornice' : ''}`); }
    }
    const tints = new Set(Object.values(pg.houses).map((h) => h.tint.map((c) => c.toFixed(2)).join(',')));
    assert(same === 0, `neighbours in row order with different tint and cornice projection: ${pairs - same}/${pairs}${exD3.length ? ' e.g. ' + exD3.join(', ') : ''}`, bagD3);
    assert(tints.size >= 5, `distinct tints in use: ${tints.size} (need >= 5)`, bagD3);
    set('D3', bagD3.every((s) => s.startsWith('ok')), bagD3.join(' | '));

    // D4: one stoop per stoop house, one door per door house; sizes, places and footprints measured from the shapes
    const bagD4 = [], stoops = partsOf('stoop'), doors = partsOf('door');
    const wantStoop = new Set(), wantDoor = new Set();
    for (const [idS, [, , , , door]] of Object.entries(PIN74)) if (door) { wantDoor.add(Number(idS)); if (H73.get(Number(idS)).profile !== 'C') wantStoop.add(Number(idS)); }
    const oneEach = (ps, want) => ps.length === want.size && new Set(ps.map((p) => p.id)).size === ps.length && ps.every((p) => want.has(p.id));
    assert(wantStoop.size === 51 && oneEach(stoops, wantStoop), `stoop shapes: ${stoops.length} (need 51, one per pinned stoop house)`, bagD4);
    assert(wantDoor.size === 55 && oneEach(doors, wantDoor), `door shapes: ${doors.length} (need 55: 51 + 4 C, one per pinned door house)`, bagD4);
    let sOk = 0, dOk = 0; const exS = [], exD = [];
    for (const id of wantDoor) {
      const [sd, , , , [ks, j]] = PIN74[id], E = edges74(ringW(id)), es = runEdges(E, ks, sd), isC = H73.get(id).profile === 'C';
      const dpart = doors.find((p) => p.id === id), spart = stoops.find((p) => p.id === id);
      if (dpart) {                       // door centre -> nearest run edge -> u from that edge's mesh uv
        const vs = vertsOf(dpart), cx = vs.reduce((t, v) => t + v[0], 0) / vs.length, cz = vs.reduce((t, v) => t + v[2], 0) / vs.length;
        const dist = (e) => { const t = Math.max(0, Math.min(e.L, (cx - e.a[0]) * e.ux[0] + (cz - e.a[1]) * e.ux[1])); return Math.hypot(e.a[0] + t * e.ux[0] - cx, e.a[1] + t * e.ux[1] - cz); };
        const e = es.reduce((a, b) => (dist(b) < dist(a) ? b : a)), f = frame(e, e.a), loc = vs.map(f), s = loc.map((v) => v[0]);
        const sc = (Math.min(...s) + Math.max(...s)) / 2, uv = uvOf.get(id) && uvOf.get(id).get(e.k), u = uv ? uv.u[0] + (uv.u[1] - uv.u[0]) * sc / e.L : NaN;
        const jj = Math.round((u - 1.3) / 2.6), bottom = Math.min(...loc.map((v) => v[2]));
        const back = Math.min(...loc.map((v) => v[1]));   // review fold: the pinned window, and the door against its own wall
        const ok = Math.abs(u - (1.3 + 2.6 * jj)) <= 0.05 && jj === j && (!isC || jj === 1) && Math.abs(back) <= 0.02 && Math.abs(bottom - (isC ? 0 : 1.5)) <= 0.02;
        if (ok) dOk++; else if (exD.length < 3) exD.push(`${id} u ${u.toFixed(2)} window ${jj} (pinned ${j}) back ${back.toFixed(2)} bottom ${bottom.toFixed(2)}`);
        if (spart && !isC) {
          const sl = vertsOf(spart).map(f), ys = sl.map((v) => v[2]), top = Math.max(...ys);
          const back = Math.min(...sl.filter((v) => Math.abs(v[2] - top) < 1e-3).map((v) => Math.abs(v[1])));
          const a0 = Math.min(...sl.map((v) => v[0])), a1 = Math.max(...sl.map((v) => v[0])), d0 = Math.min(...sl.map((v) => v[1])), d1 = Math.max(...sl.map((v) => v[1]));
          const pts = []; for (let ia = 0; ia < 5; ia++) for (let id2 = 0; id2 < 4; id2++) { const a = a0 + (a1 - a0) * ia / 4, d = d0 + 0.02 + (d1 - d0 - 0.02) * id2 / 3; pts.push([e.a[0] + a * e.ux[0] + d * e.n[0], e.a[1] + a * e.ux[1] + d * e.n[1]]); }
          const hits = ringsAll.filter(([, r]) => pts.some(([x, z]) => inPoly(x, z, r))).map(([j]) => j);
          const okS = Math.abs(Math.min(...ys)) <= 0.02 && Math.abs(top - 1.5) <= 0.05 && back <= 0.1 && hits.length === 0;
          if (okS) sOk++; else if (exS.length < 3) exS.push(`${id} low ${Math.min(...ys).toFixed(2)} top ${top.toFixed(2)} back ${back.toFixed(2)} hits ${hits.join(' ')}`);
        }
      }
    }
    assert(dOk === 55, `doors centred on their pinned window (j = 1 on C houses), against their wall, bottom at 1.5 m or 0: ${dOk}/55${exD.length ? ' e.g. ' + exD.join('; ') : ''}`, bagD4);
    assert(sOk === 51, `stoops from 0 to a 1.5 m landing, back edge within 0.1 m of the door's wall, 20 footprint points outside every outline: ${sOk}/51${exS.length ? ' e.g. ' + exS.join('; ') : ''}`, bagD4);
    // Review fold: every triangle of the details mesh faces the way its stored normal says (front faces only are drawn),
    // and every cornice has an underside (seen from the street).
    let flipped = 0; const nT = dp.length / 9;
    for (let t = 0; t < nT; t++) {
      const a = vtx(t * 3), b = vtx(t * 3 + 1), c = vtx(t * 3 + 2), e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], nv = pg.details.nor.slice(t * 9, t * 9 + 3);
      if (g[0] * nv[0] + g[1] * nv[1] + g[2] * nv[2] <= 0) flipped++;
    }
    const noUnder = cornice.filter((p) => !vertsOf(p).some((v, i, vs) => i % 3 === 0 && i + 2 < vs.length && [vs[i], vs[i + 1], vs[i + 2]].every((w) => Math.abs(w[1] - Math.min(...vs.map((x) => x[1]))) < 1e-3) && pg.details.nor[(p.start + i) * 3 + 1] < -0.99)).length;
    assert(nT > 0 && flipped === 0 && noUnder === 0, `details mesh: ${nT} triangles, ${flipped} facing against their normal; cornices without an underside: ${noUnder}`, bagD4);
    set('D4', bagD4.every((s) => s.startsWith('ok')), bagD4.join(' | '));
  } catch (e) { for (const k of ['D1', 'D2', 'D3', 'D4', 'D5']) if (results[k].status === 'not run') set(k, false, 'error: ' + e.message); }

  // ---------- Plan 75: L1 church shape, L2 gable face, L3 heights copied from landmarks75.csv ----------
  try {
    const bagL1 = [], bagL2 = [], bagL3 = [];
    const ck = churchPieces();
    const page = await open('?view=overview');
    const info = await page.evaluate((id) => {
      const ms = [], any = [];
      window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true) { any.push(o); if (o.userData.id === id) ms.push(o); } });
      const c = window.__scene3d.church || null;
      if (ms.length !== 1) return { n: ms.length, c };
      const m = ms[0], g = m.geometry, other = any.find((o) => o !== m);
      m.updateMatrixWorld(true);
      const e = m.matrixWorld.elements, p = g.attributes.position, uv = g.attributes.uv, pos = [], uvs = [];
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
        uvs.push(uv ? uv.getX(i) : NaN, uv ? uv.getY(i) : NaN);
      }
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const tex = (k) => { const t = mats[k] && mats[k].map; return t ? { flipY: t.flipY, wrapS: t.wrapS, wrapT: t.wrapT, rep: [t.repeat.x, t.repeat.y], off: [t.offset.x, t.offset.y], rot: t.rotation, w: t.image && t.image.width, h: t.image && t.image.height } : null; };
      return { n: 1, house: m.userData.house === true, sameParent: !!other && other.parent === m.parent, indexed: !!g.index, count: p.count,
        groups: g.groups.map((q) => ({ start: q.start, count: q.count, mi: q.materialIndex })), nMats: mats.length, pos, uvs, tex1: tex(1), tex2: tex(2), c };
    }, CH.id);
    // ---- L1 ----
    assert(info.n === 1 && !info.house && info.sameParent, `church ${CH.id}: meshes ${info.n} (need 1), marked as a house: ${!!info.house}, in the buildings group: ${!!info.sameParent}`, bagL1);
    const c = info.c;
    if (info.n === 1 && c && Array.isArray(c.pieces)) {
      const names = ['nave', 'naveRoof', 'south', 'north', 'gable', 'gableRoof', 'spire', 'pinnacle0', 'pinnacle1', 'pinnacle2', 'pinnacle3'];
      const got = c.pieces.map((q) => q.name).sort(), want = [...names].sort();
      assert(JSON.stringify(got) === JSON.stringify(want), `pieces listed: ${got.join(', ')}`, bagL1);
      const ranges = [...c.pieces].sort((a, b) => a.start - b.start); let at = 0, contig = true;
      for (const r of ranges) { if (r.start !== at || r.count <= 0) contig = false; at = r.start + r.count; }
      assert(!info.indexed && contig && at === info.count, `piece vertex ranges cover every vertex once: ${contig && at === info.count} (${at}/${info.count}), non-indexed: ${!info.indexed}`, bagL1);
      const gs = [...info.groups].sort((a, b) => a.start - b.start); let ga = 0, gc = true;
      for (const q of gs) { if (q.start !== ga || q.count % 3 || q.mi < 0 || q.mi >= info.nMats) gc = false; ga = q.start + q.count; }
      assert(gc && ga === info.count, `material groups cover every triangle once: ${gc && ga === info.count} (${ga / 3}/${info.count / 3} triangles)`, bagL1);
      // back cut: parallel to edge 28-29 within 1 degree, 7.0 m (within 0.05) behind vertex 25, on the rear side
      const bc = c.cuts && c.cuts.back, V = ck.R[CH.ring.back];
      if (bc) {
        const ld = [-bc.n[1], bc.n[0]], ln = Math.hypot(...ld), cosA = Math.abs(ld[0] * ck.u[0] + ld[1] * ck.u[1]) / ln;
        const ang = Math.acos(Math.min(1, cosA)) * 180 / Math.PI;
        const nn = [bc.n[0] / Math.hypot(...bc.n), bc.n[1] / Math.hypot(...bc.n)];
        const dist = Math.abs((V[0] - bc.p[0]) * nn[0] + (V[1] - bc.p[1]) * nn[1]), rear = (bc.p[0] - V[0]) * ck.nb[0] + (bc.p[1] - V[1]) * ck.nb[1] > 0;
        assert(ang <= 1 && Math.abs(dist - CH.depth) <= 0.05 && rear, `back cut ${ang.toFixed(2)} deg off edge 28-29, ${dist.toFixed(3)} m from vertex 25 (need ${CH.depth}), behind it: ${rear}`, bagL1);
      } else assert(false, 'page lists no back cut', bagL1);
      const vtx = (r) => { const out = []; for (let i = r.start; i < r.start + r.count; i++) out.push([info.pos[i * 3], info.pos[i * 3 + 1], info.pos[i * 3 + 2]]); return out; };
      const piece = Object.fromEntries(c.pieces.map((q) => [q.name, vtx(q)]));
      const top = (vs) => Math.max(...vs.map((v) => v[1]));
      let tot = 0;
      for (const k of ['nave', 'south', 'gable', 'north']) {
        const exp = ck.pieces[k], h = polyHealth(exp); tot += polyArea(exp);
        const bot = (piece[k] || []).filter((v) => Math.abs(v[1]) < 0.01).map((v) => [v[0], v[2]]);
        const near = (p, set) => set.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 0.05);
        const missE = exp.filter((p) => !near(p, bot)).length, extra = bot.filter((p) => !near(p, exp)).length;
        assert(bot.length > 0 && missE === 0 && extra === 0, `${k}: footprint vs the check's own clip: ${exp.length} corners, ${missE} missing, ${extra} page points off it`, bagL1);
        assert(h.ok, `${k}: simple ${h.crossings === 0}, shortest edge ${h.minEdge.toFixed(2)} m, sharpest turn ${h.worst.toFixed(0)} deg (need <= 150)`, bagL1);
      }
      // the check's own pieces must equal the values pinned in landmarks75.csv at step 0 (cut, piece areas, pinnacle corners)
      const csvRows = existsSync(CH.csv) ? readFileSync(CH.csv, 'utf8').split(/\r?\n/) : [];
      const num = (re) => { for (const l of csvRows) { const m = l.match(re); if (m) return m.slice(1).map(Number); } return null; };
      const cp = num(/^cut,back_cut,.*point (-?[\d.]+);(-?[\d.]+), normal (-?[\d.]+);(-?[\d.]+)/);
      const okCut = cp && Math.hypot(cp[0] - ck.cut[0], cp[1] - ck.cut[1]) <= 0.05 && Math.hypot(cp[2] - ck.nb[0], cp[3] - ck.nb[1]) <= 0.001;
      const badA = ['nave', 'south', 'gable', 'north'].filter((k) => { const a = num(new RegExp(`^piece_area,${k},(-?[\\d.]+)`)); return !a || Math.abs(a[0] - polyArea(ck.pieces[k])) > 0.05; });
      const pc = num(/^pinnacle,north_tower_corners,"ring 24; ring 29; back-cut crossings (-?[\d.]+),(-?[\d.]+); (-?[\d.]+),(-?[\d.]+)"/);
      const backC = ck.pieces.north.filter((p) => Math.abs((p[0] - ck.cut[0]) * ck.nb[0] + (p[1] - ck.cut[1]) * ck.nb[1]) < 1e-6);
      const okPc = pc && backC.length === 2 && [[pc[0], pc[1]], [pc[2], pc[3]]].every((q) => backC.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 0.05));
      assert(!!okCut && badA.length === 0 && !!okPc, `check's pieces equal landmarks75.csv: back cut ${!!okCut}, piece areas ${badA.length ? 'off ' + badA.join(', ') : 'all 4'}, pinnacle back corners ${!!okPc}`, bagL1);
      const outA = polyArea(ck.R);
      assert(Math.abs(tot - outA) <= 0.1, `piece areas ${tot.toFixed(2)} m2 vs outline ${outA.toFixed(2)} m2 (page toX/toZ)`, bagL1);
      const tops = { nave: CH.h.naveEave, south: CH.h.southEave, gable: CH.h.gableEave, north: CH.h.northTop, naveRoof: CH.h.naveRidge, gableRoof: CH.h.gablePeak, spire: CH.h.spireApex,
        pinnacle0: CH.h.pinnacleTop, pinnacle1: CH.h.pinnacleTop, pinnacle2: CH.h.pinnacleTop, pinnacle3: CH.h.pinnacleTop };
      const offTop = Object.entries(tops).filter(([k, h]) => !piece[k] || Math.abs(top(piece[k]) - h) > 0.1).map(([k]) => `${k} ${piece[k] ? top(piece[k]).toFixed(2) : '-'}/${tops[k]}`);
      assert(offTop.length === 0, `piece tops at their pinned heights: ${offTop.length ? 'off ' + offTop.join(', ') : 'all 11'}`, bagL1);
      if (piece.spire) {
        const ap = piece.spire.reduce((a, v) => (v[1] > a[1] ? v : a));
        assert(inPoly(ap[0], ap[2], ck.pieces.south), `spire apex (${ap[0].toFixed(2)}, ${ap[2].toFixed(2)}) over the south tower: ${inPoly(ap[0], ap[2], ck.pieces.south)}`, bagL1);
      }
      const onCut = (p) => Math.abs((p[0] - ck.cut[0]) * ck.nb[0] + (p[1] - ck.cut[1]) * ck.nb[1]) < 1e-6;
      const corners = [...CH.ring.pinFront.map((i) => ck.R[i]), ...ck.pieces.north.filter(onCut)];
      const used = new Set(); let onCorner = 0;
      for (const k of ['pinnacle0', 'pinnacle1', 'pinnacle2', 'pinnacle3']) {
        const base = (piece[k] || []).filter((v) => Math.abs(v[1] - CH.h.northTop) < 0.01);
        const j = corners.findIndex((q, ix) => !used.has(ix) && base.some((v) => Math.hypot(v[0] - q[0], v[2] - q[1]) <= 0.05));
        if (j >= 0) { used.add(j); onCorner++; }
      }
      assert(corners.length === 4 && onCorner === 4, `pinnacles standing on the 4 pinned north tower corners at ${CH.h.northTop} m: ${onCorner} (corners found ${corners.length})`, bagL1);
      // ---- L2: gable face ----
      const gp = ck.pieces.gable, tOf = (p) => (p[0] - ck.R[CH.ring.back][0]) * ck.nb[0] + (p[1] - ck.R[CH.ring.back][1]) * ck.nb[1];
      let fe = null; gp.forEach((a, i) => { const b = gp[(i + 1) % gp.length], t = (tOf(a) + tOf(b)) / 2; if (!fe || t < fe.t) fe = { a, b, t }; });
      if (Math.hypot(fe.a[0] - ck.R[CH.ring.crossN][0], fe.a[1] - ck.R[CH.ring.crossN][1]) < 1e-6) fe = { a: fe.b, b: fe.a, t: fe.t };   // run south to north: from the cross cut through 21 to vertex 23
      const FL = Math.hypot(fe.b[0] - fe.a[0], fe.b[1] - fe.a[1]), fu = [(fe.b[0] - fe.a[0]) / FL, (fe.b[1] - fe.a[1]) / FL];
      const tris = []; for (const q of info.groups) if (q.mi === 2) for (let i = q.start; i < q.start + q.count; i += 3) tris.push([i, i + 1, i + 2]);
      const P3 = (i) => [info.pos[i * 3], info.pos[i * 3 + 1], info.pos[i * 3 + 2]], UV = (i) => [info.uvs[i * 2], info.uvs[i * 2 + 1]];
      let offFace = 0;
      for (const t of tris) for (const i of t) { const p = P3(i), s = (p[0] - fe.a[0]) * fu[0] + (p[2] - fe.a[1]) * fu[1], d = Math.abs((p[0] - fe.a[0]) * fu[1] - (p[2] - fe.a[1]) * fu[0]); if (d > 0.05 || s < -0.05 || s > FL + 0.05) offFace++; }
      assert(info.nMats >= 3 && tris.length > 0 && offFace === 0, `gable face slot [2]: ${tris.length} triangles, ${offFace} vertices off the gable's front edge (${FL.toFixed(2)} m)`, bagL2);
      const t2 = info.tex2;
      assert(!!t2 && t2.wrapS === 1001 && t2.wrapT === 1001 && t2.rot === 0 && t2.flipY === true, `gable face texture clamped (ClampToEdge both ways), no rotation, flipY (canvas row 0 = top): ${!!t2 && t2.wrapS === 1001 && t2.wrapT === 1001 && t2.flipY === true}`, bagL2);
      const samples = [];
      for (const [tag, pin] of [['rose window', CH.rose], ['door', CH.door]]) {
        const P = [fe.a[0] + pin.u * FL * fu[0], pin.h, fe.a[1] + pin.u * FL * fu[1]];
        let hit = null;
        for (const t of tris) {
          const [A, B, C] = t.map(P3), v0 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v1 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]], v2 = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
          const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), den = d00 * d11 - d01 * d01;
          if (Math.abs(den) < 1e-12) continue;
          const b1 = (d11 * d20 - d01 * d21) / den, b2 = (d00 * d21 - d01 * d20) / den, b0 = 1 - b1 - b2;
          const q = [A[0] + b1 * v0[0] + b2 * v1[0], A[1] + b1 * v0[1] + b2 * v1[1], A[2] + b1 * v0[2] + b2 * v1[2]];
          if (Math.min(b0, b1, b2) < -1e-4 || Math.hypot(q[0] - P[0], q[1] - P[1], q[2] - P[2]) > 0.05) continue;
          const [ua, ub, uc] = t.map(UV); hit = [b0 * ua[0] + b1 * ub[0] + b2 * uc[0], b0 * ua[1] + b1 * ub[1] + b2 * uc[1]]; break;
        }
        if (!hit) { assert(false, `${tag}: pinned point (u ${pin.u}, ${pin.h} m) not on the gable face`, bagL2); continue; }
        const want = [pin.u, pin.h / CH.h.gablePeak];
        assert(Math.abs(hit[0] - want[0]) <= 0.01 && Math.abs(hit[1] - want[1]) <= 0.01, `${tag}: uv (${hit[0].toFixed(3)}, ${hit[1].toFixed(3)}) at the pinned rule (${want[0].toFixed(3)}, ${want[1].toFixed(3)})`, bagL2);
        const tu = Math.min(1, Math.max(0, hit[0] * t2.rep[0] + t2.off[0])), tv = Math.min(1, Math.max(0, hit[1] * t2.rep[1] + t2.off[1]));
        samples.push({ tag, tu, tv });
      }
      const px = await page.evaluate(({ id, samples }) => {
        let m = null; window.__scene3d.scene.traverse((o) => { if (o.isMesh && o.userData && o.userData.building === true && o.userData.id === id) m = o; });
        const read = (img) => { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); return g.getImageData(0, 0, cv.width, cv.height); };
        const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const f = read(m.material[2].map.image), out = samples.map((s) => { const x = Math.min(f.width - 1, Math.floor(s.tu * f.width)), y = Math.min(f.height - 1, Math.floor((1 - s.tv) * f.height)); return { tag: s.tag, l: lum(f.data, (y * f.width + x) * 4) }; });
        const w = read(m.material[1].map.image); let dark = 0; for (let i = 0; i < w.data.length; i += 4) if (lum(w.data, i) < 80) dark++;
        return { out, wallDark: dark, wallPx: w.width * w.height };
      }, { id: CH.id, samples }).catch((e) => ({ err: e.message }));
      if (px.err) assert(false, 'texture read: ' + px.err, bagL2);
      else {
        for (const s of px.out) assert(s.l < 80, `${s.tag}: texture reads dark there (luminance ${s.l.toFixed(0)}, need < 80)`, bagL2);
        assert(px.wallDark === 0, `wall slot [1] texture has no rose window: ${px.wallDark} dark pixels of ${px.wallPx} (one full repeat)`, bagL2);
      }
    } else { assert(false, 'page lists no church pieces (window.__scene3d.church)', bagL1); assert(false, 'no church mesh to read', bagL2); }
    // ---- L3: copy check, page heights = landmarks75.csv ----
    const rows = existsSync(CH.csv) ? readFileSync(CH.csv, 'utf8').split(/\r?\n/).map((l) => l.split(',')) : [];
    const csvH = Object.fromEntries(rows.filter((r) => r[0] === 'height').map((r) => [r[1], Number(r[2])]));
    const ph = (c && c.heights) || {};
    const badL3 = Object.entries(CH_CSV_KEYS).filter(([k, ck2]) => !(Math.abs(CH.h[k] - csvH[ck2]) <= 0.005 && Math.abs(ph[k] - csvH[ck2]) <= 0.005)).map(([k, ck2]) => `${k} pinned ${CH.h[k]} page ${ph[k]} csv ${csvH[ck2]}`);
    assert(rows.length > 0 && badL3.length === 0, `heights: check pins, page and landmarks75.csv agree on ${Object.keys(CH_CSV_KEYS).length - badL3.length}/${Object.keys(CH_CSV_KEYS).length}${badL3.length ? ' (' + badL3.join('; ') + ')' : ''}`, bagL3);
    set('L1', bagL1.every((s) => s.startsWith('ok')), bagL1.join(' | '));
    set('L2', bagL2.every((s) => s.startsWith('ok')), bagL2.join(' | '));
    set('L3', bagL3.every((s) => s.startsWith('ok')), bagL3.join(' | '));
    await page.close();
  } catch (e) { for (const k of ['L1', 'L2', 'L3']) if (results[k].status === 'not run') set(k, false, 'error: ' + e.message); }

  // ---------- K6: screenshot from the south gate along the park's long axis, for Stephen (no pixel test) ----------
  try {
    const page = await open('?cam=-38.2,63.3,25');
    await hideAllButCanvas(page);
    await page.waitForTimeout(300);
    writeFileSync(join(HERE, 'screenshot-park.png'), Buffer.from(await canvasShot(page), 'base64'));
    await page.close();
  } catch (e) { console.log('K6 screenshot not saved: ' + e.message); }

  // ---------- F2: windows on the right building (pinned street view) ----------
  try {
    const bag = [];
    const page = await open(`?cam=${F2_CAM.x},${F2_CAM.z},${F2_CAM.bearing}`);
    const c = await page.evaluate(() => { const c = window.__scene3d.camera; c.updateMatrixWorld(true); return { x: c.position.x, z: c.position.z, y: c.position.y }; });
    assert(Math.hypot(c.x - F2_CAM.x, c.z - F2_CAM.z) < 0.5 && Math.abs(c.y - 1.7) < 0.01, `?cam puts the eye at (${c.x.toFixed(1)}, ${c.y.toFixed(2)}, ${c.z.toFixed(1)})`, bag);
    const shot = await canvasShot(page);
    writeFileSync(join(HERE, 'screenshot-street.png'), Buffer.from(shot, 'base64'));
    const stats = {};
    for (const [tag, id] of [['wood', F2_WOOD], ['brick', F2_BRICK]]) {
      const f = byId.get(id); const ring = f.geometry.coordinates[0].map(([lo, la]) => [toX(lo), toZ(la)]);
      // facing-wall point: middle of the outline edge (at least 3 m long) whose middle is nearest the camera, 3 m up
      let best = null;
      for (let i = 0; i < ring.length - 1; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[i + 1];
        if (Math.hypot(bx - ax, bz - az) < 3) continue;
        const px = (ax + bx) / 2, pz = (az + bz) / 2; const d = Math.hypot(px - F2_CAM.x, pz - F2_CAM.z);
        if (!best || d < best.d) best = { d, px, pz };
      }
      const h = /wood/.test(f.properties.materials || '') ? 7 : 10.5;
      const proj = await page.evaluate(({ pts }) => {
        const c = window.__scene3d.camera; c.updateMatrixWorld(true);
        const V = c.matrixWorldInverse.elements, Pm = c.projectionMatrix.elements;
        const W = window.innerWidth, H = window.innerHeight;
        return pts.map(([x, y, z]) => {
          const vx = V[0] * x + V[4] * y + V[8] * z + V[12], vy = V[1] * x + V[5] * y + V[9] * z + V[13], vz = V[2] * x + V[6] * y + V[10] * z + V[14];
          const cx = Pm[0] * vx + Pm[4] * vy + Pm[8] * vz + Pm[12], cy = Pm[1] * vx + Pm[5] * vy + Pm[9] * vz + Pm[13], cw = Pm[3] * vx + Pm[7] * vy + Pm[11] * vz + Pm[15];
          return { sx: (cx / cw + 1) / 2 * W, sy: (1 - cy / cw) / 2 * H, front: cw > 0 };
        });
      }, { pts: [[best.px, 3, best.pz], ...ring.flatMap(([x, z]) => [[x, 0, z], [x, h, z]])] });
      const tgt = proj[0];
      const fr = proj.slice(1).filter((p) => p.front);
      if (!fr.length || !tgt.front) { assert(false, `${tag} ${id}: not in front of the camera`, bag); continue; }
      const rect = { x0: Math.max(0, Math.min(...fr.map((p) => p.sx))), x1: Math.min(1280, Math.max(...fr.map((p) => p.sx))), y0: Math.max(0, Math.min(...fr.map((p) => p.sy))), y1: Math.min(800, Math.max(...fr.map((p) => p.sy))) };
      // raycast through the patch via the page's click card, after the screenshot
      await page.mouse.click(tgt.sx, tgt.sy); await page.waitForTimeout(300);
      const card = await page.evaluate(() => { const el = document.getElementById('card'); return el && !el.hidden ? el.textContent : ''; });
      await page.keyboard.press('Escape');
      assert(card.includes(String(id)), `${tag} ${id}: click at its facing wall (${tgt.sx.toFixed(0)}, ${tgt.sy.toFixed(0)}) hits it`, bag);
      stats[tag] = { rect, s: await blank.evaluate(async ({ b64, rect, pane, bw, ww, tol }) => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
        const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
        const sx = img.width / 1280, sy = img.height / 800;
        const x0 = Math.floor(rect.x0 * sx), y0 = Math.floor(rect.y0 * sy), w = Math.max(1, Math.floor((rect.x1 - rect.x0) * sx)), h = Math.max(1, Math.floor((rect.y1 - rect.y0) * sy));
        const d = g.getImageData(x0, y0, w, h).data; let np = 0, nb = 0, nw = 0; const n = w * h;
        const near = (i, k) => Math.abs(d[i] - k[0]) <= tol && Math.abs(d[i + 1] - k[1]) <= tol && Math.abs(d[i + 2] - k[2]) <= tol;
        for (let i = 0; i < d.length; i += 4) { /* pane tolerance 15, tighter than TOL, so shaded doors (~[45,29,19]) don't count */ if (Math.abs(d[i] - pane[0]) <= 15 && Math.abs(d[i + 1] - pane[1]) <= 15 && Math.abs(d[i + 2] - pane[2]) <= 15) np++; if (near(i, bw)) nb++; if (near(i, ww)) nw++; }
        return { pane: np / n, brick: nb / n, wood: nw / n, n };
      }, { b64: shot, rect, pane: PANE_SCREEN, bw: BRICK_WALL_SCREEN, ww: WOOD_WALL_SCREEN, tol: TOL }) };
      const s = stats[tag].s;
      assert(s.pane >= 0.03, `${tag} ${id}: pane pixels ${(100 * s.pane).toFixed(1)}% of its screen rectangle (need >= 3%)`, bag);
    }
    if (stats.wood && stats.brick) {
      assert(stats.brick.s.brick > stats.wood.s.brick && stats.wood.s.wood > stats.brick.s.wood && stats.brick.s.brick >= 0.05 && stats.wood.s.wood >= 0.05,
        `wall colours: brick rect brick ${(100 * stats.brick.s.brick).toFixed(1)}% / wood ${(100 * stats.brick.s.wood).toFixed(1)}%; wood rect wood ${(100 * stats.wood.s.wood).toFixed(1)}% / brick ${(100 * stats.wood.s.brick).toFixed(1)}%`, bag);
    }
    set('F2', bag.every((s) => s.startsWith('ok')), bag.join(' | '));
    await page.close();
  } catch (e) { set('F2', false, 'error: ' + e.message); }

  // ---------- F6: drawing time vs ?plain=1 (plan 72: render + 1-pixel readPixels, median of 5 pairs) ----------
  try {
    const drawMs = async (q) => {
      const page = await open(q);
      await page.waitForTimeout(500);
      const m = await page.evaluate(() => {   // one blocking block, so the page's own draw loop can't interleave
        const { renderer: r, scene, camera } = window.__scene3d; const gl = r.getContext(); const px = new Uint8Array(4);
        const one = () => { const t = performance.now(); r.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };   // readPixels waits for the drawing; gl.finish does not here
        for (let i = 0; i < 5; i++) one();
        const ts = []; for (let i = 0; i < 40; i++) ts.push(one()); ts.sort((a, b) => a - b); return ts[20];
      });
      await page.close(); return m;
    };
    const pairs = [];
    for (let k = 0; k < 5; k++) { const plain = await drawMs('?plain=1'), full = await drawMs(''); pairs.push({ plain, full, ratio: full / plain }); }
    const med = [...pairs].sort((a, b) => a.ratio - b.ratio)[2].ratio;
    set('F6', med < 2, `median ratio of 5 pairs ${med.toFixed(2)} (need < 2.00); pairs ${pairs.map((p) => `${p.full.toFixed(1)}/${p.plain.toFixed(1)}=${p.ratio.toFixed(2)}`).join(', ')}`);
  } catch (e) { set('F6', false, 'error: ' + e.message); }

  // ---------- P6 (runtime part) + response checks + console ----------
  const bad = requests.filter((u) => {
    if (u.startsWith('data:')) return false;
    const url = new URL(u);
    return !(url.origin === BASE && ALLOWED_PATHS.has(url.pathname));
  });
  const cookies = await ctx.cookies();
  const rp = responses.get(PAGE_PATH), rj = responses.get(JSON_PATH), rt = responses.get(THREE_PATH);
  const respOk = rp && rp.status === 200 && /text\/html/.test(rp.type)
    && rj && rj.status === 200 && /application\/json/.test(rj.type)
    && rt && rt.status === 200 && /javascript/.test(rt.type);
  const p6bag = [];
  assert(p6code, p6detail, p6bag);
  assert(bad.length === 0, `requests: ${requests.length} total, ${bad.length} to other hosts/paths${bad.length ? ' ' + bad.slice(0, 5).join(' ') : ''}`, p6bag);
  assert(cookies.length === 0, `cookies: ${cookies.length}`, p6bag);
  assert(!!respOk, `responses: page ${rp && rp.status} ${rp && rp.type}; json ${rj && rj.status} ${rj && rj.type}; three ${rt && rt.status} ${rt && rt.type}`, p6bag);
  assert(consoleBad.length === 0, `console clean${consoleBad.length ? ': ' + consoleBad.slice(0, 5).join(' || ') : ''}`, p6bag);
  set('P6', p6bag.every((s) => s.startsWith('ok')), p6bag.join(' | '));
  // A dirty console also fails P3 (P3 requires a clean console).
  if (consoleBad.length && results.P3.status === 'passed') set('P3', false, results.P3.detail + ' | FAIL console not clean');

  await browser.close();
  server.kill();
  finish();
}

main().catch((e) => { console.error(e); finish(1); });
