"""One list of fingerprints for everything a session and its check rest on. Checked before each rental and before each picture check.
python freeze.py make|check [folder with the free pictures]"""
import csv
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
LIST = os.path.join(HERE, 'frozen-250.txt')
FILES = '''ids-250.txt houses-250.csv ties-250.json houses-s5.csv houses-s6.csv light-patches-2.json surfaces.json
house.py grime.py build.py geo.py table.py checks.py street.py view.py labels.py idcheck.py calibrate.py light2.py go.py go.ps1 unreal/batch.py'''.split()


def sha(b):
    return hashlib.sha256(b).hexdigest()


def text(path):
    return open(path, 'rb').read().replace(b'\r\n', b'\n')


def lines(pictures):
    out = [(sha(text(os.path.join(HERE, f))), f) for f in FILES]
    tex = sorted(os.listdir(os.path.join(HERE, 'tex')))
    out.append((sha(b''.join(sha(open(os.path.join(HERE, 'tex', f), 'rb').read()).encode() for f in tex)), 'all %d surface pictures' % len(tex)))
    ids = [r['house_id'] for r in csv.DictReader(open(os.path.join(HERE, 'houses-250.csv'), encoding='utf-8'))]
    for f in ('free.png', 'expected.json'):
        out.append((sha(b''.join(sha(open(os.path.join(pictures, i, f), 'rb').read()).encode() for i in ids)), 'all %d %s' % (len(ids), f)))
    return ['%s  %s' % q for q in out]


def main():
    new = lines(sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'new'))
    if sys.argv[1] == 'make':
        open(LIST, 'w', newline='\n').write('\n'.join(new) + '\n')
        print('frozen', len(new), 'lines, list', sha('\n'.join(new).encode()))
        return
    old = open(LIST).read().split('\n')[:-1]
    bad = [q for q in set(old) ^ set(new)]
    print('SAME, %d lines' % len(new) if not bad else 'CHANGED: ' + ', '.join(sorted({q.split('  ')[1] for q in bad})))
    sys.exit(bool(bad))


if __name__ == '__main__':
    main()
