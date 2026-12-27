# Party map to main app: what came across, and how to copy a late fix

Source: branch `claude/project-thread-bwsjjy`, folder `tools/party`. Last party commit carried here: **d2a69a7** (build b27, Dec 26 2026).

To see what is new there since: `git diff d2a69a7..origin/claude/project-thread-bwsjjy -- tools/party/site-src tools/party/*.mjs`. Copy what applies, then change the commit above.

| Party file | Here | How they differ |
|---|---|---|
| site-src/js/lookup.js, street-norm.js | wwwroot/js/ same names | Not at all. Copy the file over |
| site-src/js/party-route.js | wwwroot/js/walk-route.js | No party area. `plan` is split into `route` and `arrange`; short routes sort by interest, long ones filter |
| site-src/js/party-walk.js | wwwroot/js/walk.js | The screen is new (Dec 27 2026): one Start and End card, a search screen, no Go button, interests after the route. Only the lookups (from `placeMatches` to `nearestFirst`) can be compared line by line; copy any other fix by hand. No party area. Nothing in Today. Landmarks live in walk-landmarks.js |
| site-src/party-home.js | wwwroot/js/home.js (year names) and data-fetch.js (weak signal) | Today stays the first choice |
| a2-card-patch, stories-panel-patch, wording-patch, dates/place-dates (.mjs) | wwwroot/js/stories.js | Written in, not patched |
| site-src/party.css | wwwroot/css/site.css | Limited to `body.story-years`, the card and the route maker, so Today keeps its look |
| fixtures/p3c, p3f | tests/fixtures/lookup/ | Not at all |
| data files (addresses, corners, outline, street map) | content/, each with a .gz | Not at all. After changing one, make its .gz again: `gzip -9 -n -k -f FILE` |

Not carried yet: the points of interest of 1815 to 1864 and 1890 to 1913, the party's rewritten texts, clippings, and years on vanished places. The code reads all of them (`years`, `label`, `address`, `source_label`, `link_label`, `clip`) once the story files have them. They wait for approved texts.

Not carried on purpose: the party area, its grey mask and zoom lock, and the static build.
