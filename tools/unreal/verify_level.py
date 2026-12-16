# Plan 78 verify-level (Unreal Python). FROZEN after the S0 review; hash in the run folder.
# Opens the SAVED level in a fresh editor and writes, for every actor in it: label, mesh asset name,
# whether the mesh is valid, the actor's transform, and the mesh's corners in METRES IN THE PAGE'S AXES.
# Written separately from build.py (no shared code). Its own conversion, Unreal -> page:
#     page_x = unreal_X / 100      (east)
#     page_y = unreal_Z / 100      (up)
#     page_z = unreal_Y / 100      (south)
# Face direction: no handedness guess. For each triangle, Unreal's own face normal
# (GeometryScript_MeshQueries.get_triangle_face_normal) is converted the same way, and the triangle's
# corner order is set so its corners turn the same way as that normal in page numbers
# (counter-clockwise seen from where the normal points). The check then tests that faces point outward.
# The check (check.py) then compares this file with the page export and does no axis change itself.
#
# Run: UnrealEditor-Cmd.exe "<...>\Plan78.uproject" -ExecutePythonScript="<...>\verify_level.py --out <...>\verify.json" -unattended -nosplash -stdout
# Optional: --level /Game/Plan78/L_Union1854 (default). Paths must have no spaces.
import json
import os
import sys

import unreal

LEVEL = '/Game/Plan78/L_Union1854'


def say(text):
    unreal.log('[plan78 verify] ' + text)
    print('[plan78 verify] ' + text)


def options():
    out = {'level': LEVEL, 'out': None, 'stay': False}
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
    """One Unreal world point or direction (cm) -> page numbers [x east, y up, z south]."""
    return [v.x / 100.0, v.z / 100.0, v.y / 100.0]


def pick(ret, kind):
    """Unreal Python returns a value or a tuple (out values); find the item of the wanted type."""
    if isinstance(ret, kind):
        return ret
    for r in (ret if isinstance(ret, (tuple, list)) else ()):
        if isinstance(r, kind):
            return r
    raise RuntimeError('no %s in %r' % (kind.__name__, ret))


def read_mesh(sm):
    """Unreal mesh -> (points as Vector in cm, triangles as (a, b, c), Unreal face normal per triangle)."""
    dm = unreal.DynamicMesh()
    dm = pick(unreal.GeometryScript_AssetUtils.copy_mesh_from_static_mesh(
        sm, dm, unreal.GeometryScriptCopyMeshFromAssetOptions(), unreal.GeometryScriptMeshReadLOD()), unreal.DynamicMesh)
    q, lu = unreal.GeometryScript_MeshQueries, unreal.GeometryScript_ListUtilities
    pos = pick(q.get_all_vertex_positions(dm, False), unreal.GeometryScriptVectorList)
    tri = pick(q.get_all_triangle_indices(dm, False), unreal.GeometryScriptTriangleList)
    points = list(lu.convert_vector_list_to_array(pos))
    triangles, normals = [], []
    for k, t in enumerate(lu.convert_triangle_list_to_array(tri)):
        if min(t.x, t.y, t.z) < 0:              # a gap in Unreal's triangle numbering: not a real triangle
            continue
        triangles.append((t.x, t.y, t.z))
        normals.append(pick(q.get_triangle_face_normal(dm, k), unreal.Vector))
    return points, triangles, normals


def page_order(tri, pts, normal):
    """Corner order that turns counter-clockwise (in page numbers) seen from where Unreal's normal points."""
    a, b, c = (pts[i] for i in tri)
    u = [b[i] - a[i] for i in range(3)]
    w = [c[i] - a[i] for i in range(3)]
    cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    n = to_page(normal)
    return list(tri) if sum(cross[i] * n[i] for i in range(3)) >= 0 else [tri[2], tri[1], tri[0]]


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
    points, triangles, normals = read_mesh(sm)
    world = [tf.transform_location(p) for p in points]
    page_pts = [to_page(p) for p in world]
    turn = tf.rotation
    rec['positions'] = [[round(c, 5) for c in p] for p in page_pts]
    rec['triangles'] = [page_order(t, page_pts, turn.rotate_vector(n)) for t, n in zip(triangles, normals)]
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
