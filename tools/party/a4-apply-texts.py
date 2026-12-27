"""NYE-1 amendment A4 (P7): write checked story texts into the party story JSONs in out/, before a2-enrich.
Usage: python3 -I a4-apply-texts.py <work dir> <passes.json>
  Keeps field names and order; only the "text" value of listed stories changes, and only where it was empty (null or "").
  Then diffs before/after: every changed story must be a passes.json id and its text must equal the pass byte for byte.
  Originals are kept in <work>/out-base-a4/ (never overwritten once made)."""
import json, os, shutil, sys

work, passes_file = sys.argv[1], sys.argv[2]
passes = json.load(open(passes_file, encoding='utf-8'))
want = {p['id']: p['text'] for p in passes['passes']}
if len(want) != len(passes['passes']):
    sys.exit('STOP: duplicate ids in passes')
base = os.path.join(work, 'out-base-a4')
os.makedirs(base, exist_ok=True)
write = lambda o: json.dumps(o, ensure_ascii=False, indent=2) + '\n'
seen, fails = set(), []
for era in ('1852', '1877', '1902'):
    f = os.path.join(work, 'out', f'stories.{era}.v1.json')
    b = os.path.join(base, f'stories.{era}.v1.json')
    if not os.path.exists(b):
        shutil.copyfile(f, b)
    raw = open(b, encoding='utf-8').read()
    d = json.loads(raw)
    if write(d) != raw:
        sys.exit(f'STOP: writer does not reproduce {b}')
    for g in d['groups']:
        for s in g['stories']:
            if s['id'] in want:
                if 'text' not in s:
                    fails.append(f'{s["id"]}: has no text key'); continue
                if s['text'] is not None and str(s['text']).strip():
                    fails.append(f'{s["id"]}: already has text'); continue
                s['text'] = want[s['id']]
                seen.add(s['id'])
    open(f, 'w', encoding='utf-8').write(write(d))
    # diff before/after
    before = {s['id']: s for g in json.loads(raw)['groups'] for s in g['stories']}
    after = {s['id']: s for g in d['groups'] for s in g['stories']}
    if list(before) != list(after):
        fails.append(f'{era}: story list changed')
    for k in before:
        if list(before[k]) != list(after[k]):
            fails.append(f'{k}: field order changed')
        for fld in before[k]:
            if fld != 'text' and before[k][fld] != after[k][fld]:
                fails.append(f'{k}: {fld} changed')
        if before[k].get('text') != after[k].get('text'):
            if k not in want or after[k]['text'] != want[k]:
                fails.append(f'{k}: text changed but not a pass, or differs')
missing = set(want) - seen
if missing:
    fails.append(f'pass ids not applied: {sorted(missing)}')
print(f'applied {len(seen)} of {len(want)} texts')
print('\n'.join(fails) if fails else 'no findings')
print('FAIL' if fails else 'PASS')
sys.exit(1 if fails else 0)
