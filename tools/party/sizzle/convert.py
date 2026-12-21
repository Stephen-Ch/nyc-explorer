"""Party copy: add approved sizzle stories to existing pins.
Usage: python3 -I convert.py <sizzle passes json> <expected md5> <out json>
Output: {"stories": [{"era", "place_id", "story": {party story fields}}]}. Text is kept exactly as approved.
"""
import json, sys, hashlib, datetime

MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']


def label(source, iso):
    d = datetime.date.fromisoformat(iso)
    assert source.startswith('The New York Times, ') and source.endswith(iso), source
    paper = 'The New-York Times' if d.year < 1896 else 'The New York Times'
    return f'{paper}, {d.day} {MONTHS[d.month - 1]} {d.year}'


src, md5, out = sys.argv[1:4]
raw = open(src, 'rb').read()
if hashlib.md5(raw).hexdigest() != md5:
    sys.exit('input md5 changed')
d = json.loads(raw)
assert d['status'].startswith('APPROVED'), d['status']
res = []
for e in d['stories']:
    if e.get('hold'):
        continue
    s = e['story']
    lab = label(s['source'], s['issue_date'])
    res.append({'era': e['era'], 'place_id': e['place_id'],
                'story': {'id': 'SZ-' + s['sizzle_case'], 'hook': s['hook'], 'text': s['text'], 'source': lab, 'link': s['link'],
                          'source_label': lab, 'link_label': 'See the issue (Internet Archive)'}})
prev = []
try:
    prev = json.load(open(out))['stories']
except FileNotFoundError:
    pass
ids = {x['story']['id'] for x in prev}
res = prev + [x for x in res if x['story']['id'] not in ids]
json.dump({'note': 'Party copy: approved sizzle stories added to existing pins (tools/party/sizzle/convert.py).', 'stories': res},
          open(out, 'w'), indent=1, ensure_ascii=False)
open(out, 'a').write('\n')
print('stories', len(res))
