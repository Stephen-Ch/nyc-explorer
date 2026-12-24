"""Draws every house of a list in Unreal 5.9. Runs inside UnrealEditor through -ExecutePythonScript; go.py starts it and watches it.
Args: --models <folder with one folder per house> --run <results folder> --list <text file, one house per line> --until <seconds since 1970>
A line "id" is drawn after a short wait, "id@45" after 45 seconds into the folder id-wait45, "id@C" with light setting C into the folder id-lightC.
Street, surfaces, light and level are loaded once. Per house: own import folder, checks, own camera and shot, picture in its own empty folder, then cleared.
Unreal axes used here: x = metres right of the left party line, y = metres OUT from the front wall, z = up (all x 100, cm)."""
import datetime
import hashlib
import json
import math
import os
import re
import sys
import time

import unreal

W, H = 1920, 1080
ALT, OFF = math.radians(26.0), math.radians(51.0)
TO_SUN = (-math.sin(OFF) * math.cos(ALT), math.cos(OFF) * math.cos(ALT), math.sin(ALT))
CAMERA_AT, PAN = (-592.0, 1609.0, 165.0), 29.0
WARM, SAMPLES = 90, 16         # frames thrown away before a picture, frames averaged into it
QUEUE_LIMIT = 200.0            # seconds one picture may take
FIRST_WAIT, WAIT = 45.0, 10.0  # seconds for surfaces to settle, first house and later ones
LIGHT = {'A': (0.0, 6500.0), 'B': (-0.4, 6500.0), 'C': (-0.8, 6500.0), 'D': (-1.2, 6500.0), 'E': (-0.8, 5500.0), 'F': (-0.8, 5000.0)}      # exposure in stops, white balance in kelvin
DEFAULT = 'A'                  # what a line without a letter gets
FLAT = ('front_brick', 'basement_stone', 'rain_streaks')      # parts drawn without Nanite
SPARE = 90.0                   # a house is started only if this many seconds are left
A = {'models': None, 'run': None, 'list': None, 'until': '0', 'wait': str(WAIT), 'first': str(FIRST_WAIT)}
S = {'done': False, 'handle': None, 'gen': None, 'log': None, 'exec': None, 'queue': None}


def split(line):
    """house, seconds to wait or '', light letter or '', folder name"""
    hid, _, extra = line.partition('@')
    if not extra:
        return hid, '', '', hid
    if extra in LIGHT:
        return hid, '', extra, hid + '-light' + extra
    float(extra)
    return hid, extra, '', hid + '-wait' + extra


def log(m):
    if S['log']:
        S['log'].write('%s %s\n' % (datetime.datetime.now().isoformat(timespec='seconds'), m))
        S['log'].flush()


def write(path, text):
    with open(path + '.part', 'w', encoding='ascii', errors='replace') as f:
        f.write(text)
    for _ in range(20):
        try:
            return os.replace(path + '.part', path)
        except PermissionError:      # the watcher is reading it just now
            time.sleep(.05)


def beat(what):
    """What Unreal is busy with and since when; go.py stops a house that takes too long."""
    write(A['run'] + '/now.txt', '%s %.0f' % (what, time.time()))


def finish(why=''):
    if S['done']:
        return
    S['done'] = True
    if why:
        log('STOPPED ' + why)
    if S['handle'] is not None:
        unreal.unregister_slate_post_tick_callback(S['handle'])
    log('PY END')
    unreal.SystemLibrary.quit_editor()


def sha(p):
    with open(p, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def sub(cls):
    return unreal.get_editor_subsystem(cls)


def spawn(cls, loc, rot=None):
    return sub(unreal.EditorActorSubsystem).spawn_actor_from_class(cls, loc, rot or unreal.Rotator(0, 0, 0))


def comp(actor, cls):
    c = actor.get_component_by_class(cls)
    if c is None:
        raise RuntimeError('no %s' % cls.__name__)
    return c


# ---------------------------------------------------------------- models
def import_glb(path, folder):
    if unreal.EditorAssetLibrary.list_assets(folder, recursive=True, include_folder=False):
        raise RuntimeError('import folder is not empty: ' + folder)
    man = unreal.InterchangeManager.get_interchange_manager_scripted()
    par = unreal.ImportAssetParameters()
    par.set_editor_property('is_automated', True)
    par.set_editor_property('replace_existing', True)
    t = time.time()
    man.import_asset(folder, unreal.InterchangeManager.create_source_data(path), par)
    out = {}
    for p in unreal.EditorAssetLibrary.list_assets(folder, recursive=True, include_folder=False):
        a = unreal.load_asset(p)
        if isinstance(a, unreal.StaticMesh):
            out[a.get_name()] = a
    log('IMPORT %s: %d parts in %.1f s' % (os.path.basename(path), len(out), time.time() - t))
    return out


def full_detail(meshes):
    """Unreal's Nanite makes a coarser copy of a part with over 128 triangles. For a flat wall with openings that copy is the likely reason for brick over windows in session 5 (2 of 120 houses).
    So the front wall is drawn as it is. If Unreal refuses, the house is drawn all the same: idcheck.py looks for covered windows in every picture."""
    for n in [n for n in FLAT if n in meshes]:
        try:
            m, tool = meshes[n], sub(unreal.StaticMeshEditorSubsystem)
            q = tool.get_nanite_settings(m)
            q.set_editor_property('enabled', False)
            tool.set_nanite_settings(m, q, True)
            log('NANITE %s off: %s' % (n, not tool.get_nanite_settings(m).get_editor_property('enabled')))
        except Exception as e:  # noqa: BLE001
            log('NANITE %s not changed: %r' % (n, e))


def place(meshes, made):
    eas = sub(unreal.EditorActorSubsystem)
    for n, m in meshes.items():
        a = eas.spawn_actor_from_object(m, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
        made[n] = a
        a.set_actor_label(n)


def bounds(a):
    o, e = a.get_actor_bounds(False)
    return (o.x - e.x, o.y - e.y, o.z - e.z, o.x + e.x, o.y + e.y, o.z + e.z)


def gap(actors, wanted, shift=0.0):
    """Largest distance in cm between where parts are and where they should be; every wanted part must be there and no other."""
    if set(actors) != set(wanted):
        raise RuntimeError('parts missing %s, parts too many %s' % (sorted(set(wanted) - set(actors))[:8], sorted(set(actors) - set(wanted))[:8]))
    worst = (0.0, '')
    for n, w in wanted.items():
        w = (w[0] + shift, w[1], w[2], w[3] + shift, w[4], w[5])
        worst = max(worst, (max(abs(g - 100.0 * q) for g, q in zip(bounds(actors[n]), w)), n))
    return worst


def pictures_of(mi):
    t = [x.get_name() for x in unreal.MaterialEditingLibrary.get_material_used_textures(mi) if x]
    if not t and isinstance(mi, unreal.MaterialInstanceConstant):
        for p in unreal.MaterialEditingLibrary.get_texture_parameter_names(mi):
            v = unreal.MaterialEditingLibrary.get_material_instance_texture_parameter_value(mi, p)
            if v is not None:
                t.append(v.get_name())
    return t


def see_through(m):
    """Rain streaks are dirt on nothing. If Unreal took their surface for a solid one they would be dark plates on the wall, so then they are left out."""
    q = None
    try:
        while isinstance(m, unreal.MaterialInstanceConstant):      # the nearest one up the line that says so decides
            q = m.get_editor_property('base_property_overrides')
            if q.get_editor_property('override_blend_mode'):
                break
            m, q = m.get_editor_property('parent'), None
        kind = str((q or m).get_editor_property('blend_mode')).upper()
        log('STREAKS surface is %s' % kind)
        return 'TRANSLUCENT' in kind or 'MASKED' in kind
    except Exception as e:  # noqa: BLE001
        log('STREAKS not known: %r' % (e,))
        return False


# ---------------------------------------------------------------- light and camera
def light():
    r = unreal.MathLibrary.find_look_at_rotation(unreal.Vector(0, 0, 0), unreal.Vector(*[-100.0 * q for q in TO_SUN]))
    sun = spawn(unreal.DirectionalLight, unreal.Vector(0, 0, 3000), r)
    c = comp(sun, unreal.DirectionalLightComponent)
    c.set_mobility(unreal.ComponentMobility.MOVABLE)
    c.set_editor_property('intensity', 14.0)
    c.set_editor_property('atmosphere_sun_light', True)
    c.set_editor_property('light_source_angle', 0.6)
    spawn(unreal.SkyAtmosphere, unreal.Vector(0, 0, 0))
    kc = comp(spawn(unreal.SkyLight, unreal.Vector(0, 0, 2000)), unreal.SkyLightComponent)
    kc.set_mobility(unreal.ComponentMobility.MOVABLE)
    kc.set_editor_property('real_time_capture', True)
    f = sun.get_actor_forward_vector()
    if max(abs(f.x + TO_SUN[0]), abs(f.y + TO_SUN[1]), abs(f.z + TO_SUN[2])) > 0.01:
        raise RuntimeError('sun points the wrong way')


def grade(target, letter):
    bias, kelvin = LIGHT[letter]
    p = target.get_editor_property('post_process_settings')
    lumen = unreal.DynamicGlobalIlluminationMethod.LUMEN
    v = dict(auto_exposure_method=unreal.AutoExposureMethod.AEM_MANUAL, auto_exposure_apply_physical_camera_exposure=False,
             auto_exposure_bias=bias, temperature_type=unreal.TemperatureMethod.TEMP_WHITE_BALANCE, white_temp=kelvin, vignette_intensity=0.0, bloom_intensity=0.1, motion_blur_amount=0.0,
             dynamic_global_illumination_method=lumen, reflection_method=unreal.ReflectionMethod.LUMEN,
             lumen_final_gather_quality=2.0, lumen_scene_lighting_quality=2.0)
    for n, x in v.items():
        p.set_editor_property('override_' + n, True)
        p.set_editor_property(n, x)
    target.set_editor_property('post_process_settings', p)
    p = target.get_editor_property('post_process_settings')
    for n in ('dynamic_global_illumination_method', 'auto_exposure_method', 'auto_exposure_bias', 'temperature_type', 'white_temp'):
        x, y = v[n], p.get_editor_property(n)
        if not p.get_editor_property('override_' + n) or (abs(y - x) > 1e-3 if isinstance(x, float) else y != x):
            raise RuntimeError('camera setting %s did not read back: %s' % (n, y))
    return dict(letter=letter, exposure=p.get_editor_property('auto_exposure_bias'), white_balance=p.get_editor_property('white_temp'), metering=str(p.get_editor_property('auto_exposure_method')))


def film_camera(label, lens, shift, letter):
    a = spawn(unreal.CineCameraActor, unreal.Vector(*CAMERA_AT), unreal.Rotator(roll=0.0, pitch=0.0, yaw=-90.0 + PAN))
    a.set_actor_label(label)
    c = a.get_cine_camera_component()
    fb = c.get_editor_property('filmback')
    fb.set_editor_property('sensor_width', 36.0)
    fb.set_editor_property('sensor_height', 20.25)
    fb.set_editor_property('sensor_vertical_offset', shift * 36.0)      # Blender's shift is a share of the picture width; this is mm on the film
    c.set_editor_property('filmback', fb)
    c.set_editor_property('current_focal_length', lens)
    f = c.get_editor_property('focus_settings')
    f.set_editor_property('focus_method', unreal.CameraFocusMethod.DISABLE)
    c.set_editor_property('focus_settings', f)
    used = grade(c, letter)
    c.set_editor_property('post_process_blend_weight', 1.0)
    return a, used


def sequence(name, cam):
    s = unreal.AssetToolsHelpers.get_asset_tools().create_asset(name, '/Game/Shots', unreal.LevelSequence, unreal.LevelSequenceFactoryNew())
    s.set_display_rate(unreal.FrameRate(24, 1))
    s.set_playback_start(0)
    s.set_playback_end(1)
    b = s.add_possessable(cam)
    sec = s.add_track(unreal.MovieSceneCameraCutTrack).add_section()
    sec.set_range(0, 1)
    sec.set_camera_binding_id(s.get_binding_id(b))
    unreal.EditorAssetLibrary.save_loaded_asset(s)
    return s


# ---------------------------------------------------------------- pictures
def job(level, name, seq, folder):
    q = sub(unreal.MoviePipelineQueueSubsystem).get_queue()
    q.delete_all_jobs()
    j = q.allocate_new_job(unreal.MoviePipelineExecutorJob)
    j.set_editor_property('job_name', name)
    j.set_editor_property('map', unreal.SoftObjectPath(level))
    j.set_editor_property('sequence', unreal.SoftObjectPath(seq.get_path_name()))
    j.set_config_mode(unreal.MoviePipelineConfigMode.PRESET)
    cfg = j.get_configuration()
    cfg.find_or_add_setting_by_class(unreal.MoviePipelineDeferredPassBase)
    cfg.find_or_add_setting_by_class(unreal.MoviePipelineImageSequenceOutput_PNG)
    o = cfg.find_or_add_setting_by_class(unreal.MoviePipelineOutputSetting)
    o.set_editor_property('output_directory', unreal.DirectoryPath(folder))
    o.set_editor_property('file_name_format', name + '_{frame_number}')
    o.set_editor_property('output_resolution', unreal.IntPoint(W, H))
    o.set_editor_property('override_existing_output', True)
    o.set_editor_property('use_custom_playback_range', False)
    aa = cfg.find_or_add_setting_by_class(unreal.MoviePipelineAntiAliasingSetting)
    aa.set_editor_property('override_anti_aliasing', True)
    aa.set_editor_property('anti_aliasing_method', unreal.AntiAliasingMethod.AAM_NONE)
    aa.set_editor_property('spatial_sample_count', SAMPLES)
    aa.set_editor_property('temporal_sample_count', 1)
    aa.set_editor_property('use_camera_cut_for_warm_up', False)
    aa.set_editor_property('engine_warm_up_count', WARM)
    aa.set_editor_property('render_warm_up_count', WARM)
    aa.set_editor_property('render_warm_up_frames', True)
    S['queue_settings'] = found = sorted({type(x).__name__ for x in cfg.get_user_settings()})
    if [n for n in found if re.search('Color|ConsoleVariable|GameOverride|GamePass', n)]:      # these could change the light behind the camera's back
        raise RuntimeError('render settings that could change the light: %s' % found)


def on_finished(executor, success):
    if executor is S['exec']:      # not a late word from an earlier picture
        S['queue'] = bool(success)


def on_errored(executor, pipeline, fatal, reason):
    log('QUEUE ERROR fatal=%s %s' % (fatal, reason))


def take(level, name, seq, folder):
    """Counts only if the queue says success and exactly one new picture lies in the folder, which was empty."""
    job(level, name, seq, folder)
    ex = unreal.MoviePipelinePIEExecutor()
    ex.on_executor_finished_delegate.add_callable_unique(on_finished)
    ex.on_executor_errored_delegate.add_callable_unique(on_errored)
    S['exec'], S['queue'], t = ex, None, time.time()
    sub(unreal.MoviePipelineQueueSubsystem).render_queue_with_executor_instance(ex)
    while S['queue'] is None and time.time() - t < QUEUE_LIMIT:
        yield
    took = time.time() - t
    if S['queue'] is None:
        ex.cancel_all_jobs()
        t = time.time()
        while S['queue'] is None and time.time() - t < 20:
            yield
        raise RuntimeError('picture took over %.0f s' % QUEUE_LIMIT)
    for _ in range(30):
        yield
    got = [f for f in os.listdir(folder) if f.lower().endswith('.png')]
    if not S['queue'] or len(got) != 1 or not got[0].startswith(name + '_'):
        raise RuntimeError('queue success=%s, pictures %s' % (S['queue'], got))
    S['exec'] = None
    S['shot'] = (folder + '/' + got[0], took)


# ---------------------------------------------------------------- one house
def settle(seconds):
    t, n = time.time(), 0
    while n < 30 or time.time() - t < seconds:
        n += 1
        yield


def one(line, level, street, right, right_at, surface, first):
    hid, special, letter, key = split(line)
    name = 'h_' + key.replace('-', '_')
    folder, t0 = A['run'] + '/' + key, time.time()
    info = json.load(open(A['models'] + '/' + hid + '/expected.json'))
    if info['house_id'] != hid:
        raise RuntimeError('the size list belongs to ' + info['house_id'])
    if os.path.exists(folder + '/picture') and os.listdir(folder + '/picture'):
        raise RuntimeError('picture folder is not empty')
    os.makedirs(folder + '/picture', exist_ok=True)
    acts, cam = {}, None
    glb = A['models'] + '/' + hid + '/house.glb'
    try:
        parts = import_glb(glb, '/Game/Houses/%s_%s' % (name, S['stamp']))
        if not S['streaks']:
            parts.pop('rain_streaks', None)
            info['parts'].pop('rain_streaks', None)
        full_detail(parts)
        place(parts, acts)
        for n, a in acts.items():
            m = surface.get(info['materials'].get(n))
            if m is None:
                raise RuntimeError('no surface for ' + n)
            a.static_mesh_component.set_material(0, m)
            if a.static_mesh_component.get_material(0) != m:
                raise RuntimeError('surface did not stick on ' + n)
        for n, a in right.items():
            a.set_actor_location(unreal.Vector(100.0 * info['width'], 0, 0), False, False)
        worst = gap(acts, info['parts'])
        side = gap(right, right_at, info['width'])
        log('HOUSE %s parts %d, worst gap %.2f cm (%s), right side %.2f cm' % (key, len(acts), worst[0], worst[1], side[0]))
        if max(worst[0], side[0]) > 1.0:
            raise RuntimeError('a part is more than 1 cm out of place')
        k = info['camera']
        cam, used = film_camera('cam_' + name, k['lens'], k['shift'], letter or DEFAULT)
        seq = sequence(name + '_' + S['stamp'], cam)
        for _ in settle(float(special) if special else float(A['first'] if first else A['wait'])):
            yield
        if not sub(unreal.LevelEditorSubsystem).save_current_level():
            raise RuntimeError('level not saved')
        if first and letter:      # light test: the long first wait goes into a warm-up picture that isn't used, so all kept ones wait the same
            os.makedirs(folder + '/warm-up', exist_ok=True)
            for _ in take(level, name, seq, folder + '/warm-up'):
                yield
            for _ in settle(float(A['wait'])):
                yield
        for _ in take(level, name, seq, folder + '/picture'):
            yield
        p, took = S['shot']
        if os.path.getmtime(p) < t0 - 2:
            raise RuntimeError('picture is older than its start')
        write(folder + '/done.txt', json.dumps(dict(house_id=hid, light=used, streaks=S['streaks'], queue_settings=S['queue_settings'], picture=os.path.basename(p), sha256=sha(p), model=sha(glb), started=round(t0), seconds=round(time.time() - t0, 1), queue_seconds=round(took, 1))))
        log('PICTURE %s %.0f s' % (key, time.time() - t0))
    finally:
        eas = sub(unreal.EditorActorSubsystem)
        for a in list(acts.values()) + ([cam] if cam else []):
            eas.destroy_actor(a)


def work():
    beat('start')
    S['stamp'] = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
    lines = [q.strip() for q in open(A['list']) if q.strip()]
    level = '/Game/Levels/L_' + S['stamp']
    if not sub(unreal.LevelEditorSubsystem).new_level(level):
        raise RuntimeError('new level failed')
    street, want = {}, json.load(open(A['models'] + '/street-expected.json'))
    place(import_glb(A['models'] + '/street.glb', '/Game/Street_' + S['stamp']), street)
    worst = gap(street, want)
    if worst[0] > 1.0:
        raise RuntimeError('street part %s is %.1f cm out of place' % (worst[1], worst[0]))
    surface = {}
    pics = json.load(open(A['models'] + '/surfaces.json'))
    for n in [n for n in street if n.startswith('swatch_')]:
        a = street.pop(n)
        m = a.static_mesh_component.get_material(0)
        surface[n[7:]] = m
        if pics.get(n[7:]) and not any(pics[n[7:]] + '_diff' in t.lower() for t in pictures_of(m)):
            raise RuntimeError('surface %s has no picture' % n[7:])
        sub(unreal.EditorActorSubsystem).destroy_actor(a)
    S['streaks'] = 'streak' in surface and see_through(surface['streak'])
    log('STREAKS %s' % ('on' if S['streaks'] else 'LEFT OUT, their surface is not see-through'))
    log('STREET %d parts, %d surfaces, all with their pictures' % (len(street), len(surface)))
    right = {n: a for n, a in street.items() if n.startswith('R_')}
    right_at = {n: want[n] for n in right}
    light()
    unreal.SystemLibrary.execute_console_command(sub(unreal.UnrealEditorSubsystem).get_editor_world(), 'r.ScreenPercentage 100')
    others = [a.get_name() for a in sub(unreal.EditorActorSubsystem).get_all_level_actors() if isinstance(a, unreal.PostProcessVolume)]
    if others:                     # each picture's own camera is the only thing that sets its light
        raise RuntimeError('other light settings in the level: %s' % others)
    first = True
    for line in lines:
        key = split(line)[3]
        d = A['run'] + '/' + key
        if os.path.exists(d + '/done.txt') or os.path.exists(d + '/flag.txt'):
            continue
        if float(A['until']) and time.time() + SPARE > float(A['until']):
            log('OUT OF TIME before ' + key)
            break
        beat(key)
        try:
            for _ in one(line, level, street, right, right_at, surface, first):
                yield
            if line.startswith('test-wrong'):
                write(d + '/flag.txt', 'ACCEPTED')
                log('A WRONG MODEL WAS ACCEPTED, nothing more is drawn')
                break
        except Exception as e:  # noqa: BLE001 - one bad house must not stop the batch
            log('FLAG %s: %r' % (key, e))
            os.makedirs(d, exist_ok=True)
            write(d + '/flag.txt', '%r' % (e,))
        first = first and line.startswith('test-wrong')
    beat('finished')
    log('BATCH FINISHED')


def tick(_):
    if S['done']:
        return
    try:
        next(S['gen'])
    except StopIteration:
        finish()
    except Exception as e:  # noqa: BLE001
        finish('error: %r' % (e,))


def main():
    v = sys.argv[1:]
    for i in range(0, len(v) - 1, 2):
        A[v[i].lstrip('-')] = v[i + 1]
    os.makedirs(A['run'], exist_ok=True)
    S['log'] = open(A['run'] + '/unreal.log', 'a', encoding='ascii', errors='replace')
    log('START engine=%s' % unreal.SystemLibrary.get_engine_version())
    unreal.EditorPythonScripting.set_keep_python_script_alive(True)
    S['gen'] = work()
    S['handle'] = unreal.register_slate_post_tick_callback(tick)


if __name__ == '__main__':
    main()
