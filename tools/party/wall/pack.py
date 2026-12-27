#!/usr/bin/env python3
"""Party map wall (plans/nye-demo/wall/plan-draft3.md), copied from the Union Square demo's site/pack.py.
usage: pack.py NAME KEY_PRINTS|- [SITE_FOLDER]   (output: /home/user/party-work/packs/NAME, which must not exist yet)
KEY_PRINTS: upload B = exactly two 64-hex fingerprints, comma separated; upload A = '-'. Without SITE_FOLDER (upload A) the output holds no map file at all."""
import sys,re,json,base64,hashlib,shutil,pathlib
def need(c,m):
    if not c: sys.exit('STOP: '+m)
name,fps=sys.argv[1:3];site=sys.argv[3] if len(sys.argv)>3 else None
fps=[] if fps=='-' else fps.split(',')
need(all(re.fullmatch('[0-9a-f]{64}',f) for f in fps),'fingerprints must be 64 lowercase hex')
need(len(fps)==len(set(fps)),'two different fingerprints')
need((not site and len(fps)==0) or (site and len(fps)==2),'upload A = no fingerprints and no files; upload B = exactly two fingerprints and the site')
need(re.fullmatch('[a-z0-9-]{1,40}',name),'output name: letters, digits, dashes')
ROOT=pathlib.Path('/home/user/party-work/packs');ROOT.mkdir(parents=True,exist_ok=True)
out=ROOT/name;need(not out.exists(),f'{out} exists: pick a new name (nothing is deleted)')
if site:
    raw=pathlib.Path(site);need(not raw.is_symlink() and not ROOT.is_symlink(),'site folder and pack folder must not be links')
    s=raw.resolve();need(s.is_dir(),'site folder')
    need(ROOT.resolve() not in s.parents and s!=ROOT.resolve() and s not in ROOT.resolve().parents,'site folder must not overlap the pack folder')
    need(not any(f.is_symlink() for f in s.rglob('*')),'no links in the site')
h=pathlib.Path(__file__).parent
party={}
if site:
    shutil.copytree(s,out)
    hd=(out/'_headers').read_text().splitlines()
    rules=[l for l in hd if l.strip() and not l.startswith(' ')]
    need(rules==['/*'], f'_headers must hold only the /* rule: {rules}')
    for l in hd[1:]:
        if l.strip():
            k,v=l.strip().split(':',1); party[k.strip().lower()]=v.strip()
    need('content-security-policy' in party,'CSP')
    csp=party['content-security-policy']
    party['content-security-policy']=csp.replace("script-src 'self' 'unsafe-inline'","script-src 'self'")   # ChatGPT r1: no inline scripts on map pages
    need("'unsafe-inline'" not in party['content-security-policy'].split('script-src')[1].split(';')[0],'strict script rule')
    for f in out.rglob('*.html'):
        need('<script>' not in f.read_text() and not re.search(r'\son[a-z]+=',f.read_text()), f'inline script in {f}')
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
    need(w.count(a)==1,a); w=w.replace(a,b)
(out/'_worker.js').write_text(w)
fs=[f for f in out.rglob('*') if f.is_file()]
need(len(fs)<1000 and all(f.stat().st_size<25*2**20 for f in fs),'Cloudflare limits')
need(not any(f.name.lower() in('_routes.json','_headers','_redirects') or f.suffix=='.map' for f in fs),'no control or map files')
need([f.name for f in fs].count('_worker.js')==1 and (out/'_worker.js').exists(),'one worker, at the top')
low=[str(f.relative_to(out)).lower() for f in fs];need(len(low)==len(set(low)),'no names that differ only by case')
if not site: need(sorted(f.name for f in fs)==['_worker.js','index.html'],'upload A holds only the worker and a placeholder')
print(len(fs),'files; worker',hashlib.sha256(w.encode()).hexdigest()[:16])
