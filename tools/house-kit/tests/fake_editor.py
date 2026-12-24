"""A pretend Unreal for practice runs: only knows the calls batch.py may use, keeps no memory of engines it can't have, and misbehaves on request.
FAKE_BAD=<what>:<house>[;...]  what: hang, crash (first time only with hang1/crash1), moved, nosurface, queuefail, nopicture; solid:streak: rain streaks come in as a solid surface; light:<setting name> is a camera setting that ignores what it is told"""
import hashlib
import importlib.util
import json
import math
import os
import struct
import sys
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
BAD = dict((q.split(':')[1], q.split(':')[0]) for q in os.environ.get('FAKE_BAD', '').split(';') if q)
u = types.ModuleType('unreal')
st = dict(cb=None, quit=False, assets={}, actors=[], saved=0)


class V:
    def __init__(s, x=0, y=0, z=0):
        s.x, s.y, s.z = x, y, z


class Obj:
    def __init__(s, *a, **k):
        s.__dict__['p'] = {}

    def set_editor_property(s, k, v):
        if BAD.get(k) != 'light':
            s.p[k] = v

    def get_editor_property(s, k):
        if k not in s.p:
            s.p[k] = Obj() if k in ('filmback', 'focus_settings', 'post_process_settings') else False if k.startswith('override_') else 1.0
        return s.p[k]


for n, vs in dict(AntiAliasingMethod='AAM_NONE', AutoExposureMethod='AEM_MANUAL', CameraFocusMethod='DISABLE', ComponentMobility='MOVABLE', DynamicGlobalIlluminationMethod='LUMEN', ReflectionMethod='LUMEN', TemperatureMethod='TEMP_WHITE_BALANCE', MoviePipelineConfigMode='PRESET').items():
    setattr(u, n, type(n, (), {vs: n + '.' + vs}))
u.Vector = V


class Rot(V):
    def __init__(s, roll=0, pitch=0, yaw=0):
        s.roll, s.pitch, s.yaw = roll, pitch, yaw


u.Rotator = Rot
for n in 'PostProcessVolume LevelSequence LevelSequenceFactoryNew CineCameraActor DirectionalLight DirectionalLightComponent SkyAtmosphere SkyLight SkyLightComponent MovieSceneCameraCutTrack MoviePipelineDeferredPassBase MoviePipelineImageSequenceOutput_PNG MoviePipelineOutputSetting MoviePipelineAntiAliasingSetting MoviePipelineExecutorJob EditorActorSubsystem LevelEditorSubsystem StaticMeshEditorSubsystem UnrealEditorSubsystem MoviePipelineQueueSubsystem'.split():
    setattr(u, n, type(n, (Obj,), {}))
u.DirectoryPath = u.SoftObjectPath = lambda p: p
u.FrameRate = u.IntPoint = lambda a, b: (a, b)
u.ImportAssetParameters = Obj


class MI(Obj):
    def __init__(s, n, tex):
        super().__init__()
        s.n, s.tex = n, tex
        if n in ('streak', 'parent of streak'):      # as Unreal does it: the setting sits on a parent, not on the surface itself
            q = s.p['base_property_overrides'] = Obj()
            q.p.update(override_blend_mode=n != 'streak', blend_mode='BLEND_OPAQUE' if BAD.get('streak') == 'solid' else 'BLEND_TRANSLUCENT')
            if n == 'streak':
                s.p['parent'] = MI('parent of streak', [])

    def get_name(s):
        return s.n


class Mesh:
    def __init__(s, n, b, m):
        s.n, s.b, s.m = n, b, m

    def get_name(s):
        return s.n


u.MaterialInstanceConstant, u.StaticMesh = MI, Mesh


def real_sizes(path):
    """Every part's box from the model file itself, as an engine would see it: right, out, up"""
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    out = {}
    for q in j['nodes']:
        if 'mesh' in q:
            t = q.get('translation', [0, 0, 0])
            box = [j['accessors'][p['attributes']['POSITION']] for p in j['meshes'][q['mesh']]['primitives']]
            lo, hi = ([f(a[k][i] for a in box) + t[i] for i in range(3)] for f, k in ((min, 'min'), (max, 'max')))
            out[q['name']] = [lo[0], lo[2], lo[1], hi[0], hi[2], hi[1]]
    return out


def house_of(path):
    return os.path.basename(os.path.dirname(path))


class Manager:
    def import_asset(s, folder, path, par):
        assert path.endswith('.glb') and os.path.getsize(path) > 1000
        d = os.path.dirname(path)
        if path.endswith('street.glb'):
            tex = json.load(open(d + '/surfaces.json'))
            for n, b in json.load(open(d + '/street-expected.json')).items():
                k = n[7:] if n.startswith('swatch_') else 'x'
                m = MI(k, [] if BAD.get('street') == 'nosurface' and k == 'brick' else [MI(tex.get(k) + '_diff', [])] if tex.get(k) else [])
                st['assets'][folder + '/' + n] = Mesh(n, b, m)
            return True
        hid = house_of(path)
        for n, b in real_sizes(path).items():
            if BAD.get(hid) == 'moved' and n == 'cornice':
                b = [q + .05 for q in b]
            st['assets'][folder + '/' + n] = Mesh(n, b, MI('plain', []))
        return True


u.InterchangeManager = type('I', (), dict(get_interchange_manager_scripted=staticmethod(Manager), create_source_data=staticmethod(lambda p: p)))
u.EditorAssetLibrary = type('E', (), dict(list_assets=staticmethod(lambda f, recursive=True, include_folder=False: [p for p in st['assets'] if p.startswith(f + '/')]), save_loaded_asset=staticmethod(lambda a: True)))
u.load_asset = lambda p: st['assets'][p]
u.MaterialEditingLibrary = type('M', (), dict(get_material_used_textures=staticmethod(lambda m: m.tex), get_texture_parameter_names=staticmethod(lambda m: []), get_material_instance_texture_parameter_value=staticmethod(lambda m, p: None)))


def look(a, b):
    d = [b.x - a.x, b.y - a.y, b.z - a.z]
    n = math.hypot(*d)
    r = Rot()
    r.d = [q / n for q in d]
    return r


u.MathLibrary = type('L', (), dict(find_look_at_rotation=staticmethod(look)))


class Comp:
    def __init__(s, m):
        s.m = m

    def get_material(s, i):
        return s.m

    def set_material(s, i, m):
        s.m = m


class Actor:
    def __init__(s, o, loc, rot):
        s.o, s.loc, s.rot, s.c, s.label = o, loc, rot, {}, ''
        s.static_mesh_component = Comp(getattr(o, 'm', None))

    def set_actor_label(s, n):
        s.label = n

    def set_actor_location(s, v, sweep, teleport):
        s.loc = v

    def get_actor_bounds(s, only):
        b = [100 * q for q in s.o.b]
        b = [b[0] + s.loc.x, b[1], b[2], b[3] + s.loc.x, b[4], b[5]]
        return V(*[(b[i] + b[i + 3]) / 2 for i in range(3)]), V(*[(b[i + 3] - b[i]) / 2 for i in range(3)])

    def get_component_by_class(s, c):
        s.c.setdefault(c, c()).__dict__['set_mobility'] = lambda m: None
        return s.c[c]

    def get_cine_camera_component(s):
        return s.c.setdefault('cam', Obj())

    def get_actor_forward_vector(s):
        return V(*s.rot.d)


class Actors(Obj):
    def spawn_actor_from_class(s, c, loc, r):
        a = Actor(c, loc, r)
        st['actors'].append(a)
        return a

    spawn_actor_from_object = spawn_actor_from_class

    def get_all_level_actors(s):
        return list(st['actors'])

    def destroy_actor(s, a):
        st['actors'].remove(a)
        return True


class Levels(Obj):
    def new_level(s, p):
        return True

    def save_current_level(s):
        st['saved'] += 1
        return True


class Job(Obj):
    def set_config_mode(s, m):
        s.__dict__['x'] = {}

    def get_configuration(s):
        return s

    def find_or_add_setting_by_class(s, c):
        if 'extra' not in s.x and 'colorset' in os.environ.get('FAKE_BAD', ''):
            s.x['extra'] = type('MoviePipelineColorSetting', (Obj,), {})()
        return s.x.setdefault(c, c())

    def get_user_settings(s):
        return list(s.x.values())


class Queue:
    jobs = []

    def delete_all_jobs(s):
        s.jobs = []

    def allocate_new_job(s, c):
        s.jobs.append(Job())
        return s.jobs[-1]


queue = Queue()


class Delegate:
    def __init__(s):
        s.f = []

    def add_callable_unique(s, f):
        s.f.append(f)


class Executor:
    def __init__(s):
        s.on_executor_finished_delegate, s.on_executor_errored_delegate = Delegate(), Delegate()

    def cancel_all_jobs(s):
        pass


u.MoviePipelinePIEExecutor = Executor


class Render(Obj):
    def get_queue(s):
        return queue

    def render_queue_with_executor_instance(s, ex):
        from PIL import Image
        assert st['saved'], 'level was never saved'
        o = queue.jobs[0].x[u.MoviePipelineOutputSetting].p
        name, folder = queue.jobs[0].p['job_name'], o['output_directory']
        key = os.path.basename(os.path.dirname(folder))
        cams = [a for a in st['actors'] if a.o is u.CineCameraActor]
        fronts = [a for a in st['actors'] if a.label == 'front_brick']
        assert len(cams) == 1 and len(fronts) == 1, 'an old house or camera is still there'
        bad, mark = BAD.get(key), os.path.join(os.path.dirname(folder), 'misbehaved')
        if bad in ('hang', 'crash') or bad in ('hang1', 'crash1') and not os.path.exists(mark):
            open(mark, 'w').close()
            if bad.startswith('crash'):
                os._exit(3)
            time.sleep(999)
        if bad != 'nopicture':
            im = Image.linear_gradient('L').resize((1920, 1080))
            im.putpixel((sum(map(ord, key)) % 1900, len(key)), 255)
            im.putpixel(((hash(key) + ('warm-up' in folder)) % 1900, 60), 255)
            im.putpixel((hash(key) % 1900, 50), 255)
            for i, b in enumerate(hashlib.sha256(key.encode()).digest()):       # one dot alone made two of 131 pictures equal
                im.putpixel((i, 40), b)
            im.save(folder + '/' + name + '_0000.png')
        ex.on_executor_finished_delegate.f[0](ex, bad != 'queuefail')


class Detail(Obj):
    """FAKE_BAD=nanite:any refuses the call"""
    def get_nanite_settings(s, m):
        q = Obj()
        q.p['enabled'] = getattr(m, 'nanite', True)
        return q

    def set_nanite_settings(s, m, q, apply_changes):
        if BAD.get('any') == 'nanite':
            raise RuntimeError('refused')
        assert isinstance(m, Mesh) and apply_changes is True
        m.nanite = q.p['enabled']


here = dict(StaticMeshEditorSubsystem=Detail(), EditorActorSubsystem=Actors(), LevelEditorSubsystem=Levels(), UnrealEditorSubsystem=type('W', (Obj,), dict(get_editor_world=lambda s: 'world'))(), MoviePipelineQueueSubsystem=Render())
u.get_editor_subsystem = lambda c: here[c.__name__]


class Track:
    def add_section(s):
        return type('S', (), dict(set_range=lambda s, a, b: None, set_camera_binding_id=lambda s, b: None))()


class Sequence(Obj):
    def __init__(s, n):
        super().__init__()
        s.n = n

    def get_path_name(s):
        return '/Game/Shots/' + s.n

    set_display_rate = set_playback_start = set_playback_end = lambda s, x: None
    add_possessable = get_binding_id = lambda s, o: 'b'
    add_track = lambda s, c: Track()


u.AssetToolsHelpers = type('A', (), dict(get_asset_tools=staticmethod(lambda: type('T', (), dict(create_asset=lambda s, n, p, c, f: Sequence(n)))())))
u.SystemLibrary = type('S', (), dict(execute_console_command=staticmethod(lambda w, c: None), get_engine_version=staticmethod(lambda: 'pretend 5.9'), quit_editor=staticmethod(lambda: st.update(quit=True))))
u.EditorPythonScripting = type('P', (), dict(set_keep_python_script_alive=staticmethod(lambda b: None)))
u.register_slate_post_tick_callback = lambda f: st.update(cb=f) or 1
u.unregister_slate_post_tick_callback = lambda h: None
sys.modules['unreal'] = u
sp = importlib.util.spec_from_file_location('batch', os.path.join(os.path.dirname(HERE), 'unreal', 'batch.py'))
b = importlib.util.module_from_spec(sp)
sp.loader.exec_module(b)
sys.argv += ['--first', '0', '--wait', os.environ.get('FAKE_WAIT', '0')]
b.main()
while not st['quit']:
    st['cb'](.01)
    time.sleep(.001)
