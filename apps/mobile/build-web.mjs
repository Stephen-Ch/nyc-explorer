// Builds the self-check pages into www/, which Capacitor copies into both phone apps.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, 'selfcheck');
const out = path.join(here, 'www');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'second.html', 'map-crop.pmtiles']) {
  fs.copyFileSync(path.join(src, file), path.join(out, file));
}
await build({
  entryPoints: [path.join(src, 'main.js'), path.join(src, 'second.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  loader: { '.png': 'dataurl' },
  outdir: out,
});
console.log('Built www/: ' + fs.readdirSync(out).sort().join(', '));
