"""One look-around view of the 1854 Union Square in Unreal 5.9. Runs inside UnrealEditor; square.py starts it and watches it.
Args: --models <unpacked square> --run <results> --list <text file: lines "path" and "lumen"> --until <seconds since 1970>
First a tiny test picture of three small things under the same light, per way of drawing; a way that fails it is dropped before the long import.
Then import, compare every part's size and place with the list, and take six square pictures (four sides, up, down) per way: "path" is Unreal's exact light, "lumen" its fast one.
square.py looks at every finished picture from outside and answers; a picture it refuses is drawn once more, then that way is dropped.
Pictures are plain light (EXR, no tone curve); brightness and color are set afterwards, for free. The sky behind the roofs is black here and is put in afterwards too.
The numbers for sun, sky and lamps are the free drawing's own. Unreal: x = east (+x), y = -y, z = up, cm."""
import json
import math
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import batch as B
import unreal

SIDE, SMALL, WIDE = 2048, 256, 100.0                 # pixels and degrees of one square picture; over 90 so that neighbours overlap
FACES = {'n': (0, 0), 'e': (90, 0), 's': (180, 0), 'w': (270, 0), 'up': (0, 90), 'down': (0, -90)}      # compass, up
TURN = dict(FACES, test=(0, 0))
SAMPLES = {'lumen': 16, 'path': 160}


def soft(what, f):
    """A setting that is nice to have: written down if Unreal refuses it"""
    try:
        f()
        B.log('SET ' + what)
        return True
    except Exception as e:  # noqa: BLE001
        B.log('NOT SET %s: %r' % (what, e))
        return False


def plain_import():
    """No Nanite (its coarser copies put brick over windows in session 5, and rays would hit the copies), no collision, no light map. Changed in memory only."""
    n = 0
    for p in unreal.EditorAssetLibrary.list_assets('/Interchange/Pipelines', recursive=True, include_folder=False):
        a = unreal.load_asset(p)
        try:
            q = a.get_editor_property('mesh_pipeline')
        except Exception:  # noqa: BLE001
            continue
        for k in ('build_nanite', 'collision', 'generate_lightmap_u_vs'):
            soft('%s off in %s' % (k, a.get_name()), lambda: q.set_editor_property(k, False))
        soft('no made-up collision', lambda: q.set_editor_property('fallback_collision_type', unreal.InterchangeMeshCollision.NONE))
        n += 1
    B.log('IMPORT SETTINGS changed in %d places' % n)


def box(m):
    b = m.get_bounding_box()
    return (b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z)


def check(parts, sizes):
    """Largest difference in cm between Unreal's own measure of each part and the list"""
    if set(parts) != set(sizes):
        raise RuntimeError('parts missing %s, too many %s' % (sorted(set(sizes) - set(parts))[:8], sorted(set(parts) - set(sizes))[:8]))
    worst = (0.0, '')
    for n, (x0, y0, z0, x1, y1, z1) in sizes.items():
        want = [100.0 * q for q in (x0, -y1, z0, x1, -y0, z1)]
        worst = max(worst, (max(abs(g - w) for g, w in zip(box(parts[n]), want)), n))
    if worst[0] > 1.0:
        raise RuntimeError('%s is %.1f cm out of place' % (worst[1], worst[0]))
    return worst


def stand(parts, places):
    """Static parts once, models at each of their places; every place is read back"""
    eas, worst, n = B.sub(unreal.EditorActorSubsystem), 0.0, 0
    for name, m in parts.items():
        for t in places.get(name, [None]):
            x, y, z, yaw, size = t or (0, 0, 0, 0, 1)
            v = unreal.Vector(100.0 * x, -100.0 * y, 100.0 * z)
            a = eas.spawn_actor_from_object(m, v, unreal.Rotator(roll=0.0, pitch=0.0, yaw=-yaw))
            a.set_actor_scale3d(unreal.Vector(size, size, size))
            g, r = a.get_actor_location(), a.get_actor_rotation()
            worst = max(worst, abs(g.x - v.x), abs(g.y - v.y), abs(g.z - v.z), abs((r.yaw + yaw + 180) % 360 - 180))
            n += 1
    if worst > 1.0:
        raise RuntimeError('something stands %.1f cm or degrees off' % worst)
    B.log('STANDING %d, worst %.3f' % (n, worst))


def pictured():
    """Part and surface of everything that has a picture, read from the files themselves: one surface name can be plain in one file and pictured in the other"""
    r = set()
    for f in ('models', 'static'):
        with open('%s/%s.glb' % (B.A['models'], f), 'rb') as h:
            size = int.from_bytes(h.read(20)[12:16], 'little')
            j = json.loads(h.read(size))
        for n in j['nodes']:
            for p in j['meshes'][n['mesh']]['primitives']:
                m = j['materials'][p['material']]
                if 'baseColorTexture' in m['pbrMetallicRoughness']:
                    r.add((n['name'], m['name']))
    return r


def surfaces(parts, pictured):
    bare = []
    for n, m in parts.items():
        for i in range(m.get_num_sections(0)):
            q = m.get_material(i)
            if q is None or q.get_name().startswith(('WorldGrid', 'Default')):
                raise RuntimeError('no surface on ' + n)
            if (n, re.sub(r'^MI?_', '', q.get_name())) in pictured and not B.pictures_of(q):
                bare.append(q.get_name())
    if bare:
        raise RuntimeError('surfaces without their picture: %s' % sorted(set(bare))[:8])


def leaves(parts, info):
    """Light shines through leaves; horses and faces hardly shine. If one of these can't be made, the plain surface stays."""
    lib, tools = unreal.MaterialEditingLibrary, unreal.AssetToolsHelpers.get_asset_tools()
    for name, d in info.items():
        def make():
            users = [(m, i) for m in parts.values() for i in range(m.get_num_sections(0)) if m.get_material(i) and re.sub(r'^MI?_', '', m.get_material(i).get_name()) == name]
            pic = next(v for v in lib.get_material_used_textures(users[0][0].get_material(users[0][1])) if v and d.get('pic', name) in v.get_name())
            m = tools.create_asset('Leaf_' + name, '/Game/Leaves_' + B.S['stamp'], unreal.Material, unreal.MaterialFactoryNew())
            m.set_editor_property('two_sided', True)
            if 'through' in d:
                m.set_editor_property('shading_model', unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE)
            t = lib.create_material_expression(m, unreal.MaterialExpressionTextureSample, -600, 0)
            t.set_editor_property('texture', pic)
            if 'shine' in d and not lib.connect_material_property(t, 'RGB', unreal.MaterialProperty.MP_BASE_COLOR):
                raise RuntimeError('not connected')
            for prop, k in ((unreal.MaterialProperty.MP_BASE_COLOR, d['front']), (unreal.MaterialProperty.MP_SUBSURFACE_COLOR, d['through'])) if 'through' in d else ():
                c = lib.create_material_expression(m, unreal.MaterialExpressionConstant3Vector, -600, 300)
                c.set_editor_property('constant', unreal.LinearColor(*k, 1.0))
                x = lib.create_material_expression(m, unreal.MaterialExpressionMultiply, -300, 0)
                if not (lib.connect_material_expressions(t, 'RGB', x, 'A') and lib.connect_material_expressions(c, '', x, 'B') and lib.connect_material_property(x, '', prop)):
                    raise RuntimeError('not connected')
            for prop, k in ((unreal.MaterialProperty.MP_ROUGHNESS, d.get('rough', .5)), (unreal.MaterialProperty.MP_SPECULAR, .5 * d.get('shine', 1.))):
                r = lib.create_material_expression(m, unreal.MaterialExpressionConstant, -300, 500)
                r.set_editor_property('r', k)
                lib.connect_material_property(r, '', prop)
            lib.recompile_material(m)
            for q, i in users:
                q.set_material(i, m)
        soft('surface ' + name, make)


def light(J, folder):
    to = J['sun']['to']
    d = [-to[0], to[1], -to[2]]                 # the way the light travels, in Unreal's axes
    r = unreal.MathLibrary.find_look_at_rotation(unreal.Vector(0, 0, 0), unreal.Vector(*[100.0 * q for q in d]))
    sun = B.spawn(unreal.DirectionalLight, unreal.Vector(0, 0, 5000), r)
    c = B.comp(sun, unreal.DirectionalLightComponent)
    c.set_mobility(unreal.ComponentMobility.MOVABLE)
    c.set_editor_property('intensity', J['sun']['power'])
    c.set_light_color(unreal.LinearColor(*J['sun']['color'], 1.0), False)
    c.set_editor_property('light_source_angle', math.degrees(J['sun']['angle']))
    c.set_editor_property('atmosphere_sun_light', False)
    f = sun.get_actor_forward_vector()
    if max(abs(f.x - d[0]), abs(f.y - d[1]), abs(f.z - d[2])) > 0.01:
        raise RuntimeError('sun points the wrong way')
    t = unreal.AssetImportTask()
    for k, v in dict(filename=folder + '/sky.hdr', destination_path='/Game/Sky_' + B.S['stamp'], destination_name='sky', automated=True, replace_existing=True, save=False).items():
        t.set_editor_property(k, v)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([t])
    sky = next((a for a in map(unreal.load_asset, unreal.EditorAssetLibrary.list_assets('/Game/Sky_' + B.S['stamp'], recursive=True, include_folder=False)) if isinstance(a, unreal.TextureCube)), None)
    if sky is None:
        raise RuntimeError('the sky did not come in as a sky')
    k = B.comp(B.spawn(unreal.SkyLight, unreal.Vector(0, 0, 3000)), unreal.SkyLightComponent)
    k.set_mobility(unreal.ComponentMobility.MOVABLE)
    k.set_editor_property('real_time_capture', False)
    k.set_editor_property('source_type', unreal.SkyLightSourceType.SLS_SPECIFIED_CUBEMAP)
    k.set_editor_property('cubemap', sky)
    k.set_editor_property('intensity', J['sky']['power'])
    k.set_editor_property('lower_hemisphere_is_black', False)
    soft('sky detail', lambda: k.set_editor_property('cubemap_resolution', 512))
    k.recapture_sky()
    n = 0
    for l in J['lamps']:                         # inside the shops
        def lamp():
            m = l['matrix']
            fwd = unreal.Vector(-m[2], m[6], -m[10])
            up = unreal.Vector(m[1], -m[5], m[9])
            a = B.spawn(unreal.RectLight, unreal.Vector(100 * m[3], -100 * m[7], 100 * m[11]), unreal.MathLibrary.make_rot_from_xz(fwd, up))
            c = B.comp(a, unreal.RectLightComponent)
            c.set_mobility(unreal.ComponentMobility.MOVABLE)
            c.set_editor_property('intensity_units', unreal.LightUnits.CANDELAS)
            c.set_editor_property('intensity', l['watts'] / math.pi)
            c.set_light_color(unreal.LinearColor(*l['color'], 1.0), False)
            c.set_editor_property('source_width', 100.0 * l['size'][0])
            c.set_editor_property('source_height', 100.0 * l['size'][1])
            c.set_editor_property('attenuation_radius', 2000.0)
        n += soft('lamp ' + l['name'], lamp)
    B.log('LIGHT sun, sky, %d of %d lamps' % (n, len(J['lamps'])))


def camera(at, face, way):
    yaw, up = TURN[face]
    a = B.spawn(unreal.CineCameraActor, unreal.Vector(100.0 * at[0], -100.0 * at[1], 100.0 * at[2]), unreal.Rotator(roll=0.0, pitch=float(up), yaw=yaw - 90.0))
    a.set_actor_label('cam_%s_%s' % (way, face))
    c = a.get_cine_camera_component()
    fb = c.get_editor_property('filmback')
    fb.set_editor_property('sensor_width', 36.0)
    fb.set_editor_property('sensor_height', 36.0)
    c.set_editor_property('filmback', fb)
    c.set_editor_property('current_focal_length', 18.0 / math.tan(math.radians(WIDE / 2)))
    f = c.get_editor_property('focus_settings')
    f.set_editor_property('focus_method', unreal.CameraFocusMethod.DISABLE)
    c.set_editor_property('focus_settings', f)
    p = c.get_editor_property('post_process_settings')
    lumen, ways = way == 'lumen', unreal.DynamicGlobalIlluminationMethod
    v = dict(auto_exposure_method=unreal.AutoExposureMethod.AEM_MANUAL, auto_exposure_apply_physical_camera_exposure=False, auto_exposure_bias=0.0,
             vignette_intensity=0.0, bloom_intensity=0.0, motion_blur_amount=0.0, scene_fringe_intensity=0.0, film_grain_intensity=0.0, dynamic_global_illumination_method=ways.LUMEN, reflection_method=unreal.ReflectionMethod.LUMEN)
    if lumen:
        v.update(lumen_final_gather_quality=2.0, lumen_scene_lighting_quality=2.0, lumen_scene_detail=2.0, lumen_max_trace_distance=40000.0)
    for n, x in v.items():
        p.set_editor_property('override_' + n, True)
        p.set_editor_property(n, x)
    c.set_editor_property('post_process_settings', p)
    p = c.get_editor_property('post_process_settings')
    for n in ('auto_exposure_method', 'auto_exposure_bias', 'dynamic_global_illumination_method'):
        if p.get_editor_property(n) != v[n]:
            raise RuntimeError('camera setting %s did not read back' % n)
    c.set_editor_property('post_process_blend_weight', 1.0)
    return a


def job(level, name, seq, folder, side):
    """The house kit's picture queue, with a square picture, plain light and, for "path", Unreal's slow exact light"""
    way = name.split('_')[0]
    q = B.sub(unreal.MoviePipelineQueueSubsystem).get_queue()
    q.delete_all_jobs()
    j = q.allocate_new_job(unreal.MoviePipelineExecutorJob)
    j.set_editor_property('job_name', name)
    j.set_editor_property('map', unreal.SoftObjectPath(level))
    j.set_editor_property('sequence', unreal.SoftObjectPath(seq.get_path_name()))
    j.set_config_mode(unreal.MoviePipelineConfigMode.PRESET)
    cfg = j.get_configuration()
    add = cfg.find_or_add_setting_by_class
    add(unreal.MoviePipelineDeferredPassBase if way == 'lumen' else unreal.MoviePipelineDeferredPass_PathTracer)
    e = add(unreal.MoviePipelineImageSequenceOutput_EXR)
    e.set_editor_property('multilayer', False)
    add(unreal.MoviePipelineColorSetting).set_editor_property('disable_tone_curve', True)
    o = add(unreal.MoviePipelineOutputSetting)
    for k, v in dict(output_directory=unreal.DirectoryPath(folder), file_name_format=name + '_{frame_number}', output_resolution=unreal.IntPoint(side, side), override_existing_output=True, use_custom_playback_range=False).items():
        o.set_editor_property(k, v)
    aa, warm = add(unreal.MoviePipelineAntiAliasingSetting), B.WARM if way == 'lumen' else 4
    for k, v in dict(override_anti_aliasing=True, anti_aliasing_method=unreal.AntiAliasingMethod.AAM_NONE, spatial_sample_count=SAMPLES[way], temporal_sample_count=1, use_camera_cut_for_warm_up=False,
                     engine_warm_up_count=warm, render_warm_up_count=warm, render_warm_up_frames=True).items():
        aa.set_editor_property(k, v)


def shoot(level, name, seq, folder, side):
    """Counts only if the queue says success, exactly one new picture lies in the folder, which was empty, and square.py finds it sound"""
    job(level, name, seq, folder, side)
    ex = unreal.MoviePipelinePIEExecutor()
    ex.on_executor_finished_delegate.add_callable_unique(B.on_finished)
    ex.on_executor_errored_delegate.add_callable_unique(B.on_errored)
    B.S['exec'], B.S['queue'], t = ex, None, time.time()
    B.sub(unreal.MoviePipelineQueueSubsystem).render_queue_with_executor_instance(ex)
    while B.S['queue'] is None:                  # square.py stops a picture that takes too long
        yield
    for _ in range(30):
        yield
    got = [f for f in os.listdir(folder) if f.lower().endswith('.exr')]
    if not B.S['queue'] or len(got) != 1:
        raise RuntimeError('queue success=%s, pictures %s' % (B.S['queue'], got))
    B.S['exec'], took, t = None, time.time() - t, time.time()
    B.write(folder + '/look.txt', got[0])
    while not os.path.exists(folder + '/verdict.txt') and time.time() - t < 120:
        yield
    v = open(folder + '/verdict.txt').read() if os.path.exists(folder + '/verdict.txt') else 'nobody looked at it'
    if not v.startswith('ok'):
        raise RuntimeError('picture refused: ' + v)
    B.log('PICTURE %s %.0f s, %s' % (name, took, v))


def picture(level, at, way, face, side, wait):
    """One picture in its own folder; True if it is sound"""
    key = way + '_' + face
    d = B.A['run'] + '/' + key
    if os.path.exists(d + '/done.txt'):
        return True
    if os.path.exists(d + '/flag.txt'):
        return False
    B.beat(key)
    folder, cam = d + '/picture', None
    if os.path.exists(folder):                   # left by a first try
        os.rename(folder, d + '/refused-%d' % time.time())
    os.makedirs(folder)
    try:
        cam = camera(at, face, way)
        seq = B.sequence('%s_%s_%d' % (key, B.S['stamp'], time.time() % 10000), cam)
        for _ in B.settle(wait):
            yield
        if not B.sub(unreal.LevelEditorSubsystem).save_current_level():
            raise RuntimeError('level not saved')
        for _ in shoot(level, key, seq, folder, side):
            yield
        B.write(d + '/done.txt', 'ok')
        return True
    except Exception as e:  # noqa: BLE001
        B.log('FLAG %s: %r' % (key, e))
        B.write(d + '/flag.txt', '%r' % (e,))
        return False
    finally:
        if cam:
            B.sub(unreal.EditorActorSubsystem).destroy_actor(cam)


def small_test(level, J, ways):
    """Ball, wall and floor 2 km up in the empty level: finds out in minutes which way of drawing works here, and builds the first shaders"""
    B.beat('import-test')
    parts = B.import_glb(B.A['models'] + '/test.glb', '/Game/Test_' + B.S['stamp'])
    check(parts, J['test'])
    acts = {}
    B.place(parts, acts)
    good = []
    for way in ways:
        ok = yield from picture(level, J['test_at'], way, 'test', SMALL, 5.0)
        if ok:
            good.append(way)
    for a in acts.values():
        B.sub(unreal.EditorActorSubsystem).destroy_actor(a)
    B.log('SMALL TEST works: %s' % (', '.join(good) or 'NONE'))
    if not good:
        raise RuntimeError('no way of drawing works here')
    return good


def bring_in(J):
    """The square's parts: from this computer's disk if an earlier try saved them, else imported"""
    note, parts = B.A['models'] + '/saved.txt', {}
    if os.path.exists(note):
        B.beat('import-saved')
        for f in open(note).read().split():
            for p in unreal.EditorAssetLibrary.list_assets(f, recursive=True, include_folder=False):
                a = unreal.load_asset(p)
                if isinstance(a, unreal.StaticMesh):
                    parts[a.get_name()] = a
        if set(parts) == set(J['sizes']):
            B.log('PARTS taken from the disk')
            return parts, False
        B.log('SAVED PARTS not whole: %d' % len(parts))
        parts = {}
    for f in ('models', 'static'):
        B.beat('import-' + f)
        yield
        parts.update(B.import_glb('%s/%s.glb' % (B.A['models'], f), '/Game/%s_%s' % (f, B.S['stamp'])))
        yield
    return parts, True


def full_parts(parts, J):
    tool = B.sub(unreal.StaticMeshEditorSubsystem)
    still = [n for n, m in parts.items() if tool.get_nanite_settings(m).get_editor_property('enabled')]
    B.log('NANITE on in %d parts' % len(still))
    if not still:
        return
    # then at least the parts nearest to the camera, for four minutes; rays use the full parts
    unreal.SystemLibrary.execute_console_command(None, 'r.RayTracing.Nanite.Mode 1')
    x, y = J['at'][:2]
    far = lambda n: 0 if n in J['places'] else max(J['sizes'][n][0] - x, x - J['sizes'][n][3], 0) + max(J['sizes'][n][1] - y, y - J['sizes'][n][4], 0)
    t, n = time.time(), 0
    for k in sorted(still, key=far):
        if time.time() - t > 240:
            break
        q = tool.get_nanite_settings(parts[k])
        q.set_editor_property('enabled', False)
        tool.set_nanite_settings(parts[k], q, True)
        n += 1
    B.log('NANITE taken off the nearest %d parts' % n)


def work():
    B.beat('start')
    B.S['stamp'] = time.strftime('%Y%m%d_%H%M%S')
    J = json.load(open(B.A['models'] + '/scene.json'))
    ways = [q.strip() for q in open(B.A['list']) if q.strip()]
    level = '/Game/Levels/Q_' + B.S['stamp']
    if not B.sub(unreal.LevelEditorSubsystem).new_level(level):
        raise RuntimeError('new level failed')
    others = [a.get_name() for a in B.sub(unreal.EditorActorSubsystem).get_all_level_actors() if isinstance(a, unreal.PostProcessVolume)]
    if others:
        raise RuntimeError('other light settings in the level: %s' % others)
    plain_import()
    light(J, B.A['models'])
    ways = yield from small_test(level, J, ways)
    parts, fresh = yield from bring_in(J)
    B.beat('import-check')
    B.log('SIZES %d parts, worst %.2f cm (%s)' % (len(parts), *check(parts, J['sizes'])))
    if fresh:
        full_parts(parts, J)
        surfaces(parts, pictured())
        B.log('SURFACES all with their pictures')
        leaves(parts, J['leaves'])
        yield

        def save():
            t = time.time()
            for f in ('models', 'static', 'Leaves'):
                if f == 'Leaves' and not J['leaves']:
                    continue
                if not unreal.EditorAssetLibrary.save_directory('/Game/%s_%s' % (f, B.S['stamp']), only_if_is_dirty=False):
                    raise RuntimeError('refused ' + f)
            B.write(B.A['models'] + '/saved.txt', '/Game/models_%s /Game/static_%s' % (B.S['stamp'], B.S['stamp']))
            B.log('SAVED in %.0f s' % (time.time() - t))
        soft('parts kept for a second try', save)
    stand(parts, J['places'])
    for way in ways:
        for face in FACES:
            if float(B.A['until']) and time.time() + 60 > float(B.A['until']):
                B.log('OUT OF TIME before %s %s' % (way, face))
                break
            ok = yield from picture(level, J['at'], way, face, SIDE, 30.0 if face == 'n' else 3.0)
            flag = '%s/%s_%s/flag.txt' % (B.A['run'], way, face)
            if not ok and 'RuntimeError' in open(flag).read():      # once more, then this way is dropped: a round picture needs all six. One that hung or crashed Unreal isn't tried again
                os.rename(flag, flag.replace('flag', 'first-try'))
                ok = yield from picture(level, J['at'], way, face, SIDE, 10.0)
            if not ok:
                B.log('DROPPED %s after %s' % (way, face))
                break
    B.beat('finished')
    B.log('BATCH FINISHED')


if __name__ == '__main__':
    B.work = work
    B.main()
