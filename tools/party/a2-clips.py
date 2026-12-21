"""Plan NYE-1 amendment A2, stage 2 (S2b): Library of Congress clippings for party stories.
Usage: python3 -I a2-clips.py <stories dir> <quotes.json> <out dir> [--limit N]
  stories dir: stories.<era>.v1.json (published party files)
  quotes.json: {"<story id>": [link, original_quote]} read-only tracker copy (quote = raw OCR pieces joined by " | ")
  out dir: cache/ (page JSON + ALTO), clips/<id>.jpg, clips.json ({id: "clips/<id>.jpg"}), report.tsv
Rules (plan draft 4): IIIF id and ALTO from the same page[] entry of the LoC page JSON; ALTO by local name;
piece = the 10+ word piece sharing most words with the hook; scale = image width (from the IIIF info.json, not the page JSON) / ALTO page width; first quote piece of >= 10 words; in-order fuzzy >= 0.85 of its tokens,
line-end hyphens joined; overlapping windows merged; a second separate passing window = no clip;
crop = matched TextLines + 2 line heights above and 6 below (article text) + 20 px; one column (box width <= 1.5x widest matched line);
at most 1500 px tall at full resolution. Any failure = no clip (link only). 1 request a second; a host is
stopped after two 429/503 in a row; results are cached so a re-run resumes."""
import json, os, re, sys, time, difflib, hashlib, urllib.request, urllib.error
import xml.etree.ElementTree as ET

sdir, qfile, out = sys.argv[1], sys.argv[2], sys.argv[3]
limit = int(sys.argv[sys.argv.index('--limit') + 1]) if '--limit' in sys.argv else None
os.makedirs(os.path.join(out, 'cache'), exist_ok=True)
os.makedirs(os.path.join(out, 'clips'), exist_ok=True)
quotes = json.load(open(qfile, encoding='utf-8'))
UA = {'User-Agent': 'nyc-explorer-party-clips/1.0'}
state = {'last': 0.0, 'bad': 0, 'stopped': False}


class Stop(Exception):
    pass


def fetch(url, cache_name=None, binary=False):
    if cache_name:
        p = os.path.join(out, 'cache', cache_name)
        if os.path.exists(p):
            return open(p, 'rb').read()
    if state['stopped']:
        raise Stop('host stopped')
    wait = 2.0 - (time.time() - state['last'])
    if wait > 0:
        time.sleep(wait)
    state['last'] = time.time()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
            data = r.read()
        state['bad'] = 0
    except urllib.error.HTTPError as e:
        if e.code in (429, 503):
            state['bad'] += 1
            if state['bad'] >= 2:
                state['stopped'] = True
            raise Stop(f'http {e.code}')
        raise
    if cache_name:
        open(os.path.join(out, 'cache', cache_name), 'wb').write(data)
    return data


def ln(t):
    return t.split('}')[-1]


def norm(w):
    return re.sub(r'[^a-z0-9]', '', w.lower())


def alto(xml):
    root = ET.fromstring(xml)
    page = next(el for el in root.iter() if ln(el.tag) == 'Page')
    pw, ph = float(page.get('WIDTH')), float(page.get('HEIGHT'))
    lines, toks = [], []  # toks: (norm, line index)
    pending = None
    for el in root.iter():
        if ln(el.tag) != 'TextLine':
            continue
        li = len(lines)
        lines.append(tuple(float(el.get(k)) for k in ('HPOS', 'VPOS', 'WIDTH', 'HEIGHT')))
        strings = [s for s in el if ln(s.tag) in ('String', 'HYP')]
        for s in strings:
            if ln(s.tag) == 'HYP':
                continue
            w = s.get('CONTENT') or ''
            if pending is not None:
                toks[pending] = (toks[pending][0] + norm(w), toks[pending][1])
                pending = None
                continue
            n = norm(w)
            if not n:
                continue
            toks.append((n, li))
        if strings:
            last = strings[-1]
            if ln(last.tag) == 'HYP' or (last.get('CONTENT') or '').endswith('-'):
                pending = len(toks) - 1 if toks and toks[-1][1] == li else None
    return pw, ph, lines, toks


def windows(page, q):
    L = len(q)
    W = int(L * 1.3) + 2
    hits = []
    for i in range(len(page)):
        if page[i] not in q[:4]:
            continue
        sm = difflib.SequenceMatcher(None, q, page[i:i + W], autojunk=False)
        blocks = [b for b in sm.get_matching_blocks() if b.size]
        m = sum(b.size for b in blocks)
        if m / L >= 0.85:
            idx = [i + b.b + k for b in blocks for k in range(b.size)]
            hits.append((m / L, min(idx), max(idx)))
    # merge overlapping
    hits.sort(key=lambda h: h[1])
    merged = []
    for h in hits:
        if merged and h[1] <= merged[-1][2]:
            m = merged[-1]
            merged[-1] = (max(m[0], h[0]), min(m[1], h[1]), max(m[2], h[2]))
        else:
            merged.append(h)
    return merged


def https(u):
    return re.sub(r'^http://', 'https://', u)


def main():
    stories = []
    for era in ('1852', '1877', '1902'):
        for g in json.load(open(os.path.join(sdir, f'stories.{era}.v1.json'), encoding='utf-8'))['groups']:
            for s in g['stories']:
                if 'loc.gov' in (s.get('link') or ''):
                    stories.append(s)
    if limit:
        stories = stories[:limit]
    clips = {}
    rows = []
    for s in stories:
        sid = s['id']
        res = 'fail'
        why = ''
        try:
            q = quotes.get(sid)
            if not q:
                raise ValueError('no quote')
            if https(q[0]).split('#')[0] != https(s['link']).split('#')[0]:
                raise ValueError('tracker link differs from published link')
            pieces = [[norm(w) for w in p.split() if norm(w)] for p in q[1].split(' | ')]
            hook = {norm(w) for w in (s.get('hook') or '').split() if len(norm(w)) >= 4}
            long = [p for p in pieces if len(p) >= 10]
            # the piece sharing most words with the shown hook (ties: earliest), so the clip shows the hook's passage
            piece = max(long, key=lambda p: (len(hook & set(p)), -long.index(p))) if long else None
            if not piece:
                raise ValueError('no quote piece of 10+ words')
            pj = json.loads(fetch(https(s['link']) + ('&' if '?' in s['link'] else '?') + 'fo=json', f'{sid}.json'))
            pg = pj.get('page') or []
            info = next((x for x in pg if str(x.get('info', '')).endswith('/info.json')), None)
            xmlu = next((x['url'] for x in pg if x.get('mimetype') == 'text/xml' and x.get('url', '').endswith('.xml')), None)
            if not info or not xmlu:
                raise ValueError('page JSON lacks IIIF info or ALTO')
            stem = lambda u: re.sub(r'.*[:/](\d+)(?:/info\.json|\.xml)$', r'\1', u)
            if stem(info['info']) != stem(xmlu):
                raise ValueError('IIIF and ALTO are different pages')
            x = fetch(xmlu, f'{sid}.xml')
            if not x.lstrip().startswith(b'<?xml') and not x.lstrip().startswith(b'<'):
                raise ValueError('ALTO is not XML')
            pw, ph, lines, toks = alto(x)
            ij = json.loads(fetch(info['info'], f'{sid}.info.json'))  # page JSON sizes can differ from the real image
            W, H = float(ij['width']), float(ij['height'])
            sc = W / pw
            if abs(H / ph - sc) / sc > 0.02:
                raise ValueError('ALTO scale differs in x and y')
            ws = windows([t[0] for t in toks], piece)
            if len(ws) != 1:
                raise ValueError(f'{len(ws)} passing windows')
            score, a, b = ws[0]
            li = sorted({toks[k][1] for k in range(a, b + 1)})
            boxes = [lines[k] for k in li]
            lh = max(1.0, sorted(bx[3] for bx in boxes)[len(boxes) // 2])
            x0 = min(bx[0] for bx in boxes); x1 = max(bx[0] + bx[2] for bx in boxes)
            y0 = min(bx[1] for bx in boxes) - 2 * lh; y1 = max(bx[1] + bx[3] for bx in boxes) + 6 * lh  # some article text below the quote
            widest = max(bx[2] for bx in boxes)
            if (x1 - x0) > 1.5 * widest:
                raise ValueError('matched lines span more than one column')
            pad = 20 / sc
            X, Y = max(0, (x0 - pad) * sc), max(0, (y0 - pad) * sc)
            Wd, Hd = min(W - X, (x1 - x0 + 2 * pad) * sc), min(H - Y, (y1 - y0 + 2 * pad) * sc)
            if Hd > 1500:
                raise ValueError(f'box {int(Hd)} px tall')
            base = info['info'][:-len('/info.json')]
            outw = min(800, max(600, int(Wd)))
            crop = f'{base}/{int(X)},{int(Y)},{int(Wd)},{int(Hd)}/{outw},/0/default.jpg'
            try:
                img = fetch(crop, f'{sid}-' + hashlib.sha1(crop.encode()).hexdigest()[:10] + '.jpg')
            except urllib.error.HTTPError as e:
                raise ValueError(f'crop http {e.code}: {crop[-60:]}')
            if img[:3] != b'\xff\xd8\xff':
                raise ValueError('not a JPEG')
            name = f'clips/{sid.lower()}.jpg'
            open(os.path.join(out, name), 'wb').write(img)
            clips[sid] = name
            res, why = 'clip', f'score {score:.2f} lines {len(li)} box {int(X)},{int(Y)},{int(Wd)},{int(Hd)} bytes {len(img)}'
        except Stop as e:
            res, why = 'stopped', str(e)
        except Exception as e:  # any failure = link only
            why = str(e)[:160]
        rows.append(f'{sid}\t{res}\t{why}')
        print(rows[-1], flush=True)
    json.dump(clips, open(os.path.join(out, 'clips.json'), 'w'), indent=1)
    open(os.path.join(out, 'report.tsv'), 'w').write('\n'.join(rows) + '\n')
    n = sum(1 for r in rows if '\tclip\t' in r)
    st = sum(1 for r in rows if '\tstopped\t' in r)
    print(f'stories {len(rows)}, clips {n}, stopped {st}')


if __name__ == '__main__':
    main()
