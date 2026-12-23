"""One start line does a whole session: build, check, draw, label, pack, copy out, shut down. No Claude, nobody typing.
python go.py s1|s2|s3|s4 --deadline <seconds since 1970>        (go.ps1 calls it after setting the Windows deadline)
s1  builds the first set and compares every size with the cloud's within 1 mm; copies one small file out; does NOT shut down
s2  builds and draws the first set, the last house twice (10 and 45 seconds of waiting), then shuts down
s3  builds and draws the frozen second list until it is done or time runs out, then shuts down
s4  light test: three houses, each with the six light settings of unreal/batch.py, then shuts down"""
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
SESSION = {'s1': 'houses-first.csv', 's2': 'houses-first.csv', 's3': 'houses-second.csv', 's4': 'houses-light.csv'}


def folder(line):
    """Same names as unreal/batch.py: id@45 lies in id-wait45, id@C in id-lightC"""
    hid, _, extra = line.partition('@')
    return hid + (('-light' if extra.isalpha() else '-wait') + extra if extra else '')


def light_lines(good):
    if len(good) != 3:
        raise RuntimeError('the light test needs its three houses, %d were built' % len(good))
    return [h + '@' + c for h in good for c in 'ABCDEF']


class Session:
    def __init__(s, stage, root, deadline, editor=None):
        s.stage, s.root, s.deadline = stage, root, deadline
        # the deadline is part of the folder name: starting again before it carries on, a later session never sees old pictures
        s.models, s.run = (os.path.join(root, '%s-%s-%.0f' % (q, stage, deadline)) for q in ('models', 'run'))
        s.table = os.path.join(HERE, SESSION[stage])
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
    def start_editor(s, lines, until):
        fw = lambda p: p.replace('\\', '/')
        args = ['--models', fw(s.models), '--run', fw(s.run), '--list', fw(lines), '--until', '%.0f' % until]
        if s.editor:          # practice run with a pretend editor
            return subprocess.Popen(s.editor + args)
        project = os.path.join(s.root, 'House')
        if not os.path.exists(project):
            shutil.copytree(os.path.join(HERE, 'unreal', 'House'), project)
        os.makedirs(os.path.join(project, 'Content'), exist_ok=True)
        cmd = '"%s" "%s/House.uproject" -ExecutePythonScript="%s %s" -unattended -nosplash -ABSLOG="%s/engine-%.0f.log"' % (
            EDITOR, fw(project), fw(os.path.join(HERE, 'unreal', 'batch.py')), ' '.join(args), fw(s.run), time.time())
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
            if float(t) >= since - 2:
                return what, time.time() - float(t)
        except (OSError, ValueError):
            pass
        return 'start', time.time() - since

    def draw(s, lines):
        """Watches Unreal from outside. A house over the limit is stopped and flagged, Unreal started once more; the second stop ends the batch."""
        lst = os.path.join(s.run, 'list.txt')
        with open(lst, 'w') as f:
            f.write('\n'.join(lines) + '\n')
        s.log('LIST FROZEN %d lines, sha256 %s' % (len(lines), hashlib.sha256(open(lst, 'rb').read()).hexdigest()))
        until = s.deadline - PACK_TIME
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
                elif time.time() > until + 60:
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
        return s.count(lines)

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
            except Exception as e:  # noqa: BLE001 - the picture still goes out, without its label
                s.log('NO LABEL for %s: %r' % (k, e))

    def pack(s, name):
        """Labelled pictures as JPG plus logs, in one zip; the big PNG only where there is no label"""
        path = os.path.join(s.root, name)
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
            for d, _, fs in os.walk(s.run):
                for f in fs:
                    if not f.lower().endswith('.png') or not glob.glob(os.path.join(os.path.dirname(d), '*.jpg')):
                        z.write(os.path.join(d, f), os.path.relpath(os.path.join(d, f), s.run))
            if os.path.exists(os.path.join(s.models, 'build-report.json')):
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

    def send(s, path):
        """Copies the zip out; a stuck folder must not hold up the shutdown."""
        got = []
        t = threading.Thread(target=lambda: got.append(s.copy_out(path)), daemon=True)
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


def run(s):
    s.log('SESSION %s, deadline %s' % (s.stage, datetime.datetime.fromtimestamp(s.deadline).isoformat(timespec='seconds')))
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
    lines = light_lines(good) if s.stage == 's4' else good + ([good[-1] + '@45'] if s.stage == 's2' else [])
    result = s.draw(lines)
    s.label(result)
    with open(os.path.join(s.run, 'result.json'), 'w') as f:
        json.dump(dict(stage=s.stage, minutes=round((time.time() - s.t0) / 60, 1), houses=result), f, indent=1)
    s.send(s.pack('kit-session%s.zip' % s.stage[1]))
    s.log('SESSION %s ENDS' % s.stage[1])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('stage', choices=sorted(SESSION))
    ap.add_argument('--deadline', type=float, required=True)
    ap.add_argument('--root', default=os.path.dirname(HERE))
    a = ap.parse_args()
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
