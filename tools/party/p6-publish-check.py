"""Plan NYE-1 proof P6: publication check of the built site folder before upload.
Usage: python3 -I p6-publish-check.py <work dir>   (exit 1 on any failure)"""
import json, os, re, sys, hashlib
from urllib.parse import urlparse

work = sys.argv[1]
site = os.path.join(work, 'site')
EXPECTED = {
    'index.html', '404.html', 'credits.html', '_headers', 'party.css',
    'js/party-home.js', 'js/walk-core.js', 'js/stories.js',
    'js/street-norm.js', 'js/lookup.js', 'js/party-route.js', 'js/party-walk.js',
    'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/LICENSE.txt',
    'vendor/leaflet/images/marker-icon.png', 'vendor/leaflet/images/marker-icon-2x.png',
    'vendor/leaflet/images/marker-shadow.png', 'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
    'content/stories.v1.json', 'content/stories.1852.v1.json', 'content/stories.1902.v1.json', 'content/walk-graph.v1.json',
    'content/corners.v1.json', 'content/addresses.v1.json', 'content/manhattan-outline.json',
}
HOSTS = ('loc.gov', 'archive.org', 'nyshistoricnewspapers.org', 'fultonhistory.com', 'hathitrust.org', 'nypl.org')
fails = []
found = set()
for root, _, files in os.walk(site):
    for f in files:
        found.add(os.path.relpath(os.path.join(root, f), site).replace(os.sep, '/'))
if found != EXPECTED:
    fails.append(f'file list: extra {sorted(found - EXPECTED)}, missing {sorted(EXPECTED - found)}')

BAD = [
    (r'\{\{|__[A-Z_]+__', 'placeholder'),
    (r'Bolton', 'Bolton'), (r'Lenape', 'Lenape'), (r'\bAREA(S|_HOOKS)\b', 'AREAS ids'),
    (r'\bnotes\b(?!\",\s*\"link\")', 'notes'),  # source titles like 'cabaret notes' allowed
    (r'hand-read', 'hand-read'), (r'hook_ok', 'hook_ok'),
    (r'[\w.+-]+@[\w-]+\.[\w.]+', 'email'),
    (r'docs\.google\.com|drive\.google\.com', 'Google Drive/Docs'),
    (r'(?i)\b(api[_-]?key|secret|password|token)\s*[:=]', 'key-like'),
    (r'(?i)try this route|suggested\.json|try-route|/js/walk\.js', 'suggested routes (amendment A1)'),
    (r'(?i)localStorage|sessionStorage|indexedDB|document\.cookie|history\.(push|replace)State|sendBeacon', 'storage/URL/send (amendment A1)'),
]
LONG = re.compile(r'[A-Za-z0-9+_\-]{32,}')  # random-looking: upper, lower and digits mixed (URLs removed first)
for rel in sorted(found & EXPECTED):
    if rel.endswith('.png'):
        continue
    text = open(os.path.join(site, rel), encoding='utf-8').read()
    is_vendor = rel.startswith('vendor/')
    for pat, label in BAD:
        for m in re.finditer(pat, text):
            snippet = text[max(0, m.start() - 30):m.end() + 30].replace('\n', ' ')
            if label == 'email' and is_vendor:
                continue  # judged by eye below
            fails.append(f'{rel}: {label}: ...{snippet}...')
    for m in LONG.finditer(re.sub(r'https?://\S+', ' ', text)):
        s = m.group(0)
        if not (re.search(r'[A-Z]', s) and re.search(r'[a-z]', s) and re.search(r'\d', s)):
            continue
        fails.append(f'{rel}: long string {s[:60]}')

KEYS_TOP = {'version', 'era', 'attribution', 'groups'}
KEYS_GROUP = {'id', 'name', 'lat', 'lng', 'approx', 'interests', 'stories'}
KEYS_STORY = {'id', 'hook', 'text', 'source', 'link'}
for rel in ['content/stories.v1.json', 'content/stories.1852.v1.json', 'content/stories.1902.v1.json']:
    d = json.load(open(os.path.join(site, rel), encoding='utf-8'))
    if set(d) - KEYS_TOP: fails.append(f'{rel}: top keys {set(d) - KEYS_TOP}')
    for g in d['groups']:
        if set(g) - KEYS_GROUP: fails.append(f'{rel} {g.get("id")}: group keys {set(g) - KEYS_GROUP}')
        for s in g['stories']:
            if set(s) - KEYS_STORY: fails.append(f'{rel} {s.get("id")}: story keys {set(s) - KEYS_STORY}')
            link = s.get('link')
            if link is None or link == '':
                continue
            u = urlparse(link)
            host = (u.hostname or '').lower()
            if u.scheme != 'https' or u.username or u.password or not any(host == h or host.endswith('.' + h) for h in HOSTS):
                fails.append(f'{rel} {s["id"]}: link not allowed: {link}')
            if re.search(r'(?i)token|key=|sig=|auth', u.query or ''):
                fails.append(f'{rel} {s["id"]}: link query looks private: {link}')
g = json.load(open(os.path.join(site, 'content/walk-graph.v1.json')))
if set(g) - {'version', 'attribution', 'nodes', 'edges', 'approaches'}: fails.append(f'graph keys {set(g)}')
for rel, keys, rowkey, rowlen in [('content/corners.v1.json', {'version', 'attribution', 'streets', 'corners'}, 'corners', None),
                                  ('content/addresses.v1.json', {'version', 'attribution', 'streets', 'rows'}, 'rows', None)]:
    d = json.load(open(os.path.join(site, rel)))
    if set(d) != keys: fails.append(f'{rel}: keys {set(d)}')
    for st in d['streets']:
        if not (isinstance(st, list) and len(st) == 4 and all(isinstance(x, str) for x in st)): fails.append(f'{rel}: odd street {st}'); break
o = json.load(open(os.path.join(site, 'content/manhattan-outline.json')))
if o.get('type') != 'Feature' or (o.get('geometry') or {}).get('type') != 'MultiPolygon': fails.append('outline: not a MultiPolygon feature')

zsha = hashlib.sha256(open(os.path.join(work, 'site.zip'), 'rb').read()).hexdigest()
print(f'files {len(found)}; zip sha256 {zsha}')
print('\n'.join(fails) if fails else 'no findings')
print('FAIL' if fails else 'PASS')
sys.exit(1 if fails else 0)
