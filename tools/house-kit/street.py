"""The stand-in street (light and scale only, NOT a reconstruction) plus one small sample of every surface.
Parts whose name starts with R_ stand to the right of the house: they are drawn from x = 0 and moved right by the house's width.
python street.py <out.glb> <expected.json>"""
import json
import os
import random
import sys

import geo
import grime
from geo import Part
from house import fence

FO = 1.40


def plain(mats, tag, x, w, o, sgn, h, m, stoop=True, flip=False, near=False, door=True):
    """o = wall plane; sgn = +1 our side of the street, -1 the far side"""
    B, S = Part(f'{tag}_house', m, flat=True), Part(f'{tag}_trim', 'brownstone', .004 if near else 0)
    D, P, IR, DR = Part(f'{tag}_dark', 'dark'), Part(f'{tag}_sash', 'paint_sash'), Part(f'{tag}_iron', 'iron'), Part(f'{tag}_door', 'paint_door', .004)
    k = h / 11.58
    geo.SHIFT = grime.shift_of(tag)
    xs = [((a + b) / 2 * w - .47, (a + b) / 2 * w + .47) for a, b in ((.11, .26), (.435, .585), (.762, .912))]
    if flip:
        xs = [(w - b, w - a) for a, b in xs][::-1]
    di = 2 if flip else 0
    holes = []
    for fi, (c, d) in enumerate(((1.83, 4.35), (5.78, 7.62), (8.76, 10.52))):
        for q, (a, b) in enumerate(xs):
            holes.append((x + a, x + b, c * k, d * k, door and fi == 0 and q == di))
    if near:
        holes += [(x + a, x + b, -.02, 1.3 * k, False) for q, (a, b) in enumerate(xs) if q != di or not door]
    y = lambda v: o + sgn * v
    hs = [t[:4] for t in holes]
    X = sorted({x, x + w, *[t[0] for t in hs], *[t[1] for t in hs]})
    Z = sorted({0, h - .6, *[t[2] for t in hs], *[t[3] for t in hs]})
    turn = lambda q: q if sgn > 0 else q[::-1]
    for a, b in zip(X, X[1:]):
        for c, d in zip(Z, Z[1:]):
            if not any(t[0] < (a + b) / 2 < t[1] and t[2] < (c + d) / 2 < t[3] for t in hs):
                B.poly(*turn([(a, y(0), c), (b, y(0), c), (b, y(0), d), (a, y(0), d)]))
    for a, b, c, d in hs:
        for q in ([(a, y(0), c), (a, y(0), d), (a, y(-.2), d), (a, y(-.2), c)], [(b, y(0), c), (b, y(-.2), c), (b, y(-.2), d), (b, y(0), d)], [(a, y(0), d), (b, y(0), d), (b, y(-.2), d), (a, y(-.2), d)]):
            B.poly(*turn(q))
    B.box(x, x + w, min(y(-.2), y(-11)), max(y(-.2), y(-11)), 0, h - .5)

    def bx(part, a, b, o0, o1, c, d):
        part.box(a, b, min(y(o0), y(o1)), max(y(o0), y(o1)), c, d)
    bx(S, x, x + w, -.1, .03, h - .62, h - .36)
    bx(S, x, x + w, -.1, .22, h - .36, h - .26)
    bx(S, x, x + w, -.1, .38, h - .26, h)
    low = [t for t in hs if t[2] < 0]
    c0 = x
    for t in low + [(x + w, 0, 0, 0)]:
        bx(S, c0, t[0], -.05, .04, -.3, 1.72 * k)
        c0 = t[1]
    for t in low:
        bx(S, t[0], t[1], -.05, .04, t[3], 1.72 * k)
    for a, b, c, d, isdoor in holes:
        if c > 0:
            bx(S, a - .1, b + .1, -.05, .05, d, d + .17)
        if not isdoor:
            if c > 0:
                bx(S, a - .08, b + .08, -.12, .06, c - .1, c)
            bx(D, a, b, -.19, -.17, c, d)
            bx(P, a, a + .06, -.17, -.13, c, d)
            bx(P, b - .06, b, -.17, -.13, c, d)
            for s0, s1, e in ((c, c + .07, .006), (d - .06, d, .006), ((c + d) / 2 - .025, (c + d) / 2 + .025, .004), (c + (d - c) * .25 - .01, c + (d - c) * .25 + .01, .010), (c + (d - c) * .75 - .01, c + (d - c) * .75 + .01, .010)):
                bx(P, a + .055, b - .055, -.17, -.13 - e, s0 + .002, s1 - .002)
            for u in ((2 * a + b) / 3, (a + 2 * b) / 3):
                bx(P, u - .01, u + .01, -.17, -.142, c + .004, d - .004)
            continue
        bx(DR, a, b, -.21, -.17, c, d - .42)
        bx(D, a, b, -.21, -.18, d - .42, d)
        bx(P, a, b, -.21, -.13, d - .44, d - .36)
        for u in (a + .14, (a + b) / 2 + .05):
            for v0, v1 in ((c + .2, c + .8), (c + .95, d - .6)):
                bx(DR, u, u + (b - a) / 2 - .19, -.21, -.150, v0, v1)
        bx(S, a - .28, a, -.05, .1, c, d)
        bx(S, b, b + .28, -.05, .1, c, d)
        bx(S, a - .33, b + .33, -.05, .12, d, d + .5)
        bx(S, a - .45, b + .45, -.05, .3, d + .5, d + .62)
        if stoop:
            for t in range(7):
                bx(S, a - .25, b + .25, .15 + .25 * t if t else 0, .4 + .25 * t, -.1, 1.53 - t * .222)
            for xx in (a - .22, b + .22):
                IR.tube([(xx, y(.1), 2.43), (xx, y(.35), 2.40), (xx, y(1.6), 1.3), (xx, y(1.95), 1.0)], .018, 6)
                for t in range(13):
                    v = .12 + t * .145
                    bx(IR, xx - .007, xx + .007, v - .007, v + .007, max(0, 1.5 - max(0, v - .4) * .9), 2.41 - max(0, v - .35) * .88)
    if near and sgn > 0:
        dx = ([(t[0], t[1]) for t in holes if t[4]] or [(x - .6 + 1e-3, x - .6)])[0]
        for a, b in ((x, dx[0] - .6), (dx[1] + .6, x + w)):
            if b - a > .4:
                fence(IR, a, b, o + FO, .05, .98)
    for p in (B, S, D, P, IR, DR):
        p.done(mats)


def build(mats):
    plain(mats, 'L_0', -7.3, 7.3, 0, 1, 11.9, 'brick_plain', stoop=False, near=True, door=False)
    plain(mats, 'L_1', -15.0, 7.7, 0, 1, 12.6, 'brick_plain')
    x = 0
    for i, (w, h, m) in enumerate([(6.175, 11.58, 'brick'), (6.4, 12.3, 'brick_plain'), (6.2, 12.0, 'brick'), (6.6, 13.0, 'brick_plain'), (7.6, 12.6, 'brick'), (6.3, 11.7, 'brick_plain'), (6.3, 11.7, 'brick_plain'), (7.0, 13.2, 'brick'), (6.2, 12.2, 'brick_plain'), (6.2, 12.2, 'brick_plain')]):
        plain(mats, 'R_%d' % i, x, w, 0, 1, h, m, near=i < 4)
        x += w
    x, i = -34, 0
    while x < 72:
        w, h = [7.0, 6.3, 6.3, 7.6, 6.6][i % 5], [10.8, 11.2, 11.2, 11.4, 10.6][i % 5]
        plain(mats, 'F_%d' % i, x, w, 18.3, -1, h, 'brick_plain' if i % 2 else 'brick', flip=i % 2 == 0)
        x += w
        i += 1
    r = random.Random(17)
    X0, X1 = -34, 74
    geo.SHIFT = 0.
    g = Part('S_sidewalk_flags', 'flags' if geo.WORN else 'bluestone', .006)
    for lo, hi in ((FO + .14, 4.35), (13.95, 18.2)):
        o = lo
        for rw in (.9, 1.05, hi - lo - 1.95):
            x = X0 + r.random()
            while x < X1:
                w, e = r.uniform(1.1, 1.9), r.uniform(-.004, .004)
                g.box(x + .005, x + w - .005, o + .005, o + rw - .005, -.1, e)
                x += w
            o += rw
    g.done(mats)
    g = Part('S_kerb', 'bluestone', .012)
    for o in (4.35, 13.80):
        x = X0
        while x < X1:
            w = r.uniform(1.4, 2.2)
            g.box(x + .004, x + w - .004, o, o + .15, -.35, 0)
            x += w
    g.done(mats)
    g = Part('S_ground_under', 'roof')
    g.box(X0, X1, 0, 18.3, -.6, -.36)
    g.box(X0, X1, FO + .1, 4.4, -.36, -.06)
    g.box(X0, X1, 13.9, 18.3, -.36, -.06)
    g.done(mats)
    g = Part('L_front_paving', 'brownstone')
    g.box(X0, 0, 0, FO + .13, -.3, 0)
    g.done(mats)
    g = Part('R_front_paving', 'brownstone')
    g.box(0, 62, 0, FO + .13, -.3, 0)
    g.done(mats)
    g = Part('S_street_stones', 'street', flat=True)
    n = 16
    zf = lambda o: -.17 + .10 * (1 - ((o - 9.15) / 4.65) ** 2)
    for k in range(n):
        a, b = 4.5 + 9.3 * k / n, 4.5 + 9.3 * (k + 1) / n
        g.poly((X0, b, zf(b)), (X1, b, zf(b)), (X1, a, zf(a)), (X0, a, zf(a)))
    g.done(mats)
    if geo.WORN:
        grime.litter(Part, mats)
        grime.barrels(Part, mats)
    for i, m in enumerate(geo.MATERIALS):      # samples, under the ground
        p = Part('swatch_' + m, m)
        p.box(i * .5, i * .5 + .3, 8, 8.3, -3, -2.7)
        p.done(mats)


if __name__ == '__main__':
    import bpy
    if geo.WORN:
        geo.WORN_AT = os.path.join(os.path.dirname(os.path.abspath(sys.argv[2])), 'worn')
        grime.bake(geo.WORN_AT, geo.MATERIALS)
    geo.reset()
    build(geo.materials(True))
    json.dump({o.name: geo.extent(o) for o in bpy.data.objects}, open(sys.argv[2], 'w'))
    geo.export(sys.argv[1], True)
    # which surfaces must come with a picture, so that the Unreal side can check
    json.dump({n: 'worn_' + n if geo.WORN and n in grime.ALL else m.get('tex') for n, m in geo.MATERIALS.items()}, open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[2])), 'surfaces.json'), 'w'))
    print('street parts', len(bpy.data.objects))
