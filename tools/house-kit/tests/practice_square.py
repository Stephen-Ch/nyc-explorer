"""Practice for session u1 with a pretend Unreal: python practice_square.py [folder with n.exr ... down.exr]
Makes a tiny square of its own (the real one is never in this repository)."""
import glob
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.dirname(HERE), os.path.join(os.path.dirname(os.path.dirname(HERE)), 'square-unreal')]
import numpy as np

import go
import square

go.POLL, square.LIMIT = .2, {'import': 20., 'first': 8., 'next': 8.}
square.Square.side, square.WAIT, square.ROOM = 512, 1., 1e6
sys.modules['__main__'].go = go
bad = 0


def say(name, ok, note=''):
    global bad
    bad += not ok
    print('PASS' if ok else 'FAIL', name, '' if ok else note, flush=True)


def tiny(folder):
    import pack as P
    from PIL import Image
    os.makedirs(folder)
    Image.new('RGB', (8, 8), (120, 60, 40)).save(folder + '/b.jpg')
    A, M = P.Glb(), P.Glb()
    c = np.random.default_rng(1).random((40, 3, 8), 'f4')
    A.mesh('s_wall', [(c, A.material('brick', pic=folder + '/b.jpg'))])
    A.mesh('s_plain', [(c + 3, A.material('iron.001', (.1, .1, .1)))])
    M.mesh('m_MAN', [(c * 2, M.material('MAN', pic=folder + '/b.jpg'))])
    A.save(folder + '/static.glb')
    T = P.Glb()
    T.mesh('t_ball', [(c, T.material('ball'))])
    T.save(folder + '/test.glb')
    M.save(folder + '/models.glb')
    b = lambda q: [float(x) for x in (*q[..., :3].reshape(-1, 3).min(0), *q[..., :3].reshape(-1, 3).max(0))]
    m = [1, 0, 0, 5, 0, 1, 0, 5, 0, 0, 1, 3, 0, 0, 0, 1]
    json.dump(dict(test=dict(t_ball=b(c)), test_at=[0, -4, 1], at=[0, 0, 1.8], middle=80.3, pictured=['brick', 'MAN'], leaves=dict(MAN=dict(pic='m_MAN_c', rough=.7, shine=.07), brick=dict(pic='b', front=[.5] * 3, through=[.5] * 3)), sizes=dict(s_wall=b(c), s_plain=b(c + 3), m_MAN=b(c * 2)), places=dict(m_MAN=[[1, 2, 0, 30, 1], [4, 2, 0, -90, 1]]),
                   lamps=[dict(name='l', watts=100, color=[1, 1, 1], size=[1, 1], matrix=m)], sun=dict(power=5.2, color=[1, .9, .8], angle=.05, to=[.6, -.5, .6245]), sky=dict(power=.75)), open(folder + '/scene.json', 'w'))
    open(folder + '/sky.hdr', 'w').write('x')


def faces(folder):
    """Six squares whose color is the direction looked in, so that any wrong turn shows"""
    import math
    n, k = 512, math.tan(math.radians(50))
    x, y = np.meshgrid(((np.arange(n) + .5) / n * 2 - 1) * k, (1 - (np.arange(n) + .5) / n * 2) * k)
    for f, (a, p) in square.FACES.items():
        a, p = math.radians(a), math.radians(p)
        fw = np.array([math.sin(a) * math.cos(p), math.cos(a) * math.cos(p), math.sin(p)])
        ri = np.array([math.cos(a), -math.sin(a), 0])
        d = fw + x[..., None] * ri + y[..., None] * np.cross(ri, fw)
        if f == 'n':
            square.write((d[:256, :256] / 2 + 1).astype('f4'), folder + '/test.exr')
            square.write(np.zeros((256, 256, 3), 'f4'), folder + '/black.exr')
        square.write((d / np.linalg.norm(d, axis=-1, keepdims=True) + 1).astype('f4'), '%s/%s.exr' % (folder, f))


work = tempfile.mkdtemp()
tiny(work + '/tiny')
F = sys.argv[1] if len(sys.argv) > 1 else work
if F == work:
    faces(F)
zp = work + '/pack.zip'
with zipfile.ZipFile(zp, 'w', zipfile.ZIP_LZMA) as z:
    for f in os.listdir(work + '/tiny'):
        z.write(work + '/tiny/' + f, f)
real = open(square.HERE + '/square-pack.txt', 'rb').read() if os.path.exists(square.HERE + '/square-pack.txt') else b''


def session(fault='', seconds=3000, name='square-pack.zip', spoil=False):
    os.environ['FAKE_BAD'], os.environ['FAKE_FACES'] = fault, F
    root = tempfile.mkdtemp()
    b = open(zp, 'rb').read()
    open(root + '/' + name, 'wb').write(b[:-9] if spoil else b)
    s = square.Square('u1', root, time.time() + seconds, [sys.executable, HERE + '/fake_square.py'])
    s.sent = []
    s.copy_out = lambda p: s.sent.append(p) or p
    s.places_out = lambda: []
    err = ''
    try:
        s.work()
    except RuntimeError as e:
        err = str(e)
    u = open(s.run + '/unreal.log').read() if os.path.exists(s.run + '/unreal.log') else ''
    return s, (open(s.run + '/session.log').read() if os.path.exists(s.run + '/session.log') else '') + u, err


try:
    open(square.HERE + '/square-pack.txt', 'w').write(hashlib.sha256(open(zp, 'rb').read()).hexdigest() + ' square-pack.zip\n')
    s, t, e = session()
    names = zipfile.ZipFile(s.sent[0]).namelist() if s.sent else []
    say('a whole session gives both round pictures', {'round-lumen.exr', 'round-path.exr'} <= set(names) and not e, t[-3000:] + e)
    if F == work and s.sent:
        import math
        a = square.read(s.run + '/round-lumen.exr') - 1
        h, w = a.shape[:2]
        Y, P = np.radians(80.3) + ((np.arange(w) + .5) / w - .5) * 2 * np.pi, (.5 - (np.arange(h) + .5) / h) * np.pi
        P, Y = np.meshgrid(P, Y, indexing='ij')
        d = np.stack([np.sin(Y) * np.cos(P), np.cos(Y) * np.cos(P), np.sin(P)], -1)
        off = np.abs(a - d).max()
        say('every direction of the round picture is right (off by %.4f)' % off, off < .02)
    say('leaves and dull surfaces are made', t.count('SET surface') == 2 and 'NOT SET surface' not in t, t[-3000:])
    for f, word in (('moved', 'out of place'), ('missing', 'parts missing')):
        s, t, e = session(f)
        say('%s: refused, nothing drawn, no second try' % f, word in t and 'PICTURE path_n' not in t and t.count(' START ') == 1 and len(s.sent) == 1, t[-2500:])
    s, t, e = session('nanite')
    say('Nanite came along: taken off, session goes on', 'taken off the nearest 3' in t and 'LUMEN: 6 of 6' in t, t[-2500:])
    s, t, e = session('nopicture')
    say('no picture comes out: stops at the small test, before the long import', 'no way of drawing works' in t and 'static.glb' not in t and 'SESSION u1 ENDS' in t, t[-2500:])
    s, t, e = session('black:path')
    say('one way draws black: dropped at the small test, the other is whole', 'too dark' in t and 'LUMEN: 6 of 6' in t and 'PICTURE path' not in t, t[-2500:])
    s, t, e = session('once:path_e')
    say('one picture fails once: drawn again, both ways whole', 'FLAG path_e' in t and 'PATH: 6 of 6' in t and 'LUMEN: 6 of 6' in t, t[-3500:])
    for f in ('hang:path_s', 'stop:path_e', 'hang:lumen_n'):
        s, t, e = session(f)
        way = 'PATH' if 'lumen' in f else 'LUMEN'      # it hangs every time, so its own way can't be whole
        say(f + ': started once more, the other way is whole', way + ': 6 of 6' in t and t.count(' START ') == 2, t[-2500:])
    s, t, e = session(spoil=True)
    say('a broken file is refused before Unreal starts', 'not whole' in e and ' START ' not in t, t + e)
    square.ROOM = 1e18
    s, t, e = session()
    say('a full disk is said before anything is unpacked', 'not enough room' in e and ' START ' not in t, t + e)
    square.ROOM = 1e6
    s, t, e = session(name='other.zip')
    say('a missing file is said plainly', 'not on Vagon Files' in e, t + e)
    s, t, e = session(seconds=go.PACK_TIME + 1)
    say('out of time: stops and packs', 'SESSION u1 ENDS' in t and s.sent, t[-2500:])
finally:
    if real:
        open(square.HERE + '/square-pack.txt', 'wb').write(real)     # byte for byte: the kit checks its own files
    else:
        os.remove(square.HERE + '/square-pack.txt')
print('ALL PASS' if not bad else '%d FAILED' % bad)
sys.exit(bool(bad))
