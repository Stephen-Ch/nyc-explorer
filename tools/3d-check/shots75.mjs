// Plan 75: screenshots of the Church of the Puritans for Stephen's look, beside the Smillie print and the photo. No pass/fail.
// Run from the repo root:  node tools/3d-check/shots75.mjs   -> tools/3d-check/shot75-*.png
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WWW = join(resolve(HERE, '..', '..'), 'apps', 'web-mvc', 'wwwroot');
const PORT = 8000 + Math.floor(Math.random() * 900);
const SHOTS = { west: '-22,-2,300', front: '-20,-31,268', south: '-60,8,330' };   // ?cam=x,z,bearing (0 = north, + = east): from the square looking at the church

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: WWW, stdio: 'ignore' });
process.on('exit', () => { try { server.kill(); } catch {} });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
for (const [tag, cam] of Object.entries(SHOTS)) {
  await page.goto(`http://127.0.0.1:${PORT}/3d/union-square-1854.html?cam=${cam}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__scene3d && window.__scene3d.ready === true, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  writeFileSync(join(HERE, `shot75-${tag}.png`), await page.screenshot());
  console.log(`saved shot75-${tag}.png (cam ${cam})`);
}
await browser.close();
server.kill();
