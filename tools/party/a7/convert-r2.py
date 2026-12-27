"""Plan NYE-1 amendment A7 (round 2, Dec 22): convert BOX-2 round-2 approved corner stories (box2r2-passes.json, Stephen "approve corner stories" 11:46Z) to party groups.
Tags = each place's proposed_tags.
Usage: python3 -I convert.py <box2-passes.json> <out box2-add.json>
Only changes to approved text: the edits in TEXT_EDITS (Stephen's yes in A7), address tidy (ADDRESS), source label.
"""
import json, sys, hashlib, datetime

EXPECT_MD5 = 'c416c4bf66a3b0193f18034045e64d7d'
TAGS = None  # from proposed_tags
TEXT_EDITS = set()
MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']


def address(a):
    a = a.replace('Ninth Street', '9th Street')
    if a.startswith('Park Avenue South'):
        a = a.replace('Park Avenue South', 'Park Avenue South (then Fourth Avenue)', 1)
    return a


def label(iso):
    d = datetime.date.fromisoformat(iso)
    paper = 'The New-York Times' if d.year < 1896 else 'The New York Times'
    return f'{paper}, {d.day} {MONTHS[d.month - 1]} {d.year}'


raw = open(sys.argv[1], 'rb').read()
if hashlib.md5(raw).hexdigest() != EXPECT_MD5:
    sys.exit('input md5 changed')
places = json.loads(raw)['places']
TAGS = {p['id']: p['proposed_tags'] for p in places}
used = set()
out = {'note': 'Plan NYE-1 A7 round 2: BOX-2 round-2 corner stories, made by tools/party/a7/convert-r2.py.', 'groups': []}
for p in places:
    stories = []
    for s in p['stories']:
        text = s['text']
        for (pid, old, new) in TEXT_EDITS:
            if pid == p['id']:
                assert text and text.count(old) == 1, (pid, old)
                text = text.replace(old, new)
                used.add(pid)
        assert s['source'].startswith('The New York Times, ') and s['source'][-10:] == s['issue_date']
        lab = label(s['issue_date'])
        stories.append({'id': 'B2-' + s['box2_case'], 'hook': s['hook'], 'text': text, 'source': lab, 'link': s['link'],
                        'source_label': lab, 'link_label': 'See the issue (Internet Archive)'})
    out['groups'].append({'era': p['era'], 'id': p['id'], 'name': p['name'], 'lat': p['lat'], 'lng': p['lng'], 'approx': False,
                          'interests': TAGS[p['id']], 'address': address(p['address']), 'stories': stories})
assert used == {e[0] for e in TEXT_EDITS}
json.dump(out, open(sys.argv[2], 'w'), indent=1, ensure_ascii=False)
open(sys.argv[2], 'a').write('\n')
print('groups', len(out['groups']), 'stories', sum(len(g['stories']) for g in out['groups']))
