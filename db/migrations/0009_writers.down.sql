-- Undo 0009 (plan 47 stage 4 part 1). Works only while no writer batch, event or log row exists (it checks first);
-- after that the way back is contract C12 (owners back to copy), never this file. Restores every changed 0003-0008
-- object exactly as before, drops every 0009 object and the roles nyc_writer and nyc_wdoor.
-- Runs as the owner of schema research. Down order: 0010 down first, then this.
BEGIN;
-- ChatGPT code review 1 F5: the import lock first, held to commit, so no writer call or owner change can slip in after the checks
DO $$BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'run 0009.down in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
END$$;
DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0009') THEN RAISE EXCEPTION '0009 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION '0010 is applied: run 0010 down first'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0009.down as the owner of schema research';
  END IF;
  -- amendment 3 (ChatGPT code review 1): the marker of this branch, before any write; a copy reads unmarked until re-marked
  -- separate IFs: PL/pgSQL plans a whole expression, so a missing function must never reach the call
  IF to_regprocedure('research.env_now()') IS NULL THEN
    RAISE EXCEPTION 'environment marker is missing: run db/guard/env_mark.sql for this branch first; 0009.down refused';
  END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %: run db/guard/env_mark.sql for this branch first; 0009.down refused',
      coalesce(research.env_now(), 'unmarked');
  END IF;
  IF EXISTS (SELECT 1 FROM research.import_batch WHERE unit_id ~ '^(WR-A[0-9]+|WE-[0-9]+)$') OR EXISTS (SELECT 1 FROM research.write_event)
     OR EXISTS (SELECT 1 FROM research.log_row) OR EXISTS (SELECT 1 FROM research.run_file WHERE kind IN ('result','edit'))
     OR EXISTS (SELECT 1 FROM research.nightly_run WHERE status IN ('MIRROR_OK','MIRROR_DIFF')) THEN
    RAISE EXCEPTION 'a writer batch exists (or writer events, log rows or mirror rows): 0009.down cannot run; use the way back (contract C12)';
  END IF;
  IF EXISTS (SELECT 1 FROM research.tab_schema WHERE owner <> 'copy') THEN RAISE EXCEPTION 'a tab is writer-owned: set owners back to copy first'; END IF;
END$$;

-- the changed functions, exactly as 0003/0004, 0006, 0007, 0007a (api.put_tab: payload limit 4,000,000) and 0008 left them
CREATE OR REPLACE FUNCTION research.door_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.unit_id IN ('TAB-STORIES','TAB-DELIGHTS','TAB-INDEX','TAB-STORY_TEXT','TAB-PLACE_HOOKS','TAB-PEOPLE','TAB-NAME_LINKS','TAB-NUMBER_MAP',
                     'TAB-AREAS','TAB-AREA_HOOKS')
     AND session_user::text NOT IN ((SELECT n.nspowner::regrole::text FROM pg_catalog.pg_namespace n WHERE n.nspname = 'research'), 'authenticator') THEN
    RAISE EXCEPTION '% is a door tab: it is imported only through the nightly door (api.put_tab) or by the database owner', NEW.unit_id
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
      IF bu <> 'TAB-' || NEW.tab THEN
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
                     AND state = 'open' AND unit_id = bu AND city_id = NEW.city_id FOR SHARE) THEN
        RAISE EXCEPTION 'rows are superseded only by an open batch of unit %', bu USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION research.undo_import(p_batch bigint) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE bt research.import_batch; c jsonb; np bigint; nf bigint; nt bigint; rp bigint; rt bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
  LOCK TABLE research.promotion IN SHARE MODE;
  SELECT * INTO bt FROM research.import_batch WHERE batch_id = p_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'batch % not found', p_batch; END IF;
  IF bt.state NOT IN ('open','applied') THEN RAISE EXCEPTION 'batch % is %', p_batch, bt.state; END IF;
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
  IF v_limit = '0' THEN v_reason := 'time limit missing: 0';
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
    -- size limits (F14, A2): rows, columns, payload
    IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' OR jsonb_typeof(v_hjson) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'headers and rows must be JSON arrays';
    END IF;
    IF jsonb_array_length(v_rows) > 5000 THEN RAISE EXCEPTION 'size limit: rows (% over 5000)', jsonb_array_length(v_rows); END IF;
    IF jsonb_array_length(v_hjson) > 60 THEN RAISE EXCEPTION 'size limit: columns (% over 60)', jsonb_array_length(v_hjson); END IF;
    IF octet_length(v_rows::text) > 4000000 THEN RAISE EXCEPTION 'size limit: payload (% bytes over 4,000,000)', octet_length(v_rows::text); END IF;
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

CREATE OR REPLACE FUNCTION api.tonight()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp AS $$
  WITH g AS (SELECT (now() AT TIME ZONE 'America/New_York')::date AS d),
  per AS (
    SELECT s.tab,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d AND n.status IN ('PASS','ALREADY','NOTHING_NEW')
        ORDER BY n.copy_utc DESC, n.run_row_id DESC LIMIT 1) AS good,
      (SELECT max(n.run_row_id) FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d
        AND n.status IN ('PASS','ALREADY','NOTHING_NEW')) AS good_max,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d AND n.status IN ('STOPPED','FAIL')
        ORDER BY n.run_row_id DESC LIMIT 1) AS bad,
      (SELECT n FROM research.nightly_run n, g WHERE n.tab = s.tab AND n.export_group = g.d ORDER BY n.run_row_id DESC LIMIT 1) AS last,
      (SELECT max(n.logged_utc) FROM research.nightly_run n WHERE n.tab = s.tab AND n.status IN ('PASS','ALREADY','NOTHING_NEW')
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

-- the pull's view (PR 3) first: it reads write_event and tab_schema.owner
DROP VIEW research.writer_tab_pull;
-- every 0009 object: functions, view and grants of nyc_wdoor and nyc_writer, then the tables, then the roles
REVOKE nyc_writer FROM authenticator;
GRANT nyc_wdoor, nyc_writer TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
DROP FUNCTION research.close_writer_fence(text);
DROP TRIGGER tab_schema_owner_lock ON research.tab_schema;
DROP FUNCTION research.tab_owner_lock();
REVOKE EXECUTE ON FUNCTION research.env_now() FROM nyc_wdoor;   -- amendment 3; the marker itself stays (it belongs to the branch)
DROP OWNED BY nyc_wdoor, nyc_writer;
REVOKE nyc_wdoor, nyc_writer FROM CURRENT_USER;
DROP ROLE nyc_writer;
DROP ROLE nyc_wdoor;
DROP TABLE research.write_event, research.writer_log, research.log_row, research.writer_fence, research.copy_cursor, research.mirror_flag;
DROP SEQUENCE research.story_id_seq, research.writer_row_seq;

ALTER TABLE research.tab_schema DROP CONSTRAINT tab_schema_owner_check_0009;
ALTER TABLE research.tab_schema DROP COLUMN owner, DROP COLUMN editable_cols, DROP COLUMN link_cols;
ALTER TABLE research.nightly_run DROP CONSTRAINT nightly_run_mirror_check_0009;
ALTER TABLE research.nightly_run DROP CONSTRAINT nightly_run_status_check_0009;
ALTER TABLE research.nightly_run ADD CONSTRAINT nightly_run_status_check
  CHECK (status IN ('PASS','ALREADY','NOTHING_NEW','STOPPED','WAIT','SKIPPED','FAIL'));
ALTER TABLE research.nightly_run DROP COLUMN snapshot_event_id;
ALTER TABLE research.run_file DROP CONSTRAINT run_file_kind_check;
ALTER TABLE research.run_file ADD CONSTRAINT run_file_kind_check CHECK (kind IN
  ('packets','notes','sources','skeptic','story-claims','story-fragments','story-skeptic','story-notes',
   'story-sources','story-existing','blind','check'));
ALTER TABLE research.import_batch DROP CONSTRAINT import_batch_unit_check_0009;
ALTER TABLE research.import_batch ADD CONSTRAINT import_batch_unit_check_0008
  CHECK (unit_id ~ '^(MN[0-9]{2}-[0-9]{4}|US-[0-9]{4}|ST-(SQ|N|S|E|W)-[0-9]{4}|TAB-(STORIES|DELIGHTS|INDEX|STORY_TEXT|PLACE_HOOKS|PEOPLE|NAME_LINKS|NUMBER_MAP|AREAS|AREA_HOOKS))$');

DELETE FROM core.schema_migrations WHERE version = '0009';
COMMIT;
