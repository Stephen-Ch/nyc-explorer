-- Contract C11 environment guard (plan 47 stage 4; amendment 3: the marker is research.env_now(), a one-row table tied
-- to neon.branch_id, written by db/guard/env_mark.sql). Every owner script (migration, down migration, load, markers,
-- the fence, way-back steps) is sent with this block first, with __TARGET__ replaced by the target environment
-- (production or rehearsal) from the cutover checklist. A missing or copied marker reads 'unmarked' and matches nothing.
DO $$
DECLARE v text := 'unmarked';
BEGIN
  IF '__TARGET__' NOT IN ('production','rehearsal') THEN
    RAISE EXCEPTION 'environment guard: target __TARGET__ is not production or rehearsal; nothing run';
  END IF;
  -- its own IF before the call: PL/pgSQL plans a whole expression, so a missing function must never reach the call
  IF to_regprocedure('research.env_now()') IS NOT NULL THEN
    v := coalesce(research.env_now(), 'unmarked');
  END IF;
  IF NOT (v IN ('__TARGET__')) THEN
    RAISE EXCEPTION 'environment guard: this database is %, the script targets __TARGET__; nothing run', v;
  END IF;
END$$;
