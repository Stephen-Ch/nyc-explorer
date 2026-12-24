-- Read-only check after the queue load (plan 47 stage 4 part 2 section 7; amendment 1 B, B2, P). Returns one JSON value
-- that tools/queue/load_queue.py verify compares with the tracker snapshot and with tools/queue/oracle.py.
-- No writes: safe on either environment. stories = the live STORIES rows whose notes hold "pending hand-read" (the only
-- rows the prescreen candidate rule can pick), so the oracle reads exactly what the database reads.
SELECT jsonb_build_object(
  'units', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'unit_id', u.unit_id, 'zone', u.zone, 'year', u.year, 'sheet_order', u.sheet_order, 'status', u.status,
      'runs', u.runs, 'zero_runs', u.zero_runs, 'attempts', u.attempts, 'blocked_n', u.blocked_n, 'notes', u.notes,
      'focus', u.focus, 'before_focus', u.before_focus, 'last_run_id', u.last_run_id,
      'last_start_utc', research.q_iso(u.last_start_utc), 'last_end_utc', research.q_iso(u.last_end_utc)) ORDER BY u.sheet_order)
    FROM research.story_unit u), '[]'::jsonb),
  'state', (SELECT jsonb_build_object('round_cap', s.round_cap, 'round_base', s.round_base, 'paused', s.paused,
      'started_utc', research.q_iso(s.started_utc)) FROM research.queue_state s WHERE s.id = 1),
  'prescreen_seen', coalesce((SELECT jsonb_agg(p.story_id ORDER BY p.story_id) FROM research.prescreen_seen p
                              WHERE p.done_utc IS NOT NULL AND p.assignment_id = 'before-cutover'), '[]'::jsonb),
  'holds', coalesce((SELECT jsonb_agg(h.story_id ORDER BY h.story_id) FROM research.story_hold h), '[]'::jsonb),
  'slots', coalesce((SELECT jsonb_agg(to_char(t.local_time, 'HH24:MI') ORDER BY t.local_time) FROM research.story_slot t), '[]'::jsonb),
  'candidates_all', coalesce((SELECT jsonb_agg(c.story_id ORDER BY c.n) FROM research.prescreen_candidates(false) WITH ORDINALITY c(story_id, added, held, n)), '[]'::jsonb),
  'candidates_free', coalesce((SELECT jsonb_agg(c.story_id ORDER BY c.n) FROM research.prescreen_candidates(true) WITH ORDINALITY c(story_id, added, held, n)), '[]'::jsonb),
  'choose', research.queue_choose(),
  'stories', coalesce((SELECT jsonb_agg(jsonb_build_object('story_id', l.row_key, 'notes', l.row->>'notes', 'added', coalesce(l.row->>'added', '')))
    FROM research.live_story_rows l WHERE l.tab = 'STORIES' AND research.notes_has_part(l.row->>'notes', 'pending hand-read')), '[]'::jsonb)
) AS load_check;
