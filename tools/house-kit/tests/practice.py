"""Practice runs of a whole drawing session with a pretend Unreal: python practice.py <folder with built models, street.glb, street-expected.json, surfaces.json, build-report.json>"""
import json
import os
import shutil
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import go

MODELS = sys.argv[1]
IDS = [r['house_id'] for r in json.load(open(MODELS + '/build-report.json')) if r['state'] == 'built']
go.HOUSE_LIMIT, go.POLL, go.PACK_TIME = 4., .2, 2.


def session(root=None, bad='', wait='0', deadline=300, ids=IDS[:4], extra=(), run=None):
    os.environ['FAKE_BAD'], os.environ['FAKE_WAIT'] = bad, wait
    root = root or tempfile.mkdtemp()
    s = go.Session('s2', root, deadline if deadline > 1e6 else time.time() + deadline, [sys.executable, HERE + '/fake_editor.py'])
    s.models, s.run = MODELS, run or s.run
    os.makedirs(s.run, exist_ok=True)
    r = s.draw(list(ids) + list(extra))
    s.label(r)
    path = s.pack('x.zip')
    return s, root, {k: v['state'] for k, v in r.items()}, open(s.run + '/session.log').read(), path


def drawn(r):
    return [k for k, v in r.items() if v == 'drawn']


bad = 0


def say(name, ok, note=''):
    global bad
    bad += not ok
    print('PASS' if ok else 'FAIL', name, '' if ok else note, flush=True)


a, b, c, d = IDS[:4]
s, root, r, t, z = session(extra=[d + '@45'][:0])
say('normal run draws all four', len(drawn(r)) == 4 and 'ATTEMPT' not in t, t)
import zipfile
n = zipfile.ZipFile(z).namelist()
say('labelled pictures and logs in the zip, no PNG', sum(q.endswith('.jpg') for q in n) == 4 and 'unreal.log' in n and not any(q.endswith('.png') for q in n), n)
s2, _, r, t, _ = session(root, deadline=s.deadline)
say('starting again draws nothing twice', len(drawn(r)) == 4 and open(s.run + '/unreal.log').read().count('PICTURE') == 4, t)
s, root, r, t, _ = session(deadline=2 + 90 + 5, wait='3.2')      # runs out of time part way
say('out of time stops cleanly', 0 < len(drawn(r)) < 4 and 'ATTEMPT' not in t, t)
s, root, r, t, _ = session(root, run=s.run)
say('and carries on where it stopped', len(drawn(r)) == 4, t)
s3 = go.Session('s2', root, time.time() + 900)
say('a later session does not count old pictures', not any(v['state'] == 'drawn' for v in s3.count(IDS[:4]).values()))
s, _, r, t, _ = session(bad='hang:' + b)
say('one freeze: that house flagged, the rest drawn', drawn(r) == [a, c, d] and 'took over' in r[b] and t.count('STOPPING') == 1, t)
s, _, r, t, _ = session(bad='hang:%s;hang:%s' % (b, c))
say('two freezes: the batch ends', drawn(r) == [a] and t.count('STOPPING') == 2 and 'batch ends here' in t, t)
s, _, r, t, _ = session(bad='crash:' + b)
say('a crash is treated like a freeze', drawn(r) == [a, c, d] and 'closed by itself' in r[b], t)
for what in ('moved', 'queuefail', 'nopicture'):
    s, _, r, t, _ = session(bad='%s:%s' % (what, b))
    say(what + ': flagged without stopping Unreal', drawn(r) == [a, c, d] and 'ATTEMPT' not in t, t + str(r))
s, _, r, t, _ = session(bad='nosurface:street')
say('a surface without its picture stops everything', not drawn(r) and 'batch ends here' in t, t)
s, root, r, t, z = session(bad='colorset:all')
say('a render setting that could change the light draws nothing', not drawn(r), t)
s, _, r, t, _ = session(extra=[])
p = s.run + '/' + a + '/picture/'
open(p + os.listdir(p)[0], 'ab').write(b'x')
say('a changed picture is not counted', s.count(IDS[:4])[a]['state'] == 'bad picture')
s = go.Session('s2', tempfile.mkdtemp(), time.time() + 60)
tries = []
s.system = lambda cmd: tries.append(cmd) or 5
say('refused shutdown: tried twice, deadline named', not s.shut_down() and len(tries) == 2 and 'SHUTDOWN REFUSED' in open(s.run + '/session.log').read())
print(('ALL PASS' if not bad else '%d FAILED' % bad))
sys.exit(bool(bad))
