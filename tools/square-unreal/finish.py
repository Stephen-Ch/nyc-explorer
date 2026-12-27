"""Free last step for a round picture from Unreal (plain light, EXR): sky behind the roofs, haze, brightness and the same tone curve as our own drawings.
python finish.py far pack at.json far.npy [width] [trial.exr] how far everything is, from the packed square itself (0 = sky)
python finish.py look round.exr far.npy pack out.jpg [stops]  the finished round picture; stops = extra brightness found with the small test
python finish.py edges round.exr far.npy                      how well the outlines of Unreal's picture and of the packed square agree"""
import json
import math
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), 'house-kit')]
HAZE, HAZE_AT, EXPOSURE = (.42, .47, .52), 2600., .8          # the drawing's own numbers


def far(pack, at, out, w, trial=''):
    """Distance in metres in every direction, straight from static.glb and models.glb. trial: also a stand-in for Unreal's round picture, black sky and all"""
    import runpy
    sys.argv = ['readback.py', pack, '/tmp/none-%s.png', at, '8', '8', '1']
    runpy.run_path(HERE + '/readback.py')
    S, J = bpy.context.scene, json.load(open(pack + '/scene.json'))
    c = S.camera
    c.data.type, c.data.panorama_type = 'PANO', 'EQUIRECTANGULAR'
    c.location, c.rotation_euler = J['at'], (math.pi / 2, 0, -math.radians(J['middle']))
    S.render.image_settings.file_format, S.render.image_settings.color_depth = 'OPEN_EXR', '32'
    if trial:
        S.render.film_transparent, S.cycles.samples = True, 48
        S.render.resolution_x, S.render.resolution_y, S.render.filepath = w // 4, w // 8, trial
        S.render.image_settings.color_mode = 'RGB'
        bpy.ops.render.render(write_still=True)
        S.render.film_transparent = False
    m = bpy.data.materials.new('far')
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    e, o, g, s = (t.nodes.new('ShaderNode' + n) for n in ('Emission', 'OutputMaterial', 'NewGeometry', 'VectorMath'))
    s.operation, s.inputs[1].default_value = 'DISTANCE', J['at']
    t.links.new(g.outputs['Position'], s.inputs[0])
    t.links.new(s.outputs['Value'], e.inputs['Strength'])
    t.links.new(e.outputs[0], o.inputs[0])
    S.view_layers[0].material_override = m
    S.render.use_persistent_data = False
    for q in list(bpy.data.materials):                     # no surface pictures are needed for distances, and they fill the memory
        if q != m:
            bpy.data.materials.remove(q)
    for q in list(bpy.data.images):
        bpy.data.images.remove(q)
    S.world = None
    for q in bpy.data.objects:
        if q.type == 'LIGHT' or q.name.startswith('s_water'):
            q.hide_render = True
    S.cycles.samples, S.cycles.use_denoising, S.cycles.max_bounces = 1, False, 0
    S.cycles.pixel_filter_type, S.cycles.filter_width = 'BOX', .01
    S.render.resolution_x, S.render.resolution_y = w, w // 2
    S.render.filepath = out + '.exr'
    bpy.ops.render.render(write_still=True)
    np.save(out, plain(out + '.exr')[..., 0])
    os.remove(out + '.exr')


def plain(p):
    import square
    return square.read(p)


def sky_round(pack, w, middle):
    """The turned sky picture seen from the middle direction, as a round picture"""
    a = plain(pack + '/sky.hdr')
    h0, w0 = a.shape[:2]
    # Blender's round sky: its middle column looks east (compass 90), and columns run clockwise like ours
    x = ((np.arange(w) + .5) / w - .5 + (middle - 90) / 360 + .5) % 1 * w0 - .5
    y = np.clip((np.arange(w // 2) + .5) / (w // 2) * h0 - .5, 0, h0 - 1.001)
    i, j = np.floor(y).astype(int), np.floor(x).astype(int)
    v, u = (y - i)[:, None, None], (x - j)[None, :, None]
    q = lambda r, c: a[r][:, c % w0]
    return (q(i, j) * (1 - u) + q(i, j + 1) * u) * (1 - v) + (q(i + 1, j) * (1 - u) + q(i + 1, j + 1) * u) * v



def toned(a, out, stops):
    S = bpy.context.scene
    S.view_settings.view_transform, S.view_settings.look, S.view_settings.exposure = 'AgX', 'AgX - Medium High Contrast', EXPOSURE + stops
    S.render.image_settings.file_format, S.render.image_settings.quality = ('JPEG', 93) if out.endswith('jpg') else ('PNG', 90)
    h, w = a.shape[:2]
    i = bpy.data.images.new('done', w, h, float_buffer=True, alpha=False)
    i.colorspace_settings.name = 'Linear Rec.709'
    i.pixels.foreach_set(np.dstack([a, np.ones((h, w, 1), 'f4')])[::-1].astype('f4').ravel())
    i.save_render(out, scene=S)
    bpy.data.images.remove(i)


def look(exr, farp, pack, out, stops=0.):
    J = json.load(open(pack + '/scene.json'))
    a, d = plain(exr).copy(), np.load(farp)
    h, w = a.shape[:2]
    k = d.shape[1] // w
    none = (d == 0).reshape(h, k, w, k).mean((1, 3))[..., None].astype('f4')      # share of a point that is sky: soft edges
    n = np.maximum((d > 0).reshape(h, k, w, k).sum((1, 3)), 1)
    dist = (d.reshape(h, k, w, k).sum((1, 3)) / n)[..., None]
    f = 1 - np.exp(-dist / HAZE_AT)
    a = a * (1 - f) + np.array(HAZE, 'f4') * 2. ** -stops * f * (1 - none)
    a += sky_round(pack, w, J['middle']) * J['sky']['power'] * 2. ** -stops * none
    toned(a.astype('f4'), out, stops)


def edges(exr, farp):
    """Share of the skyline that Unreal's picture has within two points of ours; its sky is black"""
    a, d = plain(exr).max(-1), np.load(farp)
    h, w = a.shape
    k = d.shape[1] // w
    ours = (d[k // 2::k, k // 2::k] == 0)
    theirs = a < 1e-4
    near = lambda m: np.any([np.roll(m, (i, j), (0, 1)) for i in range(-2, 3) for j in range(-2, 3)], 0)
    miss, extra = ours & ~near(theirs), theirs & ~near(ours)
    print('SKY ours %.4f theirs %.4f, sky missing %.5f, sky where there should be something %.5f' % (ours.mean(), theirs.mean(), miss.mean(), extra.mean()))


if __name__ == '__main__':
    b = sys.argv[1:]
    if b[0] == 'far':
        far(b[1], b[2], b[3], int(b[4]) if len(b) > 4 else 8192, os.path.abspath(b[5]) if len(b) > 5 else '')
    elif b[0] == 'look':
        look(b[1], b[2], b[3], b[4], float(b[5]) if len(b) > 5 else 0.)
    else:
        edges(b[1], b[2])
