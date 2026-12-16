# Plan 78 S0 cloud test only: a fake `unreal` module with the return shapes from Epic's Python API pages
# (based on the S0 reviewer's mock). Lets verify_level.py run in the cloud on meshes made like build.py's.
# Env: FAKE_PAGE = blocks json; FAKE_WIND = cw | ccw (triangle order in Unreal numbers); FAKE_FLIP = 1 (north-south flip build).
import json
import os
import sys


class Vector:
    def __init__(s, x=0.0, y=0.0, z=0.0): s.x, s.y, s.z = x, y, z


class IntVector:
    def __init__(s, x, y, z): s.x, s.y, s.z = x, y, z


class DynamicMesh:
    def __init__(s): s.v, s.t = [], []


class GeometryScriptVectorList:
    def __init__(s, l): s.l = l


class GeometryScriptTriangleList:
    def __init__(s, l): s.l = l


class StaticMesh:
    def __init__(s, name, v, t): s.n, s.v, s.t = name, v, t
    def get_name(s): return s.n


class GeometryScriptCopyMeshFromAssetOptions: pass
class GeometryScriptMeshReadLOD: pass
class StaticMeshComponent: pass


class GeometryScript_AssetUtils:
    @staticmethod
    def copy_mesh_from_static_mesh(sm, dm, o, l, debug=None):
        dm.v, dm.t = sm.v, sm.t
        return (dm, 'success')


def _cross(a, b, c):
    u = [b[i] - a[i] for i in range(3)]; w = [c[i] - a[i] for i in range(3)]
    return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]


class GeometryScript_MeshQueries:
    @staticmethod
    def get_all_vertex_positions(dm, skip): return (dm, GeometryScriptVectorList([Vector(*p) for p in dm.v]), False)
    @staticmethod
    def get_all_triangle_indices(dm, skip): return (dm, GeometryScriptTriangleList([IntVector(*t) for t in dm.t]), False)
    @staticmethod
    def get_triangle_face_normal(dm, tid):
        # Unreal's outward normal: the physical outward direction, whatever the index order convention.
        a, b, c = (dm.v[i] for i in dm.t[tid])
        n = _cross(a, b, c)
        if WIND == 'cw':
            n = [-x for x in n]
        return (Vector(*n), True)


class GeometryScript_List:  # UE 5.9 Python name (was GeometryScript_ListUtilities; S2 Dec 16)
    @staticmethod
    def convert_vector_list_to_array(vl): return list(vl.l)
    @staticmethod
    def convert_triangle_list_to_array(tl): return list(tl.l)


class Quat:
    def rotator(s):
        class R: roll = pitch = yaw = 0.0
        return R()
    def rotate_vector(s, v): return v


class Transform:
    translation = Vector(); rotation = Quat(); scale3d = Vector(1, 1, 1)
    def transform_location(s, p): return p


class Actor:
    def __init__(s, label, sm): s.l, s.sm = label, sm
    def get_actor_label(s): return s.l
    def get_class(s):
        class C:
            def get_name(self): return 'StaticMeshActor'
        return C()
    def get_actor_transform(s): return Transform()
    def get_component_by_class(s, c):
        class Comp: pass
        x = Comp(); x.static_mesh = s.sm; return x


class LevelEditorSubsystem:
    def load_level(s, p): return True


class EditorActorSubsystem:
    def get_all_level_actors(s): return ACTORS


def get_editor_subsystem(c): return c()
def log(m): pass


class SystemLibrary:
    @staticmethod
    def get_engine_version(): return 'fake'
    @staticmethod
    def quit_editor(): pass


# Build the level the way build.py does: X = x*100, Y = z*100 (or -z with the flip), Z = height*100.
WIND = os.environ.get('FAKE_WIND', 'cw')
FLIP = os.environ.get('FAKE_FLIP') == '1'
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_g = {'__name__': 'mtf'}
_argv = sys.argv; sys.argv = ['x', os.path.join(HERE, 'data')]
exec(open(os.path.join(HERE, 'make_test_files.py')).read().replace("if __name__ == '__main__':\n    main()", ''), _g)
sys.argv = _argv
ACTORS = []
for b in json.load(open(os.environ['FAKE_PAGE']))['buildings']:
    pts, tris = _g['prism'](b)                    # page numbers, outward = counter-clockwise
    ue = [(x * 100, (-z if FLIP else z) * 100, y * 100) for x, y, z in pts]
    # choose index order so the numeric cross in Unreal numbers points outward (ccw) or inward (cw)
    fixed = []
    for t in tris:
        a, b_, c = (pts[i] for i in t)
        page_n = _cross(a, b_, c)                 # outward in page numbers
        want = [page_n[0], (-page_n[2] if FLIP else page_n[2]), page_n[1]]
        got = _cross(*(ue[i] for i in t))
        same = sum(want[i] * got[i] for i in range(3)) > 0
        if (WIND == 'ccw') != same:
            t = (t[2], t[1], t[0])
        fixed.append(t)
    ACTORS.append(Actor('B_%d' % b['id'], StaticMesh('SM_%d' % b['id'], ue, fixed)))
