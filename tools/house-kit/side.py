"""One street side with its houses at their map places. Gaps stay gaps.
python side.py <street.glb> <places.json> <out.png> strip|view <width> <height> <samples> [x of the camera]
places.json: [[folder with house.glb and expected.json, x of its left edge as seen from the street], ...]"""
import json
import math
import sys

import bpy
from mathutils import Matrix

import render


def main():
    street, places, out, kind, w, h, sm = sys.argv[1:8]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    st = render.bring(street)
    places = json.load(open(places))
    end = max(x + json.load(open(d + '/expected.json'))['width'] for d, x in places)
    for o in st:
        if o.name.startswith('S_'):
            for i in range(1, math.ceil((end + 60) / 108)):
                c = o.copy()
                bpy.context.scene.collection.objects.link(c)
                c.matrix_world = Matrix.Translation((108 * i, .004 * i, -.002 * i)) @ o.matrix_world
        else:
            o.hide_render = True
    render.glass_lets_light_through()
    S = bpy.context.scene
    render.light(S, int(w), int(h), int(sm))
    for d, x in places:
        info = json.load(open(d + '/expected.json'))
        for o in render.bring(d + '/house.glb'):
            o.data.materials[0] = bpy.data.materials[info['materials'][o.name.split('.')[0]]]
            o.matrix_world = Matrix.Translation((x, 0, 0)) @ o.matrix_world
    cam = bpy.data.cameras.new('c')
    co = bpy.data.objects.new('c', cam)
    S.collection.objects.link(co)
    S.camera, cam.clip_end = co, 900
    if kind == 'strip':
        cam.type, cam.ortho_scale = 'ORTHO', end + 4
        co.location, co.rotation_euler = (end / 2, -60, (end + 4) * int(h) / int(w) / 2 - 1.5), (math.pi / 2, 0, 0)
    else:
        cam.sensor_fit, cam.sensor_width, cam.lens, cam.shift_y = 'HORIZONTAL', 36, 24, .13
        co.location, co.rotation_euler = (float(sys.argv[8]), -13, 1.65), (math.pi / 2, 0, -math.radians(48))
    S.render.filepath = out
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
