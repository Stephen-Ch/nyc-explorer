# Plan 78 glTF export (Unreal Python). NOT frozen: Claude Code may fix this file during the session.
# Opens the saved level in a fresh editor and exports the whole level to glTF (metres, y up),
# with material baking and lights off.
# Run: UnrealEditor-Cmd.exe "<...>\Plan78.uproject" -ExecutePythonScript="<...>\gltf_export.py --out <...>\union1854.gltf" -unattended -nosplash -stdout
# Optional: --level /Game/Plan78/L_Union1854 (default). Env vars PLAN78_GLTF_OUT, PLAN78_LEVEL also work.
import os
import sys

import unreal

LEVEL = '/Game/Plan78/L_Union1854'


def log(msg):
    unreal.log('[plan78 gltf] ' + msg)
    print('[plan78 gltf] ' + msg)


def args():
    a = {'level': os.environ.get('PLAN78_LEVEL', LEVEL), 'out': os.environ.get('PLAN78_GLTF_OUT'), 'stay': False}
    argv = sys.argv[1:]
    i = 0
    while i < len(argv):
        if argv[i] == '--out':
            a['out'] = argv[i + 1]; i += 2
        elif argv[i] == '--level':
            a['level'] = argv[i + 1]; i += 2
        elif argv[i] == '--stay-open':
            a['stay'] = True; i += 1
        else:
            raise SystemExit('unknown argument: ' + argv[i])
    if not a['out']:
        raise SystemExit('give --out <file.gltf>')
    return a


def main():
    a = args()
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if not levels.load_level(a['level']):
        raise SystemExit('could not open level ' + a['level'])
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    opts = unreal.GLTFExportOptions()
    wanted = {
        'bake_material_inputs': getattr(unreal.GLTFMaterialBakeMode, 'DISABLED', None),
        'export_lights': False,
        'export_cameras': False,
        'export_unlit': False,
        'export_vertex_colors': False,
        'export_preview_mesh': False,
    }
    used = {}
    for k, v in wanted.items():
        if v is not None and hasattr(opts, k):
            setattr(opts, k, v)
            used[k] = str(v)
    for k in ('export_uniform_scale', 'bake_material_inputs', 'export_lights'):
        if hasattr(opts, k):
            used[k] = str(getattr(opts, k))
    log('options: %s' % used)
    os.makedirs(os.path.dirname(os.path.abspath(a['out'])), exist_ok=True)
    ret = unreal.GLTFExporter.export_to_gltf(world, a['out'], opts, set())
    ok = ret[0] if isinstance(ret, (tuple, list)) else ret
    msgs = ret[1] if isinstance(ret, (tuple, list)) and len(ret) > 1 else None
    log('export_to_gltf returned %s; file exists: %s; messages: %s' % (ok, os.path.exists(a['out']), msgs))
    if not a['stay']:
        unreal.SystemLibrary.quit_editor()


main()
