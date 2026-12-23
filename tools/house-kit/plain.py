"""Plain cornices where the photo shows one that is, or looks, later than 1854. The 1854 cornice of these houses is not known.
python plain.py <houses.csv>      run after combine.py and before colors.py, so that no other house's typical sizes can move. Copies of these fronts follow.
python plain.py <houses.csv> new  for tables of new copies: two more fronts, whose own cornices were guessed from later ones, are not copied either"""
import csv
import sys

LATER = {'none-116e17': 'replaced in the late 1800s (LP-1976)', '51402055': 'looks later than 1854 in the 1940 tax photo', '51402047': 'looks later than 1854 in the 1940 tax photo',
         '51402943': 'looks later than 1854 in the 1940 tax photo', '51402945': 'looks later than 1854 in the 1940 tax photo'}
TALL, OUT = .75, .4       # middle of the plain cornices measured from photos, 25 to 31 Irving Place counted once; how far the kit's plain cornices stand out
WHY = 'guess: plain cornice, the 1854 one is not known; the one seen '
COPIES = {'51400309': 'guessed from 108 East 17th Street, whose cornice is later work', '51402073': 'guessed from 108 and 110 East 17th Street; the first one was replaced in 1917 (LP-1976)'}     # only houses that copy these fronts
ENDS = ('', '_low', '_high', '_source', '_grade', '_proof')


def plain(r, why):
    for f in ('cornice_dentils', 'cornice_simplified', 'cornice_bracket_x'):
        if f == 'cornice_simplified' and r.get(f):
            gone = {'simplified: ' + t for t in r[f].split(' + ')}
            r['simplified'] = ';'.join(t for t in r['simplified'].split(';') if t not in gone)
        for e in ENDS:
            if f + e in r:
                r[f + e] = ''
    for f, x in (('cornice', 'simple'), ('cornice_bottom', '%g' % round(float(r['height_cornice']) - TALL, 4)), ('cornice_projection', '%g' % OUT), ('cornice_brackets', '0')):
        for e, t in zip(ENDS, (x, '', '', why, 'guess', '')):
            if f + e in r:
                r[f + e] = t
    miss = r['level_missing'].split(';') if r['level_missing'] else []
    if 'cornice' not in miss:                    # same order as in combine.py: storeys, bays, height_cornice, cornice, ...
        at = sum(f in miss for f in ('storeys', 'bays', 'height_cornice'))
        r['level_missing'] = ';'.join(miss[:at] + ['cornice'] + miss[at:])
    if r['level'] == 'A':
        r['level'] = 'B'


def main():
    path = sys.argv[1]
    with open(path, encoding='utf-8', newline='') as fh:
        rd = csv.DictReader(fh)
        rows, cols = list(rd), list(rd.fieldnames)
    done = []
    for r in rows:
        front = r['house_id'] if r['house_id'] in LATER else r['cornice_source'].replace('typical: from ', '')
        why = LATER.get(front) or (len(sys.argv) > 2 and COPIES.get(front))
        if why:
            plain(r, WHY + why + ('' if front == r['house_id'] else '; front copied from ' + front))
            done.append(r['house_id'])
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, cols, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    print(len(done), 'houses have a plain cornice:', ', '.join(done))


if __name__ == '__main__':
    main()
