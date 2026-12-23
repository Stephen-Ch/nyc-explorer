"""Houses known from maps alone: each takes the whole front of one house of the kit that was read from photos.
python copies.py --out houses-250.csv --report copies-250.txt --from houses-first.csv,houses-second.csv,... facts/facts-250.csv
A front suits when the floor count is the same, the width is close, and a named front material is the same. Copies are never copied. Run plain.py and colors.py after it."""
import argparse
import csv
from collections import Counter, OrderedDict

import checks
import combine
import plain
from combine import READ, Bad
from table import LISTS, NUMBER

WEAK = {'51399965', '51402579'}           # fewest parts read from a photo
NARROW, WIDE = .88, 1.14                  # how much a front may be squeezed or stretched
NEAR = .5                                 # metres: fronts this close in height count as equal
FAR = .8, 1.2                             # only when nothing closer fits


def lenders(paths):
    """Finished houses of the kit whose floors were read from a photo or report and that have a front door."""
    out = OrderedDict()
    for p in paths:
        for r in csv.DictReader(open(p, encoding='utf-8')):
            if r['level'] == 'C' or r['storeys_grade'] not in READ or r['entry'] == 'none_this_front' or r['house_id'] in WEAK:
                continue
            h = OrderedDict()
            for c in r:
                f = c[:-6] if c.endswith('_grade') else ''
                if f and f not in ('front_shade', 'rain_pipe') and r.get(f) not in ('', None):      # colors.py and habits.py give every house its own
                    v = r[f]
                    v = [float(x) for x in v.split(';')] if f in LISTS else float(v) if f in NUMBER and v != 'none' else v
                    h[f] = dict(v=v, lo='', hi='', src='', g=r[c], p=False)
            out[r['house_id']] = h
    return out


def suits(h, d, also='front_material', lo=NARROW, hi=WIDE):
    return all(f not in h or h[f]['v'] == d[f]['v'] for f in ('storeys', also)) and lo <= h['width']['v'] / d['width']['v'] <= hi


def dress(hid, h, lend, name):
    """Returns the finished house, or the reasons why this front does not fit."""
    new = combine.copy_front(h, lend[name], name)
    if 'front_material' not in h:
        new['front_material'] = dict(v=lend[name]['front_material']['v'], lo='', hi='', src='our 1854 map says brick or stone; the kind is a guess, from ' + name, g='typical', p=False)
    v = {f: q['v'] for f, q in new.items()}
    if name in plain.LATER or name in plain.COPIES:       # plain.py will change this cornice, so test the front as it will be
        v = {f: x for f, x in v.items() if f not in ('cornice_dentils', 'cornice_bracket_x')}
        v.update(cornice='simple', cornice_bottom=v['height_cornice'] - plain.TALL, cornice_projection=plain.OUT, cornice_brackets=0.)
    stop, _ = checks.table(v)
    gone = [f for f in combine.needed(new) if f not in new]
    return new, stop + ['missing ' + f for f in gone]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--report', required=True)
    ap.add_argument('--from', dest='kit', required=True)
    ap.add_argument('--roofs', help='landmarks file; a house that still stands takes one of the fronts nearest its real height')
    ap.add_argument('facts', nargs='+')
    a = ap.parse_args()
    lend, facts = lenders(a.kit.split(',')), combine.load(a.facts)
    rows, front, txt, used = [], {}, [], Counter()
    roof = {r['house_id']: float(r['roof']) for r in csv.DictReader(open(a.roofs, encoding='utf-8')) if r.get('roof')} if a.roofs else {}
    for hid, f in facts.items():
        if 'map_only' not in f:
            raise SystemExit('%s is not marked map_only' % hid)
        h, notes = combine.read_house(hid, f)
        fits = combine.pick(hid, '', [n for n in lend if suits(h, lend[n])])
        if not fits:                      # a report names a material that no front of this size has: another front, in the named material
            fits = combine.pick(hid, '', [n for n in lend if suits(h, lend[n], 'storeys')])
            notes.append('no %s front of this size: another one, drawn in that material' % h.get('front_material', {}).get('v'))
        if not fits:                      # very narrow or very wide: squeeze or stretch a little more
            fits = combine.pick(hid, '', [n for n in lend if suits(h, lend[n], 'storeys', *FAR)])
            notes[-1:] = ['squeezed or stretched more than usual']
        if hid in roof:                   # nearest its real height first
            off = {n: abs(lend[n]['height_cornice']['v'] - roof[hid]) for n in fits}
            fits = [n for n in fits if off[n] <= min(off.values()) + NEAR] + sorted((n for n in fits if off[n] > min(off.values()) + NEAR), key=off.get)
            names = [n for n in fits if off[n] <= min(off.values()) + NEAR]
        else:
            names = fits
        first = h['row_with']['v'] if 'row_with' in h else None
        if first:                         # built alike with the house before it: the same front, if it suits this house by itself
            if front.get(first) in names:
                names = [front[first]]
            else:
                notes.append('not drawn like its neighbour %s: that front does not suit this house' % first)
        for go in (names, fits):
            for n in go:
                new, stop = dress(hid, h, lend, n)
                if not stop:
                    break
                notes.append('front of %s does not fit: %s' % (n, '; '.join(stop)[:160]))
            else:
                continue
            break
        else:
            txt.append('NOT WRITTEN %s: no front of %d floors fits %.2f m' % (hid, h['storeys']['v'], h['width']['v']))
            continue
        if first and front.get(first) != n:
            del new['row_with']
        front[hid] = n
        used[n] += 1
        lv, miss = combine.level(new)
        simple = ['simplified: ' + t for t in new['cornice_simplified']['v'].split(' + ')] if 'cornice_simplified' in new else []
        rows.append(combine.as_row(hid, new, lv, miss, simple))
        txt.append('%s front of %s%s%s' % (hid, n, ', alike with ' + first if 'row_with' in new else '', ''.join('\n  ' + t for t in notes)))
    combine.save(a.out, rows)
    head = '%d houses written, %d not; %d fronts lent, most often %s' % (len(rows), sum(t.startswith('NOT') for t in txt), len(used), used.most_common(4))
    open(a.report, 'w').write('\n'.join([head] + txt) + '\n')
    print(head, *[t for t in txt if t.startswith('NOT')], sep='\n')


if __name__ == '__main__':
    main()
