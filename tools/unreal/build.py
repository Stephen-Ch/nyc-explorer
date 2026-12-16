# Plan 78 build (Unreal Python). NOT frozen: Claude Code may fix this file during the session.
# Reads a page export (blocks-1854.json, blocks-1854-changed.json or blocks-smoke.json) and builds
# one block per building in a NEW empty level, then saves it.
#
# Axis change (this file only; written down in plan 78 section 3):
#   page metres: x east, y up, z south  ->  Unreal centimetres: X = page x * 100, Y = page z * 100, Z = height * 100
#   (X east, Y south, Z up is a turn of Unreal's X forward / Y right / Z up, not a mirror.)
# Test switch --flip-north-south (smoke test only): Y = -page z * 100. A build made with it must FAIL the check.
#
# Each building: mesh asset /Game/Plan78/Meshes/SM_<id>, actor label B_<id> (the Perris id in both),
# geometry placed at its real position, actor at the origin with no turn or scale (as on the page).
# Before building, the old /Game/Plan78 folder is deleted, so a rebuild never doubles the buildings.
#
# Run (Windows, one fresh editor that quits when done):
#   UnrealEditor-Cmd.exe "<...>\Plan78\Plan78.uproject" -ExecutePythonScript="<...>\build.py --blocks <...>\blocks-1854.json" -unattended -nosplash -stdout
# Arguments may also come from environment variables PLAN78_BLOCKS, PLAN78_LEVEL, PLAN78_FLIP=1.
# Writes build-result.json next to this script (or --result <file>).
import json
import os
import sys
import time

import unreal

ROOT = '/Game/Plan78'
MESH_DIR = ROOT + '/Meshes'
DEFAULT_LEVEL = ROOT + '/L_Union1854'


def args():
    a = {'blocks': os.environ.get('PLAN78_BLOCKS'), 'level': os.environ.get('PLAN78_LEVEL', DEFAULT_LEVEL),
         'flip': os.environ.get('PLAN78_FLIP') == '1', 'result': None, 'stay': False}
    argv = sys.argv[1:]
    i = 0
    while i < len(argv):
        k = argv[i]
        if k == '--blocks':
            a['blocks'] = argv[i + 1]; i += 2
        elif k == '--level':
            a['level'] = argv[i + 1]; i += 2
        elif k == '--result':
            a['result'] = argv[i + 1]; i += 2
        elif k == '--flip-north-south':
            a['flip'] = True; i += 1
        elif k == '--stay-open':
            a['stay'] = True; i += 1
        else:
            raise SystemExit('unknown argument: %s' % k)
    if not a['blocks']:
        raise SystemExit('no --blocks file given')
    a['result'] = a['result'] or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build-result.json')
    return a


def log(msg):
    unreal.log('[plan78 build] ' + msg)
    print('[plan78 build] ' + msg)


def ue_ring(ring, flip):
    """Page ring [[x, z], ...] (metres) -> Unreal XY polygon (cm), counter-clockwise in Unreal's numbers."""
    pts = [(x * 100.0, (-z if flip else z) * 100.0) for x, z in ring]
    area = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(pts, pts[1:] + pts[:1]))
    if area < 0:
        pts.reverse()
    return pts


def pick_mesh(ret):
    """create_new_static_mesh_asset_from_mesh returns the asset, or a tuple with it; find the StaticMesh."""
    if isinstance(ret, unreal.StaticMesh):
        return ret
    if isinstance(ret, (tuple, list)):
        for r in ret:
            if isinstance(r, unreal.StaticMesh):
                return r
    return None


def main():
    a = args()
    t0 = time.time()
    with open(a['blocks'], encoding='utf-8') as f:
        doc = json.load(f)
    buildings = doc['buildings']
    log('blocks file %s: %d buildings, flip=%s' % (a['blocks'], len(buildings), a['flip']))

    assets = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem)
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    if assets.does_directory_exist(ROOT):
        if not assets.delete_directory(ROOT) or assets.does_directory_exist(ROOT) and assets.list_assets(ROOT, True):
            raise SystemExit('could not delete old %s; stopping so nothing is doubled' % ROOT)
        log('deleted old ' + ROOT)
    if not levels.new_level(a['level']):
        raise SystemExit('new_level failed for ' + a['level'])

    made, problems = 0, []
    for b in buildings:
        bid = int(b['id'])
        try:
            dm = unreal.DynamicMesh()
            verts = [unreal.Vector2D(x, y) for x, y in ue_ring(b['ring'], a['flip'])]
            unreal.GeometryScript_Primitives.append_simple_extrude_polygon(
                dm, unreal.GeometryScriptPrimitiveOptions(), unreal.Transform(), verts, float(b['top']) * 100.0, 0, True)
            opts = unreal.GeometryScriptCreateNewStaticMeshAssetOptions()
            for name, val in (('enable_nanite', False), ('enable_collision', False), ('enable_recompute_normals', True)):
                if hasattr(opts, name):
                    setattr(opts, name, val)
            sm = pick_mesh(unreal.GeometryScript_CreateNewAsset.create_new_static_mesh_asset_from_mesh(
                dm, '%s/SM_%d' % (MESH_DIR, bid), opts))
            if sm is None:
                problems.append((bid, 'mesh asset not created')); continue
            act = actors.spawn_actor_from_class(unreal.StaticMeshActor, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
            act.static_mesh_component.set_static_mesh(sm)
            act.set_actor_label('B_%d' % bid)
            made += 1
        except Exception as e:  # noqa: BLE001
            problems.append((bid, repr(e)))
        if made and made % 100 == 0:
            log('%d built' % made)

    in_level = [x for x in actors.get_all_level_actors() if isinstance(x, unreal.StaticMeshActor)]
    saved_assets = assets.save_directory(ROOT, only_if_is_dirty=False, recursive=True)
    saved_level = levels.save_current_level()
    result = {'blocks': os.path.abspath(a['blocks']), 'level': a['level'], 'flip_north_south': a['flip'],
              'buildings_in_file': len(buildings), 'built': made, 'static_mesh_actors_in_level': len(in_level),
              'saved_assets': bool(saved_assets), 'saved_level': bool(saved_level), 'problems': problems[:50],
              'seconds': round(time.time() - t0, 1), 'engine': unreal.SystemLibrary.get_engine_version()}
    with open(a['result'], 'w', encoding='utf-8') as f:
        json.dump(result, f, indent=1)
    log(json.dumps({k: v for k, v in result.items() if k != 'problems'}))
    if problems:
        log('PROBLEMS (first 5): %s' % problems[:5])
    if not a['stay']:
        unreal.SystemLibrary.quit_editor()


main()
