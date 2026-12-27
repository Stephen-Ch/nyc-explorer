"""One start line does a whole session: build, check, draw, label, pack, copy out, shut down. No Claude, nobody typing.
python go.py s1|s2|s3|s4|s5|s6|u1 --deadline <seconds since 1970>        (go.ps1 calls it after setting the Windows deadline)
s1  builds the first set and compares every size with the cloud's within 1 mm; copies one small file out; does NOT shut down
s2  builds and draws the first set, the last house twice (10 and 45 seconds of waiting), then shuts down
s3  builds and draws the frozen second list until it is done or time runs out, then shuts down
s4  light test: three houses, each with the six light settings of unreal/batch.py, then shuts down
s5  a wrong model that must be refused, three houses in two light settings, then half of the 250 houses; then shuts down
s6  the other half, and the houses s5 missed; then shuts down
u1  one look-around view of the whole square (square.py), then shuts down"""
import argparse
import datetime
import glob
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
WIN = os.name == 'nt'
EDITOR = r'C:\Users\Administrator\Epic Games\UE_5.9\Engine\Binaries\Win64\UnrealEditor.exe'
BUILD_LIMIT, SEND_LIMIT = 600., 180.
START_LIMIT, HOUSE_LIMIT, POLL = 900., 300., 2.      # seconds: Unreal's own start (cold: about 8 minutes), one house, how often to look
PACK_TIME = 300.                                      # kept free before the deadline for labels, packing, copying, shutting down
GRACE = 60.                                           # Unreal is stopped this long after its own last moment
FIRM = {'s5': 480., 's6': 480.}                       # long sessions: this much is kept free instead, and the stop comes at once
PER_ZIP = 40
WRONG = 'test-wrong-model'
LIGHT_HOUSES = 3                                      # the first rows of the s5 table
SESSION = {'s1': 'houses-first.csv', 's2': 'houses-first.csv', 's3': 'houses-second.csv', 's4': 'houses-light.csv', 's5': 'houses-s5.csv', 's6': 'houses-s6.csv'}


def folder(line):
    """Same names as unreal/batch.py: id@45 lies in id-wait45, id@C in id-lightC"""
    hid, _, extra = line.partition('@')
    return hid + (('-light' if extra.isalpha() else '-wait') + extra if extra else '')


def light_lines(good):
    if len(good) != 3:
        raise RuntimeError('the light test needs its three houses, %d were built' % len(good))
    return [h + '@' + c for h in good for c in 'ABCDEF']


def long_lines(stage, good, first):
    """Everything in light setting E, the one Stephen picked; s5 starts with its test houses in A and E."""
    test = [h for h in first if h in good] if stage == 's5' else []
    return [h + '@' + c for h in test for c in 'AE'] + [h + '@E' for h in good if h not in test]


class Session:
    def __init__(s, stage, root, deadline, editor=None):
        s.stage, s.root, s.deadline = stage, root, deadline
        s.heard = 'start', 0.                         # the last thing Unreal said, and when
        # the deadline is part of the folder name: starting again before it carries on, a later session never sees old pictures
        s.models, s.run = (os.path.join(root, '%s-%s-%.0f' % (q, stage, deadline)) for q in ('models', 'run'))
        s.table = os.path.join(HERE, SESSION.get(stage, ''))
        s.editor = editor
        s.t0 = time.time()
        os.makedirs(s.models, exist_ok=True)
        os.makedirs(s.run, exist_ok=True)

    def log(s, m):
        line = datetime.datetime.now().isoformat(timespec='seconds') + ' ' + m
        try:
            print(line, flush=True)
            with open(os.path.join(s.run, 'session.log'), 'a', encoding='utf-8') as f:
                f.write(line + '\n')
        except OSError:      # a full disk must not stop the shutdown
            pass

    # ------------------------------------------------------------ models
    def build(s):
        """Returns the houses that passed the checks, in table order."""
        for cmd in (['street.py', os.path.join(s.models, 'street.glb'), os.path.join(s.models, 'street-expected.json')], ['build.py', s.table, s.models]):
            t = time.time()
            with open(os.path.join(s.run, cmd[0] + '.log'), 'w') as f:
                code = subprocess.run([sys.executable, os.path.join(HERE, cmd[0])] + cmd[1:], stdout=f, stderr=f, cwd=HERE, timeout=BUILD_LIMIT).returncode
            s.log('%s ended with %d after %.0f s' % (cmd[0], code, time.time() - t))
            if code:
                raise RuntimeError(cmd[0] + ' failed, see its log')
        rep = json.load(open(os.path.join(s.models, 'build-report.json')))
        for r in rep:
            if r['state'] != 'built':
                s.log('BLOCKED %s: %s' % (r['house_id'], '; '.join(r['blocked_because'])[:300]))
        good = [r['house_id'] for r in rep if r['state'] == 'built']
        s.log('MODELS %d built of %d' % (len(good), len(rep)))
        return good

    def same_as_cloud(s):
        """Every part of the first set against the sizes measured in the cloud."""
        want = json.load(open(os.path.join(HERE, 'first-sizes.json')))
        worst, at = 0., ''
        for hid, parts in want.items():
            got = json.load(open(os.path.join(s.models, hid, 'expected.json')))['parts']
            if set(got) != set(parts):
                s.log('SIZES FAIL %s has other parts: %s' % (hid, sorted(set(got) ^ set(parts))))
                return False
            for n, p in parts.items():
                d = max(abs(a - b) for a, b in zip(p, got[n]))
                if d > worst:
                    worst, at = d, hid + ' ' + n
        ok = worst <= .001
        s.log('SIZES %s: %d houses, largest difference %.2f mm %s' % ('PASS' if ok else 'FAIL', len(want), 1000 * worst, at))
        return ok

    # ------------------------------------------------------------ Unreal
    def start_editor(s, lines, until, script='batch.py', name='House'):
        fw = lambda p: p.replace('\\', '/')
        args = ['--models', fw(s.models), '--run', fw(s.run), '--list', fw(lines), '--until', '%.0f' % until]
        if s.editor:          # practice run with a pretend editor
            return subprocess.Popen(s.editor + args)
        project = os.path.join(s.root, name)
        if not os.path.exists(project):
            shutil.copytree(os.path.join(HERE, 'unreal', name), project)
        os.makedirs(os.path.join(project, 'Content'), exist_ok=True)
        cmd = '"%s" "%s/%s.uproject" -ExecutePythonScript="%s %s" -unattended -nosplash -ABSLOG="%s/engine-%.0f.log"' % (
            EDITOR, fw(project), name, fw(os.path.join(HERE, 'unreal', script)), ' '.join(args), fw(s.run), time.time())
        s.log('EDITOR ' + cmd)
        return subprocess.Popen(cmd)

    def kill(s, p):
        if WIN:
            subprocess.run(['taskkill', '/PID', str(p.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            p.kill()
        try:
            p.wait(60)
        except subprocess.TimeoutExpired:
            s.log('NOTE Unreal is slow to go')

    def now(s, since):
        """What Unreal says it is doing, and for how many seconds"""
        try:
            what, t = open(os.path.join(s.run, 'now.txt')).read().rsplit(' ', 1)
            s.heard = what, float(t)
        except (OSError, ValueError):      # just being replaced: what it said before still holds
            pass
        what, t = s.heard
        return (what, time.time() - t) if t >= since - 2 else ('start', time.time() - since)

    def draw(s, lines):
        """Watches Unreal from outside. A house over the limit is stopped and flagged, Unreal started once more; the second stop ends the batch."""
        lst = os.path.join(s.run, 'list.txt')
        with open(lst, 'w') as f:
            f.write('\n'.join(lines) + '\n')
        s.log('LIST FROZEN %d lines, sha256 %s' % (len(lines), hashlib.sha256(open(lst, 'rb').read()).hexdigest()))
        until = s.deadline - FIRM.get(s.stage, PACK_TIME)
        grace = 0. if s.stage in FIRM else GRACE
        for attempt in (1, 2):
            t = time.time()
            p = s.start_editor(lst, until)
            why = ''
            while p.poll() is None:
                time.sleep(POLL)
                what, secs = s.now(t)
                if what == 'finished' and secs > 60:
                    why = 'Unreal did not close'
                elif what not in ('start', 'finished') and secs > HOUSE_LIMIT:
                    why = '%s took over %.0f seconds' % (what, HOUSE_LIMIT)
                elif what == 'start' and secs > START_LIMIT:
                    why = 'Unreal did not start in %.0f seconds' % START_LIMIT
                if time.time() > until + grace and what != 'finished':
                    why = 'out of time'
                if why:
                    s.log('STOPPING UNREAL: ' + why)
                    s.kill(p)
                    break
            what, _ = s.now(t)
            log = open(os.path.join(s.run, 'unreal.log'), errors='replace').read() if os.path.exists(os.path.join(s.run, 'unreal.log')) else ''
            last = log[log.rfind(' START '):]
            if 'BATCH FINISHED' in last or why == 'out of time':
                break
            if what not in ('start', 'finished'):      # the house it hung or crashed on
                d = os.path.join(s.run, what)
                os.makedirs(d, exist_ok=True)
                if not os.path.exists(os.path.join(d, 'done.txt')):
                    with open(os.path.join(d, 'flag.txt'), 'w') as f:
                        f.write(why or 'Unreal closed by itself')
            s.log('ATTEMPT %d ended early (%s)%s' % (attempt, why or 'Unreal closed by itself', ', starting once more' if attempt == 1 else ', batch ends here'))
        s.wrong_model(lines)
        return s.count([q for q in lines if q != WRONG])

    def set_wrong(s, good):
        """One house's model under another's size list, same parts but other sizes. Unreal's own reading has to refuse it."""
        size = {h: json.load(open(os.path.join(s.models, h, 'expected.json'))) for h in good}
        a = good[0]
        far = lambda h: max(abs(p - q) for n in size[a]['parts'] for p, q in zip(size[a]['parts'][n], size[h]['parts'][n]))
        same = [h for h in good[1:] if set(size[h]['parts']) == set(size[a]['parts']) and far(h) > .2]
        if not same:
            raise RuntimeError('no house to make the wrong-model test with')
        d = os.path.join(s.models, WRONG)
        os.makedirs(d, exist_ok=True)
        shutil.copyfile(os.path.join(s.models, same[0], 'house.glb'), os.path.join(d, 'house.glb'))
        with open(os.path.join(d, 'expected.json'), 'w') as f:
            json.dump(dict(size[a], house_id=WRONG), f)
        s.log('WRONG MODEL SET: the model of %s with the sizes of %s' % (same[0], a))

    def wrong_model(s, lines):
        if WRONG in lines:
            f = os.path.join(s.run, WRONG, 'flag.txt')
            t = open(f).read() if os.path.exists(f) else 'nothing written'
            s.log('WRONG MODEL %s: %s' % ('REFUSED' if 'out of place' in t else 'NOT REFUSED', t[:200]))

    def count(s, lines):
        out, seen = {}, {}
        for q in lines:
            k = folder(q)
            d = os.path.join(s.run, k)
            state = 'missing'
            if os.path.exists(os.path.join(d, 'done.txt')):
                r = json.load(open(os.path.join(d, 'done.txt')))
                pic = os.path.join(d, 'picture', r['picture'])
                state = 'drawn' if os.path.exists(pic) and hashlib.sha256(open(pic, 'rb').read()).hexdigest() == r['sha256'] and s.look(pic) else 'bad picture'
                if '-wait' not in k and seen.setdefault(r['sha256'], k) != k:
                    state = 'same picture as ' + seen[r['sha256']]
                out[k] = dict(state=state, seconds=r['seconds'], queue_seconds=r['queue_seconds'])
            else:
                f = os.path.join(d, 'flag.txt')
                out[k] = dict(state='flagged: ' + open(f).read()[:200] if os.path.exists(f) else 'missing')
        n = sum(v['state'] == 'drawn' for v in out.values())
        s.log('PICTURES %d of %d' % (n, len(out)))
        for k, v in out.items():
            if v['state'] != 'drawn':
                s.log('NOT DRAWN %s: %s' % (k, v['state']))
        return out

    def look(s, pic):
        """Right size, not black, not washed out"""
        from PIL import Image
        im = Image.open(pic).convert('L')
        small = list(im.resize((64, 36)).getdata())
        mean = sum(small) / len(small) / 255
        return im.size == (1920, 1080) and .06 < mean < .94 and max(small) - min(small) > 40

    # ------------------------------------------------------------ out
    def label(s, result):
        import csv
        import labels
        rows = {r['house_id']: r for r in csv.DictReader(open(s.table, encoding='utf-8'))}
        for k, v in result.items():
            hid = k.split('-wait')[0].split('-light')[0]
            d = os.path.join(s.run, k)
            if v['state'] != 'drawn':
                continue
            try:
                l = labels.label(rows[hid], json.load(open(os.path.join(s.models, hid, 'expected.json')))['simplified'])
                with open(os.path.join(d, 'label.json'), 'w') as f:
                    json.dump(l, f, indent=1)
                labels.draw(glob.glob(os.path.join(d, 'picture', '*.png'))[0], l, os.path.join(d, k + '.jpg'))
                v['jpg_sha256'] = hashlib.sha256(open(os.path.join(d, k + '.jpg'), 'rb').read()).hexdigest()
            except Exception as e:  # noqa: BLE001 - the picture still goes out, without its label
                s.log('NO LABEL for %s: %r' % (k, e))

    def pack(s, name, only=None):
        """Labelled pictures as JPG plus logs, in one zip; the big PNG only where there is no label. only: these house folders and no logs"""
        path = os.path.join(s.root, name)
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for d, _, fs in os.walk(s.run):
                if only is not None and os.path.relpath(d, s.run).replace('\\', '/').split('/')[0] not in only:
                    continue
                for f in fs:
                    if not f.lower().endswith('.png') or not glob.glob(os.path.join(os.path.dirname(d), '*.jpg')):
                        z.write(os.path.join(d, f), os.path.relpath(os.path.join(d, f), s.run))
            if only is None and os.path.exists(os.path.join(s.models, 'build-report.json')):
                z.write(os.path.join(s.models, 'build-report.json'), 'build-report.json')
        h = hashlib.sha256(open(path, 'rb').read()).hexdigest()
        s.log('PACKED %s %d bytes sha256 %s' % (name, os.path.getsize(path), h))
        return path

    def places_out(s):
        """Where the Vagon Files folder could be. Its place is not in Vagon's documents, so session 1 finds out and writes it down."""
        known = os.path.join(s.root, 'outbox.txt')
        if os.path.exists(known):
            return [open(known, encoding='utf-8').read().strip()]
        if not WIN:
            return []
        ask = r"$w=New-Object -ComObject WScript.Shell; Get-ChildItem 'C:\Users\*\Desktop\*.lnk' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + '|' + $w.CreateShortcut($_.FullName).TargetPath + '|' + $w.CreateShortcut($_.FullName).Arguments }"
        r = subprocess.run(['powershell', '-NoProfile', '-Command', ask], capture_output=True, text=True, timeout=60)
        found = []
        for q in r.stdout.splitlines():
            s.log('SHORTCUT ' + q)
            p = (q.split('|') + ['', ''])
            if 'vagon' in q.lower():
                found += [x.strip().strip('"') for x in p[1:3]]
        found += glob.glob(r'C:\Users\*\Vagon*') + glob.glob(r'C:\Users\*\Desktop\Vagon*') + glob.glob(r'C:\Users\*\Documents\Vagon*') + [q for c in 'DEFGVXYZ' for q in glob.glob(c + ':\\*agon*')]
        return [p for p in dict.fromkeys(found) if os.path.isdir(p)]

    def pack_parts(s, name, result):
        """Long sessions: logs and results first, then the pictures in zips of 40"""
        keys = [k for k, v in result.items() if v['state'] == 'drawn']
        logs = [f for f in os.listdir(s.run) if os.path.isfile(os.path.join(s.run, f))] + [k for k in list(result) + [WRONG] if k not in keys]
        out = [s.pack(name + '-logs.zip', logs + ['.'])]
        for i in range(0, len(keys), PER_ZIP):
            out.append(s.pack('%s-%d.zip' % (name, i // PER_ZIP + 1), keys[i:i + PER_ZIP]))
        return out

    def send(s, path):
        """Copies the zip, or a list of zips, out; a stuck folder must not hold up the shutdown."""
        got = []
        t = threading.Thread(target=lambda: got.extend([s.copy_out(p) for p in ([path] if isinstance(path, str) else path)]), daemon=True)
        t.start()
        t.join(SEND_LIMIT)
        if t.is_alive():
            s.log('NOT COPIED OUT in %.0f seconds, going on' % SEND_LIMIT)
        return got[0] if got else None

    def copy_out(s, path):
        for p in s.places_out():
            try:
                to = os.path.join(p, os.path.basename(path))
                shutil.copyfile(path, to)
                if hashlib.sha256(open(to, 'rb').read()).digest() == hashlib.sha256(open(path, 'rb').read()).digest():
                    s.log('COPIED OUT to ' + to)
                    return p
            except (OSError, subprocess.SubprocessError) as e:
                s.log('NOTE could not copy to %s: %r' % (p, e))
        s.log('NOT COPIED OUT: no Vagon Files folder found, the file stays at ' + path)
        return None

    def shut_down(s, seconds=60):
        """The Windows deadline set by go.ps1 stays in place whatever happens here."""
        for cmd in (['shutdown', '/s', '/t', str(seconds)], ['shutdown', '/s', '/f', '/t', '5']):
            code = s.system(cmd)
            s.log('SHUTDOWN %s gave %d' % (' '.join(cmd[1:]), code))
            if code == 0:
                return True
        s.log('SHUTDOWN REFUSED: the Windows deadline at %s is what is left' % datetime.datetime.fromtimestamp(s.deadline).isoformat(timespec='seconds'))
        return False

    def system(s, cmd):
        return subprocess.run(cmd).returncode if WIN else 0


def kit_ok(s):
    """Every file of the kit against the list that the start line pins; boot.ps1 checked each while fetching, this is right before the work."""
    path = os.path.join(HERE, 'manifest.txt')
    if not os.path.exists(path):
        if WIN:
            raise RuntimeError('the kit has no list of fingerprints')
        s.log('KIT without a list, practice only')
        return
    text = open(path, 'rb').read()
    bad = []
    for q in text.decode().split('\n')[:-1]:
        h, f = q.split('  ', 1)
        p = os.path.join(HERE, f)
        if not os.path.exists(p) or hashlib.sha256(open(p, 'rb').read()).hexdigest() != h:
            bad.append(f)
    s.log('KIT %s: %d files, list sha256 %s' % ('CHANGED ' + ', '.join(bad[:5]) if bad else 'OK', text.count(b'\n'), hashlib.sha256(text).hexdigest()))
    if bad:
        raise RuntimeError('the kit is not the one that was frozen')


def run(s):
    s.log('SESSION %s, deadline %s' % (s.stage, datetime.datetime.fromtimestamp(s.deadline).isoformat(timespec='seconds')))
    kit_ok(s)
    if s.stage == 'u1':
        s.work()
        return
    good = s.build()
    if s.stage in ('s1', 's2') and not s.same_as_cloud():
        raise RuntimeError('sizes differ from the cloud')
    if s.stage == 's1':
        out = s.send(s.pack('kit-session1.zip'))
        if out:
            with open(os.path.join(s.root, 'outbox.txt'), 'w', encoding='utf-8') as f:
                f.write(out)
        s.log('SESSION 1 %s. READY FOR THE PHONE TEST' % ('PASS' if out else 'HALF: no way out found by itself'))
        return
    if s.stage in FIRM:
        long_session(s, good)
        return
    lines = light_lines(good) if s.stage == 's4' else good + ([good[-1] + '@45'] if s.stage == 's2' else [])
    result = s.draw(lines)
    s.label(result)
    with open(os.path.join(s.run, 'result.json'), 'w') as f:
        json.dump(dict(stage=s.stage, minutes=round((time.time() - s.t0) / 60, 1), houses=result), f, indent=1)
    s.send(s.pack('kit-session%s.zip' % s.stage[1]))
    s.log('SESSION %s ENDS' % s.stage[1])


def long_session(s, good):
    import csv
    first = [r['house_id'] for r in csv.DictReader(open(s.table, encoding='utf-8'))][:LIGHT_HOUSES]
    lines = long_lines(s.stage, good, first)
    if s.stage == 's5':
        s.set_wrong(good)
        lines = [WRONG] + lines
    result = s.draw(lines)
    s.label(result)
    p = os.path.join(s.run, 'result.json')
    with open(p, 'w') as f:
        json.dump(dict(stage=s.stage, minutes=round((time.time() - s.t0) / 60, 1), houses=result), f, indent=1)
    s.log('RESULT sha256 ' + hashlib.sha256(open(p, 'rb').read()).hexdigest())
    s.send(s.pack_parts('kit-session' + s.stage[1], result))
    s.log('SESSION %s ENDS' % s.stage[1])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('stage', choices=sorted(SESSION) + ['u1'])
    ap.add_argument('--deadline', type=float, required=True)
    ap.add_argument('--root', default=os.path.dirname(HERE))
    a = ap.parse_args()
    if a.stage == 'u1':
        import square
        s = square.Square(a.stage, a.root, a.deadline)
    else:
        s = Session(a.stage, a.root, a.deadline)
    code = 0
    try:
        run(s)
    except Exception as e:  # noqa: BLE001
        s.log('SESSION FAILED: %r' % (e,))
        code = 1
        if a.stage != 's1':
            try:
                s.send(s.pack('kit-session%s-failed.zip' % a.stage[1]))
            except Exception as e2:  # noqa: BLE001
                s.log('NOTE %r' % (e2,))
    if a.stage != 's1':
        s.shut_down()
    sys.stdout.flush()
    os._exit(code)      # leaves at once, even if a copy is stuck


if __name__ == '__main__':
    main()
