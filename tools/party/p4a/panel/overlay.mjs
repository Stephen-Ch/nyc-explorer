// Test helper: today's page code over an already built site, for a machine without the build's work folder.
// Usage: node overlay.mjs <built site dir, from before this change> <out dir>. The real build is build-site.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PANEL_EDITS } from '../../stories-panel-patch.mjs';
const party = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [, , base, out] = process.argv;
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(base, out, { recursive: true });
const src = path.join(party, 'site-src');
for (const f of ['index.html', '404.html', 'credits.html', '_headers', 'party.css']) fs.copyFileSync(path.join(src, f), path.join(out, f));
fs.copyFileSync(path.join(src, 'party-home.js'), path.join(out, 'js', 'party-home.js'));
for (const f of fs.readdirSync(path.join(src, 'js'))) fs.copyFileSync(path.join(src, 'js', f), path.join(out, 'js', f));
let s = fs.readFileSync(path.join(out, 'js', 'stories.js'), 'utf8');
for (const [a, b] of PANEL_EDITS) { if (s.split(a).length !== 2) throw new Error(`patch not found once: ${a}`); s = s.replace(a, () => b); }
fs.writeFileSync(path.join(out, 'js', 'stories.js'), s);
for (const f of JSON.parse(fs.readFileSync(path.join(party, 'storyfix', 'name-fixes.json'), 'utf8'))) {
  const file = path.join(out, 'content', f.era === '1877' ? 'stories.v1.json' : `stories.${f.era}.v1.json`);
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hits = d.groups.filter((g) => g.id === f.id && g.name === f.from);
  if (hits.length !== 1) throw new Error(`name fix ${f.id}: ${hits.length}`);
  hits[0].name = f.to; fs.writeFileSync(file, JSON.stringify(d, null, 2));
}
