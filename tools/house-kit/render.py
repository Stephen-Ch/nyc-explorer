"""Free pictures: puts a house into the stand-in street and draws it with the same camera Unreal will use.
python render.py <street.glb> <out folder> <width> <height> <samples> <house_id> ..."""
import json
import math
import os
import sys
import time

import bpy
from mathutils import Matrix, Vector

import view


def bring(path):
    old = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in old]


def glass_lets_light_through():
    n = bpy.data.materials['glass'].node_tree
    o = [x for x in n.nodes if x.type == 'OUTPUT_MATERIAL'][0]
    p = o.inputs[0].links[0].from_socket
    t, lp, mx, mt = (n.nodes.new('ShaderNode' + x) for x in ('BsdfTransparent', 'LightPath', 'MixShader', 'Math'))
    mt.operation = 'MAXIMUM'
    for a, b in ((lp.outputs['Is Shadow Ray'], mt.inputs[0]), (lp.outputs['Is Diffuse Ray'], mt.inputs[1]), (mt.outputs[0], mx.inputs[0]), (p, mx.inputs[1]), (t.outputs[0], mx.inputs[2]), (mx.outputs[0], o.inputs[0])):
        n.links.new(a, b)


def light(S, w, h, samples):
    S.render.engine = 'CYCLES'
    c = S.cycles
    c.samples, c.use_denoising, c.max_bounces, c.transmission_bounces = samples, True, 8, 8
    c.use_adaptive_sampling, c.adaptive_threshold, c.caustics_refractive, c.sample_clamp_indirect = True, .03, False, 4
    S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = w, h, 100
    W = bpy.data.worlds.new('w')
    S.world = W
    W.use_nodes = True
    sk = W.node_tree.nodes.new('ShaderNodeTexSky')
    alt, off = math.radians(26), math.radians(51)
    d = Vector((-math.sin(off) * math.cos(alt), -math.cos(off) * math.cos(alt), math.sin(alt)))
    sk.sky_type, sk.sun_disc, sk.sun_elevation, sk.sun_rotation = 'MULTIPLE_SCATTERING', False, alt, math.atan2(d.x, d.y)
    bg = W.node_tree.nodes['Background']
    W.node_tree.links.new(sk.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = .14
    l = bpy.data.lights.new('sun', 'SUN')
    l.energy, l.color, l.angle = 4.2, (1, .86, .69), math.radians(.6)
    lo = bpy.data.objects.new('sun', l)
    S.collection.objects.link(lo)
    lo.rotation_mode, lo.rotation_quaternion = 'QUATERNION', d.to_track_quat('Z', 'Y')
    S.view_settings.view_transform, S.view_settings.look, S.view_settings.exposure = 'AgX', 'AgX - Medium High Contrast', .35


def main():
    street, out, w, h, sm = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    st = bring(street)
    for o in st:
        if o.name.startswith('swatch_'):
            o.hide_render = True
    right = [o for o in st if o.name.startswith('R_')]
    base = {o.name: o.matrix_world.copy() for o in right}
    glass_lets_light_through()
    S = bpy.context.scene
    light(S, w, h, sm)
    cam = bpy.data.cameras.new('c')
    co = bpy.data.objects.new('c', cam)
    S.collection.objects.link(co)
    S.camera = co
    cam.clip_end, cam.sensor_fit, cam.sensor_width = 500, 'HORIZONTAL', 36
    for hid in sys.argv[6:]:
        t = time.time()
        hid, _, special = hid.partition('@')
        d = os.path.join(out, hid)
        info = json.load(open(d + '/expected.json'))
        parts = bring(d + '/house.glb')
        for o in parts:
            o.data.materials[0] = bpy.data.materials[info['materials'][o.name.split('.')[0]]]
        for o in right:
            o.matrix_world = Matrix.Translation((info['width'], 0, 0)) @ base[o.name]
        k = info['camera']
        x, o_, z = view.AT
        pan, lens, shift = math.degrees(view.PAN), k['lens'], k['shift']
        if special == 'front':      # straight at the front, for comparing with the straightened photo
            top = max(p[5] for p in info['parts'].values())
            x, o_, z, pan = info['width'] / 2, 45., top / 2, 0
            lens, shift = 36 * 45 / (top * 1.13), 0.
        if special == 'near':
            x, o_, z, pan, lens, shift = (info['door_x'] or 1.2) - 3.2, 8., 1.7, 22, 26, .12
        for o in st:
            if o.name.startswith('F_'):
                o.hide_render = special == 'front'
        co.location, co.rotation_euler = (x, -o_, z), (math.pi / 2, 0, -math.radians(pan))
        cam.lens, cam.shift_y = lens, shift
        S.render.filepath = os.path.join(d, 'free%s.png' % ('-' + special if special else ''))
        bpy.ops.render.render(write_still=True)
        for o in parts:
            bpy.data.meshes.remove(o.data)
        print('DREW', hid, special, round(time.time() - t, 1), 's')


if __name__ == '__main__':
    main()
