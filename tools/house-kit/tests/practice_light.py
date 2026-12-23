"""The light session from start to end with a pretend Unreal: real table, real list, real packing. It proves the list and the bookkeeping; only the real pictures can show that a setting acts."""
import glob
import json
import os
import re
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import go

go.POLL, go.PACK_TIME = .2, 2.
FAKE = [sys.executable, HERE + '/fake_editor.py']
WANT = {'A': (0, 6500), 'B': (-.4, 6500), 'C': (-.8, 6500), 'D': (-1.2, 6500), 'E': (-.8, 5500), 'F': (-.8, 5000)}
bad = 0


def say(name, ok, note=''):
    global bad
    bad += not ok
    print('PASS' if ok else 'FAIL', name, '' if ok else note, flush=True)


os.environ['FAKE_BAD'] = os.environ['FAKE_WAIT'] = ''
os.environ['FAKE_WAIT'] = '0'
s = go.Session('s4', tempfile.mkdtemp(), time.time() + 900, FAKE)
sent = []
s.send = lambda p: sent.append(p) or p
go.run(s)
r = json.load(open(s.run + '/result.json'))['houses']
say('18 of 18 drawn, each in a folder of its own', len(r) == 18 and all(v['state'] == 'drawn' for v in r.values()), r)
seen = {}
for f in glob.glob(s.run + '/*/done.txt'):
    d = json.load(open(f))
    seen[os.path.basename(os.path.dirname(f))] = (d['house_id'], d['light']['letter'], d['light']['exposure'], d['light']['white_balance'])
say('every picture notes the setting its folder is named after', len(seen) == 18 and all(k == '%s-light%s' % v[:2] and v[2:] == WANT[v[1]] for k, v in seen.items()), seen)
say('one warm-up picture, not counted', len(glob.glob(s.run + '/*/warm-up/*.png')) == 1)
n = [q for q in zipfile.ZipFile(sent[0]).namelist() if re.search(r'-light[A-F]\.jpg$', q)]
say('18 labelled pictures in the zip', len(n) == 18, n)
hid = sorted(seen)[0].split('-')[0]
for what in ('white_temp', 'auto_exposure_bias', 'override_white_temp'):
    os.environ['FAKE_BAD'] = 'light:' + what
    q = go.Session('s4', tempfile.mkdtemp(), time.time() + 900, FAKE)
    q.models = s.models
    x = q.draw([hid + '@F'])
    say('a camera that ignores %s is flagged' % what, 'did not read back' in str(x), x)
os.environ['FAKE_BAD'] = ''
q = go.Session('s4', tempfile.mkdtemp(), time.time() + 900, FAKE)
q.models = s.models
x = q.draw([hid])
say('a line without a letter gets setting A', json.load(open(q.run + '/' + hid + '/done.txt'))['light']['letter'] == 'A', x)
print('ALL PASS' if not bad else '%d FAILED' % bad)
sys.exit(bool(bad))
