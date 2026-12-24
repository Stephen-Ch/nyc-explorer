#!/usr/bin/env python3
"""Synthetic tracker snapshot for the load and way-back tests (amendment 1 D: tests never use real tracker data).

Shaped like the Dec 3 facts the 0010 tests use: round_base 80 (RUNLOG district story-run rows) and 75 pre-screened ids,
plus the traps the counting rules must skip. `python3 fixtures.py DIR` writes story_queue.json, runlog.json,
stories.json and holds.md into DIR and prints what a correct load must find.
"""
import hashlib
import json
import os
import sys

SQ_HDR = ['unit_id', 'zone', 'year', 'status', 'runs', 'zero_runs', 'attempts', 'run_id', 'claimed_at_utc',
          'finished_at_utc', 'delights', 'records', 'notes', 'focus', 'before_focus']
ST_HDR = ['story_id', 'zone', 'story_date', 'tier (delight/record)', 'notes', 'added']

UNITS = [
    # unit_id, status, runs, zero_runs, attempts, run_id, claimed, finished, notes, focus, before_focus
    ('ST-S-1927', 'done', 3, 1, 3, 'run-20261201T004500Z', '2026-12-01T00:45:00Z', '2026-12-01T01:30:00Z', 'blocked:0 | left: none', '', ''),
    ('ST-MN01-1902', 'done', 4, 0, 4, 'run-20261202T014500Z', '2026-12-02T01:45:00Z', '2026-12-02T02:20:00Z', 'left: none', '', ''),
    ('ST-MN01-1927', 'partial', 2, 1, 2, 'run-20261202T024500Z', '2026-12-02T02:45:00Z', '2026-12-02T03:40:00Z',
     "blocked:1 | left: Fulton St; Gold St | runs cap", 'Fulton St piers', 'old focus: "ships"'),
    ('ST-MN02-1852', 'open', 0, 0, 0, '', '', '', '', '', ''),
    ('ST-MN03-1877', 'wait-paywall', 1, 0, 1, 'run-20261130T004500Z', '2026-11-30T00:45:00Z', '2026-11-30T01:10:00Z',
     'blocked:2 | left: none | blocked twice', '', ''),
    ('ST-MN04-1902', 'stopped', 0, 0, 0, '', '', '', "it's stopped by hand", '', ''),
]
CAP = '88'


def story_queue(cap=CAP, units=UNITS, extra_rows=()):
    rows = [SQ_HDR + [cap]]
    for (uid, st, runs, zr, att, rid, ca, fa, notes, focus, bf) in units:
        zone, year = uid.split('-')[1], uid.split('-')[2]
        rows.append([uid, zone, year, st, str(runs), str(zr), str(att), rid, ca, fa, '0', '0', notes, focus, bf])
    rows += [list(r) for r in extra_rows]
    rows.append(['', '', '', ''])           # a blank row is not a unit
    return {'range': 'STORY_QUEUE!A1:P', 'values': rows}


def runlog():
    rows = [['time_utc', 'run_id', 'unit_id', 'note']]
    for i in range(80):                      # 80 district story runs: round_base 80
        z = f'MN0{1 + i % 4}'
        rows.append([f'2026-11-{1 + i % 28:02d}T01:00:00Z', f'run-d{i}', f'ST-{z}-1902', f'story-run: unit ST-{z}-1902, delights A0 B0'])
    for i in range(5):                       # box story runs never count
        rows.append(['2026-11-20T01:00:00Z', f'run-b{i}', 'ST-S-1927', 'story-run: unit ST-S-1927, delights A0 B0'])
    rows.append(['2026-11-20T02:00:00Z', 'run-x', 'ST-MN01-1902', 'manual: story-run note in the wrong place'])
    rows.append(['2026-11-20T02:00:00Z', 'run-y', 'prescreen', 'story-run: unit prescreen'])
    ids = [f'ST{1000 + n}' for n in range(75)]   # 75 pre-screened ids in 9 runs (the last one short)
    for k in range(9):
        part = ids[k * 9:(k + 1) * 9]
        run = f'run-p{k}'
        rows.append(['2026-11-25T01:00:00Z', run, 'prescreen', 'prescreen-run: start'])
        rows.append(['2026-11-25T01:20:00Z', run, 'prescreen',
                     f'prescreen-run: end done {",".join(part) if part else "-"} | skipped ST1099'])
    rows.append(['2026-11-26T01:20:00Z', 'run-orphan', 'prescreen', 'prescreen-run: end done ST1098'])   # no start row
    return {'range': 'RUNLOG!A1:D', 'values': rows}


def stories():
    rows = [ST_HDR]
    for n in range(100):
        sid = f'ST{1000 + n}'
        notes = 'lead x | pending hand-read' if n < 90 else 'hand-read done'
        if n == 70:
            notes += ' | P5 only'
        rows.append([sid, 'MN09', '1925-03-01', 'record', notes, f'2026-11-{1 + n % 28:02d}'])
    return {'range': 'STORIES!A1:F', 'values': rows}


HOLD_LIST = '# plan 85 rows (synthetic)\nST1090 test row\nST1091 test row\n'
HOLD_RANGE = 'ST1085-ST1089'
HOLD_MARKER = 'P5 only'
HELD = ['ST1070'] + [f'ST{n}' for n in range(1085, 1092)]
EXPECT = {'units': 6, 'round_cap': 88, 'round_base': 80, 'prescreen_seen': 75, 'holds': 8,
          'holds_sha256': hashlib.sha256(','.join(HELD).encode('utf-8')).hexdigest()}


def write(d):
    os.makedirs(d, exist_ok=True)
    for name, obj in (('story_queue.json', story_queue()), ('runlog.json', runlog()), ('stories.json', stories())):
        with open(os.path.join(d, name), 'w', encoding='utf-8') as f:
            json.dump(obj, f)
    with open(os.path.join(d, 'holds.md'), 'w', encoding='utf-8') as f:
        f.write(HOLD_LIST)
    with open(os.path.join(d, 'expect.json'), 'w', encoding='utf-8') as f:
        json.dump(EXPECT, f)
    return d


if __name__ == '__main__':
    write(sys.argv[1])
    print(json.dumps(EXPECT))
