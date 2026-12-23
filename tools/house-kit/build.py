"""houses.csv -> one model file per house, with a list of where every part must be.
python build.py <houses.csv> <out folder> [house_id ...]"""
import json
import os
import re
import sys
import time
import traceback

import bpy

import checks
import geo
import house
import table
import view


def shade(h):
    """Not in checks.table: combine.py uses that on copied fronts, which have no shade yet."""
    s, red = h.get('front_shade'), h.get('front_material') == 'red_brick'
    known = house.SHADE if red else house.PAINTED if h.get('front_material') == 'painted_brick' else {}
    if s and s not in known:
        return ['front_shade %r: red brick has one of %s, painted brick one of %s or none, others none' % (s, ', '.join(house.SHADE), ', '.join(house.PAINTED))]
    return ['a red brick house needs a front_shade'] if red and not s else []


def one(r, out):
    """Returns (state, reasons, warnings)"""
    hid = r['house_id']
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,40}', hid or ''):
        return 'blocked', ['house_id %r cannot be a folder name' % hid], [], None
    d = os.path.join(out, hid)
    os.makedirs(d, exist_ok=True)
    try:
        h = table.values(r)
    except ValueError as e:
        return 'blocked', ['text where a number belongs: %s' % e], [], None
    stop, warn = checks.table(h)
    stop += checks.ranges(r, h) + shade(h)
    if stop:
        return 'blocked', stop, warn, None
    geo.reset()
    parts, simple = house.build(h, geo.materials(False))
    ext = {o.name: geo.extent(o) for o in parts}
    mat = {o.name: o.data.materials[0].name for o in parts}
    stop, w2 = checks.model(h, ext, parts)
    cam = view.camera(h['width'], h['height_cornice'], h['cornice_projection'])
    if not cam['ok']:
        stop.append('the front does not fit in the picture')
    geo.export(os.path.join(d, 'house.glb'), False)
    simple = sorted(set(simple + [s for s in (h.get('simplified') or '').split(';') if s]))
    info = dict(house_id=hid, width=h['width'], camera=cam, parts=ext, materials=mat, simplified=simple, door_x=h.get('door_x'), faces=sum(len(o.data.polygons) for o in parts))
    json.dump(info, open(os.path.join(d, 'expected.json'), 'w'))
    return ('blocked' if stop else 'built'), stop, warn + w2, info


def main():
    src, out = sys.argv[1], sys.argv[2]
    only = sys.argv[3:]
    os.makedirs(out, exist_ok=True)
    rep, seen = [], set()
    for r in table.rows(src):
        if only and r['house_id'] not in only:
            continue
        t = time.time()
        try:
            if r['house_id'] in seen:
                raise ValueError('this house_id is in the table twice')
            seen.add(r['house_id'])
            state, stop, warn, info = one(r, out)
        except Exception:  # noqa: BLE001 - one broken house must not stop the batch
            state, stop, warn, info = 'blocked', ['the kit failed: ' + traceback.format_exc()[-600:]], [], None
        rep.append(dict(house_id=r['house_id'], address=r.get('address_now', ''), state=state, blocked_because=stop, warnings=warn, simplified=info['simplified'] if info else [], faces=info['faces'] if info else 0, seconds=round(time.time() - t, 2)))
        print(r['house_id'], state, rep[-1]['seconds'], 's', '; '.join(stop)[:700])
    json.dump(rep, open(os.path.join(out, 'build-report.json'), 'w'), indent=1)
    print(sum(x['state'] == 'built' for x in rep), 'built of', len(rep))


if __name__ == '__main__':
    main()
