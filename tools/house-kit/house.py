"""Builds one house from one row. Every size comes from the row; the list FIXED holds the shapes that have no field yet."""
import math
import random

import geo
import grime
from geo import Part, arc, rise_of, wall

REV = .13        # how far windows sit back from the wall
AREA = -.35      # floor of the sunken front yard
TREAD = .25      # depth of one step
FENCE_O = 1.40   # fence line, out from the wall
FIXED = {'window set-back': REV, 'front yard depth': AREA, 'step depth': TREAD, 'fence line': FENCE_O, 'fence height': .98, 'house depth': 12.2,
         'moulding outlines': 'as measured on 120 East 17th St', 'railing curves': 'as measured on 120 East 17th St', 'rooms behind the windows': 'stand-ins',
         'curtains': 'stand-ins', 'glass bars': '1.8 cm', 'door panels': 'four', 'bracket and baluster shapes': 'plain versions'}
FRONT = {'red_brick': 'brick', 'painted_brick': 'brick_painted', 'brownstone': 'ashlar', 'stucco': 'plaster'}
SHADE = {'dark': 'brick_dark', 'plain': 'brick_red', 'brown': 'brick_brown', 'orange': 'brick_orange', 'deep': 'brick_deep'}
PAINTED = {'white': 'paint_white', 'drab': 'paint_drab'}      # painted brick with no shade is red paint
STONE = {'brownstone': 'brownstone', 'marble': 'marble', 'granite': 'bluestone', 'brick': 'brick', 'wood': 'paint_stone'}


STAY = ('rain_pipe', 'areaway', 'areaway_fence', 'stoop_steps', 'stoop_railings', 'entrance_surround', 'doorway_lining', 'front_door', 'door_knob_and_plate', 'transom_glass', 'transom_bars', 'hall_behind')      # not bent with a curved front
WHOLE = ('window_glass', 'window_frames_and_sash', 'window_shutters', 'curtains')      # moved with the curve, but not cut


def floors(h):
    """Window floors from the ground up."""
    return ['base'] + ['f%d' % i for i in range(1, int(h['storeys']) + 1)]


def openings(h):
    """{floor: [(left, right, bottom, top, head shape), ...]} for every window"""
    out = {}
    for f in floors(h):
        if h.get(f + '_win_type', 'none') == 'none':
            continue
        w = h[f + '_win_width'] / 2
        out[f] = [(x - w, x + w, h[f + '_sill'], h[f + '_head'], h.get(f + '_head_shape') or 'flat') for x in h[f + '_win_x']]
    return out


def door_hole(h):
    if h['entry'] == 'none_this_front':
        return None
    w = h['door_width'] / 2
    shape = 'arched' if h['door_surround'] == 'arched' or (h['door_surround'] == 'pediment' and h['door_transom'] == 'fan') else 'flat'
    return (h['door_x'] - w, h['door_x'] + w, h['door_sill'], h['door_head'], shape)


def panes_of(t):
    return [[int(q) for q in s.split('x')] for s in t.split('/')]


def build(h, mats):
    flags = []
    geo.SHIFT = grime.shift_of(h['house_id'])
    rnd = random.Random('kit ' + h['house_id'])
    W, H = h['width'], h['height_cornice']
    base = h['base_height']
    trim = STONE.get(h['trim_material'], 'brownstone')
    front = {**SHADE, **PAINTED}[h['front_shade']] if h.get('front_shade') else FRONT.get(h['front_material'], 'brick')
    win = openings(h)
    door = door_hole(h)
    fz = h['cornice_bottom']
    parts = []

    def P(name, mat, bevel=0, flat=False):
        p = Part(name, mat, bevel, flat)
        parts.append(p)
        return p
    # ---------------------------------------------------------------- walls
    upper = [w for f, ws in win.items() if f != 'base' for w in ws]
    wall(P('front_brick', front), 0, W, base, fz, upper + ([door] if door else []), REV)
    p = P('basement_stone', STONE.get(h['base_material'], 'brownstone'))
    wall(p, 0, W, AREA, base, win.get('base', []), REV + .03, o=.035)
    p.poly((0, .035, base), (W, .035, base), (W, 0, base), (0, 0, base))
    p = P('shell', 'brick_plain', flat=True)
    d = 12.2
    p.poly((0, 0, AREA), (0, 0, H - .4), (0, -d, H - .9), (0, -d, AREA))
    p.poly((W, 0, AREA), (W, -d, AREA), (W, -d, H - .9), (W, 0, H - .4))
    late = h.get('shutter_fit') == 'true'      # houses with the changes of Dec 23 2026; the others stay exactly as they were drawn
    if late:      # the roof follows the slope of the side walls, so no dark edge shows above them
        P('roof', 'roof').extr([(-.02, H - .46), (-.02, H - .53), (-d, H - 1.03), (-d, H - .96)], 0, W)
    else:
        P('roof', 'roof').box(0, W, -d, -.02, H - .62, H - .55)
    if int(h.get('chimneys') or 0):
        p = P('chimney', 'brick_plain')
        x = W - 1.0 if h['chimney_side'] == 'right' else 1.0
        p.box(x - .3, x + .3, -3.4, -2.0, H - .6, H + .75)
        p.box(x - .34, x + .34, -3.45, -1.95, H + .75, H + .87)
    # ---------------------------------------------------------------- window trim
    L = P('window_lintels', trim, .006)
    S = P('window_sills', trim, .008)
    for f, ws in win.items():
        for i, w in enumerate(ws):
            lintel(L, h, f, i, w, flags)
            sill(S, h, f, w)
    for f in h.get('sill_bands', '').split('+'):      # a thin stone course across the front, carrying the sills of that floor
        if f:
            z = h[f + '_sill']
            S.extr([(-.05, z - h[f + '_sill_height']), (.045, z - h[f + '_sill_height']), (.045, z - .02), (-.05, z)], 0, W)
    if h.get('band_top'):
        p = P('carved_band', trim, .01)
        p.box(.0, W, -.05, .05, h['band_bottom'], h['band_top'])
        p.box(.0, W, -.05, .09, h['band_top'] - .05, h['band_top'])
        flags.append('simplified: carved band is plain')
    cornice(P, h, W, H, fz, flags)
    # ---------------------------------------------------------------- windows
    SA = P('window_frames_and_sash', 'paint_sash', .002)
    G = P('window_glass', 'glass')
    CU = P('curtains', 'linen', flat=True)
    RM = P('rooms_behind', 'plaster', flat=True)
    SH = P('window_shutters', 'paint_shutter')
    for f, ws in win.items():
        for w in ws:
            one_window(h, f, w, SA, G, CU, rnd)
        if h.get(f + '_shutters') == 'exterior' and late:
            true_shutters(SH, h, f, ws, door, W)
        elif h.get(f + '_shutters') == 'exterior':
            solid = sorted(ws + ([door] if door and f == 'f1' else []))
            for w in ws:
                left = max([q[1] for q in solid if q[1] <= w[0]], default=None)
                right = min([q[0] for q in solid if q[0] >= w[1]], default=None)
                shutters(SH, w, w[0] - .02 if left is None else (w[0] - left) / 2 - .015, W - w[1] - .02 if right is None else (right - w[1]) / 2 - .015)
    if geo.WORN:
        grime.streaks(P('rain_streaks', 'streak', flat=True), h, win, fz, door)
    rooms(RM, h, win, W, door)
    irons(P, h, win, W, flags)
    if h.get('rain_pipe', 'none') != 'none':
        rain_pipe(P, h, W)
    if door:
        entrance(P, h, door, trim, flags)
        yard(P, h, W, stoop(P, h, door, trim, flags), rnd)
    else:
        yard(P, h, W, None, rnd)
    if h.get('bow_out'):
        for q in parts:
            if q.n not in STAY:
                q.bow, q.split = (h['bow_start'], h['bow_end'], h['bow_out']), q.n not in WHOLE
    return [o for o in (q.done(mats) for q in parts) if o], sorted(set(flags))


# -------------------------------------------------------------------- lintels and sills
def lintel(L, h, f, i, w, flags):
    kind = h[f + '_lintel']
    if kind == 'none' or f == 'base':
        return
    a, b, c, d, shape = w
    # one size per floor, or one per window where the photo was read that closely
    m, half = (a + b) / 2, h.get(f + '_lintel_widths', [h[f + '_lintel_width']] * (i + 1))[i] / 2
    top = h.get(f + '_lintel_tops', [h[f + '_lintel_top']] * (i + 1))[i]
    rise = rise_of(shape, b - a)
    if kind in ('hood', 'arched') and not rise:
        rise = .12 * (b - a)
    if kind == 'flat':
        L.box(m - half, m + half, -.10, .035, d, top)
    elif kind == 'frame':   # a moulded frame round the window, no cap
        for q0, q1, o in ((0, .15, .045), (.10, .15, .075)):
            L.box(a - q1, a - q0, -.05, o, c, d + q1)
            L.box(b + q0, b + q1, -.05, o, c, d + q1)
            L.box(a - q0, b + q0, -.05, o, d + q0, d + q1)
    elif kind in ('cap_moulded', 'pedimented'):
        total = top - d if kind == 'cap_moulded' else min(.30, (top - d) * .45)
        cap = min(.18, max(.075, total * .35))
        k = min(2.2, cap / .075)
        out = h.get('cap_projection') or .08 * k
        z = d + total - cap
        L.box(m - half + .035, m + half - .035, -.10, .030, d, z)
        L.extr([(-.02, z), (.035, z), (.035 + (out - .035) * .89, z + cap * .33), (out, z + cap * .73), (-.02, z + cap)], m - half, m + half)
        if kind == 'pedimented':
            L.prism([(m - half, d + total), (m + half, d + total), (m, top)], -.02, .06)
            L.band([(m - half, d + total), (m, top - .06), (m + half, d + total)], [(m - half - .03, d + total + .04), (m, top), (m + half + .03, d + total + .04)], -.02, .11)
        if h['front_material'] == 'brownstone' and h.get('window_frames') != 'none':
            for x0, x1 in ((a - .16, a - .02), (b + .02, b + .16)):
                L.box(x0, x1, -.05, .045, c, d)
    else:   # arched, hood
        t = min(.22, max(.08, (top - d) * .42))
        L.band(arc(a, b, d, rise), arc(a, b, d, rise, t), -.05, .06)
        L.band(arc(a, b, d, rise, t), arc(a, b, d, rise, t + .07), -.05, .13 if kind == 'arched' else .20)
        s = d - rise
        for x0, x1 in ((a - t, a), (b, b + t)):
            L.box(x0, x1, -.05, .055, c, s)
        for x0, x1 in ((a - t - .08, a - t + .03), (b + t - .03, b + t + .08)):   # small blocks carry the ends of the moulding
            L.box(x0, x1, -.05, .11, s - .16, s + .03)
        k = .09
        L.prism([(m - k * .7, d - .02), (m + k * .7, d - .02), (m + k, d + t + .10), (m - k, d + t + .10)], -.02, .16)
        if kind == 'hood':   # two plain scrolls in place of the carved leaves
            for sg in (-1, 1):
                pts = []
                for q in range(15):
                    ang = q / 14 * 1.7 * math.pi
                    r = .15 * (1 - q / 14 * .8)
                    pts.append((m + sg * (.20 + r * math.cos(ang) * -1), .13, d + t + .09 + r * math.sin(ang)))
                L.tube(pts, [.062 - .002 * q for q in range(15)], 7)
            flags.append('simplified: carved leafy window hoods are plain scrolls')


def sill(S, h, f, w):
    kind = h.get(f + '_sill_type') or 'plain'
    if f == 'base' or kind == 'none':
        return
    a, b, c, _, _ = w
    m, sh, sw = (a + b) / 2, h[f + '_sill_height'], h[f + '_sill_width'] / 2
    S.extr([(-.14, c - sh), (.065, c - sh), (.065, c - .02), (-.14, c + .012)], m - sw, m + sw)
    if kind == 'bracketed':
        for x in (a + .02, b - .02):
            S.extr([(-.02, c - sh - .17), (.03, c - sh - .17), (.07, c - sh - .05), (.07, c - sh), (-.02, c - sh)], x - .06, x + .06)


# -------------------------------------------------------------------- top of the front
def cornice(P, h, W, H, fz, flags):
    pr = h['cornice_projection']
    kind = h['cornice']
    bed = H - .388 if H - fz < .8 else H - .388 * 1.25
    fr = P('cornice_frieze', 'paint_stone', .004)
    fr.box(0, W, -.1, .035, fz, bed)
    fr.box(0, W, -.1, .06, fz - .02, fz + .055)
    c = P('cornice', 'paint_stone', .003)
    k = pr / .42
    s = (H - bed) / .388
    q = [(-.1, 0), (.05, 0), (.075, .03), (.085, .06), (.13, .10), (.15, .113), (.36, .113), (.36, .213), (.375, .218), (.385, .253), (.41, .293), (.42, .333), (.42, .388), (-.1, .408)]
    c.extr([(o * k if o > .1 else o, bed + z * s) for o, z in q], 0, W)
    if kind == 'dentils':
        n = max(8, round(W / .17))
        for i in range(n):
            x = W * (i + .5) / n
            fr.box(x - .045, x + .045, 0, .11, bed - .15, bed - .03)
        fr.box(0, W, 0, .075, bed - .19, bed - .15)
    if kind == 'brackets':
        n = int(h['cornice_brackets'])
        hgt = min(.95, max(.22, (bed - fz) * .85))
        wd = .11 if n > 8 else .19
        if n <= 8:
            flags.append('simplified: carved cornice brackets are plain')
        at = h.get('cornice_bracket_x')      # places read from a photo, as parts of the width; otherwise evenly spaced
        xs = [min(W - wd / 2 - .04, max(wd / 2 + .04, q * W)) for q in at] if at else [wd / 2 + .04 + (W - wd - .08) * i / (n - 1) for i in range(n)]
        teeth = h.get('cornice_dentils') == 'y'
        if teeth:
            for xa, xb in zip(xs, xs[1:]):
                m = max(1, round((xb - xa - wd) / .17))
                for i in range(m):
                    x = xa + wd / 2 + (xb - xa - wd) * (i + .5) / m
                    fr.box(x - .045, x + .045, 0, .11, bed - .15, bed - .03)
            fr.box(0, W, 0, .075, bed - .19, bed - .15)
        for x in xs:
            z1 = bed + .113 * s
            z0 = z1 - hgt
            fr.extr([(.03, z0), (.09, z0), (.12, z0 + .12 * hgt), (.12, z0 + .35 * hgt), (.55 * pr, z0 + .68 * hgt), (.8 * pr, z0 + .8 * hgt), (.8 * pr, z1), (.03, z1)], x - wd / 2, x + wd / 2)
        if n <= 8 and bed - fz > .5:   # plain panels between
            for i in range(n - 1):
                xa, xb = xs[i] + wd / 2 + .12, xs[i + 1] - wd / 2 - .12
                if xb - xa > .3:
                    fr.box(xa, xb, .02, .055, fz + .2, bed - (.25 if teeth else .14))


# -------------------------------------------------------------------- windows
def curtain(CU, x0, x1, z0, z1, o, amp=.025, n=26):
    for k in range(n):
        u0, u1 = x0 + (x1 - x0) * k / n, x0 + (x1 - x0) * (k + 1) / n
        o0, o1 = o + amp * math.sin(k * 1.9), o + amp * math.sin((k + 1) * 1.9)
        CU.poly((u0, o0, z0), (u1, o1, z0), (u1, o1, z1), (u0, o0, z1))


def panes(G, rnd, X0, X1, Z0, Z1, o, cols, rows):
    """Small hand-set panes, each a hair out of line, so reflections break up like old glass."""
    for i in range(cols):
        for j in range(rows):
            x0, x1 = X0 + (X1 - X0) * i / cols, X0 + (X1 - X0) * (i + 1) / cols
            z0, z1 = Z0 + (Z1 - Z0) * j / rows, Z0 + (Z1 - Z0) * (j + 1) / rows
            tx, tz = rnd.uniform(-.012, .012) * (x1 - x0) / 2, rnd.uniform(-.012, .012) * (z1 - z0) / 2
            k = len(G.v)
            for x, sx in ((x0, -1), (x1, 1)):
                for q in (-.0015, .0015):
                    for z, sz in ((z0, -1), (z1, 1)):
                        G.v.append((x, -(o + q + sx * tx + sz * tz), z))
            G.f += [tuple(k + a for a in q) for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))]


def sash(SA, G, rnd, x0, x1, z0, z1, o, cols, rows, st=.045, mu=.018, bot=.07, centre=False):
    SA.box(x0, x0 + st, o - .035, o, z0, z1)
    SA.box(x1 - st, x1, o - .035, o, z0, z1)
    SA.box(x0 + st, x1 - st, o - .035, o, z0, z0 + bot)
    SA.box(x0 + st, x1 - st, o - .035, o, z1 - st, z1)
    X0, X1, Z0, Z1 = x0 + st, x1 - st, z0 + bot, z1 - st
    for k in range(1, cols):
        x = X0 + (X1 - X0) * k / cols
        w = .065 if centre and 2 * k == cols else mu
        SA.box(x - w / 2, x + w / 2, o - .030, o - .004, Z0, Z1)
    for k in range(1, rows):
        z = Z0 + (Z1 - Z0) * k / rows
        SA.box(X0, X1, o - .029, o - .005, z - mu / 2, z + mu / 2)
    panes(G, rnd, X0, X1, Z0, Z1, o - .019, cols, rows)


def one_window(h, f, w, SA, G, CU, rnd):
    a, b, c, d, shape = w
    kind = h[f + '_win_type']
    o = -REV
    fr = .055 if kind != 'casement' else .06
    SA.box(a, a + fr, o - .12, o + .035, c, d)
    SA.box(b - fr, b, o - .12, o + .035, c, d)
    SA.box(a + fr, b - fr, o - .12, o + .035, d - fr, d)
    SA.box(a + fr, b - fr, o - .12, o + .03, c, c + .03)
    cur = rnd.uniform(.14, .24) if f != 'base' else .12
    if rnd.random() < .12:
        cur = 0
    p = panes_of(h[f + '_panes'])
    if kind == 'casement':
        cols, rows = p[0]
        tp = h.get(f + '_transom_panes') or 'none'
        hh = d - c
        zt = c + hh * .845 if tp != 'none' else d - fr
        m = (a + b) / 2
        zp = c + hh * h[f + '_panel']
        if tp != 'none':
            SA.box(a + fr, b - fr, o - .10, o + .01, zt - .03, zt + .03)
        for x0, x1 in ((a + fr, m), (m, b - fr)):
            if tp != 'none':
                tc, tr = panes_of(tp)[0]
                sash(SA, G, rnd, x0, x1, zt + .03, d - fr, o - .02, max(1, tc // 2), tr, st=.04, bot=.035)
            ztop = zt - .03 if tp != 'none' else zt
            sash(SA, G, rnd, x0, x1, zp - .06, ztop, o - .02, cols, rows, st=.05, bot=.09)
            SA.box(x0, x0 + .05, o - .055, o - .02, c + .03, zp - .06)
            SA.box(x1 - .05, x1, o - .055, o - .02, c + .03, zp - .06)
            SA.box(x0 + .05, x1 - .05, o - .055, o - .02, c + .03, c + .14)
            SA.box(x0 + .05, x1 - .05, o - .055, o - .037, c + .14, zp - .06)
        SA.box(m - .018, m + .018, o - .02, o - .006, c + .03, zt - .03)
        if cur:
            curtain(CU, a + .05, a + .05 + cur, zp - .1, d, o - .22)
            curtain(CU, b - .05 - cur, b - .05, zp - .1, d, o - .22)
        return
    (cu, ru), (cl, rl) = p
    mid = kind == 'sash_centre_bar'
    zl, zh = c + .03, d - fr
    zm = zl + (zh - zl) * (rl / (ru + rl) if ru != rl and not mid else .5)
    sash(SA, G, rnd, a + fr, b - fr, zm - .02, zh, o - .005, cu, ru, bot=.04, centre=mid)
    sash(SA, G, rnd, a + fr, b - fr, zl, zm + .02, o - .045, cl, rl, centre=mid)
    if cur:
        curtain(CU, a + .05, a + .05 + cur, c, d, o - .22)
        curtain(CU, b - .05 - cur, b - .05, c, d, o - .22)
    if f != 'base' and rnd.random() < .45:
        s = (d - c) * rnd.uniform(.2, .45)
        CU.poly((a + .04, o - .13, d - s), (b - .04, o - .13, d - s), (b - .04, o - .13, d), (a + .04, o - .13, d))


def leaf(SH, x0, x1, c, d, o0, o1):
    """One shutter with slats, front and back at o0 and o1"""
    for q in ((x0, x0 + .06, c, d), (x1 - .06, x1, c, d), (x0 + .06, x1 - .06, c, c + .10), (x0 + .06, x1 - .06, d - .08, d), (x0 + .06, x1 - .06, (c + d) / 2 - .055, (c + d) / 2 + .055)):
        SH.box(q[0], q[1], o0, o1, q[2], q[3])
    n = int((d - c - .2) / .055)
    for i in range(n):
        z = c + .10 + (d - c - .18) * (i + .5) / n
        if abs(z - (c + d) / 2) < .045:
            continue
        SH.extr([(o0 + .004, z + .018), (o0 + .010, z + .024), (o1 - .004, z - .018), (o1 - .010, z - .024)], x0 + .06, x1 - .06)


def shutters(SH, w, room_left, room_right):
    """Open shutters, half the window wide each, narrower where the wall has no room for that."""
    a, b, c, d, _ = w
    lw = (b - a) / 2
    for x0, x1 in ((a - min(lw, room_left) - .01, a - .01), (b + .01, b + min(lw, room_right) + .01)):
        if x1 - x0 >= .15:
            leaf(SH, x0, x1, c, d, .035, .07)


HINGE = .045     # a shutter hangs on the window frame, so the pair covers the opening less this much at each side


def true_shutters(SH, h, f, ws, door, W):
    """Every shutter is half its window wide. Open ones may lie over a neighbour's or cross the house line, as on Irving Place in 1909; closed ones fill the opening.
    <floor>_closed lists the windows, from the left, whose shutters are closed."""
    shut = {int(q) for q in (h.get(f + '_closed') or '').split('+') if q}
    lw = (ws[0][1] - ws[0][0]) / 2 - HINGE
    block = None      # the door frame stands out from the wall: a shutter stops there
    if door and f == 'f1':
        e = h['door_surround_x'], max(h['door_surround_width'], h['door_width']) / 2 + .05
        block = (e[0] - e[1], e[0] + e[1])
    last = -1e9
    pipe = {'left': PIPE_X, 'right': W - PIPE_X}.get(h.get('rain_pipe'))
    for i, (a, b, c, d, _) in enumerate(ws, 1):
        if i in shut:
            m = (a + b) / 2
            leaf(SH, a + HINGE, m - .002, c + .01, d - .01, -.075, -.045)
            leaf(SH, m + .002, b - HINGE, c + .01, d - .01, -.075, -.045)
            continue
        for x0, x1 in ((a - .01 - lw, a - .01), (b + .01, b + .01 + lw)):
            if block and x0 < block[1] and x1 > block[0]:
                x0, x1 = (max(x0, block[1]), x1) if x0 > block[0] else (x0, min(x1, block[0]))
            if x1 - x0 < .15:
                continue
            o = .035
            if x0 < last or x0 < 0:      # lies over the one beside it; the neighbour house leaves its right-hand one flat
                o = .073
            if pipe is not None and x0 - .05 < pipe < x1 + .05:      # rests on the rain pipe
                o = PIPE_O + PIPE_R + .004
            leaf(SH, x0, x1, c, d, o, o + .035)
            last = x1


PIPE_X, PIPE_O, PIPE_R = .10, .075, .038


def rain_pipe(P, h, W):
    """Tin pipe with a small head under the cornice, at one edge of the front, as in Hatfield 1844 and on Irving Place in 1909"""
    x = PIPE_X if h['rain_pipe'] == 'left' else W - PIPE_X
    top = h['cornice_bottom'] - .03
    p = P('rain_pipe', 'paint_stone')
    p.tube([(x, PIPE_O, AREA + .01), (x, PIPE_O, top - .16)], PIPE_R, 10)
    p.tube([(x, PIPE_O, top - .17), (x, PIPE_O, top - .10), (x, PIPE_O, top)], [PIPE_R + .003, .066, .070], 10)
    z = 1.2
    while z < top - .6:
        p.box(x - PIPE_R - .012, x + PIPE_R + .012, 0, PIPE_O + PIPE_R + .004, z, z + .035)
        z += 2.1


def rooms(RM, h, win, W, door):
    def room(x0, x1, z0, z1, d=4.):
        RM.poly((x0, -d, z0), (x1, -d, z0), (x1, -d, z1), (x0, -d, z1))
        RM.poly((x0, -d, z0), (x0, -d, z1), (x0, -.12, z1), (x0, -.12, z0))
        RM.poly((x1, -d, z0), (x1, -.12, z0), (x1, -.12, z1), (x1, -d, z1))
        RM.poly((x0, -d, z0), (x1, -d, z0), (x1, -.12, z0), (x0, -.12, z0))
        RM.poly((x0, -d, z1), (x1, -d, z1), (x1, -.12, z1), (x0, -.12, z1))
    fl = list(win)
    last = AREA
    for i, f in enumerate(fl):
        s, t = h[f + '_sill'], h[f + '_head']
        z0 = max(last + .05, s - (.08 if f == 'f1' else .75)) if f != 'base' else AREA + .05
        nxt = h[fl[i + 1] + '_sill'] if i + 1 < len(fl) else 1e9
        z1 = min(t + (.55 if f == 'f1' else .3), nxt - (.13 if f == 'base' else .80))
        z1 = max(z1, t + .03)
        last = z1
        cuts = [.05, W - .05]
        if door:
            mid = h['door_x'] + .5 * h['door_width'] + .45 if h['door_x'] < W / 2 else h['door_x'] - .5 * h['door_width'] - .45
            if not any(w[0] - .05 < mid < w[1] + .05 for w in win[f]):
                cuts = [.05, mid - .025, mid + .025, W - .05]
        for x0, x1 in zip(cuts[::2], cuts[1::2]):
            if any(x0 < (w[0] + w[1]) / 2 < x1 for w in win[f]):
                room(x0, x1, z0, z1)


# -------------------------------------------------------------------- ironwork at windows
def irons(P, h, win, W, flags):
    if win.get('base') and h.get('base_ironwork') == 'bars':
        g = P('basement_window_grilles', 'iron')
        for a, b, c, d, _ in win['base']:
            for k in range(8):
                x = a + .05 + (b - a - .1) * k / 7
                g.tube([(x, -.03, c + .02), (x, -.03, d - .02)], .0085, 6)
            for z in (c + .12, (c + d) / 2, d - .12):
                g.box(a, b, -.036, -.024, z - .012, z + .012)
    if h.get('f1_ironwork') == 'guard':
        g = P('parlour_window_guards', 'iron')
        for a, b, c, d, _ in win['f1']:
            o = -.05
            z0, z1 = c + .05, c + .68
            a, b = a + .01, b - .01
            for z in (z0, z0 + .09, z1 - .09, z1):
                g.box(a, b, o - .008, o + .008, z - .011, z + .011)
            for x in (a + .01, a + .1, b - .1, b - .01):
                g.box(x - .008, x + .008, o - .008, o + .008, z0, z1)
            n, xa, xb, za, zb = 5, a + .1, b - .1, z0 + .09, z1 - .09
            sx = (xb - xa) / n
            for k in range(-2, n + 1):
                for sgn in (1, -1):
                    q = []
                    for t in range(9):
                        x = xa + (k + t / 4) * sx
                        if xa - 1e-6 <= x <= xb + 1e-6:
                            q.append((x if sgn > 0 else xa + xb - x, o, za + (zb - za) * t / 8))
                    if len(q) > 1:
                        g.tube(q, .0105, 5)
    if h.get('f1_ironwork') == 'balcony':
        x0, x1, zf, zt = h['balcony_left'], h['balcony_right'], h['balcony_floor'], h['balcony_top']
        porch = h.get('balcony_kind') == 'iron_porch'
        s = P('balcony_floor', 'iron' if porch else 'brownstone', 0 if porch else .012)
        out = .95 if porch else .78
        # brackets stand on the wall between the basement windows, never on a window
        low = [(w[0] + w[1]) / 2 for w in win.get('base', [])]
        at = [x0 + .22] + [(p + q) / 2 for p, q in zip(low, low[1:]) if x0 + .8 < (p + q) / 2 < x1 - .8] + [x1 - .22]
        if porch:
            s.box(x0, x1, .0, out, zf - .06, zf)
            s.box(x0, x1, out - .03, out + .01, zf - .16, zf)
            for x in at:
                s.tube([(x, .02, zf - .75), (x, .10, zf - .45), (x, .35, zf - .20), (x, out - .06, zf - .08)], .022, 6)
                s.box(x - .02, x + .02, .0, .03, zf - .80, zf - .06)
        else:
            s.box(x0, x1, .0, out, zf - .13, zf)
            s.box(x0 + .05, x1 - .05, .0, out - .05, zf - .19, zf - .13)
        for x in ([] if porch else at):
            s.extr([(.0, zf - .62), (.08, zf - .60), (.16, zf - .42), (.55, zf - .30), (.58, zf - .19), (.0, zf - .19)], x - .10, x + .10)
        g = P('balcony_railing', 'iron')
        oo = out - .07
        for (xa, oa), (xb, ob) in (((x0 + .05, oo), (x1 - .05, oo)), ((x0 + .05, .06), (x0 + .05, oo)), ((x1 - .05, .06), (x1 - .05, oo))):
            ln = math.hypot(xb - xa, ob - oa)
            for z, r in ((zf + .07, .018), (zt - .02, .026)):
                g.box(min(xa, xb) - r, max(xa, xb) + r, min(oa, ob) - r, max(oa, ob) + r, z - .016, z + .016)
            n = max(2, round(ln / .14))
            for i in range(n + 1):
                x, o = xa + (xb - xa) * i / n, oa + (ob - oa) * i / n
                hh = zt - .04 - (zf + .08)
                g.tube([(x, o, zf + .08 + hh * t) for t in (0, .08, .16, .35, .55, .8, .9, 1)], [.022, .022, .012, .030, .020, .012, .022, .022], 6)
        flags.append('simplified: balcony ironwork is a plain pattern')
        if h.get('canopy_top'):
            canopy(P, h, x0, x1, out, [x0 + .06] + at[1:-1] + [x1 - .06])
            flags.append('simplified: porch roof brackets are plain')


def canopy(P, h, x0, x1, out, places):
    """A curved metal roof over the porch with a scalloped edge, on curved wall brackets."""
    lo, hi = h['canopy_bottom'], h['canopy_top']
    edge = lo + .16
    c = P('canopy', 'roof')
    n = 10
    line = [(out * 1.05 * t / n, hi - (hi - edge) * math.sin(t / n * math.pi / 2)) for t in range(n + 1)]     # hollow curve, steep at the wall
    line = [(o, edge + (hi - edge) * (1 - o / (out * 1.05)) ** 1.7) for o, _ in line]
    # the roof is narrower at the wall, so its ends slope too
    inset = lambda o: .45 * (1 - o / (out * 1.05)) ** 1.7
    rows = [[(x0 + inset(o), o, z), (x1 - inset(o), o, z)] for o, z in line]
    for (p0, p1), (q0, q1) in zip(rows, rows[1:]):
        c.poly(p0, p1, q1, q0)
        for a_, b_, e in ((p0, q0, x0), (p1, q1, x1)):
            c.poly(a_, b_, (e, b_[1], edge), (e, a_[1], edge))
    k = max(4, round((x1 - x0) / .22))
    w = (x1 - x0) / k
    for i in range(k):
        a = x0 + i * w
        c.prism([(a, edge + .01), (a + w, edge + .01), (a + w, lo + .07), (a + .80 * w, lo + .02), (a + .5 * w, lo), (a + .20 * w, lo + .02), (a, lo + .07)], out * 1.05 - .02, out * 1.05)
    p = P('canopy_brackets', 'iron')
    for x in places:
        p.box(x - .025, x + .025, .0, .035, lo - .62, lo + .30)
        p.tube([(x, .03, lo - .58), (x, .08, lo - .25), (x, .30, lo + .02), (x, out - .05, edge + .01)], .028, 8)


# -------------------------------------------------------------------- doorway
def entrance(P, h, dh, trim, flags):
    a, b, zs, oh, shape = dh
    kind = h['door_surround']
    sw, sx = h['door_surround_width'], h['door_surround_x']
    e0, e1 = sx - sw / 2, sx + sw / 2
    ct = h['door_surround_top']
    PO = .13
    rise = rise_of(shape, b - a)
    E = P('entrance_surround', trim, .006)
    if kind in ('pilasters', 'pediment', 'columns'):
        spring = oh
        for x0, x1 in ((e0, a + .03), (b - .03, e1)):
            if kind == 'columns':
                r = min(.17, (x1 - x0) / 2)
                x, o = (x0 + x1) / 2, .20
                E.box(x - r - .04, x + r + .04, -.02, o + r + .04, zs, zs + .14)
                hh = spring - .22 - zs - .14
                E.tube([(x, o, zs + .14 + hh * t) for t in (0, .03, .06, .5, .95, 1)], [r * 1.12, r * 1.12, r, r * .97, r * .86, r * .95], 20)
                E.box(x - r - .03, x + r + .03, -.02, o + r + .03, spring - .22, spring)
                E.box(x0, x1, -.02, .05, zs, spring)
                continue
            E.box(x0, x1, 0, PO, zs, spring - .16)
            E.box(x0 - .02, x1 + .02, 0, PO + .025, zs, zs + .16)
            E.box(x0 - .012, x1 + .012, 0, PO + .018, spring - .20, spring - .165)
            E.box(x0 - .02, x1 + .02, 0, PO + .03, spring - .13, spring - .085)
            E.box(x0 - .04, x1 + .04, 0, PO + .05, spring - .085, spring)
            E.box(x0, x1, 0, PO, spring - .17, spring - .12)
        if rise:   # stone between the round head and the square frame
            q = arc(a, b, oh, rise)
            E.band(q, [(x, oh + .02) for x, _ in q], -.02, PO - .04)
        out = PO if kind != 'columns' else .33
        ped = 0.
        if kind == 'pediment':
            ped = min(.62, (ct - oh) * .55)
        t = ct - ped
        z1 = min(oh + .20, oh + (t - oh) * .35)
        E.box(e0, e1, -.02, out, oh, z1)
        E.box(e0 - .015, e1 + .015, -.02, out + .022, z1, z1 + .035)
        E.box(e0, e1, -.02, out, z1 + .035, t - .17)
        xr = .20 if kind == 'pediment' else .23
        # a cap stops at the edge of the plot
        xl, xr = h.get('door_cap_left', max(.02, min(xr, e0))), h.get('door_cap_right', max(.02, min(xr, h['width'] - e1)))
        E.extr([(-.02, t - .17), (out + .02, t - .17), (out + .05, t - .14), (out + .17, t - .125), (out + .17, t - .06), (out + .20, t - .035), (out + .21, t), (-.02, t + .02)], e0 - xl, e1 + xr)
        if ped:
            m = (e0 + e1) / 2
            E.prism([(e0 - .1, t), (e1 + .1, t), (m, ct - .1)], -.02, out)
            E.band([(e0 - xl, t), (m, ct - .13), (e1 + xr, t)], [(e0 - xl, t + .13), (m, ct), (e1 + xr, t + .13)], -.02, out + .20)
        else:
            if h.get('door_block_height'):
                E.box(e0 - .036, e1 - .03, -.02, .045, ct, ct + h['door_block_height'])
    elif kind == 'arched':
        big = ct - oh > .54      # room for a hood over the arch: it stays as wide as the piers under it
        t = min(.34, max(.14, (sw - (b - a)) / 2 - (.12 if big else 0)))
        s = oh - rise
        E.band(arc(a, b, oh, rise, -.0), arc(a, b, oh, rise, t), -.02, PO)
        E.band(arc(a, b, oh, rise, t), arc(a, b, oh, rise, t + .10), -.02, PO + .16)
        for x0, x1 in ((a - t - (.13 if big else 0), a), (b, b + t + (.13 if big else 0))):
            E.box(x0, x1, -.02, PO, zs, s)
            E.box(x0 - .02, x1 + .02, -.02, PO + .03, zs, zs + .2)
            E.box(x0 - .03, x1 + .03, -.02, PO + .04, s - .12, s)
        m = (a + b) / 2
        E.prism([(m - .10, oh - .03), (m + .10, oh - .03), (m + .15, min(ct, oh + t + .25)), (m - .15, min(ct, oh + t + .25))], -.02, PO + .20)
        if big:   # an arched hood with two large scrolls in place of carved leaves
            E.band(arc(a, b, oh, rise, t + .04), arc(a, b, oh, rise, t + .15), -.02, PO + .28)
            half = .076 if h.get('shutter_fit') == 'true' else .08      # .08 lies in one plane with the pier and draws a black mark
            for x in (a - t - .05, b + t + .05):
                E.extr([(-.02, s - .50), (.08, s - .50), (.14, s - .28), (PO + .26, s - .02), (PO + .26, s + .06), (-.02, s + .06)], x - half, x + half)
            for sg in (-1, 1):
                pts = []
                for i in range(19):
                    ang = i / 18 * 1.8 * math.pi
                    r = .26 * (1 - i / 18 * .8)
                    pts.append((m + sg * (.33 + r * math.cos(ang) * -1), PO + .16, oh + t + .22 + r * math.sin(ang)))
                E.tube(pts, [.10 - .003 * i for i in range(19)], 8)
        flags.append('simplified: carved door frame is plain')
    elif kind == 'plain':
        E.box(a - .14, b + .14, -.10, .035, oh, min(ct, oh + .25))
    E.box(min(e0, a - .1), max(e1, b + .1), -.45, PO + .03, zs - .20, zs)   # door sill block
    # inside the opening
    R = h['door_recess']
    dl, dr = a + .03, b - .03
    zt = oh - (0 if not rise else rise * .02)
    fan_inside = h['door_transom'] == 'fan' and not rise
    th = min(zs + 2.17, oh - .28) if not rise else min(zs + 2.55, oh - rise - .02)
    if h['door_transom'] == 'none':
        th = oh - .05
    j = P('doorway_lining', 'paint_sash', .003)
    side_top = oh if not rise else oh - rise
    for x, sg in ((dl, 1), (dr, -1)):
        j.box(min(x - sg * .04, x), max(x - sg * .04, x), -R - .1, 0, zs, side_top)
        n = max(1, int((R - .13) / .056))
        for k in range(n):
            o = -.075 - .056 * k
            j.tube([(x + sg * .014, o, zs + .13), (x + sg * .014, o, th)], .020, 10)
        j.box(min(x, x + sg * .05), max(x, x + sg * .05), -R + .06, -.03, zs, zs + .12)
        j.box(min(x, x + sg * .06), max(x, x + sg * .06), -R + .05, -.02, th, th + .07)
    if not rise:
        j.box(dl, dr, -R - .1, 0, oh - .03, oh)
    else:
        q = arc(a, b, oh, rise)
        j.band(arc(a + .03, b - .03, oh - .03, rise - .0 if shape != 'arched' else (b - a) / 2 - .03), q, -R - .1, 0)
    j.box(dl, dr, -R - .02, -R + .10, th, th + .10)
    j.box(dl, dl + .07, -R - .02, -R + .05, zs, side_top)
    j.box(dr - .07, dr, -R - .02, -R + .05, zs, side_top)
    x0, x1 = dl + .07, dr - .07
    o, xm = -R, (x0 + x1) / 2
    d = P('front_door', 'paint_door', .004)
    leaves = [(x0, x1)] if h['door_leaf'] == 'single' else [(x0, xm - .004), (xm + .004, x1)]
    if h['door_leaf'] == 'single' and x1 - x0 > 1.12:   # narrow strips either side of a single leaf
        k = (x1 - x0 - 1.05) / 2
        j.box(x0, x0 + k, -R - .04, -R + .03, zs, th)
        j.box(x1 - k, x1, -R - .04, -R + .03, zs, th)
        leaves = [(x0 + k, x1 - k)]
    for l0, l1 in leaves:
        d.box(l0, l1, o - .06, o, zs + .01, th)
        lm = (l0 + l1) / 2
        cols = ((l0 + .10, lm - .045), (lm + .045, l1 - .10)) if h['door_leaf'] == 'single' else ((l0 + .09, l1 - .09),)
        for a_, b_ in cols:
            for c0, c1 in ((zs + .24, zs + .92), (zs + 1.10, th - .13)):
                for q in ((a_, b_, c0, c0 + .03), (a_, b_, c1 - .03, c1), (a_, a_ + .03, c0, c1), (b_ - .03, b_, c0, c1)):
                    d.box(q[0], q[1], o - .01, o + .018, q[2], q[3])
                d.box(a_ + .06, b_ - .06, o - .01, o + .010, c0 + .06, c1 - .06)
    kx = leaves[0][1] - .055
    k = P('door_knob_and_plate', 'brass', .002)
    k.box(kx - .02, kx + .02, o, o + .006, zs + .95, zs + 1.11)
    k.tube([(kx, o, zs + 1.03), (kx, o + .05, zs + 1.03)], .010, 10)
    k.tube([(kx, o + .042, zs + 1.03), (kx, o + .05, zs + 1.03), (kx, o + .066, zs + 1.03), (kx, o + .078, zs + 1.03)], .026, 14)
    if h['door_transom'] != 'none':
        g = P('transom_glass', 'glass')
        g2 = P('transom_bars', 'paint_sash')
        z0 = th + .1
        if rise:   # half-round light in the arch
            q = arc(dl + .02, dr - .02, oh - .05, rise - .05)
            g.prism([(dl + .02, z0), (dr - .02, z0)] + q[::-1], -R - .004, -R)
            mz = max(z0, oh - rise)
            for t in range(1, 6) if h['door_transom'] == 'fan' else ():
                an = math.pi * t / 6
                r = rise - .06
                g2.tube([(xm + .16 * math.cos(an), -R, mz + .16 * math.sin(an)), (xm + r * math.cos(an), -R, mz + r * math.sin(an))], .011, 5)
            if h['door_transom'] == 'fan':
                g2.tube([(xm + .16 * math.cos(math.pi * t / 8), -R, mz + .16 * math.sin(math.pi * t / 8)) for t in range(9)], .011, 5)
            else:
                g2.box(xm - .02, xm + .02, -R - .012, -R + .012, z0, oh - .05)
        else:
            g.box(x0, x1, -R - .004, -R, z0, oh - .03)
            if fan_inside:   # wooden arch inside a square stone opening
                r = min(oh - .05 - z0, (x1 - x0) / 2) * .98
                q = arc(x0, x1, oh - .05, r)
                g2.band(q, [(x, oh - .03) for x, _ in q], -R - .012, -R + .03)
                for t in range(1, 6):
                    an = math.pi * t / 6
                    g2.tube([(xm + .14 * math.cos(an), -R, z0 + .10 * math.sin(an)), (xm + (x1 - x0) / 2 * .97 * math.cos(an), -R, z0 + r * .97 * math.sin(an))], .010, 5)
            else:
                for q in (1, 2):
                    xx = x0 + (x1 - x0) * q / 3
                    g2.box(xx - .011, xx + .011, -R - .012, -R + .012, z0, oh - .03)
    y, top, back = P('hall_behind', 'plaster', flat=True), oh + .02, -R - 4.
    y.poly((dl, back, zs), (dr, back, zs), (dr, back, top), (dl, back, top))
    for x in (dl, dr):
        y.poly((x, back, zs), (x, back, top), (x, -R - .02, top), (x, -R - .02, zs))
    for z in (zs, top):
        y.poly((dl, back, z), (dr, back, z), (dr, -R - .02, z), (dl, -R - .02, z))


# -------------------------------------------------------------------- steps
def stoop(P, h, dh, trim, flags):
    zs = h['door_sill']
    if h['entry'] == 'street_level':
        return (dh[0] - .1, dh[1] + .1)
    n = int(h['stoop_steps']) - 1          # the last riser is the door sill
    top = h.get('stoop_top') or zs * n / (n + 1)
    rise = h.get('stoop_riser') or top / n
    cx, sw = h['stoop_x'], h['stoop_width'] / 2
    x0, x1 = cx - sw, cx + sw
    o0 = .40
    edges = [top - rise * i for i in range(n)]
    s = P('stoop_steps', trim, .012)
    s.box(x0, x1, .03, o0 - .03, AREA, edges[0] - .05)
    s.box(x0 - .03, x1 + .03, .03, o0, edges[0] - .055, edges[0])
    for i, z in enumerate(edges[1:], 1):
        oo = o0 + TREAD * i
        s.box(x0, x1, oo - TREAD - .03, oo - .03, -.2 if i > 3 else AREA, z - .05)
        s.box(x0 - .03, x1 + .03, oo - TREAD - .05, oo, z - .052, z)
    kind = h['stoop_rail']
    end = o0 + TREAD * (n - 1)
    line = lambda o: top - max(0, o - o0) * rise / TREAD      # a line through the step edges
    if kind == 'none':
        return (x0, x1)
    if kind == 'stone':
        for a, b in ((x0 - .16, x0 + .02), (x1 - .02, x1 + .16)):
            s.extr([(.03, AREA), (.03, top + .55), (o0, top + .55), (end - .1, line(end - .1) + .55), (end + .12, line(end) + .45), (end + .12, -.2)], a, b)
            s.box(a - .04, b + .04, end - .02, end + .30, -.2, 1.05)
            s.box(a - .07, b + .07, end - .05, end + .33, 1.05, 1.13)
        return (x0 - .16, x1 + .16)
    r = P('stoop_railings', 'iron')
    if kind == 'other':
        flags.append('simplified: stoop railing is a plain pattern')
    for side in (-1, 1):
        X = x0 + .02 if side < 0 else x1 - .02
        zw = zs + .61
        e = end - .28
        slope = [.86, 1.32, 1.50]
        pts = [(.05, zw), (.30, zw), (o0 + .02, zw - .07)] + [(o0 + (e - o0) * t, line(o0 + (e - o0) * t) + .735) for t in (.38, .75, .90, 1.)]
        rail = [(X, o, z) for o, z in pts]
        # the outward scroll needs room; at the edge of the plot the rail ends in a post
        scroll = kind == 'iron_scroll' and x0 - .60 > -.35 and x1 + .60 < h['width'] + .35
        if scroll:
            ze = max(1.03, pts[-1][1] - .15)
            ex = .30
            q = [(X + side * ex * (1 - math.cos(a)), e + .34 * math.sin(a), pts[-1][1] - (pts[-1][1] - ze) * math.sin(a)) for a in (t / 8 * math.pi / 2 for t in range(1, 9))]
            xs, ys = q[-1][0], q[-1][1]
            curl = []
            for t in range(1, 26):
                a = t / 25 * 2.6 * math.pi
                rad = .17 * (1 - t / 25 * .72)
                curl.append((xs + side * rad * math.sin(a), ys - .17 + rad * math.cos(a), ze))
            r.tube(rail + q + curl, .019, 8)
            path = rail + q
        else:                                    # straight rail to an end post
            zp = line(end) + .80
            path = rail + [(X, end + .02, line(end) + .72)]
            r.tube(path, .022 if kind != 'other' else .03, 8)
            w = .05 if kind != 'other' else .09
            r.box(X - w, X + w, end + .02, end + .02 + 2 * w, 0, zp + .12)
            r.box(X - w - .02, X + w + .02, end, end + .04 + 2 * w, zp + .12, zp + .16)
            r.tube([(X, end + .02 + w, zp + .16 + .11 * t) for t in (0, .15, .35, .6, .85, 1)], [.02, .045, .062, .058, .035, .004], 10)
        r.tube([(x, o, max(z - .74, .20)) for x, o, z in path], .010, 6)
        r.tube([(x, o, z - .09) for x, o, z in path], .007, 6)
        dist, prev, nxt = 0, path[0], .03
        gap = .085 if kind != 'other' else .13
        for pt in path[1:]:
            seg = math.dist(prev, pt)
            while nxt <= dist + seg:
                t = (nxt - dist) / seg
                x, o, zz = [prev[i] + (pt[i] - prev[i]) * t for i in range(3)]
                i = max(0, math.ceil((o - o0) / TREAD))
                zb = edges[i] if i < n and abs(x - X) < .02 else 0
                if kind == 'other':
                    hh = zz - .02 - zb
                    r.tube([(x, o, zb + hh * u) for u in (0, .1, .18, .4, .6, .85, 1)], [.022, .022, .012, .030, .020, .012, .020], 6)
                else:
                    r.box(x - .006, x + .006, o - .006, o + .006, zb, zz - .01)
                if scroll:
                    m, w = zz - .40, .034
                    r.tube([(x, o + w * math.sin(a), m + .085 * math.cos(a)) for a in [6.2832 * i / 12 for i in range(13)]], .0045, 5)
                nxt += gap
            dist += seg
            prev = pt
        if scroll:
            for t in range(10):
                a = t / 10 * 2 * math.pi
                r.box(xs + .16 * math.cos(a) - .006, xs + .16 * math.cos(a) + .006, ys - .17 + .16 * math.sin(a) - .006, ys - .17 + .16 * math.sin(a) + .006, .02, ze)
            r.box(xs - .02, xs + .02, ys - .19, ys - .15, 0, ze + .02)
            r.tube([(xs + .16 * math.cos(a), ys - .17 + .16 * math.sin(a), .22) for a in [6.2832 * i / 16 for i in range(17)]], .010, 6)
    return (x0, x1)


# -------------------------------------------------------------------- front yard and fence
def fence(f, x0, x1, o, z0, h, spear=True):
    n = max(1, round((x1 - x0) / .115))
    for z in (z0 + .09, z0 + h - .13):
        f.box(x0, x1, o - .016, o + .016, z - .006, z + .006)
    for k in range(n + 1):
        x = x0 + (x1 - x0) * k / n
        f.box(x - .0075, x + .0075, o - .0075, o + .0075, z0, z0 + h - (.06 if spear else .02))
        if not spear:
            continue
        i = len(f.v)
        t = z0 + h
        f.v += [(x - .016, -o, t - .06), (x, -o - .012, t - .06), (x + .016, -o, t - .06), (x, -o + .012, t - .06), (x, -o, t + .03), (x, -o, t - .10)]
        f.f += [(i + a, i + (a + 1) % 4, i + 4) for a in range(4)] + [(i + (a + 1) % 4, i + a, i + 5) for a in range(4)]
    if not spear:
        f.box(x0, x1, o - .02, o + .02, z0 + h - .03, z0 + h)


def yard(P, h, W, steps, rnd):
    a = P('areaway', 'brownstone', .01)
    a.box(0, W, .03, FENCE_O, AREA - .1, AREA)
    has = h['fence'] != 'none'
    f = P('areaway_fence', 'iron')
    spear = h['fence'] != 'iron_plain'
    if steps is None:
        runs = [(0., W, 0., 0.)]
    else:
        x0, x1 = steps
        near, far = (.12, .62) if h['stoop_rail'] == 'iron_scroll' else (.14, .14)
        left_small = x0 < W - x1
        runs = [(0., x0, 0., near if left_small else far), (x1, W, far if left_small else near, 0.)]
    for xa, xb, ga, gb in runs:
        if xb - xa < .2:
            continue
        a.box(xa + (.08 if ga else 0), xb - (.08 if gb else 0), FENCE_O - .11, FENCE_O + .13, -.3, .10)
        fa, fb = xa + ga, xb - gb
        if fb - fa < .12 or not has:
            continue
        fence(f, fa, fb, FENCE_O, .10, .98, spear)
        for x, g in ((fa, ga), (fb, gb)):
            if g > .2 or (steps is None or not g) and fb - fa > 1.:
                k = {fa: .024, fb: -.024}[x] if h.get('shutter_fit') == 'true' and x in (0., W) else 0      # two houses' end posts must not stand in one place
                f.box(x + k - .02, x + k + .02, FENCE_O - .02, FENCE_O + .02, 0, 1.15)
    if steps is not None:
        x0, x1 = steps
        if W - x1 > 1.6:
            a.box(x1 + .35, x1 + 1.15, FENCE_O - .42, FENCE_O - .11, AREA, AREA + .2)
        elif x0 > 1.6:
            a.box(x0 - 1.15, x0 - .35, FENCE_O - .42, FENCE_O - .11, AREA, AREA + .2)
