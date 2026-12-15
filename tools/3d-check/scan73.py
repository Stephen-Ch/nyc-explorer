# Plan 73 H3 line-of-sight scan (rewritten at build from the plan's H3 rule; review 4's r4/scan.py was lost with its cloud workspace).
# Rule: a non-wood outline is a "hit" when some point on its outline has a straight line of 60 m or less to a point on the
# park oval that crosses no other outline. Every hit must be one of the 58 plan-73 houses or named under "Not changed".
# Run from the repo root:  python3 tools/3d-check/scan73.py      (exit 0 = every hit accounted for)
import json, math, sys

LON0, LAT0 = -73.9905, 40.7355
KX, KZ = math.cos(LAT0 * math.pi / 180) * 111320, 110540
toX = lambda lon: (lon - LON0) * KX
toZ = lambda lat: -(lat - LAT0) * KZ
OV = dict(cx=10, cn=40, a=55, b=114, rot=math.radians(25))
CUT = 60.0

HOUSES = [51402641, 51402639, 51402637, 51402635, 51402633, 51402631, 51402629, 51402625, 51402623, 51402607, 51402605,
          51402603, 51402601, 51402599, 51402597, 51402595, 51402593, 51402581, 51402579, 51402577, 51402575, 51402571,
          51402569, 51402567, 51400015, 51400013, 51400007, 51400005, 51399985, 51399991, 51399971, 51399969, 51399965,
          51399961, 51399959, 51399957, 51399993, 51399995, 51399997, 51399987, 51398831, 51398833, 51398835, 51398837,
          51398839, 51398841, 51406905, 51416441, 51406901, 51406903, 51406917, 51416417, 51416421, 51416423, 51398611,
          51398615, 51398617, 51398619]
NOT_CHANGED = [51400003, 51398609, 51422645, 51398639, 51398827, 51416429, 51416431, 51416435, 51398625, 51402997,
               51399989, 51400567, 51423573]   # last 3 found by this rewritten scan at build (RUN-NOTES-73.md)


def oval_pt(t):
    u, v = OV['a'] * math.cos(t), OV['b'] * math.sin(t)
    dx = u * math.cos(OV['rot']) + v * math.sin(OV['rot'])
    dn = -u * math.sin(OV['rot']) + v * math.cos(OV['rot'])
    return (OV['cx'] + dx, -(OV['cn'] + dn))


def segs_cross(p, q, a, b):
    def o(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    d1, d2, d3, d4 = o(a, b, p), o(a, b, q), o(p, q, a), o(p, q, b)
    return (d1 > 0) != (d2 > 0) and (d3 > 0) != (d4 > 0)


def main():
    feats = json.load(open('apps/web-mvc/wwwroot/3d/union-square-1854.json'))['features']
    rings = {}
    for f in feats:
        rings[f['properties']['id']] = [(toX(lo), toZ(la)) for lo, la in f['geometry']['coordinates'][0]]
    boxes = {i: (min(x for x, _ in r), max(x for x, _ in r), min(z for _, z in r), max(z for _, z in r)) for i, r in rings.items()}
    oval = [oval_pt(k / 1440 * 2 * math.pi) for k in range(1440)]
    hits = []
    for f in feats:
        p = f['properties']
        if 'wood' in (p['materials'] or ''):
            continue
        ring = rings[p['id']]
        samples = []
        for (ax, az), (bx, bz) in zip(ring, ring[1:]):
            n = max(1, int(math.hypot(bx - ax, bz - az)))
            samples += [(ax + (bx - ax) * k / n, az + (bz - az) * k / n) for k in range(n + 1)]
        found = None
        for s in samples:
            for o in oval:
                if math.hypot(o[0] - s[0], o[1] - s[1]) > CUT:
                    continue
                x0, x1, z0, z1 = min(s[0], o[0]), max(s[0], o[0]), min(s[1], o[1]), max(s[1], o[1])
                blocked = False
                for j, r in rings.items():
                    if j == p['id']:
                        continue
                    bx0, bx1, bz0, bz1 = boxes[j]
                    if bx1 < x0 or bx0 > x1 or bz1 < z0 or bz0 > z1:
                        continue
                    if any(segs_cross(s, o, a, b) for a, b in zip(r, r[1:])):
                        blocked = True
                        break
                if not blocked:
                    d = math.hypot(o[0] - s[0], o[1] - s[1])
                    found = d if found is None else min(found, d)   # shortest clear line
        if found is not None:
            hits.append((p['id'], p['street'], p['number'], p['materials'], round(found, 1)))
    hs = {h[0] for h in hits}
    unlisted = [h for h in hits if h[0] not in HOUSES and h[0] not in NOT_CHANGED]
    print(f'hits: {len(hits)} non-wood outlines with a clear line to the oval within {CUT:.0f} m (distance = shortest clear line)')
    for h in sorted(hits):
        tag = 'HOUSE' if h[0] in HOUSES else ('not changed' if h[0] in NOT_CHANGED else 'UNLISTED')
        print(f'  {h[0]}  {h[1]} {h[2] or "-"}  {h[3]}  {h[4]} m  {tag}')
    print(f'houses with no clear line (listed anyway): {[i for i in HOUSES if i not in hs]}')
    print(f'unlisted hits: {len(unlisted)}')
    sys.exit(1 if unlisted else 0)


main()
