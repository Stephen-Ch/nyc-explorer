// Years on places that no longer exist, e.g. "Clarendon Hotel, 1851–1909" (asked for by Stephen, Dec 23 2026).
// Data and sources: place-dates.json. The place's name is NOT changed (typing a place, saved ends and sorting match on it):
// the years ship as a separate `years` field, with `label` where the stored name already carries dates.
import fs from 'node:fs';

export const PLACE_DATES = JSON.parse(fs.readFileSync(new URL('./place-dates.json', import.meta.url), 'utf8')).places;
const YEARS = /^(about )?1[89]\d\d–(about )?(18|19|20)\d\d$/;
const byId = new Map();
for (const p of PLACE_DATES) {
  if (!YEARS.test(p.years)) throw new Error(`Place dates: bad years ${p.years} for ${p.ids}`);
  for (const id of p.ids) {
    if (byId.has(id)) throw new Error(`Place dates: ${id} listed twice`);
    byId.set(id, p);
  }
}

// Adds the years to every matching place of one map year. `seen` collects the ids found, for unusedPlaceDates().
export function applyPlaceDates(d, seen) {
  for (const g of d.groups) {
    const p = byId.get(g.id);
    if (!p) continue;
    g.years = p.years;
    if (p.label) g.label = p.label;
    seen.add(g.id);
  }
}
export const unusedPlaceDates = (seen) => [...byId.keys()].filter((id) => !seen.has(id));

// Patches for the party copies of the scripts; each [from, to] must match exactly once.
const TITLE = "`${group.label || group.name}, ${group.years}`";
export const STORIES_DATE_EDITS = [
  ['    title.textContent = group.name;\n', `    title.textContent = group.years ? ${TITLE} : group.name;\n`],
  ["button.setAttribute('aria-label', `${group.name}, ${getStoryCountLabel(group.stories.length)}`);",
    `button.setAttribute('aria-label', \`\${group.years ? ${TITLE} : group.name}, \${getStoryCountLabel(group.stories.length)}\`);`],
];
export const ROUTE_DATE_EDITS = [
  ['name: isPoint ? null : g.name, count:', 'name: isPoint ? null : g.years ? `${g.label || g.name}, ${g.years}` : g.name, count:'],
];
