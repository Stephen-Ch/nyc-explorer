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

## Big change warning (panel plan 2)
When one copy replaces at least 20 rows and at least 5% of the rows sent, the copy still goes ahead and the status row gets a
`big change in <TAB>: ...` line in the stuck-claim column, repeated in each later row until the next 7:00am, so the alarm
emails it. Normal after a planned big edit or a repair; otherwise the tab may be wrecked (old versions are kept).

To pause: Script Property `paused` = yes in the export project (stops `nightly`, `verifyNow`, `selfTest` and `drillStop`). `verifyNow` writes verify rows only after a fresh copy came back good for every tab. To shut the door at once: `REVOKE nyc_loader FROM authenticator` (attended).

## Plan 47 stage 4: the writer (part 1 PR 2)
STORIES and STORY_TEXT move from "copied into the database" to "changed only through the database" at cutover (contract
C8). Until then nothing here runs: the writer is installed with `writer_paused` set and no triggers.

| File | Project | What it does |
|---|---|---|
| `writer.gs` | NYC nightly export (same project as `export.gs`) | Every 10 min outside 0:45-6:45am: inbox result/edit files to `api.put_result`/`put_edit`, result logs appended to RUNLOG/SUMMARY/FILES by key, tracker copy of both tabs (`events_since`, one rich-text row each, read back, `copy_done`), the queue tick, a row in the status sheet's `writer` tab. `mirrorCheck` (6:30am): copy, `mirror_result` per tab, the morning `status` row |
| `constants.gs` | production project only | Pins: endpoint, tracker, status sheet, inbox folders (folders filled at install) |
| `rehearsal/constants.gs` | "NYC rehearsal 2" project only | Rehearsal pins (Neon project nyc-rehearsal, SCRATCH tracker, rehearsal status sheet and folders); tracker name must start `SCRATCH-` |
| `rehearsal/harness.gs` | "NYC rehearsal 2" project only | Rehearsal rebuild proofs from the editor: `rehearsalWhoami` (P3c), `rehearsalS7b` (P3d), `exportRehearsal` (P3e). Refuses unless the pins match and `TOKEN.kid` is `nyc-rehearsal-2` (the one hand edit; key `db/jwks/nyc-rehearsal-2.json`) |
| `queue.gs` | rehearsal (production from cutover item 10) | The queue tick (plan 47 part 2 section 4): pause and queue edit files to `api.put_queue_edit`, `api.next_assignment`, the assignment file, stop notes while paused. Tests: `test/queue.test.mjs` (shim), `test/queue.db.test.mjs` (real 0010 door) |
| `queue.stub.gs` | production (pasted as `queue.gs`) | Stub queue tick, kept in production until cutover item 10 (part 2 section 12); the writer tests load it |

- Pins: the writer refuses before any call when `DB_URL`, `TRACKER_ID` or `STATUS_SHEET_ID` name anything but the pins, when
  the folders are not pinned, and after its first call when `api.whoami()` is not the pinned environment.
- `mirrorCheck` names files still waiting in `results` and `edits`: a good name made before 12:25am today, or any other name over
  60 minutes old (up to 10 names per folder, in the problem column the 7:00am alarm emails). It moves and renames nothing.
- Token: role `nyc_writer`, sub `nyc-writer` (same key, kid and audience as the export).
- `export.gs`: leaves writer-owned tabs out of the to-do, the verify tools and its own all-good (`tonight()` now names each
  tab's `owner`); marks them `o:"w"` in the status row. The night lock wait is 30 seconds.
- `alarm.gs` and `session-check.mjs`: a writer tab is good only with `MIRROR_OK`; once any tab is writer-owned, the last
  row must be today's `mirrorCheck` row, else "no mirrorCheck row today".
- Leading apostrophe (step 0 item 4): a cell whose text starts with `'` is written with one extra `'`.
- Attended, from the editor (contract C12, also while `writer_paused`): `stopCheck()` (30-second lock probe, "drained" or
  "busy"), `recoverLogs()` (pages `unfinished_logs`, appends by key, `logs_done`), `rebuildStories()` / `rebuildStoryText()`
  (rewrite the tab from `tab_snapshot`, differing rows saved to a report first, no cursor moves).
  `writeQueueTab(fileId, sha256)` and `writeQueueTabNow()` are in `queue.gs` (part 2 section 11 step 3, rehearsal only until
  cutover item 10): the way back writes STORY_QUEUE from `tools/queue/wayback_queue.py rows` (made from the saved
  `queue-snapshot__<utc>.json`), uploaded to `reports` as `queue-tab__<sha256>.json`; compare the sha256 it logs with the
  one in the C12 checklist, then read the tab back as `STORY_QUEUE!A1:P` for `wayback_queue.py check`.
  Paste `writer.gs` and `queue.gs` (or `queue.stub.gs`) from the SAME commit, hashes read back: an older queue file
  returns no `tickComplete`, and the writer then holds every edit file (STORY-PLAN v2.0 part B C2, `w.tickOk`).
- Script Properties: `writer_paused`, and the writer's own `w.*` keys (file and tab backoff, wake counters, cached copy
  state, heartbeat, tick `alarmText`). Part 2 uses `q47.*`.

## Tests
- `npm test` here: export, alarm and keygen under fake Apps Script services and a fake clock (no database).
- `npm test` also runs `writer.test.mjs` (writer under a fake door) and `writer-export.test.mjs` (export, alarm and
  session-check with writer tabs; all production .gs files loaded together, test P7/11b).
- `DB_TEST_ISOLATED=1 npm run test:db` also runs `writer.db.test.mjs`: the writer against the real 0009 door through a psql
  bridge (also in CI). Before that: the exported payload through the real door and the verify hashes, plan 60's two
  tabs and combined hashes (`test/db60.test.mjs`) (needs the
  throwaway local PostgreSQL 16 server that `db/test` uses, with `cd db/test && npm ci` done first).

Not proven by these tests (checked live in step 4 and the done-proof): Google's real `getRuns()` / Sheets API link
fields, `computeRsaSha256Signature` with the pasted key, and the Data API's handling of the request.
