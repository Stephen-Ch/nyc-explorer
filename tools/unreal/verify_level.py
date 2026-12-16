# Plan 78 verify-level (Unreal Python). FROZEN after the S0 review; hash in the run folder.
# Opens the SAVED level in a fresh editor and writes, for every actor in it: label, mesh asset name,
# whether the mesh is valid, the actor's transform, and the mesh's corners in METRES IN THE PAGE'S AXES.
# Written separately from build.py (no shared code). Its own conversion, Unreal -> page:
#     page_x = unreal_X / 100      (east)
#     page_y = unreal_Z / 100      (up)
#     page_z = unreal_Y / 100      (south)
# This swaps two axes, which mirrors the numbers, so each triangle's corner order is reversed to keep
# "front face = outward" (INFERRED; the smoke test checks it on a correct build).
# The check (check.py) then compares this file with the page export and does no axis change itself.
#
# Run: UnrealEditor-Cmd.exe "<...>\Plan78.uproject" -ExecutePythonScript="<...>\verify_level.py --out <...>\verify.json" -unattended -nosplash -stdout
# Optional: --level /Game/Plan78/L_Union1854 (default). Env vars PLAN78_VERIFY_OUT, PLAN78_LEVEL also work.
import json
import os
import sys

import unreal

LEVEL = '/Game/Plan78/L_Union1854'


def say(text):
    unreal.log('[plan78 verify] ' + text)
    print('[plan78 verify] ' + text)


def options():
    out = {'level': os.environ.get('PLAN78_LEVEL', LEVEL), 'out': os.environ.get('PLAN78_VERIFY_OUT'), 'stay': False}
    rest = list(sys.argv[1:])
    while rest:
        flag = rest.pop(0)
        if flag == '--out':
            out['out'] = rest.pop(0)
        elif flag == '--level':
            out['level'] = rest.pop(0)
        elif flag == '--stay-open':
            out['stay'] = True
        else:
            raise SystemExit('unknown argument ' + flag)
    if not out['out']:
        raise SystemExit('give --out <file>')
    return out


def to_page(v):
    """One Unreal world point (cm) -> page metres [x east, y up, z south]."""
    return [round(v.x / 100.0, 5), round(v.z / 100.0, 5), round(v.y / 100.0, 5)]


def mesh_by_geometry_script(sm):
    dm = unreal.DynamicMesh()
    got = unreal.GeometryScript_AssetUtils.copy_mesh_from_static_mesh(
        sm, dm, unreal.GeometryScriptCopyMeshFromAssetOptions(), unreal.GeometryScriptMeshReadLOD())
    if isinstance(got, (tuple, list)):
        for g in got:
            if isinstance(g, unreal.DynamicMesh):
                dm = g
    q, lu = unreal.GeometryScript_MeshQueries, unreal.GeometryScript_ListUtilities
    pos = q.get_all_vertex_positions(dm, False)
    pos = pos[0] if isinstance(pos, (tuple, list)) else pos
    tri = q.get_all_triangle_indices(dm, False)
    tri = tri[0] if isinstance(tri, (tuple, list)) else tri
    points = list(lu.convert_vector_list_to_array(pos))
    triangles = [(t.a, t.b, t.c) for t in lu.convert_triangle_list_to_array(tri)]
    return points, triangles


def mesh_by_description(sm):
    md = sm.get_static_mesh_description(0)
    points = [md.get_vertex_position(unreal.VertexID(i)) for i in range(md.get_vertex_count())]
    triangles = []
    for t in range(md.get_triangle_count()):
        vs = md.get_triangle_vertices(unreal.TriangleID(t))
        triangles.append(tuple(v.id_value if hasattr(v, 'id_value') else int(v) for v in vs))
    return points, triangles


def read_actor(actor):
    rec = {'label': actor.get_actor_label(), 'class': actor.get_class().get_name(), 'mesh': '', 'mesh_valid': False}
    tf = actor.get_actor_transform()
    loc, rot, scl = tf.translation, tf.rotation.rotator(), tf.scale3d
    rec['transform'] = {'location_cm': [loc.x, loc.y, loc.z], 'rotation_deg': [rot.roll, rot.pitch, rot.yaw],
                        'scale': [scl.x, scl.y, scl.z]}
    comp = actor.get_component_by_class(unreal.StaticMeshComponent)
    sm = comp.static_mesh if comp else None
    if sm is None:
        return rec
    rec['mesh'] = sm.get_name()
    try:
        points, triangles = mesh_by_geometry_script(sm)
        rec['read_by'] = 'geometry script'
    except Exception as e:  # noqa: BLE001
        say('geometry script read failed for %s (%r); trying mesh description' % (rec['label'], e))
        points, triangles = mesh_by_description(sm)
        rec['read_by'] = 'mesh description'
    world = [tf.transform_location(p) for p in points]
    rec['positions'] = [to_page(p) for p in world]
    rec['triangles'] = [[c, b, a] for a, b, c in triangles]   # reversed: see the note at the top
    rec['mesh_valid'] = bool(points) and bool(triangles)
    return rec


def main():
    o = options()
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if not levels.load_level(o['level']):
        raise SystemExit('could not open level ' + o['level'])
    everything = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors()
    objects, others = [], []
    for actor in everything:
        if actor.get_component_by_class(unreal.StaticMeshComponent):
            objects.append(read_actor(actor))
        else:
            others.append(actor.get_class().get_name())
    doc = {'format': 'plan78-verify-level', 'units': 'metres', 'axes': 'page: x east, y up, z south',
           'level': o['level'], 'engine': unreal.SystemLibrary.get_engine_version(),
           'actors_total': len(everything), 'objects': objects, 'other_actor_classes': sorted(set(others))}
    with open(o['out'], 'w', encoding='utf-8') as f:
        json.dump(doc, f, separators=(',', ':'))
    say('wrote %s: %d mesh actors, %d valid, other actors: %s' % (
        o['out'], len(objects), sum(1 for x in objects if x['mesh_valid']), doc['other_actor_classes']))
    if not o['stay']:
        unreal.SystemLibrary.quit_editor()


main()
