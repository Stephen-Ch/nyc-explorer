"""Adds what the evidence of Dec 23 2026 changed: shutters of true width, some of them closed, and a rain pipe down the front.
python habits.py <houses.csv>      run after colors.py. The reasons and sources are in the Claude Doc "Why the 1854 houses look the way they do"."""
import csv
import sys

from colors import draw

CLOSED = 35      # in 100 shuttered windows. A guess: most are closed in a watercolor of Union Square of about 1845, most open in photos of 1874 to 1909


def pipe(r):
    """On the side away from the door, as in the drawing of 1844. A low roof behind a bracketed cornice is taken to drain to the back."""
    if r['cornice'] == 'brackets' or r.get('bow_out') or r['entry'] == 'none_this_front':
        return 'none', 'guess: a roof behind this kind of cornice drains to the back', 'guess'
    side = 'left' if float(r['door_x']) > float(r['width']) / 2 else 'right'
    return side, "typical: Hatfield, American House-Carpenter, New York 1844, p. 95; photo of Irving Place, 1909", 'typical'


def closed(r, f):
    if r.get(f + '_shutters') != 'exterior' or r.get(f + '_head_shape') not in (None, '', 'flat'):
        return ''
    n = len(r[f + '_win_x'].split(';'))
    return '+'.join(str(i) for i in range(1, n + 1) if draw(r['house_id'], '%s closed %d' % (f, i)) < CLOSED)


def main():
    path = sys.argv[1]
    with open(path, encoding='utf-8', newline='') as fh:
        rd = csv.DictReader(fh)
        rows, cols = list(rd), list(rd.fieldnames)
    if 'shutter_fit' in cols:
        raise SystemExit('this table already has these')
    cols += ['shutter_fit', 'rain_pipe', 'rain_pipe_source', 'rain_pipe_grade'] + ['f%d_closed' % i for i in range(1, 5)]
    for r in rows:
        r['shutter_fit'] = 'true'
        r['rain_pipe'], r['rain_pipe_source'], r['rain_pipe_grade'] = pipe(r)
        for i in range(1, 5):
            r['f%d_closed' % i] = closed(r, 'f%d' % i)
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, cols, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    n = sum(len(r['f%d_shutters' % i] == 'exterior' and r['f%d_win_x' % i].split(';') or []) for r in rows for i in range(1, 5))
    k = sum(len([q for q in r['f%d_closed' % i].split('+') if q]) for r in rows for i in range(1, 5))
    print(sum(r['rain_pipe'] != 'none' for r in rows), 'rain pipes;', k, 'of', n, 'shuttered windows closed')


if __name__ == '__main__':
    main()
