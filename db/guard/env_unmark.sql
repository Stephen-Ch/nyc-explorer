-- Inverse of db/guard/env_mark.sql (plan 47 stage 4 amendment 3, ChatGPT round 1 item 4). Removes research.env_now()
-- and research.env_marker. Runs only after 0009 down (it refuses while api.whoami() exists; 0009 down itself needs the
-- marker, so on the stop rule's first path the order is: 0009 down, then this). Same checks as env_mark: the owner of
-- schema research, __BRANCH__ equal to the live neon.branch_id (empty for local), and the marker reading __ENV__.
-- One DO block = one statement = one transaction. Check afterwards in a fresh call: the catalog equals the one before marking.
DO $unmark$
DECLARE
  v_env    text := '__ENV__';
  v_branch text := '__BRANCH__';
  v_live   text := coalesce(current_setting('neon.branch_id', true), '');
BEGIN
  IF current_user::text IS DISTINCT FROM (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'env_unmark: run as the owner of schema research; nothing removed';
  END IF;
  IF v_env NOT IN ('production','rehearsal','local') THEN
    RAISE EXCEPTION 'env_unmark: env % is not production, rehearsal or local; nothing removed', v_env;
  END IF;
  IF v_branch !~ '^(br-[a-z0-9-]+)?$' THEN
    RAISE EXCEPTION '%: "%" is not a branch id (br-...); nothing %', 'env_unmark', v_branch, 'removed';
  END IF;
  IF (v_env = 'local' AND (v_branch <> '' OR v_live <> '')) OR (v_env <> 'local' AND (v_branch = '' OR v_branch IS DISTINCT FROM v_live)) THEN
    RAISE EXCEPTION 'env_unmark: checklist branch "%" is not the live branch "%"; nothing removed', v_branch, v_live;
  END IF;
  IF to_regprocedure('api.whoami()') IS NOT NULL THEN
    RAISE EXCEPTION 'env_unmark: api.whoami() exists: run 0009 down first; nothing removed';
  END IF;
  IF to_regprocedure('research.env_now()') IS NULL OR to_regclass('research.env_marker') IS NULL THEN
    RAISE EXCEPTION 'env_unmark: no marker on this branch; nothing removed';
  END IF;
  IF research.env_now() IS DISTINCT FROM v_env THEN
    RAISE EXCEPTION 'env_unmark: this branch reads %, not %; nothing removed', research.env_now(), v_env;
  END IF;
  DROP FUNCTION research.env_now();
  DROP TABLE research.env_marker;
END
$unmark$;
