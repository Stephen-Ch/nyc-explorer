"""Where to draw the line between the right house and a wrong one, measured on real Unreal pictures from earlier sessions.
python calibrate.py <folder with the free pictures of the kit version that drew them> <folder of the session> [more pairs ...] -- <other free pictures, only as wrong answers> <ties close>"""
import glob
import json
import os
import sys

import numpy as np
from PIL import Image

import idcheck


def free(folder):
    return {p.split(os.sep)[-2]: p for p in glob.glob(folder + '/*/free.png')}


def main():
    a = sys.argv[1:]
    cut = a.index('--')
    pairs, more = list(zip(a[:cut:2], a[1:cut:2])), a[cut + 1]
    lib, real = {}, {}
    for f, s in pairs:
        lib.update(free(f))
        for p in glob.glob(s + '/*/*.jpg'):
            d = p.split(os.sep)[-2]
            if '-wait' not in d and (('-light' not in d) or d.endswith('-lightE')):
                real[d] = p
    have = set(lib)
    for h, p in free(more).items():
        lib.setdefault(h, p)
    ids = sorted(lib)
    F = np.array([idcheck.feature(Image.open(lib[i])) for i in ids])
    G = F @ F.T
    near = {i: [ids[j] for j in range(len(ids)) if ids[j] != i and G[n, j] > idcheck.CLOSE] for n, i in enumerate(ids)}
    say = lambda t, v: print('%-58s n %5d   least %.4f   middle %.4f   most %.4f' % (t, len(v), min(v), np.median(v), max(v)))
    own, lead, wrong, stranger, s_lead, kept, passed = [], [], [], [], [], 0, 0
    pics = {d: idcheck.feature(Image.open(p)) for d, p in real.items() if d.split('-')[0] in have}
    for d, x in pics.items():
        h, row = d.split('-')[0], F @ x
        k, t, l = idcheck.verdict(row, h, ids, near)
        kept += not k.startswith('REFUSED')
        own.append(t)
        lead.append(l)
        if k.startswith('REFUSED'):
            print('  right house refused:', d, k, t, l)
        for o in ids:                                     # the same picture under every other name
            if o != h and o not in near[h]:
                q = idcheck.verdict(row, o, ids, near)
                passed += not q[0].startswith('REFUSED')
                wrong.append(q[2])
        rest = [i for i in ids if i != h and i not in near[h]]      # a house that isn't in the list at all: the nearest answer left
        sub = np.array([row[ids.index(i)] for i in rest])
        k, t, l = idcheck.verdict(sub, rest[int(sub.argmax())], rest, {i: [q for q in near[i] if q in rest] for i in rest})
        stranger.append(t)
        s_lead.append(l if not k.startswith('REFUSED') else -1)
    say('right house: likeness', own)
    say('right house: lead', lead)
    say('stranger, under the name it fits best: likeness', stranger)
    say('picture under a wrong name: lead', wrong)
    print('right houses kept %d of %d; wrong names accepted %d of %d; strangers accepted %d of %d' % (kept, len(pics), passed, len(wrong), sum(x > 0 for x in s_lead), len(s_lead)))
    rng = np.random.default_rng(1)
    d0 = next(iter(real))
    im = Image.open(real[d0]).convert('L')
    odd = {'black': Image.new('L', im.size), 'gray': Image.new('L', im.size, 128), 'noise': Image.fromarray(rng.integers(0, 255, (im.size[1], im.size[0]), dtype=np.uint8)),
           'upside down': im.rotate(180), 'mirrored': im.transpose(Image.Transpose.FLIP_LEFT_RIGHT), 'half drawn': Image.composite(im, Image.new('L', im.size), Image.linear_gradient('L').resize(im.size).point(lambda q: 255 * (q < 128)))}
    for n, i in odd.items():
        with np.errstate(all='ignore'):
            row = F @ idcheck.feature(i)            # as the real check sees it
        b = ids[int(np.nan_to_num(row).argmax())]
        print('  %-12s under the name it fits best: %s' % (n, idcheck.verdict(row, b, ids, near)))


if __name__ == '__main__':
    main()
