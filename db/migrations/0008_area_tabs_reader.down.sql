-- Undo 0008 (plan 60). Works only while no batch of AREAS or AREA_HOOKS exists in any state (it checks first and
-- refuses otherwise): once one exists, the way back is disabling the two tabs in research.tab_schema (attended).
-- Revokes the tonight() grant before dropping nyc_reader; drops the four views and the two tab_schema rows; restores the
-- four 0006 checks and guard with their exact names and definitions (0006.down and 0007.down still run afterwards).
BEGIN;
DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0008') THEN RAISE EXCEPTION '0008 not applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0008.down as the owner of schema research';
  END IF;
  IF EXISTS (SELECT 1 FROM research.import_batch WHERE unit_id IN ('TAB-AREAS','TAB-AREA_HOOKS'))
     OR EXISTS (SELECT 1 FROM research.tab_row WHERE tab IN ('AREAS','AREA_HOOKS'))
     OR EXISTS (SELECT 1 FROM research.removal_approval WHERE tab IN ('AREAS','AREA_HOOKS')) THEN
    RAISE EXCEPTION 'a batch of AREAS or AREA_HOOKS exists: 0008.down cannot run; disable the two tabs in research.tab_schema instead';
  END IF;
END$$;

-- the reader: its grants, then the role
GRANT nyc_door TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
SET LOCAL ROLE nyc_door;
REVOKE EXECUTE ON FUNCTION api.tonight() FROM nyc_reader;
RESET ROLE;
REVOKE nyc_door FROM CURRENT_USER;
DROP VIEW research.raw_row, research.raw_header, research.raw_last_copy, research.raw_tab_batch;
REVOKE ALL ON SCHEMA research FROM nyc_reader;
DROP ROLE nyc_reader;

-- the two rows (no batch exists, so no tab_row or approval refers to them)
DELETE FROM research.tab_schema WHERE tab IN ('AREAS','AREA_HOOKS');

-- the four 0006 checks and guard, exactly as 0006 made them
ALTER TABLE research.tab_row DROP CONSTRAINT tab_row_key_check_0008;
ALTER TABLE research.tab_row DROP CONSTRAINT tab_row_tab_check_0008;
ALTER TABLE research.import_batch DROP CONSTRAINT import_batch_unit_check_0008;
ALTER TABLE research.import_batch ADD CONSTRAINT import_batch_unit_check_0006
  CHECK (unit_id ~ '^(MN[0-9]{2}-[0-9]{4}|US-[0-9]{4}|ST-(SQ|N|S|E|W)-[0-9]{4}|TAB-(STORIES|DELIGHTS|INDEX|STORY_TEXT|PLACE_HOOKS|PEOPLE|NAME_LINKS|NUMBER_MAP))$');
ALTER TABLE research.tab_row ADD CONSTRAINT tab_row_tab_check_0006
  CHECK (tab IN ('STORIES','DELIGHTS','INDEX','STORY_TEXT','PLACE_HOOKS','PEOPLE','NAME_LINKS','NUMBER_MAP'));
ALTER TABLE research.tab_row ADD CONSTRAINT tab_row_key_check_0006 CHECK (
     (tab = 'STORIES'    AND row_key ~ '^ST[0-9]{3,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'story_id')
  OR (tab = 'DELIGHTS'   AND row_key ~ '^D[0-9]{3,}$'  AND row_key IS NOT DISTINCT FROM row_raw->>'delight_id')
  OR (tab = 'INDEX'      AND row_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND row_key IS NOT DISTINCT FROM row_raw->>'candidate_id')
  OR (tab = 'STORY_TEXT' AND row_raw->>'story_id' ~ '^ST[0-9]{3,}$' AND row_raw->>'run_id' ~ '^run-[0-9]{8}T[0-9]{6}Z$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'story_id') || '@' || (row_raw->>'run_id'))
  OR (tab = 'PLACE_HOOKS' AND row_key ~ '^PH[0-9]{4,}@plan[0-9]+(-[A-Za-z0-9]+)*-[0-9]{8}$'
      AND row_key IS NOT DISTINCT FROM (row_raw->>'hook_id') || '@' || (row_raw->>'run_id'))
  OR (tab = 'PEOPLE'     AND row_key ~ '^PE[0-9]{4,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'person_id')
  OR (tab = 'NAME_LINKS' AND row_key ~ '^NL[0-9]{4,}$' AND row_key IS NOT DISTINCT FROM row_raw->>'link_id')
  OR (tab = 'NUMBER_MAP' AND row_key ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND row_key IS NOT DISTINCT FROM row_raw->>'map_id'));

CREATE OR REPLACE FUNCTION research.door_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.unit_id IN ('TAB-STORIES','TAB-DELIGHTS','TAB-INDEX','TAB-STORY_TEXT','TAB-PLACE_HOOKS','TAB-PEOPLE','TAB-NAME_LINKS','TAB-NUMBER_MAP')
     AND session_user::text NOT IN ((SELECT n.nspowner::regrole::text FROM pg_catalog.pg_namespace n WHERE n.nspname = 'research'), 'authenticator') THEN
    RAISE EXCEPTION '% is a door tab: it is imported only through the nightly door (api.put_tab) or by the database owner', NEW.unit_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

DELETE FROM core.schema_migrations WHERE version = '0008';
COMMIT;
