# Party site phone tests (plan NYE-1 amendment A1, P4a)

Independent Chromium (iPhone 13) tests of the built party site. They test only the public site; no private data.

1. Build: `node tools/party/build-site.mjs <work dir>` (needs the work dir's out/ files; see build notes).
2. Serve: `node tools/party/serve.mjs <work dir>/site 8799 &`
3. Run from a scratch folder (results are written to the current folder, or P4A_OUT):
   `node /path/to/tools/party/p4a/p4a.cjs [routes choices unknown geo stale addr privacy water]`
   and `node /path/to/tools/party/p4a/smoke.cjs`.

Dec 20 result: all sections pass except 12 `routes` cases that move My location 2 km within 60 s; the app
reuses a fix up to 60 s old (maximumAge in plan A1), so those are a test artefact, not an app bug.
Case "9999 Broadway" was replaced by "351 5th Ave" in `choices` after fix F1 (Marble Hill numbers are off the map).

## A3 (demo area + route interests), Dec 20 2026
`node tools/party/p4a/a3/a3test.cjs [area edges inside interests stale cards outline]` (writes results.json to the current folder).
Known fails by design: edges "Canal St & West St" / "W 42nd St & 12th Ave" (those streets are not in the corner list);
cards: 1902 Decker Building pin sits under Bank of the Metropolis (opens from the list); outline: fit margin threshold.

## Code health panel fixes (six), Dec 22 2026
`node tools/party/p4a/panel/panel.cjs <built site dir> [card locate signal typed year name]` starts its own server. Split the
slow ones with `PART=1/5`. Before the fixes every goal had failing checks; after them all pass. Without the build's work folder,
`node tools/party/p4a/panel/overlay.mjs <older built site> <out dir>` puts the current page code over an already built site.
`a3test` and most of `p4a.cjs` are out of date (old area; interests expected on load): they fail the same way before and after.
