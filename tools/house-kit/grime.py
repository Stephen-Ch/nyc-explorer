"""How worn everything looks. Stephen picked "Heavily worn" on Dec 24 2026 after seeing one street clean, lightly and heavily worn.
street.py calls bake() once per session: one picture per surface, 8 m wide and 20 m high, with stains, rain runs and mud where the wall meets the street.
The houses only point at a place in those pictures, so wear costs no time per house. Evidence and guesses: the Claude Doc "Why the 1854 houses look the way they do"."""
import math
import os
import random

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)) + '/tex/'
LEVEL = 1.
WIDE, HIGH, LOW = 8., 20., -1.5                     # metres one picture covers, and the height its lower edge stands for
ROAD, FLAGS = 36., 18.                              # metres after which the road and the sidewalk repeat
MUD, DIRT = np.array((.085, .058, .036), 'f4'), np.array((.045, .036, .028), 'f4')
WALL = ('brick', 'brick_plain', 'brick_dark', 'brick_red', 'brick_brown', 'brick_orange', 'brick_deep', 'brick_painted', 'paint_white', 'paint_drab', 'ashlar', 'plaster')
STONE = ('brownstone', 'marble', 'bluestone', 'paint_stone')
PAINT = ('paint_shutter', 'paint_door', 'paint_sash', 'iron')
ALL = WALL + STONE + PAINT + ('street', 'flags', 'streak')
SIZE = {n: (2048, 4096) for n in WALL + STONE} | {n: (512, 1024) for n in PAINT}


def linear(a):
    a = np.arange(256, dtype='f4')[a] / 255 if a.dtype == np.uint8 else a
    return np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4).astype('f4')


def screen(v):
    v = np.clip(v, 0, 1)
    return np.round(255 * np.where(v <= .0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - .055)).astype('uint8')


LIN = linear(np.arange(256, dtype=np.uint8))


def step(v, lo, hi):
    t = np.clip((v - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def grow(a, w, h):
    return a if a.shape == (h, w) else np.asarray(Image.fromarray(np.pad(a, 4, 'wrap').astype('f4')).resize((w, h), Image.BICUBIC, box=(4, 4, 4 + a.shape[1], 4 + a.shape[0])))


def noise(seed, wide, high, fx, fz, w, h, octaves=5, rough=.6):
    """Clouds that repeat without a seam. fx, fz: spots per metre across and up. Mean .5, spread like Blender's."""
    r, out, amp = np.random.default_rng(seed), np.zeros((h, w), 'f4'), 1.
    for k in range(octaves):
        nx, nz = max(1, round(wide * fx * 2 ** k)), max(1, round(high * fz * 2 ** k))
        if nx > w or nz > h:
            break
        out += amp * grow(r.random((nz, nx), 'f4'), w, h)
        amp *= rough
    return (.5 + .115 * (out - out.mean()) / out.std()).astype('f4')


def tiled(name, w, h, across, up, srgb=True):
    """A repeating picture laid over the whole sheet"""
    im = Image.open(HERE + name).convert('RGB')
    s = im.resize((round(w / across), max(round(h / up), 8)), Image.LANCZOS)
    big = Image.new('RGB', (s.width * across, s.height * up))
    for i in range(across):
        for j in range(up):
            big.paste(s, (i * s.width, j * s.height))
    return np.asarray(big if big.size == (w, h) else big.resize((w, h), Image.LANCZOS))


def lay(c, k, col):
    """Covers c with col where k is 1"""
    k = k[..., None]
    return c * (1 - k) + col * k


def save(a, path, q=90):
    Image.fromarray(a).save(path, quality=q, subsampling=0)


def maps(w, h, L):
    n = lambda seed, fx, fz, *a: noise(seed, WIDE, HIGH, fx, fz, w, h, *a)
    big, fine = n(1, .45, .45, 4), n(2, 5., 5., 6)
    z = (HIGH + LOW - (np.arange(h, dtype='f4') + .5) / h * HIGH)[:, None]
    high = .8 * (.55 + .45 * L)
    return dict(tone=(1 - .46 * L) + (.58 * L) * step(.65 * big + .35 * fine, .28, .70), chalk=.45 + .55 * step(.3 * big + .7 * fine, .30, .70), run=step(n(3, 5., .22, 4, .55), .54, .80), dull=step(n(4, .8, .8, 5), .25, .75),
                soot=step(n(5, 1.6, 1.1, 5, .7), .30, .85), mud=(1 - step(z + (n(6, 4., 4., 5) - .5) * 1.6 * high, 0, high)) * .8 * L)


def skin(name, spec, m, L):
    w, h = SIZE[name]
    if spec.get('tex'):
        across, up = max(1, round(WIDE / spec['tile'])), max(1, round(HIGH / spec['tile']))
        c = LIN[tiled(spec['tex'] + '_diff.jpg', w, h, across, up)]
    else:
        c = np.broadcast_to(np.array(spec['col'], 'f4'), (h, w, 3))
    if name in PAINT:
        if name != 'iron':                          # sun-bleached, chalky
            c = lay(c, m['chalk'] * .38 * L, np.array((.30, .33, .28) if name == 'paint_shutter' else (.42, .38, .31), 'f4'))
        c = lay(c, m['soot'] * .30 * L, DIRT)
    else:
        c = c * m['tone'][..., None]
        c = lay(c, m['run'] * (.40 if name in WALL else .50) * L, DIRT)
        c = lay(c, m['soot'] * .25 * L, DIRT)          # stands in for the dirt in corners of the free test, which Unreal has no surface for
        if name in WALL:                            # sun and rain have dulled the red here and there
            g = c.mean(2, keepdims=True)
            c = g + (c - g) * (1 - .34 * L * m['dull'])[..., None]
    return screen(lay(c, m['mud'], MUD))


def road(folder, L):
    """Rounded stones with mud between and over them, dark wheel lines, puddles by the kerb. Out from the front wall: 4.5 to 13.8 m, bottom row first"""
    w, h, deep = 8192, 2048, 9.3
    q = lambda a: grow(a, w, h)
    n = lambda seed, fx, fz, o=5, r=.6, k=2: q(noise(seed, ROAD, deep, fx, fz, w // k, h // k, o, r))
    out = 13.8 - (np.arange(h, dtype='f4') + .5)[:, None] / h * deep
    c, nor = LIN[tiled('cobble_diff.jpg', w, h, 18, 5)], tiled('cobble_nor.jpg', w, h, 18, 5)
    joint = 1 - step(c @ np.array((.2126, .7152, .0722), 'f4'), .05, .22)
    gut = np.maximum(1 - step(out, 4.6, 5.9), step(out, 12.4, 13.7))
    wob = out + (n(11, .16, .16, 2, .6, 8) - .5) * 1.6
    rut = np.zeros((h, w), 'f4')
    for at in (6.3, 7.75, 10.4, 11.85):
        rut = np.maximum(rut, 1 - step(np.abs(wob - at), .10, .34))
    v = .62 * n(12, .55, .55, 6, .62) + .38 * n(13, 5., 5., 6, .7)
    lo = .70 - .21 * L
    mud = step(v + .16 * gut + .20 * joint + .05 * rut, lo, lo + .11)
    col = LIN[tiled('mud_diff.jpg', w, h, 15, 4)] * np.array((.36, .30, .25), 'f4')
    col = lay(col, rut * .45, np.array((.030, .022, .015), 'f4'))
    low = n(14, .42, .42, 3, .5) + .10 * gut + .055 * rut
    wet = step(low + (n(15, 4., 4.) - .5) * .06, .645, .672)
    damp = step(low, .60 - .06 * L, .72 - .06 * L)
    c = lay(lay(c, v * .5 * L, MUD), mud, col)
    c = lay(lay(c, damp * .5, np.array((.028, .021, .015), 'f4')), wet, np.array((.020, .016, .012), 'f4'))
    save(screen(c), folder + '/worn_street_diff.jpg')
    a = lay(nor.astype('f4'), mud, tiled('mud_nor.jpg', w, h, 15, 4).astype('f4'))
    a = lay(a, step(wet, .25, .6), np.array((128, 128, 255), 'f4'))
    save(np.round(a).astype('uint8'), folder + '/worn_street_nor.jpg')
    k = step(wet, .94, .985)
    save(np.round(255 * ((.92 - .50 * damp) * (1 - k) + .10 * k)).astype('uint8'), folder + '/worn_street_rough.jpg')


def flags(folder, L):
    """Bluestone sidewalk. Rows from the bottom: 1.5 to 4.5 m out, then 13.9 to 18.9 m out"""
    w, h = 4096, 2048
    n = lambda seed, f, o=5, r=.6: noise(seed, FLAGS, 8., f, f, w, h, o, r)
    y = (8. - (np.arange(h, dtype='f4') + .5) / h * 8.)[:, None]
    kerb = np.maximum(step(y, .7, 3.) * (y < 3.), (1 - step(y, 3., 5.)) * (y >= 3.))
    c = LIN[tiled('bluestone_diff.jpg', w, h, 8, 3)] * (1 - .30 * L + .36 * L * step(n(21, .9, 2), .38, .62))[..., None]
    v = .7 * n(22, .9, 7, .65) + .3 * n(23, 9., 5, .7)
    mud = step(v + kerb * (.10 + .05 * L), .66 - .17 * L, .80 - .13 * L) * (.50 + .42 * L)
    t = n(24, 3.)[..., None]
    save(screen(lay(c, mud, np.array((.055, .04, .026), 'f4') * (1 - t) + np.array((.115, .088, .06), 'f4') * t)), folder + '/worn_flags_diff.jpg')
    save(tiled('bluestone_nor.jpg', w, h, 8, 3), folder + '/worn_flags_nor.jpg')


def streak(folder, L):
    """Dirt that rain has carried down the wall, on nothing: upper half four kinds for below a sill, lower half one 8 m wide for below the cornice"""
    w, h = 2048, 1024
    a = np.zeros((h, w), 'f4')
    up = 1 - (np.arange(512, dtype='f4')[:, None] + .5) / 512      # 1 at the sill
    for k in range(5):
        n = 512 if k < 4 else w
        run = step(noise(31 + k, 1.2 if k < 4 else 8., 1.2, 9., .30, n, 512, 5, .72), .42, .60)
        u = (np.arange(n, dtype='f4') + .5) / n
        side = step(u, 0, .16) * step(1 - u, 0, .16) * (.35 + .65 * step(np.abs(u - .5), .25, .42)) if k < 4 else 1.
        a[(512 if k == 4 else 0):(1024 if k == 4 else 512), (0 if k == 4 else k * 512):(w if k == 4 else k * 512 + 512)] = up ** 1.2 * run * side * (.95 if k < 4 else .6) * L
    im = np.dstack([np.broadcast_to(screen(DIRT), (h, w, 3)), np.round(255 * a).astype('uint8')])
    Image.fromarray(im, 'RGBA').save(folder + '/worn_streak_diff.png')


def bake(folder, specs, L=LEVEL):
    """All worn pictures of a session, about a minute"""
    os.makedirs(folder, exist_ok=True)
    m, done = {}, set()
    for name in WALL + STONE + PAINT:
        s, size = specs[name], SIZE[name]
        if size not in m:
            m = {size: maps(*size, L)}
        save(skin(name, s, m[size], L), '%s/worn_%s_diff.jpg' % (folder, name))
        base = s.get('base') or s.get('tex')
        if base and base not in done:
            done.add(base)
            save(tiled(base + '_nor.jpg', *size, max(1, round(WIDE / s['tile'])), max(1, round(HIGH / s['tile']))), '%s/worn_%s_nor.jpg' % (folder, base))
    road(folder, L)
    flags(folder, L)
    streak(folder, L)


def connect(nt, b, name, spec, folder):
    """One worn surface in Blender's terms; street.glb carries it to Unreal"""
    import bpy

    def img(f, srgb):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load('%s/worn_%s' % (folder, f), check_existing=True)
        if not srgb:
            t.image.colorspace_settings.name = 'Non-Color'
        return t.outputs
    c = img(name + ('_diff.png' if name == 'streak' else '_diff.jpg'), True)
    nt.links.new(c[0], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = {'streak': .95, 'flags': .88, 'paint_door': .7, 'paint_sash': .8, 'paint_shutter': .85, 'iron': .75}.get(name, .9)
    if name == 'streak':
        nt.links.new(c[1], b.inputs['Alpha'])
        return
    if name == 'street':
        nt.links.new(img('street_rough.jpg', False)[0], b.inputs['Roughness'])
    if name in PAINT or not spec.get('tex'):
        return
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs[0].default_value = spec.get('nor', 1.)
    nt.links.new(img((name if name in ('street', 'flags') else spec.get('base') or spec['tex']) + '_nor.jpg', False)[0], nm.inputs[1])
    nt.links.new(nm.outputs[0], b.inputs['Normal'])


def place(name):
    """Which spot of the picture a point of a surface shows: a function of the point, the way its face looks (0 side, 1 front, 2 top), and the back edge of the face"""
    if name == 'street':
        return lambda c, a, low, shift: (c.x / ROAD, (-c.y - 4.5) / 9.3)
    if name == 'flags':
        return lambda c, a, low, shift: (c.x / FLAGS, (min(-c.y, 4.5) - 1.5) / 8. if low > -9. else (3. + min(-c.y, 18.85) - 13.9) / 8.)
    if name in ALL and name != 'streak':
        return lambda c, a, low, shift: (((c.y if a == 0 else c.x) + shift) / WIDE, (c.z - LOW + (c.y - low if a == 2 else 0.)) / HIGH)
    return None


def shift_of(house):
    return random.Random('stains ' + house).random() * WIDE


def quad(p, x0, x1, z0, z1, u0, u1, v0, v1, o=.007):
    p.poly((x0, o, z0), (x1, o, z0), (x1, o, z1), (x0, o, z1))
    p.uv += [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def streaks(p, h, win, fz, door):
    """Rain dirt below every upper sill and below the cornice. It stops short of the window underneath."""
    r, floors = random.Random('rain ' + h['house_id']), [f for f in win if f != 'base']
    for f in floors:
        z = h[f + '_sill'] - (h.get(f + '_sill_height') or .1)
        for x0, x1, *_ in win[f]:
            m, w = (x0 + x1) / 2, (x1 - x0) * .60
            under = [q[3] for g in floors for q in win[g] + ([door] if door and g == 'f1' else []) if q[3] < z and q[0] < m + w and q[1] > m - w]
            long = min(r.uniform(.6, 1.25) * (.7 + .4 * LEVEL), z - h['base_height'] - .02, z - max(under, default=-9) - .02)
            if long > .15 and m - w > .01 and m + w < h['width'] - .01:
                k = r.randrange(4)
                quad(p, m - w, m + w, z - long, z, k / 4 + .002, k / 4 + .248, .502, .998)
    top = max((q[3] for g in floors for q in win[g]), default=0)
    long, u = min(1.1, fz - top - .02), r.random()
    if long > .15:
        quad(p, .02, h['width'] - .02, fz - long, fz, u, u + h['width'] / 8, .002, .498)


# -------------------------------------------------------------------- what lies in the street
def lump(p, at, r, rnd, flat=.7, a=8, b=5):
    """A small uneven ball"""
    k, tw = len(p.v), rnd.random() * 6
    for i in range(b + 1):
        for j in range(a):
            t, u = math.pi * i / b, 2 * math.pi * j / a + tw
            q = r * rnd.uniform(.82, 1.15)
            p.v.append((at[0] + q * math.sin(t) * math.cos(u), -at[1] + q * math.sin(t) * math.sin(u), at[2] + q * flat * math.cos(t)))
    p.f += [(k + i * a + j, k + (i + 1) * a + j, k + (i + 1) * a + (j + 1) % a, k + i * a + (j + 1) % a) for i in range(b) for j in range(a)]


def road_height(o):
    return -.17 + .10 * (1 - ((o - 9.15) / 4.65) ** 2)


def litter(Part, mats, x0=-16., x1=46.):
    """Horse droppings and straw on the road, small rubbish by the kerb, as writers of the 1850s complained of"""
    rnd = random.Random(11)
    p = Part('S_droppings', 'dung')
    for _ in range(int((x1 - x0) * .7)):
        x, o = rnd.uniform(x0, x1), rnd.choice((7.0, 11.1)) + rnd.gauss(0, .75)
        for _ in range(rnd.randint(5, 13)):
            r, q = rnd.uniform(.022, .042), o + rnd.gauss(0, .07)
            lump(p, (x + rnd.gauss(0, .085), q, road_height(q) + r * rnd.uniform(.4, 1.3)), r, rnd)
    p.done(mats)
    p = Part('S_straw', 'straw', flat=True)
    spots = [(rnd.uniform(x0, x1), rnd.choice((4.9, 5.2, 6.9, 9.2, 11., 13.4)), rnd.uniform(.25, 1.1)) for _ in range(33)]
    for _ in range(7000):
        sx, so, w = rnd.choice(spots)
        x, o = rnd.gauss(sx, w), rnd.gauss(so, w * .4)
        if not 4.55 < o < 13.75:
            continue
        a, n, z = rnd.uniform(0, math.pi), rnd.uniform(.025, .095), road_height(o) + rnd.uniform(.006, .02)
        dx, do = math.cos(a) * n, math.sin(a) * n
        ex, eo = -math.sin(a) * .0025, math.cos(a) * .0025
        p.poly((x - dx - ex, o - do - eo, z), (x + dx - ex, o + do - eo, z + rnd.uniform(-.002, .01)), (x + dx + ex, o + do + eo, z + rnd.uniform(-.002, .01)), (x - dx + ex, o - do + eo, z))
    p.done(mats)
    p = Part('S_rubbish', 'rubbish')
    for _ in range(430):
        r, side = rnd.uniform(.008, .032), rnd.choice((4.62, 4.75, 13.6))
        o = side + abs(rnd.gauss(0, .16)) * (1 if side < 9 else -1)
        lump(p, (rnd.uniform(x0, x1), o, road_height(o) + r * .5), r, rnd, .5)
    p.done(mats)


def barrel(W, I, A, x, o, rnd, r=.24, h=.74):
    """An old barrel full of coal ashes, put out on the footpath, as William Chambers saw them in 1853"""
    W.tube([(x, o, z * h) for z in (0, .15, .3, .5, .7, .85, 1.)], [r * q for q in (.84, .92, .975, 1., .975, .92, .84)], 28)
    for z in (.1, .3, .7, .92):
        q = r * (.84 + .16 * (1 - (2 * z - 1) ** 2)) + .008
        I.tube([(x, o, z * h - .016), (x, o, z * h + .016)], q, 28)
    lump(A, (x, o, h - .02), r * .78, rnd, .55, 18, 9)


def barrels(Part, mats):
    """Left of the house and right of it, never in front of its door"""
    rnd = random.Random(5)
    for tag, spots in (('L', ((-1.0, 4.05), (-1.62, 3.98), (-9.4, 4.0))), ('R', ((1.3, 4.05), (8.0, 4.0), (8.55, 4.08), (14.2, 4.0)))):
        W, I, A = Part(tag + '_ash_barrels', 'old_wood'), Part(tag + '_barrel_hoops', 'hoop'), Part(tag + '_ashes', 'ash')
        for x, o in spots:
            barrel(W, I, A, x, o, rnd, rnd.uniform(.21, .25), rnd.uniform(.66, .78))
        for p in (W, I, A):
            p.done(mats)
