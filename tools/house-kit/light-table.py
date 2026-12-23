"""Writes houses-light.csv: the three houses of the light test, taken unchanged from the first and the union table and joined by column name."""
import csv
import os

HERE = os.path.dirname(os.path.abspath(__file__))
PICK = ['51402071', '51402077', '51402595']      # 104 East 17th (brick), 110 East 17th (brownstone), 32 Union Square East (white paint)
rows, columns = {}, []
for t in ('houses-first.csv', 'houses-union.csv'):
    for r in csv.DictReader(open(os.path.join(HERE, t), encoding='utf-8')):
        columns += [c for c in r if c not in columns]
        if r['house_id'] in PICK:
            rows[r['house_id']] = r
with open(os.path.join(HERE, 'houses-light.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, columns, restval='', lineterminator='\n')
    w.writeheader()
    w.writerows(rows[i] for i in PICK)
