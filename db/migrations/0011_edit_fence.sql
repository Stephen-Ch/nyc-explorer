-- ExplorerWalks database, migration 0011 (STORY-PLAN v2.0 part B, ChatGPT round 1 blocker B1: the edit fence).
-- Rule: a night result is refused whole when any edit was applied after its assignment was handed out. An edit is a
-- STORIES edit file (api.put_edit, writer_log PASS) or a queue qedit file (api.put_queue_edit, queue_file PASS).
-- A qpause file is not an edit: pausing never changes the data a run worked from.
-- So a late result can never land on data that changed under it, whatever the writer's timing did (a missed tick, a
-- failed listing, a result published after the day edits resumed). The writer's own holds (C1, C2) only make this rare.
-- This tightens STORY-PLAN v2.0 part A choice 3 (the superseded rule stays as it is).
-- How: research.assignment gains two marks, the newest put_edit PASS log id and the newest qedit PASS file id at
-- hand-out (set by a BEFORE INSERT trigger). A BEFORE UPDATE trigger refuses the step to 'done' when a newer edit exists;
-- the hook's exception rolls back the whole result (put_result answers STOPPED, nothing stored). No clock is read.
-- Runs as the owner of schema research, after 0010. Way back: 0011_edit_fence.down.sql (drops the triggers and columns).
BEGIN;

DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION '0010 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0011') THEN RAISE EXCEPTION '0011 already applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0011 as the owner of schema research';
  END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %: run db/guard/env_mark.sql for this branch first', coalesce(research.env_now(), 'unmarked');
  END IF;
END$$;
-- the queue lock first, as every part 2 write does, so no hand-out or result runs while the columns are added
SELECT 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
-- the owner SQL rule (part B1): no result may still come for an older assignment, or an edit made between its hand-out
-- and now would not count against it (final code review m3)
DO $$BEGIN
  IF EXISTS (SELECT 1 FROM research.assignment a WHERE a.state <> 'cancelled'
             AND a.assignment_num = (SELECT max(b.assignment_num) FROM research.assignment b WHERE b.state <> 'cancelled')
             AND a.state <> 'done') THEN
    RAISE EXCEPTION '0011: the newest assignment that is not cancelled is not done (a result could still come): nothing changed';
  END IF;
END$$;

CREATE FUNCTION research.edit_marks() RETURNS bigint[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS
$$ SELECT ARRAY[(SELECT coalesce(max(log_id), 0) FROM research.writer_log WHERE fn = 'put_edit' AND outcome = 'PASS'),
                (SELECT coalesce(max(file_id), 0) FROM research.queue_file WHERE outcome = 'PASS' AND file_name LIKE 'qedit\_\_%')] $$;

ALTER TABLE research.assignment ADD COLUMN edit_log_mark bigint, ADD COLUMN qedit_file_mark bigint;
-- assignments made before this migration (all done or cancelled, checked above): marked with today's newest edits
UPDATE research.assignment SET edit_log_mark = (research.edit_marks())[1], qedit_file_mark = (research.edit_marks())[2];
ALTER TABLE research.assignment ALTER COLUMN edit_log_mark SET NOT NULL, ALTER COLUMN qedit_file_mark SET NOT NULL;

CREATE FUNCTION research.assignment_mark() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE m bigint[] := research.edit_marks();
BEGIN
  NEW.edit_log_mark := m[1]; NEW.qedit_file_mark := m[2];
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_mark BEFORE INSERT ON research.assignment FOR EACH ROW EXECUTE FUNCTION research.assignment_mark();

CREATE FUNCTION research.assignment_fence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE m bigint[];
BEGIN
  IF NEW.edit_log_mark IS DISTINCT FROM OLD.edit_log_mark OR NEW.qedit_file_mark IS DISTINCT FROM OLD.qedit_file_mark THEN
    RAISE EXCEPTION 'STOPPED: the edit marks of % never change', OLD.assignment_id;
  END IF;
  IF NEW.state = 'done' AND OLD.state IS DISTINCT FROM 'done' THEN
    m := research.edit_marks();
    IF m[1] > OLD.edit_log_mark OR m[2] > OLD.qedit_file_mark THEN
      RAISE EXCEPTION 'STOPPED: edited since hand-out: an edit was applied after % was handed out (STORY-PLAN v2.0 part B, edit fence)', OLD.assignment_id;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_fence BEFORE UPDATE ON research.assignment FOR EACH ROW EXECUTE FUNCTION research.assignment_fence();

REVOKE ALL ON FUNCTION research.edit_marks(), research.assignment_mark(), research.assignment_fence() FROM PUBLIC;

INSERT INTO core.schema_migrations (version, note) VALUES ('0011', 'edit fence: a result is refused when an edit was applied after its hand-out (STORY-PLAN v2.0 part B B1)');
COMMIT;
