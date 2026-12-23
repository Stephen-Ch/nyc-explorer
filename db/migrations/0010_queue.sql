-- ExplorerWalks database, migration 0010 (plan 47 stage 4 part 2, "the story queue moves into the database").
-- Plan: plan-47-stage4-part2-draft11.md (approved Dec 3 2026) sections 1, 2 and 6, with amendment 1 draft 8
-- (plans/plan47-part2-a1/amendment1-draft8.md, approved Dec 22 2026 6:52pm ET): the hold table research.story_hold (A),
-- held rows never prescreen candidates (A2), the round 2 scope cut (while any hold exists a story assignment carries no
-- free text: left_to_do and focus go out empty), one lock for holds and hand-outs (M), no hold change while an
-- assignment is outstanding (B7; M6's task checks stay attended steps), hold rights (O). The superseded rule follows
-- STORY-PLAN v2.0 part A choice 3 (approved Dec 20): a result for an expired assignment is refused whole once ANY newer
-- assignment exists that is not cancelled (contract C9 13's cancelled case kept).
-- Not here (later PRs): queue.gs (PR B), the load, the oracle and the way-back scripts (tools/queue), STORY-PLAN v2.0.
-- Amendment 1 rule A3 (reading held ids out of free text), L, R and alarm line 6 were cut in ChatGPT round 2 with the
-- free text itself: no assignment can name a held id, so no hand-out waits on one.
-- What it adds:
-- 1. Tables queue_state (one row: the queue's one lock), story_window, story_unit, story_slot, assignment, slot_log,
--    prescreen_seen, prescreen_skip, queue_event (who and before/after for every queue change), queue_file, story_hold.
-- 2. The real H1 research.queue_hook and H2 research.queue_alarm (same signatures as the 0009 stubs, owner nyc_wdoor,
--    SECURITY INVOKER, search_path only), door functions api.next_assignment and api.put_queue_edit (owner nyc_wdoor,
--    SECURITY DEFINER, run only by nyc_writer), helpers, and research.close_writer_fence now also taking the queue lock
--    and recording final_queue_event (contract C8, P4).
-- Clock: every part 2 function reads research.q_now() (= now()). db/test/0010/test_clock.sql replaces it in tests only
-- (it refuses unless the environment marker is local).
-- Lock order (contract C6): part 1 takes the import lock, then the hook takes the queue lock (queue_state FOR UPDATE).
-- Part 2 functions never take the import lock; the fence takes both, in that order.
-- Runs as the owner of schema research, after 0009, on a marked branch (contract C11). The queue is loaded paused with
-- no units; the load (section 7, its own script) fills it. Way back: 0010_queue.down.sql, only while no assignment exists.
BEGIN;

DO $$BEGIN
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0009') THEN RAISE EXCEPTION '0009 not applied'; END IF;
  IF EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION '0010 already applied'; END IF;
  IF current_user::text <> (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname = 'research') THEN
    RAISE EXCEPTION 'run 0010 as the owner of schema research';
  END IF;
  IF to_regprocedure('research.env_now()') IS NULL THEN
    RAISE EXCEPTION 'environment marker missing: run db/guard/env_mark.sql first (contract C11, amendment 3)';
  END IF;
  IF NOT (coalesce(research.env_now(), 'unmarked') IN ('production','rehearsal','local')) THEN
    RAISE EXCEPTION 'environment marker is %: run db/guard/env_mark.sql for this branch first (contract C11, amendment 3)',
      coalesce(research.env_now(), 'unmarked');
  END IF;
  IF to_regprocedure('research.queue_hook(bigint, text, text, jsonb)') IS NULL OR to_regprocedure('research.queue_alarm()') IS NULL
     OR (SELECT proowner::regrole::text FROM pg_proc WHERE oid = 'research.queue_hook(bigint, text, text, jsonb)'::regprocedure) <> 'nyc_wdoor'
     OR (SELECT proowner::regrole::text FROM pg_proc WHERE oid = 'research.queue_alarm()'::regprocedure) <> 'nyc_wdoor' THEN
    RAISE EXCEPTION '0010: the 0009 hook stubs are missing or not owned by nyc_wdoor; nothing changed';
  END IF;
END$$;

-- ---------- 1. clock and small helpers (owned by the migration owner; EXECUTE for nyc_wdoor) ----------
CREATE FUNCTION research.q_now() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT now() $$;
-- ISO UTC text, as the files carry times
CREATE FUNCTION research.q_iso(t timestamptz) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT to_char(t AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') $$;
-- the year of a story_date (STORIES column H), or null
CREATE FUNCTION research.story_year(d text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT (substring(coalesce(d, '') FROM '^\s*([0-9]{4})'))::integer $$;
-- STORIES notes are parts joined with ' | ' (STORY-PLAN v1.12): does one part equal p?
CREATE FUNCTION research.notes_has_part(notes text, p text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT EXISTS (SELECT 1 FROM unnest(string_to_array(coalesce(notes, ''), '|')) x WHERE btrim(x) = p) $$;
-- a unit's "left to do": the notes' left: part only (up to the next ' | '), cut to 300 characters (draft 11 section 3;
-- amendment 1 M2; code review: later note parts never ride along)
CREATE FUNCTION research.unit_left(notes text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS
$$ SELECT left(btrim(coalesce(substring(coalesce(notes, '') FROM '(?:^|\|)\s*left:\s*([^|]*)'), '')), 300) $$;

-- ---------- 2. tables ----------
-- the queue's one lock: every part 2 write locks this row first (FOR UPDATE), then checks the fence
CREATE TABLE research.queue_state (
  id                 integer PRIMARY KEY CHECK (id = 1),
  paused             boolean NOT NULL DEFAULT true,
  paused_changed_utc timestamptz NOT NULL DEFAULT now(),
  round_cap          integer NOT NULL DEFAULT 0 CHECK (round_cap BETWEEN 0 AND 9999),
  round_base         integer NOT NULL DEFAULT 0 CHECK (round_base >= 0),
  started_utc        timestamptz,          -- set by the load; alarm line 2 looks at slots after it only
  version            bigint NOT NULL DEFAULT 0
);
INSERT INTO research.queue_state (id) VALUES (1);

-- story windows (STORY-PLAN v1.12 "Story window"); 1940 on counts for no unit, so a 1952+ unit has no window
CREATE TABLE research.story_window (
  year      integer PRIMARY KEY,
  from_year integer,
  to_year   integer NOT NULL,
  CHECK (from_year IS NULL OR from_year <= to_year)
);
INSERT INTO research.story_window (year, from_year, to_year) VALUES (1852, NULL, 1864), (1877, 1865, 1889), (1902, 1890, 1914), (1927, 1915, 1939);

CREATE TABLE research.story_unit (
  unit_id        text PRIMARY KEY CHECK (unit_id ~ '^ST-(SQ|N|S|E|W|MN[0-9]{2})-[0-9]{4}$'),
  zone           text NOT NULL,
  year           integer NOT NULL,
  sheet_order    integer NOT NULL UNIQUE,
  status         text NOT NULL CHECK (status IN ('open','partial','done','stopped','wait-paywall','wait-places')),
  runs           integer NOT NULL DEFAULT 0 CHECK (runs BETWEEN 0 AND 99),
  zero_runs      integer NOT NULL DEFAULT 0 CHECK (zero_runs BETWEEN 0 AND 99),
  attempts       integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 99),
  blocked_n      integer NOT NULL DEFAULT 0 CHECK (blocked_n BETWEEN 0 AND 99),
  notes          text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  focus          text NOT NULL DEFAULT '' CHECK (char_length(focus) <= 1000),
  before_focus   text NOT NULL DEFAULT '' CHECK (char_length(before_focus) <= 4000),
  last_run_id    text,
  last_start_utc timestamptz,
  last_end_utc   timestamptz,
  CHECK (unit_id = 'ST-' || zone || '-' || year::text)
);

-- slots: New York wall times, changed only by attended SQL with the task schedule
CREATE TABLE research.story_slot (
  slot_id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  local_time time NOT NULL UNIQUE CHECK (local_time BETWEEN time '07:15' AND time '23:45'),
  weekdays   smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}' CHECK (cardinality(weekdays) >= 1 AND weekdays <@ '{1,2,3,4,5,6,7}'::smallint[])
);

CREATE TABLE research.assignment (
  assignment_num  bigint PRIMARY KEY CHECK (assignment_num >= 1),
  assignment_id   text NOT NULL UNIQUE,
  kind            text NOT NULL CHECK (kind IN ('story','prescreen')),
  unit_id         text REFERENCES research.story_unit ON DELETE RESTRICT,
  slot_utc        timestamptz NOT NULL UNIQUE,
  made_utc        timestamptz NOT NULL,
  expires_utc     timestamptz NOT NULL,
  state           text NOT NULL CHECK (state IN ('open','expired','cancelled','done')),
  prescreen_ids   text[],
  result_batch_id bigint,
  run_id          text,
  closed_utc      timestamptz,
  handed          jsonb NOT NULL,          -- the answer's assignment object exactly as first handed out (a lost reply gets it again)
  CHECK (assignment_id = 'A' || assignment_num::text),
  CHECK ((kind = 'story') = (unit_id IS NOT NULL)),
  CHECK ((state = 'open') = (closed_utc IS NULL))
);
CREATE UNIQUE INDEX assignment_one_open ON research.assignment ((true)) WHERE state = 'open';
CREATE INDEX assignment_unit_ix ON research.assignment (unit_id, assignment_num);

CREATE TABLE research.slot_log (
  slot_utc timestamptz PRIMARY KEY,
  outcome  text NOT NULL CHECK (char_length(outcome) <= 200),
  utc      timestamptz NOT NULL
);

CREATE TABLE research.prescreen_seen (
  story_id      text PRIMARY KEY CHECK (story_id ~ '^ST[0-9]{3,}$'),
  done_utc      timestamptz,
  assignment_id text NOT NULL
);
-- an id is finished when done_utc is set or it has skip rows on 2 different evening dates (ChatGPT M2)
CREATE TABLE research.prescreen_skip (
  story_id      text NOT NULL REFERENCES research.prescreen_seen ON DELETE RESTRICT,
  evening_date  date NOT NULL,
  assignment_id text NOT NULL,
  PRIMARY KEY (story_id, evening_date)
);

CREATE TABLE research.queue_event (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  utc      timestamptz NOT NULL DEFAULT research.q_now(),
  source   text NOT NULL CHECK (source IN ('hook','expiry','qedit','load','assign','wayback','owner')),
  ref      text CHECK (char_length(ref) <= 300),
  editor   text NOT NULL CHECK (char_length(editor) BETWEEN 1 AND 100),
  target   text NOT NULL CHECK (char_length(target) <= 100),
  old_row  jsonb,
  new_row  jsonb
);
CREATE INDEX queue_event_target_ix ON research.queue_event (target, event_id);

CREATE TABLE research.queue_file (
  file_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  drive_file_id text NOT NULL CHECK (char_length(drive_file_id) <= 200),
  file_name     text CHECK (char_length(file_name) <= 300),
  drive_modified_utc timestamptz,
  md5           text CHECK (char_length(md5) <= 64),
  sha256        text CHECK (char_length(sha256) <= 64),
  outcome       text NOT NULL CHECK (outcome IN ('PASS','STOPPED')),
  reason        text CHECK (char_length(reason) <= 2000),
  utc           timestamptz NOT NULL DEFAULT research.q_now()
);
CREATE UNIQUE INDEX queue_file_applied ON research.queue_file (drive_file_id) WHERE outcome = 'PASS';

-- amendment 1 rule A: held STORIES rows (the plan 85 hold). The table is the only hold test. Rows come and go only by
-- attended owner SQL (the load, or a separately approved promotion plan) with nyc.queue_source set to load or owner.
CREATE TABLE research.story_hold (
  story_id  text PRIMARY KEY CHECK (story_id ~ '^ST[0-9]{3,}$'),
  reason    text NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 500),
  source    text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 500),
  added_utc timestamptz NOT NULL DEFAULT research.q_now()
);

-- ---------- 3. guards on slots and holds ----------
-- at most 5 slots, at least 60 minutes apart (draft 11 section 1)
CREATE FUNCTION research.story_slot_check() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM research.story_slot) > 5 THEN RAISE EXCEPTION 'story_slot: at most 5 slots a day'; END IF;
  IF EXISTS (SELECT 1 FROM (SELECT local_time - lag(local_time) OVER (ORDER BY local_time) g FROM research.story_slot) x
             WHERE x.g < interval '60 minutes') THEN
    RAISE EXCEPTION 'story_slot: slots must be at least 60 minutes apart';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER story_slot_check AFTER INSERT OR UPDATE ON research.story_slot FOR EACH STATEMENT EXECUTE FUNCTION research.story_slot_check();

-- rules M and B7: a hold change takes the queue lock first (the lock next_assignment holds for its whole transaction),
-- then refuses while the fence is closed or any assignment is outstanding (state open, past its expiry or not)
CREATE FUNCTION research.story_hold_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN RAISE EXCEPTION 'story_hold: TRUNCATE is refused; delete rows one by one with nyc.queue_source set'; END IF;
  IF coalesce(current_setting('nyc.queue_source', true), '') NOT IN ('load','owner')
     OR coalesce(current_setting('nyc.queue_editor', true), '') !~ '^.{1,100}$' THEN
    RAISE EXCEPTION 'story_hold: set nyc.queue_source (load or owner) and nyc.queue_editor first (attended owner SQL only)';
  END IF;
  PERFORM 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
  IF research.fence_closed() THEN RAISE EXCEPTION 'story_hold: the write fence is closed'; END IF;
  IF EXISTS (SELECT 1 FROM research.assignment a WHERE a.state = 'open') THEN
    RAISE EXCEPTION 'story_hold: an assignment is outstanding; pause the queue and let it drain first (amendment 1 B7, M6)';
  END IF;
  RETURN NULL;
END $$;
CREATE FUNCTION research.story_hold_event() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO research.queue_event (source, ref, editor, target, old_row, new_row)
  VALUES (current_setting('nyc.queue_source'), 'story_hold', current_setting('nyc.queue_editor'),
          'hold:' || coalesce(NEW.story_id, OLD.story_id),
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END, CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END);
  RETURN NULL;
END $$;
CREATE TRIGGER story_hold_guard BEFORE INSERT OR UPDATE OR DELETE ON research.story_hold FOR EACH STATEMENT EXECUTE FUNCTION research.story_hold_guard();
CREATE TRIGGER story_hold_truncate BEFORE TRUNCATE ON research.story_hold FOR EACH STATEMENT EXECUTE FUNCTION research.story_hold_guard();
CREATE TRIGGER story_hold_event AFTER INSERT OR UPDATE OR DELETE ON research.story_hold FOR EACH ROW EXECUTE FUNCTION research.story_hold_event();

-- ---------- 4. reading the queue (no writes) ----------
-- the queue lock, then the fence (draft 11 section 1); returns the locked state
CREATE FUNCTION research.q_lock() RETURNS research.queue_state LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE s research.queue_state;
BEGIN
  SELECT * INTO s FROM research.queue_state WHERE id = 1 FOR UPDATE;
  IF research.fence_closed() THEN RAISE EXCEPTION 'STOPPED: fenced'; END IF;
  RETURN s;
END $$;

-- slot times (UTC) from p_from to p_to, both included, from the New York wall times; DST by the time zone rules
CREATE FUNCTION research.queue_slots(p_from timestamptz, p_to timestamptz) RETURNS SETOF timestamptz LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp AS $$
  SELECT t FROM (
    SELECT ((g.d + s.local_time) AT TIME ZONE 'America/New_York') AS t, g.d, s.weekdays
      FROM (SELECT x::date AS d FROM generate_series((p_from AT TIME ZONE 'America/New_York')::date - 1,
                                                     (p_to AT TIME ZONE 'America/New_York')::date + 1, interval '1 day') x) g
      CROSS JOIN research.story_slot s) y
  WHERE y.t >= p_from AND y.t <= p_to AND extract(isodow FROM y.d)::smallint = ANY (y.weekdays)
  ORDER BY y.t
$$;

-- delights and records of a zone and year from live STORIES rows (STORY-PLAN v1.12 8.6 and D8): a district unit counts
-- pending hand-read rows as delights; box units count tier only
CREATE FUNCTION research.unit_counts(p_zone text, p_year integer, OUT delights integer, OUT records integer) LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*) FILTER (WHERE r.tier = 'delight' OR (p_zone LIKE 'MN%' AND r.pend))::integer,
         count(*) FILTER (WHERE r.tier = 'record' AND NOT (p_zone LIKE 'MN%' AND r.pend))::integer
  FROM (SELECT l.row->>'tier (delight/record)' AS tier, research.notes_has_part(l.row->>'notes', 'pending hand-read') AS pend
          FROM research.live_story_rows l JOIN research.story_window w ON w.year = p_year
         WHERE l.tab = 'STORIES' AND l.row->>'zone' = p_zone
           AND research.story_year(l.row->>'story_date') BETWEEN coalesce(w.from_year, -1000000) AND w.to_year) r
$$;

-- prescreen candidates (v1.12 S2 plus draft 11 rule 6 and amendment 1 A2): live STORIES rows whose notes hold the part
-- pending hand-read, not finished (done, or skipped on 2 evening dates), and not held when p_holds is true.
-- Order: oldest added first, then lowest id. p_holds false is the rehearsal population check (amendment 1 P) only.
CREATE FUNCTION research.prescreen_candidates(p_holds boolean)
RETURNS TABLE (story_id text, added text, held boolean) LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.row_key, coalesce(l.row->>'added', ''), EXISTS (SELECT 1 FROM research.story_hold h WHERE h.story_id = l.row_key)
    FROM research.live_story_rows l
   WHERE l.tab = 'STORIES' AND research.notes_has_part(l.row->>'notes', 'pending hand-read')
     AND NOT EXISTS (SELECT 1 FROM research.prescreen_seen p WHERE p.story_id = l.row_key AND p.done_utc IS NOT NULL)
     AND (SELECT count(DISTINCT k.evening_date) FROM research.prescreen_skip k WHERE k.story_id = l.row_key) < 2
     AND (NOT p_holds OR NOT EXISTS (SELECT 1 FROM research.story_hold h WHERE h.story_id = l.row_key))
   ORDER BY CASE WHEN coalesce(l.row->>'added', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(l.row->>'added', 10) ELSE '9999-99-99' END,
            (substring(l.row_key FROM '^ST([0-9]+)$'))::bigint NULLS LAST, l.row_key
$$;

-- round count: round_base (v1.12 count over RUNLOG at the load) + every applied district story result since
CREATE FUNCTION research.round_count() RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (SELECT s.round_base FROM research.queue_state s WHERE s.id = 1)
       + (SELECT count(*) FROM research.assignment a WHERE a.kind = 'story' AND a.state = 'done' AND a.unit_id LIKE 'ST-MN%')::integer
$$;

-- the chooser (v1.12 step 1, D9, S2; draft 11 section 2): no writes
CREATE FUNCTION research.queue_choose() RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE u research.story_unit; v_rc integer; v_cap integer; v_ids text[];
BEGIN
  SELECT s.round_cap INTO v_cap FROM research.queue_state s WHERE s.id = 1;
  v_rc := research.round_count();
  SELECT * INTO u FROM research.story_unit x WHERE x.unit_id ~ '^ST-(SQ|N|S|E|W)-' AND x.status IN ('partial','open')
   ORDER BY (x.status = 'open'), x.sheet_order LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('kind', 'story', 'unit_id', u.unit_id, 'round_count', v_rc, 'round_cap', v_cap);
  END IF;
  SELECT * INTO u FROM research.story_unit x WHERE x.unit_id ~ '^ST-MN[0-9]{2}-' AND x.status IN ('partial','open')
   ORDER BY (substring(x.unit_id FROM '^ST-MN([0-9]{2})-'))::integer, (x.status = 'open'), x.year LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind', 'nothing', 'reason', 'nothing: queue finished', 'round_count', v_rc, 'round_cap', v_cap);
  END IF;
  IF v_rc < v_cap THEN
    RETURN jsonb_build_object('kind', 'story', 'unit_id', u.unit_id, 'round_count', v_rc, 'round_cap', v_cap);
  END IF;
  v_ids := ARRAY(SELECT c.story_id FROM research.prescreen_candidates(true) c LIMIT 9);
  IF cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('kind', 'nothing', 'reason', 'nothing: round cap reached, no pages to prepare', 'round_count', v_rc, 'round_cap', v_cap);
  END IF;
  RETURN jsonb_build_object('kind', 'prescreen', 'prescreen_ids', to_jsonb(v_ids), 'district_pick', u.unit_id, 'round_count', v_rc, 'round_cap', v_cap);
END $$;

-- was the queue paused at time t? From the paused setting's events; with none, the current value
CREATE FUNCTION research.q_paused_at(t timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (SELECT (e.new_row->>'value')::boolean FROM research.queue_event e WHERE e.target = 'setting:paused' AND e.utc <= t ORDER BY e.event_id DESC LIMIT 1),
    (SELECT (e.old_row->>'value')::boolean FROM research.queue_event e WHERE e.target = 'setting:paused' AND e.utc > t ORDER BY e.event_id LIMIT 1),
    (SELECT s.paused FROM research.queue_state s WHERE s.id = 1))
$$;

-- the short status text every answer carries (draft 11 section 2; amendment 1 I: "pending n (held h)")
CREATE FUNCTION research.queue_status_text(p_now timestamptz, p_idle_reason text) RETURNS text LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'units ' || coalesce((SELECT string_agg(x.status || ' ' || x.n, ', ' ORDER BY x.status)
                                 FROM (SELECT u.status, count(*) n FROM research.story_unit u GROUP BY u.status) x), 'none')
      || '; round ' || research.round_count() || ' of cap ' || (SELECT s.round_cap FROM research.queue_state s WHERE s.id = 1)
      || '; pending ' || (SELECT count(*) FROM research.prescreen_candidates(false))
      || ' (held ' || (SELECT count(*) FROM research.prescreen_candidates(false) c WHERE c.held) || ')'
      || '; finished by skips: ' || coalesce((SELECT string_agg(k.story_id, ',' ORDER BY k.story_id) FROM (SELECT k2.story_id FROM research.prescreen_skip k2
             JOIN research.prescreen_seen p ON p.story_id = k2.story_id AND p.done_utc IS NULL
             GROUP BY k2.story_id HAVING count(DISTINCT k2.evening_date) >= 2) k), 'none')
      || '; next slot ' || coalesce((SELECT research.q_iso(min(t)) FROM research.queue_slots(p_now, p_now + interval '48 hours') t
                                      WHERE NOT EXISTS (SELECT 1 FROM research.slot_log l WHERE l.slot_utc = t)), 'none')
      || '; idle: ' || coalesce(p_idle_reason, 'no')
$$;

-- H1 and H2 are owned by nyc_wdoor: replacing them needs its membership; the door functions are handed to it below
GRANT nyc_wdoor TO CURRENT_USER WITH INHERIT TRUE, SET TRUE;
GRANT CREATE ON SCHEMA api, research TO nyc_wdoor;   -- temporary, as in 0009 (review 1)

-- ---------- 5. H2: the alarm lines (draft 11 section 2 H2; amendment 1 I) ----------
CREATE OR REPLACE FUNCTION research.queue_alarm() RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = research, pg_temp AS $$
DECLARE v_now timestamptz := research.q_now(); a research.assignment; b research.assignment; v_k integer; v_lines text[] := '{}';
  v_t timestamptz; c jsonb; v_started timestamptz; e research.queue_event;
BEGIN
  SELECT s.started_utc INTO v_started FROM research.queue_state s WHERE s.id = 1;
  -- 1. dead assignments: expired in the last 24 hours with no result; k counts back over the same work, cancelled skipped
  FOR a IN SELECT * FROM research.assignment x WHERE x.state IN ('open','expired') AND x.expires_utc <= v_now
             AND x.expires_utc > v_now - interval '24 hours' ORDER BY x.assignment_num LOOP
    v_k := 0;
    FOR b IN SELECT * FROM research.assignment y WHERE y.assignment_num <= a.assignment_num
               AND ((a.kind = 'story' AND y.unit_id = a.unit_id) OR (a.kind = 'prescreen' AND y.kind = 'prescreen'))
             ORDER BY y.assignment_num DESC LOOP
      CONTINUE WHEN b.state = 'cancelled';
      EXIT WHEN b.state = 'done' OR b.expires_utc > v_now;
      v_k := v_k + 1;
    END LOOP;
    v_lines := v_lines || (a.assignment_id || ' ' || coalesce(a.unit_id, 'prescreen') || ' no result, slot '
      || to_char(a.slot_utc AT TIME ZONE 'America/New_York', 'FMHH12:MIam') || ' (' || v_k || ' dead in a row)');
  END LOOP;
  -- 2. missed slots: in the last 24 hours, after the load, past S + 15, not paused then, no decision, while there is work
  c := research.queue_choose();
  IF c->>'kind' <> 'nothing' AND v_started IS NOT NULL THEN
    FOR v_t IN SELECT t FROM research.queue_slots(greatest(v_now - interval '24 hours', v_started), v_now - interval '15 minutes') t LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM research.slot_log l WHERE l.slot_utc = v_t) OR research.q_paused_at(v_t);
      v_lines := v_lines || ('slot ' || to_char(v_t AT TIME ZONE 'America/New_York', 'FMHH12:MIam') || ' missed');
    END LOOP;
  END IF;
  -- 3. units the hook stopped in the last 24 hours
  FOR e IN SELECT * FROM research.queue_event x WHERE x.source = 'hook' AND x.utc > v_now - interval '24 hours' AND x.utc <= v_now
             AND x.new_row->>'status' = 'stopped' AND x.old_row->>'status' IS DISTINCT FROM 'stopped' ORDER BY x.event_id LOOP
    v_lines := v_lines || ('unit ' || (e.new_row->>'unit_id') || ' stopped by its result (' || left(coalesce(e.new_row->>'notes', ''), 100) || ')');
  END LOOP;
  -- 4. idle at the round cap with nothing to prepare
  IF c->>'reason' = 'nothing: round cap reached, no pages to prepare' THEN
    v_lines := v_lines || ('round cap ' || (c->>'round_count') || ' of ' || (c->>'round_cap')
      || ': hand-read of free rows or cap raise needed (held ' || (SELECT count(*) FROM research.prescreen_candidates(false) p WHERE p.held) || ')');
  END IF;
  RETURN array_to_string(v_lines, '; ');
END $$;

-- ---------- 6. H1: the hook (draft 11 section 2 H1, rules 3, 8, 9, 10; contract C6) ----------
CREATE OR REPLACE FUNCTION research.queue_hook(batch_id bigint, assignment_id text, editor text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = research, pg_temp AS $$
DECLARE
  v_batch bigint := queue_hook.batch_id; v_aid text := queue_hook.assignment_id; v_editor text := queue_hook.editor; p jsonb := queue_hook.payload;
  v_now timestamptz; a research.assignment; u research.story_unit; n research.story_unit; w research.story_window;
  q jsonb; v_run text; v_rt timestamptz; v_kind text; rl jsonb; v_m text[]; v_done text[]; v_skip text[]; v_id text;
  v_added integer; v_del integer; v_rec integer; v_blocked boolean; v_parts text[]; v_left text[]; v_nr text[]; k text; v_out jsonb;
BEGIN
  PERFORM research.q_lock();
  v_now := research.q_now();
  SELECT * INTO a FROM research.assignment x WHERE x.assignment_id = v_aid;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOPPED: unknown assignment %', v_aid; END IF;
  IF a.state = 'done' THEN RAISE EXCEPTION 'STOPPED: assignment % is already done', v_aid; END IF;
  IF a.state = 'cancelled' THEN RAISE EXCEPTION 'STOPPED: assignment % was cancelled', v_aid; END IF;
  v_kind := p->>'kind';
  IF v_kind IS DISTINCT FROM a.kind THEN RAISE EXCEPTION 'STOPPED: result kind % differs from assignment % kind %', v_kind, v_aid, a.kind; END IF;
  -- rule 10: the run started between slot - 2 and slot + 5 minutes (run_id time)
  v_run := p->>'run_id';
  v_m := regexp_match(coalesce(v_run, ''), '^run-([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z$');
  IF v_m IS NULL THEN RAISE EXCEPTION 'STOPPED: run_id is not run-<yyyymmdd>T<hhmmss>Z'; END IF;
  BEGIN
    v_rt := make_timestamptz(v_m[1]::int, v_m[2]::int, v_m[3]::int, v_m[4]::int, v_m[5]::int, v_m[6]::int, 'UTC');
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'STOPPED: run_id is not a real time';
  END;
  IF v_rt < a.slot_utc - interval '2 minutes' OR v_rt > a.slot_utc + interval '5 minutes' THEN
    RAISE EXCEPTION 'STOPPED: run_id % is outside the run window of % (slot - 2 to slot + 5 minutes)', v_run, v_aid;
  END IF;
  -- rule 3 (STORY-PLAN v2.0 part A choice 3): an expired assignment's result is refused whole once any newer, not
  -- cancelled assignment exists
  IF a.state = 'expired' AND EXISTS (SELECT 1 FROM research.assignment y WHERE y.assignment_num > a.assignment_num AND y.state <> 'cancelled') THEN
    RAISE EXCEPTION 'STOPPED: superseded: % expired and a newer assignment exists', v_aid;
  END IF;
  q := p->'queue';
  rl := p->'runlog';
  IF jsonb_typeof(rl) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'STOPPED: RUNLOG rows missing'; END IF;

  IF a.kind = 'story' THEN
    -- the queue object (STORY-PLAN v2.0 8.6)
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR ARRAY(SELECT x FROM jsonb_object_keys(q) x ORDER BY x)
         <> ARRAY['leads_to_skeptics','left_to_do','not_reached','opened','refused','unit_id'] THEN
      RAISE EXCEPTION 'STOPPED: queue object must hold exactly unit_id, opened, refused, leads_to_skeptics, left_to_do, not_reached';
    END IF;
    IF q->>'unit_id' IS DISTINCT FROM a.unit_id THEN RAISE EXCEPTION 'STOPPED: queue unit_id % is not the unit of % (%)', q->>'unit_id', v_aid, a.unit_id; END IF;
    FOREACH k IN ARRAY ARRAY['opened','refused','leads_to_skeptics'] LOOP
      IF jsonb_typeof(q->k) IS DISTINCT FROM 'number' OR (q->>k) !~ '^[0-9]{1,2}$' THEN
        RAISE EXCEPTION 'STOPPED: queue % must be a whole number 0-99', k;
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['left_to_do','not_reached'] LOOP
      IF jsonb_typeof(q->k) IS DISTINCT FROM 'array' OR jsonb_array_length(q->k) > 100
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(q->k) e WHERE jsonb_typeof(e) <> 'string' OR char_length(e #>> '{}') > 1000) THEN
        RAISE EXCEPTION 'STOPPED: queue % must be a list of texts', k;
      END IF;
    END LOOP;
    -- RUNLOG agreement (contract C6 H1, C9 17): one story-run: row for this unit and this run
    IF jsonb_array_length(rl) <> 1 OR rl->0->>'run_id' IS DISTINCT FROM v_run OR rl->0->>'unit_id' IS DISTINCT FROM a.unit_id
       OR left(coalesce(rl->0->>'note', ''), char_length('story-run: unit ' || a.unit_id || ',')) <> 'story-run: unit ' || a.unit_id || ',' THEN
      RAISE EXCEPTION 'STOPPED: RUNLOG row does not agree with % (one story-run: row, run_id %, unit_id and note unit %)', v_aid, v_run, a.unit_id;
    END IF;
    IF jsonb_typeof(p->'story_ids') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'STOPPED: story_ids missing'; END IF;
    FOR v_id IN SELECT jsonb_array_elements_text(p->'story_ids') LOOP
      IF NOT EXISTS (SELECT 1 FROM research.live_story_rows l WHERE l.tab = 'STORIES' AND l.row_key = v_id) THEN
        RAISE EXCEPTION 'STOPPED: story % is not visible in live_story_rows', v_id;
      END IF;
    END LOOP;
    SELECT * INTO u FROM research.story_unit x WHERE x.unit_id = a.unit_id FOR UPDATE;
    IF u.zone LIKE 'MN%' AND EXISTS (SELECT 1 FROM research.live_story_rows l WHERE l.tab = 'STORIES'
         AND l.row_key IN (SELECT jsonb_array_elements_text(p->'story_ids')) AND l.row->>'tier (delight/record)' = 'delight') THEN
      RAISE EXCEPTION 'STOPPED: a district result holds a tier delight row';
    END IF;
    SELECT * INTO w FROM research.story_window x WHERE x.year = u.year;
    -- added this run in its own window and zone (box: delights; district: delights or pending hand-read)
    SELECT count(*)::integer INTO v_added FROM research.live_story_rows l
     WHERE l.tab = 'STORIES' AND l.row_key IN (SELECT jsonb_array_elements_text(p->'story_ids'))
       AND w.year IS NOT NULL AND l.row->>'zone' = u.zone
       AND research.story_year(l.row->>'story_date') BETWEEN coalesce(w.from_year, -1000000) AND w.to_year
       AND (l.row->>'tier (delight/record)' = 'delight' OR (u.zone LIKE 'MN%' AND research.notes_has_part(l.row->>'notes', 'pending hand-read')));
    SELECT c.delights, c.records INTO v_del, v_rec FROM research.unit_counts(u.zone, u.year) c;
    v_left := ARRAY(SELECT jsonb_array_elements_text(q->'left_to_do'));
    v_nr := ARRAY(SELECT jsonb_array_elements_text(q->'not_reached'));
    n := u;
    v_blocked := (q->>'refused')::int > (q->>'opened')::int;
    v_parts := '{}';
    IF v_blocked THEN
      -- v1.12 8.5: runs and zero_runs unchanged; at blocked:2 stopped, which wins over 8.6
      n.blocked_n := u.blocked_n + 1;
      v_parts := ARRAY['blocked:' || n.blocked_n];
      IF n.blocked_n >= 2 THEN
        v_parts := v_parts || 'blocked twice'::text;
        IF u.status IN ('open','partial') THEN n.status := 'stopped'; END IF;
      END IF;
    ELSE
      -- v1.12 8.6
      n.blocked_n := 0; n.runs := least(u.runs + 1, 99);
      v_parts := ARRAY['blocked:0'];
      IF v_added > 0 THEN n.zero_runs := 0;
      ELSIF (q->>'leads_to_skeptics')::int >= 6 OR (cardinality(v_left) = 0 AND cardinality(v_nr) = 0) THEN n.zero_runs := least(u.zero_runs + 1, 99);
      END IF;
      IF n.runs >= 6 THEN v_parts := v_parts || 'runs cap'::text; END IF;
      IF u.status IN ('open','partial') THEN
        n.status := CASE WHEN (v_del >= 8 AND u.focus NOT LIKE 'reopened:%') OR n.zero_runs >= 2 OR n.runs >= 6 THEN 'done' ELSE 'partial' END;
      END IF;
    END IF;
    n.notes := left(array_to_string(v_parts || ('left: ' || coalesce(nullif(array_to_string(v_left, '; '), ''), 'none')), ' | '), 300);
    n.attempts := 0; n.last_run_id := v_run; n.last_start_utc := v_rt; n.last_end_utc := v_now;
    UPDATE research.story_unit x SET status = n.status, runs = n.runs, zero_runs = n.zero_runs, attempts = n.attempts, blocked_n = n.blocked_n,
           notes = n.notes, last_run_id = n.last_run_id, last_start_utc = n.last_start_utc, last_end_utc = n.last_end_utc
     WHERE x.unit_id = u.unit_id;
    INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
    VALUES (v_now, 'hook', v_aid, v_editor, 'unit:' || u.unit_id, to_jsonb(u), to_jsonb(n));
    v_out := jsonb_build_object('unit_id', u.unit_id, 'old', jsonb_build_object('status', u.status, 'runs', u.runs, 'zero_runs', u.zero_runs, 'blocked_n', u.blocked_n),
      'new', jsonb_build_object('status', n.status, 'runs', n.runs, 'zero_runs', n.zero_runs, 'blocked_n', n.blocked_n),
      'added', v_added, 'delights', v_del, 'records', v_rec);
  ELSE
    -- prescreen: queue object {done, skipped}, inside the assignment's list, no id in both
    IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR ARRAY(SELECT x FROM jsonb_object_keys(q) x ORDER BY x) <> ARRAY['done','skipped']
       OR jsonb_typeof(q->'done') IS DISTINCT FROM 'array' OR jsonb_typeof(q->'skipped') IS DISTINCT FROM 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(q->'done') e WHERE jsonb_typeof(e) <> 'string')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(q->'skipped') e WHERE jsonb_typeof(e) <> 'string') THEN
      RAISE EXCEPTION 'STOPPED: queue object of a prescreen must be {"done": [ids], "skipped": [ids]}';
    END IF;
    v_done := ARRAY(SELECT jsonb_array_elements_text(q->'done'));
    v_skip := ARRAY(SELECT jsonb_array_elements_text(q->'skipped'));
    IF NOT (v_done || v_skip) <@ coalesce(a.prescreen_ids, '{}') OR v_done && v_skip
       OR cardinality(v_done) <> (SELECT count(DISTINCT x) FROM unnest(v_done) x)
       OR cardinality(v_skip) <> (SELECT count(DISTINCT x) FROM unnest(v_skip) x) THEN
      RAISE EXCEPTION 'STOPPED: queue done and skipped must be ids of %''s list, each once, none in both', v_aid;
    END IF;
    -- RUNLOG agreement (contract C9 17, 20; v1.12 S1, S2): start row then end row, both this run, unit_id prescreen,
    -- the end row's done and skipped lists equal the queue object
    v_m := regexp_match(coalesce(rl->1->>'note', ''),
      '^prescreen-run: end done (-|ST[0-9]{3,}(?:,ST[0-9]{3,})*) \| skipped (-|ST[0-9]{3,}(?:,ST[0-9]{3,})*) \| key:' || v_aid || '\.runlog\.2$');
    IF jsonb_array_length(rl) <> 2
       OR rl->0->>'run_id' IS DISTINCT FROM v_run OR rl->1->>'run_id' IS DISTINCT FROM v_run
       OR rl->0->>'unit_id' IS DISTINCT FROM 'prescreen' OR rl->1->>'unit_id' IS DISTINCT FROM 'prescreen'
       OR rl->0->>'note' IS DISTINCT FROM 'prescreen-run: start | key:' || v_aid || '.runlog.1'
       OR v_m IS NULL
       OR ARRAY(SELECT x FROM unnest(CASE WHEN v_m[1] = '-' THEN '{}'::text[] ELSE string_to_array(v_m[1], ',') END) x ORDER BY x)
          <> ARRAY(SELECT x FROM unnest(v_done) x ORDER BY x)
       OR ARRAY(SELECT x FROM unnest(CASE WHEN v_m[2] = '-' THEN '{}'::text[] ELSE string_to_array(v_m[2], ',') END) x ORDER BY x)
          <> ARRAY(SELECT x FROM unnest(v_skip) x ORDER BY x) THEN
      RAISE EXCEPTION 'STOPPED: RUNLOG rows do not agree with % (prescreen-run: start, then end with the queue''s done and skipped ids, both run %)', v_aid, v_run;
    END IF;
    FOREACH v_id IN ARRAY v_done || v_skip LOOP
      INSERT INTO research.prescreen_seen (story_id, done_utc, assignment_id) VALUES (v_id, NULL, v_aid) ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE research.prescreen_seen x SET done_utc = v_now, assignment_id = v_aid WHERE x.story_id = ANY (v_done) AND x.done_utc IS NULL;
    INSERT INTO research.prescreen_skip (story_id, evening_date, assignment_id)
    SELECT x, ((a.slot_utc AT TIME ZONE 'America/New_York') - interval '6 hours')::date, v_aid FROM unnest(v_skip) x
    ON CONFLICT DO NOTHING;
    INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
    VALUES (v_now, 'hook', v_aid, v_editor, 'prescreen:' || v_aid, NULL, jsonb_build_object('done', to_jsonb(v_done), 'skipped', to_jsonb(v_skip)));
    v_out := jsonb_build_object('prescreen', v_aid, 'done', to_jsonb(v_done), 'skipped', to_jsonb(v_skip));
  END IF;
  UPDATE research.assignment x SET state = 'done', result_batch_id = v_batch, run_id = v_run, closed_utc = v_now WHERE x.assignment_id = v_aid;
  INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
  VALUES (v_now, 'hook', v_aid, v_editor, 'assignment:' || v_aid, jsonb_build_object('state', a.state), jsonb_build_object('state', 'done', 'batch_id', v_batch, 'run_id', v_run));
  UPDATE research.queue_state SET version = version + 1 WHERE id = 1;
  RETURN v_out;
END $$;

-- ---------- 7. the queue door (schema api; owner nyc_wdoor, run only by nyc_writer) ----------

-- every answer's common part (draft 11 section 2)
CREATE FUNCTION research.queue_answer(p_now timestamptz, p_answer text, p_assignment jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path = pg_catalog, pg_temp AS $$
DECLARE s research.queue_state; c jsonb; v_idle text;
BEGIN
  SELECT * INTO s FROM research.queue_state WHERE id = 1;
  c := research.queue_choose();
  IF c->>'kind' = 'nothing' THEN v_idle := c->>'reason'; END IF;
  RETURN jsonb_build_object('status', 'PASS', 'answer', p_answer, 'assignment', p_assignment,
    'slots', coalesce((SELECT jsonb_agg(research.q_iso(t) ORDER BY t) FROM research.queue_slots(p_now, p_now + interval '48 hours') t), '[]'::jsonb),
    'paused', s.paused, 'paused_changed_utc', research.q_iso(s.paused_changed_utc),
    'idle', v_idle IS NOT NULL, 'idle_reason', v_idle, 'status_text', research.queue_status_text(p_now, v_idle),
    'now_utc', research.q_iso(p_now));
END $$;

CREATE FUNCTION api.next_assignment() RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE v_reason text; v_now timestamptz; a research.assignment; v_slot timestamptz; c jsonb; v_answer text; v_num bigint;
  u research.story_unit; v_handed jsonb; v_out jsonb; v_state text; v_msg text; v_o text[]; v_holds boolean; v_changed boolean := false;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL AND current_setting('role') <> 'nyc_writer' THEN v_reason := 'only nyc_writer may call the queue door'; END IF;
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('status', 'STOPPED', 'reason', v_reason); END IF;
  BEGIN
    PERFORM research.q_lock();
    v_now := research.q_now();
    -- 1. expiry: the unit is free again at once; nothing on it changes
    FOR a IN UPDATE research.assignment x SET state = 'expired', closed_utc = v_now WHERE x.state = 'open' AND x.expires_utc < v_now RETURNING * LOOP
      INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
      VALUES (v_now, 'expiry', a.assignment_id, 'queue', 'assignment:' || a.assignment_id, jsonb_build_object('state', 'open'), jsonb_build_object('state', 'expired'));
      v_changed := true;
    END LOOP;
    -- 2. an assignment still open: return it (a lost reply is safe)
    SELECT * INTO a FROM research.assignment x WHERE x.state = 'open';
    IF FOUND THEN
      v_answer := 'open'; v_handed := a.handed;
    ELSIF (SELECT s.paused FROM research.queue_state s WHERE s.id = 1) THEN
      v_answer := 'paused';
    ELSE
      -- 4. the earliest undecided slot S with S - 40 min <= now <= S + 2 min
      SELECT min(t) INTO v_slot FROM research.queue_slots(v_now - interval '2 minutes', v_now + interval '40 minutes') t
       WHERE NOT EXISTS (SELECT 1 FROM research.slot_log l WHERE l.slot_utc = t);
      IF v_slot IS NULL THEN
        v_answer := 'summary';
      ELSIF NOT research.copy_fresh() THEN
        v_answer := 'wait: copy not fresh';
      ELSE
        -- 6. the chooser; the slot_log row; the assignment
        c := research.queue_choose();
        IF c->>'kind' = 'nothing' THEN
          INSERT INTO research.slot_log (slot_utc, outcome, utc) VALUES (v_slot, c->>'reason', v_now);
          v_answer := c->>'reason';
        ELSE
          SELECT coalesce(max(x.assignment_num), 0) + 1 INTO v_num FROM research.assignment x;
          v_handed := jsonb_build_object('assignment_id', 'A' || v_num, 'kind', c->>'kind', 'slot_utc', research.q_iso(v_slot),
            'expires_utc', research.q_iso(v_slot + interval '45 minutes'), 'made_utc', research.q_iso(v_now));
          IF c->>'kind' = 'story' THEN
            SELECT * INTO u FROM research.story_unit x WHERE x.unit_id = c->>'unit_id';
            -- amendment 1 round 2 CUT: while any hold exists no free text leaves the queue
            v_holds := EXISTS (SELECT 1 FROM research.story_hold);
            v_handed := v_handed || jsonb_build_object('unit', jsonb_build_object('unit_id', u.unit_id, 'zone', u.zone, 'year', u.year,
              'status', u.status, 'runs', u.runs,
              'focus', CASE WHEN v_holds THEN '' ELSE u.focus END,
              'left_to_do', CASE WHEN v_holds THEN '' ELSE research.unit_left(u.notes) END));
          ELSE
            v_handed := v_handed || jsonb_build_object('prescreen_ids', c->'prescreen_ids');
          END IF;
          INSERT INTO research.assignment (assignment_num, assignment_id, kind, unit_id, slot_utc, made_utc, expires_utc, state, prescreen_ids, handed)
          VALUES (v_num, 'A' || v_num, c->>'kind', CASE WHEN c->>'kind' = 'story' THEN u.unit_id END, v_slot, v_now, v_slot + interval '45 minutes', 'open',
                  CASE WHEN c->>'kind' = 'prescreen' THEN ARRAY(SELECT jsonb_array_elements_text(c->'prescreen_ids')) END, v_handed);
          INSERT INTO research.slot_log (slot_utc, outcome, utc) VALUES (v_slot, 'A' || v_num, v_now);
          INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
          VALUES (v_now, 'assign', 'A' || v_num, 'queue', 'assignment:A' || v_num, NULL, v_handed);
          v_answer := 'assigned'; v_changed := true;
        END IF;
      END IF;
    END IF;
    IF v_changed THEN UPDATE research.queue_state SET version = version + 1 WHERE id = 1; END IF;
    v_out := research.queue_answer(v_now, v_answer, v_handed);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_o := research.writer_outcome(v_state, v_msg);
    v_out := jsonb_build_object('status', v_o[1], 'reason', v_o[2]);
  END;
  RETURN v_out;
END $$;

-- api.put_queue_edit: one queue edit file (draft 11 section 3), all or nothing. ALREADY by Drive file id; a refused
-- file keeps a queue_file row (not when fenced: nothing in part 2 commits after the fence).
CREATE FUNCTION api.put_queue_edit(drive_file_id text, file_name text, drive_modified_utc timestamptz, md5 text, sha256 text, content text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, research, pg_temp SET lock_timeout = '3s' AS $$
DECLARE
  v_id text := put_queue_edit.drive_file_id; v_name text := put_queue_edit.file_name; v_mod timestamptz := put_queue_edit.drive_modified_utc;
  v_md5 text := put_queue_edit.md5; v_sha text := put_queue_edit.sha256; v_content text := put_queue_edit.content;
  v_reason text; v_status text; v_out jsonb; v_state text; v_msg text; v_o text[]; v_now timestamptz; j jsonb; ch jsonb; v_i integer;
  v_kind text; v_editor text; u research.story_unit; n research.story_unit; s research.queue_state; v_live text; v_new text; v_col text;
  v_oldsha text; a research.assignment; v_n integer := 0;
BEGIN
  v_reason := research.writer_call_check();
  IF v_reason IS NULL AND current_setting('role') <> 'nyc_writer' THEN v_reason := 'only nyc_writer may call the queue door'; END IF;
  IF v_reason IS NOT NULL THEN RETURN jsonb_build_object('status', 'STOPPED', 'reason', v_reason); END IF;
  BEGIN
    s := research.q_lock();
    v_now := research.q_now();
    IF v_id IS NULL OR v_id !~ '^[A-Za-z0-9_-]{1,200}$' THEN RAISE EXCEPTION 'STOPPED: bad Drive file id'; END IF;
    SELECT f.sha256 INTO v_oldsha FROM research.queue_file f WHERE f.drive_file_id = v_id AND f.outcome = 'PASS';
    IF FOUND THEN
      IF v_oldsha IS DISTINCT FROM v_sha THEN RAISE EXCEPTION 'STOPPED: Drive file % was changed after it was applied; write a new queue edit file', v_id; END IF;
      v_status := 'ALREADY';
    ELSE
      IF v_name IS NULL OR v_name !~ '^(qedit|qpause)__[0-9]{8}-[0-9]{4}__[A-Za-z0-9._-]{1,60}\.json$' THEN
        RAISE EXCEPTION 'STOPPED: file name is not qedit__<yyyymmdd-hhmm>__<editor>.json or qpause__<yyyymmdd-hhmm>__<editor>.json';
      END IF;
      v_kind := split_part(v_name, '__', 1);
      IF v_content IS NULL OR octet_length(v_content) > 200000 THEN RAISE EXCEPTION 'STOPPED: size limit: file over 200,000 bytes or empty'; END IF;
      IF v_md5 IS DISTINCT FROM md5(convert_to(v_content, 'UTF8')) THEN RAISE EXCEPTION 'STOPPED: md5 differs from the content'; END IF;
      IF v_sha IS DISTINCT FROM research.utf8_sha256(v_content) THEN RAISE EXCEPTION 'STOPPED: sha256 differs from the content'; END IF;
      BEGIN j := v_content::jsonb; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'STOPPED: not JSON'; END;
      IF jsonb_typeof(j) IS DISTINCT FROM 'object' OR ARRAY(SELECT x FROM jsonb_object_keys(j) x ORDER BY x) <> ARRAY['changes','editor','format','why']
         OR j->>'format' IS DISTINCT FROM 'nyc-qedit/1' THEN
        RAISE EXCEPTION 'STOPPED: the file is not one nyc-qedit/1 object with exactly format, editor, why and changes';
      END IF;
      v_editor := j->>'editor';
      IF jsonb_typeof(j->'editor') IS DISTINCT FROM 'string' OR v_editor !~ '^.{1,100}$' OR jsonb_typeof(j->'why') IS DISTINCT FROM 'string'
         OR char_length(j->>'why') > 2000 THEN
        RAISE EXCEPTION 'STOPPED: editor (1-100 characters) and why (text) are required';
      END IF;
      IF jsonb_typeof(j->'changes') IS DISTINCT FROM 'array' OR jsonb_array_length(j->'changes') NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'STOPPED: changes must be a list of 1 to 50 changes';
      END IF;
      -- pause and unpause only in their own qpause__ file, alone (contract C2, ChatGPT round 4)
      IF v_kind = 'qpause' AND (jsonb_array_length(j->'changes') <> 1 OR j->'changes'->0->>'op' IS DISTINCT FROM 'setting'
                                OR j->'changes'->0->>'key' IS DISTINCT FROM 'paused') THEN
        RAISE EXCEPTION 'STOPPED: a qpause__ file holds exactly one change: the paused setting';
      END IF;
      FOR ch, v_i IN SELECT e, o FROM jsonb_array_elements(j->'changes') WITH ORDINALITY AS x(e, o) LOOP
        IF jsonb_typeof(ch) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'STOPPED: change % is not an object', v_i; END IF;
        IF ch->>'op' = 'set' THEN
          IF ARRAY(SELECT x FROM jsonb_object_keys(ch) x ORDER BY x) <> ARRAY['col','new','old','op','unit_id']
             OR jsonb_typeof(ch->'old') <> 'string' OR jsonb_typeof(ch->'new') <> 'string' OR jsonb_typeof(ch->'unit_id') <> 'string' THEN
            RAISE EXCEPTION 'STOPPED: change %: a set has exactly op, unit_id, col, old and new (texts)', v_i;
          END IF;
          SELECT * INTO u FROM research.story_unit x WHERE x.unit_id = ch->>'unit_id' FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION 'STOPPED: change %: unknown unit %', v_i, left(ch->>'unit_id', 50); END IF;
          v_col := ch->>'col'; v_new := ch->>'new';
          IF v_col NOT IN ('status','runs','zero_runs','attempts','blocked_n','notes','focus','before_focus') THEN
            RAISE EXCEPTION 'STOPPED: change %: column % cannot be set', v_i, left(v_col, 50);
          END IF;
          v_live := CASE v_col WHEN 'status' THEN u.status WHEN 'runs' THEN u.runs::text WHEN 'zero_runs' THEN u.zero_runs::text
                      WHEN 'attempts' THEN u.attempts::text WHEN 'blocked_n' THEN u.blocked_n::text WHEN 'notes' THEN u.notes
                      WHEN 'focus' THEN u.focus ELSE u.before_focus END;
          IF v_col = 'status' AND v_new NOT IN ('open','partial','done','stopped','wait-paywall','wait-places') THEN
            RAISE EXCEPTION 'STOPPED: change %: status % is not one of open, partial, done, stopped, wait-paywall, wait-places', v_i, left(v_new, 50);
          END IF;
          IF v_col = 'status' AND v_new IN ('open','partial') AND NOT EXISTS (SELECT 1 FROM research.story_window w WHERE w.year = u.year) THEN
            RAISE EXCEPTION 'STOPPED: change %: unit % has no story window for %; it cannot be opened', v_i, u.unit_id, u.year;
          END IF;
          IF v_col IN ('runs','zero_runs','attempts','blocked_n') AND v_new !~ '^[0-9]{1,2}$' THEN
            RAISE EXCEPTION 'STOPPED: change %: % must be a whole number 0-99 written with digits only', v_i, v_col;
          END IF;
          IF (v_col = 'notes' AND char_length(v_new) > 2000) OR (v_col = 'focus' AND char_length(v_new) > 1000)
             OR (v_col = 'before_focus' AND char_length(v_new) > 4000) THEN
            RAISE EXCEPTION 'STOPPED: change %: % is too long', v_i, v_col;
          END IF;
          IF ch->>'old' IS DISTINCT FROM v_live THEN
            RAISE EXCEPTION 'STOPPED: change %: old value of % % is "%", the file says "%"', v_i, u.unit_id, v_col, left(v_live, 100), left(ch->>'old', 100);
          END IF;
          n := u;
          CASE v_col WHEN 'status' THEN n.status := v_new; WHEN 'runs' THEN n.runs := v_new::int; WHEN 'zero_runs' THEN n.zero_runs := v_new::int;
            WHEN 'attempts' THEN n.attempts := v_new::int; WHEN 'blocked_n' THEN n.blocked_n := v_new::int; WHEN 'notes' THEN n.notes := v_new;
            WHEN 'focus' THEN n.focus := v_new; ELSE n.before_focus := v_new; END CASE;
          UPDATE research.story_unit x SET status = n.status, runs = n.runs, zero_runs = n.zero_runs, attempts = n.attempts,
                 blocked_n = n.blocked_n, notes = n.notes, focus = n.focus, before_focus = n.before_focus WHERE x.unit_id = u.unit_id;
          INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
          VALUES (v_now, 'qedit', v_name, v_editor, 'unit:' || u.unit_id, to_jsonb(u), to_jsonb(n));
        ELSIF ch->>'op' = 'setting' THEN
          IF ARRAY(SELECT x FROM jsonb_object_keys(ch) x ORDER BY x) <> ARRAY['key','new','old','op']
             OR jsonb_typeof(ch->'old') <> 'string' OR jsonb_typeof(ch->'new') <> 'string' THEN
            RAISE EXCEPTION 'STOPPED: change %: a setting has exactly op, key, old and new (texts)', v_i;
          END IF;
          v_new := ch->>'new';
          SELECT * INTO s FROM research.queue_state WHERE id = 1;
          IF ch->>'key' = 'round_cap' THEN
            IF v_new !~ '^[0-9]{1,4}$' THEN RAISE EXCEPTION 'STOPPED: change %: round_cap must be written with the digits 0-9 only', v_i; END IF;
            v_live := s.round_cap::text;
          ELSIF ch->>'key' = 'paused' THEN
            IF v_kind <> 'qpause' THEN RAISE EXCEPTION 'STOPPED: change %: paused goes in its own qpause__ file', v_i; END IF;
            IF v_new NOT IN ('true','false') THEN RAISE EXCEPTION 'STOPPED: change %: paused is true or false', v_i; END IF;
            v_live := s.paused::text;
          ELSE
            RAISE EXCEPTION 'STOPPED: change %: unknown setting %', v_i, left(ch->>'key', 50);
          END IF;
          IF ch->>'old' IS DISTINCT FROM v_live THEN
            RAISE EXCEPTION 'STOPPED: change %: old value of % is "%", the file says "%"', v_i, ch->>'key', v_live, left(ch->>'old', 50);
          END IF;
          IF ch->>'key' = 'round_cap' THEN
            UPDATE research.queue_state SET round_cap = v_new::int WHERE id = 1;
          ELSE
            UPDATE research.queue_state SET paused = v_new::boolean, paused_changed_utc = v_now WHERE id = 1;
            -- rule 7: a pause cancels an open assignment whose slot has not started
            IF v_new = 'true' THEN
              FOR a IN UPDATE research.assignment x SET state = 'cancelled', closed_utc = v_now WHERE x.state = 'open' AND x.slot_utc > v_now RETURNING * LOOP
                INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
                VALUES (v_now, 'qedit', v_name, v_editor, 'assignment:' || a.assignment_id, jsonb_build_object('state', 'open'), jsonb_build_object('state', 'cancelled'));
              END LOOP;
            END IF;
          END IF;
          INSERT INTO research.queue_event (utc, source, ref, editor, target, old_row, new_row)
          VALUES (v_now, 'qedit', v_name, v_editor, 'setting:' || (ch->>'key'), jsonb_build_object('value', v_live), jsonb_build_object('value', v_new));
        ELSE
          RAISE EXCEPTION 'STOPPED: change %: unknown op %', v_i, left(coalesce(ch->>'op', ''), 50);
        END IF;
        v_n := v_n + 1;
      END LOOP;
      UPDATE research.queue_state SET version = version + 1 WHERE id = 1;
      INSERT INTO research.queue_file (drive_file_id, file_name, drive_modified_utc, md5, sha256, outcome, utc) VALUES (v_id, v_name, v_mod, v_md5, v_sha, 'PASS', v_now);
      v_status := 'PASS';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_o := research.writer_outcome(v_state, v_msg);
    v_status := v_o[1]; v_reason := v_o[2];
  END;
  -- the refused file's row: the rollback above let go of the queue lock, so take it again and check the fence again
  -- (contract C8: nothing in part 2 commits after the fence; code review m3)
  IF v_status = 'STOPPED' AND v_reason IS DISTINCT FROM 'fenced' AND v_id ~ '^[A-Za-z0-9_-]{1,200}$' THEN
    BEGIN
      PERFORM research.q_lock();
      INSERT INTO research.queue_file (drive_file_id, file_name, drive_modified_utc, md5, sha256, outcome, reason, utc)
      VALUES (v_id, left(v_name, 300), v_mod, left(v_md5, 64), left(v_sha, 64), 'STOPPED', v_reason, research.q_now());
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      v_o := research.writer_outcome(v_state, v_msg);
      v_status := v_o[1]; v_reason := v_o[2];
    END;
  END IF;
  SELECT * INTO s FROM research.queue_state WHERE id = 1;
  RETURN jsonb_build_object('status', v_status, 'reason', v_reason, 'applied', v_n, 'paused', s.paused);
END $$;

-- ---------- 8. the fence takes the queue lock too and records final_queue_event (contract C8, P4) ----------
CREATE OR REPLACE FUNCTION research.close_writer_fence(p_reason text) RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'close_writer_fence: run it in a read committed transaction'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('research.import'));
  -- 0010: then the queue lock (contract C6 lock order), so no queue change commits after the fence
  PERFORM 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
  IF (SELECT f.closed FROM research.writer_fence f WHERE f.id = 1) THEN RAISE EXCEPTION 'the writer fence is already closed'; END IF;
  UPDATE research.writer_fence SET closed = true, closed_utc = now(), reason = left(p_reason, 500),
         final_write_event = (SELECT max(e.event_id) FROM research.write_event e),
         final_queue_event = (SELECT max(q.event_id) FROM research.queue_event q)
   WHERE id = 1
  RETURNING jsonb_build_object('closed', closed, 'closed_utc', closed_utc, 'final_write_event', final_write_event,
                               'final_queue_event', final_queue_event, 'reason', reason) INTO r;
  RETURN r;
END $$;

-- ---------- 9. owners, grants (nothing for PUBLIC; nyc_writer only the two door functions) ----------
REVOKE ALL ON FUNCTION research.q_now(), research.q_iso(timestamptz), research.story_year(text), research.notes_has_part(text, text),
  research.unit_left(text), research.story_slot_check(), research.story_hold_guard(), research.story_hold_event(), research.q_lock(),
  research.queue_slots(timestamptz, timestamptz), research.unit_counts(text, integer), research.prescreen_candidates(boolean),
  research.round_count(), research.queue_choose(), research.q_paused_at(timestamptz), research.queue_status_text(timestamptz, text),
  research.queue_answer(timestamptz, text, jsonb),
  api.next_assignment(), api.put_queue_edit(text, text, timestamptz, text, text, text) FROM PUBLIC;
REVOKE ALL ON research.queue_state, research.story_window, research.story_unit, research.story_slot, research.assignment,
  research.slot_log, research.prescreen_seen, research.prescreen_skip, research.queue_event, research.queue_file, research.story_hold FROM PUBLIC;
-- nyc_wdoor: only what the door functions and the hook do (no DELETE, no TRUNCATE; story_hold SELECT only, rule O)
GRANT EXECUTE ON FUNCTION research.q_now(), research.q_iso(timestamptz), research.story_year(text), research.notes_has_part(text, text),
  research.unit_left(text), research.q_lock(), research.queue_slots(timestamptz, timestamptz), research.unit_counts(text, integer),
  research.prescreen_candidates(boolean), research.round_count(), research.queue_choose(), research.q_paused_at(timestamptz),
  research.queue_status_text(timestamptz, text) TO nyc_wdoor;
GRANT SELECT, UPDATE ON research.queue_state, research.story_unit, research.assignment TO nyc_wdoor;
GRANT INSERT ON research.assignment TO nyc_wdoor;
GRANT SELECT ON research.story_window, research.story_slot, research.story_hold TO nyc_wdoor;
GRANT SELECT, INSERT ON research.slot_log, research.prescreen_skip, research.queue_event, research.queue_file TO nyc_wdoor;
GRANT SELECT, INSERT, UPDATE ON research.prescreen_seen TO nyc_wdoor;
ALTER FUNCTION research.queue_answer(timestamptz, text, jsonb) OWNER TO nyc_wdoor;
ALTER FUNCTION api.next_assignment() OWNER TO nyc_wdoor;
ALTER FUNCTION api.put_queue_edit(text, text, timestamptz, text, text, text) OWNER TO nyc_wdoor;
GRANT EXECUTE ON FUNCTION api.next_assignment(), api.put_queue_edit(text, text, timestamptz, text, text, text) TO nyc_writer;
-- the schema owner reads the queue state in attended checks (smoke, load, C12)
GRANT EXECUTE ON FUNCTION research.queue_answer(timestamptz, text, jsonb) TO CURRENT_USER;
REVOKE CREATE ON SCHEMA api, research FROM nyc_wdoor;
REVOKE nyc_wdoor FROM CURRENT_USER;

INSERT INTO core.schema_migrations (version, note) VALUES ('0010', 'story queue in the database: queue tables, hold table, hook, alarm, next_assignment, put_queue_edit (plan 47 stage 4 part 2)');
COMMIT;
