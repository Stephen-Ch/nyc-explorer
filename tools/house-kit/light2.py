"""Does the light Stephen picked (E) also win on three other houses? Same measuring as light.py, but only today's light (A) against E. Runs in the cloud.
python light2.py <session folder with id-lightA and id-lightE> <folder with id/free.png> <out folder> [patches.json]
light-patches-2.json was fixed before the session. "halve" and "no_worse" say which test each house has to pass on its wall."""
import glob
import json
import os
import sys

import numpy as np

import light

LETTERS = 'AE'
HALVE, NO_WORSE = ('51402485', '51402075'), ('51402049',)      # brick and brownstone; the painted wall


def judge(shots, free, halve=HALVE, no_worse=NO_WORSE):
    """shots[house][letter][patch] and free[house][patch] are average colors."""
    why = []
    for h, s in shots.items():
        if not light.lab(s['A']['wall'])[0] > light.lab(s['E']['wall'])[0] + .5:      # the warmth can't be judged between two brightnesses; Unreal reads that setting back
            why.append(h + ': the wall does not get darker from A to E')
    err = {c: {h: {n: float(np.linalg.norm(light.lab(s[c][n]) - light.lab(free[h][n]))) for n in s[c]} for h, s in shots.items()} for c in LETTERS}
    mean = {c: float(np.mean([v for h in err[c].values() for n, v in h.items() if n not in light.NOT_SCORED])) for c in LETTERS}
    a, e = err['A'], err['E']
    fails = [h + ' wall not halved' for h in halve if e[h]['wall'] > a[h]['wall'] / 2]
    fails += [h + ' painted wall worse' for h in no_worse if e[h]['wall'] > a[h]['wall']]
    fails += ['%s %s worse by over %.0f' % (h, n, light.SLACK) for h in e for n in e[h] if n not in light.NOT_SCORED and e[h][n] > a[h][n] + light.SLACK]
    return dict(settings_act=not why, why_not=why, passes=not why and not fails, fails=fails, mean_error=mean, error=err)


def main(session, freedir, out, patches=None, **which):
    P = json.load(open(patches or light.HERE + '/light-patches-2.json'))
    paths = {h: {c: (glob.glob('%s/%s-light%s/*.jpg' % (session, h, c)) or ['missing %s %s' % (h, c)])[0] for c in LETTERS} for h in P}
    gone = [p for q in paths.values() for p in q.values() if p.startswith('missing')]
    if gone:
        raise SystemExit('no verdict: ' + ', '.join(gone))
    fp = {h: '%s/%s/free.png' % (freedir, h) for h in P}
    free = {h: light.averages(fp[h], P[h]) for h in P}
    v = judge({h: {c: light.averages(paths[h][c], P[h]) for c in LETTERS} for h in P}, free, **which)
    os.makedirs(out, exist_ok=True)
    json.dump(v, open(out + '/light2-result.json', 'w'), indent=1)
    light.sheet(paths, fp, dict(passing=['E']), out + '/light2-sheet.jpg')
    print('average error today %.1f, Setting 1 %.1f' % (v['mean_error']['A'], v['mean_error']['E']))
    print('PASS' if v['passes'] else 'NO: ' + '; '.join(v['why_not'] + v['fails']))
    return v


if __name__ == '__main__':
    main(*sys.argv[1:5])
