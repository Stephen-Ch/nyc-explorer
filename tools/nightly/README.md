# Nightly export and alarm (plan 47)

Every night the research tabs of the tracker are copied into the Neon database through "the door" (schema `api`,
migration 0006). Two standalone Apps Script projects, both owned by schurchville@gmail.com, time zone America/New_York.

| File | Project | What it does |
|---|---|---|
| `export.gs` + `appsscript.json` | NYC nightly export | 1-5am: copy the tracker, send each tab to `api.put_tab`, write one status row per run |
| `alarm.gs` + `alarm.appsscript.json` (paste as `appsscript.json`) | NYC nightly alarm | 7:00am: email if the newest status row is not all good; Mondays a still-alive email. No key, no database |
| `verify.sql` | (attended SQL) | Done-proof: row hashes from the database, to compare with `verifyNow()` |
| `verify-combined.sql` | (attended SQL) | Plan 60: one combined hash per tab, to compare with the `verify-combined <TAB>` rows and the pull |
| `../keys/keygen.mjs` | (Stephen's PC) | Makes the one signing key; writes `db/jwks/nyc-nightly.json`, prints the private key once |

## Install (plan 47 step 4 with amendment A3, attended, about 10 minutes)
1. Status spreadsheet "NYC nightly status" with tabs `status`, `verify`, `alarm`, `selftest` (made by Claude Nov 18 2026).
2. Export project: paste `export.gs` and `appsscript.json`; set `CLIENT_VERSION` to the commit. Script Properties:
   `DB_URL` (Data API URL ending `/rest/v1`), `PRIVATE_KEY` (from keygen), `TRACKER_ID`, `STATUS_SHEET_ID`. Authorize.
   NO triggers yet: nothing may run on its own before test 13g passes.
3. Verify tab columns: run, tab, key, sha256; a run counts only once its `#complete` row is written.
4. Alarm project: paste `alarm.gs` and `alarm.appsscript.json` (as `appsscript.json`). Script Properties:
   `STATUS_SHEET_ID`, `EXPECTED_TABS` = `STORIES,DELIGHTS,INDEX,STORY_TEXT,PLACE_HOOKS,PEOPLE,NAME_LINKS,NUMBER_MAP`.
   Authorize. NO triggers yet.
5. Test 13g (A3): run `selfTest()` from the editor. It calls `tonight()`, `put_tab` for tab `SELFTEST_13G` (must come back
   STOPPED "not on the list"), `record_result` (one WAIT for NUMBER_MAP), and measures STORIES (must be under 1 MB).
   Results land in the `selftest` tab; red in the editor means a check failed. A 404 on `tonight()` = stale schema cache
   (change one Data API setting); a 404 on the others = wrong argument names (code bug).
6. Check no NYC research task is running, then run `verifyNow()` once. Claude runs `verify.sql` (read only) and compares.
7. Only if 5 and 6 pass: export triggers `nightly` daily at 1, 2, 3, 4 and 5am; alarm triggers `dailyCheck` daily 7:00am,
   `weeklyAlive` daily 7:05am.

Session start (NYC): Claude reads both tabs of the status sheet (`status`, `alarm`) with the Sheets connector and runs `node tools/nightly/session-check.mjs <file.json>` on them. It applies the alarm's own rules to `status`, and reports an alarm with no `checked` row in 26 hours or a `mail error` in 7 days. Wired into the session start and the 7:30am outside check in step 4, when the sheet exists.

## Hand-run tools (plan 47 finish S2)
- `verifyNow()`: export from a fresh copy, then the verify rows; holds the script lock until `#complete`. Verify rows are
  written in bulk (5,000 rows per write, `#complete` last and alone); trailing blank header columns are dropped, a blank
  header between real ones stops the run.
- `verifyOnly()`: the verify rows with NO export, labelled with the copy id(s) of tonight's good rows; stops unless every
  tab is good. No database write, so it runs while paused. Pause the tracker-writing tasks first.
- `monitorCheck()`: read-only; writes each tab's status, reason and hours from `tonight()` to `selftest`, then a `#monitor`
  row (tabs not good, and the answer in the status-row shape for `session-check.mjs`).
- `drillStopRun()`: drills 2 and 3 on import-try only (`DB_URL` must be exactly the import-try URL). Reads Script
  Properties `DRILL_TAB` and `DRILL_KEY`, sends that tab minus that key through `put_tab`, logs the answer to `selftest`.
  Delete both properties after the drills.
- Migration 0007 (`db/migrations`): `tonight()` shows a STOPPED or FAIL that comes after the day's good row.

## Plan 60: AREAS and AREA_HOOKS (All-eras data feed)
- `export.gs` knows both tabs (keys `area_id@run_id`, `area_hook_id@run_id`; AREA_HOOKS link columns `source_file` and
  `link`). They are sent LAST in every run, whatever order `tonight()` gives, so a failure in them never leaves an old tab
  waiting. `selfTest` accepts exactly the 8 old tabs or exactly all 10. With the two tabs disabled in the database the
  script behaves as before (8 tabs).
- `verifyRows_` also writes one `verify-combined <TAB>` row per tab to `selftest` (after the timing row) and logs them:
  sha256 of the lines `<row_key>:<row hash>\n`, ordered by the whole line, byte-wise. `verify-combined.sql` gives the same.
- Switch-on day (plan 60 step 3): the alarm project's Script Property `EXPECTED_TABS` becomes
  `STORIES,DELIGHTS,INDEX,STORY_TEXT,PLACE_HOOKS,PEOPLE,NAME_LINKS,NUMBER_MAP,AREAS,AREA_HOOKS`, and the session-check
  `expected` list the same, in the same hour the tabs are enabled. Until then both stay at 8.

To pause: Script Property `paused` = yes in the export project (stops `nightly`, `verifyNow`, `selfTest` and `drillStop`). `verifyNow` writes verify rows only after a fresh copy came back good for every tab. To shut the door at once: `REVOKE nyc_loader FROM authenticator` (attended).

## Tests
- `npm test` here: export, alarm and keygen under fake Apps Script services and a fake clock (no database).
- `DB_TEST_ISOLATED=1 npm run test:db`: the exported payload through the real door and the verify hashes, plan 60's two
  tabs and combined hashes (`test/db60.test.mjs`) (needs the
  throwaway local PostgreSQL 16 server that `db/test` uses, with `cd db/test && npm ci` done first).

Not proven by these tests (checked live in step 4 and the done-proof): Google's real `getRuns()` / Sheets API link
fields, `computeRsaSha256Signature` with the pasted key, and the Data API's handling of the request.
