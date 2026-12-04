-- Contract C11 environment guard (plan 47 stage 4). Every owner script (migration, down migration, test hook, load,
-- markers, the fence, way-back steps) is sent with this block first, with __TARGET__ replaced by the target environment
-- (production or rehearsal) from the cutover checklist. An unset marker matches nothing, so an unmarked branch is refused.
DO $$BEGIN
  IF coalesce(current_setting('nyc.env', true), '') IS DISTINCT FROM '__TARGET__' OR '__TARGET__' NOT IN ('production','rehearsal') THEN
    RAISE EXCEPTION 'environment guard: this database is %, the script targets __TARGET__; nothing run',
      coalesce(nullif(current_setting('nyc.env', true), ''), 'unmarked');
  END IF;
END$$;
