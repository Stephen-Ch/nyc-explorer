"""Geometry helpers for the house kit. x = metres right of the left edge of the front, o = metres OUT from the front wall, z = above pavement."""
import math
import os

import bpy  # first: it brings bmesh and mathutils with it
import bmesh
from mathutils import Vector

import grime

HERE = os.path.dirname(os.path.abspath(__file__))
WORN = os.environ.get('KIT_WEAR', '1') != '0'      # Dec 24 2026: every surface as worn as Stephen picked (grime.py); 0 = clean, as before
WORN_AT = ''        # folder with the worn pictures that street.py makes
SHIFT = 0.          # metres the worn pictures are moved sideways, so that two houses never show the same stains
# name: picture set (base = the set its bump and roughness come from; bake.py makes the colored ones), colour, roughness, metres per picture, bump strength, roughness picture, metal, glass
MATERIALS = {
    'brick': dict(tex='brick', tile=4., rtex=True, nor=.9),
    'brick_plain': dict(tex='brick2', tile=4., rough=.9, nor=.6),
    'brick_dark': dict(tex='brick_dark', base='brick', tile=4., rtex=True, nor=.9),
    'brick_red': dict(tex='brick_red', base='brick', tile=4., rtex=True, nor=.9),
    'brick_brown': dict(tex='brick_brown', base='brick', tile=4., rtex=True, nor=.9),
    'brick_orange': dict(tex='brick_orange', base='brick', tile=4., rtex=True, nor=.9),
    'brick_deep': dict(tex='brick_deep', base='brick', tile=4., rtex=True, nor=.9),
    'brick_painted': dict(tex='brickpaint', tile=4., rough=.75, nor=.5),
    'paint_white': dict(tex='paint_white', base='brickpaint', tile=4., rough=.75, nor=.5),
    'paint_drab': dict(tex='paint_drab', base='brickpaint', tile=4., rough=.75, nor=.5),
    'brownstone': dict(tex='brownstone_warm', base='brownstone', tile=2.2, rough=.85, nor=.7),
    'ashlar': dict(tex='ashlar_warm', base='ashlar', tile=2.4, rough=.85, nor=.8),
    'marble': dict(tex='marble', tile=2.2, rough=.6, nor=.4),
    'bluestone': dict(tex='bluestone', tile=2.4, rough=.8, nor=.7),
    'street': dict(tex='cobble', tile=2., rough=.9),
    'plaster': dict(tex='plaster', tile=2., rough=.95),
    'paint_stone': dict(col=(0.1895, 0.1029, 0.0595), rough=.6),
    'paint_sash': dict(col=(0.6240, 0.5647, 0.4342), rough=.5),
    'paint_door': dict(col=(0.2051, 0.0887, 0.0296), rough=.28),
    'paint_shutter': dict(col=(0.0210, 0.0609, 0.0417), rough=.55),
    'iron': dict(col=(0.0781, 0.1153, 0.0621), rough=.42),
    'brass': dict(col=(.75, .5, .18), rough=.3, metal=1),
    'linen': dict(col=(.72, .68, .58), rough=.95),
    'roof': dict(col=(.09, .085, .08), rough=.7),
    'dark': dict(col=(.012, .012, .013), rough=.35),
    'dung': dict(col=(.075, .05, .022), rough=.95),
    'straw': dict(col=(.36, .27, .115), rough=.85),
    'rubbish': dict(col=(.11, .085, .06), rough=.95),
    'ash': dict(col=(.13, .125, .118), rough=1.),
    'old_wood': dict(col=(.135, .072, .036), rough=.85),
    'hoop': dict(col=(.035, .028, .024), rough=.7),
    'flags': dict(tex='bluestone', tile=2.4, rough=.85, nor=.7),
    'streak': dict(col=(.045, .036, .028), rough=.95),
    'glass': dict(col=(.97, 1, .985), rough=0., tile=1.3, nor=.12, glass=True),
}


def materials(textures):
    """Real surfaces for the shared street file, plain named slots for a house file."""
    out = {}
    for n, s in MATERIALS.items():
        m = bpy.data.materials.new(n)
        m.use_nodes = True
        m.use_backface_culling = False
        out[n] = m
        nt = m.node_tree
        b = nt.nodes['Principled BSDF']
        b.inputs['Roughness'].default_value = s.get('rough', .8)
        b.inputs['Metallic'].default_value = s.get('metal', 0)
        b.inputs['Base Color'].default_value = (*s.get('col', (1, 1, 1)), 1)
        if not textures:
            continue

        def img(f, srgb):
            t = nt.nodes.new('ShaderNodeTexImage')
            t.image = bpy.data.images.load(f'{HERE}/tex/{f}', check_existing=True)
            if not srgb:
                t.image.colorspace_settings.name = 'Non-Color'
            return t.outputs[0]
        tex = s.get('tex')
        if WORN and n in grime.ALL:
            grime.connect(nt, b, n, s, WORN_AT)
            continue
        if tex:
            nt.links.new(img(tex + '_diff.jpg', 1), b.inputs['Base Color'])
        if s.get('rtex'):
            nt.links.new(img(s.get('base', tex) + '_rough.jpg', 0), b.inputs['Roughness'])
        if tex or s.get('glass'):
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nm.inputs[0].default_value = s.get('nor', 1.)
            nt.links.new(img((s.get('base') or tex or 'glass') + '_nor.jpg', 0), nm.inputs[1])
            nt.links.new(nm.outputs[0], b.inputs['Normal'])
        if s.get('glass'):
            b.inputs['Transmission Weight'].default_value = 1
            b.inputs['IOR'].default_value = 1.5
    return out


class Part:
    def __init__(s, name, mat, bevel=0, flat=False):
        s.n, s.m, s.b, s.flat, s.v, s.f, s.bow, s.split, s.uv = name, mat, bevel, flat, [], [], None, True, []

    def poly(s, *p):
        i = len(s.v)
        s.v += [(a, -o, z) for a, o, z in p]
        s.f.append(tuple(range(i, i + len(p))))

    def box(s, x0, x1, o0, o1, z0, z1):
        i = len(s.v)
        s.v += [(x, -o, z) for x in (x0, x1) for o in (o0, o1) for z in (z0, z1)]
        s.f += [tuple(i + k for k in q) for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3))]

    def extr(s, prof, x0, x1):
        """prof = closed (o, z) outline, run along x"""
        n = len(prof)
        i = len(s.v)
        s.v += [(x, -o, z) for x in (x0, x1) for o, z in prof]
        s.f += [(i + k, i + (k + 1) % n, i + n + (k + 1) % n, i + n + k) for k in range(n)]
        s.f += [tuple(range(i, i + n)), tuple(range(i + n, i + 2 * n))[::-1]]

    def prism(s, outline, o0, o1):
        """outline = closed (x, z) outline, pushed out from o0 to o1"""
        n = len(outline)
        i = len(s.v)
        s.v += [(x, -o, z) for o in (o0, o1) for x, z in outline]
        s.f += [(i + k, i + (k + 1) % n, i + n + (k + 1) % n, i + n + k) for k in range(n)]
        s.f += [tuple(range(i, i + n)), tuple(range(i + n, i + 2 * n))[::-1]]

    def band(s, inner, outer, o0, o1):
        """A strip between two rows of (x, z) points, pushed out from o0 to o1"""
        n = len(inner)
        i = len(s.v)
        s.v += [(x, -o, z) for o in (o0, o1) for row in (inner, outer) for x, z in row]
        a = lambda layer, row, k: i + layer * 2 * n + row * n + k
        for k in range(n - 1):
            for q in ((a(1, 0, k), a(1, 0, k + 1), a(1, 1, k + 1), a(1, 1, k)), (a(0, 0, k), a(0, 1, k), a(0, 1, k + 1), a(0, 0, k + 1)),
                      (a(0, 0, k), a(0, 0, k + 1), a(1, 0, k + 1), a(1, 0, k)), (a(0, 1, k), a(1, 1, k), a(1, 1, k + 1), a(0, 1, k + 1))):
                s.f.append(q)
        for k in (0, n - 1):
            s.f.append((a(0, 0, k), a(1, 0, k), a(1, 1, k), a(0, 1, k)))

    def tube(s, pts, r, n=8):
        """r = one radius, or one per point"""
        pts = [Vector((a, -o, z)) for a, o, z in pts]
        rs = r if isinstance(r, (list, tuple)) else [r] * len(pts)
        i = len(s.v)
        for k, p in enumerate(pts):
            t = (pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)]).normalized()
            u = t.cross(Vector((.13, .99, .05)) if abs(t.y) < .9 else Vector((1, .1, .1))).normalized()
            w = t.cross(u)
            for j in range(n):
                s.v.append(tuple(p + rs[k] * (math.cos(6.28318 * j / n) * u + math.sin(6.28318 * j / n) * w)))
        for k in range(len(pts) - 1):
            for j in range(n):
                a, b = i + k * n + j, i + k * n + (j + 1) % n
                s.f.append((a, b, b + n, a + n))
        s.f += [tuple(range(i, i + n)), tuple(range(len(s.v) - n, len(s.v)))]

    def done(s, mats):
        if not s.f:
            return None
        me = bpy.data.meshes.new(s.n)
        me.from_pydata(s.v, [], s.f)
        if s.uv:
            layer = me.uv_layers.new(name='UVMap')
            layer.data.foreach_set('uv', [q for c in s.uv for q in c])
        me.validate()
        ob = bpy.data.objects.new(s.n, me)
        bpy.context.collection.objects.link(ob)
        bm = bmesh.new()
        bm.from_mesh(me)
        if s.bow:
            bend(bm, s.bow, s.split)
        if not s.flat:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if s.b:
            ed = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > .5]
            bmesh.ops.bevel(bm, geom=ed, offset=s.b, segments=2, affect='EDGES', profile=.5, clamp_overlap=True)
        if not s.uv:
            uv = bm.loops.layers.uv.new('UVMap')
            t = MATERIALS[s.m].get('tile', 1.)
            worn = WORN and grime.place(s.m)
            for f in bm.faces:
                a = max(range(3), key=lambda k: abs(f.normal[k]))
                low = min(l.vert.co.y for l in f.loops)
                for l in f.loops:
                    c = l.vert.co
                    if worn:
                        l[uv].uv = worn(c, a, low, SHIFT)
                    else:
                        l[uv].uv = ((c.y / t, c.z / t) if a == 0 else (c.x / t, c.z / t) if a == 1 else (c.x / t, c.y / t))
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mats[s.m])
        return ob


def bow_at(x, bow):
    """How far a curved front stands out at x: a flat circle arc from start to end, highest in the middle."""
    a, b, out = bow
    w, m = (b - a) / 2, (a + b) / 2
    if not a < x < b:
        return 0.
    r = (w * w + out * out) / (2 * out)
    return math.sqrt(r * r - (x - m) ** 2) - (r - out)


def bend(bm, bow, split, step=.2):
    """Moves everything near the front wall out with the curve; long pieces are cut into short straight ones first."""
    a, b, _ = bow
    if split:
        n = 2 * math.ceil((b - a) / step / 2)
        for k in range(n + 1):
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=(a + (b - a) * k / n, 0, 0), plane_no=(1, 0, 0))
    for v in bm.verts:
        if v.co.y < 1.:      # rooms, roof and side walls behind stay where they are
            v.co.y -= bow_at(v.co.x, bow)


def arc(a, b, d, rise, out=0., n=14):
    """Points on the head of an opening a..b whose highest point is d, moved outwards by out."""
    w, m = (b - a) / 2, (a + b) / 2
    r = (w * w + rise * rise) / (2 * rise)
    cz = d - r
    half = math.asin(min(1., (w + out) / (r + out))) if rise < w * .999 else math.pi / 2
    return [(m + (r + out) * math.sin(t), cz + (r + out) * math.cos(t)) for t in (-half + 2 * half * k / n for k in range(n + 1))]


def rise_of(shape, w):
    return {'segmental': .16 * w, 'arched': .5 * w}.get(shape, 0.)


def wall(p, x0, x1, z0, z1, holes, depth, o=0.):
    """Wall face with openings (left, right, bottom, top, shape) and their returns."""
    p.flat = True
    xs = sorted({x0, x1, *[h[i] for h in holes for i in (0, 1)]})
    zs = sorted({z0, z1, *[h[i] for h in holes for i in (2, 3)]})
    xs = [x for x in xs if x0 <= x <= x1]
    zs = [z for z in zs if z0 <= z <= z1]
    for a, b in zip(xs, xs[1:]):
        for c, d in zip(zs, zs[1:]):
            mx, mz = (a + b) / 2, (c + d) / 2
            if not any(h[0] < mx < h[1] and h[2] < mz < h[3] for h in holes):
                p.poly((a, o, c), (b, o, c), (b, o, d), (a, o, d))
    i = o - depth
    for a, b, c, d, shape in holes:
        c, d = max(c, z0), min(d, z1)
        if c >= d:
            continue
        r = rise_of(shape, b - a)
        s = d - r
        p.poly((a, o, c), (a, o, s), (a, i, s), (a, i, c))
        p.poly((b, o, c), (b, i, c), (b, i, s), (b, o, s))
        p.poly((a, o, c), (a, i, c), (b, i, c), (b, o, c))
        if not r:
            p.poly((a, o, d), (b, o, d), (b, i, d), (a, i, d))
            continue
        q = arc(a, b, d, r)
        for (xa, za), (xb, zb) in zip(q, q[1:]):
            p.poly((xa, o, za), (xb, o, zb), (xb, o, d), (xa, o, d))
            p.poly((xa, o, za), (xb, o, zb), (xb, i, zb), (xa, i, za))


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def export(path, texture_files):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_image_format='AUTO' if texture_files else 'NONE')


def extent(o):
    v = [o.matrix_world @ x.co for x in o.data.vertices]
    xs, ys, zs = [p.x for p in v], [-p.y for p in v], [p.z for p in v]
    return [round(q, 5) for q in (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))]
