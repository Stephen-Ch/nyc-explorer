-- TEST ONLY (plan 47 stage 4 part 2): lets the 0010 tests set the queue's clock per session with
--   SELECT set_config('test.now', '<timestamptz>', false)
-- 0010 defines research.q_now() as now(); this file replaces it with a version that reads test.now and falls back to
-- now(). Never on production: it refuses unless the environment marker (research.env_now(), amendment 3) is 'local'.
-- Loaded after 0010 as the owner of schema research; 0010.down drops q_now with everything else.
DO $$DECLARE v text := 'unmarked';
BEGIN
  IF to_regprocedure('research.env_now()') IS NOT NULL THEN v := coalesce(research.env_now(), 'unmarked'); END IF;
  IF v <> 'local' THEN RAISE EXCEPTION 'test clock: the environment marker is %, not local; refused', v; END IF;
END$$;
CREATE OR REPLACE FUNCTION research.q_now() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT coalesce(nullif(current_setting('test.now', true), '')::timestamptz, now()) $$;
