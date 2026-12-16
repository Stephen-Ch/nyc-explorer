# Plan 78 S0: makes the test and data files from the page export. Run once in S0; outputs are FROZEN.
# Outputs (in tools/unreal/data/):
#   blocks-1854-changed.json   one building 3 m taller, another building's outline moved 1 m east
#   blocks-smoke.json          3 buildings for the smoke test
#   test-correct.gltf          a stand-in glTF built straight from the page numbers (check must PASS)
#   test-correct-verify.json   the same in verify-level's format (check must PASS)
#   wrong/*.gltf               9 deliberately wrong files (check must FAIL each)
# Standard library only. Usage: python3 make_test_files.py [data folder]
import base64
import json
import math
import os
import struct
import sys

DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
with open(os.path.join(DATA, 'blocks-1854.json'), encoding='utf-8') as f:
    DOC = json.load(f)
B = DOC['buildings']


def area2(poly):  # 2D (u, v) shoelace, sign by input order
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])) / 2


def ear_clip(poly):
    """Triangulate a simple polygon (list of (u, v)); returns index triples in the polygon's own winding."""
    idx = list(range(len(poly)))
    s = 1 if area2(poly) > 0 else -1
    tris = []
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    guard = 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if s * cross(a, b, c) <= 1e-12:
                continue
            if any(s * cross(a, b, poly[j]) >= 0 and s * cross(b, c, poly[j]) >= 0 and s * cross(c, a, poly[j]) >= 0
                   for j in idx if j not in (i0, i1, i2)):
                continue
            tris.append((i0, i1, i2))
            idx.pop(k)
            break
        else:
            raise ValueError('ear clipping failed')
    tris.append(tuple(idx))
    return tris


def prism(b):
    """Closed prism in page axes (x east, y up, z south), faces outward (positive volume)."""
    ring = [tuple(p) for p in b['ring']]
    n, top = len(ring), b['top']
    pts = [(x, 0.0, z) for x, z in ring] + [(x, top, z) for x, z in ring]
    caps = ear_clip(ring)
    tris = [(c, b_, a) for a, b_, c in caps] + [(a + n, b_ + n, c + n) for a, b_, c in caps]
    for j in range(n):
        a, c = j, (j + 1) % n
        tris += [(a, c, c + n), (a, c + n, a + n)]
    vol = sum(signed(pts[i], pts[j], pts[k]) for i, j, k in tris)
    if vol < 0:
        tris = [(k, j, i) for i, j, k in tris]
    return pts, tris


def signed(a, c, e):
    return (a[0] * (c[1] * e[2] - c[2] * e[1]) - a[1] * (c[0] * e[2] - c[2] * e[0]) + a[2] * (c[0] * e[1] - c[1] * e[0])) / 6


def gltf(buildings, xform=lambda p: p, wind=1):
    nodes, meshes, acc, views, blob = [], [], [], [], bytearray()
    for i, b in enumerate(buildings):
        pts, tris = prism(b)
        pts = [xform(p) for p in pts]
        if wind < 0:
            tris = [(k, j, i_) for i_, j, k in tris]
        off = len(blob)
        for p in pts:
            blob.extend(struct.pack('<3f', *p))
        ioff = len(blob)
        for t in tris:
            blob.extend(struct.pack('<3I', *t))
        views += [{'buffer': 0, 'byteOffset': off, 'byteLength': ioff - off}, {'buffer': 0, 'byteOffset': ioff, 'byteLength': len(blob) - ioff}]
        acc += [{'bufferView': 2 * i, 'componentType': 5126, 'count': len(pts), 'type': 'VEC3',
                 'min': [min(p[k] for p in pts) for k in range(3)], 'max': [max(p[k] for p in pts) for k in range(3)]},
                {'bufferView': 2 * i + 1, 'componentType': 5125, 'count': 3 * len(tris), 'type': 'SCALAR'}]
        meshes.append({'name': 'SM_%d' % b['id'], 'primitives': [{'attributes': {'POSITION': 2 * i}, 'indices': 2 * i + 1}]})
        nodes.append({'name': 'B_%d' % b['id'], 'mesh': i})
    return {'asset': {'version': '2.0', 'generator': 'plan78 make_test_files.py (stand-in, not Unreal)'},
            'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}],
            'nodes': nodes, 'meshes': meshes, 'accessors': acc, 'bufferViews': views,
            'buffers': [{'byteLength': len(blob), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(blob)).decode()}]}


def verify_doc(buildings):
    objs = []
    for b in buildings:
        pts, tris = prism(b)
        objs.append({'label': 'B_%d' % b['id'], 'mesh': 'SM_%d' % b['id'], 'mesh_valid': True,
                     'positions': [[round(c, 5) for c in p] for p in pts], 'triangles': [list(t) for t in tris]})
    return {'format': 'plan78-verify-level', 'units': 'metres', 'axes': 'page: x east, y up, z south',
            'note': 'stand-in made by make_test_files.py, not by Unreal', 'objects': objs}


def write(name, obj):
    with open(os.path.join(DATA, name), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(obj, f, separators=(',', ':'))
        f.write('\n')


def rot(deg):
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    return lambda p: (p[0] * c - p[2] * s, p[1], p[0] * s + p[2] * c)


WRONG = {
    'flip-north-south': (lambda p: (p[0], p[1], -p[2]), 1),
    'mirror-east-west': (lambda p: (-p[0], p[1], p[2]), 1),
    'rotate-1-deg': (rot(1), 1),
    'rotate-0.05-deg': (rot(0.05), 1),
    'scale-1.001': (lambda p: tuple(c * 1.001 for c in p), 1),
    'left-in-cm': (lambda p: tuple(c * 100 for c in p), 1),
    'y-and-z-swapped': (lambda p: (p[0], p[2], p[1]), 1),
    'shift-10cm-east': (lambda p: (p[0] + 0.10, p[1], p[2]), 1),
    'inside-out-faces': (lambda p: p, -1),
}


def main():
    # changed file: smallest-id non-house building +3 m; next non-house building's outline moved 1 m east
    plain = [b for b in B if not b['house']]
    tall, moved = plain[0]['id'], plain[1]['id']
    changed = json.loads(json.dumps(DOC))
    for b in changed['buildings']:
        if b['id'] == tall:
            b['top'] = round(b['top'] + 3.0, 4)
        if b['id'] == moved:
            b['ring'] = [[round(x + 1.0, 4), z] for x, z in b['ring']]
    changed['about'] = DOC['about'] + '; CHANGED for P2: %d +3 m tall, %d outline moved 1 m east' % (tall, moved)
    changed['changed'] = {'taller_3m': tall, 'moved_1m_east': moved}
    write('blocks-1854-changed.json', changed)

    # smoke file: a house, the building with the most corners, and the first concave building
    house = next(b for b in B if b['house'])
    many = max(B, key=lambda b: len(b['ring']))
    def concave(b):
        r = b['ring']; s = 1 if area2([(x, -z) for x, z in r]) > 0 else -1
        return any(s * ((r[k][0] - r[k - 1][0]) * (-r[(k + 1) % len(r)][1] + r[k - 1][1]) - (-r[k][1] + r[k - 1][1]) * (r[(k + 1) % len(r)][0] - r[k - 1][0])) < 0 for k in range(len(r)))
    conc = next(b for b in B if concave(b) and b['id'] not in (house['id'], many['id']))
    smoke = dict(DOC, about=DOC['about'] + '; SMOKE TEST: 3 buildings', count=3,
                 buildings=sorted([house, many, conc], key=lambda b: b['id']))
    write('blocks-smoke.json', smoke)

    write('test-correct.gltf', gltf(B))
    write('test-correct-verify.json', verify_doc(B))
    os.makedirs(os.path.join(DATA, 'wrong'), exist_ok=True)
    for name, (f, w) in WRONG.items():
        write(os.path.join('wrong', name + '.gltf'), gltf(B, f, w))
    print('changed: %d taller, %d moved; smoke: %s' % (tall, moved, [b['id'] for b in smoke['buildings']]))


if __name__ == '__main__':
    main()
