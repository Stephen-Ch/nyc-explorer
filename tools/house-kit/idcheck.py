"""Is every received picture the right house? Compares outlines with the free pictures of all houses. Runs in the cloud.
python idcheck.py ties <folder with id/free.png and id/expected.json> <table.csv> <ties.json>      once, before renting: houses that can't be told apart safely
python idcheck.py check <folder with free pictures> <ties.json> <the session's frozen table> <out.json> <zip or folder> ...      after a session
python idcheck.py gate <check result of session 5> <250-houses it tried> <minute its first picture could start, without building> <seconds per house: its slowest quarter, or all drawing time with failed and hung tries shared over the tried ids, whichever is longer> <seconds to build one model>      may session 6 be rented?"""
import csv
import glob
import hashlib
import io
import json
import math
import os
import sys
import zipfile

import numpy as np
from PIL import Image, ImageFilter

CLOSE = .955             # free pictures more alike than this form a tie group
# For the worn look of Dec 24 2026, set before any worn Unreal picture exists: the 113 clean Unreal pictures of session 5 against the worn free ones, harder than what is to come,
# give .819 and up for the right house, and the right house still leads by .009 (one) or .02 and more. Session 5 itself was checked with .905 against the clean free pictures; its 113 stay counted.
LEAST, LEAD = .80, .01   # a picture must be this much like its free picture, and this much more than like any house outside its group (calibrate.py)
GOAL = 225               # frozen houses with a verified picture
LAST_START = 62.         # minute after which no house is started
COVERED = .5             # an open window less like itself in the free picture than this has gone. Session 5: covered ones -.06 to .27, good ones .59 and up, 900 with brick pasted over at most .38
W, H, PAN, CAMERA_AT = 1920, 1080, 29., (-5.92, 16.09, 1.65)       # as in unreal/batch.py, in metres
SETTING = dict(letter='E', exposure=-.8, white_balance=5500.)      # Setting 1, as read back from the camera of each picture
SAME = .01               # metres: models with every part closer than this do too


def feature(im):
    """Edges only, so that light and paint matter little; the label below the picture is cut off"""
    im = im.convert('L')
    im = im.crop((0, 0, im.width, round(im.width * 9 / 16))).resize((320, 180)).filter(ImageFilter.GaussianBlur(1))
    a = np.asarray(im, np.float32)
    v = []
    for g in (np.abs(np.diff(a, axis=1))[:-1], np.abs(np.diff(a, axis=0))[:, :-1]):
        g = np.minimum(g, np.percentile(g, 97))
        g = g - g.mean()
        v.append((g / np.linalg.norm(g)).ravel())
    return np.concatenate(v) / 2 ** .5


def free_features(folder, ids):
    return np.array([feature(Image.open('%s/%s/free.png' % (folder, i))) for i in ids])


def ties(folder, table, out):
    ids = [r['house_id'] for r in csv.DictReader(open(table, encoding='utf-8'))]
    F = free_features(folder, ids)
    C = F @ F.T
    parts = [json.load(open('%s/%s/expected.json' % (folder, i)))['parts'] for i in ids]
    pairs = []
    for a in range(len(ids)):
        for b in range(a):
            size = set(parts[a]) == set(parts[b]) and max(abs(p - q) for n in parts[a] for p, q in zip(parts[a][n], parts[b][n])) < SAME
            if C[a, b] > CLOSE or size:
                pairs.append([ids[b], ids[a], round(float(C[a, b]), 4), 'sizes' if size else 'picture'])
    near = {i: [] for i in ids}
    for a, b, *_ in pairs:
        near[a].append(b)
        near[b].append(a)
    json.dump(dict(close=CLOSE, pairs=pairs, near=near), open(out, 'w'), indent=1)
    print(len(pairs), 'close pairs;', sum(not v for v in near.values()), 'houses have none; most for one house', max(map(len, near.values())))


def least_window(im, free, row, camera):
    """The open window that looks least like itself in the free picture: 1 = the same, about 0 = bare wall. Curved fronts are measured as if flat."""
    pan, worst = math.radians(PAN), (1., '')
    pics = [q.convert('L').crop((0, 0, q.width, round(q.width * 9 / 16))) for q in (im, free)]

    def at(x, z):
        dx, dy = x - CAMERA_AT[0], -CAMERA_AT[1]
        far, across = dx * math.sin(pan) - dy * math.cos(pan), dx * math.cos(pan) + dy * math.sin(pan)
        return .5 + camera['lens'] / 36 * across / far, .5 - (camera['lens'] / 36 * (z - CAMERA_AT[2]) / far - camera['shift']) * 16 / 9

    for f in ('f1', 'f2', 'f3', 'f4'):
        if not (row.get(f + '_win_x') and row.get(f + '_sill') and row.get(f + '_head') and row.get(f + '_win_width')):
            continue
        half, low, high = float(row[f + '_win_width']) / 2, float(row[f + '_sill']), float(row[f + '_head'])
        for n, x in enumerate(row[f + '_win_x'].split(';'), 1):
            if str(n) in (row.get(f + '_closed') or '').split('+'):      # shutters closed
                continue
            c = [at(float(x) + dx, z) for dx in (-half, half) for z in (low, high)]
            u, v = [q[0] for q in c], [q[1] for q in c]
            box = min(u) + 6 / W, min(v) + 14 / H, max(u) - 6 / W, max(v) - 14 / H
            g = [np.asarray(q.crop([round(t * k) for t, k in zip(box, q.size * 2)]).resize((24, 40)), float).ravel() for q in pics]
            like = float(np.corrcoef(*g)[0, 1]) if g[0].std() > 0 and g[1].std() > 0 else 0.
            worst = min(worst, (round(like, 2), '%s window %d' % (f, n)))
    return worst


def pictures(paths):
    """house id -> bytes; the hash written on the rented computer; the camera settings read back for that picture"""
    files, want, light = {}, {}, {}
    for p in paths:
        if os.path.isdir(p):
            items = [(os.path.relpath(f, p), open(f, 'rb').read()) for f in glob.glob(p + '/**/*', recursive=True) if f.endswith(('.jpg', 'result.json', 'done.txt'))]
        else:
            z = zipfile.ZipFile(p)
            items = [(n, z.read(n)) for n in z.namelist() if n.endswith(('.jpg', 'result.json', 'done.txt'))]
        for n, b in items:
            if n.endswith('result.json'):
                want.update({k: v.get('jpg_sha256') for k, v in json.loads(b)['houses'].items()})
            elif n.endswith('done.txt'):
                light[os.path.basename(os.path.dirname(n))] = json.loads(b).get('light') or {}
            else:
                files[os.path.basename(n)[:-4]] = b
    return files, want, light


def setting_ok(q):
    return q.get('letter') == SETTING['letter'] and all(abs(q.get(n, 0) - SETTING[n]) < .001 for n in ('exposure', 'white_balance')) and 'MANUAL' in str(q.get('metering')).upper()


def verdict(row, name, ids, near):
    """One picture's likeness to every free picture, against the house it is said to be: house, group, or refused with the reason"""
    at = {i: n for n, i in enumerate(ids)}
    best = ids[int(row.argmax())]
    allowed = {name} | set(near[name])
    top = max(float(row[at[q]]) for q in allowed)
    lead = top - max(float(q) for i, q in zip(ids, row) if i not in allowed)
    if not np.isfinite(row).all():
        kind = 'REFUSED, nothing in the picture'       # comparisons with "not a number" are all false, so they would let it through
    elif lead <= 0:
        kind = 'REFUSED, looks like ' + best
    elif top < LEAST:
        kind = 'REFUSED, too unlike its free picture'
    elif lead < LEAD:
        kind = 'REFUSED, too close to call'
    else:
        own, others = float(row[at[name]]), max(float(q) for i, q in zip(ids, row) if i != name)
        kind = 'house' if own >= LEAST and own - others >= LEAD else 'group'      # "house" only when it also beats its own near-twins clearly
    return (kind, round(top, 4), round(lead, 4)) if np.isfinite(row).all() else (kind, 0., 0.)


def check(folder, tie, order, out, paths):
    near = json.load(open(tie))['near']
    ids = sorted(near)
    files, want, light = pictures(paths)
    F = free_features(folder, ids)
    table = {r['house_id']: r for r in csv.DictReader(open(order, encoding='utf-8'))}
    got, gone, bytes_bad, light_bad = {}, {}, [], []
    for k, b in files.items():
        h = k.replace('-lightE', '')
        if h not in near:
            continue
        if want.get(k) != hashlib.sha256(b).hexdigest():
            bytes_bad.append(h)
            continue
        if not setting_ok(light.get(k, {})):
            light_bad.append(h)
            continue
        im = Image.open(io.BytesIO(b))
        got[h], gone[h] = feature(im), least_window(im, Image.open('%s/%s/free.png' % (folder, h)), table[h], json.load(open('%s/%s/expected.json' % (folder, h)))['camera'])
    names = list(got)
    C = dict(zip(names, np.array([got[n] for n in names]) @ F.T))
    v = {n: verdict(C[n], n, ids, near) for n in names}
    v = {n: ('REFUSED, covered: %s (%s)' % gone[n][::-1],) + q[1:] if gone[n][0] < COVERED else q for n, q in v.items()}
    good = sorted(h for h, q in v.items() if not q[0].startswith('REFUSED'))
    # the same eyes on the same picture, told that it is the house next to it in the frozen order (the last one: the house before)
    row = [r['house_id'] for r in csv.DictReader(open(order, encoding='utf-8')) if r['house_id'] in near]
    moved = {h: verdict(C[h], row[row.index(h) + 1] if h != row[-1] else row[-2], ids, near) for h in good}
    res = dict(of=len(ids), received=len(names) + len(bytes_bad) + len(light_bad), other_bytes=bytes_bad, other_light=light_bad, group_size={h: 1 + len(near[h]) for h in good if v[h][0] == 'group'}, house=sum(v[h][0] == 'house' for h in good), group=sum(v[h][0] == 'group' for h in good),
               refused={h: q for h, q in v.items() if h not in good}, least_window=min((gone[h] for h in good), default=0), least_like=min((v[h][1] for h in good), default=0), smallest_lead=min((v[h][2] for h in good), default=0),
               shifted=len(moved), shifted_refused=sum(q[0].startswith('REFUSED') for q in moved.values()), verified=good, missing=sorted(set(ids) - set(good)), each=v, each_shifted=moved)
    json.dump(res, open(out, 'w'), indent=1)
    print({k: q for k, q in res.items() if k not in ('each', 'each_shifted', 'missing', 'verified', 'group_size')}, 'missing', len(res['missing']))
    return res


def gate(result, tried, first, seconds, builds):
    """A forecast, not proof: can session 6 still bring the total to the goal at the speed session 5 really had? Everything is rounded against us."""
    r = json.load(open(result))
    have, left, tried = len(r['verified']), len(r['missing']), int(tried)
    start = float(first) + left * float(builds) / 60                  # the light pictures are not in it: session 6 has none
    room = min(left, int((LAST_START - start) * 60 / float(seconds)))
    gain = int(room * have / max(tried, 1))
    ok = r['shifted'] > 0 and r['shifted'] == r['shifted_refused'] and have + gain >= GOAL
    print('verified so far: %d of %d tried (%d matched to the house, %d to its group)' % (have, tried, r['house'], r['group']))
    print('stale pictures refused by the picture check: %d of %d' % (r['shifted_refused'], r['shifted']))
    print('left: %d. First picture of session 6 at about minute %.1f, %.0f s a house, last start at minute %.0f: room for %d, of which %d verified at session 5\'s rate' % (left, start, float(seconds), LAST_START, room, gain))
    print('%s: about %d of the %d needed' % ('MAY GO ON' if ok else 'ASK STEPHEN', have + gain, GOAL))
    return ok


if __name__ == '__main__':
    a = sys.argv[2:]
    if sys.argv[1] == 'gate':
        sys.exit(not gate(*a))
    ties(*a) if sys.argv[1] == 'ties' else check(*a[:4], a[4:])
