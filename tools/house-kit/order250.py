"""The two frozen lists for sessions 5 and 6: nearest sides first, and no two houses that look alike or borrow the same front within 5 places.
python order250.py <ties.json> <light house ids, comma> [houses session 5 missed, comma] [those of them that can wait to the end, comma]      writes houses-s5.csv (unless missed houses are given) and houses-s6.csv"""
import csv
import json
import sys

from table import LISTS, NUMBER, TEXT

APART = 5


def spread(rows, near, front):
    left, out = list(rows), []
    while left:
        last = [r['house_id'] for r in out[-APART:]]
        ok = [r for r in left if not any(q in near[r['house_id']] or front[q] == front[r['house_id']] for q in last)]
        if not ok:
            raise SystemExit('no order found, %d left' % len(left))
        many = lambda r: sum(front[q['house_id']] == front[r['house_id']] for q in left)
        top = max(map(many, ok))
        r = next(r for r in ok if many(r) == top) if top * (APART + 1) > len(left) - APART else ok[0]      # the commonest front goes first when it is running late
        out.append(r)
        left.remove(r)
    return out


def write(path, rows):
    cols = ['house_id', 'level', 'level_missing', 'not_proven', 'simplified'] + [f + s for f in TEXT + NUMBER + LISTS if f != 'house_id' for s in ('', '_low', '_high', '_source', '_grade', '_proof')]
    used = [c for c in cols if any(r.get(c) for r in rows)]
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, used, lineterminator='\n', extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


def main():
    near = json.load(open(sys.argv[1]))['near']
    light = sys.argv[2].split(',')
    missed = sys.argv[3].split(',') if len(sys.argv) > 3 else []
    late = sys.argv[4].split(',') if len(sys.argv) > 4 else []
    rows = list(csv.DictReader(open('houses-250.csv', encoding='utf-8')))
    front = {r['house_id']: r['f1_win_x_source'] for r in rows}
    old = {r['house_id']: r for t in ('first', 'second', 'union', 'more') for r in csv.DictReader(open('houses-%s.csv' % t, encoding='utf-8'))}
    half = len(rows) // 2
    if not missed:
        write('houses-s5.csv', [old[h] for h in light] + spread(rows[:half], near, front))
    write('houses-s6.csv', spread([r for r in rows if r['house_id'] in missed and r['house_id'] not in late] + rows[half:] + [r for r in rows if r['house_id'] in late], near, front))
    print('s5', half, 's6', len(rows) - half + len(missed))


if __name__ == '__main__':
    main()
