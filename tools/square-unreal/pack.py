"""Turns the 1854 Union Square scene (Blender) into files Unreal can read: python pack.py scene.blend out-folder at.json
Two steps: `skins` draws every surface once as a flat picture, `parts` joins the 5,000 objects by surface and place, and gives every person, horse, wagon and tree one model placed many times.
Out: static.glb, models.glb, scene.json (sizes, places, lamps). The model itself is never put in the public repository.
Blender units: metres, z up. Unreal: x = x, y = -y, z = z, times 100."""
import json
import math
import os
import re
import struct
import sys

import bpy
import numpy as np
from mathutils import Matrix
from PIL import Image

LOW, HIGH = -1.5, 24.                          # a wall picture covers these heights
CELL, NEAR, FAR = 64., 220., 512.               # static parts are cut into pieces of this size; farther off into larger ones
ROUND = np.array([4096] * 3 + [128] * 3 + [16384] * 2, 'f4')
GROUND = ('street', 'gravel', 'grass', 'bluestone', 'track_bed', 'rail', 'rail_rut', 'pool', 'dirt')
LYING = ('roof', 'slate', 'dung', 'straw', 'rubbish')       # surfaces that mostly lie flat
BIG = ('brick', 'ashlar', 'plaster', 'paint_white', 'paint_drab', 'brownstone', 'marble', 'paint_stone', 'stone_', 'wood')
PEOPLE = ('MAN', 'WOMAN', 'GIRL', 'BOY', 'KEEPER')
CLEAR = {'glass': ((.02, .025, .03), .16, .03), 'shop_glass': ((.02, .025, .03), .10, .03), 'omni_glass': ((.02, .025, .03), .32, .04), 'lamp_glass': ((.7, .71, .64), .45, .1),
         'amber': ((.30, .10, .01), .75, .1), 'cobalt': ((.01, .03, .30), .75, .1), 'blue_water': ((.01, .10, .85), .8, .1), 'green_water': ((.01, .6, .1), .8, .1), 'pink_water': ((.95, .25, .45), .8, .1), 'red_water': ((.85, .01, .02), .8, .1)}
base = lambda n: re.sub(r'\.\d+$', '', n)


def out_of(m):
    return next(q for q in m.node_tree.nodes if q.type == 'OUTPUT_MATERIAL' and q.is_active_output)


def shader(m):
    return next((q for q in m.node_tree.nodes if q.type == 'BSDF_PRINCIPLED'), None)


class Swap:
    """Shows one input of a surface (color, roughness, direction) as light, so that it can be drawn plainly"""
    def __init__(s, m, what):
        t = m.node_tree
        s.t, s.o, s.made = t, out_of(m), []
        s.old = s.o.inputs[0].links[0].from_socket if s.o.inputs[0].is_linked else None
        e = t.nodes.new('ShaderNodeEmission')
        s.made.append(e)
        P = shader(m)
        if P is None:
            e.inputs[0].default_value = (.8, .8, .8, 1)
        elif what == 'Normal':
            src = P.inputs['Normal'].links[0].from_socket if P.inputs['Normal'].is_linked else None
            if src is None:
                g = t.nodes.new('ShaderNodeNewGeometry')
                s.made.append(g)
                src = g.outputs['Normal']
            a = t.nodes.new('ShaderNodeVectorMath')
            a.operation = 'MULTIPLY_ADD'
            a.inputs[1].default_value = a.inputs[2].default_value = (.5, .5, .5)
            s.made.append(a)
            t.links.new(src, a.inputs[0])
            t.links.new(a.outputs[0], e.inputs[0])
        else:
            i = P.inputs[what]
            if what == 'Base Color' and P.inputs['IOR'].default_value > 10 and P.inputs['Specular Tint'].is_linked:
                s.shiny(P, e)
            elif i.is_linked:
                t.links.new(i.links[0].from_socket, e.inputs[0])
            else:
                v = i.default_value
                e.inputs[0].default_value = tuple(v) if hasattr(v, '__len__') else (v, v, v, 1)
        t.links.new(e.outputs[0], s.o.inputs[0])

    def shiny(s, P, e):
        """Horses and faces hardly shine (IOR 1000 with a nearly black tint). A plain surface adds a gray shine of about .035, so it is taken off the color first"""
        t, i = s.t, P.inputs['Base Color']
        less, floor, most = (t.nodes.new('ShaderNodeVectorMath') for _ in range(3))
        s.made += [less, floor, most]
        less.operation, floor.operation, most.operation = 'SUBTRACT', 'SCALE', 'MAXIMUM'
        less.inputs[1].default_value, floor.inputs['Scale'].default_value = (.035,) * 3, .4
        for q in (less, floor):
            if i.is_linked:
                t.links.new(i.links[0].from_socket, q.inputs[0])
            else:
                q.inputs[0].default_value = i.default_value[:3]
        t.links.new(less.outputs[0], most.inputs[0])
        t.links.new(floor.outputs[0], most.inputs[1])
        t.links.new(most.outputs[0], e.inputs[0])

    def back(s):
        if s.old:
            s.t.links.new(s.old, s.o.inputs[0])
        for q in s.made:
            s.t.nodes.remove(q)


def flat_scene():
    S = bpy.data.scenes.new('flat')
    S.render.engine = 'CYCLES'
    S.cycles.samples, S.cycles.use_denoising, S.cycles.max_bounces = 4, False, 0
    S.cycles.pixel_filter_type = 'BOX'
    S.view_settings.view_transform, S.view_settings.look, S.view_settings.exposure = 'Raw', 'None', 0
    S.render.image_settings.file_format, S.render.image_settings.color_depth = 'PNG', '16'
    S.render.image_settings.compression = 5
    S.world = bpy.data.worlds.new('black')
    S.world.color = (0, 0, 0)
    c = bpy.data.objects.new('flat_cam', bpy.data.cameras.new('flat_cam'))
    c.data.type, c.data.clip_end, c.data.sensor_fit = 'ORTHO', 500, 'HORIZONTAL'
    S.collection.objects.link(c)
    S.camera = c
    return S


def read16(p):
    """A 16 bit picture of plain numbers, 0 to 1"""
    i = bpy.data.images.load(p)
    i.colorspace_settings.name = 'Non-Color'
    a = np.empty(i.size[0] * i.size[1] * i.channels, 'f4')
    i.pixels.foreach_get(a)
    a = a.reshape(i.size[1], i.size[0], i.channels)[::-1, :, :3]
    bpy.data.images.remove(i)
    return a


def srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= .0031308, a * 12.92, 1.055 * np.maximum(a, 1e-9) ** (1 / 2.4) - .055)


def jpg(a, p, q=90):
    Image.fromarray(np.round(255 * np.clip(a, 0, 1)).astype('uint8')).save(p, quality=q, subsampling=0)


def shoot(S, mats, what, w, h, tmp):
    k = [Swap(m, what) for m in mats if m.node_tree]
    S.render.resolution_x, S.render.resolution_y, S.render.filepath = w, h, tmp
    bpy.ops.render.render(write_still=True, scene=S.name)
    [q.back() for q in k]
    return read16(tmp)


def uv_scale(name):
    """How many picture widths per metre this surface uses"""
    r = []
    for o in bpy.data.objects:
        if o.type != 'MESH' or not o.data.uv_layers or len(o.material_slots) != 1 or not o.material_slots[0].material or o.material_slots[0].material.name != name:
            continue
        me, uv = o.data, o.data.uv_layers.active.data
        for p in list(me.polygons)[:40]:
            a, b = p.loop_indices[0], p.loop_indices[1]
            d = (me.vertices[me.loops[a].vertex_index].co - me.vertices[me.loops[b].vertex_index].co).length
            if d > .3:
                r.append((uv[a].uv - uv[b].uv).length / d)
        if len(r) > 200:
            break
    return float(np.median(r)) if r else 1.


def pictured(m):
    return any(q.type == 'TEX_IMAGE' for q in m.node_tree.nodes)


def skins(out, used, at, scale=1.):
    """One picture per surface. Walls: as high as a house, mud at the bottom. Lying surfaces: a square seen from above. Ground: seen from above around the place to stand, finer close by."""
    S, info, tmp = flat_scene(), {}, out + '/tmp.png'
    c = S.camera
    for n, area in sorted(used.items()):
        m, b = bpy.data.materials[n], base(n)
        if b in CLEAR or b.startswith('board_') or shader(m) is None or n == 'spray.001' or b.startswith('leaf'):
            continue
        P = shader(m)
        d = dict(metal=P.inputs['Metallic'].default_value, glow=[x * P.inputs['Emission Strength'].default_value for x in P.inputs['Emission Color'].default_value[:3]])
        info[n] = d
        plain = not P.inputs['Base Color'].is_linked
        if plain:
            d.update(kind='plain', color=list(P.inputs['Base Color'].default_value)[:3], rough=P.inputs['Roughness'].default_value)
            continue
        s, lying, big = uv_scale(n), b in LYING, b.startswith(BIG) and area > 60 or b == 'roof'
        W = max(1, round(8 * s)) / s if pictured(m) else 8.
        px = max(64, int((2048 if big else 256) * scale))
        H = W if lying else HIGH - LOW
        w, h = px + px // 8, px if lying else px * 2 if big else px * 2
        if lying:
            v = [(0, 0, 4.), (W * 1.125, 0, 4.), (W * 1.125, W, 4.), (0, W, 4.)]
            c.location, c.rotation_euler = (W * .5625, W / 2, 10), (0, 0, 0)
        else:
            v = [(0, 0, LOW), (W * 1.125, 0, LOW), (W * 1.125, 0, HIGH), (0, 0, HIGH)]
            c.location, c.rotation_euler = (W * .5625, -10, (LOW + HIGH) / 2), (math.pi / 2, 0, 0)
        me = bpy.data.meshes.new('sheet')
        me.from_pydata(v, [], [(0, 1, 2, 3)])
        l = me.uv_layers.new(name='UVMap').data
        for i, p in enumerate(v):
            l[i].uv = (p[0] * s, (p[1] if lying else p[2]) * s)
        me.materials.append(m)
        o = bpy.data.objects.new('sheet', me)
        S.collection.objects.link(o)
        c.data.ortho_scale = W * 1.125
        S.render.pixel_aspect_x, S.render.pixel_aspect_y = 1, (H / h) / (W * 1.125 / w)
        def seam(a):
            k = a.shape[1] // 9
            q = 8 * k
            t = np.linspace(1, 0, k)[None, :, None]
            a = a.copy()
            a[:, :k] = a[:, q:q + k] * t + a[:, :k] * (1 - t)
            return a[:, :q]
        f = re.sub(r'\W', '_', n)
        col = seam(shoot(S, [m], 'Base Color', w, h, tmp))
        d.update(kind='lying' if lying else 'wall', W=W, scale=s, pictured=pictured(m), color=[float(x) for x in col.mean((0, 1))])
        jpg(srgb(col), '%s/%s_c.jpg' % (out, f))
        r = seam(shoot(S, [m], 'Roughness', w // 4, h // 4, tmp)) if P.inputs['Roughness'].is_linked and px >= 256 else None
        d['rough'] = float(r.mean()) if r is not None else P.inputs['Roughness'].default_value
        if P.inputs['Normal'].is_linked and big:
            q = seam(shoot(S, [m], 'Normal', w, h, tmp)) * 2 - 1
            t = q if lying else np.stack([q[..., 0], q[..., 2], -q[..., 1]], -1)
            jpg(t * .5 + .5, '%s/%s_n.jpg' % (out, f), 88)
            d['normal'] = True
        d['file'] = f
        bpy.data.objects.remove(o)
        print('SKIN', n, d['kind'], px, flush=True)
    bpy.data.scenes.remove(S)
    os.remove(tmp)
    json.dump(dict(skins=info), open(out + '/skins.json', 'w'), indent=1)


def ground(out, at, scale=1.):
    """The ground seen from above around the place to stand: three pictures, finer close by"""
    S, tmp = flat_scene(), out + '/tmp.png'
    c = S.camera
    src, mats = bpy.context.scene, set()
    for o in src.objects:
        if o.type == 'MESH' and not o.hide_render and o.visible_get():
            k = {base(x.material.name) for x in o.material_slots if x.material}
            if k and k <= set(GROUND):
                S.collection.objects.link(o)
                mats |= {x.material for x in o.material_slots}
    pats = []
    for i, size in enumerate((36., 144., 480.)):
        px = int(4096 * scale)
        x, y = (at[0], at[1]) if i < 2 else (30., -30.)
        c.location, c.rotation_euler, c.data.ortho_scale = (x, y, 100), (0, 0, 0), size
        jpg(srgb(shoot(S, mats, 'Base Color', px, px, tmp)), '%s/ground%d_c.jpg' % (out, i))
        r = shoot(S, mats, 'Roughness', px, px, tmp)[..., :1]
        jpg(np.stack([r[..., 0] * 0 + 1, r[..., 0], r[..., 0] * 0], -1), '%s/ground%d_r.jpg' % (out, i))
        if i < 2:
            jpg(shoot(S, mats, 'Normal', px, px, tmp), '%s/ground%d_n.jpg' % (out, i), 88)
        pats.append([x, y, size])
        print('GROUND', i, flush=True)
    bpy.data.scenes.remove(S)
    os.remove(tmp)
    J = json.load(open(out + '/skins.json'))
    J['ground'] = pats
    json.dump(J, open(out + '/skins.json', 'w'), indent=1)


# ---------------------------------------------------------------- triangles
def triangles(me, mat):
    """corners of every triangle: place, direction, uv, surface number"""
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    if not n:
        return None
    li, vi, mi = np.empty(n * 3, 'i4'), np.empty(n * 3, 'i4'), np.empty(n, 'i4')
    me.loop_triangles.foreach_get('loops', li)
    me.loop_triangles.foreach_get('vertices', vi)
    me.loop_triangles.foreach_get('material_index', mi)
    co = np.empty(len(me.vertices) * 3, 'f4')
    me.vertices.foreach_get('co', co)
    no = np.empty(len(me.loops) * 3, 'f4')
    me.corner_normals.foreach_get('vector', no)
    M = np.array(mat, 'f8')
    p = co.reshape(-1, 3)[vi] @ M[:3, :3].T + M[:3, 3]
    N = no.reshape(-1, 3)[li] @ np.linalg.inv(M[:3, :3])
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    uv = np.zeros((n * 3, 2), 'f4')
    if me.uv_layers:
        l = np.empty(len(me.loops) * 2, 'f4')
        me.uv_layers.active.uv.foreach_get('vector', l)
        uv = l.reshape(-1, 2)[li]
    c = np.concatenate([p, N, uv], 1).astype('f4').reshape(n, 3, 8)
    if np.linalg.det(M[:3, :3]) < 0:
        c = c[:, ::-1]
    return c, mi


def cut(c, axis, at):
    """Cuts triangles along a line, so that each lies on one side"""
    d = c[:, :, axis] - at
    hit = (d.min(1) < -1e-4) & (d.max(1) > 1e-4)
    if not hit.any():
        return c
    keep, t, d = c[~hit], c[hit], d[hit]
    up = d > 0
    lone = np.where(up.sum(1) == 1, up.argmax(1), (~up).argmax(1))       # the corner that is alone on its side
    r = np.arange(len(t))
    a, b, e = (t[r, (lone + k) % 3] for k in range(3))
    da, db, de = (d[r, (lone + k) % 3] for k in range(3))
    ab = a + (b - a) * (da / (da - db))[:, None]
    ae = a + (e - a) * (da / (da - de))[:, None]
    return np.concatenate([keep, np.stack([a, ab, ae], 1), np.stack([ab, b, e], 1), np.stack([ab, e, ae], 1)])


def lay(c, d):
    """Puts wall, sill and roof triangles on the picture of their surface"""
    if d['kind'] == 'plain':
        c[..., 6:] = 0
        return c
    g = np.cross(c[:, 1, :3] - c[:, 0, :3], c[:, 2, :3] - c[:, 0, :3])
    L = np.linalg.norm(g, axis=1)
    c, g = c[L > 1e-9], (g[L > 1e-9] / L[L > 1e-9, None])
    W = d['W']
    if d['kind'] == 'lying':
        c[..., 6], c[..., 7] = c[..., 0] / W, 1 - c[..., 1] / W
        return c
    up = np.abs(g[:, 2]) < .7
    v = c[up]
    if len(v):
        for z in (HIGH - .5, 2 * HIGH - 6):
            v = cut(v, 2, z)
        g = np.cross(v[:, 1, :3] - v[:, 0, :3], v[:, 2, :3] - v[:, 0, :3])
        x = np.where((np.abs(g[:, 0]) > np.abs(g[:, 1]))[:, None], v[..., 1], v[..., 0])
        if d['pictured']:
            span = np.ptp(v[..., 6], 1)
            x = np.where((span > 1e-5)[:, None], v[..., 6] / d['scale'], x)
        mid = v[..., 2].mean(1)
        z = v[..., 2] - np.where(mid > 2 * HIGH - 6, 2 * HIGH - 10, np.where(mid > HIGH - .5, HIGH - 4.5, 0))[:, None]
        v[..., 6], v[..., 7] = x / W, 1 - (z - LOW) / (HIGH - LOW)
    f = c[~up]
    if len(f):
        y = f[..., 1] - np.floor(f[..., 1].min(1) / 6)[:, None] * 6
        f[..., 6], f[..., 7] = f[..., 0] / W, 1 - (y + 8 - LOW) / (HIGH - LOW)
    return np.concatenate([v, f])


class Glb:
    def __init__(s):
        s.b, s.at, s.v, s.a, s.im, s.tx, s.m, s.me, s.no, s.names, s.pic, s.pictured = [], 0, [], [], [], [], [], [], [], {}, {}, []

    def raw(s, data, **k):
        pad = -len(data) % 4
        s.b.append(data + b'\0' * pad)
        s.v.append(dict(buffer=0, byteOffset=s.at, byteLength=len(data), **k))
        s.at += len(data) + pad
        return len(s.v) - 1

    def picture(s, path):
        if path not in s.pic:
            s.im.append(dict(bufferView=s.raw(open(path, 'rb').read()), mimeType='image/png' if path.endswith('png') else 'image/jpeg', name=os.path.splitext(os.path.basename(path))[0]))
            s.tx.append(dict(source=len(s.im) - 1, sampler=0))
            s.pic[path] = len(s.tx) - 1
        return dict(index=s.pic[path])

    def material(s, name, color=(1, 1, 1), alpha=1., rough=.8, metal=0., glow=None, pic=None, nor=None, orm=None, mode='OPAQUE'):
        name = re.sub(r'\W', '_', name)
        if name not in s.names:
            if pic:
                s.pictured.append(name)
            p = dict(baseColorFactor=[*map(float, color), float(alpha)], roughnessFactor=float(rough), metallicFactor=float(metal))
            if pic:
                p['baseColorTexture'] = s.picture(pic)
            if orm:
                p['metallicRoughnessTexture'] = s.picture(orm)
            m = dict(name=name, pbrMetallicRoughness=p, doubleSided=True, alphaMode=mode)
            if mode == 'MASK':
                m['alphaCutoff'] = .5
            if nor:
                m['normalTexture'] = s.picture(nor)
            if glow and max(glow) > 0:
                k = max(glow)
                m['emissiveFactor'] = [float(x / max(k, 1)) for x in glow]
                if k > 1:
                    m['extensions'] = {'KHR_materials_emissive_strength': {'emissiveStrength': float(k)}}
            s.m.append(m)
            s.names[name] = len(s.m) - 1
        return s.names[name]

    def mesh(s, name, prims):
        """prims: list of (triangles, material number). One vertex per different corner."""
        out = []
        for c, m in prims:
            q = c.reshape(-1, 8)
            key = np.round(q * np.array([5000] * 3 + [200] * 3 + [8192] * 2, 'f4')).astype('i8')
            h = np.zeros(len(key), 'u8')
            for k in range(8):
                h = (h ^ key[:, k].astype('u8')) * np.uint64(1099511628211) + np.uint64(0x9E3779B97F4A7C15)
                h ^= h >> np.uint64(29)
            _, first, inv = np.unique(h, return_index=True, return_inverse=True)
            v = q[first] * ROUND                       # round numbers, a quarter of a millimetre, pack much smaller
            v = np.round(v) / ROUND
            P = v[:, [0, 2, 1]] * np.array([1, 1, -1], 'f4')
            N = v[:, [3, 5, 4]] * np.array([1, 1, -1], 'f4')
            i = inv.astype('u4')
            acc = []
            for data, kind, comp in ((P, 'VEC3', 5126), (N, 'VEC3', 5126), (v[:, 6:], 'VEC2', 5126), (i, 'SCALAR', 5125)):
                k = dict(bufferView=s.raw(np.ascontiguousarray(data).tobytes(), target=34963 if kind == 'SCALAR' else 34962), componentType=comp, count=len(data), type=kind)
                if data is P:
                    k.update(min=P.min(0).tolist(), max=P.max(0).tolist())
                s.a.append(k)
                acc.append(len(s.a) - 1)
            out.append(dict(attributes=dict(POSITION=acc[0], NORMAL=acc[1], TEXCOORD_0=acc[2]), indices=acc[3], material=m))
        s.me.append(dict(name=name, primitives=out))
        s.no.append(dict(name=name, mesh=len(s.me) - 1))

    def save(s, path):
        ext = ['KHR_materials_emissive_strength'] if any('extensions' in m for m in s.m) else []
        j = dict(asset=dict(version='2.0', generator='square-unreal'), scene=0, scenes=[dict(nodes=list(range(len(s.no))))], nodes=s.no, meshes=s.me, materials=s.m, textures=s.tx, images=s.im,
                 samplers=[dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)], accessors=s.a, bufferViews=s.v, buffers=[dict(byteLength=s.at)], **({'extensionsUsed': ext} if ext else {}))
        t = json.dumps({k: v for k, v in j.items() if v != []}, separators=(',', ':')).encode()
        t += b' ' * (-len(t) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<4sIIII', b'glTF', 2, 12 + 8 + len(t) + 8 + s.at, len(t), 0x4E4F534A) + t + struct.pack('<II', s.at, 0x004E4942))
            for b in s.b:
                f.write(b)
        print('GLB', os.path.basename(path), len(s.no), 'parts', os.path.getsize(path) >> 20, 'MB', flush=True)


# ---------------------------------------------------------------- the models placed many times
def atlas(name, objs, px, out):
    """One picture for a whole person or wagon"""
    S = bpy.data.scenes.get('bake')
    if S is None:                                          # a scene of its own, or the whole square is loaded for every person
        S = bpy.data.scenes.new('bake')
        S.render.engine, S.cycles.samples, S.cycles.use_denoising, S.cycles.max_bounces = 'CYCLES', 4, False, 0
    bpy.context.window.scene = S
    o = join(name, objs)
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    first = o.data.uv_layers.active or o.data.uv_layers.new(name='UVMap')
    first.active_render = True
    l = o.data.uv_layers.new(name='atlas')
    o.data.uv_layers.active = l
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    if name.startswith(PEOPLE):                            # a leg whose surface faces inward counts as covered and is drawn too dark
        bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=.0008, margin_method='FRACTION')
    bpy.ops.object.mode_set(mode='OBJECT')
    im = bpy.data.images.new(name, px, px, float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    mats = list({x.material for x in o.material_slots if x.material})
    res = {}
    holes = any(shader(m) and shader(m).inputs['Alpha'].is_linked for m in mats)
    for what in ('Base Color', 'Roughness') + (('Alpha',) if holes else ()):
        k, t = [Swap(m, what) for m in mats], []
        for m in mats:
            n = m.node_tree.nodes.new('ShaderNodeTexImage')
            n.image = im
            m.node_tree.nodes.active = n
            t.append((m, n))
        bpy.ops.object.bake(type='EMIT', margin=6, use_clear=True)
        [m.node_tree.nodes.remove(n) for m, n in t]
        [q.back() for q in k]
        a = np.empty(px * px * 4, 'f4')
        im.pixels.foreach_get(a)
        res[what] = a.reshape(px, px, 4)[::-1, :, :3].copy()
    bpy.data.images.remove(im)
    jpg(srgb(res['Base Color']), '%s/m_%s_c.jpg' % (out, name), 91)
    if holes:
        a = np.dstack([srgb(res['Base Color']), np.clip(res['Alpha'][..., :1], 0, 1)])
        Image.fromarray(np.round(255 * a).astype('uint8')).resize((px // 2, px // 2)).save('%s/m_%s_a.png' % (out, name))
    r = res['Roughness'][::2, ::2, 0]
    jpg(np.stack([r * 0 + 1, r, r * 0], -1), '%s/m_%s_r.jpg' % (out, name), 85)
    c, mi = triangles(o.data, Matrix())
    c[..., 7] = 1 - c[..., 7]
    names = [x.material.name for x in o.material_slots]
    bpy.data.objects.remove(o)
    return c, mi, names


def join(name, objs):
    made = []
    for data, M in objs:
        q = bpy.data.objects.new(name, data)
        q.matrix_world = M
        bpy.context.scene.collection.objects.link(q)
        if q.data.uv_layers:
            for u in q.data.uv_layers:
                if u.active_render:
                    u.name = 'UVMap'
                    q.data.uv_layers.active = u
        made.append(q)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action='DESELECT')
    [q.select_set(True) for q in made]
    bpy.context.view_layer.objects.active = made[0]
    if len(made) > 1:
        bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return made[0]


def islands(c):
    """Number of the leaf every triangle belongs to"""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, inv = np.unique(np.round(c[..., :3].reshape(-1, 3) * 20000).astype('i8'), axis=0, return_inverse=True)
    t = inv.reshape(-1, 3)
    n = t.max() + 1
    g = coo_matrix((np.ones(len(t) * 2), (np.concatenate([t[:, 0], t[:, 1]]), np.concatenate([t[:, 1], t[:, 2]]))), (n, n))
    return connected_components(g, False)[1][t[:, 0]]


def fix(S):
    """What was put right in the scene after it was saved: photo-test/seven-spots/r3.py"""
    gone = [o for o in bpy.data.objects if o.name in ('CAR', 'CAR.001', 'CAR.002', 'CAR.003', 'MAN1.001')]
    for o in gone:
        bpy.data.objects.remove(o)
    g = bpy.data.materials.new('hotelglass')
    g.use_nodes = True
    shader(g).inputs['Base Color'].default_value, shader(g).inputs['Roughness'].default_value = (.015, .017, .02, 1), .06
    for sl in bpy.data.objects['glass.005'].material_slots:
        sl.link, sl.material = 'OBJECT', g
    P = shader(bpy.data.objects['rails'].data.materials[0])
    P.inputs['Base Color'].default_value, P.inputs['Metallic'].default_value, P.inputs['Roughness'].default_value = (.20, .19, .18, 1), 0, .9
    for q in ('track_bed', 'rail_rut'):
        if bpy.data.materials.get(q):
            shader(bpy.data.materials[q]).inputs['Roughness'].default_value = .95


def turned_sky(path, turn, out):
    """The sky picture already turned the way it stands in the scene, so that Unreal needs no turning"""
    i = bpy.data.images.load(path)
    w, h = i.size
    a = np.empty(w * h * i.channels, 'f4')
    i.pixels.foreach_get(a)
    a = a.reshape(h, w, i.channels)
    x = np.arange(w) + turn / (2 * np.pi) * w * -1
    k, t = np.floor(x).astype(int), (x - np.floor(x))[None, :, None]
    a = a[:, k % w] * (1 - t) + a[:, (k + 1) % w] * t
    i.pixels.foreach_set(a.astype('f4').ravel())
    i.filepath_raw, i.file_format = out, 'HDR'
    i.save()
    bpy.data.images.remove(i)


def pictures_back(folders):
    for i in bpy.data.images:
        if i.packed_file is None and i.filepath:
            n = os.path.basename(i.filepath.replace('\\', '/'))
            for d in folders:
                if os.path.exists(d + '/' + n):
                    i.filepath = d + '/' + n
                    break
            else:
                if i.users:
                    print('MISSING PICTURE', n)


def small_test(skin, path, at):
    """A gray ball, a mirror ball, a brick wall and a floor, 2 km up: Unreal draws them before the long import; the same picture is drawn here for the brightness"""
    def ball(x, y, r, n=48):
        a, b = np.meshgrid(np.arange(n), np.arange(n // 2), indexing='ij')
        def p(i, j):
            t, u = np.pi * j / (n // 2), 2 * np.pi * i / n
            q = np.stack([np.sin(t) * np.cos(u), np.sin(t) * np.sin(u), np.cos(t)], -1)
            return np.concatenate([q * r + [x, y, r], q, np.zeros((*q.shape[:-1], 2))], -1)
        k = [p(a, b), p(a, b + 1), p(a + 1, b + 1), p(a + 1, b)]
        return np.concatenate([np.stack([k[0], k[1], k[2]], 2), np.stack([k[0], k[2], k[3]], 2)]).reshape(-1, 3, 8)

    def sheet(o, u, v, n):
        k = [np.concatenate([np.add(o, np.multiply(u, i) + np.multiply(v, j)), n, [i, 1 - j]]) for i, j in ((0, 0), (1, 0), (1, 1), (0, 1))]
        return np.array([[k[0], k[1], k[2]], [k[0], k[2], k[3]]])
    T, sizes = Glb(), {}
    up = np.array([at[0], at[1], 2000.] + [0] * 5)
    for n, c, m in (('t_ball', ball(-.9, 4, .8), T.material('t_gray', (.5, .5, .5), rough=1)), ('t_mirror', ball(.9, 4, .8), T.material('t_mirror', (.9, .9, .9), rough=.02, metal=1)),
                    ('t_wall', sheet([-3, 6, 0], [6, 0, 0], [0, 0, 2.2], [0, -1, 0]), T.material('t_brick', pic=skin + '/brick_c.jpg')), ('t_floor', sheet([-3, 0, 0], [6, 0, 0], [0, 6, 0], [0, 0, 1]), T.material('t_floor', (.2, .2, .2), rough=.9))):
        c = (c + up).astype('f4')
        T.mesh(n, [(c, m)])
        sizes[n] = bounds(c)
    T.save(path)
    return sizes, [at[0], at[1], 2001.2]


def stand(M):
    """Place, turn (degrees, seen from above, left turning) and size of a model; it may not be tilted or mirrored"""
    p, q, z = M.decompose()
    e = q.to_euler()
    if max(abs(e.x), abs(e.y)) > .001 or max(z) - min(z) > .001 or M.determinant() < 0:
        raise RuntimeError('a tilted or mirrored model')
    return [round(x, 5) for x in (*p, math.degrees(e.z), z[0])]


def bounds(c):
    p = c[..., :3].reshape(-1, 3)
    return [round(float(x), 4) for x in (*p.min(0), *p.max(0))]


def pack(blend, out, at, folders, scale=1., redo='all', middle=0.):
    skin = out + '/skins'
    os.makedirs(skin, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=blend)
    pictures_back(folders)
    S = bpy.context.scene
    fix(S)
    S.render.engine, S.cycles.samples, S.cycles.use_denoising = 'CYCLES', 4, False
    for o in S.objects:
        if o.hide_render:
            o.hide_viewport = True
    dg = bpy.context.evaluated_depsgraph_get()
    many, spots, loose, seen = {}, {}, [], {}
    for i in dg.object_instances:
        o = i.object
        if o.type not in ('MESH', 'FONT', 'CURVE'):
            continue
        M = i.matrix_world.copy()
        if i.is_instance and i.parent and i.parent.instance_collection:
            n = i.parent.instance_collection.name
            e = i.parent
            if e.name not in seen:
                seen[e.name] = n
                spots.setdefault(n, []).append(e.matrix_world.copy())
                many.setdefault(n, (e.name, []))
            if many[n][0] == e.name:
                many[n][1].append((o.original, e.matrix_world.inverted() @ M))
        elif not i.is_instance:
            loose.append((o.original, M))
    count = {}
    for o, _ in loose:
        count[o.data.name] = count.get(o.data.name, 0) + 1
    trees = {}
    for o, M in loose:
        if count[o.data.name] > 4 and len(o.data.polygons if o.type == 'MESH' else []) > 2000:
            trees.setdefault(o.data.name, (o, []))[1].append(M)
    loose = [(o, M) for o, M in loose if o.data.name not in trees or o.type != 'MESH']
    solid = {}

    def real(o):
        if o.name not in solid:
            solid[o.name] = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        return solid[o.name]

    print('LOOSE', len(loose), 'MANY', {k: len(v) for k, v in spots.items()}, 'TREES', {k: len(v[1]) for k, v in trees.items()}, flush=True)
    # static triangles by surface
    by, wants, area = {}, {}, {}
    for o, M in loose:
        me = real(o)
        t = triangles(me, M)
        if t is None:
            continue
        c, mi = t
        for k in np.unique(mi):
            sl = o.material_slots[k].material if k < len(o.material_slots) else None
            if sl is None:
                continue
            by.setdefault(sl.name, []).append(c[mi == k])
    for n in by:
        by[n] = c = np.concatenate(by[n])
        area[n] = float(np.linalg.norm(np.cross(c[:, 1, :3] - c[:, 0, :3], c[:, 2, :3] - c[:, 0, :3]), axis=1).sum() / 2)
    print('SURFACES', len(by), 'TRIANGLES', sum(map(len, by.values())), flush=True)
    if redo == 'all' or not os.path.exists(skin + '/skins.json'):
        skins(skin, area, at, scale)
    if redo:
        ground(skin, at, scale)
    J = json.load(open(skin + '/skins.json'))
    A, sizes, leaves = Glb(), {}, {}

    def surface(G, n):
        b, d = base(n), J['skins'].get(n)
        if b in CLEAR:
            col, a, r = CLEAR[b]
            return G.material(n, col, a, r, mode='BLEND')
        if b.startswith('board_'):
            q = next(q for q in bpy.data.materials[n].node_tree.nodes if q.type == 'TEX_IMAGE')
            return G.material(n, pic=bpy.path.abspath(q.image.filepath), rough=.7)
        if d['kind'] == 'plain':
            return G.material(n, d['color'], 1, d['rough'], d['metal'], d['glow'])
        f = skin + '/' + d['file']
        return G.material(n, rough=d['rough'], metal=d['metal'], glow=d['glow'], pic=f + '_c.jpg', nor=f + '_n.jpg' if d.get('normal') else None)

    def put(n, mat, c):
        mid = c[..., :2].mean(1)
        far = np.hypot(mid[:, 0] - at[0], mid[:, 1] - at[1]) > NEAR
        k = np.where(far[:, None], np.floor(mid / FAR) + 5000, np.floor(mid / CELL)).astype(int)
        for cell in np.unique(k, axis=0):
            part = c[(k == cell).all(1)]
            name = 's_%s_%d_%d' % (re.sub(r'\W', '_', n), cell[0] + 1000, cell[1] + 1000)
            A.mesh(name, [(part, mat)])
            sizes[name] = bounds(part)

    left, side = [], []
    for n, c in sorted(by.items()):
        b = base(n)
        if n == 'spray.001':
            continue
        if b in GROUND:
            g = np.cross(c[:, 1, :3] - c[:, 0, :3], c[:, 2, :3] - c[:, 0, :3])
            g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)
            lying = g[:, 2] > .7
            left.append(c[lying])
            c, g = c[~lying], g[~lying]
            if b == 'bluestone':                            # a curb's face shows the stone just behind its edge, joints and all
                side.append(c)
                continue
        if len(c):
            if b in CLEAR or b.startswith('board_'):
                c[..., 7] = 1 - c[..., 7]
            else:
                c = lay(c, J['skins'][n])
            put(n, surface(A, n), c)
    g, face = np.concatenate(left), np.concatenate(side)
    for i, (x, y, size) in enumerate(J['ground']):          # finest first; what lies outside goes to the next
        for ax, v in ((0, x - size / 2), (0, x + size / 2), (1, y - size / 2), (1, y + size / 2)):
            g = cut(g, ax, v)
        m = g[..., :2].mean(1)
        inside = (np.abs(m[:, 0] - x) < size / 2) & (np.abs(m[:, 1] - y) < size / 2)
        c, g = g[inside], g[~inside]
        c[..., 6], c[..., 7] = (c[..., 0] - x) / size + .5, .5 - (c[..., 1] - y) / size
        f = skin + '/ground%d' % i
        for ax, v in ((0, x - size / 2 + 1), (0, x + size / 2 - 1), (1, y - size / 2 + 1), (1, y + size / 2 - 1)):
            face = cut(face, ax, v)
        m = face[..., :2].mean(1)
        inside = (np.abs(m[:, 0] - x) < size / 2 - 1) & (np.abs(m[:, 1] - y) < size / 2 - 1)
        q, face = face[inside], face[~inside]
        n = np.cross(q[:, 1, :3] - q[:, 0, :3], q[:, 2, :3] - q[:, 0, :3])[:, None, :2]
        n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-9)
        k = q[..., :2] - n * (.04 + size / 4096 + .5 * np.ptp(q[..., 2], 1)[:, None, None] - .5 * (q[..., 2:3] - q[..., 2:3].min(1, keepdims=True)))
        q[..., 6], q[..., 7] = (k[..., 0] - x) / size + .5, .5 - (k[..., 1] - y) / size
        c = np.concatenate([c, q])
        put('ground%d' % i, A.material('ground%d' % i, pic=f + '_c.jpg', nor=f + '_n.jpg' if i < 2 else None, orm=f + '_r.jpg', rough=1), c)
    for v in (-1500., 1500.):                              # far land: green, cut so that no part is endless
        g = cut(cut(g, 0, v), 1, v)
    g = g[(np.abs(g[..., :2].mean(1)) < 1500).all(1)]
    g[..., 6:] = 0
    A.mesh('s_far_land', [(g, A.material('far_land', (.085, .105, .040), rough=.95))])
    sizes['s_far_land'] = bounds(g)
    # the fountain's water: drops that are nearly clear are left out, the rest is thin white
    w = next((o for o, _ in loose if any(q.material and q.material.name == 'spray.001' for q in o.material_slots)), None)
    if w is not None and 'spray.001' in by:
        me = real(w)
        a = np.empty(len(me.attributes['thick'].data), 'f4')
        me.attributes['thick'].data.foreach_get('value', a)
        print('SPRAY', me.attributes['thick'].domain, len(a), np.percentile(a, [5, 50, 95]))
        c = by['spray.001']
        if me.attributes['thick'].domain == 'POINT':
            t = np.empty(len(me.loop_triangles) * 3, 'i4')
            me.loop_triangles.foreach_get('vertices', t)
            a = a[t].reshape(-1, 3).mean(1)
        else:
            t = np.empty(len(me.loop_triangles), 'i4')
            me.loop_triangles.foreach_get('polygon_index', t)
            a = a[t]
        for i, (lo, hi) in enumerate(((0, .12), (.12, .3), (.3, .6), (.6, 9))):
            q = (a >= lo) & (a < hi)
            if q.any():
                name = 's_water%d' % i
                A.mesh(name, [(c[q], A.material(name, (.85, .88, .90), min(1., float(a[q].mean())), .6, mode='BLEND'))])
                sizes[name] = bounds(c[q])
    A.save(out + '/static.glb')
    # models
    B, places = Glb(), {}
    for n, (_, objs) in sorted(many.items()):
        px = 4096 if n in ('OMNIBUS', 'CART') else 2048 if n not in ('LAMP', 'HOOP') else 512
        px = int(px * scale)
        c, mi, names = atlas(n, [(real(o).copy(), M) for o, M in objs], px, skin)
        clear = np.array([base(q) in CLEAR for q in names])[mi]
        glow = np.array([base(q) == 'flame' for q in names])[mi]
        holes = np.array([bool(shader(bpy.data.materials[q]) and shader(bpy.data.materials[q]).inputs['Alpha'].is_linked) for q in names])[mi]
        f = '%s/m_%s' % (skin, n)
        pr = [(c[~(clear | holes | glow)], B.material(n, pic=f + '_c.jpg', orm=f + '_r.jpg', rough=1))]
        if holes.any():
            pr.append((c[holes], B.material(n + '_holes', pic=f + '_a.png', rough=.8, mode='MASK')))
        if glow.any():
            pr.append((c[glow], B.material(n + '_flame', (1, .62, .2), glow=(3, 1.86, .6))))
        for q in np.unique(mi[clear]):
            pr.append((c[mi == q], surface(B, names[q])))
        B.mesh('m_' + n, [q for q in pr if len(q[0])])
        sizes['m_' + n] = bounds(c)
        places['m_' + n] = [stand(M) for M in spots[n]]
        print('MODEL', n, len(c), len(spots[n]), flush=True)
    for n, (o, Ms) in sorted(trees.items()):
        c, mi = triangles(real(o), Matrix())
        m = o.material_slots[0].material
        name = 'm_' + re.sub(r'\W', '_', n)
        if base(m.name).startswith('leaf'):
            ramp = next(q for q in m.node_tree.nodes if q.type == 'VALTORGB').color_ramp
            f = '%s/%s_c.png' % (skin, base(m.name))
            Image.fromarray(np.round(255 * srgb(np.array([[ramp.evaluate((i + .5) / 64)[:3] for i in range(64)]] * 4))).astype('uint8')).save(f)
            f_ = next(q for q in m.node_tree.nodes if q.type == 'MIX_SHADER' and any(l.from_node.type == 'BSDF_TRANSLUCENT' for i in q.inputs for l in i.links)).inputs[0].default_value
            hs = next(q for q in m.node_tree.nodes if q.type == 'HUE_SAT')
            v = hs.inputs['Value'].default_value
            leaves[base(m.name)] = dict(front=[1 - f_] * 3, through=[f_ * v] * 3, hue=[hs.inputs[0].default_value, hs.inputs[1].default_value, v], share=f_)
            k = islands(c)
            c[..., 6], c[..., 7] = np.random.default_rng(3).random(k.max() + 1)[k][:, None], .5
            B.mesh(name, [(c, B.material(base(m.name), pic=f, rough=.48))])
        else:
            if m.name not in J['skins']:
                P = shader(m)
                mix = next(q for q in m.node_tree.nodes if q.type == 'MIX')
                col = [(a + b) / 2 for a, b in zip(mix.inputs[6].default_value[:3], mix.inputs[7].default_value[:3])]
                J['skins'][m.name] = dict(kind='plain', color=col, rough=.95, metal=0, glow=None)
            B.mesh(name, [(c, B.material(m.name, J['skins'][m.name]['color'], rough=.95))])
        sizes[name] = bounds(c)
        places[name] = [stand(M) for M in Ms]
    B.save(out + '/models.glb')
    lamps = []
    for o in S.objects:
        if o.type == 'LIGHT' and o.data.type == 'AREA' and not o.hide_render:
            l = o.data
            lamps.append(dict(name=o.name, watts=l.energy, color=list(l.color), size=[l.size, l.size_y if l.shape in ('RECTANGLE', 'ELLIPSE') else l.size], matrix=[round(x, 5) for r in o.matrix_world for x in r]))
    sun = next(o for o in S.objects if o.type == 'LIGHT' and o.data.type == 'SUN')
    turned_sky(next(f + '/sky_sq.hdr' for f in folders if os.path.exists(f + '/sky_sq.hdr')), 6.351024150848389, out + '/sky.hdr')
    test, test_at = small_test(skin, out + '/test.glb', at)
    json.dump(dict(test=test, test_at=test_at, at=at, middle=middle, pictured=sorted(set(A.pictured + B.pictured)), leaves=leaves, sizes=sizes, places=places, lamps=lamps, sun=dict(power=sun.data.energy, color=list(sun.data.color), angle=sun.data.angle, to=[round(x, 6) for x in sun.matrix_world.to_3x3().col[2]]), sky=dict(power=.75)), open(out + '/scene.json', 'w'))
    print('PACKED', len(sizes), 'parts', sum(map(len, places.values())), 'places', flush=True)


if __name__ == '__main__':
    a = sys.argv[1:]
    s = json.load(open(a[2]))
    pack(a[0], a[1], s['at'], s['pictures'], float(a[3]) if len(a) > 3 else 1., None if 'keep' in a else 'ground' if 'ground' in a else 'all', s['middle'])
