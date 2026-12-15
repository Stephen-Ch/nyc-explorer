-- ExplorerWalks database, migration 0007a (plan stories-cap-4mb, plans/plan-stories-cap-4mb-draft7.md, approved Dec 12 2026):
-- api.put_tab refuses payloads over 4,000,000 bytes instead of 2,000,000. Nothing else changes: the body differs from 0006
-- only in that number and its message; owner nyc_door, rights, SECURITY DEFINER and settings are kept (CREATE OR REPLACE
-- keeps grants and owner; the guards check them, and volatility, parallel safety, strict, leakproof, before and after).
-- A production hotfix after 0007 and before 0008. One DO statement, no EXCEPTION handler: any failed check rolls back
-- all of it, the temporary membership and the schema_migrations row included.
-- The guard refuses a database that has 0008. Never run on a database that has 0009 (it would remove 0009's put_tab
-- checks): the guard refuses that too. 0009 itself sets
-- the same 4,000,000. Way back: 0007a_put_tab_4mb.down.sql, only with Stephen's yes (see the plan's Way back).
-- Runs as the owner of schema research. Tested on PostgreSQL 16 (local) and 18 (CI), also as a non-superuser owner.
DO $m$
DECLARE n integer; p pg_proc;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0007') THEN RAISE EXCEPTION '0007 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0007a') THEN RAISE EXCEPTION '0007a already applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0009') THEN
    RAISE EXCEPTION '0009 is applied: never run 0007a on it (0009 already has the 4,000,000 limit)';
  END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0008') THEN
    RAISE EXCEPTION '0008 is applied: 0007a runs only after 0007 and before 0008';
  END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0007a as the owner of schema research';
  END IF;
  SELECT count(*) INTO n FROM pg_proc q JOIN pg_namespace s ON s.oid = q.pronamespace WHERE s.nspname = 'api' AND q.proname = 'put_tab';
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly one api.put_tab, found %', n; END IF;
  SELECT q.* INTO p FROM pg_proc q JOIN pg_namespace s ON s.oid = q.pronamespace WHERE s.nspname = 'api' AND q.proname = 'put_tab';
  IF p.proargtypes::text <> '1082 25 1184 25 25 3802 3802' OR p.prorettype <> 'jsonb'::regtype THEN RAISE EXCEPTION 'put_tab arguments or return type differ'; END IF;
  IF p.proowner::regrole::text <> 'nyc_door' THEN RAISE EXCEPTION 'put_tab owner is %, not nyc_door', p.proowner::regrole; END IF;
  IF NOT p.prosecdef THEN RAISE EXCEPTION 'put_tab is not SECURITY DEFINER'; END IF;
  IF p.provolatile <> 'v' OR p.proparallel <> 'u' OR p.proisstrict OR p.proleakproof OR p.prokind <> 'f' OR p.proretset THEN
    RAISE EXCEPTION 'put_tab attributes differ (volatile %, parallel %, strict %, leakproof %)', p.provolatile, p.proparallel, p.proisstrict, p.proleakproof;
  END IF;
  IF p.proacl::text IS DISTINCT FROM '{nyc_door=X/nyc_door,nyc_loader=X/nyc_door}' THEN RAISE EXCEPTION 'put_tab rights differ: %', p.proacl; END IF;
  IF p.proconfig::text IS DISTINCT FROM '{"search_path=pg_catalog, research, pg_temp",lock_timeout=3s}' THEN RAISE EXCEPTION 'put_tab settings differ: %', p.proconfig; END IF;
  IF md5(p.prosrc) <> '8151144b08156288a27e647899401e58' THEN RAISE EXCEPTION 'put_tab body is not the 0006 body (md5 %)', md5(p.prosrc); END IF;

  -- temporary, so the owner may replace a function owned by nyc_door (revoked below, as in 0007)
  GRANT nyc_door TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
  EXECUTE $fn$CREATE OR REPLACE FUNCTION api.put_tab(export_group date, copy_id text, copy_utc timestamptz, tab text, client_version text,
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
END $$$fn$;
  REVOKE nyc_door FROM CURRENT_USER;

  -- after: the same function, only the body changed
  SELECT count(*) INTO n FROM pg_proc q JOIN pg_namespace s ON s.oid = q.pronamespace WHERE s.nspname = 'api' AND q.proname = 'put_tab';
  IF n <> 1 THEN RAISE EXCEPTION 'expected exactly one api.put_tab, found %', n; END IF;
  SELECT q.* INTO p FROM pg_proc q JOIN pg_namespace s ON s.oid = q.pronamespace WHERE s.nspname = 'api' AND q.proname = 'put_tab';
  IF p.proargtypes::text <> '1082 25 1184 25 25 3802 3802' OR p.prorettype <> 'jsonb'::regtype THEN RAISE EXCEPTION 'put_tab arguments or return type differ'; END IF;
  IF p.proowner::regrole::text <> 'nyc_door' THEN RAISE EXCEPTION 'put_tab owner is %, not nyc_door', p.proowner::regrole; END IF;
  IF NOT p.prosecdef THEN RAISE EXCEPTION 'put_tab is not SECURITY DEFINER'; END IF;
  IF p.provolatile <> 'v' OR p.proparallel <> 'u' OR p.proisstrict OR p.proleakproof OR p.prokind <> 'f' OR p.proretset THEN
    RAISE EXCEPTION 'put_tab attributes differ (volatile %, parallel %, strict %, leakproof %)', p.provolatile, p.proparallel, p.proisstrict, p.proleakproof;
  END IF;
  IF p.proacl::text IS DISTINCT FROM '{nyc_door=X/nyc_door,nyc_loader=X/nyc_door}' THEN RAISE EXCEPTION 'put_tab rights differ: %', p.proacl; END IF;
  IF p.proconfig::text IS DISTINCT FROM '{"search_path=pg_catalog, research, pg_temp",lock_timeout=3s}' THEN RAISE EXCEPTION 'put_tab settings differ: %', p.proconfig; END IF;
  IF md5(p.prosrc) <> '1fea1051c774dc92a3767ac4b3790e38' THEN RAISE EXCEPTION 'put_tab body is not the 0007a body (md5 %)', md5(p.prosrc); END IF;
  -- the temporary right is gone: the runner keeps at most the ADMIN-only membership it got by creating nyc_door
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid = 'nyc_door'::regrole AND member = current_user::regrole
             AND (inherit_option OR set_option)) THEN
    RAISE EXCEPTION 'temporary nyc_door membership still there';
  END IF;
  -- and a non-superuser runner (Neon's neondb_owner) still holds that ADMIN membership, which 0008 and 0009 need
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AND NOT EXISTS (SELECT 1 FROM pg_auth_members
      WHERE roleid = 'nyc_door'::regrole AND member = current_user::regrole AND admin_option) THEN
    RAISE EXCEPTION 'the runner lost its ADMIN membership in nyc_door';
  END IF;

  INSERT INTO core.schema_migrations (version, note) VALUES ('0007a', 'api.put_tab payload limit 4,000,000 bytes (plan stories-cap-4mb)');
END $m$;
