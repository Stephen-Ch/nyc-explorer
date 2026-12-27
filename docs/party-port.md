# Party map to main app: what came across, and how to copy a late fix

Source: branch `claude/project-thread-bwsjjy`, folder `tools/party`. Last party commit carried here: **27bd641** (Dec 27 2026; site build b28).

To see what is new there since: `git diff 27bd641..origin/claude/project-thread-bwsjjy -- tools/party/site-src tools/party/*.mjs`. Copy what applies, then change the commit above.

| Party file | Here | How they differ |
|---|---|---|
| site-src/js/lookup.js, street-norm.js | wwwroot/js/ same names | Not at all. Copy the file over |
| site-src/js/party-route.js | wwwroot/js/walk-route.js | No party area. `plan` is `route`: it only lists and numbers the places. What shows is decided by walk-filter.js and filter-panel.js, which the party does not have |
| site-src/js/party-walk.js | wwwroot/js/walk.js | The screen is new (Dec 27 2026): one Start and End card, a search screen, no Go button, interests after the route. Only the lookups (from `placeMatches` to `nearestFirst`) can be compared line by line; copy any other fix by hand. No party area. Landmarks live in walk-landmarks.js |
| site-src/party-home.js | wwwroot/js/home.js (year names) and data-fetch.js (weak signal) | No years to choose: all years open at once, Today has its own address (/?today) |
| a2-card-patch, stories-panel-patch, wording-patch, dates/place-dates (.mjs) | wwwroot/js/stories.js | Written in, not patched |
| site-src/party.css | wwwroot/css/site.css | Limited to `body.all-points`, the card and the route maker, so Today keeps its look |
| fixtures/p3c, p3f | tests/fixtures/lookup/ | Not at all |
| data files (addresses, corners, outline, street map) | content/, each with a .gz | Not at all. After changing one, make its .gz again: `gzip -9 -n -k -f FILE` |

Points of interest come from one file with all years, `content/points-all.v1.json`, made by tools/points-all from the approved texts and kept out of git until they may be public. Not carried yet: clippings and years on vanished places. The code reads `years` (on a place), `label`, `address`, `source_label` and `clip` once that file has them.

Not carried on purpose: the party area, its grey mask and zoom lock, and the static build. From b28 and later: the b29 texts (they wait for new words) and the on/off wall tools.
