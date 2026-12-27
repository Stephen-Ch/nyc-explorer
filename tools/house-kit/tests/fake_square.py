"""A pretend Unreal for square_batch.py. It reads sizes from the real model files and hands back prepared pictures; every other call is only accepted.
FAKE_BAD: moved | missing | nopicture | black:<way> | once:<way_face> | hang:<way_face> | stop:<way_face> | nanite.   FAKE_FACES: folder with n.exr ... down.exr"""
import json
import os
import re
import shutil
import struct
import sys
import time
from unittest.mock import MagicMock

HERE = os.path.dirname(os.path.abspath(__file__))
BAD = os.environ.get('FAKE_BAD', '')
u = MagicMock(name='unreal')
st = dict(cb=None, quit=False, assets={}, job={}, actors=[])


class V:
    def __init__(s, x=0., y=0., z=0.):
        s.x, s.y, s.z = x, y, z


class R:
    def __init__(s, roll=0., pitch=0., yaw=0.):
        s.roll, s.pitch, s.yaw = roll, pitch, yaw


class Surface:
    def __init__(s, n, pic):
        s.n, s.pic = n, pic

    def get_name(s):
        return 'MI_' + s.n


class StaticMesh:
    def __init__(s, n, b, m):
        s.n, s.b, s.m = n, b, m

    get_name = lambda s: s.n
    get_num_sections = lambda s, lod: len(s.m)
    get_material = lambda s, i: s.m[i]

    def set_material(s, i, m):
        s.m[i] = m

    def get_bounding_box(s):
        q = MagicMock()
        q.min, q.max = V(*s.b[:3]), V(*s.b[3:])
        return q


class TextureCube:
    pass


u.Vector, u.Rotator, u.StaticMesh, u.TextureCube = V, R, StaticMesh, TextureCube
u.MaterialInstanceConstant = u.PostProcessVolume = type('Never', (), {})


def picture_of(j, m):
    t = m['pbrMetallicRoughness'].get('baseColorTexture')
    return 'T_' + j['images'][j['textures'][t['index']]['source']]['name'] if t else ''


def parts(folder, path, par=None):
    b = open(path, 'rb').read(20)
    n = struct.unpack('<I', b[12:16])[0]
    with open(path, 'rb') as f:
        j = json.loads(f.read(20 + n)[20:])
    for q in j['nodes']:
        P = j['meshes'][q['mesh']]['primitives']
        box = [j['accessors'][p['attributes']['POSITION']] for p in P]
        lo, hi = ([f(a[k][i] for a in box) for i in range(3)] for f, k in ((min, 'min'), (max, 'max')))
        ms = [Surface(j['materials'][p['material']]['name'], picture_of(j, j['materials'][p['material']])) for p in P]
        k = 100. + (5. if BAD == 'moved' and path.endswith('models.glb') else 0.)
        if BAD == 'missing' and path.endswith('models.glb'):
            continue
        st['assets'][folder + '/' + q['name']] = StaticMesh(q['name'], [k * x for x in (lo[0], lo[2], lo[1], hi[0], hi[2], hi[1])], ms)


man = u.InterchangeManager.get_interchange_manager_scripted.return_value
man.import_asset.side_effect = parts
u.InterchangeManager.create_source_data.side_effect = lambda p: p
u.EditorAssetLibrary.list_assets.side_effect = lambda f, **k: ['/sky'] if 'Sky_' in f else [p for p in st['assets'] if p.startswith(f + '/')]
u.load_asset.side_effect = lambda p: TextureCube() if p == '/sky' else st['assets'][p]
u.EditorAssetLibrary.save_directory.side_effect = lambda *a, **k: False      # nothing is really kept, so a second start imports again
u.AssetToolsHelpers.get_asset_tools.return_value.create_asset.side_effect = lambda name, *a: MagicMock(get_name=lambda: name)
u.MaterialEditingLibrary.get_material_used_textures.side_effect = lambda m: [MagicMock(get_name=lambda: getattr(m, 'pic', '') or 'made')] if getattr(m, 'pic', True) else []
u.SystemLibrary.quit_editor.side_effect = lambda: st.update(quit=True)
u.register_slate_post_tick_callback.side_effect = lambda f: st.update(cb=f) or 1


def spawn(kind, loc, rot):
    a = MagicMock()
    a.get_actor_location.return_value, a.get_actor_rotation.return_value = loc, rot
    props = {}
    pp = MagicMock()
    pp.set_editor_property.side_effect, pp.get_editor_property.side_effect = props.__setitem__, props.get
    cam = a.get_cine_camera_component.return_value
    cam.get_editor_property.side_effect = lambda k: pp if k == 'post_process_settings' else MagicMock()
    a.get_actor_forward_vector.return_value = getattr(rot, 'd', V())
    return a


def look(a, b):
    r, n = R(), (b.x ** 2 + b.y ** 2 + b.z ** 2) ** .5
    r.d = V(b.x / n, b.y / n, b.z / n)
    return r


u.MathLibrary.find_look_at_rotation.side_effect = look
actors, levels, queue, meshes = MagicMock(), MagicMock(), MagicMock(), MagicMock()
actors.spawn_actor_from_class.side_effect = actors.spawn_actor_from_object.side_effect = spawn
actors.get_all_level_actors.return_value = []
meshes.get_nanite_settings.return_value.get_editor_property.return_value = BAD == 'nanite'
subs = {id(u.EditorActorSubsystem): actors, id(u.LevelEditorSubsystem): levels, id(u.MoviePipelineQueueSubsystem): queue, id(u.StaticMeshEditorSubsystem): meshes}
u.get_editor_subsystem.side_effect = lambda c: subs[id(c)]
job = queue.get_queue.return_value.allocate_new_job.return_value
job.set_editor_property.side_effect = lambda k, v: st['job'].__setitem__(k, v)
out = MagicMock()
out.set_editor_property.side_effect = lambda k, v: st['job'].__setitem__(k, v)
job.get_configuration.return_value.find_or_add_setting_by_class.side_effect = lambda c: out if c is u.MoviePipelineOutputSetting else MagicMock()
u.DirectoryPath.side_effect = lambda p: p
ends = []
ex = u.MoviePipelinePIEExecutor.return_value
ex.on_executor_finished_delegate.add_callable_unique.side_effect = ends.append


def render(e):
    name = st['job']['job_name']
    if BAD == 'hang:' + name:
        time.sleep(999)
    if BAD == 'stop:' + name:
        os._exit(3)
    if BAD == 'once:' + name and not os.path.exists(os.environ['FAKE_FACES'] + '/tried'):
        open(os.environ['FAKE_FACES'] + '/tried', 'w').close()
        return ends[-1](e, False)
    if BAD == 'black:' + name.split('_')[0]:
        shutil.copyfile(os.environ['FAKE_FACES'] + '/black.exr', '%s/%s_0000.exr' % (st['job']['output_directory'], name))
    elif BAD != 'nopicture':
        shutil.copyfile('%s/%s.exr' % (os.environ['FAKE_FACES'], name.split('_')[1]), '%s/%s_0000.exr' % (st['job']['output_directory'], name))
    ends[-1](e, True)


queue.render_queue_with_executor_instance.side_effect = render
sys.modules['unreal'] = u
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'unreal'))
import batch
import square_batch

batch.settle = lambda s: iter(())
batch.work = square_batch.work
batch.main()
while not st['quit']:
    st['cb'](.01)
