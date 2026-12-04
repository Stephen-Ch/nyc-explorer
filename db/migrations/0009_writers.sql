-- ExplorerWalks database, migration 0009 (plan 47 stage 4 part 1, "story rows go through the database").
-- Plan: plans/plan-47-stage4-part1-draft8.md + contract draft 8 (amendments 1 and 2), approved Dec 3 2026.
-- What it adds (nothing is switched on: STORIES and STORY_TEXT stay owner 'copy' until cutover item 11):
-- 1. Roles nyc_writer (the token role of the writer, granted to authenticator WITH INHERIT FALSE, SET TRUE) and nyc_wdoor
--    (owns the writer door functions; holds only the rights they need). nyc_door and nyc_loader gain nothing.
-- 2. Tables write_event (every change, who, whole row before and after), writer_log, log_row (RUNLOG, SUMMARY, FILES rows
--    of each result, by key), writer_fence (one row), copy_cursor, mirror_flag; sequences story_id_seq, writer_row_seq.
-- 3. tab_schema columns owner (copy/writer), editable_cols, link_cols. nightly_run statuses MIRROR_OK, MIRROR_DIFF and
--    column snapshot_event_id.
-- 4. Changed 0001-0008 objects (full list): guard_row, the unit check, run_file kind check, door_guard, undo_import,
--    nightly_run status check, api.tonight, api.put_tab. Every other object keeps its catalog fingerprint.
-- 5. Door functions in schema api (owner nyc_wdoor, SECURITY DEFINER, run only by nyc_writer): put_result, put_edit,
--    unfinished_logs, logs_done, events_since, tab_snapshot, copy_done, mirror_stop, mirror_result, writer_health, whoami.
-- 6. Contract objects: queue_hook (stub: STOPPED queue not installed), queue_alarm (stub: ''), copy_fresh(),
--    fence_closed(), view live_story_rows; owner SQL close_writer_fence() (attended, contract C8).
-- 7. View writer_tab_pull for the plan 60 pull (part 1 section 3, PR 3): per writer-owned tab the newest write_event id,
--    the live row count and the key-set hash, read by nyc_reader in the pull's one snapshot (SELECT only).
-- Runs as the owner of schema research, after 0008, only on a branch marked by db/guard/env_mark.sql (contract C11,
-- amendment 3: research.env_now(), a one-row table tied to neon.branch_id).
-- Way back: 0009_writers.down.sql, only while no writer batch exists. Tested on PostgreSQL 16 (local) and 18 (CI).
BEGIN;

DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0008') THEN RAISE EXCEPTION '0008 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0009') THEN RAISE EXCEPTION '0009 already applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0009 as the owner of schema research';
  END IF;
  -- contract C11 (amendment 3): a positive marker; an unmarked or copied branch is refused
  IF to_regprocedure('research.env_now()') IS NULL THEN
    RAISE EXCEPTION 'environment marker missing: run db/guard/env_mark.sql first (contract C11, amendment 3)';
  END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %: run db/guard/env_mark.sql for this branch first (contract C11, amendment 3)',
      coalesce(research.env_now(), 'unmarked');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN RAISE EXCEPTION 'role authenticator missing (Data API off?)'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('nyc_writer','nyc_wdoor')) THEN
    RAISE EXCEPTION 'role nyc_writer or nyc_wdoor already exists; 0009 makes them fresh. Delete them (after checking what they own) and run 0009 again';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'research.nightly_run'::regclass AND conname = 'nightly_run_status_check'
      AND pg_get_constraintdef(oid) = $d$CHECK ((status = ANY (ARRAY['PASS'::text, 'ALREADY'::text, 'NOTHING_NEW'::text, 'STOPPED'::text, 'WAIT'::text, 'SKIPPED'::text, 'FAIL'::text])))$d$) THEN
    RAISE EXCEPTION '0009: nightly_run_status_check is not as 0006 made it; nothing changed';
  END IF;
END$$;

-- ---------- 1. roles (no login) ----------
CREATE ROLE nyc_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
CREATE ROLE nyc_wdoor  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT nyc_writer TO authenticator WITH INHERIT FALSE, SET TRUE;

-- ---------- 2. changed checks ----------
ALTER TABLE research.import_batch DROP CONSTRAINT import_batch_unit_check_0008;
ALTER TABLE research.import_batch ADD CONSTRAINT import_batch_unit_check_0009
  CHECK (unit_id ~ '^(MN[0-9]{2}-[0-9]{4}|US-[0-9]{4}|ST-(SQ|N|S|E|W)-[0-9]{4}|TAB-(STORIES|DELIGHTS|INDEX|STORY_TEXT|PLACE_HOOKS|PEOPLE|NAME_LINKS|NUMBER_MAP|AREAS|AREA_HOOKS)|WR-A[0-9]+|WE-[0-9]+)$');
ALTER TABLE research.run_file DROP CONSTRAINT run_file_kind_check;
ALTER TABLE research.run_file ADD CONSTRAINT run_file_kind_check CHECK (kind IN
  ('packets','notes','sources','skeptic','story-claims','story-fragments','story-skeptic','story-notes',
   'story-sources','story-existing','blind','check','result','edit'));
ALTER TABLE research.nightly_run ADD COLUMN snapshot_event_id bigint;
ALTER TABLE research.nightly_run DROP CONSTRAINT nightly_run_status_check;
ALTER TABLE research.nightly_run ADD CONSTRAINT nightly_run_status_check_0009
  CHECK (status IN ('PASS','ALREADY','NOTHING_NEW','STOPPED','WAIT','SKIPPED','FAIL','MIRROR_OK','MIRROR_DIFF'));
-- a mirror row names its tab, night, row count and the snapshot event id it compared at
ALTER TABLE research.nightly_run ADD CONSTRAINT nightly_run_mirror_check_0009
  CHECK (status NOT IN ('MIRROR_OK','MIRROR_DIFF')
         OR (tab IS NOT NULL AND export_group IS NOT NULL AND row_count IS NOT NULL AND snapshot_event_id IS NOT NULL));

-- ---------- 3. tab_schema: who owns a tab, which columns an edit may change, which columns hold links ----------
ALTER TABLE research.tab_schema
  ADD COLUMN owner text NOT NULL DEFAULT 'copy',
  ADD COLUMN editable_cols text[],
  ADD COLUMN link_cols text[];
ALTER TABLE research.tab_schema ADD CONSTRAINT tab_schema_owner_check_0009
  CHECK (owner IN ('copy','writer') AND (owner = 'copy' OR tab IN ('STORIES','STORY_TEXT')));
-- every column but the key, the __urls columns and map_years (plan part 1 section 2)
UPDATE research.tab_schema SET
  editable_cols = ARRAY(SELECT h FROM unnest(headers) WITH ORDINALITY AS x(h, o)
                        WHERE h NOT IN ('story_id','map_years (standing confirmed)') AND h NOT LIKE '%\_\_urls' ORDER BY o),
  link_cols = ARRAY['original_link','pointer_source (modern, credit only)']
WHERE tab = 'STORIES';
UPDATE research.tab_schema SET
  editable_cols = ARRAY(SELECT h FROM unnest(headers) WITH ORDINALITY AS x(h, o) WHERE h NOT IN ('story_id','run_id') ORDER BY o),
  link_cols = '{}'
WHERE tab = 'STORY_TEXT';
DO $$BEGIN
  IF (SELECT count(*) FROM research.tab_schema WHERE tab IN ('STORIES','STORY_TEXT') AND cardinality(editable_cols) > 0) <> 2
     OR EXISTS (SELECT 1 FROM research.tab_schema s, unnest(s.link_cols) l WHERE NOT (l = ANY (s.headers)) OR NOT (l || '__urls' = ANY (s.headers))) THEN
    RAISE EXCEPTION '0009: STORIES or STORY_TEXT columns are not as expected';
  END IF;
END$$;

-- ---------- 4. the writer's tables ----------
-- every change through the writer, in commit order (writer functions take the import lock first, 0003:322)
CREATE TABLE research.write_event (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id bigint NOT NULL REFERENCES research.import_batch ON DELETE RESTRICT,
  kind     text NOT NULL CHECK (kind IN ('add','edit','retire')),
  tab      text NOT NULL CHECK (tab IN ('STORIES','STORY_TEXT')),
  row_key  text NOT NULL,
  editor   text NOT NULL CHECK (char_length(editor) BETWEEN 1 AND 100),
  old_row  jsonb,
  new_row  jsonb,
  utc      timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'add') = (old_row IS NULL)),
  CHECK ((kind = 'retire') = (new_row IS NULL))
);
CREATE INDEX write_event_tab_ix ON research.write_event (tab, event_id);
CREATE INDEX write_event_key_ix ON research.write_event (tab, row_key, event_id);
CREATE INDEX write_event_batch_ix ON research.write_event (batch_id);

-- every writer door outcome (a statement timeout leaves no row: it is a cancel, plan fact 14)
CREATE TABLE research.writer_log (
  log_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  utc           timestamptz NOT NULL DEFAULT now(),
  fn            text NOT NULL,
  file_name     text CHECK (char_length(file_name) <= 300),
  drive_file_id text CHECK (char_length(drive_file_id) <= 200),
  sha256        text CHECK (char_length(sha256) <= 64),
  batch_id      bigint REFERENCES research.import_batch ON DELETE RESTRICT,
  outcome       text NOT NULL CHECK (outcome IN ('PASS','ALREADY','RETRY','STOPPED','MIRROR_OK','MIRROR_DIFF')),
  reason        text CHECK (char_length(reason) <= 2000),
  hook_result   jsonb
);
CREATE INDEX writer_log_utc_ix ON research.writer_log (utc);

-- the RUNLOG, SUMMARY and FILES rows of each stored result, one per key (contract C2, amendment 1)
CREATE TABLE research.log_row (
  batch_id      bigint NOT NULL REFERENCES research.import_batch ON DELETE RESTRICT,
  dest          text NOT NULL CHECK (dest IN ('runlog','summary','files')),
  ord           integer NOT NULL CHECK (ord >= 1),
  key           text NOT NULL CHECK (key ~ '^A[0-9]+\.(runlog|summary|files)\.[0-9]+$'),
  row           jsonb NOT NULL CHECK (jsonb_typeof(row) = 'object'),
  confirmed_utc timestamptz,
  PRIMARY KEY (batch_id, key),
  UNIQUE (batch_id, dest, ord)
);
CREATE INDEX log_row_open_ix ON research.log_row (batch_id) WHERE confirmed_utc IS NULL;

CREATE TABLE research.writer_fence (
  id                integer PRIMARY KEY CHECK (id = 1),
  closed            boolean NOT NULL DEFAULT false,
  closed_utc        timestamptz,
  final_write_event bigint,
  final_queue_event bigint,
  reason            text,
  CHECK (closed = (closed_utc IS NOT NULL))
);
INSERT INTO research.writer_fence (id) VALUES (1);

CREATE TABLE research.copy_cursor (tab text PRIMARY KEY CHECK (tab IN ('STORIES','STORY_TEXT')), event_id bigint NOT NULL CHECK (event_id >= 0),
  utc timestamptz NOT NULL DEFAULT now());
CREATE TABLE research.mirror_flag (tab text PRIMARY KEY CHECK (tab IN ('STORIES','STORY_TEXT')), stopped boolean NOT NULL,
  reason text CHECK (char_length(reason) <= 2000), utc timestamptz NOT NULL DEFAULT now());

-- story ids: restarted at cutover item 11 (ALTER SEQUENCE ... RESTART WITH, in the owners' transaction); gaps allowed
CREATE SEQUENCE research.story_id_seq AS bigint MINVALUE 1;
-- made-up sheet_row for writer rows (tab_row needs one, unique per batch)
CREATE SEQUENCE research.writer_row_seq AS integer START WITH 10000000 MINVALUE 10000000;

-- ---------- 5. the changed 0003-0008 functions (bodies as before plus the marked 0009 lines) ----------
CREATE OR REPLACE FUNCTION research.door_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.unit_id IN ('TAB-STORIES','TAB-DELIGHTS','TAB-INDEX','TAB-STORY_TEXT','TAB-PLACE_HOOKS','TAB-PEOPLE','TAB-NAME_LINKS','TAB-NUMBER_MAP',
                     'TAB-AREAS','TAB-AREA_HOOKS')
     AND session_user::text NOT IN ((SELECT n.nspowner::regrole::text FROM pg_catalog.pg_namespace n WHERE n.nspname = 'research'), 'authenticator') THEN
    RAISE EXCEPTION '% is a door tab: it is imported only through the nightly door (api.put_tab) or by the database owner', NEW.unit_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- 0009: writer batches only through the writer door: role nyc_writer via authenticator, token sub nyc-writer
  IF NEW.unit_id ~ '^(WR-A[0-9]+|WE-[0-9]+)$'
     AND NOT (session_user::text = 'authenticator' AND current_setting('role') = 'nyc_writer'
              AND coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb->>'sub' IS NOT DISTINCT FROM 'nyc-writer') THEN
    RAISE EXCEPTION 'unit % is a writer batch: only the writer door (nyc_writer, sub nyc-writer) opens it', NEW.unit_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION research.guard_row() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE bs text; bu text; bc text; ok boolean;
BEGIN
  -- Shared import lock first, so a row write and finish/undo (exclusive lock) never deadlock.
  IF NOT research.in_undo() THEN PERFORM pg_advisory_xact_lock_shared(hashtext('research.import')); END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT research.in_undo() THEN RAISE EXCEPTION 'research rows are removed only by research.undo_import' USING ERRCODE = 'check_violation'; END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- FOR SHARE waits for a running finish_import or undo_import (they lock the batch row FOR UPDATE)
    SELECT state, unit_id, city_id INTO bs, bu, bc FROM research.import_batch WHERE batch_id = NEW.import_batch_id FOR SHARE;
    IF bs IS DISTINCT FROM 'open' THEN
      RAISE EXCEPTION 'batch % is not open', NEW.import_batch_id USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.city_id <> bc THEN
      RAISE EXCEPTION 'row city % is not batch city %', NEW.city_id, bc USING ERRCODE = 'check_violation';
    END IF;
    -- (nested IFs: a record field that the table lacks must never be evaluated)
    IF TG_TABLE_NAME = 'run_file' THEN
      IF NEW.unit_id <> bu THEN
        RAISE EXCEPTION 'file unit % is not batch unit %', NEW.unit_id, bu USING ERRCODE = 'check_violation';
      END IF;
    ELSIF TG_TABLE_NAME = 'tab_row' THEN
      -- 0009: a writer-owned tab takes rows only from writer batches (WR-A<n>, WE-<n>); every other tab only from its TAB batch
      IF EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = NEW.tab AND s.owner = 'writer') THEN
        IF bu !~ '^(WR-A[0-9]+|WE-[0-9]+)$' THEN
          RAISE EXCEPTION '% is writer-owned: rows go only in a writer batch, not %', NEW.tab, bu USING ERRCODE = 'check_violation';
        END IF;
      ELSIF bu <> 'TAB-' || NEW.tab THEN
        RAISE EXCEPTION '% rows go only in a TAB-% batch', NEW.tab, NEW.tab USING ERRCODE = 'check_violation';
      END IF;
      IF NOT NEW.live OR NEW.removed_from_tab OR NEW.superseded_by_batch_id IS NOT NULL THEN
        RAISE EXCEPTION 'tab rows are inserted live' USING ERRCODE = 'check_violation';
      END IF;
    ELSE  -- packet
      IF NEW.superseded_by_batch_id IS NOT NULL OR NEW.review_state <> 'pending' OR NEW.promoted_utc IS NOT NULL THEN
        RAISE EXCEPTION 'packets are inserted live and pending; supersede them afterwards' USING ERRCODE = 'check_violation';
      END IF;
      IF bu NOT LIKE 'ST-%' AND NEW.candidate_id NOT LIKE lower(bu) || '-%' THEN
        RAISE EXCEPTION 'candidate % does not belong to unit %', NEW.candidate_id, bu USING ERRCODE = 'check_violation';
      END IF;
      SELECT EXISTS (SELECT 1 FROM research.run_file f WHERE f.run_file_id = NEW.run_file_id
                     AND f.import_batch_id = NEW.import_batch_id AND f.kind = 'packets'
                     AND f.drive_file_id = NEW.drive_file_id AND f.run_id = NEW.run_id
                     AND f.unit_id = NEW.unit_id AND f.city_id = NEW.city_id) INTO ok;
      IF NOT ok THEN
        RAISE EXCEPTION 'packet % line % does not match its packets file in the same batch', NEW.candidate_id, NEW.line_no
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF TG_TABLE_NAME = 'run_file' THEN
    RAISE EXCEPTION 'run files never change; import a new batch' USING ERRCODE = 'check_violation';
  ELSIF TG_TABLE_NAME = 'packet' THEN
    IF (NEW.city_id, NEW.candidate_id, NEW.unit_id, NEW.run_id, NEW.drive_file_id, NEW.packet, NEW.import_batch_id,
        NEW.run_file_id, NEW.line_no, NEW.place_id_db, NEW.disposition_final, NEW.skeptic_changed, NEW.imported_utc)
       IS DISTINCT FROM
       (OLD.city_id, OLD.candidate_id, OLD.unit_id, OLD.run_id, OLD.drive_file_id, OLD.packet, OLD.import_batch_id,
        OLD.run_file_id, OLD.line_no, OLD.place_id_db, OLD.disposition_final, OLD.skeptic_changed, OLD.imported_utc) THEN
      RAISE EXCEPTION 'packet content and provenance never change' USING ERRCODE = 'check_violation';
    END IF;
    -- Until the approval plan adds promotion, the only state changes are pending -> superseded (by an import)
    -- and superseded -> pending (by undo). Promotion and rejection are refused here on purpose.
    IF (NEW.review_state, NEW.promoted_utc, NEW.review_note) IS DISTINCT FROM (OLD.review_state, OLD.promoted_utc, OLD.review_note)
       AND NOT ((OLD.review_state = 'pending' AND NEW.review_state = 'superseded' AND NOT research.in_undo())
             OR (OLD.review_state = 'superseded' AND NEW.review_state = 'pending' AND research.in_undo()))
       OR NEW.promoted_utc IS DISTINCT FROM OLD.promoted_utc OR NEW.review_note IS DISTINCT FROM OLD.review_note THEN
      RAISE EXCEPTION 'packet review state may only go pending -> superseded (import) or back (undo)' USING ERRCODE = 'check_violation';
    END IF;
    bu := NEW.unit_id;
  ELSE  -- tab_row
    IF (NEW.city_id, NEW.import_batch_id, NEW.tab, NEW.row_key, NEW.sheet_row, NEW.row_raw)
       IS DISTINCT FROM (OLD.city_id, OLD.import_batch_id, OLD.tab, OLD.row_key, OLD.sheet_row, OLD.row_raw) THEN
      RAISE EXCEPTION 'tab row content never changes; import a new row' USING ERRCODE = 'check_violation';
    END IF;
    bu := 'TAB-' || NEW.tab;
    -- 0009: rows of a writer-owned tab are superseded only by a writer batch
    IF EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = NEW.tab AND s.owner = 'writer') THEN bu := '~writer'; END IF;
  END IF;
  -- removed_from_tab changes only while an open batch is retiring the row, or inside undo.
  IF TG_TABLE_NAME = 'tab_row' THEN
    IF NEW.removed_from_tab IS DISTINCT FROM OLD.removed_from_tab AND NOT research.in_undo()
       AND NOT EXISTS (SELECT 1 FROM research.import_batch WHERE batch_id = NEW.superseded_by_batch_id AND state = 'open' FOR SHARE) THEN
      RAISE EXCEPTION 'removed_from_tab changes only while an open batch retires the row' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Superseding: only by an open batch of the same unit. Un-superseding: only inside undo.
  IF NEW.superseded_by_batch_id IS DISTINCT FROM OLD.superseded_by_batch_id THEN
    IF NEW.superseded_by_batch_id IS NULL THEN
      IF NOT research.in_undo() THEN RAISE EXCEPTION 'rows are restored only by research.undo_import' USING ERRCODE = 'check_violation'; END IF;
    ELSE
      IF OLD.superseded_by_batch_id IS NOT NULL THEN RAISE EXCEPTION 'row already superseded' USING ERRCODE = 'check_violation'; END IF;
      -- FOR SHARE: a running finish_import (FOR UPDATE on the batch row) can't slip past this change
      IF NOT EXISTS (SELECT 1 FROM research.import_batch WHERE batch_id = NEW.superseded_by_batch_id
                     AND state = 'open' AND city_id = NEW.city_id
                     AND (unit_id = bu OR (bu = '~writer' AND unit_id ~ '^(WR-A[0-9]+|WE-[0-9]+)$')) FOR SHARE) THEN
        RAISE EXCEPTION 'rows are superseded only by an open batch of unit %', bu USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION research.undo_import(p_batch bigint) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE bt research.import_batch; c jsonb; np bigint; nf bigint; nt bigint; rp bigint; rt bigint;
BEGIN
  -- 0009 (ChatGPT code review 1 F4): the lock must be followed by a fresh snapshot
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'undo_import: run it in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
  LOCK TABLE research.promotion IN SHARE MODE;
  SELECT * INTO bt FROM research.import_batch WHERE batch_id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'batch % not found', p_batch; END IF;
  IF bt.state NOT IN ('open','applied') THEN RAISE EXCEPTION 'batch % is %', p_batch, bt.state; END IF;
  -- 0009: writer batches are never undone; a bad result's rows are retired by an edit file (contract C1)
  IF bt.unit_id ~ '^(WR-A[0-9]+|WE-[0-9]+)$' THEN RAISE EXCEPTION 'batch % is a writer batch: writer batches are never undone', p_batch; END IF;
  -- 0009 (ChatGPT code review 1 F1): rows of a writer-owned tab change only through the writer, so its TAB batches are not undone
  IF bt.unit_id LIKE 'TAB-%' AND EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = substr(bt.unit_id, 5) AND s.owner = 'writer') THEN
    RAISE EXCEPTION 'batch % belongs to %, which is writer-owned: not undone', p_batch, substr(bt.unit_id, 5);
  END IF;
  IF EXISTS (SELECT 1 FROM research.import_batch WHERE state = 'open' AND batch_id <> p_batch) THEN
    RAISE EXCEPTION 'another batch is open; undo or finish it first';
  END IF;
  IF bt.state = 'applied' AND EXISTS (SELECT 1 FROM research.import_batch
       WHERE city_id = bt.city_id AND unit_id = bt.unit_id AND state = 'applied' AND batch_id > p_batch) THEN
    RAISE EXCEPTION 'batch % is not the newest applied batch for %; undo newer ones first', p_batch, bt.unit_id;
  END IF;
  IF EXISTS (SELECT 1 FROM research.promotion pr JOIN research.packet p ON p.packet_row_id = pr.packet_row_id
             WHERE p.import_batch_id = p_batch) THEN
    RAISE EXCEPTION 'batch % has promoted packets; not undone', p_batch;
  END IF;
  IF EXISTS (SELECT 1 FROM research.packet WHERE import_batch_id = p_batch AND superseded_by_batch_id IS NOT NULL
             AND superseded_by_batch_id <> p_batch)
     OR EXISTS (SELECT 1 FROM research.tab_row WHERE import_batch_id = p_batch AND superseded_by_batch_id IS NOT NULL
                AND superseded_by_batch_id <> p_batch) THEN
    RAISE EXCEPTION 'a later batch superseded rows of batch %; undo it first', p_batch;
  END IF;

  PERFORM set_config('research.in_undo', 'on', true);
  DELETE FROM research.packet  WHERE import_batch_id = p_batch; GET DIAGNOSTICS np = ROW_COUNT;
  DELETE FROM research.tab_row WHERE import_batch_id = p_batch; GET DIAGNOSTICS nt = ROW_COUNT;
  DELETE FROM research.run_file WHERE import_batch_id = p_batch; GET DIAGNOSTICS nf = ROW_COUNT;
  UPDATE research.packet SET review_state = 'pending', superseded_by_batch_id = NULL
   WHERE superseded_by_batch_id = p_batch; GET DIAGNOSTICS rp = ROW_COUNT;
  UPDATE research.tab_row SET live = true, removed_from_tab = false, superseded_by_batch_id = NULL
   WHERE superseded_by_batch_id = p_batch; GET DIAGNOSTICS rt = ROW_COUNT;
  PERFORM set_config('research.in_undo', 'off', true);

  c := jsonb_build_object('packets_deleted', np, 'tab_rows_deleted', nt, 'run_files_deleted', nf,
                          'packets_restored', rp, 'tab_rows_restored', rt);
  UPDATE research.import_batch
     SET state = CASE WHEN bt.state = 'open' THEN 'failed' ELSE 'undone' END,
         finished_utc = now(), counts = coalesce(counts, '{}') || jsonb_build_object('undo', c)
   WHERE batch_id = p_batch;
  RETURN c;
END $$;

-- api.put_tab and api.tonight are owned by nyc_door: the temporary-membership pattern of 0007
GRANT nyc_door TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
CREATE OR REPLACE FUNCTION api.put_tab(export_group date, copy_id text, copy_utc timestamptz, tab text, client_version text,
                            headers jsonb, rows jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  v_group date := put_tab.export_group; v_copy text := put_tab.copy_id; v_copy_utc timestamptz := put_tab.copy_utc;
  v_tab text := put_tab.tab; v_version text := left(put_tab.client_version, 100); v_hjson jsonb := put_tab.headers;
  v_rows jsonb := put_tab.rows;
  v_limit text; v_status text; v_reason text; v_counts jsonb; v_removed text[]; v_batch bigint; v_base bigint;
  v_hash text; v_keyset text; v_nrows integer; v_state text; v_msg text;
  s research.tab_schema; v_headers text[]; v_ncol integer; i1 integer; i2 integer;
  r jsonb; v_cells text[]; v_key text; v_keys text[] := '{}'; v_raws jsonb[] := '{}'; v_srows integer[] := '{}'; v_dup text;
  v_newest timestamptz; v_open bigint; v_live integer; v_missing text[]; v_changed text[]; v_n integer := 0;
BEGIN
  -- guard (A2): Neon's limit must be there and short; nothing locked, only this log row written
  v_limit := current_setting('statement_timeout');
  -- 0009 (ChatGPT code review 1 F4): the import lock must be followed by a fresh snapshot (owner may change at cutover)
  IF current_setting('transaction_isolation') <> 'read committed' THEN v_reason := 'only read committed calls are accepted';
  ELSIF v_limit = '0' THEN v_reason := 'time limit missing: 0';
  ELSIF v_limit::interval > interval '15 seconds' THEN v_reason := 'time limit too long: ' || v_limit;
  ELSIF coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb->>'sub' IS DISTINCT FROM 'nightly-export' THEN
    v_reason := 'token sub is not nightly-export';
  END IF;
  IF v_reason IS NOT NULL THEN
    INSERT INTO research.nightly_run (export_group, copy_id, copy_utc, tab, status, reason, client_version)
    VALUES (v_group, left(v_copy, 200), v_copy_utc, left(v_tab, 40), 'STOPPED', v_reason, v_version);
    RETURN jsonb_build_object('status', 'STOPPED', 'reason', v_reason);
  END IF;

  BEGIN
    -- the import lock first: every check below sees all earlier imports (a wait over 3 s comes back STOPPED)
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));

    IF v_group IS NULL OR v_copy IS NULL OR v_copy !~ '^[A-Za-z0-9._:-]{1,200}$' OR v_copy_utc IS NULL THEN
      RAISE EXCEPTION 'export_group, copy_id (1-200 of A-Z a-z 0-9 . _ : -) and copy_utc are required';
    END IF;
    -- 1. on the list and enabled
    SELECT * INTO s FROM research.tab_schema ts WHERE ts.tab = v_tab;
    IF NOT FOUND THEN RAISE EXCEPTION 'tab % is not on the list', left(v_tab, 40); END IF;
    IF NOT s.enabled THEN RAISE EXCEPTION 'tab % is disabled', v_tab; END IF;
    -- 0009: a writer-owned tab changes only through the writer (api.put_result, api.put_edit)
    IF s.owner = 'writer' THEN RAISE EXCEPTION 'writer owns this tab (%): it changes only through the writer', v_tab; END IF;
    -- size limits (F14, A2): rows, columns, payload
    IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(v_hjson) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'headers and rows must be JSON arrays';
    END IF;
    IF jsonb_array_length(v_rows) > 5000 THEN RAISE EXCEPTION 'size limit: rows (% over 5000)', jsonb_array_length(v_rows); END IF;
    IF jsonb_array_length(v_hjson) > 60 THEN RAISE EXCEPTION 'size limit: columns (% over 60)', jsonb_array_length(v_hjson); END IF;
    IF octet_length(v_rows::text) > 2000000 THEN RAISE EXCEPTION 'size limit: payload (% bytes over 2,000,000)', octet_length(v_rows::text); END IF;
    -- 2. headers equal the list exactly
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_hjson) e WHERE jsonb_typeof(e) <> 'string') THEN
      RAISE EXCEPTION 'headers differ from the list (not all text)';
    END IF;
    v_headers := ARRAY(SELECT e FROM jsonb_array_elements_text(v_hjson) WITH ORDINALITY AS x(e, o) ORDER BY o);
    IF v_headers IS DISTINCT FROM s.headers THEN RAISE EXCEPTION 'headers differ from the list for %', v_tab; END IF;
    v_ncol := cardinality(v_headers);
    i1 := array_position(v_headers, s.key_col1);
    i2 := CASE WHEN s.key_strategy = 'id_at_run' THEN array_position(v_headers, s.key_col2) END;

    -- 3. every row: shape, cell size, key (fixed CASE logic, no dynamic SQL)
    FOR r IN SELECT e FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS x(e, o) ORDER BY o LOOP
      IF jsonb_typeof(r) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(r)) <> 2
         OR jsonb_typeof(r->'r') <> 'number' OR jsonb_typeof(r->'c') <> 'array'
         OR (r->>'r') !~ '^[0-9]{1,7}$' OR (r->>'r')::integer < 2 THEN
        RAISE EXCEPTION 'a row is not {r: sheet row >= 2, c: [cells]}';
      END IF;
      IF jsonb_array_length(r->'c') <> v_ncol THEN
        RAISE EXCEPTION 'row %: has % cells, headers have %', r->>'r', jsonb_array_length(r->'c'), v_ncol;
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'c') e WHERE jsonb_typeof(e) <> 'string') THEN
        RAISE EXCEPTION 'row %: cells must be text', r->>'r';
      END IF;
      v_cells := ARRAY(SELECT e FROM jsonb_array_elements_text(r->'c') WITH ORDINALITY AS x(e, o) ORDER BY o);
      IF EXISTS (SELECT 1 FROM unnest(v_cells) c WHERE char_length(c) > 50000) THEN
        RAISE EXCEPTION 'size limit: cell (row % has a cell over 50,000 characters)', r->>'r';
      END IF;
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM unnest(v_cells) c WHERE c <> '');   -- fully blank row: not data
      v_key := CASE s.key_strategy
        WHEN 'single_column' THEN nullif(v_cells[i1], '')
        WHEN 'id_at_run' THEN CASE WHEN coalesce(v_cells[i1], '') = '' OR coalesce(v_cells[i2], '') = '' THEN NULL
                                   ELSE v_cells[i1] || '@' || v_cells[i2] END
      END;
      IF v_key IS NULL THEN RAISE EXCEPTION 'row %: no key (cells but no full key)', r->>'r'; END IF;
      IF v_key !~ s.key_pattern THEN RAISE EXCEPTION 'row %: key % does not match the key pattern', r->>'r', left(v_key, 100); END IF;
      v_keys := v_keys || v_key;
      v_srows := v_srows || (r->>'r')::integer;
      v_raws := v_raws || jsonb_object(v_headers, v_cells);
    END LOOP;
    SELECT k INTO v_dup FROM unnest(v_srows) k GROUP BY k HAVING count(*) > 1 ORDER BY k LIMIT 1;
    IF v_dup IS NOT NULL THEN RAISE EXCEPTION 'duplicate sheet row %', v_dup; END IF;
    SELECT k INTO v_dup FROM unnest(v_keys) k GROUP BY k HAVING count(*) > 1 ORDER BY k COLLATE "C" LIMIT 1;
    IF v_dup IS NOT NULL THEN RAISE EXCEPTION 'duplicate key %', v_dup; END IF;

    v_nrows := cardinality(v_keys);
    v_hash := research.utf8_sha256(jsonb_build_array(v_hjson, v_rows)::text);
    v_keyset := research.utf8_sha256(coalesce((SELECT string_agg(k, E'\n' ORDER BY k COLLATE "C") FROM unnest(v_keys) k), ''));
    v_base := (SELECT max(b.batch_id) FROM research.import_batch b WHERE b.unit_id = 'TAB-' || v_tab AND b.city_id = 'nyc' AND b.state = 'applied');

    -- 4. ALREADY first (S3, T2): this exact copy was accepted tonight, inside 12 hours, not undone, not superseded
    IF EXISTS (SELECT 1 FROM research.nightly_run n
               WHERE n.copy_id = v_copy AND n.tab = v_tab AND n.status IN ('PASS','ALREADY','NOTHING_NEW')
                 AND n.payload_sha256 = v_hash AND n.export_group = v_group AND n.copy_utc = v_copy_utc
                 AND v_copy_utc >= now() - interval '12 hours'
                 AND (n.base_batch_id IS NULL OR EXISTS (SELECT 1 FROM research.import_batch b WHERE b.batch_id = n.base_batch_id AND b.state = 'applied'))
                 AND NOT EXISTS (SELECT 1 FROM research.nightly_run m WHERE m.tab = v_tab AND m.status IN ('PASS','ALREADY','NOTHING_NEW')
                                 AND m.copy_utc > n.copy_utc)) THEN
      v_status := 'ALREADY';
    ELSE
      IF EXISTS (SELECT 1 FROM research.nightly_run n WHERE n.copy_id = v_copy AND n.tab = v_tab AND n.payload_sha256 <> v_hash) THEN
        RAISE EXCEPTION 'same copy_id % with a different payload', v_copy;
      END IF;
      IF v_copy_utc > now() + interval '10 minutes' OR v_copy_utc < now() - interval '12 hours' THEN
        RAISE EXCEPTION 'copy time % is outside 10 minutes ahead to 12 hours behind the database clock', v_copy_utc;
      END IF;
      -- the night is the New York date of the copy, so no row can be filed under another night (review M2)
      IF v_group <> (v_copy_utc AT TIME ZONE 'America/New_York')::date THEN
        RAISE EXCEPTION 'export_group % is not the New York date of copy_utc (%)', v_group, (v_copy_utc AT TIME ZONE 'America/New_York')::date;
      END IF;
      v_newest := (SELECT max(n.copy_utc) FROM research.nightly_run n WHERE n.tab = v_tab AND n.status IN ('PASS','ALREADY','NOTHING_NEW'));
      IF v_newest IS NOT NULL AND v_copy_utc <= v_newest THEN
        RAISE EXCEPTION 'copy % is older than (or as old as) the newest accepted copy (%)', v_copy_utc, v_newest;
      END IF;
      -- 5. no open batch from another path (F7)
      v_open := (SELECT min(b.batch_id) FROM research.import_batch b WHERE b.state = 'open');
      IF v_open IS NOT NULL THEN RAISE EXCEPTION 'open batch % (another import is open; undo or finish it first)', v_open; END IF;
      -- 6. zero rows over live rows
      v_live := (SELECT count(*) FROM research.tab_row t WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live);
      IF v_nrows = 0 AND v_live > 0 THEN RAISE EXCEPTION 'zero rows over % live rows', v_live; END IF;
      -- 7. removed keys need an unused approval from the batch they are live in
      v_removed := ARRAY(SELECT t.row_key FROM research.tab_row t WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live
                         AND NOT (t.row_key = ANY (v_keys)) ORDER BY t.row_key COLLATE "C");
      v_missing := ARRAY(SELECT t.row_key FROM research.tab_row t WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live
                         AND t.row_key = ANY (v_removed)
                         AND NOT EXISTS (SELECT 1 FROM research.removal_approval a WHERE a.city_id = 'nyc' AND a.tab = v_tab
                                         AND a.row_key = t.row_key AND a.live_batch_id = t.import_batch_id AND a.used_by_batch_id IS NULL)
                         ORDER BY t.row_key COLLATE "C");
      IF cardinality(v_missing) > 0 THEN
        RAISE EXCEPTION 'removed keys without approval: %', left(array_to_string(v_missing, ', '), 1500);
      END IF;
      -- rows that are new or changed (compared by content only; a moved row is not a change, A1 13q)
      v_changed := ARRAY(SELECT x.k FROM unnest(v_keys, v_raws) AS x(k, raw)
                         WHERE NOT EXISTS (SELECT 1 FROM research.tab_row t WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live
                                           AND t.row_key = x.k AND t.row_raw = x.raw));
      IF cardinality(v_changed) = 0 AND cardinality(v_removed) = 0 THEN
        v_status := 'NOTHING_NEW';
      ELSE
        -- 9. the import, same snapshot rules as plan 40
        v_batch := research.begin_import('nyc', 'TAB-' || v_tab,
          jsonb_build_object('tabs', jsonb_build_object(v_tab, to_jsonb(v_keys)), 'headers', jsonb_build_object(v_tab, v_hjson),
                             'nightly', jsonb_build_object('copy_id', v_copy, 'export_group', v_group, 'payload_sha256', v_hash)),
          v_copy_utc);
        UPDATE research.tab_row t SET live = false, superseded_by_batch_id = v_batch
         WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live AND t.row_key = ANY (v_changed);
        UPDATE research.tab_row t SET live = false, removed_from_tab = true, superseded_by_batch_id = v_batch
         WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live AND t.row_key = ANY (v_removed);
        UPDATE research.removal_approval a SET used_by_batch_id = v_batch, used_utc = now()
         WHERE a.city_id = 'nyc' AND a.tab = v_tab AND a.used_by_batch_id IS NULL AND a.row_key = ANY (v_removed)
           AND a.approval_id IN (SELECT DISTINCT ON (a2.row_key) a2.approval_id FROM research.removal_approval a2
                                 JOIN research.tab_row t ON t.row_key = a2.row_key AND t.import_batch_id = a2.live_batch_id
                                  AND t.tab = v_tab AND t.superseded_by_batch_id = v_batch
                                 WHERE a2.tab = v_tab AND a2.used_by_batch_id IS NULL ORDER BY a2.row_key, a2.approval_id);
        INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw)
        SELECT 'nyc', v_batch, v_tab, x.k, x.sr, x.raw FROM unnest(v_keys, v_srows, v_raws) AS x(k, sr, raw) WHERE x.k = ANY (v_changed);
        v_counts := research.finish_import(v_batch) || jsonb_build_object('batch_id', v_batch, 'removed', cardinality(v_removed));
        v_base := v_batch;
        v_status := 'PASS';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- 10. everything above is rolled back (rows retired, batch opened, lock); log and answer normally
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_status := 'STOPPED';
    v_reason := left(CASE WHEN v_state = '55P03' THEN 'lock wait: ' ELSE '' END || v_msg, 2000);
    v_batch := NULL; v_base := NULL; v_counts := NULL;
    IF v_msg NOT LIKE 'removed keys without approval%' THEN v_removed := NULL; END IF;
  END;

  INSERT INTO research.nightly_run (export_group, copy_id, copy_utc, tab, status, reason, counts, removed_keys, client_version,
                                    payload_sha256, row_count, keyset_sha256, base_batch_id, batch_id)
  VALUES (v_group, left(v_copy, 200), v_copy_utc, left(v_tab, 40), v_status, v_reason, v_counts, v_removed, v_version,
          v_hash, v_nrows, v_keyset, v_base, v_batch);
  RETURN jsonb_strip_nulls(jsonb_build_object('status', v_status, 'reason', v_reason, 'counts', v_counts,
         'removed_keys', CASE WHEN v_status = 'STOPPED' THEN to_jsonb(v_removed) END));
END $$;

-- api.tonight (0009): as 0007, but a writer-owned tab is good only with a MIRROR_OK in tonight's group, its hours since
-- good count from the newest MIRROR_OK, and a later MIRROR_DIFF shows like a STOPPED or FAIL.
CREATE OR REPLACE FUNCTION api.tonight()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp AS $$
  WITH g AS (SELECT (now() AT TIME ZONE 'America/New_York')::date AS d),
  per AS (
    SELECT s.tab, s.owner,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d AND n.status = ANY (CASE WHEN s.owner = 'writer' THEN ARRAY['MIRROR_OK'] ELSE ARRAY['PASS','ALREADY','NOTHING_NEW'] END)
        ORDER BY n.copy_utc DESC, n.run_row_id DESC LIMIT 1) AS good,
      (SELECT max(n.run_row_id) FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d
        AND n.status = ANY (CASE WHEN s.owner = 'writer' THEN ARRAY['MIRROR_OK'] ELSE ARRAY['PASS','ALREADY','NOTHING_NEW'] END)) AS good_max,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d AND n.status IN ('STOPPED','FAIL','MIRROR_DIFF')
        ORDER BY n.run_row_id DESC LIMIT 1) AS bad,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d
        AND NOT (s.owner = 'writer' AND n.status IN ('PASS','ALREADY','NOTHING_NEW'))   -- a copy success never counts for a writer tab (ChatGPT F3)
        ORDER BY n.run_row_id DESC LIMIT 1) AS last,
      (SELECT max(n.logged_utc) FROM research.nightly_run n WHERE n.tab = s.tab AND n.status = ANY (CASE WHEN s.owner = 'writer' THEN ARRAY['MIRROR_OK'] ELSE ARRAY['PASS','ALREADY','NOTHING_NEW'] END)
          AND (n.base_batch_id IS NULL OR EXISTS (SELECT 1 FROM research.import_batch b WHERE b.batch_id = n.base_batch_id AND b.state = 'applied'))) AS last_good
    FROM research.tab_schema s WHERE s.enabled),
  per2 AS (
    SELECT p.*, ((p.good).run_row_id IS NOT NULL AND (p.bad).run_row_id IS NOT NULL AND (p.bad).run_row_id > p.good_max) AS bad_later
    FROM per p)
  SELECT jsonb_build_object(
    'export_group', (SELECT d FROM g),
    'now_utc', now(),
    'statement_timeout', current_setting('statement_timeout'),
    'tabs', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'tab', p.tab,
        'owner', p.owner,                    -- PR 2: export.gs leaves writer tabs out, mirrorCheck marks them for the alarm
        'status', CASE WHEN p.bad_later THEN (p.bad).status
                       WHEN (p.good).run_row_id IS NOT NULL THEN
                         CASE WHEN (p.good).base_batch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM research.import_batch b
                                     WHERE b.batch_id = (p.good).base_batch_id AND b.state = 'applied') THEN 'UNDONE'
                              ELSE (p.good).status END
                       WHEN (p.last).run_row_id IS NOT NULL THEN (p.last).status
                       ELSE 'MISSING' END,
        'reason', CASE WHEN p.bad_later THEN (p.bad).reason WHEN (p.good).run_row_id IS NULL THEN (p.last).reason END,
        'copy_id', (p.good).copy_id,
        'last_good_utc', p.last_good,
        'hours_since_good', round((extract(epoch FROM now() - p.last_good) / 3600)::numeric, 2)) ORDER BY p.tab) FROM per2 p), '[]'::jsonb),
    'open_batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', b.batch_id, 'unit_id', b.unit_id, 'started_utc', b.started_utc,
        'hours_open', round((extract(epoch FROM now() - b.started_utc) / 3600)::numeric, 2)) ORDER BY b.batch_id)
      FROM research.import_batch b WHERE b.state = 'open' AND b.started_utc < now() - interval '2 hours'), '[]'::jsonb))
$$;
REVOKE nyc_door FROM CURRENT_USER;

-- ---------- 6. contract objects and helpers (owned by nyc_wdoor at the end of this file) ----------
-- view P3: live STORIES and STORY_TEXT rows; rows are live at insert (0003:151), so the hook sees its own batch's rows
CREATE VIEW research.live_story_rows AS
  SELECT t.tab, t.row_key, t.row_raw AS row
  FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state IN ('applied','open')
  WHERE t.live AND t.city_id = 'nyc' AND t.tab IN ('STORIES','STORY_TEXT');

-- H1 stub: part 2 (0010) replaces the body, same signature. With part 1 alone no result of any kind is applied.
CREATE FUNCTION research.queue_hook(batch_id bigint, assignment_id text, editor text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = research, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'STOPPED: queue not installed';
END $$;
-- H2 stub
CREATE FUNCTION research.queue_alarm() RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = research, pg_temp AS
$$ SELECT ''::text $$;

-- P4
CREATE FUNCTION research.fence_closed() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT coalesce((SELECT f.closed FROM research.writer_fence f WHERE f.id = 1), false) $$;

-- P1: every database change copied and read back, and no tab stopped
CREATE FUNCTION research.copy_fresh() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM research.mirror_flag m WHERE m.stopped)
     AND NOT EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.owner = 'writer'
                     AND coalesce((SELECT c.event_id FROM research.copy_cursor c WHERE c.tab = s.tab), 0)
                         <> coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = s.tab), 0))
$$;

-- export.gs canonicalHash_ / verify.sql: sha256 hex of each cell in header order as <UTF-8 byte length>:<text>
CREATE FUNCTION research.row_hash(headers text[], row_raw jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT encode(sha256(convert_to(coalesce(string_agg(octet_length(convert_to(coalesce(row_raw->>h, ''), 'UTF8'))::text || ':'
         || coalesce(row_raw->>h, ''), '' ORDER BY o), ''), 'UTF8')), 'hex')
  FROM unnest(headers) WITH ORDINALITY AS x(h, o)
$$;

-- the stored log rows of a batch, in the result file's shape
CREATE FUNCTION research.batch_logs(p_batch bigint) RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'runlog',  coalesce((SELECT jsonb_agg(l.row ORDER BY l.ord) FROM research.log_row l WHERE l.batch_id = p_batch AND l.dest = 'runlog'), '[]'),
    'summary', coalesce((SELECT jsonb_agg(l.row ORDER BY l.ord) FROM research.log_row l WHERE l.batch_id = p_batch AND l.dest = 'summary'), '[]'),
    'files',   coalesce((SELECT jsonb_agg(l.row ORDER BY l.ord) FROM research.log_row l WHERE l.batch_id = p_batch AND l.dest = 'files'), '[]'))
$$;

-- the 0006 call guard for the writer: Neon's time limit present and short, token sub nyc-writer. NULL when fine.
CREATE FUNCTION research.writer_call_check() RETURNS text LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_limit text := current_setting('statement_timeout');
BEGIN
  -- the ALREADY and one-batch-per-assignment checks need a fresh snapshot after the import lock (review 1)
  IF current_setting('transaction_isolation') <> 'read committed' THEN RETURN 'only read committed calls are accepted'; END IF;
  IF v_limit = '0' THEN RETURN 'time limit missing: 0'; END IF;
  IF v_limit::interval > interval '15 seconds' THEN RETURN 'time limit too long: ' || v_limit; END IF;
  IF coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb->>'sub' IS DISTINCT FROM 'nyc-writer' THEN
    RETURN 'token sub is not nyc-writer';
  END IF;
  RETURN NULL;
END $$;

-- outcome of a caught error: STOPPED:/RETRY: prefixes, lock wait = RETRY, anything else RETRY with the text (contract C6)
CREATE FUNCTION research.writer_outcome(p_state text, p_msg text) RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_msg LIKE 'STOPPED:%' THEN ARRAY['STOPPED', left(btrim(substr(p_msg, 9)), 2000)]
              WHEN p_msg LIKE 'RETRY:%'   THEN ARRAY['RETRY', left(btrim(substr(p_msg, 7)), 2000)]
              WHEN p_state = '55P03'      THEN ARRAY['RETRY', left('lock wait: ' || p_msg, 2000)]
              ELSE ARRAY['RETRY', left(p_msg, 2000)] END
$$;

-- owner SQL, attended only (contract C8 write fence). Takes the import lock, so a writer transaction in flight finishes
-- first. 0010 adds the queue lock (queue_state FOR UPDATE) and final_queue_event. Never granted to anyone.
CREATE FUNCTION research.close_writer_fence(p_reason text) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  -- ChatGPT code review 1 F4: the lock must be followed by a fresh snapshot
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'close_writer_fence: run it in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
  IF (SELECT f.closed FROM research.writer_fence f WHERE f.id = 1) THEN RAISE EXCEPTION 'the writer fence is already closed'; END IF;
  UPDATE research.writer_fence SET closed = true, closed_utc = now(), reason = left(p_reason, 500),
         final_write_event = (SELECT max(e.event_id) FROM research.write_event e)
   WHERE id = 1
  RETURNING jsonb_build_object('closed', closed, 'closed_utc', closed_utc, 'final_write_event', final_write_event,
                               'final_queue_event', final_queue_event, 'reason', reason) INTO r;
  RETURN r;
END $$;

-- ChatGPT code review 1 F5 and 2: an owner change (cutover item 11, the way back) must run under the import lock, so it
-- serialises with every writer call, undo, put_tab and the down migration. The UPDATE has already locked tab_schema when
-- this trigger runs, so waiting here could deadlock with a holder that later touches tab_schema (the down migration):
-- the trigger only tries the lock and refuses at once. The owner change takes the lock itself first:
--   BEGIN; SELECT pg_advisory_xact_lock(hashtext('research.import')); ALTER SEQUENCE ...; UPDATE research.tab_schema ...; COMMIT;
CREATE FUNCTION research.tab_owner_lock() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('research.import')) THEN
    RAISE EXCEPTION 'RETRY: owner change needs the import lock; take it first (SELECT pg_advisory_xact_lock(hashtext(''research.import''))) and try again'
      USING ERRCODE = 'lock_not_available';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION research.tab_owner_lock() FROM PUBLIC;
CREATE TRIGGER tab_schema_owner_lock BEFORE UPDATE OF owner ON research.tab_schema FOR EACH STATEMENT EXECUTE FUNCTION research.tab_owner_lock();

-- ---------- 7. the writer door (schema api) ----------
GRANT nyc_wdoor TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
GRANT CREATE ON SCHEMA api, research TO nyc_wdoor;   -- temporary: a non-superuser owner (Neon) can hand objects only to a role with CREATE (review 1)

-- api.put_result: one result file, one batch WR-A<n> (contract C2, C3, C6 H1). Answers PASS, ALREADY, RETRY, STOPPED.
CREATE FUNCTION api.put_result(drive_file_id text, file_name text, drive_modified_utc timestamptz, md5 text, sha256 text, content text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  v_id text := put_result.drive_file_id; v_name text := put_result.file_name; v_mod timestamptz := put_result.drive_modified_utc;
  v_md5 text := put_result.md5; v_sha text := put_result.sha256; v_content text := put_result.content;
  v_status text; v_reason text; v_state text; v_msg text; v_out jsonb; v_o text[];
  j jsonb; v_aid text; v_kind text; v_run text; v_unit text; v_batch bigint; v_hook jsonb; v_old bigint; v_oldsha text;
  s_st research.tab_schema; s_tx research.tab_schema; v_sf text[]; v_tf text[];
  st jsonb; tx jsonb; v_leads text[] := '{}'; v_sid text; v_map jsonb := '{}'; v_ids text[] := '{}'; v_row jsonb; v_my text;
  lc text; v_dest text; v_i integer; lr jsonb; v_n integer; v_tleads text[] := '{}';
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NOT NULL THEN
    v_status := 'STOPPED';
  ELSE
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));
    IF research.fence_closed() THEN RAISE EXCEPTION 'STOPPED: fenced'; END IF;
    -- the file itself
    IF v_content IS NULL OR octet_length(v_content) > 2000000 THEN RAISE EXCEPTION 'STOPPED: size limit: file over 2,000,000 bytes or empty'; END IF;
    IF v_id IS NULL OR v_id !~ '^[A-Za-z0-9_-]{1,200}$' THEN RAISE EXCEPTION 'STOPPED: bad Drive file id'; END IF;
    IF v_name IS NULL OR v_name !~ '^result__A[0-9]+\.json$' THEN RAISE EXCEPTION 'STOPPED: file name is not result__A<n>.json'; END IF;
    IF v_mod IS NULL THEN RAISE EXCEPTION 'STOPPED: drive_modified_utc is required'; END IF;
    IF v_md5 IS DISTINCT FROM md5(convert_to(v_content, 'UTF8')) THEN RAISE EXCEPTION 'STOPPED: md5 differs from the content'; END IF;
    IF v_sha IS DISTINCT FROM research.utf8_sha256(v_content) THEN RAISE EXCEPTION 'STOPPED: sha256 differs from the content'; END IF;
    BEGIN j := v_content::jsonb; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'STOPPED: not JSON'; END;
    IF jsonb_typeof(j) IS DISTINCT FROM 'object'
       OR ARRAY(SELECT k FROM jsonb_object_keys(j) k ORDER BY k)
          <> ARRAY['assignment_id','format','kind','logs','queue','run_id','stories','story_text'] THEN
      RAISE EXCEPTION 'STOPPED: the file is not one object with exactly the nyc-result/2 fields';
    END IF;
    IF j->>'format' IS DISTINCT FROM 'nyc-result/2' THEN RAISE EXCEPTION 'STOPPED: format is not nyc-result/2'; END IF;
    v_aid := j->>'assignment_id'; v_kind := j->>'kind'; v_run := j->>'run_id';
    IF v_aid IS NULL OR v_aid !~ '^A[0-9]{1,9}$' THEN RAISE EXCEPTION 'STOPPED: assignment_id is not A<n>'; END IF;
    IF v_name <> 'result__' || v_aid || '.json' THEN RAISE EXCEPTION 'STOPPED: file name does not match assignment %', v_aid; END IF;
    IF v_kind IS NULL OR v_kind NOT IN ('story','prescreen') THEN RAISE EXCEPTION 'STOPPED: kind is not story or prescreen'; END IF;
    IF v_run IS NULL OR v_run !~ '^run-[0-9]{8}T[0-9]{6}Z$' THEN RAISE EXCEPTION 'STOPPED: run_id is not run-<yyyymmdd>T<hhmmss>Z'; END IF;
    v_unit := 'WR-' || v_aid;
    -- the tabs belong to the writer (cutover item 11)
    SELECT * INTO s_st FROM research.tab_schema WHERE tab = 'STORIES';
    SELECT * INTO s_tx FROM research.tab_schema WHERE tab = 'STORY_TEXT';
    IF s_st.owner IS DISTINCT FROM 'writer' OR s_tx.owner IS DISTINCT FROM 'writer' THEN
      RAISE EXCEPTION 'STOPPED: STORIES and STORY_TEXT are not writer-owned';
    END IF;
    -- C3: one live batch per assignment; the same file again is ALREADY
    SELECT b.batch_id, f.sha256 INTO v_old, v_oldsha FROM research.import_batch b JOIN research.run_file f ON f.import_batch_id = b.batch_id
     WHERE b.unit_id = v_unit AND b.city_id = 'nyc' AND b.state = 'applied' ORDER BY b.batch_id DESC LIMIT 1;
    IF v_old IS NOT NULL THEN
      IF v_oldsha = v_sha THEN
        v_status := 'ALREADY'; v_batch := v_old;
        v_out := jsonb_build_object('status', 'ALREADY', 'batch_id', v_old, 'logs', research.batch_logs(v_old),
                   'logs_done', NOT EXISTS (SELECT 1 FROM research.log_row l WHERE l.batch_id = v_old AND l.confirmed_utc IS NULL));
      ELSE
        RAISE EXCEPTION 'STOPPED: another result is already applied for % (batch %)', v_aid, v_old;
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM research.run_file f WHERE f.drive_file_id = v_id) THEN
        RAISE EXCEPTION 'STOPPED: Drive file % is already stored for another batch', v_id;
      END IF;
      -- logs (C2 + amendment 1): RUNLOG key at the end of note, SUMMARY and FILES key alone in log_key
      IF jsonb_typeof(j->'logs') IS DISTINCT FROM 'object'
         OR ARRAY(SELECT k FROM jsonb_object_keys(j->'logs') k ORDER BY k) <> ARRAY['files','runlog','summary'] THEN
        RAISE EXCEPTION 'STOPPED: logs must hold exactly runlog, summary and files';
      END IF;
      FOREACH v_dest IN ARRAY ARRAY['runlog','summary','files'] LOOP
        IF jsonb_typeof(j->'logs'->v_dest) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'STOPPED: logs.% is not a list', v_dest; END IF;
        v_n := jsonb_array_length(j->'logs'->v_dest);
        IF (v_dest = 'runlog' AND v_n <> CASE v_kind WHEN 'story' THEN 1 ELSE 2 END)
           OR (v_dest = 'summary' AND v_n > 1) OR (v_dest = 'files' AND v_n > 50) THEN
          RAISE EXCEPTION 'STOPPED: wrong number of % rows (%) for a % result', v_dest, v_n, v_kind;
        END IF;
        FOR lr, v_i IN SELECT e, o FROM jsonb_array_elements(j->'logs'->v_dest) WITH ORDINALITY AS x(e, o) LOOP
          IF jsonb_typeof(lr) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(lr) e WHERE jsonb_typeof(e.value) <> 'string')
             OR research.has_blank_key(lr) OR octet_length(lr::text) > 60000 THEN
            RAISE EXCEPTION 'STOPPED: logs.% row % is not an object of text cells', v_dest, v_i;
          END IF;
          IF v_dest = 'runlog' THEN
            IF coalesce(lr->>'note', '') NOT LIKE '%' || ' | key:' || v_aid || '.runlog.' || v_i
               OR right(lr->>'note', char_length(' | key:' || v_aid || '.runlog.' || v_i)) <> ' | key:' || v_aid || '.runlog.' || v_i THEN
              RAISE EXCEPTION 'STOPPED: runlog row % note does not end with " | key:%.runlog.%"', v_i, v_aid, v_i;
            END IF;
          ELSIF lr->>'log_key' IS DISTINCT FROM v_aid || '.' || v_dest || '.' || v_i THEN
            RAISE EXCEPTION 'STOPPED: % row % log_key is not %.%.%', v_dest, v_i, v_aid, v_dest, v_i;
          END IF;
        END LOOP;
      END LOOP;
      -- stories and story text (C2: no story id, __urls or map_years; the database makes those)
      v_sf := ARRAY(SELECT h FROM unnest(s_st.headers) h WHERE h NOT IN ('story_id','map_years (standing confirmed)') AND h NOT LIKE '%\_\_urls');
      v_tf := ARRAY(SELECT h FROM unnest(s_tx.headers) h WHERE h <> 'story_id');
      IF jsonb_typeof(j->'stories') IS DISTINCT FROM 'array' OR jsonb_typeof(j->'story_text') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'STOPPED: stories and story_text must be lists';
      END IF;
      IF v_kind = 'prescreen' AND (jsonb_array_length(j->'stories') > 0 OR jsonb_array_length(j->'story_text') > 0) THEN
        RAISE EXCEPTION 'STOPPED: a prescreen result has no stories';
      END IF;
      IF jsonb_array_length(j->'stories') > 100 THEN RAISE EXCEPTION 'STOPPED: size limit: over 100 stories'; END IF;
      FOR st IN SELECT e FROM jsonb_array_elements(j->'stories') WITH ORDINALITY AS x(e, o) ORDER BY o LOOP
        IF jsonb_typeof(st) <> 'object' OR ARRAY(SELECT k FROM jsonb_object_keys(st) k ORDER BY k)
             <> ARRAY(SELECT h FROM unnest(v_sf || 'lead_id'::text) h ORDER BY h) THEN
          RAISE EXCEPTION 'STOPPED: a story does not have exactly the STORIES fields plus lead_id';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_each(st) e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') > 50000) THEN
          RAISE EXCEPTION 'STOPPED: story % has a cell that is not text or is over 50,000 characters', st->>'lead_id';
        END IF;
        IF st->>'lead_id' !~ '^[A-Za-z0-9._-]{1,100}$' OR st->>'lead_id' = ANY (v_leads) THEN
          RAISE EXCEPTION 'STOPPED: lead_id % missing, malformed or repeated', left(st->>'lead_id', 100);
        END IF;
        FOREACH lc IN ARRAY s_st.link_cols LOOP
          IF st->>lc <> '' AND st->>lc !~ '^https?://[^[:space:]]+$' THEN
            RAISE EXCEPTION 'STOPPED: story % % holds more than one link or no link', st->>'lead_id', lc;
          END IF;
        END LOOP;
        v_leads := v_leads || (st->>'lead_id');
      END LOOP;
      FOR tx IN SELECT e FROM jsonb_array_elements(j->'story_text') e LOOP
        IF jsonb_typeof(tx) <> 'object' OR ARRAY(SELECT k FROM jsonb_object_keys(tx) k ORDER BY k) <> ARRAY(SELECT h FROM unnest(v_tf) h ORDER BY h)
           OR EXISTS (SELECT 1 FROM jsonb_each(tx) e WHERE jsonb_typeof(e.value) <> 'string' OR char_length(e.value #>> '{}') > 50000) THEN
          RAISE EXCEPTION 'STOPPED: a story_text row does not have exactly the STORY_TEXT fields (text) except story_id';
        END IF;
        IF tx->>'run_id' <> v_run THEN RAISE EXCEPTION 'STOPPED: story_text run_id is not the file run_id'; END IF;
        IF NOT (tx->>'lead_id' = ANY (v_leads)) OR tx->>'lead_id' = ANY (v_tleads) THEN
          RAISE EXCEPTION 'STOPPED: story_text lead % has no story or is repeated', left(tx->>'lead_id', 100);
        END IF;
        v_tleads := v_tleads || (tx->>'lead_id');
      END LOOP;
      IF cardinality(v_tleads) <> cardinality(v_leads) THEN RAISE EXCEPTION 'STOPPED: every story needs exactly one story_text row'; END IF;

      -- the batch: file, rows, events, log rows, hook, finish (contract C6 order)
      v_batch := research.begin_import('nyc', v_unit, jsonb_build_object(
        'files', jsonb_build_object(v_id, jsonb_build_object('sha256', v_sha, 'md5', v_md5)),
        'writer', jsonb_build_object('assignment_id', v_aid, 'kind', v_kind, 'run_id', v_run)), now());
      INSERT INTO research.run_file (city_id, run_id, unit_id, kind, drive_file_id, content, import_batch_id, file_name, retry,
                                     drive_md5, drive_modified_utc, sha256)
      VALUES ('nyc', v_run, v_unit, 'result', v_id, v_content, v_batch, v_name, false, v_md5, v_mod, v_sha);
      FOR st IN SELECT e FROM jsonb_array_elements(j->'stories') WITH ORDINALITY AS x(e, o) ORDER BY o LOOP
        -- 3 digits up to ST999, then 4 and more (STORY-PLAN v1.12 step 8.3); lpad alone would cut ST1000 to ST100
        v_n := nextval('research.story_id_seq'); v_sid := 'ST' || CASE WHEN v_n < 1000 THEN lpad(v_n::text, 3, '0') ELSE v_n::text END;
        -- map_years: STORY-PLAN v1.12 step 8.4 (snapshot years with an A, B or C INDEX row for the place)
        SELECT string_agg(y, ';' ORDER BY y) INTO v_my FROM (SELECT DISTINCT t.row_raw->>'year' AS y
          FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
          WHERE t.city_id = 'nyc' AND t.tab = 'INDEX' AND t.live AND t.row_raw->>'place_id' = st->>'index_place_id'
            AND t.row_raw->>'disposition' IN ('A','B','C')) x;
        IF coalesce(st->>'index_place_id', '') = '' OR coalesce(v_my, '') = '' THEN v_my := 'record-only-map'; END IF;
        v_row := (st - 'lead_id') || jsonb_build_object('story_id', v_sid, 'map_years (standing confirmed)', v_my);
        FOREACH lc IN ARRAY s_st.link_cols LOOP
          v_row := v_row || jsonb_build_object(lc || '__urls', CASE WHEN st->>lc = '' THEN '[]' ELSE jsonb_build_array(st->>lc)::text END);
        END LOOP;
        IF ARRAY(SELECT k FROM jsonb_object_keys(v_row) k ORDER BY k) <> ARRAY(SELECT h FROM unnest(s_st.headers) h ORDER BY h) THEN
          RAISE EXCEPTION 'STOPPED: built STORIES row does not match the headers';
        END IF;
        INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw)
        VALUES ('nyc', v_batch, 'STORIES', v_sid, nextval('research.writer_row_seq'), v_row);
        INSERT INTO research.write_event (batch_id, kind, tab, row_key, editor, old_row, new_row)
        VALUES (v_batch, 'add', 'STORIES', v_sid, 'night-' || v_run, NULL, v_row);
        v_map := v_map || jsonb_build_object(st->>'lead_id', v_sid);
        v_ids := v_ids || v_sid;
      END LOOP;
      FOR tx IN SELECT e FROM jsonb_array_elements(j->'story_text') WITH ORDINALITY AS x(e, o) ORDER BY o LOOP
        v_sid := v_map->>(tx->>'lead_id');
        v_row := tx || jsonb_build_object('story_id', v_sid);
        INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw)
        VALUES ('nyc', v_batch, 'STORY_TEXT', v_sid || '@' || v_run, nextval('research.writer_row_seq'), v_row);
        INSERT INTO research.write_event (batch_id, kind, tab, row_key, editor, old_row, new_row)
        VALUES (v_batch, 'add', 'STORY_TEXT', v_sid || '@' || v_run, 'night-' || v_run, NULL, v_row);
      END LOOP;
      FOREACH v_dest IN ARRAY ARRAY['runlog','summary','files'] LOOP
        INSERT INTO research.log_row (batch_id, dest, ord, key, row)
        SELECT v_batch, v_dest, o, v_aid || '.' || v_dest || '.' || o, e FROM jsonb_array_elements(j->'logs'->v_dest) WITH ORDINALITY AS x(e, o);
      END LOOP;
      v_hook := research.queue_hook(v_batch, v_aid, 'night-' || v_run, jsonb_build_object('kind', v_kind, 'run_id', v_run,
                  'story_ids', to_jsonb(v_ids), 'lead_map', v_map, 'queue', j->'queue', 'runlog', j->'logs'->'runlog'));
      PERFORM research.finish_import(v_batch);
      v_status := 'PASS';
      v_out := jsonb_build_object('status', 'PASS', 'batch_id', v_batch, 'story_ids', to_jsonb(v_ids), 'logs', j->'logs',
                                  'logs_done', false, 'hook_result', v_hook);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- everything above is rolled back (batch, rows, events, file, log rows, hook writes); log and answer normally
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_o := research.writer_outcome(v_state, v_msg);
    v_status := v_o[1]; v_reason := v_o[2]; v_batch := NULL; v_hook := NULL; v_out := NULL;
  END;
  END IF;
  INSERT INTO research.writer_log (fn, file_name, drive_file_id, sha256, batch_id, outcome, reason, hook_result)
  VALUES ('put_result', left(v_name, 300), left(v_id, 200), left(v_sha, 64), v_batch, v_status, v_reason, v_hook);
  RETURN coalesce(v_out, jsonb_build_object('status', v_status, 'reason', v_reason));
END $$;

-- api.put_edit: one edit file, one batch WE-<n>. Each change an edit of an editable column (old must equal the live
-- value; a link column also sets its __urls) or a retire. ALREADY by Drive file id (contract C3).
CREATE FUNCTION api.put_edit(drive_file_id text, file_name text, drive_modified_utc timestamptz, md5 text, sha256 text, content text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  v_id text := put_edit.drive_file_id; v_name text := put_edit.file_name; v_mod timestamptz := put_edit.drive_modified_utc;
  v_md5 text := put_edit.md5; v_sha text := put_edit.sha256; v_content text := put_edit.content;
  v_status text; v_reason text; v_state text; v_msg text; v_out jsonb; v_o text[];
  j jsonb; ch jsonb; v_editor text; v_unit text; v_batch bigint; v_old bigint; v_kind text;
  s research.tab_schema; v_tk text; v_cur jsonb; v_new jsonb; v_state_map jsonb := '{}'; v_events jsonb := '[]'; v_keys text[] := '{}';
  v_base jsonb; v_final jsonb; v_tab text; v_key text; v_col text; v_i integer; e jsonb; v_oldsha text;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NOT NULL THEN
    v_status := 'STOPPED';
  ELSE
  BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));
    IF research.fence_closed() THEN RAISE EXCEPTION 'STOPPED: fenced'; END IF;
    IF v_content IS NULL OR octet_length(v_content) > 2000000 THEN RAISE EXCEPTION 'STOPPED: size limit: file over 2,000,000 bytes or empty'; END IF;
    IF v_id IS NULL OR v_id !~ '^[A-Za-z0-9_-]{1,200}$' THEN RAISE EXCEPTION 'STOPPED: bad Drive file id'; END IF;
    IF v_name IS NULL OR v_name !~ '^edit__[0-9]{8}-[0-9]{4}__[A-Za-z0-9._-]{1,100}\.json$' THEN
      RAISE EXCEPTION 'STOPPED: file name is not edit__<yyyymmdd-hhmm>__<editor>.json';
    END IF;
    IF v_mod IS NULL THEN RAISE EXCEPTION 'STOPPED: drive_modified_utc is required'; END IF;
    IF v_md5 IS DISTINCT FROM md5(convert_to(v_content, 'UTF8')) THEN RAISE EXCEPTION 'STOPPED: md5 differs from the content'; END IF;
    IF v_sha IS DISTINCT FROM research.utf8_sha256(v_content) THEN RAISE EXCEPTION 'STOPPED: sha256 differs from the content'; END IF;
    SELECT f.import_batch_id, f.kind, f.sha256 INTO v_old, v_kind, v_oldsha FROM research.run_file f WHERE f.drive_file_id = v_id;
    IF v_old IS NOT NULL THEN
      IF v_kind <> 'edit' THEN RAISE EXCEPTION 'STOPPED: Drive file % is already stored as a %', v_id, v_kind; END IF;
      -- ChatGPT code review 1 F2: a file changed after it was applied is never acknowledged as the old one
      IF v_oldsha <> v_sha THEN RAISE EXCEPTION 'STOPPED: Drive file % was changed after it was applied (sha256 differs); write a new edit file', v_id; END IF;
      v_status := 'ALREADY'; v_batch := v_old;
      v_out := jsonb_build_object('status', 'ALREADY', 'batch_id', v_old);
    ELSE
      BEGIN j := v_content::jsonb; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'STOPPED: not JSON'; END;
      IF jsonb_typeof(j) IS DISTINCT FROM 'object' OR ARRAY(SELECT k FROM jsonb_object_keys(j) k ORDER BY k) <> ARRAY['changes','editor','format','why'] THEN
        RAISE EXCEPTION 'STOPPED: the file is not one object with exactly the nyc-edit/1 fields';
      END IF;
      IF j->>'format' IS DISTINCT FROM 'nyc-edit/1' THEN RAISE EXCEPTION 'STOPPED: format is not nyc-edit/1'; END IF;
      v_editor := j->>'editor';
      IF jsonb_typeof(j->'editor') <> 'string' OR v_editor !~ '^[A-Za-z0-9._-]{1,100}$' THEN RAISE EXCEPTION 'STOPPED: bad editor name'; END IF;
      IF jsonb_typeof(j->'why') <> 'string' OR char_length(j->>'why') > 2000 THEN RAISE EXCEPTION 'STOPPED: why must be text under 2,000 characters'; END IF;
      IF jsonb_typeof(j->'changes') IS DISTINCT FROM 'array' OR jsonb_array_length(j->'changes') NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'STOPPED: changes must be a list of 1 to 200';
      END IF;
      -- pass 1: apply every change in order to the working rows; one event per change
      FOR ch, v_i IN SELECT x, o FROM jsonb_array_elements(j->'changes') WITH ORDINALITY AS y(x, o) LOOP
        IF jsonb_typeof(ch) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(ch) x WHERE jsonb_typeof(x.value) <> 'string') THEN
          RAISE EXCEPTION 'STOPPED: change % is not an object of text fields', v_i;
        END IF;
        v_tab := ch->>'tab'; v_key := ch->>'key';
        SELECT * INTO s FROM research.tab_schema t WHERE t.tab = v_tab;
        IF NOT FOUND OR s.owner <> 'writer' THEN RAISE EXCEPTION 'STOPPED: change %: tab % is not writer-owned', v_i, left(coalesce(v_tab, 'none'), 40); END IF;
        v_tk := v_tab || '|' || coalesce(v_key, '');
        IF v_state_map ? v_tk THEN v_cur := v_state_map->v_tk;
        ELSE
          SELECT t.row_raw INTO v_cur FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
           WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.row_key = v_key AND t.live;
          IF v_cur IS NULL THEN RAISE EXCEPTION 'STOPPED: change %: no live % row %', v_i, v_tab, left(coalesce(v_key, 'none'), 100); END IF;
          v_keys := v_keys || v_tk;
        END IF;
        IF jsonb_typeof(v_cur) = 'null' THEN RAISE EXCEPTION 'STOPPED: change %: % % was retired earlier in this file', v_i, v_tab, v_key; END IF;
        IF ch->>'op' = 'edit' THEN
          IF ARRAY(SELECT k FROM jsonb_object_keys(ch) k ORDER BY k) <> ARRAY['col','key','new','old','op','tab'] THEN
            RAISE EXCEPTION 'STOPPED: change %: an edit has exactly op, tab, key, col, old, new', v_i;
          END IF;
          v_col := ch->>'col';
          IF NOT (v_col = ANY (s.editable_cols)) THEN RAISE EXCEPTION 'STOPPED: change %: column % is not editable', v_i, left(v_col, 100); END IF;
          IF v_cur->>v_col IS DISTINCT FROM ch->>'old' THEN RAISE EXCEPTION 'STOPPED: change %: old value of % % differs from the live row', v_i, v_key, v_col; END IF;
          IF char_length(ch->>'new') > 50000 THEN RAISE EXCEPTION 'STOPPED: change %: new value over 50,000 characters', v_i; END IF;
          v_new := v_cur || jsonb_build_object(v_col, ch->>'new');
          IF v_col = ANY (s.link_cols) THEN
            IF ch->>'new' <> '' AND ch->>'new' !~ '^https?://[^[:space:]]+$' THEN RAISE EXCEPTION 'STOPPED: change %: % holds more than one link or no link', v_i, v_col; END IF;
            v_new := v_new || jsonb_build_object(v_col || '__urls', CASE WHEN ch->>'new' = '' THEN '[]' ELSE jsonb_build_array(ch->>'new')::text END);
          END IF;
          v_events := v_events || jsonb_build_array(jsonb_build_object('kind', 'edit', 'tab', v_tab, 'key', v_key, 'old', v_cur, 'new', v_new));
          v_state_map := v_state_map || jsonb_build_object(v_tk, v_new);
        ELSIF ch->>'op' = 'retire' THEN
          IF ARRAY(SELECT k FROM jsonb_object_keys(ch) k ORDER BY k) <> ARRAY['key','op','reason','tab'] THEN
            RAISE EXCEPTION 'STOPPED: change %: a retire has exactly op, tab, key, reason', v_i;
          END IF;
          v_events := v_events || jsonb_build_array(jsonb_build_object('kind', 'retire', 'tab', v_tab, 'key', v_key, 'old', v_cur, 'new', NULL));
          v_state_map := v_state_map || jsonb_build_object(v_tk, 'null'::jsonb);
        ELSE
          RAISE EXCEPTION 'STOPPED: change %: op is not edit or retire', v_i;
        END IF;
      END LOOP;
      -- pass 2: the batch
      v_unit := 'WE-' || (coalesce((SELECT max(substr(b.unit_id, 4)::bigint) FROM research.import_batch b WHERE b.unit_id ~ '^WE-[0-9]+$'), 0) + 1);
      v_batch := research.begin_import('nyc', v_unit, jsonb_build_object(
        'files', jsonb_build_object(v_id, jsonb_build_object('sha256', v_sha, 'md5', v_md5)),
        'writer', jsonb_build_object('editor', v_editor, 'changes', jsonb_array_length(j->'changes'))), now());
      INSERT INTO research.run_file (city_id, run_id, unit_id, kind, drive_file_id, content, import_batch_id, file_name, retry,
                                     drive_md5, drive_modified_utc, sha256)
      VALUES ('nyc', v_unit, v_unit, 'edit', v_id, v_content, v_batch, v_name, false, v_md5, v_mod, v_sha);
      FOREACH v_tk IN ARRAY v_keys LOOP
        v_tab := split_part(v_tk, '|', 1); v_key := substr(v_tk, char_length(v_tab) + 2);
        v_final := v_state_map->v_tk;
        SELECT t.row_raw INTO v_base FROM research.tab_row t WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.row_key = v_key AND t.live;
        IF jsonb_typeof(v_final) = 'null' THEN
          UPDATE research.tab_row t SET live = false, removed_from_tab = true, superseded_by_batch_id = v_batch
           WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.row_key = v_key AND t.live;
        ELSIF v_final <> v_base THEN
          UPDATE research.tab_row t SET live = false, superseded_by_batch_id = v_batch
           WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.row_key = v_key AND t.live;
          INSERT INTO research.tab_row (city_id, import_batch_id, tab, row_key, sheet_row, row_raw)
          VALUES ('nyc', v_batch, v_tab, v_key, nextval('research.writer_row_seq'), v_final);
        END IF;
      END LOOP;
      FOR e IN SELECT x FROM jsonb_array_elements(v_events) WITH ORDINALITY AS y(x, o) ORDER BY o LOOP
        INSERT INTO research.write_event (batch_id, kind, tab, row_key, editor, old_row, new_row)
        VALUES (v_batch, e->>'kind', e->>'tab', e->>'key', v_editor, e->'old', CASE WHEN e->>'kind' = 'retire' THEN NULL ELSE e->'new' END);
      END LOOP;
      PERFORM research.finish_import(v_batch);
      v_status := 'PASS';
      v_out := jsonb_build_object('status', 'PASS', 'batch_id', v_batch, 'events', jsonb_array_length(v_events));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_o := research.writer_outcome(v_state, v_msg);
    v_status := v_o[1]; v_reason := v_o[2]; v_batch := NULL; v_out := NULL;
  END;
  END IF;
  INSERT INTO research.writer_log (fn, file_name, drive_file_id, sha256, batch_id, outcome, reason)
  VALUES ('put_edit', left(v_name, 300), left(v_id, 200), left(v_sha, 64), v_batch, v_status, v_reason);
  RETURN coalesce(v_out, jsonb_build_object('status', v_status, 'reason', v_reason));
END $$;

-- api.unfinished_logs: read-only; up to 20 writer batches with unconfirmed log rows after after_batch_id (C12 step 6)
CREATE FUNCTION api.unfinished_logs(after_batch_id bigint, max_batches integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp AS $$
  WITH b AS (SELECT l.batch_id FROM research.log_row l WHERE l.batch_id > coalesce(unfinished_logs.after_batch_id, 0)
             GROUP BY l.batch_id HAVING bool_or(l.confirmed_utc IS NULL)
             ORDER BY l.batch_id LIMIT least(greatest(coalesce(unfinished_logs.max_batches, 20), 1), 20))
  SELECT jsonb_build_object('status', 'PASS',
    'batches', coalesce(jsonb_agg(jsonb_build_object('batch_id', b.batch_id, 'assignment_id', substr(ib.unit_id, 4),
        'file_name', (SELECT f.file_name FROM research.run_file f WHERE f.import_batch_id = b.batch_id ORDER BY f.run_file_id LIMIT 1),
        'logs', research.batch_logs(b.batch_id),
        'keys', (SELECT jsonb_agg(l.key ORDER BY l.dest, l.ord) FROM research.log_row l WHERE l.batch_id = b.batch_id))
      ORDER BY b.batch_id), '[]'::jsonb),
    'last_batch_id', max(b.batch_id))
  FROM b JOIN research.import_batch ib ON ib.batch_id = b.batch_id
$$;

-- api.logs_done: confirms a batch's log rows; the key list must equal the batch's keys. Allowed after the fence.
CREATE FUNCTION api.logs_done(batch_id bigint, keys jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE v_batch bigint := logs_done.batch_id; v_keys jsonb := logs_done.keys; v_reason text; v_status text := 'PASS';
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL THEN
    PERFORM 1 FROM research.log_row l WHERE l.batch_id = v_batch FOR UPDATE;
    IF NOT FOUND THEN v_reason := 'batch has no log rows';
    ELSIF jsonb_typeof(v_keys) IS DISTINCT FROM 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_keys) x WHERE jsonb_typeof(x) <> 'string')
       OR ARRAY(SELECT x FROM jsonb_array_elements_text(v_keys) x ORDER BY x COLLATE "C")
          <> ARRAY(SELECT l.key FROM research.log_row l WHERE l.batch_id = v_batch ORDER BY l.key COLLATE "C") THEN
      v_reason := 'keys differ from the batch''s log keys';
    ELSE
      UPDATE research.log_row l SET confirmed_utc = now() WHERE l.batch_id = v_batch AND l.confirmed_utc IS NULL;
    END IF;
  END IF;
  IF v_reason IS NOT NULL THEN v_status := 'STOPPED'; END IF;
  INSERT INTO research.writer_log (fn, batch_id, outcome, reason)
  VALUES ('logs_done', CASE WHEN EXISTS (SELECT 1 FROM research.import_batch b WHERE b.batch_id = v_batch) THEN v_batch END, v_status, v_reason);
  RETURN jsonb_strip_nulls(jsonb_build_object('status', v_status, 'reason', v_reason, 'batch_id', v_batch, 'logs_done', v_status = 'PASS'));
END $$;

-- api.events_since: read-only, one snapshot. Up to 200 events after the tab's cursor, hw = the newest event id now,
-- plus every later event up to hw for the row keys in the page (ChatGPT M1).
CREATE FUNCTION api.events_since(tab text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp AS $$
#variable_conflict use_column
DECLARE v_tab text := events_since.tab; v_cur bigint; v_hw bigint; v_last bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = v_tab AND s.owner = 'writer') THEN
    RETURN jsonb_build_object('status', 'STOPPED', 'reason', 'tab is not writer-owned');
  END IF;
  v_cur := coalesce((SELECT c.event_id FROM research.copy_cursor c WHERE c.tab = v_tab), 0);
  v_hw := coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = v_tab), 0);
  v_last := (SELECT max(p.event_id) FROM (SELECT e.event_id FROM research.write_event e WHERE e.tab = v_tab AND e.event_id > v_cur
             ORDER BY e.event_id LIMIT 200) p);
  RETURN jsonb_build_object('status', 'PASS', 'tab', v_tab, 'cursor', v_cur, 'hw', v_hw, 'page_last', coalesce(v_last, v_cur),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', e.event_id, 'batch_id', e.batch_id, 'kind', e.kind, 'row_key', e.row_key,
        'editor', e.editor, 'old_row', e.old_row, 'new_row', e.new_row, 'utc', e.utc) ORDER BY e.event_id)
      FROM research.write_event e WHERE e.tab = v_tab AND e.event_id > v_cur AND e.event_id <= v_hw
        AND (e.event_id <= v_last OR e.row_key IN (SELECT e2.row_key FROM research.write_event e2
                                                   WHERE e2.tab = v_tab AND e2.event_id > v_cur AND e2.event_id <= v_last))), '[]'::jsonb));
END $$;

-- api.tab_snapshot: read-only, one snapshot: all live rows of a writer tab and its newest event id
CREATE FUNCTION api.tab_snapshot(tab text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = tab_snapshot.tab AND s.owner = 'writer')
    THEN jsonb_build_object('status', 'STOPPED', 'reason', 'tab is not writer-owned')
    ELSE jsonb_build_object('status', 'PASS', 'tab', tab_snapshot.tab,
      'event_id', coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = tab_snapshot.tab), 0),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('row_key', t.row_key, 'row', t.row_raw) ORDER BY t.row_key COLLATE "C")
        FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
        WHERE t.city_id = 'nyc' AND t.tab = tab_snapshot.tab AND t.live), '[]'::jsonb)) END
$$;

-- api.copy_done: moves a tab's copy cursor forward only, never past the newest event
CREATE FUNCTION api.copy_done(tab text, event_id bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
#variable_conflict use_column
DECLARE v_tab text := copy_done.tab; v_ev bigint := copy_done.event_id; v_reason text; v_cur bigint; v_hw bigint;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));
    IF research.fence_closed() THEN v_reason := 'fenced';
    ELSIF NOT EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = v_tab AND s.owner = 'writer') THEN v_reason := 'tab is not writer-owned';
    ELSE
      v_cur := coalesce((SELECT c.event_id FROM research.copy_cursor c WHERE c.tab = v_tab), 0);
      v_hw := coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = v_tab), 0);
      IF v_ev IS NULL OR v_ev < v_cur THEN v_reason := 'copy_done backwards: cursor ' || v_cur || ', asked ' || coalesce(v_ev::text, 'null');
      ELSIF v_ev > v_hw THEN v_reason := 'copy_done beyond the newest event ' || v_hw;
      ELSE
        INSERT INTO research.copy_cursor (tab, event_id, utc) VALUES (v_tab, v_ev, now())
        ON CONFLICT (tab) DO UPDATE SET event_id = excluded.event_id, utc = excluded.utc;
      END IF;
    END IF;
  END IF;
  INSERT INTO research.writer_log (fn, outcome, reason) VALUES ('copy_done', CASE WHEN v_reason IS NULL THEN 'PASS' ELSE 'STOPPED' END, v_reason);
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('status', 'STOPPED', 'reason', v_reason); END IF;
  RETURN jsonb_build_object('status', 'PASS', 'tab', v_tab, 'cursor', v_ev, 'copy_fresh', research.copy_fresh());
END $$;

-- api.mirror_stop: the copy found a value outside the row's chain, or failed 6 times: stop the tab
CREATE FUNCTION api.mirror_stop(tab text, reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
#variable_conflict use_column
DECLARE v_tab text := mirror_stop.tab; v_why text := left(mirror_stop.reason, 2000); v_reason text;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));
    IF research.fence_closed() THEN v_reason := 'fenced';
    ELSIF NOT EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab = v_tab AND s.owner = 'writer') THEN v_reason := 'tab is not writer-owned';
    ELSE
      INSERT INTO research.mirror_flag (tab, stopped, reason, utc) VALUES (v_tab, true, coalesce(v_why, 'stopped'), now())
      ON CONFLICT (tab) DO UPDATE SET stopped = true, reason = excluded.reason, utc = excluded.utc;
    END IF;
  END IF;
  INSERT INTO research.writer_log (fn, outcome, reason) VALUES ('mirror_stop', CASE WHEN v_reason IS NULL THEN 'PASS' ELSE 'STOPPED' END, coalesce(v_reason, v_why));
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('status', 'STOPPED', 'reason', v_reason); END IF;
  RETURN jsonb_build_object('status', 'PASS', 'tab', v_tab, 'copy_fresh', false);
END $$;

-- api.mirror_result: compares the tracker's row hashes with the database at snapshot_event_id; logs MIRROR_OK or
-- MIRROR_DIFF in nightly_run. OK clears the flag and moves the cursor to the snapshot (forward only); DIFF stops the tab.
CREATE FUNCTION api.mirror_result(tab text, hashes jsonb, snapshot_event_id bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
#variable_conflict use_column
DECLARE v_tab text := mirror_result.tab; v_h jsonb := mirror_result.hashes; v_snap bigint := mirror_result.snapshot_event_id;
  v_reason text; v_status text; v_hw bigint; v_db jsonb; v_diff text[]; v_n integer; s research.tab_schema;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('research.import'));
    SELECT * INTO s FROM research.tab_schema t WHERE t.tab = v_tab;
    v_hw := coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = v_tab), 0);
    IF research.fence_closed() THEN v_reason := 'fenced';
    ELSIF NOT FOUND OR s.owner <> 'writer' THEN v_reason := 'tab is not writer-owned';
    ELSIF jsonb_typeof(v_h) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_each(v_h) x WHERE jsonb_typeof(x.value) <> 'string') THEN
      v_reason := 'hashes must be an object of row_key: hash';
    ELSIF v_snap IS DISTINCT FROM v_hw THEN v_status := 'RETRY'; v_reason := 'events after snapshot ' || coalesce(v_snap::text, 'null') || ' (newest ' || v_hw || '): take a new snapshot';
    END IF;
  END IF;
  IF v_reason IS NOT NULL THEN
    v_status := coalesce(v_status, 'STOPPED');
    INSERT INTO research.writer_log (fn, outcome, reason) VALUES ('mirror_result', v_status, v_reason);
    RETURN jsonb_build_object('status', v_status, 'reason', v_reason);
  END IF;
  SELECT coalesce(jsonb_object_agg(t.row_key, research.row_hash(s.headers, t.row_raw)), '{}'), count(*) INTO v_db, v_n
    FROM research.tab_row t JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
   WHERE t.city_id = 'nyc' AND t.tab = v_tab AND t.live;
  v_diff := ARRAY(SELECT k FROM (SELECT jsonb_object_keys(v_db) k UNION SELECT jsonb_object_keys(v_h)) x
                  WHERE v_db->>k IS DISTINCT FROM v_h->>k ORDER BY k COLLATE "C");
  v_status := CASE WHEN cardinality(v_diff) = 0 THEN 'MIRROR_OK' ELSE 'MIRROR_DIFF' END;
  INSERT INTO research.nightly_run (export_group, tab, status, reason, row_count, snapshot_event_id, client_version)
  VALUES ((now() AT TIME ZONE 'America/New_York')::date, v_tab, v_status,
          CASE WHEN v_status = 'MIRROR_DIFF' THEN left(cardinality(v_diff) || ' rows differ: ' || array_to_string(v_diff, ', '), 2000) END,
          v_n, v_snap, 'writer');
  IF v_status = 'MIRROR_OK' THEN
    INSERT INTO research.mirror_flag (tab, stopped, reason, utc) VALUES (v_tab, false, NULL, now())
    ON CONFLICT (tab) DO UPDATE SET stopped = false, reason = NULL, utc = excluded.utc;
    INSERT INTO research.copy_cursor (tab, event_id, utc) VALUES (v_tab, v_snap, now())
    ON CONFLICT (tab) DO UPDATE SET event_id = greatest(research.copy_cursor.event_id, excluded.event_id), utc = excluded.utc;
  ELSE
    INSERT INTO research.mirror_flag (tab, stopped, reason, utc) VALUES (v_tab, true, 'mirror diff: ' || cardinality(v_diff) || ' rows', now())
    ON CONFLICT (tab) DO UPDATE SET stopped = true, reason = excluded.reason, utc = excluded.utc;
  END IF;
  INSERT INTO research.writer_log (fn, outcome, reason) VALUES ('mirror_result', v_status, v_tab || ' ' || cardinality(v_diff) || ' differences');
  RETURN jsonb_build_object('status', v_status, 'tab', v_tab, 'row_count', v_n, 'snapshot_event_id', v_snap, 'differences', to_jsonb(v_diff));
END $$;

-- api.writer_health: read-only state for mirrorCheck and the alarm
CREATE FUNCTION api.writer_health()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp AS $$
  SELECT jsonb_build_object('status', 'PASS',
    'env', coalesce(research.env_now(), 'unmarked'),
    'fence', (SELECT jsonb_build_object('closed', f.closed, 'closed_utc', f.closed_utc, 'final_write_event', f.final_write_event,
                                        'final_queue_event', f.final_queue_event) FROM research.writer_fence f WHERE f.id = 1),
    'copy_fresh', research.copy_fresh(),
    'tabs', coalesce((SELECT jsonb_agg(jsonb_build_object('tab', s.tab, 'owner', s.owner, 'cursor', x.cur, 'hw', x.hw, 'behind', x.hw - x.cur,
        'stopped', coalesce(m.stopped, false), 'stop_reason', m.reason) ORDER BY s.tab)
      FROM research.tab_schema s
      CROSS JOIN LATERAL (SELECT coalesce((SELECT c.event_id FROM research.copy_cursor c WHERE c.tab = s.tab), 0) AS cur,
                                 coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = s.tab), 0) AS hw) x
      LEFT JOIN research.mirror_flag m ON m.tab = s.tab
      WHERE s.tab IN ('STORIES','STORY_TEXT')), '[]'::jsonb),
    'logs_pending_30m', coalesce((SELECT jsonb_agg(p.batch_id ORDER BY p.batch_id) FROM (SELECT l.batch_id FROM research.log_row l
        JOIN research.import_batch b ON b.batch_id = l.batch_id WHERE l.confirmed_utc IS NULL AND b.finished_utc < now() - interval '30 minutes'
        GROUP BY l.batch_id) p), '[]'::jsonb),
    'last_24h', coalesce((SELECT jsonb_object_agg(r.outcome, r.n) FROM (SELECT w.outcome, count(*) n FROM research.writer_log w
        WHERE w.utc > now() - interval '24 hours' AND w.outcome IN ('RETRY','STOPPED','MIRROR_DIFF') GROUP BY w.outcome) r), '{}'::jsonb),
    'queue_alarm', research.queue_alarm())
$$;

-- api.whoami: the environment marker, research.env_now() (contract C11, amendment 3): 'unmarked' on a branch with no
-- marker of its own (a copy of a marked branch included); each project refuses a mismatch
CREATE FUNCTION api.whoami()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS
$$ SELECT coalesce(research.env_now(), 'unmarked') $$;

-- ---------- 7b. the pull's view of writer-owned tabs (part 1 section 3, PR 3) ----------
-- Owned by the schema owner like the 0008 views (it reads as the owner). Per writer-owned tab: the newest write_event id
-- (0 if none), the live row count and the key-set hash over the same rows as research.raw_row (the put_tab keyset rule, 0006: keys in
-- byte order, joined by newline; built-in sha256, since a function in a view is checked against the reader). The pull reads it and raw_row in one REPEATABLE READ READ ONLY transaction, so the event
-- id and the rows are one state. No mirror requirement: the database is the truth for these tabs.
CREATE VIEW research.writer_tab_pull AS
  SELECT s.tab,
         coalesce((SELECT max(e.event_id) FROM research.write_event e WHERE e.tab = s.tab), 0) AS write_event_id,
         k.row_count,
         encode(sha256(convert_to(coalesce(k.keys, ''), 'UTF8')), 'hex') AS keyset_sha256
  FROM research.tab_schema s
  CROSS JOIN LATERAL (SELECT count(*) AS row_count, string_agg(r.row_key, E'\n' ORDER BY r.row_key COLLATE "C") AS keys
                      FROM research.raw_row r WHERE r.tab = s.tab) k          -- one pass over the rows (Copilot PR 3)
  WHERE s.owner = 'writer';
REVOKE ALL ON research.writer_tab_pull FROM PUBLIC;
GRANT SELECT ON research.writer_tab_pull TO nyc_reader;

-- ---------- 8. owners, grants (nothing for PUBLIC; nyc_door, nyc_loader, importer gain nothing; nyc_reader only SELECT on writer_tab_pull, 7b) ----------
REVOKE ALL ON FUNCTION research.queue_hook(bigint, text, text, jsonb), research.queue_alarm(), research.fence_closed(), research.copy_fresh(),
  research.row_hash(text[], jsonb), research.batch_logs(bigint), research.writer_call_check(), research.writer_outcome(text, text),
  research.close_writer_fence(text),
  api.put_result(text, text, timestamptz, text, text, text), api.put_edit(text, text, timestamptz, text, text, text),
  api.unfinished_logs(bigint, integer), api.logs_done(bigint, jsonb), api.events_since(text), api.tab_snapshot(text),
  api.copy_done(text, bigint), api.mirror_stop(text, text), api.mirror_result(text, jsonb, bigint), api.writer_health(), api.whoami() FROM PUBLIC;
REVOKE ALL ON research.live_story_rows FROM PUBLIC;
-- nyc_wdoor: only what the door functions do
GRANT USAGE ON SCHEMA research TO nyc_wdoor;
-- amendment 3: whoami and writer_health (owner nyc_wdoor) read the marker; only nyc_wdoor besides its owner may run it
GRANT EXECUTE ON FUNCTION research.env_now() TO nyc_wdoor;
GRANT EXECUTE ON FUNCTION research.begin_import(text, text, jsonb, timestamptz), research.finish_import(bigint),
  research.utf8_sha256(text), research.has_blank_key(jsonb) TO nyc_wdoor;
GRANT SELECT ON research.import_batch, research.tab_row, research.tab_schema, research.run_file, research.nightly_run TO nyc_wdoor;
GRANT INSERT (city_id, import_batch_id, tab, row_key, sheet_row, row_raw) ON research.tab_row TO nyc_wdoor;
GRANT UPDATE (live, removed_from_tab, superseded_by_batch_id) ON research.tab_row TO nyc_wdoor;
GRANT INSERT (city_id, run_id, unit_id, kind, drive_file_id, content, import_batch_id, file_name, retry, drive_md5,
  drive_modified_utc, sha256) ON research.run_file TO nyc_wdoor;
GRANT INSERT (export_group, tab, status, reason, row_count, snapshot_event_id, client_version) ON research.nightly_run TO nyc_wdoor;
GRANT SELECT, INSERT ON research.write_event, research.writer_log TO nyc_wdoor;
GRANT SELECT, INSERT, UPDATE (confirmed_utc) ON research.log_row TO nyc_wdoor;
GRANT SELECT ON research.writer_fence TO nyc_wdoor;
GRANT SELECT, INSERT, UPDATE ON research.copy_cursor, research.mirror_flag TO nyc_wdoor;
GRANT USAGE ON SEQUENCE research.story_id_seq, research.writer_row_seq TO nyc_wdoor;
ALTER FUNCTION research.queue_hook(bigint, text, text, jsonb) OWNER TO nyc_wdoor;
ALTER FUNCTION research.queue_alarm() OWNER TO nyc_wdoor;
ALTER FUNCTION research.fence_closed() OWNER TO nyc_wdoor;
ALTER FUNCTION research.copy_fresh() OWNER TO nyc_wdoor;
ALTER FUNCTION research.row_hash(text[], jsonb) OWNER TO nyc_wdoor;
ALTER FUNCTION research.batch_logs(bigint) OWNER TO nyc_wdoor;
ALTER FUNCTION research.writer_call_check() OWNER TO nyc_wdoor;
ALTER FUNCTION research.writer_outcome(text, text) OWNER TO nyc_wdoor;
ALTER VIEW research.live_story_rows OWNER TO nyc_wdoor;
-- the writer may run the door and nothing else
GRANT USAGE ON SCHEMA api TO nyc_writer, nyc_wdoor;
GRANT EXECUTE ON FUNCTION api.put_result(text, text, timestamptz, text, text, text), api.put_edit(text, text, timestamptz, text, text, text),
  api.unfinished_logs(bigint, integer), api.logs_done(bigint, jsonb), api.events_since(text), api.tab_snapshot(text),
  api.copy_done(text, bigint), api.mirror_stop(text, text), api.mirror_result(text, jsonb, bigint), api.writer_health(), api.whoami() TO nyc_writer;
ALTER FUNCTION api.put_result(text, text, timestamptz, text, text, text) OWNER TO nyc_wdoor;
ALTER FUNCTION api.put_edit(text, text, timestamptz, text, text, text) OWNER TO nyc_wdoor;
ALTER FUNCTION api.unfinished_logs(bigint, integer) OWNER TO nyc_wdoor;
ALTER FUNCTION api.logs_done(bigint, jsonb) OWNER TO nyc_wdoor;
ALTER FUNCTION api.events_since(text) OWNER TO nyc_wdoor;
ALTER FUNCTION api.tab_snapshot(text) OWNER TO nyc_wdoor;
ALTER FUNCTION api.copy_done(text, bigint) OWNER TO nyc_wdoor;
ALTER FUNCTION api.mirror_stop(text, text) OWNER TO nyc_wdoor;
ALTER FUNCTION api.mirror_result(text, jsonb, bigint) OWNER TO nyc_wdoor;
ALTER FUNCTION api.writer_health() OWNER TO nyc_wdoor;
ALTER FUNCTION api.whoami() OWNER TO nyc_wdoor;
-- the schema owner may read the contract state in attended checks (smoke, C8, C12; review 1)
GRANT EXECUTE ON FUNCTION research.fence_closed(), research.copy_fresh(), research.queue_alarm() TO CURRENT_USER;
GRANT SELECT ON research.live_story_rows TO CURRENT_USER;
REVOKE CREATE ON SCHEMA api, research FROM nyc_wdoor;
REVOKE nyc_wdoor FROM CURRENT_USER;

INSERT INTO core.schema_migrations (version, note) VALUES ('0009', 'writer door: write_event, log rows, put_result, put_edit, copy door (plan 47 stage 4 part 1)');
COMMIT;
