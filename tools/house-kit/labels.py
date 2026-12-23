"""Labels: what each picture shows, for which year, on what evidence, and what is not proven. All of it comes from the table.
python labels.py <houses.csv> <out folder> [picture name, such as free.png] [house_id ...]   writes <id>/label.json and <id>/label.jpg
python labels.py --check <houses.csv> <out folder>                                          reads the labels back against the table (P7)"""
import csv
import json
import os
import re
import sys
import textwrap

START = {'A': 'Rebuilt from a later photo and records of this house', 'B': 'Partly known; the rest is typical of the period', 'C': 'Typical of the period, not a record of this house'}
READ = ('two_sources', 'best_reading', 'one_source')
# words found in a source, and how the label dates it
DATES = [(r'1940 (tax )?photo|tax1940|photo_1940', 'photo of 1939-41'), (r'1909', 'photo of 1909'), (r'1898', 'photo of 1898'), (r'LP-1976|LPC', 'report of 1998'), (r'1854 map', 'map of 1852-54'), (r'5zhs-2jue|64uk-42ks|city footprint', 'city records of the 2020s')]
PARTS = {'width': ['width'], 'height': ['height_cornice'], 'number of storeys': ['storeys'], 'front material': ['front_material'], 'doorway': ['door_surround'], 'door': ['door_leaf'], 'light above the door': ['door_transom'], 'steps': ['entry'],
         'step railings': ['stoop_rail'], 'cornice': ['cornice'], 'fence': ['fence'], 'chimney': ['chimneys'], 'window ironwork': ['f1_ironwork'], 'window places': '_sill _head _win_x', 'window kinds and panes': '_win_type _panes', 'window lintels': '_lintel'}


def label(r, simplified=()):
    used = ' | '.join(r[c] for c in r if c.endswith('_source') and r[c] and r.get(c[:-7] + '_grade') in READ)
    when = [name for pat, name in DATES if re.search(pat, used)]
    simple = sorted({s.replace('simplified: ', '') for s in list(simplified) + [q for q in r['simplified'].split(';') if q]})
    return dict(house_id=r['house_id'], address=r.get('address_now') or 'house %s on the 1854 map' % r['house_id'], year=int(float(r['target_year'])), level=r['level'], start=START[r['level']],
                evidence=when, not_proven=r['not_proven'].split(';'), simplified=simple, draft=r['level'] == 'C',
                test='Test house for 1855, not part of the 1854 set' if r['target_year'] != '1854' else '')


def lines(l):
    out = ['%s, shown as in %d%s' % (l['address'], l['year'], '  (draft)' if l['draft'] else ''), l['start'] + '.', 'Evidence: %s.' % ', '.join(l['evidence'])]
    out.append('Not proven for %d: %s.' % (l['year'], ', '.join(l['not_proven'])))
    if l['simplified']:
        out.append('Simplified: %s.' % '; '.join(l['simplified']))
    if l['test']:
        out.append(l['test'] + '.')
    out.append('The houses beside it and the street are stand-ins.')
    return out


def draw(pic, l, to):
    from PIL import Image, ImageDraw, ImageFont
    im = Image.open(pic).convert('RGB')
    w = im.width
    size = round(w / 60)
    face = '/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf' if os.name != 'nt' else r'C:\Windows\Fonts\arial%s.ttf'
    big, small = (ImageFont.truetype(face % b, s) for b, s in (('-Bold' if os.name != 'nt' else 'bd', round(size * 1.25)), ('', size)))
    rows = []
    for i, t in enumerate(lines(l)):
        rows += [(q, big if i == 0 else small) for q in textwrap.wrap(t, 96 if i else 70)]
    out = Image.new('RGB', (w, im.height + round(size * 1.6 * (len(rows) + 1.2))), (250, 248, 243))
    out.paste(im, (0, 0))
    d, y = ImageDraw.Draw(out), im.height + size * .8
    for t, f in rows:
        d.text((size, y), t, font=f, fill=(35, 33, 30))
        y += size * 1.6
    out.save(to, quality=90)


def check(table, out):
    """Recounts everything from the table's own grade and proof columns, not from the label code."""
    bad, n = [], 0
    for r in csv.DictReader(open(table, encoding='utf-8')):
        p = os.path.join(out, r['house_id'], 'label.json')
        if not os.path.exists(p):
            continue
        n += 1
        l = json.load(open(p))
        say = lambda t: bad.append('%s: %s' % (r['house_id'], t))
        fl = ['f%d' % i for i in range(1, int(float(r['storeys'])) + 1)]
        read = lambda f: r.get(f + '_grade') in READ
        must = ['storeys', 'bays', 'height_cornice', 'cornice', 'entry'] + ([] if r['entry'] == 'none_this_front' else ['door_bay', 'door_x', 'door_surround', 'door_transom', 'stoop_rail']) + [f + s for f in fl for s in ('_win_type', '_panes', '_lintel', '_sill', '_head')]
        want = 'A' if all(map(read, must)) else 'B' if read('storeys') and read('bays') else 'C'
        if l['level'] != want or l['start'] != START[want]:
            say('level %s, the table gives %s' % (l['level'], want))
        gone = set()
        for name, fs in PARTS.items():
            fs = [f + s for f in fl for s in fs.split()] if isinstance(fs, str) else fs
            if len(fs) == 1 and r.get(fs[0]) in ('', None, 'none', '0', 'none_this_front'):
                continue
            if any(r.get(f + '_proof') != 'y' for f in fs):
                gone.add(name)
        if gone != set(l['not_proven']):
            say('not proven differs: %s' % sorted(gone ^ set(l['not_proven'])))
        if l['year'] != int(float(r['target_year'])):
            say('year')
        if not l['evidence'] and want != 'C':
            say('no evidence date')
        info = json.load(open(os.path.join(out, r['house_id'], 'expected.json')))
        miss = {s.replace('simplified: ', '') for s in info['simplified']} - set(l['simplified'])
        if miss:
            say('simplified parts left out: %s' % sorted(miss))
        if any(re.search(r'as it (was|looked)', t) for t in lines(l)):
            say('claims more than it knows')
    print('P7 labels read back: %d, wrong: %d' % (n, len({b.split(':')[0] for b in bad})), *bad, sep='\n')
    return not bad and n


def main():
    a = sys.argv[1:]
    if a[0] == '--check':
        sys.exit(0 if check(*a[1:3]) else 1)
    table, out = a[:2]
    pic = a[2] if len(a) > 2 else 'free.png'
    for r in csv.DictReader(open(table, encoding='utf-8')):
        d = os.path.join(out, r['house_id'])
        if a[3:] and r['house_id'] not in a[3:] or not os.path.exists(d + '/expected.json'):
            continue
        l = label(r, json.load(open(d + '/expected.json'))['simplified'])
        json.dump(l, open(d + '/label.json', 'w'), indent=1)
        if os.path.exists(os.path.join(d, pic)):
            draw(os.path.join(d, pic), l, os.path.join(d, 'label.jpg'))


if __name__ == '__main__':
    main()
