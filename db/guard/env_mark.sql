-- Contract C11 environment marker, first write (plan 47 stage 4 amendment 3, plans/plan-47-stage4-amendment3-env-marker-draft4.md).
-- Run once per branch as the owner of schema research, through the Neon connector with an explicit branch_id, with
-- __ENV__ (production, rehearsal or local) and __BRANCH__ (the branch id from the checklist; empty for local) filled in.
-- Makes, if missing, table research.env_marker (one row: env + the branch id it was written on) and function
-- research.env_now() (always replaced, never dropped), writes the row, and reads it back. research.env_now() returns the
-- env only on the branch the row was written on, so a Neon copy of a marked branch reads 'unmarked' until re-marked.
-- One DO block = one statement = one transaction: any refusal or a failed read-back leaves nothing changed.
DO $mark$
DECLARE
  v_env    text := '__ENV__';
  v_branch text := '__BRANCH__';
  v_expect text := '__ENV__';   -- read-back expects this (drills replace this line only)
  v_live   text := coalesce(current_setting('neon.branch_id', true), '');
  c_prod   constant text := 'br-empty-recipe-b4exxhcy';   -- the production branch (name-to-branch rule, review 1 M1)
BEGIN
  -- 00. only the owner of schema research (re-run R1)
  IF current_user::text IS DISTINCT FROM (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'env_mark: run as the owner of schema research; nothing written';
  END IF;
  IF v_env NOT IN ('production','rehearsal','local') THEN
    RAISE EXCEPTION 'env_mark: env % is not production, rehearsal or local; nothing written', v_env;
  END IF;
  IF v_branch !~ '^(br-[a-z0-9-]+)?$' THEN
    RAISE EXCEPTION '%: "%" is not a branch id (br-...); nothing %', 'env_mark', v_branch, 'written';
  END IF;
  -- 1. the branch typed from the checklist must be the live branch ('absent' means empty, never NULL: review 1 m1)
  IF v_env = 'local' THEN
    IF v_branch <> '' OR v_live <> '' THEN
      RAISE EXCEPTION 'env_mark: local needs no branch id, but the checklist gave "%" and the live branch is "%"; nothing written', v_branch, v_live;
    END IF;
  ELSIF v_branch = '' OR v_branch IS DISTINCT FROM v_live THEN
    RAISE EXCEPTION 'env_mark: checklist branch "%" is not the live branch "%"; nothing written', v_branch, v_live;
  END IF;
  -- 1b. production only on the production branch, nothing else on it
  IF (v_env = 'production') IS DISTINCT FROM (v_live = c_prod) THEN
    RAISE EXCEPTION 'env_mark: % on branch "%" breaks the rule "production only on %, nothing else on it"; nothing written', v_env, v_live, c_prod;
  END IF;

  -- 2. the table and the function
  CREATE TABLE IF NOT EXISTS research.env_marker (
    one_row   boolean PRIMARY KEY DEFAULT true CHECK (one_row),
    env       text NOT NULL CHECK (env IN ('production','rehearsal','local')),
    branch_id text,
    set_utc   timestamptz NOT NULL DEFAULT now(),
    CHECK ((env = 'local') = (branch_id IS NULL)));
  REVOKE ALL ON research.env_marker FROM PUBLIC;
  CREATE OR REPLACE FUNCTION research.env_now() RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, research, pg_temp AS $fn$
    SELECT coalesce((
      SELECT m.env FROM research.env_marker m
      CROSS JOIN (SELECT coalesce(current_setting('neon.branch_id', true), '') AS live) l
      WHERE m.one_row
        AND ((m.env <> 'local' AND l.live <> '' AND m.branch_id = l.live)
          OR (m.env = 'local' AND m.branch_id IS NULL AND l.live = ''))
        AND ((m.env = 'production') = (l.live = 'br-empty-recipe-b4exxhcy'))), 'unmarked')
  $fn$;
  REVOKE EXECUTE ON FUNCTION research.env_now() FROM PUBLIC;

  -- 3. the row (a copy of a marked parent is re-marked for itself)
  INSERT INTO research.env_marker (one_row, env, branch_id, set_utc) VALUES (true, v_env, nullif(v_branch, ''), now())
  ON CONFLICT (one_row) DO UPDATE SET env = excluded.env, branch_id = excluded.branch_id, set_utc = excluded.set_utc;

  -- 4. read-back in the same statement
  IF research.env_now() IS DISTINCT FROM v_expect THEN
    RAISE EXCEPTION 'env_mark: read-back gave %, expected %; everything rolled back', research.env_now(), v_expect;
  END IF;
END
$mark$;
