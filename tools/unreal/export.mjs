// Plan 78 S0: export the 1854 page's building blocks (page loaded with ?plain=1) to blocks-1854.json.
// Based on review 2's export_plain_r2.mjs. Reads each building's real mesh from the running page.
// Output axes: the page's own world axes, metres: x east, y up (height), z south. No conversion here.
// Each footprint ring is taken from the mesh itself (boundary edges of the ground-level cap), repeated
// corners dropped, ordered counter-clockwise seen from above (x east, north up), first corner = smallest x (then smallest z).
// Usage: node tools/unreal/export.mjs [repo root] [out.json]
// Needs Chrome at /usr/bin/google-chrome and playwright-core at /opt/node-tools (as in the cloud shell).
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/node-tools/node_modules/playwright-core');
const ROOT = resolve(process.argv[2] || '.');
const OUT = process.argv[3] || join(ROOT, 'tools/unreal/data/blocks-1854.json');
const Q = 'plain=1&view=overview';
const PORT = 8600 + Math.floor(Math.random() * 300);
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', join(ROOT, 'apps/web-mvc/wwwroot')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1500));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
let fail = [];
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/3d/union-square-1854.html?${Q}`);
  await page.waitForFunction(() => window.__scene3d && window.__scene3d.ready, null, { timeout: 60000 });
  const res = await page.evaluate(() => {
    const out = []; const problems = [];
    window.__scene3d.scene.updateMatrixWorld(true);
    window.__scene3d.scene.traverse((o) => {
      if (!o.userData || !o.userData.building) return;
      const id = o.userData.id;
      if (!o.matrixWorld.equals(new o.matrixWorld.constructor())) problems.push([id, 'mesh has a transform']);
      const p = o.geometry.attributes.position, idx = o.geometry.index;
      const n = idx ? idx.count : p.count, at = (i) => (idx ? idx.getX(i) : i);
      const key = (i) => `${(+p.getX(i).toFixed(4))},${(+p.getZ(i).toFixed(4))}`;
      const ys = new Set(), xz = new Map(), dir = new Map();
      for (let i = 0; i < p.count; i++) ys.add(+p.getY(i).toFixed(4));
      for (let t = 0; t < n; t += 3) {            // ground-level cap triangles only
        const v = [at(t), at(t + 1), at(t + 2)];
        if (!v.every((i) => Math.abs(p.getY(i)) < 1e-4)) continue;
        const k = v.map(key);
        v.forEach((i, j) => xz.set(k[j], [+p.getX(i).toFixed(4), +p.getZ(i).toFixed(4)]));
        for (let j = 0; j < 3; j++) { const a = k[j], b = k[(j + 1) % 3]; if (a === b) continue; const e = a + '|' + b; dir.set(e, (dir.get(e) || 0) + 1); }
      }
      const next = new Map(); let bad = false;
      for (const [e, c] of dir) { const [a, b] = e.split('|'); if (dir.has(b + '|' + a)) continue; if (c !== 1 || next.has(a)) bad = true; next.set(a, b); }
      const start = [...next.keys()][0], ring = []; let cur = start;
      for (let s = 0; s <= next.size && cur !== undefined; s++) { ring.push(xz.get(cur)); cur = next.get(cur); if (cur === start) break; }
      if (bad || cur !== start || ring.length !== next.size || ring.length !== xz.size) problems.push([id, 'ring not one simple loop']);
      out.push({ id, top: Math.max(...ys), levels: ys.size, house: !!o.userData.house, church: !!o.userData.church, ring });
    });
    return { out, problems, plain: new URLSearchParams(location.search).get('plain') };
  });
  fail = res.problems;
  if (res.plain !== '1') fail.push(['page', 'not loaded with plain=1']);
  const area = (r) => r.reduce((s, [x, z], i) => { const [x2, z2] = r[(i + 1) % r.length]; return s + (x * (-z2) - x2 * (-z)); }, 0) / 2; // north = -z
  const buildings = res.out.map((b) => {
    if (b.levels !== 2) fail.push([b.id, 'not one prism']);
    let ring = b.ring; if (area(ring) < 0) ring = ring.slice().reverse();     // counter-clockwise seen from above
    const lo = ring.reduce((m, p, i) => (p[0] < ring[m][0] || (p[0] === ring[m][0] && p[1] < ring[m][1]) ? i : m), 0);
    ring = ring.slice(lo).concat(ring.slice(0, lo));
    return { id: b.id, top: b.top, house: b.house, church: b.church, ring };
  }).sort((a, c) => a.id - c.id);
  if (new Set(buildings.map((b) => b.id)).size !== buildings.length) fail.push(['page', 'repeated ids']);
  let commit = 'unknown'; try { commit = execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim(); } catch {}
  const doc = { about: 'Plan 78 page export: 1854 Union Square blocks as the browser page draws them with ?plain=1',
    page: 'apps/web-mvc/wwwroot/3d/union-square-1854.html?' + Q, commit,
    axes: 'metres; x east, y up, z south (page world axes); ring = ground corners [x, z], counter-clockwise seen from above, repeated corners dropped; top = roof height',
    count: buildings.length, buildings };
  if (fail.length) { console.error('EXPORT FAILED', JSON.stringify(fail.slice(0, 10))); process.exitCode = 1; }
  else { writeFileSync(OUT, JSON.stringify(doc, null, 0) + '\n'); console.log(`wrote ${OUT}: ${buildings.length} buildings, commit ${commit.slice(0, 7)}`); }
} finally { await browser.close(); srv.kill(); }
