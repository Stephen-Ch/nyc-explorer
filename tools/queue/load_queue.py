#!/usr/bin/env python3
"""Load the story queue into the database (plan 47 stage 4 part 2, section 7, with amendment 1 rules A, B, B2, K).

Builds one SQL file from a snapshot of the tracker (STORY_QUEUE, RUNLOG, STORIES and the hold-rule sources) and checks a
database afterwards against the same snapshot. Python 3 standard library only.

  load_queue.py build  --target rehearsal|production --story-queue SQ.json --runlog RL.json --stories ST.json \
                       --slots 19:45,20:45,21:45,22:45,23:45 [--hold-list plan85-rows.md] [--hold-marker "P5 only"] \
                       [--hold-range ST1313-ST1407] [--started-utc ISO] --expect expected.json --out load_queue.sql
  load_queue.py verify --target ... --story-queue SQ.json --runlog RL.json --stories ST.json [hold options] --slots ...
                       --started-utc ISO --db DB.json [--allow-story-drift]

Snapshot files are what the Sheets connector returns: {"values": [[...], ...]} with the header row first. In STORY_QUEUE
the header row's 16th cell is P1, the district round cap.

--expect is required: the counts a fresh agent made separately (amendment K5): units, round_cap, round_base,
prescreen_seen, holds and holds_sha256 (sha256 of the held ids sorted by number, joined with ","). Build also refuses
unless its own counts equal tools/queue/oracle.py's, so a counting difference stops before anything is sent.

The SQL starts with the contract C11 environment guard (db/guard/env_guard.sql with the target filled in), then one
transaction (BEGIN; ... COMMIT;) whose first step checks the environment marker and the role again, so the load cannot
commit on the wrong database even when a client goes on past the guard's error. Run it as the owner of schema research
(or a superuser), after 0010, with a client that stops on the first error (psql: -v ON_ERROR_STOP=1). It refuses unless
the queue is empty and the fence open, and checks its own counts before COMMIT. The queue is left paused (section 7); the
first unpause is a qpause__ file (section 8). Tracker text never holds a dollar-quote tag ($tag$ or $$): build refuses it,
so the file can be staged inside dollar quotes (the Neon staging method of step 2). The text itself goes in single-quoted
literals. The file ends with COMMIT: amendment K7's tracker re-read happens just before the file is sent, and a change
found during verify (B5) needs the attended unload, which this PR does not ship (see the PR notes).

DB.json for verify is the single value returned by db/queue/load_check.sql (the read-only check query).

round_base and the pre-screened set are counted here by this script's own code (v1.12 step 1 and S2); verify compares
them with tools/queue/oracle.py, written separately from the rule texts (draft 11 Q1 (c), amendment B2).
"""
import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
GUARD = os.path.join(REPO, 'db', 'guard', 'env_guard.sql')

SQ_COLS = ['unit_id', 'zone', 'year', 'status', 'runs', 'zero_runs', 'attempts', 'run_id', 'claimed_at_utc',
           'finished_at_utc', 'delights', 'records', 'notes', 'focus', 'before_focus']
UNIT_RE = re.compile(r'^ST-(SQ|N|S|E|W|MN[0-9]{2})-([0-9]{4})$')
STATUSES = ('open', 'partial', 'done', 'stopped', 'wait-paywall', 'wait-places')
STORY_ID_RE = re.compile(r'^ST[0-9]{3,}$')
UTC_RE = re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$')   # whole seconds: q_iso writes them back so
DOLLAR_RE = re.compile(r'\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$')


class LoadError(Exception):
    pass


# ---------- reading the snapshot ----------
def values(path):
    with open(path, encoding='utf-8') as f:
        d = json.load(f)
    v = d['values'] if isinstance(d, dict) else d
    if not v or not isinstance(v, list):
        raise LoadError(f'{path}: no rows')
    return v


def sha256_file(path):
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def cell(row, i):
    return str(row[i]).strip() if i < len(row) and row[i] is not None else ''


def small_int(v, what):
    if not re.fullmatch(r'[0-9]{1,2}', v):
        raise LoadError(f'{what}: "{v}" is not a whole number 0-99 written with digits')
    return int(v)


def read_units(sq_values):
    """STORY_QUEUE: header row (A-O names, P1 = round cap), then every unit row read open-ended (amendment B)."""
    hdr = [str(h).strip() for h in sq_values[0]]
    if hdr[:15] != SQ_COLS:
        raise LoadError(f'STORY_QUEUE header is not {SQ_COLS}: {hdr[:15]}')
    cap = hdr[15] if len(hdr) > 15 else ''
    if not re.fullmatch(r'[0-9]{1,4}', cap):
        raise LoadError(f'STORY_QUEUE P1 (round cap) "{cap}" is not written with the digits 0-9 only')
    units, seen = [], set()
    for n, row in enumerate(sq_values[1:], start=2):
        if not any(cell(row, i) for i in range(16)):
            continue                                            # a blank row is not a unit
        u = {c: cell(row, i) for i, c in enumerate(SQ_COLS)}
        for i, c in enumerate(SQ_COLS):          # free text exactly as the tab holds it (the way back writes it back)
            if c in ('notes', 'focus', 'before_focus'):
                u[c] = str(row[i]) if i < len(row) and row[i] is not None else ''
        if any(cell(row, i) for i in range(15, max(len(row), 16))):
            raise LoadError(f'STORY_QUEUE row {n}: a cell right of column O holds something')
        m = UNIT_RE.match(u['unit_id'])
        if not m:
            raise LoadError(f'STORY_QUEUE row {n}: unit_id "{u["unit_id"]}" is not ST-<zone>-<year>')
        if u['unit_id'] in seen:
            raise LoadError(f'STORY_QUEUE row {n}: unit {u["unit_id"]} twice')
        seen.add(u['unit_id'])
        if u['zone'] != m.group(1) or u['year'] != m.group(2):
            raise LoadError(f'STORY_QUEUE row {n}: zone or year disagree with {u["unit_id"]}')
        if u['status'] == 'claimed':
            raise LoadError(f'STORY_QUEUE row {n}: {u["unit_id"]} is claimed; cutover needs no claimed row (amendment G)')
        if u['status'] not in STATUSES:
            raise LoadError(f'STORY_QUEUE row {n}: status "{u["status"]}" is not one of {STATUSES}')
        for c in ('runs', 'zero_runs', 'attempts'):
            u[c] = small_int(u[c] or '0', f'STORY_QUEUE row {n} {c}')
        for c in ('claimed_at_utc', 'finished_at_utc'):
            if u[c] and not UTC_RE.match(u[c]):
                raise LoadError(f'STORY_QUEUE row {n}: {c} "{u[c]}" is not an ISO UTC time')
        if len(u['notes']) > 2000 or len(u['focus']) > 1000 or len(u['before_focus']) > 4000:
            raise LoadError(f'STORY_QUEUE row {n}: notes, focus or before_focus too long for the table')
        b = re.search(r'(?:^|\|)\s*blocked:([0-9]{1,2})\s*(?:\||$)', u['notes'])
        u['blocked_n'] = int(b.group(1)) if b else 0
        u['sheet_order'] = n
        units.append(u)
    if not units:
        raise LoadError('STORY_QUEUE has no unit rows')
    return units, int(cap)


def runlog_rows(rl_values):
    hdr = [str(h).strip() for h in rl_values[0][:4]]
    if hdr != ['time_utc', 'run_id', 'unit_id', 'note']:
        raise LoadError(f'RUNLOG header A-D is not time_utc, run_id, unit_id, note: {hdr}')
    raw = lambda r, i: str(r[i]) if i < len(r) and r[i] is not None else ''
    # cells as the tab holds them (no trimming): the oracle and the way back read RUNLOG the same way
    return [{'time_utc': raw(r, 0), 'run_id': raw(r, 1), 'unit_id': raw(r, 2), 'note': raw(r, 3)} for r in rl_values[1:]]


def count_round_base(runlog):
    """v1.12 step 1: RUNLOG rows whose unit_id starts ST-MN and whose note starts story-run:."""
    return sum(1 for r in runlog if r['unit_id'].startswith('ST-MN') and r['note'].startswith('story-run:'))


def count_prescreen_done(runlog):
    """v1.12 S2: ids in the done list of end rows whose run_id also has a start row."""
    starts = {r['run_id'] for r in runlog if r['note'].startswith('prescreen-run: start')}
    done = set()
    for r in runlog:
        if r['note'].startswith('prescreen-run: end') and r['run_id'] in starts:
            m = re.match(r'prescreen-run: end done (.*?)(?:\||$)', r['note'])
            if m:
                done.update(re.findall(r'ST\d{3,4}', m.group(1)))
    return sorted(done, key=lambda s: (int(s[2:]), s))


def story_rows(st_values):
    hdr = [str(h).strip() for h in st_values[0]]
    col = {}
    for i, h in enumerate(hdr):
        col.setdefault(h.split(' ')[0], i)
    for need in ('story_id', 'notes', 'added'):
        if need not in col:
            raise LoadError(f'STORIES header lacks {need}')
    out = []
    for r in st_values[1:]:
        sid = cell(r, col['story_id'])
        if sid:
            out.append({'story_id': sid, 'notes': cell(r, col['notes']), 'added': cell(r, col['added'])})
    return out


def hold_ids(stories, hold_list=None, marker=None, ranges=()):
    """The hold rule's sources (memory story-holds.md at cutover; amendment A): a list file, a notes marker, id ranges."""
    ids, src = set(), {}
    if hold_list:
        with open(hold_list, encoding='utf-8') as f:
            txt = f.read()
            got = set(re.findall(r'^(ST\d{3,})\b', txt, re.M))
            every = set(re.findall(r'\bST\d{3,}\b', txt))
            if every - got:
                raise LoadError(f'hold list names ids not at the start of a line (bullet, table or range?): {sorted(every - got)[:5]}')
        ids |= got
        for i in got:
            src.setdefault(i, f'list {os.path.basename(hold_list)}')
    if marker:
        got = {s['story_id'] for s in stories if marker in s['notes']}
        ids |= got
        for i in got:
            src.setdefault(i, f'notes "{marker}"')
    for rg in ranges:
        m = re.fullmatch(r'ST(\d{3,})-ST(\d{3,})', rg)
        if not m or int(m.group(1)) > int(m.group(2)):
            raise LoadError(f'hold range "{rg}" is not ST<a>-ST<b>')
        got = {f'ST{n}' for n in range(int(m.group(1)), int(m.group(2)) + 1)}
        ids |= got
        for i in got:
            src.setdefault(i, f'range {rg}')
    bad = [i for i in ids if not STORY_ID_RE.match(i)]
    if bad:
        raise LoadError(f'hold ids not ST<number>: {bad[:5]}')
    return sorted(ids, key=lambda s: int(s[2:])), src


def parse_slots(text):
    out = []
    for s in text.split(','):
        s = s.strip()
        m = re.fullmatch(r'([0-9]{1,2}):([0-9]{2})', s)
        if not m or int(m.group(2)) > 59:
            raise LoadError(f'slot "{s}" is not H:MM')
        h, mi = int(m.group(1)), int(m.group(2))
        if not (7 * 60 + 15 <= h * 60 + mi <= 23 * 60 + 45):
            raise LoadError(f'slot {s} is outside 7:15am-11:45pm New York')
        out.append(f'{h:02d}:{mi:02d}')
    if not 1 <= len(out) <= 5 or len(set(out)) != len(out):
        raise LoadError('slots: 1 to 5 different times')
    mins = sorted(int(x[:2]) * 60 + int(x[3:]) for x in out)
    if any(b - a < 60 for a, b in zip(mins, mins[1:])):
        raise LoadError('slots must be at least 60 minutes apart')
    return sorted(out)


# ---------- SQL ----------
def lit(v):
    if v is None or v == '':
        return 'NULL'
    s = str(v)
    if '\x00' in s:
        raise LoadError('a value holds a NUL character')
    return "'" + s.replace("'", "''") + "'"


def text_lit(v):
    """NOT NULL text columns: '' stays ''."""
    return "''" if v in (None, '') else lit(v)


def guard_sql(target):
    if target not in ('production', 'rehearsal'):
        raise LoadError('target must be production or rehearsal')
    with open(GUARD, encoding='utf-8') as f:
        return f.read().replace('__TARGET__', target)


def plan_load(a):
    sq_v, rl_v, st_v = values(a.story_queue), values(a.runlog), values(a.stories)
    units, cap = read_units(sq_v)
    runlog = runlog_rows(rl_v)
    stories = story_rows(st_v)
    holds, hold_src = hold_ids(stories, a.hold_list, a.hold_marker, a.hold_range or [])
    for u in units:
        for c in ('notes', 'focus', 'before_focus', 'run_id'):
            if DOLLAR_RE.search(u[c]):
                raise LoadError(f'{u["unit_id"]} {c} holds a dollar-quote tag; fix the cell first')
    starts = {r['run_id'] for r in runlog if r['note'].startswith('prescreen-run: start')}
    ends = {r['run_id'] for r in runlog if r['note'].startswith('prescreen-run: end')}
    if starts - ends:
        raise LoadError(f'RUNLOG prescreen start rows without an end row (a run still going?): {sorted(starts - ends)[:5]}')
    known = {s['story_id'] for s in stories}
    missing = [h for h in holds if h not in known]
    p = {
        'units': units, 'round_cap': cap, 'round_base': count_round_base(runlog),
        'prescreen_done': count_prescreen_done(runlog), 'holds': holds, 'hold_src': hold_src,
        'holds_not_in_stories': missing, 'stories': stories, 'runlog': runlog,
        'inputs': {k: {'path': os.path.basename(getattr(a, k)), 'sha256': sha256_file(getattr(a, k))}
                   for k in ('story_queue', 'runlog', 'stories')},
    }
    sys.path.insert(0, HERE)
    import oracle
    if oracle.round_count(runlog) != p['round_base'] or oracle.prescreen_done(runlog) != p['prescreen_done']:
        raise LoadError(f'this script and the oracle count RUNLOG differently: round_base {p["round_base"]} vs '
                        f'{oracle.round_count(runlog)}, pre-screened {len(p["prescreen_done"])} vs {len(oracle.prescreen_done(runlog))}')
    p['holds_sha256'] = hashlib.sha256(','.join(holds).encode('utf-8')).hexdigest()
    if a.hold_list:
        p['inputs']['hold_list'] = {'path': os.path.basename(a.hold_list), 'sha256': sha256_file(a.hold_list)}
    return p


def build_sql(p, target, slots, started_utc, editor):
    n_units, n_seen, n_holds = len(p['units']), len(p['prescreen_done']), len(p['holds'])
    L = ['-- load_queue.sql (plan 47 stage 4 part 2 section 7; amendment 1 A, B, B2, K). Built by tools/queue/load_queue.py.',
         f'-- target {target}; inputs: ' + '; '.join(f"{k} {v['path']} sha256 {v['sha256']}" for k, v in p['inputs'].items()),
         f'-- units {n_units}, round_cap {p["round_cap"]}, round_base {p["round_base"]}, prescreen_seen {n_seen}, '
         f'holds {n_holds}, slots {",".join(slots)}',
         '-- C11 environment guard first (db/guard/env_guard.sql)', "SET client_encoding = 'UTF8';", guard_sql(target).rstrip(), '',
         'BEGIN;', 'SET LOCAL standard_conforming_strings = on;',
         # the queue must be exactly as 0010 left it
         f"""DO $$BEGIN
  -- the guard again, inside the transaction: nothing commits on the wrong database even if a client ignores its error
  IF to_regprocedure('research.env_now()') IS NULL OR coalesce(research.env_now(), 'unmarked') <> '{target}' THEN
    RAISE EXCEPTION 'load: this database is not {target}; nothing loaded';
  END IF;
  IF NOT (SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = current_user)
     AND (SELECT n.nspowner FROM pg_namespace n WHERE n.nspname = 'research') <> (SELECT r.oid FROM pg_roles r WHERE r.rolname = current_user) THEN
    RAISE EXCEPTION 'load: run as the owner of schema research';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.schema_migrations WHERE version = '0010') THEN RAISE EXCEPTION 'load: 0010 not applied'; END IF;
  -- the queue lock first (as research.q_lock()), so the fence cannot close between these checks and the writes
  PERFORM 1 FROM research.queue_state WHERE id = 1 FOR UPDATE;
  IF EXISTS (SELECT 1 FROM research.story_unit) OR EXISTS (SELECT 1 FROM research.assignment) OR EXISTS (SELECT 1 FROM research.story_slot)
     OR EXISTS (SELECT 1 FROM research.prescreen_seen) OR EXISTS (SELECT 1 FROM research.story_hold) OR EXISTS (SELECT 1 FROM research.queue_event)
     OR EXISTS (SELECT 1 FROM research.slot_log) THEN
    RAISE EXCEPTION 'load: the queue is not empty; nothing loaded';
  END IF;
  IF research.fence_closed() THEN RAISE EXCEPTION 'load: the writer fence is closed'; END IF;
END$$;""",
         f"SELECT set_config('nyc.queue_source', 'load', true), set_config('nyc.queue_editor', {lit(editor)}, true);",
         f"UPDATE research.queue_state SET paused = true, paused_changed_utc = now(), round_cap = {p['round_cap']}, "
         f"round_base = {p['round_base']}, started_utc = {lit(started_utc) + '::timestamptz' if started_utc else 'now()'}, "
         "version = version + 1 WHERE id = 1;"]
    for u in p['units']:
        L.append('INSERT INTO research.story_unit (unit_id, zone, year, sheet_order, status, runs, zero_runs, attempts, blocked_n, '
                 'notes, focus, before_focus, last_run_id, last_start_utc, last_end_utc) VALUES ('
                 f"{lit(u['unit_id'])}, {lit(u['zone'])}, {int(u['year'])}, {u['sheet_order']}, {lit(u['status'])}, "
                 f"{u['runs']}, {u['zero_runs']}, {u['attempts']}, {u['blocked_n']}, {text_lit(u['notes'])}, "
                 f"{text_lit(u['focus'])}, {text_lit(u['before_focus'])}, {lit(u['run_id'])}, "
                 f"{lit(u['claimed_at_utc'])}::timestamptz, {lit(u['finished_at_utc'])}::timestamptz);")
    L.append("INSERT INTO research.queue_event (source, ref, editor, target, old_row, new_row) "
             "SELECT 'load', 'load_queue', current_setting('nyc.queue_editor'), 'unit:' || u.unit_id, NULL, to_jsonb(u) "
             "FROM research.story_unit u ORDER BY u.sheet_order;")
    for s in slots:
        L.append(f"INSERT INTO research.story_slot (local_time) VALUES ('{s}'::time);")
    for i in p['prescreen_done']:
        L.append(f"INSERT INTO research.prescreen_seen (story_id, done_utc, assignment_id) VALUES ({lit(i)}, now(), 'before-cutover');")
    for i in p['holds']:
        L.append(f"INSERT INTO research.story_hold (story_id, reason, source) VALUES ({lit(i)}, 'plan 85 hold', "
                 f"{lit(p['hold_src'][i])});")
    L.append("INSERT INTO research.queue_event (source, ref, editor, target, old_row, new_row) "
             "SELECT 'load', 'load_queue', current_setting('nyc.queue_editor'), 'load', NULL, "
             "jsonb_build_object('round_cap', s.round_cap, 'round_base', s.round_base, 'paused', s.paused, "
             "'started_utc', s.started_utc, 'prescreen_seen', (SELECT count(*) FROM research.prescreen_seen), "
             "'slots', (SELECT jsonb_agg(to_char(local_time, 'HH24:MI') ORDER BY local_time) FROM research.story_slot)) "
             "FROM research.queue_state s WHERE s.id = 1;")
    # own counts before COMMIT: any difference rolls the whole load back
    L.append(f"""DO $$BEGIN
  IF (SELECT count(*) FROM research.story_unit) <> {n_units} THEN RAISE EXCEPTION 'load check: unit count'; END IF;
  IF (SELECT count(*) FROM research.prescreen_seen) <> {n_seen} THEN RAISE EXCEPTION 'load check: prescreen_seen count'; END IF;
  IF (SELECT count(*) FROM research.story_hold) <> {n_holds} THEN RAISE EXCEPTION 'load check: hold count'; END IF;
  IF (SELECT count(*) FROM research.story_slot) <> {len(slots)} THEN RAISE EXCEPTION 'load check: slot count'; END IF;
  IF NOT (SELECT paused AND round_cap = {p['round_cap']} AND round_base = {p['round_base']} FROM research.queue_state WHERE id = 1) THEN
    RAISE EXCEPTION 'load check: queue_state';
  END IF;
  IF (SELECT count(*) FROM research.queue_event WHERE source = 'load') <> {n_units + n_holds + 1} THEN RAISE EXCEPTION 'load check: load events'; END IF;
END$$;""")
    L += ['COMMIT;', '']
    return '\n'.join(L)


# ---------- verify (read-only, after the load) ----------
EXPECT_KEYS = ('units', 'round_cap', 'round_base', 'prescreen_seen', 'holds', 'holds_sha256')
VERIFY_KEYS = ('env', 'units', 'state', 'prescreen_seen', 'holds', 'slots', 'candidates_all', 'candidates_free', 'choose', 'stories',
               'assignments', 'slot_log', 'load_events')


def verify(p, db, slots, target, started_utc=None, allow_story_drift=False):
    """Compare the database's check JSON (db/queue/load_check.sql) with the snapshot and the oracle.
    Returns (problems, notes). Every key of the check JSON is required: a missing key is a problem, never a skip."""
    sys.path.insert(0, HERE)
    import oracle  # written separately from the rule texts
    bad, notes = [], []
    missing = [k for k in VERIFY_KEYS if k not in db]
    if missing:
        return [f'check JSON lacks {missing}: run db/queue/load_check.sql as it is'], notes
    if db.get('env') != target:
        bad.append(f'the check JSON is from {db.get("env")!r}, not {target}')
    for k, want in (('assignments', 0), ('slot_log', 0), ('load_events', len(p['units']) + len(p['holds']) + 1)):
        if db.get(k) != want:
            bad.append(f'{k}: database {db.get(k)}, expected {want}')
    du = db['units']
    if len(du) != len(p['units']):
        bad.append(f'units: database {len(du)}, snapshot {len(p["units"])}')
    for s, d in zip(p['units'], du):
        exp = {'unit_id': s['unit_id'], 'zone': s['zone'], 'year': int(s['year']), 'sheet_order': s['sheet_order'],
               'status': s['status'], 'runs': s['runs'], 'zero_runs': s['zero_runs'], 'attempts': s['attempts'],
               'blocked_n': s['blocked_n'], 'notes': s['notes'], 'focus': s['focus'], 'before_focus': s['before_focus'],
               'last_run_id': s['run_id'] or None, 'last_start_utc': s['claimed_at_utc'] or None,
               'last_end_utc': s['finished_at_utc'] or None}
        for k, v in exp.items():
            if d.get(k) != v:
                bad.append(f'{s["unit_id"]} {k}: database {d.get(k)!r}, snapshot {v!r}')
        # section 7: live counts against the tab's K:L (the tab's own copy may lag: listed, not refused)
        for k in ('delights', 'records'):
            if k in d and str(d[k]) != (s[k] or '0'):
                notes.append(f'{s["unit_id"]} {k}: live {d[k]}, tab {s[k] or "0"}')
    st = db['state'] or {}
    orc_base = oracle.round_count(p['runlog'])
    if st.get('round_base') != p['round_base'] or p['round_base'] != orc_base:
        bad.append(f'round_base: database {st.get("round_base")}, script {p["round_base"]}, oracle {orc_base}')
    if st.get('round_cap') != p['round_cap']:
        bad.append(f'round_cap: database {st.get("round_cap")}, snapshot {p["round_cap"]}')
    if st.get('paused') is not True:
        bad.append('queue is not paused')
    if started_utc and st.get('started_utc') != started_utc:
        bad.append(f'started_utc: database {st.get("started_utc")}, expected {started_utc}')
    orc_done = oracle.prescreen_done(p['runlog'])
    seen = db['prescreen_seen']
    if any(x.get('assignment_id') != 'before-cutover' or not x.get('done') for x in seen):
        bad.append('prescreen_seen holds rows that are not finished before-cutover rows')
    seen_ids = sorted((x['story_id'] for x in seen), key=lambda s: (oracle.story_num(s), s))
    if seen_ids != orc_done or orc_done != p['prescreen_done']:
        bad.append(f'prescreen_seen: database {len(seen_ids)}, script {len(p["prescreen_done"])}, oracle {len(orc_done)}')
    if sorted(db['holds']) != sorted(p['holds']):
        bad.append(f'holds: database {len(db["holds"])}, expected {len(p["holds"])}')
    if db['slots'] != slots:
        bad.append(f'slots: database {db["slots"]}, expected {slots}')
    # amendment B2 and P: the candidate query, with and without holds, against the oracle's S2 set (no skips at load).
    # The database sends every live STORIES row, unfiltered, so the two decide "pending" each on their own.
    st_rows = db['stories']
    orc_all = oracle.prescreen_candidates(st_rows, done=orc_done)
    orc_free = oracle.prescreen_candidates(st_rows, done=orc_done, holds=p['holds'])
    for key, want in (('candidates_all', orc_all), ('candidates_free', orc_free)):
        if db[key] != want:
            extra, lost = sorted(set(db[key]) - set(want)), sorted(set(want) - set(db[key]))
            bad.append(f'{key}: database {len(db[key])}, oracle {len(want)}; only database {extra[:8]}, only oracle {lost[:8]}'
                       + ('; same ids, other order' if not extra and not lost else ''))
    snap = {x['story_id']: x['notes'] for x in p['stories']}
    live = {x['story_id']: str(x.get('notes') or '').strip() for x in st_rows}
    if snap != live:
        diff = sorted(set(snap) ^ set(live)) + sorted(k for k in set(snap) & set(live) if snap[k] != live[k])
        msg = f'live STORIES differ from the snapshot at {len(diff)} ids, first {diff[:8]}'
        # under the cutover freeze (K3/B5) STORIES cannot change before verify: a difference is a failure. The step 4
        # rehearsal loads production's snapshot into a copy whose STORIES may lag (amendment E): there it is listed.
        (notes if allow_story_drift else bad).append(msg + (' (allowed: --allow-story-drift)' if allow_story_drift else ''))
    lost = sorted(set(p['holds']) - set(live))
    if lost:
        bad.append(f'held ids not among the live STORIES rows: {lost[:8]} ({len(lost)})')
    held_pending = sorted(i for i in p['holds'] if i in live and 'pending hand-read' in oracle.notes_parts(live[i]) and i not in orc_done)
    if not set(held_pending) <= set(db['candidates_all']):
        bad.append(f'amendment P: held pending ids missing from the no-hold candidate list: {sorted(set(held_pending) - set(db["candidates_all"]))[:8]}')
    if set(held_pending) & set(db['candidates_free']):
        bad.append(f'held ids in the candidate list: {sorted(set(held_pending) & set(db["candidates_free"]))[:8]}')
    # the next pick, by the oracle's step 1 on the loaded units, against the database's chooser
    ochoice = oracle.choose({'units': [{'unit_id': u['unit_id'], 'status': u['status']} for u in p['units']],
                             'round_count': orc_base, 'round_cap': p['round_cap'], 'stories': st_rows,
                             'prescreen_done': orc_done, 'prescreen_skips': {}, 'holds': p['holds']})
    keys = ('kind', 'unit_id', 'prescreen_ids', 'district_pick', 'reason')
    if any(ochoice.get(k) != db['choose'].get(k) for k in keys):
        bad.append(f'next pick: database {json.dumps({k: db["choose"].get(k) for k in keys})}, '
                   f'oracle {json.dumps({k: ochoice.get(k) for k in keys})}')
    return bad, notes


def expected_summary(p, slots):
    return {'units': len(p['units']), 'round_cap': p['round_cap'], 'round_base': p['round_base'],
            'prescreen_seen': len(p['prescreen_done']), 'holds': len(p['holds']), 'holds_sha256': p['holds_sha256'],
            'holds_not_in_stories': p['holds_not_in_stories'],
            'slots': slots, 'status_counts': {s: sum(1 for u in p['units'] if u['status'] == s) for s in STATUSES},
            'inputs': p['inputs']}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('command', choices=['build', 'verify'])
    ap.add_argument('--target', choices=['production', 'rehearsal'])
    ap.add_argument('--story-queue', required=True)
    ap.add_argument('--runlog', required=True)
    ap.add_argument('--stories', required=True)
    ap.add_argument('--hold-list')
    ap.add_argument('--hold-marker')
    ap.add_argument('--hold-range', action='append')
    ap.add_argument('--slots')
    ap.add_argument('--started-utc')
    ap.add_argument('--expect', help='JSON of counts a fresh agent made separately (amendment K5); any difference refuses')
    ap.add_argument('--out')
    ap.add_argument('--db')
    ap.add_argument('--allow-story-drift', action='store_true',
                    help='verify only: list (not fail) live STORIES that differ from the snapshot; step 4 rehearsal only')
    a = ap.parse_args(argv)
    try:
        p = plan_load(a)
        slots = parse_slots(a.slots) if a.slots else None
        if a.command == 'build':
            if not a.target or not slots or not a.out:
                raise LoadError('build needs --target, --slots and --out')
            if a.started_utc and not UTC_RE.match(a.started_utc):
                raise LoadError('--started-utc is not an ISO UTC time')
            if p['holds_not_in_stories']:
                raise LoadError(f'hold ids missing from STORIES: {p["holds_not_in_stories"][:10]}')
            summ = expected_summary(p, slots)
            if not a.expect:
                raise LoadError('build needs --expect (the separate recount, amendment K5)')
            with open(a.expect, encoding='utf-8') as f:
                exp = json.load(f)
            need = [k for k in EXPECT_KEYS if k not in exp]
            if need:
                raise LoadError(f'--expect lacks {need}')
            diff = {k: (summ.get(k), v) for k, v in exp.items() if summ.get(k) != v}
            if diff:
                raise LoadError(f'counts differ from --expect: {json.dumps(diff)}')
            editor = 'load_queue.py ' + sha256_file(__file__)[:12]
            sql = build_sql(p, a.target, slots, a.started_utc, editor)
            try:
                data = sql.encode('utf-8')
            except UnicodeEncodeError as e:
                raise LoadError(f'the snapshot holds text that is not valid Unicode: {e}')
            with open(a.out, 'wb') as f:
                f.write(data)
            summ['sql_sha256'] = hashlib.sha256(sql.encode('utf-8')).hexdigest()
            print(json.dumps(summ, indent=1))
        else:
            if not a.db or not slots or not a.target or not a.started_utc:
                raise LoadError('verify needs --target, --db, --slots and --started-utc')
            try:
                with open(a.db, encoding='utf-8') as f:
                    db = json.load(f)
                bad, notes = verify(p, db, slots, a.target, a.started_utc, a.allow_story_drift)
            except (ValueError, KeyError, TypeError, AttributeError) as e:
                raise LoadError(f'the check JSON is not what db/queue/load_check.sql returns: {type(e).__name__} {e}')
            print(json.dumps({'pass': not bad, 'problems': bad, 'notes': notes}, indent=1))
            return 0 if not bad else 1
    except LoadError as e:
        print(f'load_queue: STOPPED: {e}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
