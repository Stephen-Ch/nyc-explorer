# Plan 80 amendment A1 (render proof), fix 1. Runs inside UnrealEditor-Cmd through -ExecutePythonScript.
# Opens the plan 78 level, adds lights, a sky and a ground in memory only, and saves four pictures
# (one main picture that is judged, three one-change diagnostics) through a SceneCapture2D.
# Before every capture the render target is cleared to magenta and that clear is exported as proof.
# Never saves the level.
#
# Everything it reports goes to <dir>/py.log, written and flushed here, because Python print and
# unreal.log do not reach UnrealEditor-Cmd's -stdout log (seen in the plan 78 logs).
# py.log lines: "<ISO time> <MESSAGE>". The checks in check.ps1 read these messages:
#   KEEPALIVE OK, BLOCKS <n>, SETTINGS OK, BASELINE OK <role>,
#   CLEARFILE <rel path> <sha256> role=<role> method=<m>, FILE <rel path> <sha256> role=<role> method=<m>,
#   METHOD USED <m>, RENDER DONE <nonce>
#
# Args: --dir <attempt folder, forward slashes> --name <unused prefix> --nonce <hex> [--method auto|capture|every]
import datetime
import hashlib
import os
import sys
import time

import unreal

LEVEL = '/Game/Plan78/L_Union1854'
WIDTH, HEIGHT = 1280, 720
MAIN_BIAS = 0.0
DIAG_BIAS = -2.0
PLANE_MAIN = 4.0      # ground plane size as a multiple of the blocks' size (fix 1: was 1.6)
PLANE_DIAG = 1.6      # the Dec 21 size, for the diag_plane control
FILL_INTENSITY = 3.0  # 0.3 of the sun
WARM_SECONDS = 30.0
WARM_TICKS = 60
CAPTURE_TICKS = 15
CAPTURE_SECONDS = 1.5
EVERY_TICKS = 30
MAGENTA_LIMIT = 0.01
ROLES = ('main', 'diag_exp', 'diag_plane', 'diag_nofill')

A = {'dir': None, 'name': 'out', 'nonce': None, 'method': 'auto'}
LOG = None
STATE = {'handle': None, 'gen': None, 'done': False}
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
        if k in ('--dir', '--name', '--nonce', '--method') and i + 1 < len(argv):
            A[k[2:]] = argv[i + 1]
            i += 2
        else:
            raise SystemExit('unknown argument: %s' % k)
    if not A['dir'] or not A['nonce']:
        raise SystemExit('need --dir and --nonce')
    if A['method'] not in ('auto', 'capture', 'every'):
        raise SystemExit('bad --method: %s' % A['method'])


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

    OBJ['size'] = size
    sun = eas.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(cx, cy, hi[2] + 1000), unreal.Rotator(roll=0.0, pitch=-50.0, yaw=-20.0))
    sun_c = comp_of(sun, unreal.DirectionalLightComponent)
    sun_c.set_editor_property('intensity', 10.0)
    try:
        sun_c.set_editor_property('atmosphere_sun_light', True)
    except Exception as e:  # noqa: BLE001
        log('NOTE atmosphere_sun_light: %r' % (e,))
    fill = eas.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(cx, cy, hi[2] + 1000), unreal.Rotator(roll=0.0, pitch=-50.0, yaw=160.0))
    fill_c = comp_of(fill, unreal.DirectionalLightComponent)
    fill_c.set_editor_property('intensity', FILL_INTENSITY)
    fill_c.set_editor_property('cast_shadows', False)
    try:
        fill_c.set_editor_property('atmosphere_sun_light', False)
    except Exception as e:  # noqa: BLE001
        log('NOTE fill atmosphere_sun_light: %r' % (e,))
    OBJ['fill'] = fill_c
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
    OBJ['ground'] = ground
    set_plane(PLANE_MAIN)
    log('LIGHTS sun fill sky atmosphere ground added (not saved)')

    dist = size * 0.75
    cam_loc = unreal.Vector(cx, cy + dist * 0.55, hi[2] + dist)
    cam_rot = unreal.MathLibrary.find_look_at_rotation(cam_loc, unreal.Vector(cx, cy, 0.0))
    cap_actor = eas.spawn_actor_from_class(unreal.SceneCapture2D, cam_loc, cam_rot)
    cap = comp_of(cap_actor, unreal.SceneCaptureComponent2D)
    rt = unreal.RenderingLibrary.create_render_target2d(world, WIDTH, HEIGHT, unreal.TextureRenderTargetFormat.RTF_RGBA8)
    cap.set_editor_property('texture_target', rt)
    cap.set_editor_property('capture_source', unreal.SceneCaptureSource.SCS_FINAL_COLOR_LDR)
    cap.set_editor_property('capture_every_frame', True)
    try:
        cap.set_editor_property('composite_mode', unreal.SceneCaptureCompositeMode.SCCM_OVERWRITE)
    except Exception as e:  # noqa: BLE001
        log('NOTE composite_mode: %r' % (e,))
    log('CAMERA at %s looking %s' % ([round(cam_loc.x), round(cam_loc.y), round(cam_loc.z)], cam_rot))
    ok = set_exposure(cap, MAIN_BIAS)
    if not ok:
        raise RuntimeError('exposure settings did not read back')
    log('SETTINGS OK')
    OBJ.update(world=world, cap=cap, rt=rt)


def set_plane(mult):
    k = OBJ['size'] * mult / 100.0
    OBJ['ground'].set_actor_scale3d(unreal.Vector(k, k, 1.0))


def plane_mult():
    return round(OBJ['ground'].get_actor_scale3d().x * 100.0 / OBJ['size'], 2)


def baseline(role):
    """Restore the full main scene, read it back, then apply this role's one change."""
    ok = set_exposure(OBJ['cap'], MAIN_BIAS)
    set_plane(PLANE_MAIN)
    OBJ['fill'].set_editor_property('intensity', FILL_INTENSITY)
    ok = ok and plane_mult() == PLANE_MAIN and abs(OBJ['fill'].get_editor_property('intensity') - FILL_INTENSITY) < 1e-3
    log('BASELINE %s %s plane=%s fill=%s' % ('OK' if ok else 'BAD', role, plane_mult(), OBJ['fill'].get_editor_property('intensity')))
    if role == 'diag_exp':
        ok = set_exposure(OBJ['cap'], DIAG_BIAS) and ok
    elif role == 'diag_plane':
        set_plane(PLANE_DIAG)
        log('CHANGE plane=%s' % plane_mult())
    elif role == 'diag_nofill':
        OBJ['fill'].set_editor_property('intensity', 0.0)
        log('CHANGE fill=%s' % OBJ['fill'].get_editor_property('intensity'))
    return ok


def export(sub, fname):
    """Export the render target to <dir>/<sub>/<fname>; return (relative path, full path) or (None, None)."""
    folder = os.path.join(A['dir'], sub)
    unreal.RenderingLibrary.export_render_target(OBJ['world'], OBJ['rt'], folder, fname)
    path = os.path.join(folder, fname)
    if not os.path.exists(path):
        # some engine versions add their own extension: take the newest file that starts with the name
        cands = sorted((f for f in os.listdir(folder) if f.startswith(fname)),
                       key=lambda f: os.path.getmtime(os.path.join(folder, f)))
        if not cands:
            return None, None
        fname = cands[-1]
        path = os.path.join(folder, fname)
    return sub + '/' + fname, path


def magenta_fraction():
    """Whole-image share of magenta pixels in the render target (same rule as check.ps1)."""
    px = unreal.RenderingLibrary.read_render_target(OBJ['world'], OBJ['rt'], True)
    if not px:
        return 1.0
    n = len(px)
    m = 0
    k = 0
    for i in range(0, n, 16):  # every 16th pixel: plenty for a 1% limit, and quick inside one tick
        c = px[i]
        k += 1
        if c.r >= 247 and c.g <= 8 and c.b >= 247:
            m += 1
    return m / float(k)


def wait(ticks, seconds):
    t = time.time()
    k = 0
    while k < ticks or time.time() - t < seconds:
        k += 1
        yield


def run_method(method):
    """Clear, prove the clear, capture, export: for every role, with one method. Returns main's magenta share."""
    sub = 'cap' if method == 'capture' else 'every'
    os.makedirs(os.path.join(A['dir'], sub), exist_ok=True)
    log('METHOD TRY %s' % method)
    main_mag = 1.0
    for role in ROLES:
        cap = OBJ['cap']
        if not baseline(role):
            log('NOTE baseline or change did not read back for %s' % role)
        cap.set_editor_property('capture_every_frame', False)
        # Property changes can queue a deferred capture (component re-register): let those finish first,
        # then clear and export the proof in the same tick, so nothing can draw between the two.
        for _ in wait(10, 0.5):
            yield
        unreal.RenderingLibrary.clear_render_target2d(OBJ['world'], OBJ['rt'], unreal.LinearColor(1.0, 0.0, 1.0, 1.0))
        rel, path = export(sub, 'clear_%s.png' % role)
        if rel:
            log('CLEARFILE %s %s role=%s method=%s' % (rel, sha256(path), role, method))
        else:
            log('NOTE clear export wrote no file for %s' % role)
        if method == 'capture':
            cap.capture_scene()
            for _ in wait(CAPTURE_TICKS, CAPTURE_SECONDS):
                yield
        else:
            cap.set_editor_property('capture_every_frame', True)
            for _ in wait(EVERY_TICKS, CAPTURE_SECONDS):
                yield
            cap.set_editor_property('capture_every_frame', False)
            for _ in wait(2, 0.0):
                yield
        if role == 'main':
            main_mag = magenta_fraction()
            log('MAGENTA main %.4f method=%s' % (main_mag, method))
        rel, path = export(sub, '%s.png' % role)
        if rel:
            log('FILE %s %s role=%s method=%s bytes=%d' % (rel, sha256(path), role, method, os.path.getsize(path)))
        else:
            log('NOTE export wrote no file for %s' % role)
    OBJ['main_mag'] = main_mag


def sequence():
    """One generator step per editor tick."""
    t0 = time.time()
    ticks = 0
    while time.time() - t0 < WARM_SECONDS or ticks < WARM_TICKS:
        ticks += 1
        yield
    log('WARM done after %d ticks (shader state: not readable from Python; waited %.0f s)' % (ticks, time.time() - t0))
    first = 'every' if A['method'] == 'every' else 'capture'
    for _ in run_method(first):
        yield
    used = first
    if A['method'] == 'auto' and OBJ['main_mag'] > MAGENTA_LIMIT:
        log('METHOD SWITCH main was %.4f magenta with capture_scene; retrying all captures with every_frame' % OBJ['main_mag'])
        for _ in run_method('every'):
            yield
        used = 'every'
    log('METHOD USED %s' % used)
    log('LISTDIR %s' % sorted(os.listdir(A['dir'])))
    log('RENDER DONE %s' % A['nonce'])


def tick(delta):
    try:
        if STATE['done']:
            return
        try:
            next(STATE['gen'])
        except StopIteration:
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
    STATE['gen'] = sequence()
    STATE['handle'] = unreal.register_slate_post_tick_callback(tick)
    log('TICK registered; warming %.0f s and %d ticks' % (WARM_SECONDS, WARM_TICKS))


main()
