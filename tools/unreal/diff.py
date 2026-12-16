# Plan 78 diff (FROZEN after the S0 review; hash in the run folder).
# Confirms the changed file differs from the original in exactly 2 buildings, as planned:
# one building exactly 3 m taller (same outline), one building's outline moved 1 m (same height, same shape).
# Every other building, the ids and their order must be identical. Standard library only.
# Usage: python diff.py data/blocks-1854.json data/blocks-1854-changed.json   (exit 0 = as planned)
import json
import math
import sys


def load(p):
    with open(p, encoding='utf-8') as f:
        return {b['id']: b for b in json.load(f)['buildings']}


def main(a, b):
    old, new = load(a), load(b)
    if set(old) != set(new):
        print('FAIL ids differ: only in original %s, only in changed %s' % (sorted(set(old) - set(new))[:5], sorted(set(new) - set(old))[:5]))
        return 1
    changed = [i for i in old if old[i] != new[i]]
    print('buildings changed: %d %s' % (len(changed), changed))
    if len(changed) != 2:
        print('FAIL: expected exactly 2')
        return 1
    taller = moved = None
    for i in changed:
        o, n = old[i], new[i]
        extra = {k for k in set(o) | set(n) if o.get(k) != n.get(k)} - {'top', 'ring'}
        if extra:
            print('FAIL %s: fields other than top and ring changed: %s' % (i, sorted(extra)))
            return 1
        if o['ring'] == n['ring'] and abs(n['top'] - o['top'] - 3.0) < 1e-6:
            taller = i
        elif o['top'] == n['top'] and len(o['ring']) == len(n['ring']):
            shifts = {(round(q[0] - p[0], 6), round(q[1] - p[1], 6)) for p, q in zip(o['ring'], n['ring'])}
            if len(shifts) == 1 and abs(math.hypot(*shifts.pop()) - 1.0) < 1e-6:
                moved = i
    if taller is None or moved is None:
        print('FAIL: need one building exactly 3 m taller and one outline moved exactly 1 m (taller=%s moved=%s)' % (taller, moved))
        return 1
    print('PASS: %s is 3 m taller; %s outline moved 1 m; nothing else differs' % (taller, moved))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1], sys.argv[2]) if len(sys.argv) == 3 else 2)
