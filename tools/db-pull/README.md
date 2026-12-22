# Database pull (plan 60, "All-eras data feed")

Reads the last good nightly copy from Neon as the read-only role `nyc_reader` (migration 0008) and writes one
sheet-shaped CSV per tab plus `manifest.json` into a new folder under `pullsRoot` (config.json). The stories exporter
(`tools/stories-export`) then builds `content/stories.v1.json` (1877, unchanged rules) and `stories-all.v1.json`
(all eras, not served) from those CSVs.

## What it checks before writing anything
- every expected copy-owned tab is good tonight (`research.raw_last_copy`, the same rules as `api.tonight()`); any other
  status, a missing tab or an extra enabled tab: refused;
- per copy-owned tab, the newest applied import batch equals the good copy's base batch (no import after the copy);
- per copy-owned tab, row count and key-set hash equal that copy's `nightly_run` values;
- every stored row has every header column.

Writer-owned tabs (plan 47 stage 4, after cutover: STORIES and STORY_TEXT) are the exception to the first three checks:
they need not be good tonight and have no copy batch to match (they must still be enabled). The pull reads their
live rows as the database holds them, checks row count and key-set hash against `research.writer_tab_pull` (0009), and
records the newest `write_event` id it read as `write_event_id` in the manifest (`owner: writer`). No mirror check is
needed: for these tabs the database is the truth. Their manifest `status` is null; tonight's copy status is kept as
`tonight_status` for information only. The count and key-set check guards the pull's own handling of the rows; one state
comes from the single transaction. A database without 0009 has no such view: the checks are as before, and the manifest
only gains `owner: copy` per tab.

It reads the views in one read-only REPEATABLE READ transaction, so rows and event id are one state. Rows are ordered by key, byte-wise (id, then
run_id), never by sheet row. `X__urls` columns are dropped from the CSV only where they follow X, AFTER hashing.

`manifest.json`: host, database, time, git HEAD and whether this folder or the exporter has uncommitted edits, newest
applied migration, the copy ids used, and per
tab: copy id and time, base batch, row count, key-set hash, header-list hash, combined hash (same rule as `export.gs`
`combinedHash_` and `tools/nightly/verify-combined.sql`) and the CSV's SHA-256.

## Running it (attended, plan 60 part 2: rehearsal)
The steps, gates and close-out are in plans/plan60-part2/draft7.md (approved Dec 22 2026). In short:
1. Claude resets nothing here: Stephen resets the `nyc_reader` password in the Neon console (only he sees it) and closes
   the dialog. Nobody makes a Windows variable and nobody pastes a password into SQL.
2. Stephen double-clicks `pull-try-dry.cmd`, pastes the password at the hidden prompt (stars), says READY, presses G when
   Claude says GO. The login is still OFF, so the last line must be `DRY RUN OK (28000)`.
3. Stephen double-clicks `pull-try.cmd`, pastes, says READY. Claude turns the login on with a fixed expiry, says GO; he
   presses G. The last line must be `DONE`. Claude closes the login at once.
4. `pull-selftest.cmd` checks the hidden prompt with a test text Claude gives (starts `TEST_`): it prints the length and
   a short hash, and never touches the network.

Every launcher asks for the password each time (an old variable is ignored), keeps it only in that window, and node
removes it from its own environment before anything else runs. The last line is always `DONE`, `DRY RUN OK (28000)` or
`STOP <code>`. The real pull first checks it is connected as `nyc_reader` on the expected database and records that in
manifest.json (`identity`). `pull-prod.cmd` is unchanged until Part 3 (production).

### If a session crashes or is interrupted
Claude's scheduled close-out runs by itself at the login's expiry. Stephen can also close it at once in the Neon SQL
Editor (two lines):

```sql
ALTER ROLE nyc_reader NOLOGIN;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'nyc_reader';
```

Otherwise the next NYC session start does the same check (login off, no reader sessions) before anything else.

## Tests
- `npm test`: the pure parts (column order, row order, hashes, refusals, settings).
- `DB_TEST_ISOLATED=1 npm run test:db`: tests 6, 7 and 7d on the throwaway local PostgreSQL 16 server of `db/test`
  (`cd db/test && npm ci` first): fixture through the real door, the views, the pull as `nyc_reader`, the exporter.
