-- Undo 0011 (edit fence). Drops the two triggers, their functions and the two assignment columns. Runs as the owner of
-- schema research. Down order: this first, then 0010_queue.down.sql.
BEGIN;
DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0011') THEN RAISE EXCEPTION '0011 not applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0011.down as the owner of schema research';
  END IF;
END$$;
SELECT 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
DROP TRIGGER assignment_fence ON research.assignment;
DROP TRIGGER assignment_mark ON research.assignment;
DROP FUNCTION research.assignment_fence(), research.assignment_mark(), research.edit_marks();
ALTER TABLE research.assignment DROP COLUMN edit_log_mark, DROP COLUMN qedit_file_mark;
DELETE FROM core.schema_migrations WHERE version = '0011';
COMMIT;
