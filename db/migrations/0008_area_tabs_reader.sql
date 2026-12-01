-- ExplorerWalks database, migration 0008 (plan 60, "All-eras data feed", Part A and Part B).
-- 1. The two earlier-era tabs AREAS and AREA_HOOKS join the door list, inserted DISABLED. They are switched on later
--    by one attended UPDATE research.tab_schema SET enabled = true (plan 60 step 3), never by this file.
-- 2. The 0006 hard-coded 8-tab checks (unit check, tab check, key check, door guard) are replaced by 10-tab versions.
-- 3. Four read-only views: raw_row (live rows of applied batches), raw_header (header order per tab, and the newest
--    applied migration), raw_last_copy (tonight's good copy per tab, from api.tonight()), raw_tab_batch (newest applied
--    batch per tab). No filtering and no "newest" rule in SQL: every selection rule stays in the JavaScript exporter.
-- 4. Role nyc_reader: NOLOGIN, no password. USAGE on schema research, SELECT on the four views, EXECUTE on api.tonight()
--    only. Stephen sets its password himself in the Neon SQL Editor; Claude turns LOGIN on for an attended pull only.
-- Runs as the owner of schema research (the role that ran 0006 and 0007), after 0007. All or nothing.
-- Way back: 0008 down, only while no batch of AREAS or AREA_HOOKS exists (it checks); after that, disable the tabs.
-- Target: Neon PostgreSQL 18. Tested on PostgreSQL 16, also as a non-superuser CREATEROLE owner like neondb_owner.
BEGIN;

DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0007') THEN RAISE EXCEPTION '0007 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0008') THEN RAISE EXCEPTION '0008 already applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0008 as the owner of schema research';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nyc_reader') THEN
    RAISE EXCEPTION 'role nyc_reader already exists; 0008 makes it fresh. Delete it (after checking what it owns) and run 0008 again';
  END IF;
END$$;

-- ---------- 1. the two tabs, disabled (headers read from the tracker Dec 1 2026, plan 60 step 0) ----------
-- AREA_HOOKS has cell links in source_file and link, so each gets a <column>__urls column straight after it (0006 A1).
INSERT INTO research.tab_schema (tab, enabled, headers, key_strategy, key_col1, key_col2, key_pattern, note) VALUES
('AREAS', false, ARRAY['area_id','era','name_shown','period_name','name_note','kind','first_year','last_year','start_unknown',
  'closed_unknown','owner','owner_source','shape_type','shape_confidence','shape_geojson','radius_m','shape_source','source_licence',
  'placement_offset_m','counted_blocks','today_words','sources','source_file','checker_file','area_ok','app_ok','phaseA_id',
  'checked_utc','run_id','notes'],
  'id_at_run', 'area_id', 'run_id', '^AR[0-9]{4,}@[A-Za-z0-9]+(-[A-Za-z0-9]+)*$', 'plan 60 (0008): earlier-era areas'),
('AREA_HOOKS', false, ARRAY['area_hook_id','area_id','row_kind','era','story_date','hook','story','story_status','source',
  'source_file','source_file__urls','line_ref','link','link__urls','exact_quote','verdict','lead_check','checker_file','hook_ok',
  'topics','checked_utc','run_id','notes'],
  'id_at_run', 'area_hook_id', 'run_id', '^AH[0-9]{4,}@[A-Za-z0-9]+(-[A-Za-z0-9]+)*$', 'plan 60 (0008): earlier-era area hooks');

-- repeated or blank headers would be merged by jsonb_object in put_tab (0006:258): refuse them
DO $$BEGIN
  IF EXISTS (SELECT 1 FROM research.tab_schema s, unnest(s.headers) h WHERE s.tab IN ('AREAS','AREA_HOOKS') AND btrim(h) = '')
     OR EXISTS (SELECT 1 FROM research.tab_schema s WHERE s.tab IN ('AREAS','AREA_HOOKS')
                AND cardinality(s.headers) <> (SELECT count(DISTINCT h) FROM unnest(s.headers) h)) THEN
    RAISE EXCEPTION '0008: AREAS or AREA_HOOKS has a repeated or blank header';
  END IF;
END$$;

-- ---------- 2. the four replaced checks and guard: 0006's rules plus the two new tabs ----------
ALTER TABLE research.import_batch DROP CONSTRAINT import_batch_unit_check_0006;
ALTER TABLE research.tab_row DROP CONSTRAINT tab_row_tab_check_0006;
ALTER TABLE research.tab_row DROP CONSTRAINT tab_row_key_check_0006;
ALTER TABLE research.import_batch ADD CONSTRAINT import_batch_unit_check_0008
  CHECK (unit_id ~ '^(MN[0-9]{2}-[0-9]{4}|US-[0-9]{4}|ST-(SQ|N|S|E|W)-[0-9]{4}|TAB-(STORIES|DELIGHTS|INDEX|STORY_TEXT|PLACE_HOOKS|PEOPLE|NAME_LINKS|NUMBER_MAP|AREAS|AREA_HOOKS))$');
ALTER TABLE research.tab_row ADD CONSTRAINT tab_row_tab_check_0008
  CHECK (tab IN ('STORIES','DELIGHTS','INDEX','STORY_TEXT','PLACE_HOOKS','PEOPLE','NAME_LINKS','NUMBER_MAP','AREAS','AREA_HOOKS'));
-- the first eight lines are 0006's rules unchanged; patterns only widen (0006 A1)
ALTER TABLE research.tab_row ADD CONSTRAINT tab_row_key_check_0008 CHECK (
     (tab = 'STORIES'    AND row_key ~ '^ST[0-9]{3,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'story_id')
  OR (tab = 'DELIGHTS'   AND row_key ~ '^D[0-9]{3,}$'  AND row_key IS NOT DISTINCT FROM row_raw->>'delight_id')
  OR (tab = 'INDEX'      AND row_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND row_key IS NOT DISTINCT FROM row_raw->>'candidate_id')
  OR (tab = 'STORY_TEXT' AND row_raw->>'story_id' ~ '^ST[0-9]{3,}$' AND row_raw->>'run_id' ~ '^run-[0-9]{8}T[0-9]{6}Z$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'story_id') || '@' || (row_raw->>'run_id'))
  OR (tab = 'PLACE_HOOKS' AND row_key ~ '^PH[0-9]{4,}@plan[0-9]+(-[A-Za-z0-9]+)*-[0-9]{8}$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'hook_id') || '@' || (row_raw->>'run_id'))
  OR (tab = 'PEOPLE'     AND row_key ~ '^PE[0-9]{4,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'person_id')
  OR (tab = 'NAME_LINKS' AND row_key ~ '^NL[0-9]{4,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'link_id')
  OR (tab = 'NUMBER_MAP' AND row_key ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND row_key IS NOT DISTINCT FROM row_raw->>'map_id')
  OR (tab = 'AREAS'      AND row_raw->>'area_id' ~ '^AR[0-9]{4,}$' AND row_raw->>'run_id' ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'area_id') || '@' || (row_raw->>'run_id'))
  OR (tab = 'AREA_HOOKS' AND row_raw->>'area_hook_id' ~ '^AH[0-9]{4,}$' AND row_raw->>'run_id' ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'area_hook_id') || '@' || (row_raw->>'run_id')));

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

-- ---------- 3. the four read-only views (owned by the runner; they read as the runner, except tonight() below) ----------
-- live rows of applied batches, for every tab on the list; no filtering, no "newest" logic
CREATE VIEW research.raw_row AS
  SELECT t.tab, t.row_key, t.sheet_row, t.row_raw
  FROM research.tab_row t
  JOIN research.import_batch b ON b.batch_id = t.import_batch_id AND b.state = 'applied'
  JOIN research.tab_schema s ON s.tab = t.tab
  WHERE t.live AND t.city_id = 'nyc';

-- header order per tab (row_raw lost it, 0006:258), and the newest applied migration for the pull manifest (accepted
-- deviation from plan 60 text: one value read from core.schema_migrations through the view; nyc_reader still has no
-- right on core itself)
CREATE VIEW research.raw_header AS
  SELECT s.tab, s.headers, (SELECT max(m.version) FROM core.schema_migrations m) AS schema_version
  FROM research.tab_schema s;

-- tonight's good copy per enabled tab: one copy of the tonight rules (api.tonight()), joined to that copy's newest good
-- nightly_run row in the order tonight() uses (copy_utc, then run_row_id), so a PASS and a later ALREADY give one row.
-- status is tonight()'s status (PASS, ALREADY, NOTHING_NEW, or a bad one); the pull refuses any tab not good.
-- api.tonight() is SECURITY DEFINER; EXECUTE on it is checked against the querying role, so nyc_reader holds EXECUTE.
CREATE VIEW research.raw_last_copy AS
  WITH tn AS (SELECT api.tonight() AS j),
  tabs AS (SELECT x->>'tab' AS tab, x->>'status' AS status, x->>'copy_id' AS copy_id, (tn.j->>'export_group')::date AS export_group, x_ord
           FROM tn, jsonb_array_elements(tn.j->'tabs') WITH ORDINALITY AS e(x, x_ord))
  SELECT tabs.tab, tabs.status, tabs.export_group, n.copy_id, n.copy_utc, n.row_count, n.keyset_sha256, n.base_batch_id,
         tabs.x_ord AS tonight_order
  FROM tabs
  LEFT JOIN LATERAL (SELECT n1.copy_id, n1.copy_utc, n1.row_count, n1.keyset_sha256, n1.base_batch_id
                     FROM research.nightly_run n1
                     WHERE n1.tab = tabs.tab AND n1.copy_id = tabs.copy_id AND n1.export_group = tabs.export_group
                       AND n1.status IN ('PASS','ALREADY','NOTHING_NEW')
                     ORDER BY n1.copy_utc DESC, n1.run_row_id DESC LIMIT 1) n ON true
  ORDER BY tabs.x_ord;

-- newest applied batch per tab on the list (NULL if none)
CREATE VIEW research.raw_tab_batch AS
  SELECT s.tab, (SELECT max(b.batch_id) FROM research.import_batch b
                 WHERE b.unit_id = 'TAB-' || s.tab AND b.city_id = 'nyc' AND b.state = 'applied') AS newest_applied_batch_id
  FROM research.tab_schema s;

REVOKE ALL ON research.raw_row, research.raw_header, research.raw_last_copy, research.raw_tab_batch FROM PUBLIC;

-- ---------- 4. the reader role ----------
CREATE ROLE nyc_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA research TO nyc_reader;
GRANT SELECT ON research.raw_row, research.raw_header, research.raw_last_copy, research.raw_tab_batch TO nyc_reader;
-- EXECUTE on api.tonight() (owned by nyc_door), with the temporary membership pattern of 0006/0007; no USAGE on api
GRANT nyc_door TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
SET LOCAL ROLE nyc_door;
GRANT EXECUTE ON FUNCTION api.tonight() TO nyc_reader;
RESET ROLE;
REVOKE nyc_door FROM CURRENT_USER;

INSERT INTO core.schema_migrations (version, note) VALUES ('0008', 'AREAS + AREA_HOOKS on the door list (disabled), raw views, nyc_reader (plan 60)');
COMMIT;
