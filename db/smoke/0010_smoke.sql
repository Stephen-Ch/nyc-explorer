-- Smoke test for 0010 (plan 47 stage 4 part 2). Read-only; run right after 0010, before the load.
-- Pass = the DO block raises nothing, then ALL PASS.
DO $$DECLARE n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION '0010 not recorded'; END IF;
  IF to_regprocedure('research.env_now()') IS NULL THEN RAISE EXCEPTION 'environment marker missing'; END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %', coalesce(research.env_now(), 'unmarked');
  END IF;
  -- the clock is the real one (the test clock file never reaches a rehearsal or production branch)
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'research.q_now()'::regprocedure) NOT LIKE '%SELECT now()%' THEN
    RAISE EXCEPTION 'research.q_now() is not now(): the test clock is installed';
  END IF;
  -- door functions: the 11 of 0009 plus next_assignment and put_queue_edit, owner nyc_wdoor, SECURITY DEFINER, nyc_writer only
  SELECT count(*) INTO n FROM pg_proc p WHERE p.pronamespace = 'api'::regnamespace AND p.proowner = 'nyc_wdoor'::regrole AND p.prosecdef
     AND has_function_privilege('nyc_writer', p.oid, 'EXECUTE') AND NOT has_function_privilege('nyc_loader', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('nyc_door', p.oid, 'EXECUTE');
  IF n <> 13 THEN RAISE EXCEPTION 'expected 13 writer door functions, found %', n; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace IN ('api'::regnamespace, 'research'::regnamespace)
             AND has_function_privilege('public', p.oid, 'EXECUTE')) THEN RAISE EXCEPTION 'a function can be run by PUBLIC'; END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'research'::regnamespace AND has_table_privilege('public', c.oid, 'SELECT')) THEN
    RAISE EXCEPTION 'a research table or view is readable by PUBLIC';
  END IF;
  -- the hook is real; H1 and H2 still owned by nyc_wdoor, SECURITY INVOKER
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'research.queue_hook(bigint, text, text, jsonb)'::regprocedure) LIKE '%STOPPED: queue not installed%' THEN
    RAISE EXCEPTION 'queue_hook is still the stub';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN ('research.queue_hook(bigint, text, text, jsonb)'::regprocedure, 'research.queue_alarm()'::regprocedure)
             AND (proowner <> 'nyc_wdoor'::regrole OR prosecdef)) THEN
    RAISE EXCEPTION 'queue_hook or queue_alarm is not owned by nyc_wdoor as SECURITY INVOKER';
  END IF;
  -- rule O: nyc_wdoor reads story_hold and nothing more
  IF NOT has_table_privilege('nyc_wdoor', 'research.story_hold', 'SELECT')
     OR has_table_privilege('nyc_wdoor', 'research.story_hold', 'INSERT') OR has_table_privilege('nyc_wdoor', 'research.story_hold', 'UPDATE')
     OR has_table_privilege('nyc_wdoor', 'research.story_hold', 'DELETE') OR has_table_privilege('nyc_wdoor', 'research.story_hold', 'TRUNCATE') THEN
    RAISE EXCEPTION 'nyc_wdoor rights on story_hold are not SELECT only';
  END IF;
  -- nothing switched on yet: queue paused, empty, fence open
  IF NOT (SELECT paused FROM research.queue_state WHERE id = 1) THEN RAISE EXCEPTION 'the queue is not paused'; END IF;
  IF EXISTS (SELECT 1 FROM research.assignment) OR EXISTS (SELECT 1 FROM research.story_unit) OR EXISTS (SELECT 1 FROM research.queue_event) THEN
    RAISE EXCEPTION 'queue rows already exist';
  END IF;
  IF (SELECT count(*) FROM research.story_window) <> 4 THEN RAISE EXCEPTION 'expected 4 story windows'; END IF;
  IF (SELECT closed FROM research.writer_fence WHERE id = 1) THEN RAISE EXCEPTION 'the writer fence is closed'; END IF;
END$$;
SELECT 'ALL PASS' AS result;
