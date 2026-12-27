#!/usr/bin/env python3
"""Party map wall (plans/nye-demo/wall/plan-draft3.md), copied from the Union Square demo's site/pack.py.
usage: pack.py OUT_FOLDER KEY_PRINTS|- [SITE_FOLDER]
KEY_PRINTS: one or more 64-hex fingerprints, comma separated. Without SITE_FOLDER (upload A) the output holds no map file at all."""
import sys,re,json,base64,hashlib,shutil,pathlib
out,fps=sys.argv[1:3];site=sys.argv[3] if len(sys.argv)>3 else None
fps=[] if fps=='-' else fps.split(',')
assert all(re.fullmatch('[0-9a-f]{64}',f) for f in fps) and len(set(fps))==len(fps)
assert bool(fps)==bool(site), 'files go only with fingerprints, as in the demo'
h=pathlib.Path(__file__).parent;out=pathlib.Path(out)
shutil.rmtree(out,ignore_errors=True)
party={}
if site:
    shutil.copytree(site,out)
    hd=(out/'_headers').read_text().splitlines()
    rules=[l for l in hd if l.strip() and not l.startswith(' ')]
    assert rules==['/*'], f'_headers must hold only the /* rule: {rules}'
    for l in hd[1:]:
        if l.strip():
            k,v=l.strip().split(':',1); party[k.strip().lower()]=v.strip()
    assert 'content-security-policy' in party
    csp=party['content-security-policy']
    party['content-security-policy']=csp.replace("script-src 'self' 'unsafe-inline'","script-src 'self'")   # ChatGPT r1: no inline scripts on map pages
    assert "'unsafe-inline'" not in party['content-security-policy'].split('script-src')[1].split(';')[0]
    for f in out.rglob('*.html'):
        assert '<script>' not in f.read_text() and not re.search(r'\son[a-z]+=',f.read_text()), f'inline script in {f}'
    (out/'_headers').unlink()
    for f in out.glob('*.zip'): f.unlink()
else:
    out.mkdir(parents=True); (out/'index.html').write_text('closed')
info=(h/'info.html').read_text();sw=(h/'switch.html').read_text()
hashes=set()
for t in [info,sw]:
    for m in re.finditer(r'<script>(.*?)</script>',t,re.S): hashes.add("'sha256-"+base64.b64encode(hashlib.sha256(m[1].encode()).digest()).decode()+"'")
w=(h/'worker.js').read_text()
for a,b in (('__KEY_PRINTS__',json.dumps(fps)),('__INFO__',json.dumps(info)),('__SWITCH__',json.dumps(sw)),('__PARTY__',json.dumps(party)),('__HASHES__',' '.join(sorted(hashes)))):
    assert w.count(a)==1,a; w=w.replace(a,b)
(out/'_worker.js').write_text(w)
fs=[f for f in out.rglob('*') if f.is_file()]
assert len(fs)<1000 and all(f.stat().st_size<25*2**20 for f in fs) and not any(f.name in('_routes.json','_headers','_redirects') for f in fs)
print(len(fs),'files; worker',hashlib.sha256(w.encode()).hexdigest()[:16])
