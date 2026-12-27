"""Plan NYE-1 amendment A2, stage 2: deletion-only check of short hooks.
Usage: python3 -I a2-hook-check.py <stories dir with stories.<era>.v1.json> <short-hooks.json>
Rules (plan A2 draft 4, S2a):
 - lowercased words, punctuation stripped, form an in-order subsequence of the cleared hook;
   one substitution allowed: a run of words equal to the group (place) name may become "here";
 - only trailing punctuation (to a full stop) and the first letter's case may change otherwise:
   checked by comparing the short hook with the kept words re-joined from the cleared hook's own tokens;
 - must keep, if present: not no never without about nearly some only first said reported according
   alleged; every number; the paper name(s) named in the hook; every capitalised word of the first
   clause; every date (day month year / month year / year) as a whole unit;
 - at most 25 words.
Exit 1 on any breach; prints one line per short hook."""
import json, re, sys, os

MUST = {'not', 'no', 'never', 'without', 'about', 'nearly', 'some', 'only', 'first', 'said', 'reported',
        'according', 'alleged'}
MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December'
DATE = re.compile(rf'\b(?:\d{{1,2}} (?:{MONTHS}) \d{{4}}|(?:{MONTHS}) \d{{1,2}}, \d{{4}}|(?:{MONTHS}) \d{{4}}|\d{{4}})\b')
PAPERS = re.compile(r'\b(?:the )?(?:New[- ]York (?:Daily )?Tribune|New York Herald|Herald|Tribune|The Sun|Sun|Evening World|'
                    r'New York Times|Times|New York Age|Journal|Evening Journal|Dispatch|Harper\'s Weekly|Harper\'s)\b')


def words(s):
    return [w for w in re.sub(r"[^\w'$.-]+", ' ', s).split() if re.search(r'\w', w)]


def norm(w):
    return re.sub(r"[^\w'$-]", '', w.lower()).strip("'").rstrip('.')


def subseq(short, full, place):
    """True if short (normalised list) is an in-order subsequence of full, allowing the place name run -> 'here'."""
    i = 0
    j = 0
    while i < len(short):
        if j >= len(full):
            return False
        if short[i] == full[j]:
            i += 1; j += 1; continue
        if short[i] == 'here' and place and full[j:j + len(place)] == place:
            i += 1; j += len(place); continue
        j += 1
    return True


def check(hook, short, place_name):
    errs = []
    fw = [norm(w) for w in words(hook)]
    sw = [norm(w) for w in words(short)]
    place = [norm(w) for w in words(place_name)]
    pl2 = place[1:] if place and place[0] == 'the' else place
    if not (subseq(sw, fw, place) or subseq(sw, fw, pl2)):
        errs.append('not deletion-only')
    if len(words(short)) > 25:
        errs.append(f'{len(words(short))} words')
    fs, ss = set(fw), set(sw)
    for m in MUST & fs:
        if fw.count(m) > sw.count(m):
            errs.append(f'dropped "{m}"')
    for n in re.findall(r'\$?\d[\d,.]*', hook):
        if n.rstrip('.,') not in short:
            errs.append(f'dropped number {n}')
    for d in DATE.findall(hook):
        if d not in short:
            errs.append(f'date not kept whole: {d}')
    for pm in PAPERS.findall(hook):
        if pm.replace('the ', '').lower() not in short.lower():
            errs.append(f'dropped paper {pm}')
    first_clause = re.split(r'[,;:]', hook, 1)[0]
    for w in words(first_clause)[1:]:
        if w[0].isupper() and norm(w) not in ss and not (place and norm(w) in place and 'here' in ss):
            errs.append(f'dropped first-clause name "{w}"')
    # punctuation/case: only trailing punctuation and first letter case may differ from the cleared text's own spelling
    toks = {}
    for w in words(hook):
        toks.setdefault(norm(w), set()).add(w.rstrip('.,;:'))
    for w in words(short):
        base = w.rstrip('.,;:')
        n = norm(w)
        if n == 'here':
            continue
        cands = toks.get(n, set())
        if base not in cands and base[:1].swapcase() + base[1:] not in cands:
            errs.append(f'spelling changed: {w}')
    if not short.rstrip().endswith('.'):
        errs.append('does not end with a full stop')
    return errs


def main():
    sdir, sh = sys.argv[1], sys.argv[2]
    shorts = json.load(open(sh, encoding='utf-8'))
    bad = 0
    seen = 0
    for era in ('1852', '1877', '1902'):
        d = json.load(open(os.path.join(sdir, f'stories.{era}.v1.json'), encoding='utf-8'))
        for g in d['groups']:
            for s in g['stories']:
                if s['id'] not in shorts:
                    continue
                seen += 1
                e = check(s['hook'], shorts[s['id']], g['name'])
                if e:
                    bad += 1
                print(f"{s['id']}\t{'OK' if not e else 'FAIL ' + '; '.join(e)}")
    missing = set(shorts) - set()
    print(f'checked {seen} of {len(shorts)}; failures {bad}')
    if seen != len(shorts) or bad:
        print('FAIL'); sys.exit(1)
    print('PASS')


if __name__ == '__main__':
    main()
