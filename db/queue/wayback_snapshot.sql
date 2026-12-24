-- Read-only queue snapshot for the way back (plan 47 stage 4 part 2 section 11 step 3; contract C12 step 8). Run after the
-- fence closed. Returns one JSON value; tools/queue/wayback_queue.py turns it into the STORY_QUEUE rows writeQueueTab
-- writes, and checks the written tab with the real v1.12 rules (tools/queue/oracle.py). No writes: safe on either side.
SELECT jsonb_build_object(
  'fence', (SELECT jsonb_build_object('closed', f.closed, 'closed_utc', research.q_iso(f.closed_utc),
      'final_queue_event', f.final_queue_event) FROM research.writer_fence f WHERE f.id = 1),
  'max_queue_event', (SELECT max(e.event_id) FROM research.queue_event e),
  'env', research.env_now(),
  'state', (SELECT jsonb_build_object('round_cap', s.round_cap, 'round_base', s.round_base, 'paused', s.paused)
            FROM research.queue_state s WHERE s.id = 1),
  'round_count', research.round_count(),
  'units', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'unit_id', u.unit_id, 'zone', u.zone, 'year', u.year, 'sheet_order', u.sheet_order, 'status', u.status,
      'runs', u.runs, 'zero_runs', u.zero_runs, 'attempts', u.attempts, 'blocked_n', u.blocked_n, 'notes', u.notes,
      'focus', u.focus, 'before_focus', u.before_focus, 'last_run_id', u.last_run_id,
      'last_start_utc', research.q_iso(u.last_start_utc), 'last_end_utc', research.q_iso(u.last_end_utc),
      'delights', c.delights, 'records', c.records) ORDER BY u.sheet_order)
    FROM research.story_unit u CROSS JOIN LATERAL research.unit_counts(u.zone, u.year) c), '[]'::jsonb),
  'choose', research.queue_choose(),
  'candidates_free', coalesce((SELECT jsonb_agg(c.story_id ORDER BY c.n)
    FROM research.prescreen_candidates(true) WITH ORDINALITY c(story_id, added, held, n)), '[]'::jsonb),
  'prescreen_done', coalesce((SELECT jsonb_agg(p.story_id ORDER BY p.story_id) FROM research.prescreen_seen p WHERE p.done_utc IS NOT NULL), '[]'::jsonb),
  'finished_by_skips', coalesce((SELECT jsonb_agg(k.story_id ORDER BY k.story_id) FROM (
      SELECT s.story_id FROM research.prescreen_skip s JOIN research.prescreen_seen p USING (story_id)
       WHERE p.done_utc IS NULL GROUP BY s.story_id HAVING count(DISTINCT s.evening_date) >= 2) k), '[]'::jsonb),
  'holds', coalesce((SELECT jsonb_agg(h.story_id ORDER BY h.story_id) FROM research.story_hold h), '[]'::jsonb),
  'open_assignments', coalesce((SELECT jsonb_agg(a.assignment_id ORDER BY a.assignment_num) FROM research.assignment a WHERE a.state = 'open'), '[]'::jsonb)
) AS wayback_snapshot;
