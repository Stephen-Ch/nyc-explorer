"""Light test: compares Unreal's colors with the free pictures on fixed patches, and makes one sheet to look at. Runs in the cloud, not on the rented computer.
python light.py <session folder with id-lightA..F> <folder with id/free.png> <out folder>
light-patches.json was fixed before the session: per house, patch name -> [left, top, right, bottom] in a 1920 x 1080 picture. Names in NOT_SCORED are shown only."""
import glob
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
LETTERS = 'ABCDEF'
SETTING = dict(A='today', B='-0.4', C='-0.8', D='-1.2', E='-0.8, 5500', F='-0.8, 5000')
HALVE, NO_WORSE = ('51402071', '51402077'), '51402595'      # brick and brownstone; the white wall
NOT_SCORED = ('sky', 'shade')
SLACK = 3.0


def lab(rgb):
    c = np.asarray(rgb, float) / 255
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    x = np.array([[.4124564, .3575761, .1804375], [.2126729, .7151522, .0721750], [.0193339, .1191920, .9503041]]) @ c / (.95047, 1., 1.08883)
    f = np.where(x > 216 / 24389, np.cbrt(x), (24389 / 27 * x + 16) / 116)
    return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])


def averages(path, patches):
    im = np.asarray(Image.open(path).convert('RGB'))[:1080]      # the label is below the picture
    if im.shape != (1080, 1920, 3):
        raise SystemExit('wrong size: ' + path)
    return {n: im[t:b, l:r].reshape(-1, 3).mean(0) for n, (l, t, r, b) in patches.items()}


def judge(shots, free):
    """shots[house][letter][patch] and free[house][patch] are average colors. Returns the verdict; no choice is made if the settings did not act."""
    why = []
    for h, s in shots.items():
        wall = {c: s[c]['wall'] for c in LETTERS}
        bright = [lab(wall[c])[0] for c in 'ABCD']
        if not all(a > b + .5 for a, b in zip(bright, bright[1:])):
            why.append('%s: the wall does not get darker from A to D %s' % (h, np.round(bright, 1)))
        warm = [wall[c][0] / wall[c][2] for c in 'CEF']
        if not all(a > b + .005 for a, b in zip(warm, warm[1:])):
            why.append('%s: red to blue does not fall from C to E to F %s' % (h, np.round(warm, 3)))
    err = {c: {h: {n: float(np.linalg.norm(lab(s[c][n]) - lab(free[h][n]))) for n in s[c]} for h, s in shots.items()} for c in LETTERS}
    mean = {c: float(np.mean([v for h in err[c].values() for n, v in h.items() if n not in NOT_SCORED])) for c in LETTERS}
    fails = {}
    for c in LETTERS[1:]:
        f = ['%s wall not halved' % h for h in HALVE if err[c][h]['wall'] > err['A'][h]['wall'] / 2]
        if err[c][NO_WORSE]['wall'] > err['A'][NO_WORSE]['wall']:
            f.append('white wall worse')
        f += ['%s %s worse by over %.0f' % (h, n, SLACK) for h in shots for n in shots[h][c] if n not in NOT_SCORED and err[c][h][n] > err['A'][h][n] + SLACK]
        fails[c] = f
    passing = [] if why else sorted((c for c in fails if not fails[c]), key=mean.get)
    return dict(settings_act=not why, why_not=why, passing=passing, mean_error=mean, fails=fails, error=err)


def sheet(paths, free, v, out):
    show = ['A'] + v['passing'][:2]
    w, h = 800, 450
    font = ImageFont.load_default(26)
    s = Image.new('RGB', (w * (1 + len(show)), 60 + h * len(free)), 'white')
    d = ImageDraw.Draw(s)
    for i, t in enumerate(['Free picture (the goal)'] + ['Unreal %s: %s' % (c, SETTING[c]) for c in show]):
        d.text((i * w + 12, 14), t, 'black', font)
    for y, hid in enumerate(free):
        for x, p in enumerate([free[hid]] + [paths[hid][c] for c in show]):
            s.paste(Image.open(p).convert('RGB').crop((0, 0, 1920, 1080)).resize((w - 6, h - 6), Image.LANCZOS), (x * w, 60 + y * h))
    s.save(out, quality=92)


def main(session, freedir, out):
    P = json.load(open(HERE + '/light-patches.json'))
    paths = {h: {c: (glob.glob('%s/%s-light%s/*.jpg' % (session, h, c)) or ['missing %s %s' % (h, c)])[0] for c in LETTERS} for h in P}
    gone = [p for q in paths.values() for p in q.values() if p.startswith('missing')]
    if gone:
        raise SystemExit('no choice: ' + ', '.join(gone))
    fp = {h: '%s/%s/free.png' % (freedir, h) for h in P}
    free = {h: averages(fp[h], P[h]) for h in P}
    shots = {h: {c: averages(paths[h][c], P[h]) for c in LETTERS} for h in P}
    v = judge(shots, free)
    v['darker_than_free'] = {c: ['%s %s' % (h, n) for h in P for n in NOT_SCORED if n in P[h] and lab(shots[h][c][n])[0] < lab(free[h][n])[0] - 1] for c in LETTERS}
    os.makedirs(out, exist_ok=True)
    json.dump(v, open(out + '/light-result.json', 'w'), indent=1)
    sheet(paths, fp, v, out + '/light-sheet.jpg')
    print('settings act:', v['settings_act'], *v['why_not'])
    for c in LETTERS:
        print(c, SETTING[c], 'average error %.1f' % v['mean_error'][c], '' if c == 'A' else 'passes' if c in v['passing'] else 'fails: ' + '; '.join(v['fails'][c]) if v['fails'][c] else 'not judged')
    print('CANDIDATES', v['passing'] or 'none, A stays')
    return v


if __name__ == '__main__':
    main(*sys.argv[1:4])
