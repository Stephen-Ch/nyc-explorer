# Plan 80 amendment A1 (render proof). Runs inside UnrealEditor-Cmd through -ExecutePythonScript.
# Opens the plan 78 level, adds lights, a sky and a ground in memory only, and saves three pictures
# of the blocks through a SceneCapture2D. Never saves the level.
#
# Everything it reports goes to <dir>/py.log, written and flushed here, because Python print and
# unreal.log do not reach UnrealEditor-Cmd's -stdout log (seen in the plan 78 logs).
# py.log lines: "<ISO time> <MESSAGE>". The checks in check.ps1 read these messages:
#   KEEPALIVE OK, BLOCKS <n>, SETTINGS OK, FILE <name> <sha256>, RENDER DONE <nonce>
#
# Args: --dir <attempt folder, forward slashes> --name <file prefix> --nonce <hex>
import datetime
import hashlib
import os
import sys
import time

import unreal

LEVEL = '/Game/Plan78/L_Union1854'
WIDTH, HEIGHT = 1280, 720
BIASES = ((-2.0, 'm2'), (0.0, '0'), (2.0, 'p2'), (4.0, 'p4'))
WARM_SECONDS = 30.0
WARM_TICKS = 60
TICKS_AFTER_CAPTURE = 3

A = {'dir': None, 'name': 'out', 'nonce': None}
LOG = None
STATE = {'handle': None, 'phase': 'warm', 't0': None, 'ticks': 0, 'i': 0, 'wait': 0, 'done': False}
OBJ = {}


def now():
    return datetime.datetime.now().astimezone().isoformat()


def log(msg):
    line = '%s %s\n' % (now(), msg)
    if LOG is not None:
        LOG.write(line)
        LOG.flush()


def finish(ok, why=''):
    if STATE['done']:
        return
    STATE['done'] = True
    if why:
        log(('NOTE ' if ok else 'FAIL ') + why)
    try:
        if STATE['handle'] is not None:
            unreal.unregister_slate_post_tick_callback(STATE['handle'])
    except Exception as e:  # noqa: BLE001
        log('NOTE unregister failed: %r' % (e,))
    log('PY END')
    unreal.SystemLibrary.quit_editor()


def parse_args():
    argv = sys.argv[1:]
    i = 0
    while i < len(argv):
        k = argv[i]
        if k in ('--dir', '--name', '--nonce') and i + 1 < len(argv):
            A[k[2:]] = argv[i + 1]
            i += 2
        else:
            raise SystemExit('unknown argument: %s' % k)
    if not A['dir'] or not A['nonce']:
        raise SystemExit('need --dir and --nonce')


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def comp_of(actor, cls):
    c = actor.get_component_by_class(cls)
    if c is None:
        raise RuntimeError('no %s on %s' % (cls.__name__, actor.get_name()))
    return c


def set_exposure(cap, bias):
    pps = cap.get_editor_property('post_process_settings')  # a copy: change it, then write it back
    pps.set_editor_property('override_auto_exposure_method', True)
    pps.set_editor_property('auto_exposure_method', unreal.AutoExposureMethod.AEM_MANUAL)
    pps.set_editor_property('override_auto_exposure_apply_physical_camera_exposure', True)
    pps.set_editor_property('auto_exposure_apply_physical_camera_exposure', False)
    pps.set_editor_property('override_auto_exposure_bias', True)
    pps.set_editor_property('auto_exposure_bias', float(bias))
    cap.set_editor_property('post_process_settings', pps)
    cap.set_editor_property('post_process_blend_weight', 1.0)
    back = cap.get_editor_property('post_process_settings')
    got = (back.get_editor_property('auto_exposure_method'),
           back.get_editor_property('auto_exposure_apply_physical_camera_exposure'),
           round(back.get_editor_property('auto_exposure_bias'), 3),
           round(cap.get_editor_property('post_process_blend_weight'), 3))
    ok = (got[0] == unreal.AutoExposureMethod.AEM_MANUAL and got[1] is False
          and got[2] == round(float(bias), 3) and got[3] == 1.0)
    log('EXPOSURE bias=%s method=%s physical=%s blend=%s %s' % (got[2], got[0], got[1], got[3], 'OK' if ok else 'BAD'))
    return ok


def setup():
    eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if not les.load_level(LEVEL):
        raise RuntimeError('could not load ' + LEVEL)
    log('LEVEL loaded ' + LEVEL)
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    blocks = [a for a in eas.get_all_level_actors()
              if isinstance(a, unreal.StaticMeshActor) and a.get_actor_label().startswith('B_')]
    log('BLOCKS %d' % len(blocks))
    if not blocks:
        raise RuntimeError('no B_ blocks in the level')
    lo = [1e18, 1e18, 1e18]
    hi = [-1e18, -1e18, -1e18]
    for b in blocks:
        origin, extent = b.get_actor_bounds(False)
        for k, (o, e) in enumerate(((origin.x, extent.x), (origin.y, extent.y), (origin.z, extent.z))):
            lo[k] = min(lo[k], o - e)
            hi[k] = max(hi[k], o + e)
    cx, cy = (lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0
    size = max(hi[0] - lo[0], hi[1] - lo[1], 1000.0)
    log('BOUNDS lo=%s hi=%s' % ([round(v) for v in lo], [round(v) for v in hi]))

    sun = eas.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(cx, cy, hi[2] + 1000), unreal.Rotator(roll=0.0, pitch=-50.0, yaw=-20.0))
    sun_c = comp_of(sun, unreal.DirectionalLightComponent)
    sun_c.set_editor_property('intensity', 10.0)
    try:
        sun_c.set_editor_property('atmosphere_sun_light', True)
    except Exception as e:  # noqa: BLE001
        log('NOTE atmosphere_sun_light: %r' % (e,))
    eas.spawn_actor_from_class(unreal.SkyAtmosphere, unreal.Vector(cx, cy, 0), unreal.Rotator(0, 0, 0))
    sky = eas.spawn_actor_from_class(unreal.SkyLight, unreal.Vector(cx, cy, hi[2] + 500), unreal.Rotator(0, 0, 0))
    sky_c = comp_of(sky, unreal.SkyLightComponent)
    try:
        sky_c.set_editor_property('real_time_capture', True)
    except Exception as e:  # noqa: BLE001
        log('NOTE real_time_capture: %r' % (e,))
    sky_c.set_editor_property('intensity', 1.0)

    ground = eas.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(cx, cy, lo[2] - 5.0), unreal.Rotator(0, 0, 0))
    plane = unreal.load_asset('/Engine/BasicShapes/Plane')
    ground.static_mesh_component.set_static_mesh(plane)
    ground.set_actor_scale3d(unreal.Vector(size * 1.6 / 100.0, size * 1.6 / 100.0, 1.0))
    log('LIGHTS sun sky atmosphere ground added (not saved)')

    dist = size * 0.75
    cam_loc = unreal.Vector(cx, cy + dist * 0.55, hi[2] + dist)
    cam_rot = unreal.MathLibrary.find_look_at_rotation(cam_loc, unreal.Vector(cx, cy, 0.0))
    cap_actor = eas.spawn_actor_from_class(unreal.SceneCapture2D, cam_loc, cam_rot)
    cap = comp_of(cap_actor, unreal.SceneCaptureComponent2D)
    rt = unreal.RenderingLibrary.create_render_target2d(world, WIDTH, HEIGHT, unreal.TextureRenderTargetFormat.RTF_RGBA8)
    cap.set_editor_property('texture_target', rt)
    cap.set_editor_property('capture_source', unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
    cap.set_editor_property('capture_every_frame', True)
    log('CAMERA at %s looking %s' % ([round(cam_loc.x), round(cam_loc.y), round(cam_loc.z)], cam_rot))
    ok = set_exposure(cap, BIASES[0][0])
    if not ok:
        raise RuntimeError('exposure settings did not read back')
    log('SETTINGS OK')
    OBJ.update(world=world, cap=cap, rt=rt)


def tick(delta):
    try:
        if STATE['done']:
            return
        STATE['ticks'] += 1
        if STATE['phase'] == 'warm':
            if time.time() - STATE['t0'] >= WARM_SECONDS and STATE['ticks'] >= WARM_TICKS:
                log('WARM done after %d ticks (shader state: not readable from Python; waited %.0f s)'
                    % (STATE['ticks'], time.time() - STATE['t0']))
                OBJ['cap'].set_editor_property('capture_every_frame', False)
                STATE['phase'] = 'capture'
            return
        if STATE['phase'] == 'capture':
            bias, tag = BIASES[STATE['i']]
            if not set_exposure(OBJ['cap'], bias):
                finish(False, 'exposure did not read back for bias %s' % bias)
                return
            OBJ['cap'].capture_scene()
            STATE['wait'] = TICKS_AFTER_CAPTURE
            STATE['phase'] = 'export'
            return
        if STATE['phase'] == 'export':
            if STATE['wait'] > 0:
                STATE['wait'] -= 1
                return
            bias, tag = BIASES[STATE['i']]
            fname = '%s_%s.png' % (A['name'], tag)
            unreal.RenderingLibrary.export_render_target(OBJ['world'], OBJ['rt'], A['dir'], fname)
            path = os.path.join(A['dir'], fname)
            if not os.path.exists(path):
                # some engine versions add their own extension: take the newest file that starts with the name
                cands = sorted((f for f in os.listdir(A['dir']) if f.startswith(fname)),
                               key=lambda f: os.path.getmtime(os.path.join(A['dir'], f)))
                if cands:
                    fname = cands[-1]
                    path = os.path.join(A['dir'], fname)
            if os.path.exists(path):
                log('FILE %s %s bias=%s bytes=%d' % (fname, sha256(path), bias, os.path.getsize(path)))
            else:
                log('NOTE export wrote no file for %s' % fname)
            STATE['i'] += 1
            if STATE['i'] < len(BIASES):
                STATE['phase'] = 'capture'
                return
            log('LISTDIR %s' % sorted(os.listdir(A['dir'])))
            log('RENDER DONE %s' % A['nonce'])
            finish(True)
    except Exception as e:  # noqa: BLE001
        finish(False, 'tick error: %r' % (e,))


def main():
    global LOG
    parse_args()
    os.makedirs(A['dir'], exist_ok=True)
    LOG = open(os.path.join(A['dir'], 'py.log'), 'a', encoding='ascii', errors='replace')
    log('ARGV %s' % (sys.argv,))
    log('ENGINE %s' % unreal.SystemLibrary.get_engine_version())
    try:
        unreal.EditorPythonScripting.set_keep_python_script_alive(True)
        alive = unreal.EditorPythonScripting.get_keep_python_script_alive()
    except Exception as e:  # noqa: BLE001
        log('KEEPALIVE FAIL %r' % (e,))
        finish(False)
        return
    if alive is not True:
        log('KEEPALIVE FAIL read back %r' % (alive,))
        finish(False)
        return
    log('KEEPALIVE OK')
    try:
        setup()
    except Exception as e:  # noqa: BLE001
        finish(False, 'setup error: %r' % (e,))
        return
    STATE['t0'] = time.time()
    STATE['handle'] = unreal.register_slate_post_tick_callback(tick)
    log('TICK registered; warming %.0f s and %d ticks' % (WARM_SECONDS, WARM_TICKS))


main()
