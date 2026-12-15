#!/usr/bin/env python3
"""Session-close check for CURRENT-STATE.md (slimming plan draft 4, step 6).

Run at every session close:
  python3 "$HOME/mnt/workspaces/NYC Explorer/tools/close-current-state.py"

It REFUSES (exit 1, nothing changed) unless:
  - NOW's "Stamp:" equals the newest PICK UP HERE entry's stamp;
  - the newest entry is 700 (500 after Dec 27) characters or less and starts with a stamp like "Nov 20 (3:05pm ET)";
  - the newest stamp is newer than the last run's (tools/.close-state) and no more than 1 hour old, New York time;
  - every entry added since the last run that has a sweep word has its stamp somewhere in OPEN ITEMS
    (on an open item, or on the line "- Closed or nothing open: <stamps>").
When it passes it moves PICK UP entries beyond the newest 10 to the END of CURRENT-STATE-ARCHIVE.md
(append only, word for word), resets the "Closed or nothing open" line, updates .close-state and prints the size.
Option --dir <folder> runs on copies (testing). Option --now "2026-11-20T17:05" fakes the clock (testing).
"""
import os, re, sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

NY = ZoneInfo('America/New_York')
KEEP = 10
MAX_ENTRY = 700  # evidence-label trial Dec 14-27; back to 500 Dec 27
MAX_SIZE = 35 * 1024
FIRST_RUN = '2026-11-20T15:40'  # Nov 20 (3:40pm ET), the stamp NOW held at the swap
MONTHS = {m: i for i, m in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], 1)}
STAMP_RE = re.compile(r'^- ((Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}) \((\d{1,2}):(\d{2})(am|pm) ET\))')
SWEEP_RE = re.compile(r"WAITING|NEXT|\bOpen\b|owed|NOT DONE|each morning|raise at|PAUSED|parked|on hold|hold-|wait-|pending|trig_|scheduled task", re.I)
CLOSED_PREFIX = '- Closed or nothing open:'


def fail(msg):
    print('REFUSED:', msg)
    print('Nothing was changed. Fix the file and run again.')
    sys.exit(1)


def stamp_dt(m, now):
    mon, day, hh, mm, ap = MONTHS[m.group(2)], int(m.group(3)), int(m.group(4)), int(m.group(5)), m.group(6)
    if not (1 <= hh <= 12):
        return None
    h24 = hh % 12 + (12 if ap == 'pm' else 0)
    dt = datetime(now.year, mon, day, h24, int(mm), tzinfo=NY)
    if dt > now + timedelta(days=2):  # e.g. a Dec entry read in early Jan
        dt = dt.replace(year=now.year - 1)
    return dt


def main():
    args = sys.argv[1:]
    folder = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    now = datetime.now(NY)
    if '--dir' in args:
        folder = args[args.index('--dir') + 1]
    if '--now' in args:
        now = datetime.fromisoformat(args[args.index('--now') + 1]).replace(tzinfo=NY)
    cs = os.path.join(folder, 'CURRENT-STATE.md')
    ar = os.path.join(folder, 'CURRENT-STATE-ARCHIVE.md')
    st = os.path.join(folder, 'tools', '.close-state')

    text = open(cs, encoding='utf-8').read()
    lines = text.split('\n')

    # sections
    def section(name):
        try:
            i = lines.index(name)
        except ValueError:
            fail(f'heading "{name}" not found')
        j = i + 1
        while j < len(lines) and not lines[j].startswith('## '):
            j += 1
        return i, j

    pu_i, pu_j = section('## PICK UP HERE')
    entry_idx = [k for k in range(pu_i + 1, pu_j) if lines[k].startswith('- ')]
    if not entry_idx:
        fail('no PICK UP HERE entries')
    now_i, now_j = section('## NOW')
    op_i, op_j = section('## OPEN ITEMS')

    stamp_line = next((lines[k] for k in range(now_i, now_j) if lines[k].startswith('- Stamp:')), None)
    if not stamp_line:
        fail('NOW has no "- Stamp:" line')
    now_stamp = stamp_line[len('- Stamp:'):].strip()

    newest = lines[entry_idx[0]]
    m = STAMP_RE.match(newest)
    if not m:
        fail('newest entry does not start with a stamp like "Nov 20 (3:05pm ET)"')
    if m.group(1) != now_stamp:
        fail(f'NOW stamp "{now_stamp}" is not the newest entry stamp "{m.group(1)}"')
    if len(newest) - 2 > MAX_ENTRY:
        fail(f'newest entry is {len(newest) - 2} characters (limit {MAX_ENTRY})')
    newest_dt = stamp_dt(m, now)
    if newest_dt is None:
        fail('newest stamp has a bad hour')

    last = datetime.fromisoformat(open(st).read().strip() if os.path.exists(st) else FIRST_RUN).replace(tzinfo=NY)
    if newest_dt <= last:
        fail(f'newest stamp is not newer than the last close ({last:%b %d %I:%M%p}); add a new entry')
    if newest_dt > now + timedelta(minutes=5) or now - newest_dt > timedelta(hours=1):
        fail(f'newest stamp must be within the last hour, New York time (now {now:%b %d %I:%M%p})')

    # entries added since last run
    open_text = '\n'.join(lines[op_i:op_j])
    missing = []
    for k in entry_idx:
        em = STAMP_RE.match(lines[k])
        dt = stamp_dt(em, now) if em else None
        if dt is not None and dt <= last:
            break
        if dt is None:
            fail(f'entry added since the last close has no proper stamp: {lines[k][:80]}')
        if SWEEP_RE.search(lines[k]) and em.group(1) not in open_text:
            missing.append(em.group(1))
    if missing:
        fail('these entries have open-work words but their stamps are not in OPEN ITEMS: ' + '; '.join(missing)
             + f' (add them to an open item, or to the line "{CLOSED_PREFIX} ...")')

    # pass: move entries beyond KEEP to the archive (append only)
    move = entry_idx[KEEP:]
    moved_lines = [lines[k] for k in move]
    for k in range(op_i, op_j):
        if lines[k].startswith(CLOSED_PREFIX):
            lines[k] = f'{CLOSED_PREFIX} (none since {now_stamp})'
            break
    else:
        fail(f'OPEN ITEMS has no "{CLOSED_PREFIX}" line')
    new_lines = [l for i, l in enumerate(lines) if i not in set(move)]

    if moved_lines:
        arch = open(ar, 'rb').read()
        sep = b'' if arch.endswith(b'\n') else b'\n'
        with open(ar, 'ab') as f:
            f.write(sep + ('\n'.join(moved_lines) + '\n').encode('utf-8'))
    with open(cs, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(new_lines))
    with open(st, 'w') as f:
        f.write(newest_dt.strftime('%Y-%m-%dT%H:%M') + '\n')

    size = len('\n'.join(new_lines).encode('utf-8'))
    print(f'PASSED. Moved {len(moved_lines)} entries to the archive. CURRENT-STATE.md is {size / 1024:.1f} KB.')
    if size > MAX_SIZE:
        print('WARNING: over 35 KB. Say so at the next session start.')


if __name__ == '__main__':
    main()
