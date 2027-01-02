"""Packs the kit for Vagon's Files page, so that a session starts without GitHub: python offline.py out-folder
Out: house-kit.zip, start-square.cmd, start-houses.cmd. Only files on the kit's own list go in, each checked."""
import hashlib
import os
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
KIT = os.path.join(os.path.dirname(HERE), 'house-kit')
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
text = open(KIT + '/manifest.txt', 'rb').read()
want = hashlib.sha256(text).hexdigest()
with zipfile.ZipFile(out + '/house-kit.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(KIT + '/manifest.txt', 'manifest.txt')
    for line in text.decode().splitlines():
        h, f = line.split('  ', 1)
        if hashlib.sha256(open(KIT + '/' + f, 'rb').read()).hexdigest() != h:
            sys.exit('changed since it was listed: ' + f)
        z.write(KIT + '/' + f, f)
for n in ('start-square.cmd', 'start-houses.cmd'):
    if want not in open(HERE + '/' + n).read():
        sys.exit(n + ' waits for another kit')
    shutil.copyfile(HERE + '/' + n, out + '/' + n)
print('KIT', text.count(b'\n'), 'files, list', want[:10], os.path.getsize(out + '/house-kit.zip'), 'bytes')
