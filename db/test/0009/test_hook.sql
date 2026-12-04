-- TEST ONLY (plan 47 stage 4, contract C8): a queue_hook that part 1's tests can steer. Never on production:
-- it refuses unless the environment marker (research.env_now(), amendment 3) is 'local' or 'rehearsal'.
-- Loaded after 0009 as the owner of schema research.
-- Mode from the session setting test.hook_mode: ok (default), stopped, retry, plain, sleep2.
-- Every call is written to research.test_hook_call with how many of the calling batch's rows it sees.
DO $$DECLARE v text := 'unmarked';
BEGIN
  IF to_regprocedure('research.env_now()') IS NOT NULL THEN v := coalesce(research.env_now(), 'unmarked'); END IF;
  IF NOT (v IN ('local','rehearsal')) THEN
    RAISE EXCEPTION 'test hook: the environment marker is %, not local or rehearsal; refused', v;
  END IF;
END$$;
-- queue_hook belongs to nyc_wdoor: the temporary-membership pattern of 0007 (a non-superuser owner cannot replace it otherwise)
GRANT nyc_wdoor TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
CREATE TABLE research.test_hook_call (
  call_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, batch_id bigint, assignment_id text, editor text, payload jsonb, rows_seen integer);
GRANT SELECT, INSERT ON research.test_hook_call TO nyc_wdoor;
CREATE OR REPLACE FUNCTION research.queue_hook(batch_id bigint, assignment_id text, editor text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = research, pg_temp AS $$
DECLARE m text := coalesce(nullif(current_setting('test.hook_mode', true), ''), 'ok'); n integer;
BEGIN
  SELECT count(*) INTO n FROM research.live_story_rows l
   WHERE l.tab = 'STORIES' AND l.row_key IN (SELECT jsonb_array_elements_text(payload->'story_ids'));
  INSERT INTO research.test_hook_call (batch_id, assignment_id, editor, payload, rows_seen) VALUES (batch_id, assignment_id, editor, payload, n);
  IF m = 'stopped' THEN RAISE EXCEPTION 'STOPPED: test says no'; END IF;
  IF m = 'retry' THEN RAISE EXCEPTION 'RETRY: test says later'; END IF;
  IF m = 'plain' THEN RAISE EXCEPTION 'test plain error'; END IF;
  IF m = 'sleep2' THEN PERFORM pg_sleep(2); END IF;
  RETURN jsonb_build_object('hook', 'test', 'rows_seen', n);
END $$;
REVOKE nyc_wdoor FROM CURRENT_USER;
