-- Read-only check after the queue load (plan 47 stage 4 part 2 section 7; amendment 1 B, B2, P). Returns one JSON value
-- that tools/queue/load_queue.py verify compares with the tracker snapshot and with tools/queue/oracle.py.
-- No writes: safe on either environment. stories = every live STORIES row, unfiltered, so the oracle decides on its own
-- which rows are pending hand-read; delights and records are the live counts (section 7: listed against the tab's K:L).
SELECT jsonb_build_object(
  'env', research.env_now(),
  'assignments', (SELECT count(*) FROM research.assignment),
  'slot_log', (SELECT count(*) FROM research.slot_log),
  'load_events', (SELECT count(*) FROM research.queue_event e WHERE e.source = 'load'),
  'units', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'unit_id', u.unit_id, 'zone', u.zone, 'year', u.year, 'sheet_order', u.sheet_order, 'status', u.status,
      'runs', u.runs, 'zero_runs', u.zero_runs, 'attempts', u.attempts, 'blocked_n', u.blocked_n, 'notes', u.notes,
      'focus', u.focus, 'before_focus', u.before_focus, 'last_run_id', u.last_run_id,
      'last_start_utc', research.q_iso(u.last_start_utc), 'last_end_utc', research.q_iso(u.last_end_utc),
      'delights', c.delights, 'records', c.records) ORDER BY u.sheet_order)
    FROM research.story_unit u CROSS JOIN LATERAL research.unit_counts(u.zone, u.year) c), '[]'::jsonb),
  'state', (SELECT jsonb_build_object('round_cap', s.round_cap, 'round_base', s.round_base, 'paused', s.paused,
      'started_utc', research.q_iso(s.started_utc)) FROM research.queue_state s WHERE s.id = 1),
  'prescreen_seen', coalesce((SELECT jsonb_agg(jsonb_build_object('story_id', p.story_id, 'assignment_id', p.assignment_id,
      'done', p.done_utc IS NOT NULL) ORDER BY p.story_id) FROM research.prescreen_seen p), '[]'::jsonb),
  'holds', coalesce((SELECT jsonb_agg(h.story_id ORDER BY h.story_id) FROM research.story_hold h), '[]'::jsonb),
  'slots', coalesce((SELECT jsonb_agg(to_char(t.local_time, 'HH24:MI') ORDER BY t.local_time) FROM research.story_slot t), '[]'::jsonb),
  'candidates_all', coalesce((SELECT jsonb_agg(c.story_id ORDER BY c.n) FROM research.prescreen_candidates(false) WITH ORDINALITY c(story_id, added, held, n)), '[]'::jsonb),
  'candidates_free', coalesce((SELECT jsonb_agg(c.story_id ORDER BY c.n) FROM research.prescreen_candidates(true) WITH ORDINALITY c(story_id, added, held, n)), '[]'::jsonb),
  'choose', research.queue_choose(),
  'stories', coalesce((SELECT jsonb_agg(jsonb_build_object('story_id', l.row_key, 'notes', l.row->>'notes', 'added', coalesce(l.row->>'added', '')))
    FROM research.live_story_rows l WHERE l.tab = 'STORIES'), '[]'::jsonb)
) AS load_check;
