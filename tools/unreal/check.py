# Plan 78 check (FROZEN after the S0 review; hash in the run folder).
# Compares Unreal's output with the browser page's own blocks. Does NO axis change.
# Input 1: page export (blocks-1854.json or the smoke file): metres, x east, y up, z south.
# Input 2: a .gltf or .glb from gltf_export.py, OR the JSON written by verify_level.py.
# Both must already be in metres, y up, z south (glTF numbers as written; verify-level numbers as it converted them).
# PASS needs: exactly the page's ids, one object each, every object has a mesh, every corner within 5 cm both ways
# (repeated corners dropped), every vertex at ground or roof height (within 5 cm), a closed surface
# (corners within 1 mm merged; every edge used exactly twice, once each way), faces point outward
# (enclosed volume positive and within 2% of footprint area x height).
# Standard library only, so it runs under Unreal's bundled python.exe.
# Usage: python check.py <page blocks.json> <candidate .gltf | .glb | verify.json>
# Exit code 0 = PASS, 1 = FAIL, 2 = could not read the input.
import base64
import json
import math
import os
import re
import struct
import sys

TOL = 0.05          # metres
VOL_TOL = 0.02      # share of footprint area x height
ID_RE = re.compile(r'(?<!\d)(\d{8})(?!\d)')


# ---------- reading the page ----------
def read_page(path):
    with open(path, encoding='utf-8') as f:
        doc = json.load(f)
    page = {}
    for b in doc['buildings']:
        if b['id'] in page:
            raise ValueError('page file repeats id %s' % b['id'])
        page[b['id']] = b
    return page


# ---------- reading a glTF / glb ----------
COMP = {5120: ('b', 1), 5121: ('B', 1), 5122: ('h', 2), 5123: ('H', 2), 5125: ('I', 4), 5126: ('f', 4)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def load_gltf(path):
    with open(path, 'rb') as f:
        raw = f.read()
    bin_chunk = None
    if raw[:4] == b'glTF':
        length = struct.unpack_from('<I', raw, 8)[0]
        off = 12
        gl = None
        while off < length:
            clen, ctype = struct.unpack_from('<II', raw, off)
            data = raw[off + 8: off + 8 + clen]
            if ctype == 0x4E4F534A:
                gl = json.loads(data.decode('utf-8'))
            elif ctype == 0x004E4942:
                bin_chunk = data
            off += 8 + clen
    else:
        gl = json.loads(raw.decode('utf-8'))
    buffers = []
    for i, b in enumerate(gl.get('buffers', [])):
        uri = b.get('uri')
        if uri is None:
            buffers.append(bin_chunk)
        elif uri.startswith('data:'):
            buffers.append(base64.b64decode(uri.split(',', 1)[1]))
        else:
            from urllib.parse import unquote
            with open(os.path.join(os.path.dirname(os.path.abspath(path)), unquote(uri)), 'rb') as f:
                buffers.append(f.read())
    return gl, buffers


def read_accessor(gl, buffers, ai):
    a = gl['accessors'][ai]
    if 'sparse' in a:
        raise ValueError('sparse accessor not supported')
    fmt, size = COMP[a['componentType']]
    n = NCOMP[a['type']]
    v = gl['bufferViews'][a['bufferView']]
    buf = buffers[v['buffer']]
    base = v.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = v.get('byteStride') or size * n
    out = []
    for k in range(a['count']):
        vals = struct.unpack_from('<' + fmt * n, buf, base + k * stride)
        out.append(vals if n > 1 else vals[0])
    return out


def mat_mul(a, b):  # 4x4 column-major lists
    return [sum(a[r + 4 * k] * b[k + 4 * c] for k in range(4)) for c in range(4) for r in range(4)]


def node_matrix(nd):
    if 'matrix' in nd:
        return list(nd['matrix'])
    tx, ty, tz = nd.get('translation', [0, 0, 0])
    qx, qy, qz, qw = nd.get('rotation', [0, 0, 0, 1])
    sx, sy, sz = nd.get('scale', [1, 1, 1])
    r = [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw),
         2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw),
         2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy)]
    return [r[0] * sx, r[1] * sx, r[2] * sx, 0, r[3] * sy, r[4] * sy, r[5] * sy, 0,
            r[6] * sz, r[7] * sz, r[8] * sz, 0, tx, ty, tz, 1]


def apply(m, p):
    x, y, z = p
    return (m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])


def objects_from_gltf(path):
    gl, buffers = load_gltf(path)
    nodes = gl.get('nodes', [])
    parent = {}
    for i, nd in enumerate(nodes):
        for c in nd.get('children', []):
            parent[c] = i
    objs = []
    for i, nd in enumerate(nodes):
        if 'mesh' not in nd:
            continue
        m, j = node_matrix(nd), i
        while j in parent:
            j = parent[j]
            m = mat_mul(node_matrix(nodes[j]), m)
        names, j = [nd.get('name', '')], i
        mesh = gl['meshes'][nd['mesh']]
        names.append(mesh.get('name', ''))
        while j in parent:
            j = parent[j]
            names.append(nodes[j].get('name', ''))
        pts, tris = [], []
        for pr in mesh.get('primitives', []):
            if pr.get('mode', 4) != 4:
                raise ValueError('primitive mode %s is not triangles' % pr.get('mode'))
            pos = [apply(m, p) for p in read_accessor(gl, buffers, pr['attributes']['POSITION'])]
            idx = read_accessor(gl, buffers, pr['indices']) if 'indices' in pr else list(range(len(pos)))
            off = len(pts)
            pts += pos
            tris += [(off + idx[k], off + idx[k + 1], off + idx[k + 2]) for k in range(0, len(idx) - 2, 3)]
        objs.append({'names': names, 'valid': bool(pts and tris), 'pts': pts, 'tris': tris})
    return objs


def objects_from_verify(doc):
    objs = []
    for o in doc['objects']:
        names = [o.get('label', ''), o.get('mesh', '')]
        pts = [tuple(p) for p in o.get('positions', [])]
        tris = [tuple(t) for t in o.get('triangles', [])]
        objs.append({'names': names, 'valid': bool(o.get('mesh_valid')) and bool(pts and tris), 'pts': pts, 'tris': tris})
    return objs


def load_candidate(path):
    if path.lower().endswith(('.gltf', '.glb')):
        return objects_from_gltf(path)
    with open(path, encoding='utf-8') as f:
        doc = json.load(f)
    if doc.get('format') != 'plan78-verify-level':
        raise ValueError('not a glTF and not a verify-level file')
    return objects_from_verify(doc)


# ---------- the comparison ----------
def obj_id(o):
    for n in o['names']:
        m = ID_RE.search(n or '')
        if m:
            return int(m.group(1))
    return None


def ring_area(ring):  # seen from above, north = -z; positive for counter-clockwise
    return sum(x1 * (-z2) - x2 * (-z1) for (x1, z1), (x2, z2) in zip(ring, ring[1:] + ring[:1])) / 2


def dedupe(points):
    out = []
    for p in points:
        if all(math.dist(p, q) > 0.001 for q in out):
            out.append(p)
    return out


def one_way(a, b):
    return max(min(math.dist(p, q) for q in b) for p in a)


def closed_surface(pts, tris):
    """Merge corners within 1 mm; every edge must be used exactly once in each direction."""
    cell, rep, ids = {}, [], []
    for p in pts:
        g = tuple(int(math.floor(c / 0.001)) for c in p)
        hit = None
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for k in cell.get((g[0] + dx, g[1] + dy, g[2] + dz), ()):
                        if math.dist(p, rep[k]) <= 0.001:
                            hit = k
                            break
        if hit is None:
            hit = len(rep)
            rep.append(p)
            cell.setdefault(g, []).append(hit)
        ids.append(hit)
    edges = {}
    for t in tris:
        a, b, c = (ids[i] for i in t)
        if a == b or b == c or a == c:
            continue
        for e in ((a, b), (b, c), (c, a)):
            edges[e] = edges.get(e, 0) + 1
    for (a, b), n in edges.items():
        if n != 1 or edges.get((b, a)) != 1:
            return False
    return bool(edges)


def check_one(b, o):
    pts, ring, top = o['pts'], [tuple(p) for p in b['ring']], b['top']
    if not o['valid']:
        return 'no valid mesh'
    ys = [p[1] for p in pts]
    if abs(min(ys)) > TOL or abs(max(ys) - top) > TOL:
        return 'height: ground %.3f roof %.3f, page roof %.3f' % (min(ys), max(ys), top)
    if any(abs(y) > TOL and abs(y - top) > TOL for y in ys):
        return 'vertex between ground and roof'
    for level, name in ((0.0, 'ground'), (top, 'roof')):
        got = dedupe([(p[0], p[2]) for p in pts if abs(p[1] - level) <= TOL])
        if not got:
            return 'no %s corners' % name
        d = max(one_way(ring, got), one_way(got, ring))
        if d > TOL:
            return '%s corners off by %.3f m' % (name, d)
    if not closed_surface(pts, o['tris']):
        return 'surface not closed or faces turned inconsistently'
    vol = 0.0
    for i, j, k in o['tris']:
        a, c, e = pts[i], pts[j], pts[k]
        vol += (a[0] * (c[1] * e[2] - c[2] * e[1]) - a[1] * (c[0] * e[2] - c[2] * e[0]) + a[2] * (c[0] * e[1] - c[1] * e[0])) / 6
    want = abs(ring_area(ring)) * top
    if vol <= 0:
        return 'faces point inward (volume %.1f m3)' % vol
    if abs(vol - want) > VOL_TOL * want:
        return 'volume %.1f m3, footprint x height %.1f m3 (holes or extra faces)' % (vol, want)
    return None


def compare(page, objs):
    fails, seen, no_id = [], {}, 0
    for o in objs:
        i = obj_id(o)
        if i is None:
            no_id += 1
            continue
        seen.setdefault(i, []).append(o)
    for i, lst in seen.items():
        if i not in page:
            fails.append((i, 'not on the page'))
        elif len(lst) > 1:
            fails.append((i, '%d objects with this id' % len(lst)))
        else:
            why = check_one(page[i], lst[0])
            if why:
                fails.append((i, why))
    missing = sorted(set(page) - set(seen))
    return fails, missing, no_id


# ---------- hint (never turns a FAIL into a PASS) ----------
def hint(page, objs):
    """On a FAIL, try the 48 axis swaps and sign flips, in metres and in cm, on up to 20 objects.
    Only prints what transform WOULD have matched, to help find the mistake in build.py."""
    sample = []
    for o in objs:
        i = obj_id(o)
        if i in page and o['valid']:
            sample.append((page[i], o))
        if len(sample) == 20:
            break
    if not sample:
        return None
    perms = [(0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0)]
    for scale in (1.0, 0.01):
        for pm in perms:
            for sg in range(8):
                s = [(-1 if sg >> k & 1 else 1) for k in range(3)]
                if pm == (0, 1, 2) and s == [1, 1, 1] and scale == 1.0:
                    continue
                ok = True
                for b, o in sample:
                    t = [tuple(scale * s[k] * p[pm[k]] for k in range(3)) for p in o['pts']]
                    ring = [tuple(p) for p in b['ring']]
                    ys = [p[1] for p in t]
                    base = dedupe([(p[0], p[2]) for p in t if abs(p[1]) <= TOL])
                    if abs(min(ys)) > TOL or abs(max(ys) - b['top']) > TOL or not base or max(one_way(ring, base), one_way(base, ring)) > TOL:
                        ok = False
                        break
                if ok:
                    axes = 'xyz'
                    desc = ', '.join('new %s = %s%s' % (axes[k], '-' if s[k] < 0 else '', axes[pm[k]]) for k in range(3))
                    return 'corners would match after: %s%s (diagnostic only; still FAIL)' % (desc, ', then x0.01' if scale != 1 else '')
    return None


def main(argv):
    if len(argv) != 3:
        print(__doc__ or 'usage: python check.py <page blocks.json> <candidate>')
        return 2
    try:
        page = read_page(argv[1])
        objs = load_candidate(argv[2])
    except Exception as e:  # noqa: BLE001
        print('CANNOT READ: %s' % e)
        return 2
    fails, missing, no_id = compare(page, objs)
    ok = not fails and not missing and no_id == 0
    bad_ids = {f[0] for f in fails}
    matched = len([i for i in page if i not in bad_ids and i not in missing])
    print('%s  page=%d objects=%d matched=%d bad=%d missing=%d no_id=%d' % (
        'PASS' if ok else 'FAIL', len(page), len(objs), matched, len(fails), len(missing), no_id))
    for i, why in fails[:10]:
        print('  %s: %s' % (i, why))
    if missing:
        print('  missing ids (first 10): %s' % missing[:10])
    if not ok:
        h = hint(page, objs)
        if h:
            print('  hint: ' + h)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
