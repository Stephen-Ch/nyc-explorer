#!/usr/bin/env python3
"""P1b: check a packed folder (or its zip) against the sha256 list made from the approved build.
usage: verify-pack.py PACK_FOLDER_OR_ZIP SITE_FILES_LIST   (list lines: '<sha256>  <path>', as made by sha256sum in the build folder)"""
import sys,hashlib,zipfile,pathlib
src,lst=sys.argv[1:3]
want={}
for l in open(lst):
    if l.strip():
        h,p=l.split(None,1);p=p.strip().lstrip('./').lstrip('*')
        want[p]=h
want.pop('_headers',None)
got={}
if src.endswith('.zip'):
    z=zipfile.ZipFile(src);names=[i.filename for i in z.infolist() if not i.is_dir()]
    if len(names)!=len(set(names)): sys.exit('STOP: repeated names in the zip')
    for n in names: got[n]=hashlib.sha256(z.read(n)).hexdigest()
else:
    root=pathlib.Path(src)
    for f in root.rglob('*'):
        if f.is_file(): got[str(f.relative_to(root))]=hashlib.sha256(f.read_bytes()).hexdigest()
w=got.pop('_worker.js',None)
if not w: sys.exit('STOP: no _worker.js at the top')
extra=sorted(set(got)-set(want));missing=sorted(set(want)-set(got));diff=sorted(p for p in want if p in got and got[p]!=want[p])
if extra or missing or diff: sys.exit(f'STOP: extra {extra[:5]} missing {missing[:5]} changed {diff[:5]}')
print(f'PASS {len(got)} files match the build list; worker sha256 {w}')
