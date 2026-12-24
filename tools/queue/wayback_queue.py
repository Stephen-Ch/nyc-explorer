#!/usr/bin/env python3
"""The queue's way back (plan 47 stage 4 part 2 section 11 steps 3-4; contract C12 step 8). Python 3 standard library only.

  wayback_queue.py rows  --target production|rehearsal --snapshot SNAP.json --out STORY_QUEUE.json
      SNAP.json is the single value db/queue/wayback_snapshot.sql returns, read after the fence closed. Writes the
      STORY_QUEUE values (header row with P1 = round_cap, then one row per unit in sheet order: A-G and M-O from the
      database, H-J from the unit's last run, K:L = live counts) and prints their sha256: the file writeQueueTab writes.
      Refuses while the fence is open, when a queue change committed after the fence, or when the snapshot's
      environment marker is not --target. The file carries env, final_queue_event and the rows' sha256, so
      writeQueueTab can check the environment and the file before it writes.

  wayback_queue.py check --target ... --snapshot SNAP.json --tab TAB.json --runlog RUNLOG.json --stories STORIES.json --rows ROWS.json
      TAB.json is STORY_QUEUE read back after the write, RUNLOG and STORIES the tabs after part 1's rebuild. The real
      v1.12 step 1 and S2 rules (tools/queue/oracle.py, written separately from the rule texts) run on them and must give
      the database's round count, next unit and pre-screened set (section 11 step 4). The read-back must equal the
      written file (--rows) cell for cell. Prints {pass, problems, notes}; exit 1 on any problem.

v1.12 has no hold rule and no skip rule. The check gives the oracle the database's holds, so the sets compare like for
like; amendment 1 N keeps both story tasks off after any way back until Stephen's separate yes. Ids the database
finished by skips (rule 6) are named in notes, not counted as differences: v1.12 may offer them again (section 11 step 4).
"""
import argparse
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import oracle  # noqa: E402  (written separately from the rule texts)

SQ_COLS = ['unit_id', 'zone', 'year', 'status', 'runs', 'zero_runs', 'attempts', 'run_id', 'claimed_at_utc',
           'finished_at_utc', 'delights', 'records', 'notes', 'focus', 'before_focus']


class WaybackError(Exception):
    pass


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def values(obj):
    v = obj['values'] if isinstance(obj, dict) else obj
    if not isinstance(v, list) or not v:
        raise WaybackError('no rows')
    return v


def fenced(snap, target):
    allowed = ('production', 'rehearsal') + (('local',) if os.environ.get('NYC_QUEUE_TESTS') == '1' else ())
    if target not in allowed:
        raise WaybackError('target must be production or rehearsal')
    if snap.get('env') != target:
        raise WaybackError(f'the snapshot is from {snap.get("env")!r}, the target is {target}')
    f = snap.get('fence') or {}
    if f.get('closed') is not True:
        raise WaybackError('the writer fence is open: close it first (section 11 step 2)')
    if snap.get('max_queue_event') != f.get('final_queue_event'):
        raise WaybackError(f'queue events after the fence: final_queue_event {f.get("final_queue_event")}, '
                           f'latest {snap.get("max_queue_event")}')


def tab_rows(snap, target):
    fenced(snap, target)
    st = snap['state']
    out = [SQ_COLS + [str(st['round_cap'])]]
    for u in snap['units']:
        out.append([u['unit_id'], u['zone'], str(u['year']), u['status'], str(u['runs']), str(u['zero_runs']),
                    str(u['attempts']), u.get('last_run_id') or '', u.get('last_start_utc') or '', u.get('last_end_utc') or '',
                    str(u['delights']), str(u['records']), u['notes'], u['focus'], u['before_focus']])
    return out


def sha(rows):
    return hashlib.sha256(json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def runlog_dicts(v):
    hdr = [str(h).strip() for h in v[0][:4]]
    if hdr != ['time_utc', 'run_id', 'unit_id', 'note']:
        raise WaybackError(f'RUNLOG header A-D is not time_utc, run_id, unit_id, note: {hdr}')
    return [{'time_utc': str(r[0]) if r else '', 'run_id': str(r[1]) if len(r) > 1 else '',
             'unit_id': str(r[2]) if len(r) > 2 else '', 'note': str(r[3]) if len(r) > 3 else ''} for r in v[1:]]


def story_dicts(v):
    hdr = [str(h).strip().split(' ')[0] for h in v[0]]
    ix = {h: i for i, h in reversed(list(enumerate(hdr)))}
    for need in ('story_id', 'notes', 'added'):
        if need not in ix:
            raise WaybackError(f'STORIES header lacks {need}')
    cell = lambda r, k: str(r[ix[k]]) if ix[k] < len(r) and r[ix[k]] is not None else ''
    return [{'story_id': cell(r, 'story_id'), 'notes': cell(r, 'notes'), 'added': cell(r, 'added')} for r in v[1:] if cell(r, 'story_id')]


def check(snap, tab, runlog, stories, rows, target):
    bad, notes = [], []
    fenced(snap, target)
    if rows != tab_rows(snap, target):
        bad.append('the written rows are not the rows this snapshot makes')
    width = max([16] + [len(r) for r in tab] + [len(r) for r in rows])     # anything right of P counts too
    pad = lambda r: [str(c) for c in r] + [''] * (width - len(r))
    diff = [(i + 1, j + 1) for i in range(max(len(tab), len(rows)))
            for j in range(width)
            if (pad(tab[i]) if i < len(tab) else [None] * width)[j] != (pad(rows[i]) if i < len(rows) else [None] * width)[j]]
    if diff:
        bad.append(f'read-back differs from the written file at {len(diff)} cells; first (row, column) {diff[:5]}')
    p1 = tab[0][15] if len(tab[0]) > 15 else None
    skips = set(snap.get('finished_by_skips') or [])
    res = oracle.next_unit_from_tab(tab, runlog, stories, p1, holds=snap.get('holds') or [])
    if res.get('error'):
        bad.append(f'oracle stopped on the written tab: {res["error"]}')
        return bad, notes
    if res['round_count'] != snap['round_count']:
        bad.append(f'round count: v1.12 on RUNLOG {res["round_count"]}, database {snap["round_count"]}')
    # v1.12 S2 on RUNLOG must see every prescreen the database finished as done
    missing = sorted(set(snap.get('prescreen_done') or []) - set(res['prescreen_done']), key=lambda s: (oracle.story_num(s), s))
    if missing:
        bad.append(f'pre-screened ids the database has as done but RUNLOG does not: {missing[:10]} ({len(missing)})')
    pset = [i for i in res['prescreen_set'] if i not in skips]
    if pset != (snap.get('candidates_free') or []):
        bad.append(f'pre-screen set: v1.12 {len(pset)} {pset[:9]}..., database {len(snap.get("candidates_free") or [])} '
                   f'{(snap.get("candidates_free") or [])[:9]}...')
    if skips:
        notes.append(f'finished by skips in the database; v1.12 may offer them again: {sorted(skips)}')
    o, d = res['next'] or {}, snap['choose']
    if o.get('kind') == 'prescreen' and skips:
        o = dict(o, prescreen_ids=pset[:oracle.MAX_PRESCREEN])
    keys = ('kind', 'unit_id', 'prescreen_ids', 'district_pick', 'reason')
    if any(o.get(k) != d.get(k) for k in keys):
        bad.append(f'next: v1.12 {json.dumps({k: o.get(k) for k in keys})}, database {json.dumps({k: d.get(k) for k in keys})}')
    if snap.get('open_assignments'):
        notes.append(f'open at the fence (their results are late files, listed, not applied): {snap["open_assignments"]}')
    if snap.get('holds'):
        notes.append(f'{len(snap["holds"])} held ids: both story tasks stay off until Stephen says yes (amendment 1 N)')
    return bad, notes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('command', choices=['rows', 'check'])
    ap.add_argument('--target', required=True)
    ap.add_argument('--snapshot', required=True)
    ap.add_argument('--out')
    ap.add_argument('--tab')
    ap.add_argument('--runlog')
    ap.add_argument('--stories')
    ap.add_argument('--rows')
    a = ap.parse_args(argv)
    try:
        snap = load(a.snapshot)
        if a.command == 'rows':
            if not a.out:
                raise WaybackError('rows needs --out')
            rows = tab_rows(snap, a.target)
            with open(a.out, 'w', encoding='utf-8') as f:
                json.dump({'range': 'STORY_QUEUE!A1:P', 'env': snap['env'], 'final_queue_event': snap['fence']['final_queue_event'],
                           'sha256': sha(rows), 'values': rows}, f, ensure_ascii=False)
            print(json.dumps({'units': len(rows) - 1, 'round_cap': snap['state']['round_cap'], 'sha256': sha(rows)}))
            return 0
        if not (a.tab and a.runlog and a.stories and a.rows):
            raise WaybackError('check needs --tab, --runlog, --stories and --rows')
        written = load(a.rows)
        rows = values(written)
        if written.get('sha256') != sha(rows) or written.get('env') != a.target:
            raise WaybackError('the written rows file does not match its own sha256 or is for another environment')
        if rows != tab_rows(snap, a.target) or written.get('final_queue_event') != snap['fence']['final_queue_event']:
            raise WaybackError('the written rows file is not the one this snapshot makes (rows or final_queue_event differ)')
        bad, notes = check(snap, values(load(a.tab)), runlog_dicts(values(load(a.runlog))),
                           story_dicts(values(load(a.stories))), rows, a.target)
        print(json.dumps({'pass': not bad, 'problems': bad, 'notes': notes}, indent=1))
        return 0 if not bad else 1
    except WaybackError as e:
        print(f'wayback_queue: STOPPED: {e}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
