# Plan 78: write or check the SHA-256 hashes of the frozen files (plan 78 section 6 S0).
# Usage: python freeze.py write   (S0 only, after the review)   |   python freeze.py check   (exit 0 = all unchanged)
import glob
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'runs', 's0-frozen-hashes.txt')
FROZEN = ['check.py', 'verify_level.py', 'diff.py', 'freeze.py', 'data/blocks-1854.json', 'data/blocks-1854-changed.json',
          'data/blocks-smoke.json', 'data/test-correct.gltf', 'data/test-correct-verify.json'] + \
         sorted(os.path.relpath(p, HERE).replace(os.sep, '/') for p in glob.glob(os.path.join(HERE, 'data', 'wrong', '*.gltf')))


def sha(rel):
    with open(os.path.join(HERE, rel), 'rb') as f:
        return hashlib.sha256(f.read().replace(b'\r\n', b'\n')).hexdigest()


if sys.argv[1:] == ['write']:
    with open(OUT, 'w', newline='\n') as f:
        for rel in FROZEN:
            f.write('%s  %s\n' % (sha(rel), rel))
    print('wrote %s (%d files)' % (OUT, len(FROZEN)))
elif sys.argv[1:] == ['check']:
    bad = 0
    with open(OUT) as f:
        for line in f:
            h, rel = line.strip().split('  ', 1)
            now = sha(rel) if os.path.exists(os.path.join(HERE, rel)) else 'missing'
            if now != h:
                bad += 1
                print('CHANGED: %s' % rel)
    print('all %s frozen files unchanged' % len(FROZEN) if not bad else '%d frozen files changed' % bad)
    sys.exit(1 if bad else 0)
else:
    print(__doc__ if __doc__ else 'usage: python freeze.py write|check')
    sys.exit(2)
