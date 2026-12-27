#!/usr/bin/env python3
"""P1b: check a packed folder or zip against (1) the sha256 list made from the approved build and (2) the TESTED worker.
usage: verify-pack.py PACK_FOLDER_OR_ZIP SITE_FILES_LIST|- FINGERPRINTS|- TESTED_WORKER
SITE_FILES_LIST: '<sha256>  <path>' lines made by sha256sum in the build folder ('-' for upload A: no map files).
TESTED_WORKER: the _worker.js that test-wall.mjs passed (synthetic keys); the real one must equal it with only the key line changed."""
import sys,re,json,hashlib,zipfile,pathlib
def need(c,m):
    if not c: sys.exit('STOP: '+m)
src,lst,fps,tested=sys.argv[1:5]
fps=[] if fps=='-' else fps.split(',')
need((lst=='-' and fps==[]) or (lst!='-' and len(fps)==2 and len(set(fps))==2 and all(re.fullmatch('[0-9a-f]{64}',f) for f in fps)),'A = no list and no keys; B = list and exactly two different keys')
want={}
if lst!='-':
    for l in open(lst):
        if l.strip():
            h,p=l.split(None,1);p=p.strip().lstrip('*');p=p[2:] if p.startswith('./') else p
            need(p not in want,'repeated path in the list: '+p);want[p]=h
want.pop('_headers',None)
if lst=='-': want={'index.html':hashlib.sha256(b'closed').hexdigest()}
got={}
if src.endswith('.zip'):
    z=zipfile.ZipFile(src)
    for i in z.infolist():
        n=i.filename
        need(not n.startswith('/') and '\\' not in n and not any(x in('','.','..') for x in n.rstrip('/').split('/')),'odd zip path '+n)
        need((i.external_attr>>16)&0o170000!=0o120000,'link in zip '+n)
        if i.is_dir(): continue
        need(n not in got,'repeated zip entry '+n);got[n]=hashlib.sha256(z.read(n)).hexdigest()
    gw=z.read('_worker.js').decode() if '_worker.js' in got else None
else:
    root=pathlib.Path(src)
    for f in root.rglob('*'):
        need(not f.is_symlink(),'link '+str(f))
        if f.is_file(): got[str(f.relative_to(root))]=hashlib.sha256(f.read_bytes()).hexdigest()
    gw=(root/'_worker.js').read_text() if (root/'_worker.js').exists() else None
need(gw is not None and got.pop('_worker.js',None),'no _worker.js at the top')
low=[k.lower() for k in got];need(len(low)==len(set(low)),'names that differ only by case')
extra=sorted(set(got)-set(want));missing=sorted(set(want)-set(got));diff=sorted(p for p in want if p in got and got[p]!=want[p])
need(not(extra or missing or diff),f'extra {extra[:5]} missing {missing[:5]} changed {diff[:5]}')
t=open(tested).read();line=re.compile(r'^const KEY_PRINTS = \[[^\]\n]*\];',re.M)
need(len(line.findall(t))==1 and len(line.findall(gw))==1,'one key line in each worker')
exp=line.sub(lambda m:'const KEY_PRINTS = '+json.dumps(fps)+';',t)
need(exp==gw,'worker differs from the tested one beyond the key line')
print(f'PASS {len(got)} files match; worker = tested worker + keys; worker sha256 {hashlib.sha256(gw.encode()).hexdigest()}')
