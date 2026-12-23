"""Adds the 1854 colors to a finished table: which brick a house has, and outside blinds where no photo shows them.
python colors.py <houses.csv>      run after combine.py, so that no other house's typical sizes can move. A house's color depends on its id alone."""
import csv
import hashlib
import sys

SHADES = {'dark': 35, 'plain': 35, 'brown': 15, 'orange': 10, 'deep': 5}       # guide: shares in 100, all guesses
BY_GUIDE = {'51402073': 'dark', '51402071': 'plain', '51402091': 'plain', '51402467': 'plain', '51402469': 'plain'}
LIGHT_PAINT = {'51402595': 'white', '51399965': 'drab'}      # painted light in photos of 1900 and about 1874; undated paint
BLINDS_BY_GUIDE, NO_BLINDS, BLINDS = {'51402071', '51402091', '51402467'}, {'51402073'}, 80     # 51402073 was built in 1852-53
READ = {'two_sources', 'best_reading', 'one_source'}


def draw(hid, what):
    """0 to 100, fixed for ever by the id"""
    return 100 * int(hashlib.sha256(('%s|%s' % (hid, what)).encode()).hexdigest()[:12], 16) / 16 ** 12


def shade(r):
    if r['house_id'] in LIGHT_PAINT:
        return LIGHT_PAINT[r['house_id']], 'light paint in the ' + r['front_material_source'], 'guess'
    if r['front_material'] != 'red_brick':
        return '', '', ''
    hid = r['house_id']
    if hid in BY_GUIDE:
        return BY_GUIDE[hid], 'color guide', 'guess'
    twin = r.get('twin_of') or ''
    x = draw(r.get('row_with') or (min(hid, twin) if twin not in ('', 'none') else hid), 'shade')
    for name, part in SHADES.items():
        x -= part
        if x < 0:
            break
    return name, 'color guide, drawn by house number', 'guess'


def blinds(r):
    """Red brick houses of before 1850. A photo that shows blinds is followed floor by floor."""
    fl = ['f%d_shutters' % i for i in range(1, int(float(r['storeys'])) + 1)]
    if r['front_material'] != 'red_brick' or r['house_id'] in NO_BLINDS or any(r.get(f) == 'exterior' and r[f + '_grade'] in READ for f in fl):
        return
    on = r['house_id'] in BLINDS_BY_GUIDE or draw(r['house_id'], 'blinds') < BLINDS
    for f in fl:
        want = 'exterior' if on and f[:2] != 'f1' and r[f[:2] + '_win_type'] != 'none' else 'none'
        if r[f] == want:
            continue
        was = '; none in the ' + r[f + '_source'] if r[f + '_grade'] in READ else ''
        r[f], r[f + '_source'], r[f + '_grade'] = want, 'typical: color guide' + was, 'typical'


def main():
    path = sys.argv[1]
    with open(path, encoding='utf-8', newline='') as fh:
        rd = csv.DictReader(fh)
        rows, cols = list(rd), list(rd.fieldnames)
    if 'front_shade' in cols:
        raise SystemExit('this table already has its colors')
    at = cols.index('front_material_grade') + 1
    cols[at:at] = ['front_shade', 'front_shade_source', 'front_shade_grade']
    for r in rows:
        r['front_shade'], r['front_shade_source'], r['front_shade_grade'] = shade(r)
        blinds(r)
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, cols, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    print(len(rows), 'houses have their colors')


if __name__ == '__main__':
    main()
