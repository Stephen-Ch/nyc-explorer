"""Reads the packed files back into Blender, from nothing else, and draws the place to stand, to compare with our own drawing.
python readback.py pack out-%s.png at.json width height samples [old.blend]      with old.blend: the original scene in the same views"""
import json
import math
import os
import sys

import bpy
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack as P

a = sys.argv[1:]
at = json.load(open(a[2]))
VIEWS = at.get('views', {'n': (0, 5), 'e': (90, 5), 's': (180, 5), 'w': (270, 5)})
if len(a) > 6 and a[6].endswith('.blend'):
    bpy.ops.wm.open_mainfile(filepath=a[6])
    P.pictures_back(at['pictures'])
    P.fix(bpy.context.scene)
    S = bpy.context.scene
else:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    S = bpy.context.scene
    J = json.load(open(a[0] + '/scene.json'))
    bpy.ops.import_scene.gltf(filepath=a[0] + '/static.glb')
    if 'test' in a:                                         # only the small test, to know how bright it should be
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.object.delete()
        bpy.ops.import_scene.gltf(filepath=a[0] + '/test.glb')
        J['places'], J['lamps'] = {}, []
        at['at'], VIEWS = J['test_at'], {'test': (0, 0, 100)}
    old = set(bpy.data.objects)
    if 'test' not in a:
        bpy.ops.import_scene.gltf(filepath=a[0] + '/models.glb')
    for o in [o for o in bpy.data.objects if o not in old]:
        for m in J['places'][o.name]:
            q = bpy.data.objects.new(o.name, o.data)
            q.location, q.rotation_euler, q.scale = m[:3], (0, 0, math.radians(m[3])), (m[4],) * 3
            S.collection.objects.link(q)
        bpy.data.objects.remove(o)
    for m in bpy.data.materials:                            # light through leaves, as square_batch.py makes it in Unreal
        d = J['leaves'].get(m.name)
        if d and 'share' in d:
            t, P_ = m.node_tree, P.shader(m)
            tr, mx, hs = t.nodes.new('ShaderNodeBsdfTranslucent'), t.nodes.new('ShaderNodeMixShader'), t.nodes.new('ShaderNodeHueSaturation')
            for i, x in enumerate(d['hue']):
                hs.inputs[i].default_value = x
            src = P_.inputs['Base Color'].links[0].from_socket
            t.links.new(src, hs.inputs['Color'])
            t.links.new(hs.outputs[0], tr.inputs[0])
            mx.inputs[0].default_value = d['share']
            t.links.new(P_.outputs[0], mx.inputs[1])
            t.links.new(tr.outputs[0], mx.inputs[2])
            t.links.new(mx.outputs[0], P.out_of(m).inputs[0])
    l = bpy.data.lights.new('sun', 'SUN')
    l.energy, l.color, l.angle = J['sun']['power'], J['sun']['color'], J['sun']['angle']
    q = bpy.data.objects.new('sun', l)
    from mathutils import Vector
    q.rotation_euler = Vector(J['sun']['to']).to_track_quat('Z', 'Y').to_euler()
    S.collection.objects.link(q)
    for d in J['lamps']:
        l = bpy.data.lights.new(d['name'], 'AREA')
        l.shape, l.energy, l.color, l.size, l.size_y = 'RECTANGLE', d['watts'], d['color'], *d['size']
        q = bpy.data.objects.new(d['name'], l)
        q.matrix_world = Matrix([d['matrix'][i:i + 4] for i in (0, 4, 8, 12)])
        q.visible_camera = False
        S.collection.objects.link(q)
    w = S.world = bpy.data.worlds.new('sky')
    w.use_nodes = True
    t = w.node_tree
    e, m, c = t.nodes.new('ShaderNodeTexEnvironment'), t.nodes.new('ShaderNodeMapping'), t.nodes.new('ShaderNodeTexCoord')
    e.image = bpy.data.images.load(os.path.abspath(a[0]) + '/sky.hdr')
    m.inputs['Rotation'].default_value = (0, 0, 0)
    t.links.new(c.outputs['Generated'], m.inputs[0])
    t.links.new(m.outputs[0], e.inputs[0])
    b = next(n for n in t.nodes if n.type == 'BACKGROUND')
    t.links.new(e.outputs[0], b.inputs[0])
    b.inputs[1].default_value = J['sky']['power']
S.render.engine = 'CYCLES'
S.cycles.samples, S.cycles.use_denoising, S.render.use_persistent_data = int(a[5]), True, True
S.view_settings.view_transform, S.view_settings.look, S.view_settings.exposure = 'AgX', 'AgX - Medium High Contrast', .8
S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = int(a[3]), int(a[4]), 100
S.render.image_settings.file_format = 'PNG'
c = bpy.data.objects.new('look', bpy.data.cameras.new('look'))
S.collection.objects.link(c)
S.camera = c
c.data.sensor_fit, c.data.clip_end = 'HORIZONTAL', 5000
c.location = at['at']
for n, v in VIEWS.items():
    c.data.angle = math.radians(v[2] if len(v) > 2 else 80)
    c.rotation_euler = (math.pi / 2 + math.radians(v[1]), 0, -math.radians(v[0]))
    S.render.filepath = os.path.abspath(a[1] % n)
    bpy.ops.render.render(write_still=True)
    print('DREW', n, flush=True)
if 'plain' in a:                                            # the bare colors, and which surface is where: shows how much dirt the corners lack
    S.view_settings.view_transform, S.view_settings.look, S.view_settings.exposure = 'Raw', 'None', 0
    S.render.image_settings.color_depth, S.cycles.samples, S.cycles.use_denoising = '16', 8, False
    for w in bpy.data.worlds:
        if w.node_tree:
            [setattr(n.inputs[1], 'default_value', 0) for n in w.node_tree.nodes if n.type == 'BACKGROUND']
    ms = [m for m in bpy.data.materials if m.node_tree and m.users and any(n.type == 'OUTPUT_MATERIAL' for n in m.node_tree.nodes)]
    sw = [P.Swap(m, 'Base Color') for m in ms]
    for what in ('color', 'which'):
        if what == 'which':
            if len(a) > 6 and a[6].endswith('.blend'):
                break
            [q.back() for q in sw]
            sw, S.cycles.samples = [P.Swap(m, 'Base Color') for m in ms], 1
            for i, q in enumerate(sw):
                e = q.made[0]
                for l in list(e.inputs[0].links):
                    q.t.links.remove(l)
                e.inputs[0].default_value = ((i + 1) / 255, 0, 0, 1)
            json.dump([m.name for m in ms], open(a[1] % 'which' + '.json', 'w'))
        for n, v in VIEWS.items():
            c.data.angle = math.radians(v[2] if len(v) > 2 else 80)
            c.rotation_euler = (math.pi / 2 + math.radians(v[1]), 0, -math.radians(v[0]))
            S.render.filepath = os.path.abspath(a[1] % (what + '-' + n))
            bpy.ops.render.render(write_still=True)
