"""Fake Unreal pictures with known changes, to see whether light.py finds the right setting and refuses when it should.  python light_check.py <folder with id/free.png>"""
import json
import os
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import light

FREE = sys.argv[1]
P = json.load(open(os.path.join(os.path.dirname(HERE), 'light-patches.json')))
STOPS = dict(A=0, B=-.4, C=-.8, D=-1.2, E=-.8, F=-.8)
COOL = dict(A=0, B=0, C=0, D=0, E=1, F=2)
bad = 0


def fake(stops=STOPS, cool=COOL, spoil=None, leave_out=None):
    """An Unreal that is 0.8 stops too bright and one step too orange, so E is right"""
    out = tempfile.mkdtemp()
    for h in P:
        x = (np.asarray(Image.open('%s/%s/free.png' % (FREE, h)).convert('RGB')) / 255.) ** 2.2
        for c in 'ABCDEF':
            if (h, c) == leave_out:
                continue
            y = x * 2 ** (.8 + stops[c]) * np.array([1.12, 1., .84]) ** (1 - cool[c])
            y = (np.clip(y, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)
            if spoil and spoil[0] == h and c in spoil[2]:
                l, t, r, b = P[h][spoil[1]]
                y[t:b, l:r] = (200, 40, 200)
            d = '%s/%s-light%s' % (out, h, c)
            os.makedirs(d)
            Image.fromarray(np.vstack([y, np.full((90, 1920, 3), 250, np.uint8)])).save('%s/%s-light%s.jpg' % (d, h, c), quality=90)      # the label strip below
    return out


def say(name, ok, note=''):
    global bad
    bad += not ok
    print('PASS' if ok else 'FAIL', name, '' if ok else note, flush=True)


def run(**k):
    return light.main(fake(**k), FREE, tempfile.mkdtemp())


v = run()
say('finds the setting that is right', v['settings_act'] and v['passing'][:1] == ['E'], v['passing'])
v = run(stops=dict.fromkeys('ABCDEF', 0), cool=dict.fromkeys('ABCDEF', 0))
say('settings ignored: no choice', not v['settings_act'] and not v['passing'])
v = run(cool=dict(COOL, E=-1, F=-2))
say('white balance turns the wrong way: no choice', not v['settings_act'] and not v['passing'])
v = run(spoil=('51402595', 'blind', 'E'))
say('one badly wrong part rules a setting out', 'E' not in v['passing'] and any('blind' in q for q in v['fails']['E']), v['fails'])
try:
    run(leave_out=('51402077', 'D'))
    say('a missing picture: no choice', False)
except SystemExit as e:
    say('a missing picture: no choice', 'missing 51402077 D' in str(e))
print('ALL PASS' if not bad else '%d FAILED' % bad)
sys.exit(bool(bad))
