"""Session u1: one look-around view of the 1854 Union Square. go.py calls it. The square itself (zip) comes from Vagon Files; its fingerprint is in square-pack.txt.
Alone: python square.py stitch <folder with lumen_n ... lumen_down> <way> out.exr      six square pictures become one round one, still plain light"""
import glob
import hashlib
import json
import math
import os
import shutil
import sys
import time
import zipfile

import go

HERE = os.path.dirname(os.path.abspath(__file__))
FACES = {'n': (0, 0), 'e': (90, 0), 's': (180, 0), 'w': (270, 0), 'up': (0, 90), 'down': (0, -90)}
WIDE = 100.
WAYS = ('path', 'lumen')                                         # the exact light first: it is the one like our own drawing
START = 1500.                                                   # ray tracing makes Unreal build more on its first start than the house project did
LIMIT = {'import': 1200., 'first': 900., 'next': 420.}          # seconds for one import, for a way's first pictures (shaders are built then), for the others

WAIT = 180.                                                    # seconds for the file to appear on the Vagon Files drive after the computer is switched on
ROOM = 12e9                                                   # bytes that must be free: unpacked files, what Unreal makes of them, pictures


def read(path):
    import bpy
    import numpy as np
    i = bpy.data.images.load(path)
    i.colorspace_settings.name = 'Non-Color'
    w, h, n = *i.size, i.channels
    a = np.empty(w * h * n, 'f4')
    i.pixels.foreach_get(a)
    bpy.data.images.remove(i)
    return a.reshape(h, w, n)[::-1, :, :3]


def stitch(faces, middle, w=4096):
    """faces: name -> square picture. middle: compass direction in the middle of the round picture. Overlaps are blended."""
    import numpy as np
    h, k = w // 2, math.tan(math.radians(WIDE / 2))
    out = np.zeros((h, w, 3), 'f4')
    yaw = np.radians(middle) + ((np.arange(w) + .5) / w - .5) * 2 * np.pi
    for r0 in range(0, h, 256):
        pit = (.5 - (np.arange(r0, min(r0 + 256, h)) + .5) / h) * np.pi
        P, Y = np.meshgrid(pit, yaw, indexing='ij')
        d = np.stack([np.sin(Y) * np.cos(P), np.cos(Y) * np.cos(P), np.sin(P)], -1)
        tot, sumw = 0, 0
        for f, (a, p) in FACES.items():
            a, p = math.radians(a), math.radians(p)
            fw = np.array([math.sin(a) * math.cos(p), math.cos(a) * math.cos(p), math.sin(p)])
            ri = np.array([math.cos(a), -math.sin(a), 0])
            up = np.cross(ri, fw)
            z = d @ fw
            with np.errstate(divide='ignore', invalid='ignore'):
                x, y = (d @ ri) / z / k, (d @ up) / z / k
            on = (z > .05) & (np.abs(x) < 1) & (np.abs(y) < 1)
            if not on.any():
                continue
            im = faces[f]
            n = im.shape[0]
            weight = np.clip((1 - np.maximum(np.abs(x), np.abs(y))) / (1 - 1 / k), 0, 1) * on
            weight = np.nan_to_num(weight)
            v, u = (np.clip(np.where(on, q * n - .5, 0), 0, n - 1.001) for q in (.5 - y / 2, x / 2 + .5))
            i, j = v.astype(int), u.astype(int)
            v, u = (v - i)[..., None], (u - j)[..., None]
            q = (im[i, j] * (1 - u) + im[i, j + 1] * u) * (1 - v) + (im[i + 1, j] * (1 - u) + im[i + 1, j + 1] * u) * v
            tot = tot + q * weight[..., None]
            sumw = sumw + weight
        out[r0:r0 + 256] = tot / np.maximum(sumw, 1e-6)[..., None]
    return out


def write(a, path):
    """Half-size numbers, packed: about 25 MB"""
    import bpy
    import numpy as np
    h, w = a.shape[:2]
    i = bpy.data.images.new('round', w, h, float_buffer=True, alpha=False)
    i.colorspace_settings.name = 'Non-Color'
    i.pixels.foreach_set(np.dstack([a, np.ones((h, w, 1), 'f4')])[::-1].astype('f4').ravel())
    S = bpy.context.scene
    S.render.image_settings.file_format, S.render.image_settings.color_depth, S.render.image_settings.exr_codec, S.render.image_settings.color_mode = 'OPEN_EXR', '16', 'DWAA', 'RGB'
    S.view_settings.view_transform = 'Raw'
    i.save_render(path, scene=S)
    bpy.data.images.remove(i)


def join(run, way, middle, out):
    faces = {f: read(glob.glob('%s/%s_%s/picture/*.exr' % (run, way, f))[0]) for f in FACES}
    write(stitch(faces, middle), out)


def sound(a, side):
    """Is this a picture at all: right size, real numbers, neither empty nor all one shade"""
    import numpy as np
    if a.shape[:2] != (side, side):
        return 'wrong size %s' % (a.shape,)
    if not np.isfinite(a).all():
        return 'numbers that are not numbers'
    m, lo, hi = float(a.mean()), *map(float, np.percentile(a, [2, 98]))
    if not .002 < m < 50:
        return 'too dark or too bright, average %.5f' % m
    if hi - lo < .05 * m:
        return 'all one shade, %.4f to %.4f' % (lo, hi)
    return 'ok, average %.3f' % m


class Square(go.Session):
    def answer(s):
        """Looks at every picture Unreal reports and writes the verdict next to it"""
        for q in glob.glob(s.run + '/*_*/picture/look.txt'):
            d = os.path.dirname(q)
            if os.path.exists(d + '/verdict.txt'):
                continue
            key = os.path.basename(os.path.dirname(d))
            try:
                v = sound(read(d + '/' + open(q).read().strip()), 256 if key.endswith('_test') else s.side)
            except Exception as e:  # noqa: BLE001
                v = 'could not be read: %r' % (e,)
            if key.split('_')[1] in ('up',) and v.startswith(('too dark', 'all one')):
                v = 'ok, only sky'                    # the sky is put in afterwards
            with open(d + '/verdict.part', 'w') as f:
                f.write(v)
            os.replace(d + '/verdict.part', d + '/verdict.txt')
            s.log('LOOKED AT %s: %s' % (key, v))

    side = 2048

    def find(s):
        want, name = open(os.path.join(HERE, 'square-pack.txt')).read().split()
        to = os.path.join(s.root, 'square-' + want[:12])
        if os.path.exists(to + '/ready.txt'):
            s.log('SQUARE already here')
            return to
        free, since = shutil.disk_usage(s.root).free, time.time()
        s.log('DISK %.0f GB free' % (free / 1e9))
        if free < ROOM:
            raise RuntimeError('not enough room on the disk')
        while not any(os.path.exists(os.path.join(d, name)) for d in [s.root] + s.places_out()) and time.time() - since < WAIT:
            time.sleep(min(5., WAIT))
        for d in [s.root] + s.places_out():
            p = os.path.join(d, name)
            if not os.path.exists(p):
                continue
            h, t = hashlib.sha256(), time.time()
            with open(p, 'rb') as f:
                for b in iter(lambda: f.read(1 << 22), b''):
                    h.update(b)
            if h.hexdigest() != want:
                s.log('NOTE %s has another fingerprint' % p)
                continue
            with zipfile.ZipFile(p) as z:
                z.extractall(to)
            open(to + '/ready.txt', 'w').close()
            s.log('SQUARE unpacked from %s in %.0f s' % (p, time.time() - t))
            return to
        raise RuntimeError('the file %s is not on Vagon Files or not whole' % name)

    def draw(s, ways):
        """Watches Unreal from outside; one restart, as for the houses"""
        lst = os.path.join(s.run, 'list.txt')
        with open(lst, 'w') as f:
            f.write('\n'.join(ways) + '\n')
        until = s.deadline - go.PACK_TIME
        for attempt in (1, 2):
            t, why = time.time(), ''
            p = s.start_editor(lst, until, 'square_batch.py', 'Square')
            while p.poll() is None and not why:
                time.sleep(go.POLL)
                s.answer()
                what, secs = s.now(t)
                if what == 'finished' and secs > 60:
                    why = 'Unreal did not close'
                elif what == 'start' and secs > START:
                    why = 'Unreal did not start'
                elif what not in ('start', 'finished') and secs > LIMIT['import' if what.startswith('import') else 'first' if what.endswith(('_test', '_n')) else 'next']:
                    why = what + ' took too long'
                if time.time() > until:
                    why = 'out of time'
            if why:
                s.log('STOPPING UNREAL: ' + why)
                s.kill(p)
            what, _ = s.now(t)
            if what == 'finished' or why == 'out of time':
                break
            log = open(os.path.join(s.run, 'unreal.log'), errors='replace').read() if os.path.exists(os.path.join(s.run, 'unreal.log')) else ''
            if 'STOPPED' in log[log.rfind(' START '):] or what.startswith('import'):       # a second try would end the same way
                s.log('NOT TRIED AGAIN: the square itself was refused')
                break
            if '_' in what:
                d = os.path.join(s.run, what)
                os.makedirs(d, exist_ok=True)
                if not os.path.exists(d + '/done.txt'):
                    with open(d + '/flag.txt', 'w') as f:      # this way is dropped, the other one goes on
                        f.write(why or 'Unreal closed by itself')
            s.log('ATTEMPT %d ended early (%s)' % (attempt, why or 'Unreal closed by itself'))

    def work(s):
        s.models = s.find()
        s.draw(WAYS)
        J = json.load(open(s.models + '/scene.json'))
        out = []
        for way in WAYS:
            got = [f for f in FACES if os.path.exists('%s/%s_%s/done.txt' % (s.run, way, f))]
            s.log('%s: %d of 6 pictures' % (way.upper(), len(got)))
            if len(got) == 6:
                p = os.path.join(s.run, 'round-%s.exr' % way)
                join(s.run, way, J['middle'], p)
                out.append(p)
        name = os.path.join(s.root, 'square-u1-%.0f.zip' % s.deadline)
        with zipfile.ZipFile(name, 'w', zipfile.ZIP_DEFLATED) as z:
            for f in os.listdir(s.run):
                if os.path.isfile(os.path.join(s.run, f)):
                    z.write(os.path.join(s.run, f), f)
            whole = [os.path.basename(p)[6:-4] for p in out]
            for q in glob.glob(s.run + '/*_*/*.txt') + [p for p in glob.glob(s.run + '/*_*/picture/*.exr') if '_test' in p or os.path.basename(p).split('_')[0] not in whole]:
                z.write(q, os.path.relpath(q, s.run))
        s.log('PACKED %s %d bytes' % (os.path.basename(name), os.path.getsize(name)))
        s.send(name)
        s.log('SESSION u1 ENDS: %d round pictures' % len(out))


if __name__ == '__main__' and sys.argv[1] == 'stitch':
    join(sys.argv[2], sys.argv[3], float(sys.argv[5]) if len(sys.argv) > 5 else 80.3, sys.argv[4])
