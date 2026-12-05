-- Smoke test for 0009 (plan 47 stage 4 part 1). Read-only; run right after 0009 (before cutover item 11).
-- Pass = the DO block raises nothing, then ALL PASS.
DO $$DECLARE n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0009') THEN RAISE EXCEPTION '0009 not recorded'; END IF;
  IF to_regprocedure('research.env_now()') IS NULL THEN RAISE EXCEPTION 'environment marker missing'; END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %', coalesce(research.env_now(), 'unmarked');
  END IF;
  IF NOT has_function_privilege('nyc_wdoor', 'research.env_now()', 'EXECUTE') THEN
    RAISE EXCEPTION 'nyc_wdoor cannot run research.env_now() (amendment 3 grant missing)';
  END IF;
  -- roles: no login, nyc_writer reachable only by authenticator WITH INHERIT FALSE, SET TRUE
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('nyc_writer','nyc_wdoor') AND (rolcanlogin OR rolinherit OR rolsuper)) THEN
    RAISE EXCEPTION 'nyc_writer or nyc_wdoor can log in, inherits or is superuser';
  END IF;
  IF (SELECT count(*) FROM pg_auth_members m WHERE m.roleid = 'nyc_writer'::regrole
        AND NOT (m.member = 'authenticator'::regrole AND NOT m.inherit_option AND m.set_option)
        AND m.member <> (SELECT nspowner FROM pg_namespace WHERE nspname = 'research')) > 0 THEN
    RAISE EXCEPTION 'nyc_writer has an unexpected member';
  END IF;
  -- door functions: owner nyc_wdoor, SECURITY DEFINER, only nyc_writer may run them
  SELECT count(*) INTO n FROM pg_proc p WHERE p.pronamespace = 'api'::regnamespace AND p.proowner = 'nyc_wdoor'::regrole AND p.prosecdef
     AND has_function_privilege('nyc_writer', p.oid, 'EXECUTE') AND NOT has_function_privilege('nyc_loader', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('nyc_door', p.oid, 'EXECUTE');
  IF n <> 11 THEN RAISE EXCEPTION 'expected 11 writer door functions, found %', n; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace IN ('api'::regnamespace, 'research'::regnamespace)
             AND has_function_privilege('public', p.oid, 'EXECUTE')) THEN RAISE EXCEPTION 'a function can be run by PUBLIC'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'research'::regnamespace AND has_table_privilege('public', c.oid, 'SELECT')) THEN
    RAISE EXCEPTION 'a research table or view is readable by PUBLIC';
  END IF;
  -- nothing switched on yet: tabs still copy-owned, fence open, no writer rows
  IF EXISTS (SELECT 1 FROM research.tab_schema WHERE owner <> 'copy') THEN RAISE EXCEPTION 'a tab is already writer-owned'; END IF;
  IF (SELECT closed FROM research.writer_fence WHERE id = 1) THEN RAISE EXCEPTION 'the writer fence is closed'; END IF;
  IF EXISTS (SELECT 1 FROM research.write_event) OR EXISTS (SELECT 1 FROM research.log_row) THEN RAISE EXCEPTION 'writer rows already exist'; END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'research.queue_hook(bigint, text, text, jsonb)'::regprocedure) NOT LIKE '%STOPPED: queue not installed%' THEN
    RAISE EXCEPTION 'queue_hook is not the stub';
  END IF;
END$$;
SELECT 'ALL PASS' AS result;
