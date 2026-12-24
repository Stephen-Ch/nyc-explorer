"""The two long sessions with a pretend Unreal: real tables, real lists, real packing.  python practice_long.py [how many houses of the table, all if left out]"""
import csv
import glob
import hashlib
import json
import os
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import go

go.POLL, go.HOUSE_LIMIT = .2, 4.
go.FIRM = dict.fromkeys(go.FIRM, 5.)
FAKE = [sys.executable, HERE + '/fake_editor.py']
os.environ['FAKE_WAIT'], os.environ['FAKE_BAD'] = '0', ''
MANY = int(sys.argv[1]) if len(sys.argv) > 1 else None
bad = 0


def say(name, ok, note=''):
    global bad
    bad += not ok
    print('PASS' if ok else 'FAIL', name, '' if ok else note, flush=True)


def session(stage, models=None, seconds=3000):
    s = go.Session(stage, tempfile.mkdtemp(), time.time() + seconds, FAKE)
    s.sent = []
    s.copy_out = lambda p: s.sent.append(p) or p
    if models:
        s.models = models
        ids = [r['house_id'] for r in csv.DictReader(open(s.table, encoding='utf-8'))]
        s.build = lambda: [h for h in ids if os.path.exists(os.path.join(models, h))]
    return s


def text(s):
    return open(s.run + '/session.log').read()


short = tempfile.mkdtemp()
if MANY:                 # a short table, for a quick look
    for st in ('s5', 's6'):
        rows = open(go.HERE + '/' + go.SESSION[st], encoding='utf-8').read().split('\n')[:MANY + 1]
        open(short + '/' + go.SESSION[st], 'w', encoding='utf-8').write('\n'.join(rows) + '\n')
old = go.Session.__init__


def init(s, stage, *a, **k):
    old(s, stage, *a, **k)
    if MANY:
        s.table = os.path.join(short, go.SESSION[stage])


go.Session.__init__ = init
s = session('s5')
go.run(s)
t = text(s)
ids = [r['house_id'] for r in csv.DictReader(open(s.table, encoding='utf-8'))]
r = json.load(open(s.run + '/result.json'))['houses']
say('all drawn: 6 light pictures and every other house in setting E', len(r) == len(ids) + 3 and all(v['state'] == 'drawn' for v in r.values()) and sum(k.endswith('E') for k in r) == len(ids), t[-1500:])
say('the wrong model is refused', 'WRONG MODEL REFUSED' in t and go.WRONG not in r, t[:2500])
say('the first real picture still has its warm-up', len(glob.glob(s.run + '/%s-lightA/warm-up/*.png' % ids[0])) == 1)
pics, res = {}, None
for p in s.sent:
    z = zipfile.ZipFile(p)
    n = [q for q in z.namelist() if q.endswith('.jpg')]
    say('%s holds %d pictures' % (os.path.basename(p), len(n)), len(n) <= go.PER_ZIP and not any(q.endswith('.png') and 'light' in q for q in z.namelist()))
    pics.update({os.path.basename(q)[:-4]: hashlib.sha256(z.read(q)).hexdigest() for q in n})
    if 'result.json' in z.namelist():
        res = z.read('result.json')
say('every picture is in a zip, with the hash the session wrote', pics == {k: v['jpg_sha256'] for k, v in json.loads(res)['houses'].items()} and hashlib.sha256(res).hexdigest() in t)

first_models = s.models
s = session('s6')
go.run(s)
r = json.load(open(s.run + '/result.json'))['houses']
six = [q['house_id'] for q in csv.DictReader(open(s.table, encoding='utf-8'))]
say('session 6: every house in setting E', len(r) == len(six) and all(v['state'] == 'drawn' for v in r.values()), text(s)[-1500:])
say('rain streaks are on', 'STREAKS on' in open(s.run + '/unreal.log').read())
os.environ['FAKE_BAD'] = 'solid:streak'
s = session('s6', s.models)
s.draw(go.long_lines('s6', six[:2], six))
t = open(s.run + '/unreal.log').read()
say('streaks that come in solid are left out, and the houses are drawn all the same', 'STREAKS LEFT OUT' in t and t.count('PICTURE') == 2 and 'FLAG' not in t, t)
os.environ['FAKE_BAD'] = ''
models = first_models
flag = os.path.join(models, go.WRONG)
keep = go.Session.set_wrong


def right(s, good):      # the test model is the right one after all, so nothing refuses it
    keep(s, good)
    e = json.load(open(os.path.join(s.models, good[0], 'expected.json')))
    open(os.path.join(flag, 'house.glb'), 'wb').write(open(os.path.join(s.models, good[0], 'house.glb'), 'rb').read())


go.Session.set_wrong = right
s = session('s5', models)
go.run(s)
say('a wrong model that gets through stops everything', 'WRONG MODEL NOT REFUSED' in text(s) and not any(v['state'] == 'drawn' for v in json.load(open(s.run + '/result.json'))['houses'].values()) and 'ATTEMPT' not in text(s), text(s))
go.Session.set_wrong = keep

s = session('s5', models)
now, f = time.time(), os.path.join(s.run, 'now.txt')
open(f, 'w').write('house-1 %.0f' % now)
one = s.now(now - 2000)
os.remove(f)
two = s.now(now - 2000)
open(f, 'w').write('')
say('a status that cannot be read for a moment is not taken for a start that hangs', one[0] == two[0] == s.now(now - 2000)[0] == 'house-1' and s.now(now + 50)[0] == 'start', (one, two))
os.environ['FAKE_WAIT'] = '1'
b = ids[5] + '-lightE'
os.environ['FAKE_BAD'] = 'hang:' + b
go.HOUSE_LIMIT = 900.
s = session('s5', models, 5 + 90 + 20)      # 90 s: batch.py starts no house with less time left; the 8 before the hang take about 9 s
t0 = time.time()
go.run(s)
t = text(s)
say('a house that hangs near the end is stopped at the hard stop, and the rest goes out', 'STOPPING UNREAL: out of time' in t and time.time() < s.deadline and len(s.sent) > 1 and 'ATTEMPT' not in t, '%.1f s before the deadline, %d zips\n' % (s.deadline - time.time(), len(s.sent)) + '\n'.join(q for q in t.split('\n') if 'NOT DRAWN' not in q))
os.environ['FAKE_BAD'], os.environ['FAKE_WAIT'] = '', '0'
go.SEND_LIMIT = 1.
s = session('s5', models)
s.copy_out = lambda p: time.sleep(30)
s.draw = lambda lines: {}
t0 = time.time()
go.run(s)
say('one limit for all sending', time.time() - t0 < 10 and 'NOT COPIED OUT' in text(s), text(s))
# the real way out: four zips as big as real ones, through the real packing and copying, then read back
go.SEND_LIMIT = 180.
real = go.Session.copy_out


def outbox(stop_at=None):
    s = session('s5', models)
    box = tempfile.mkdtemp()
    s.copy_out = lambda p: (time.sleep(600) if stop_at and stop_at in p else None) or real(s, p)
    s.places_out = lambda: [box]
    res = {}
    for i in range(133):
        k = '%08d-lightE' % i
        os.makedirs(os.path.join(s.run, k))
        b = os.urandom(620000)
        open(os.path.join(s.run, k, k + '.jpg'), 'wb').write(b)
        res[k] = dict(state='drawn', jpg_sha256=hashlib.sha256(b).hexdigest())
    json.dump(dict(houses=res), open(s.run + '/result.json', 'w'))
    t0 = time.time()
    s.send(s.pack_parts('kit-session5', res))
    got, size = {}, 0
    for p in sorted(glob.glob(box + '/*.zip')):
        size += os.path.getsize(p)
        try:
            z = zipfile.ZipFile(p)
            got.update({os.path.basename(n)[:-4]: hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist() if n.endswith('.jpg')})
        except zipfile.BadZipFile:
            pass
    return s, got, {k: v['jpg_sha256'] for k, v in res.items()}, size, time.time() - t0


s, got, want, size, took = outbox()
say('133 pictures, %.0f MB in 4 zips, go out and arrive whole in %.0f s' % (size / 1e6, took), got == want and took < go.SEND_LIMIT and size > 80e6, len(got))
go.SEND_LIMIT = 20.
s, got, want, size, took = outbox('kit-session5-3')
say('a stuck third zip leaves the first two whole, and the session goes on', len(got) == 80 and all(want[k] == v for k, v in got.items()) and 'NOT COPIED OUT' in text(s) and took < 40, (len(got), took))
print('ALL PASS' if not bad else '%d FAILED' % bad)
os._exit(bool(bad))
