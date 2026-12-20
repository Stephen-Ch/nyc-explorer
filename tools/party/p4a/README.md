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
