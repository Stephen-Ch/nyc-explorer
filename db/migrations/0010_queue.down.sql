-- Undo 0010 (plan 47 stage 4 part 2). Works only while no assignment exists (it checks first): once the queue has handed
-- out work, the way back is the cutover way back, never this file. Restores the 0009 hook stubs and close_writer_fence
-- exactly (same text, owner and grants) and drops every 0010 object. Runs as the owner of schema research.
-- Down order: this first, then 0009_writers.down.sql.
BEGIN;
DO $$BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'run 0010.down in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
END$$;
DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION '0010 not applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0010.down as the owner of schema research';
  END IF;
  IF to_regprocedure('research.env_now()') IS NULL THEN RAISE EXCEPTION 'environment marker is missing; 0010.down refused'; END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %; 0010.down refused', coalesce(research.env_now(), 'unmarked');
  END IF;
  PERFORM 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
  IF EXISTS (SELECT 1 FROM research.assignment) THEN
    RAISE EXCEPTION 'an assignment exists: 0010.down cannot run; use the cutover way back';
  END IF;
END$$;

GRANT nyc_wdoor TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;

-- the 0009 stubs and fence, exactly as 0009 left them
CREATE OR REPLACE FUNCTION research.queue_hook(batch_id bigint, assignment_id text, editor text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = research, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'STOPPED: queue not installed';
END $$;
CREATE OR REPLACE FUNCTION research.queue_alarm() RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = research, pg_temp AS
$$ SELECT ''::text $$;
-- owner SQL, attended only (contract C8 write fence). Takes the import lock, so a writer transaction in flight finishes
-- first. 0010 adds the queue lock (queue_state FOR UPDATE) and final_queue_event. Never granted to anyone.
CREATE OR REPLACE FUNCTION research.close_writer_fence(p_reason text) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  -- ChatGPT code review 1 F4: the lock must be followed by a fresh snapshot
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'close_writer_fence: run it in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
  IF (SELECT f.closed FROM research.writer_fence f WHERE f.id = 1) THEN RAISE EXCEPTION 'the writer fence is already closed'; END IF;
  UPDATE research.writer_fence SET closed = true, closed_utc = now(), reason = left(p_reason, 500),
         final_write_event = (SELECT max(e.event_id) FROM research.write_event e)
   WHERE id = 1
  RETURNING jsonb_build_object('closed', closed, 'closed_utc', closed_utc, 'final_write_event', final_write_event,
                               'final_queue_event', final_queue_event, 'reason', reason) INTO r;
  RETURN r;
END $$;

DROP FUNCTION api.next_assignment(), api.put_queue_edit(text, text, timestamptz, text, text, text),
  research.queue_answer(timestamptz, text, jsonb), research.queue_status_text(timestamptz, text), research.q_paused_at(timestamptz),
  research.queue_choose(), research.round_count(), research.prescreen_candidates(boolean), research.unit_counts(text, integer),
  research.queue_slots(timestamptz, timestamptz), research.q_lock();
DROP TABLE research.story_hold, research.queue_file, research.queue_event, research.prescreen_skip, research.prescreen_seen,
  research.slot_log, research.assignment, research.story_slot, research.story_unit, research.story_window, research.queue_state;
DROP FUNCTION research.story_hold_guard(), research.story_hold_event(), research.story_slot_check(), research.unit_left(text),
  research.notes_has_part(text, text), research.story_year(text), research.q_iso(timestamptz), research.q_now();
REVOKE nyc_wdoor FROM CURRENT_USER;
DELETE FROM core.schema_migrations WHERE version = '0010';
COMMIT;
