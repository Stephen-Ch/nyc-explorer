"""Plan NYE-1 amendment A7: convert BOX-2 approved corner stories to party groups.
Usage: python3 -I convert.py <box2-passes.json> <out box2-add.json>
Only changes to approved text: the edits in TEXT_EDITS (Stephen's yes in A7), address tidy (ADDRESS), source label.
"""
import json, sys, hashlib, datetime

EXPECT_MD5 = '4d410b5528fbfc0a53df915faa1a2772'
TAGS = {
    'corner-1852-4thave-10thst': ['arts-bohemia'],
    'corner-1852-3rdave-22ndst': ['politics-civic'],
    'corner-1852-broadway-9thst': ['arts-bohemia', 'commerce-industry'],
    'corner-1852-parkaves-23rdst': ['architecture', 'arts-bohemia'],
    'corner-1852-broadway-23rdst': ['politics-civic'],
    'corner-1852-5thave-23rdst': ['commerce-industry'],
    'corner-1902-6thave-21stst': ['african-american-history', 'charity-welfare'],
    'corner-1902-parkaves-23rdst': ['charity-welfare', 'architecture'],
    'corner-1902-lexingtonave-23rdst': ['architecture', 'commerce-industry'],
    'corner-1902-5thave-14thst': ['arts-bohemia'],
    'corner-1902-6thave-10thst': ['commerce-industry', 'food-drink'],
    'corner-1902-broadway-23rdst': ['architecture', 'politics-civic'],
    'corner-1902-universitypl-12thst': ['womens-history'],
    'corner-1902-parkaves-19thst': ['arts-bohemia'],
    'corner-1902-6thave-23rdst': ['charity-welfare'],
    'corner-1902-broadway-21stst': ['architecture', 'commerce-industry'],
    'corner-1902-6thave-15thst': ['politics-civic', 'commerce-industry'],
    'corner-1902-6thave-9thst': ['transit'],
    'corner-1902-parkaves-22ndst': ['religion', 'commerce-industry'],
}
TEXT_EDITS = {  # (place id, old, new): each must match exactly once
    ('corner-1902-parkaves-19thst', 'was completed yesterday afternoon', 'was completed on the afternoon of 22 July'),
    ('corner-1902-6thave-9thst', 'struck the city yesterday afternoon', 'struck the city on the afternoon of 14 July'),
}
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
assert set(TAGS) == {p['id'] for p in places}, 'tag table does not match places'
used = set()
out = {'note': 'Plan NYE-1 A7: BOX-2 corner stories for the party copy, made by tools/party/a7/convert.py.', 'groups': []}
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
