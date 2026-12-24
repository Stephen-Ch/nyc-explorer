"""Automatic checks (sizes in metres). 'stop' = impossible or broken, the house is not drawn. 'warn' = drawn, listed for a look."""
import math
import re

LIMIT_W, LIMIT_H = 2.5 * 6.175, 2.5 * 11.58
WORDS = {
    'front_material': 'red_brick brownstone painted_brick stucco', 'base_material': 'brownstone brick marble granite', 'trim_material': 'brownstone marble wood brick',
    'door_surround': 'pilasters columns pediment arched plain none', 'door_transom': 'none flat fan', 'door_leaf': 'single double', 'entry': 'high_stoop low_stoop street_level none_this_front',
    'stoop_rail': 'iron_straight iron_scroll stone none other', 'stoop_side': 'straight', 'cornice': 'simple dentils brackets parapet none', 'fence': 'iron_spear iron_plain none', 'chimney_side': 'left right', 'balcony_kind': 'stone iron_porch',
    'shutter_fit': 'true', 'rain_pipe': 'left right none',
}
PER_FLOOR = {'_win_type': 'sash sash_centre_bar casement none', '_head_shape': 'flat segmental arched', '_lintel': 'flat cap_moulded pedimented arched hood frame none', '_sill_type': 'plain moulded bracketed none',
             '_shutters': 'none exterior', '_ironwork': 'none balcony guard bars'}

# smallest and largest believable value; a unit slip lands outside
RANGE = {
    'base_height': (0, 3.5), 'cornice_projection': (.05, 1.3), 'cornice_brackets': (0, 60), 'chimneys': (0, 4), 'cap_projection': (.02, .5), 'door_x': (.4, 15), 'door_width': (.7, 2.4), 'door_sill': (0, 3.2), 'door_head': (1.9, 6.5),
    'door_recess': (.05, 1.5), 'door_surround_width': (.8, 4), 'door_surround_x': (.3, 15), 'door_surround_top': (2, 8.5), 'door_cap_left': (0, .6), 'door_cap_right': (0, .6), 'door_block_height': (0, .5), 'stoop_steps': (1, 20), 'stoop_top': (.1, 3.2),
    'stoop_riser': (.10, .35), 'stoop_width': (.8, 4), 'stoop_x': (.3, 15), 'band_bottom': (1, 28), 'band_top': (1, 28), 'balcony_left': (0, 15), 'balcony_right': (.5, 15.5), 'balcony_floor': (.8, 5), 'balcony_top': (1.4, 6.5),
    'canopy_bottom': (2.5, 9), 'canopy_top': (2.8, 10), 'facing_deg': (0, 360), 'roof_height_city': (3, 60), 'target_year': (1600, 1940), 'door_bay': (1, 12), 'bays': (1, 12), 'cornice_bottom': (2.5, 28.5),
    'bow_start': (0, 15), 'bow_end': (1, 16), 'bow_out': (.03, .8),
}
FLOOR_RANGE = {'_sill': (-.4, 27), '_head': (.2, 28.5), '_win_width': (.4, 2.6), '_lintel_top': (.2, 28.5), '_lintel_width': (.4, 3.4), '_sill_height': (.02, .4), '_sill_width': (.4, 3.4), '_panel': (0, .5)}
LISTS = {'_win_x': (.2, 15.3), '_lintel_tops': (.2, 28.5), '_lintel_widths': (.4, 3.4)}


def sizes(h, fl):
    """Every number on its own."""
    stop = []
    for f, v in h.items():
        if isinstance(v, str):
            continue
        m = re.match(r'(base|f\d)(_\w+)$', f)
        if m and m[1] not in fl:
            stop.append('%s is filled in, but the house has no such floor' % f)
            continue
        lo, hi = (LISTS if isinstance(v, list) else FLOOR_RANGE).get(m[2], (-math.inf, math.inf)) if m else RANGE.get(f, (-math.inf, math.inf))
        for x in v if isinstance(v, list) else [v]:
            if not math.isfinite(x):
                stop.append('%s is not a real number' % f)
            elif not lo - 1e-9 <= x <= hi + 1e-9:
                stop.append('%s is %g, believable is %g to %g' % (f, x, lo, hi))
    for f in ('storeys', 'bays', 'door_bay', 'stoop_steps', 'cornice_brackets', 'chimneys', 'target_year'):
        if not isinstance(h.get(f, 0), str) and math.isfinite(h.get(f, 0)) and h.get(f, 0) != int(h.get(f, 0)):
            stop.append('%s must be a whole number' % f)
    if h.get('cornice') == 'brackets' and h['cornice_brackets'] < 2:
        stop.append('a bracket cornice needs 2 brackets or more')
    at = h.get('cornice_bracket_x')
    if at and (h.get('cornice') != 'brackets' or len(at) != h['cornice_brackets'] or not all(0 <= x <= 1 for x in at) or any(b <= a for a, b in zip(at, at[1:]))):
        stop.append('bracket places must be rising parts of the width, from 0 to 1, one for each bracket')
    if h.get('cornice_dentils') and (h['cornice_dentils'] != 'y' or h.get('cornice') != 'brackets'):
        stop.append('cornice_dentils is y or empty, and only for a bracket cornice')
    if h.get('window_frames', 'none') != 'none':
        stop.append('window_frames is none or empty')
    bow = [h.get(f) for f in ('bow_start', 'bow_end', 'bow_out')]
    if any(q is not None for q in bow):
        if None in bow or any(isinstance(q, str) for q in bow):
            stop.append('a curved front needs bow_start, bow_end and bow_out')
        elif not (0 <= bow[0] and bow[1] - bow[0] >= 6 * bow[2] and bow[1] <= h['width'] + 1e-6):
            stop.append('the curve is out of order or too sharp')
        elif h.get('entry') != 'none_this_front' and bow[0] - .02 < h['door_x'] + h['door_surround_width'] / 2 and bow[1] + .02 > h['door_x'] - h['door_surround_width'] / 2:
            stop.append('the door stands in the curve, which this kit cannot build')
        elif h.get('f1_ironwork') == 'balcony':
            stop.append('a balcony on a curved front, which this kit cannot build')
    for f in h.get('sill_bands', '').split('+'):
        if f and (f not in fl or f == 'base' or h.get(f + '_win_type', 'none') == 'none' or not h.get(f + '_sill_height')):
            stop.append('sill_bands names %r, which has no window sills' % f)
    for f in fl:
        shut = [q for q in (h.get(f + '_closed') or '').split('+') if q]
        if shut and (h.get('shutter_fit') != 'true' or h.get(f + '_shutters') != 'exterior' or not all(q.isdigit() and 1 <= int(q) <= len(h.get(f + '_win_x', [])) for q in shut)):
            stop.append('%s_closed names a window without shutters' % f)
    if ';' in h.get('cornice_simplified', ''):
        stop.append('a cornice note may not contain ;')
    return stop


def together(h, fl, door):
    """Parts against each other."""
    stop, warn = [], []
    W = h['width']
    on = [f for f in fl if h[f + '_win_type'] != 'none']
    top_of = {}
    for i, f in enumerate(on):
        w, xs = h[f + '_win_width'], h[f + '_win_x']
        rise = {'segmental': .16, 'arched': .5}.get(h.get(f + '_head_shape'), 0) * w
        if h[f + '_head'] - h[f + '_sill'] < rise + .2:
            stop.append('%s: the round head is taller than the window' % f)
        if h[f + '_head'] - h[f + '_sill'] > 4.2:
            stop.append('%s windows are %.1f m tall' % (f, h[f + '_head'] - h[f + '_sill']))
        if len(xs) > 1 and max(b - a for a, b in zip(xs, xs[1:])) > 6:
            stop.append('%s: a gap of more than 6 m between windows' % f)
        if f == 'base':
            top_of[f] = h[f + '_head']
            if len(xs) > h['bays']:
                stop.append('more basement windows than window columns')
            continue
        kind, tops, wide = h[f + '_lintel'], h.get(f + '_lintel_tops', [h[f + '_lintel_top']] * len(xs)), h.get(f + '_lintel_widths', [h[f + '_lintel_width']] * len(xs))
        top_of[f] = h[f + '_head'] if kind == 'none' else max(tops)
        if kind == 'none' or len(tops) != len(xs) or len(wide) != len(xs):
            continue
        for t in tops:
            if not h[f + '_head'] + .03 < t < h[f + '_head'] + 1.3:
                stop.append('%s: a lintel top at %.2f does not suit a window head at %.2f' % (f, t, h[f + '_head']))
        for k in wide:
            if not w - .02 <= k <= w + 1.4:
                stop.append('%s: a lintel %.2f m wide does not suit a window %.2f m wide' % (f, k, w))
        if not w - .05 <= h[f + '_sill_width'] <= w + 1.:
            stop.append('%s: a sill %.2f m wide does not suit a window %.2f m wide' % (f, h[f + '_sill_width'], w))
        ends = [(x - k / 2, x + k / 2) for x, k in zip(xs, wide)]
        if ends[0][0] < -.02 or ends[-1][1] > W + .02:
            stop.append('%s: a lintel reaches past the edge of the front' % f)
        if any(a[1] > b[0] + .02 for a, b in zip(ends, ends[1:])):
            stop.append('%s: lintels overlap' % f)
    up = [f for f in on if f != 'base']
    for a, b in zip(up, up[1:]):
        if top_of[a] > h[b + '_sill'] - h[b + '_sill_height'] + .02:
            stop.append('%s lintels cover the windows or sills above' % a)
        gap = h[b + '_sill'] - h[a + '_sill']
        if not 1.9 <= gap <= 6.2 * (int(b[1]) - int(a[1])):
            stop.append('%s to %s: %.2f m from sill to sill' % (a, b, gap))
        if len(h[a + '_win_x']) == len(h[b + '_win_x']) and max(abs(p - q) for p, q in zip(h[a + '_win_x'], h[b + '_win_x'])) > 1.2:
            stop.append('%s and %s windows do not stand over each other' % (a, b))
    if up:
        if h['f%d_win_type' % h['storeys']] != 'none' and h['cornice_bottom'] - top_of[up[-1]] > 3:
            stop.append('%.1f m of bare wall over the top windows: a storey is missing' % (h['cornice_bottom'] - top_of[up[-1]]))
        if up[0] == 'f1' and h['f1_sill'] - h['base_height'] > 2:
            stop.append('first-floor windows start %.1f m above the stone base' % (h['f1_sill'] - h['base_height']))
    if 'band_top' in h or 'band_bottom' in h:
        if not {'band_top', 'band_bottom'} <= set(h):
            stop.append('band needs a bottom and a top')
        else:
            lo, hi = h['band_bottom'], h['band_top']
            for f in up:
                if lo < top_of[f] and hi > h[f + '_sill'] + .01:
                    stop.append('the band runs across the %s windows' % f)
            if door and lo < h['door_surround_top'] or lo < h['base_height'] or hi > h['cornice_bottom']:
                stop.append('the band runs across another part')
            if hi - lo > 1.2:
                stop.append('band is %.1f m tall' % (hi - lo))
    if door:
        a, b = h['door_x'] - h['door_width'] / 2, h['door_x'] + h['door_width'] / 2
        zs, zh = h['door_sill'], h['door_head']
        if h['door_bay'] > h['bays']:
            stop.append('door column %g of %g' % (h['door_bay'], h['bays']))
        if zh - zs > 4:
            stop.append('door opening is %.1f m tall' % (zh - zs))
        e0, e1 = h['door_surround_x'] - h['door_surround_width'] / 2, h['door_surround_x'] + h['door_surround_width'] / 2
        if h['door_surround'] != 'none':
            if e0 > a + .06 or e1 < b - .06:
                stop.append('door frame is not round the door')
            if e0 < -.12 or e1 > W + .12:
                stop.append('door frame reaches past the edge of the front')
        for f in ('f1', 'base'):
            for x in h[f + '_win_x'] if f in on else ():
                w0, w1 = x - h[f + '_win_width'] / 2, x + h[f + '_win_width'] / 2
                if f == 'f1' and h['door_surround'] not in ('none', 'plain') and w0 < e1 - .02 and w1 > e0 + .02:
                    stop.append('door frame covers a first-floor window')
                if f == 'base' and h['entry'] in ('high_stoop', 'low_stoop') and w0 < h['stoop_x'] + h['stoop_width'] / 2 - .1 and w1 > h['stoop_x'] - h['stoop_width'] / 2 + .1:
                    stop.append('the steps stand in front of a basement window')
        roof = h['f2_sill'] - h['f2_sill_height'] if 'f2' in on else h['cornice_bottom']
        if max(h['door_surround_top'], zh) > roof + .02:
            stop.append('door frame runs into the part above it')
        if h['entry'] == 'street_level' and zs > .6 or h['entry'] == 'high_stoop' and zs < .5:
            stop.append('door sill at %.2f m does not suit "%s"' % (zs, h['entry']))
        if h['entry'] != 'street_level':
            s0, s1 = h['stoop_x'] - h['stoop_width'] / 2, h['stoop_x'] + h['stoop_width'] / 2
            if abs(h['stoop_x'] - h['door_x']) > .45 or s0 > a + .25 or s1 < b - .25:
                stop.append('the steps do not lead to the door')
            if s0 < -.12 or s1 > W + .12:
                stop.append('the steps reach past the edge of the front')
            n = h['stoop_steps'] - 1
            top = h.get('stoop_top') or zs * n / (n + 1)
            r = h.get('stoop_riser') or (top / n if n else 0)
            if not zs - .45 <= top <= zs + .02:
                stop.append('top of the steps at %.2f, door sill at %.2f' % (top, zs))
            elif n and not -.02 <= top - r * (n - 1) <= .40:
                stop.append('%g steps of %.2f m do not climb to %.2f m' % (n, r, top))
    if h.get('f1_ironwork') == 'balcony' and h['f1_win_type'] != 'none':
        lo, hi = h['balcony_floor'], h['balcony_top']
        if not .4 <= hi - lo <= 1.4:
            stop.append('balcony railing is %.2f m high' % (hi - lo))
        if not -.6 <= h['f1_sill'] - lo <= 1.:
            stop.append('balcony floor is not at the first-floor windows')
        if door and h['balcony_left'] < h['door_x'] + h['door_width'] / 2 and h['balcony_right'] > h['door_x'] - h['door_width'] / 2:
            stop.append('the balcony crosses the door')
        if not any(h['balcony_left'] <= x <= h['balcony_right'] for x in h['f1_win_x']):
            stop.append('the balcony is not in front of a window')
    if 'canopy_top' in h or 'canopy_bottom' in h:
        if h.get('f1_ironwork') != 'balcony' or not {'canopy_top', 'canopy_bottom'} <= set(h):
            stop.append('a porch roof needs a porch, a bottom and a top')
        elif not (h['balcony_top'] + .5 < h['canopy_bottom'] and h['canopy_bottom'] + .25 < h['canopy_top'] < h['canopy_bottom'] + 2 and ('f2' not in on or h['canopy_top'] < h['f2_sill'])):
            stop.append('porch roof is out of order')
    for f in on:   # panes of a believable size
        t = h.get(f + '_transom_panes', 'none')
        if t not in ('none', 'unknown') and not re.fullmatch(r'[1-8]x[1-8]', t):
            stop.append('%s: transom panes "%s"' % (f, t))
        p = [[int(q) for q in s.split('x')] for s in h[f + '_panes'].split('/')]
        half = 2 if h[f + '_win_type'] == 'casement' else 1
        for c, r in p:
            a, b = h[f + '_win_width'] / half / c, (h[f + '_head'] - h[f + '_sill']) / len(p) / r
            if min(a, b) < .07:
                stop.append('%s: panes of %.2f by %.2f m' % (f, a, b))
    return stop, warn


def ranges(r, h):
    """The chosen value must lie inside its own low and high."""
    out = []
    for f, v in h.items():
        if isinstance(v, float) and not f.endswith(('_low', '_high')):
            try:
                lo, hi = float(r.get(f + '_low') or v), float(r.get(f + '_high') or v)
            except ValueError:
                out.append('%s: low or high is not a number' % f)
                continue
            if not min(lo, hi) - .02 <= v <= max(lo, hi) + .02 or lo > hi:
                out.append('%s: %g is outside its own range %g to %g' % (f, v, lo, hi))
    return out


def table(h):
    stop, warn = [], []
    need = lambda *fs: [f for f in fs if f not in h]
    miss = need('width', 'height_cornice', 'storeys', 'bays', 'base_height', 'front_material', 'base_material', 'trim_material', 'entry', 'cornice', 'cornice_bottom', 'cornice_projection', 'fence', 'target_year')
    if miss:
        return ['missing: ' + ', '.join(miss)], warn
    n = h['storeys']
    if isinstance(n, str) or not math.isfinite(n) or n != int(n) or not 1 <= n <= 6:
        return ['storeys must be a whole number from 1 to 6, not %s' % n], warn
    fl = ['base'] + ['f%d' % i for i in range(1, int(n) + 1)]
    for f in fl:
        miss += need(f + '_win_type')
        if h.get(f + '_win_type') != 'none':
            miss += need(*[f + s for s in ('_sill', '_head', '_win_width', '_win_x', '_panes', '_lintel')])
            if f != 'base':
                miss += need(*[f + s for s in ('_lintel_top', '_lintel_width', '_sill_height', '_sill_width')])
                if h.get(f + '_win_type') == 'casement':
                    miss += need(f + '_panel')
    door = h['entry'] != 'none_this_front'
    if door:
        miss += need('door_bay', 'door_x', 'door_width', 'door_sill', 'door_head', 'door_surround', 'door_surround_width', 'door_surround_x', 'door_surround_top', 'door_transom', 'door_leaf', 'door_recess', 'stoop_steps', 'stoop_width', 'stoop_x', 'stoop_rail')
    if h.get('f1_ironwork') == 'balcony':
        miss += need('balcony_left', 'balcony_right', 'balcony_floor', 'balcony_top')
    if h.get('chimneys'):
        miss += need('chimney_side')
    if h['cornice'] == 'brackets':
        miss += need('cornice_brackets')
    if miss:
        return ['missing: ' + ', '.join(miss)], warn
    wrong = [f for f, v in h.items() if isinstance(v, str) and (f in RANGE or f in ('width', 'height_cornice') or re.match(r'(base|f\d)_', f) and re.sub(r'^(base|f\d)', '', f) in FLOOR_RANGE) and not (v == 'none' and f[:2] not in ('wi', 'he'))]
    if wrong:
        return ['a word where a number belongs: ' + ', '.join(wrong)], warn
    stop += sizes(h, fl)
    if any('real number' in s for s in stop):
        return stop, warn
    # words the kit knows
    for f, v in h.items():
        ok = WORDS.get(f)
        m = re.match(r'(base|f\d)(_\w+)$', f)
        if m and m[1] in fl:
            ok = PER_FLOOR.get(m[2], ok)
        if ok and v not in ok.split():
            stop.append('%s: the kit has no "%s"' % (f, v))
    W, H = h['width'], h['height_cornice']
    if not 2 < W <= LIMIT_W:
        stop.append('width %.2f m is impossible' % W)
    if not 3 < H <= LIMIT_H:
        stop.append('height %.2f m is impossible' % H)
    fz = h['cornice_bottom']
    if not h['base_height'] < fz < H - .39:
        stop.append('cornice: bottom %.2f must be above the base and at least 0.39 below the top %.2f' % (fz, H))
    if not 0 < h['cornice_projection'] <= 1.5:
        stop.append('cornice sticks out %.2f m' % h['cornice_projection'])
    # upright order
    last = None
    sills = []
    for f in fl:
        if h[f + '_win_type'] == 'none':
            continue
        c, d, w = h[f + '_sill'], h[f + '_head'], h[f + '_win_width']
        if d - c < .4 or w < .4:
            stop.append('%s window is %.2f by %.2f m, under 0.4' % (f, w, d - c))
        if last is not None and c < last:
            stop.append('%s windows start below the tops of the windows under them' % f)
        last = d
        sills.append((f, c))
        if f == 'base' and (d > h['base_height'] or c < -.35):
            stop.append('basement windows do not fit the stone base')
        if f != 'base' and c < h['base_height'] - .02:
            stop.append('%s windows cut into the stone base' % f)
        top = d if h[f + '_lintel'] == 'none' or f == 'base' else max(d, h[f + '_lintel_top'])
        if f != 'base' and top > fz + .02:
            stop.append('%s windows run into the cornice' % f)
        if f != 'base' and h[f + '_lintel'] != 'none' and h[f + '_lintel_top'] < d + .05:
            stop.append('%s lintel is not above its window' % f)
        # openings side by side
        x = h[f + '_win_x']
        if x != sorted(x):
            stop.append('%s window centres are not in order' % f)
        edges = [(q - w / 2, q + w / 2) for q in x]
        if door and f in ('f1', 'base'):
            dw = h['door_width'] if f == 'f1' else h['stoop_width'] * .0
            if f == 'f1':
                edges.append((h['door_x'] - dw / 2, h['door_x'] + dw / 2))
        edges.sort()
        if edges[0][0] < .05 or edges[-1][1] > W - .05:
            stop.append('%s: an opening is outside the wall' % f)
        if any(a[1] > b[0] - .05 for a, b in zip(edges, edges[1:])):
            stop.append('%s: openings overlap' % f)
        want = h['bays'] - (1 if door and f == 'f1' else 0)
        if f != 'base' and len(x) != want:
            stop.append('%s has %d windows, the row says %d' % (f, len(x), want))
        for q in ('_lintel_tops', '_lintel_widths'):
            if len(h.get(f + q, x)) != len(x):
                stop.append('%s%s needs one number per window' % (f, q))
        # panes
        try:
            p = [[int(q) for q in s.split('x')] for s in h[f + '_panes'].split('/')]
            good = all(len(s) == 2 and 1 <= s[0] <= 8 and 1 <= s[1] <= 8 for s in p) and len(p) == (1 if h[f + '_win_type'] == 'casement' else 2)
        except ValueError:
            good = False
        if not good:
            stop.append('%s panes "%s" do not fit a %s window' % (f, h[f + '_panes'], h[f + '_win_type']))
        elif h[f + '_win_type'] == 'sash_centre_bar' and any(s[0] % 2 for s in p):
            stop.append('%s: a centre bar needs an even number of panes across' % f)
    if h['bays'] != int(h['bays']):
        stop.append('window columns must be a whole number')
    if door:
        zs, zh, dw = h['door_sill'], h['door_head'], h['door_width']
        if zh - zs < 1.7 or dw < .6:
            stop.append('door opening %.2f by %.2f m is too small' % (dw, zh - zs))
        if h['door_surround_top'] < zh:
            stop.append('door frame ends below the door opening')
        if h['door_surround_width'] < dw - .1:
            stop.append('door frame is narrower than the door')
        if h['entry'] in ('high_stoop', 'low_stoop'):
            n = h['stoop_steps']
            if n != int(n) or n < 2:
                stop.append('steps must be a whole number, 2 or more')
            else:
                r = zs / n
                if not .10 <= r <= .35:
                    stop.append('steps are %.0f cm high' % (100 * r))
                elif not .15 <= r <= .26:
                    warn.append('steps are %.0f cm high' % (100 * r))
            if not dw * .7 < h['stoop_width'] <= W:
                stop.append('stoop width %.2f m does not suit the door' % h['stoop_width'])
        # the door must stand in its own column
        for f in ('f2', 'f3'):
            x = h.get(f + '_win_x')
            if x and len(x) == h['bays']:
                k = min(range(len(x)), key=lambda i: abs(x[i] - h['door_x'])) + 1
                if k != h['door_bay'] or abs(x[k - 1] - h['door_x']) > .9:
                    stop.append('door stands in column %d, the row says %g' % (k, h['door_bay']))
                break
    if not stop:
        s, w = together(h, fl, door)
        stop += s
        warn += w
    if not h['door_sill'] - .4 < h['base_height'] < h['door_sill'] + .6 if door and h['entry'] == 'high_stoop' else False:
        warn.append('top of the base (%.2f) is far from the door sill (%.2f)' % (h['base_height'], h['door_sill']))
    if h.get('f1_ironwork') == 'balcony' and not (0 <= h['balcony_left'] < h['balcony_right'] <= W and h['balcony_floor'] < h['balcony_top'] < h['f1_head']):
        stop.append('balcony is out of order')
    if 'band_top' in h and not h['band_bottom'] < h['band_top'] < H:
        stop.append('band is out of order')
    for (a, c), (b, d) in zip(sills[1:], sills[2:]):
        if not 2.2 <= d - c <= 5.0:
            warn.append('%s to %s is %.2f m from sill to sill' % (a, b, d - c))
    if 'roof_height_city' in h and abs(h['roof_height_city'] + .4 - H) / H > .15:
        warn.append('height %.2f, city roof figure %.2f' % (H, h['roof_height_city']))
    return stop, warn


ALWAYS = {'front_brick', 'basement_stone', 'shell', 'roof', 'window_lintels', 'window_sills', 'cornice_frieze', 'cornice', 'window_frames_and_sash', 'window_glass', 'rooms_behind', 'areaway'}
DOOR = {'entrance_surround', 'doorway_lining', 'front_door', 'door_knob_and_plate', 'hall_behind', 'stoop_steps'}
MAYBE = {'curtains', 'transom_glass', 'transom_bars', 'areaway_fence', 'window_shutters', 'chimney', 'stoop_railings', 'basement_window_grilles', 'parlour_window_guards', 'balcony_floor', 'balcony_railing', 'carved_band', 'canopy', 'canopy_brackets', 'rain_streaks'}


def near(a, b, t=.01):
    return abs(a - b) <= t


def model(h, ext, parts):
    stop, warn = [], []
    door = h['entry'] != 'none_this_front'
    want = set(ALWAYS) | (DOOR if door else set())
    if not any(h.get('f%d_lintel' % i, 'none') != 'none' for i in range(1, int(h['storeys']) + 1)):
        want.discard('window_lintels')
    if door and h['entry'] == 'street_level':
        want.discard('stoop_steps')
    if door and h['door_surround'] == 'none':
        want.discard('entrance_surround')
    if h['fence'] != 'none':
        want.add('areaway_fence')
    for f, part in (('chimneys', 'chimney'),):
        if h.get(f):
            want.add(part)
    if door and h['stoop_rail'] in ('iron_straight', 'iron_scroll', 'other') and h['entry'] != 'street_level':
        want.add('stoop_railings')
    if h.get('f1_ironwork') == 'balcony':
        want |= {'balcony_floor', 'balcony_railing'}
    if h.get('canopy_top'):
        want |= {'canopy', 'canopy_brackets'}
    if h.get('f1_ironwork') == 'guard':
        want.add('parlour_window_guards')
    if any(h.get('f%d_shutters' % i) == 'exterior' for i in range(1, 6)):
        want.add('window_shutters')
    if h.get('rain_pipe', 'none') != 'none':
        want.add('rain_pipe')
    gone = want - set(ext)
    extra = set(ext) - want - (MAYBE - {'chimney', 'balcony_floor', 'balcony_railing', 'parlour_window_guards', 'window_shutters'}) - ({'entrance_surround'} if door else set())
    if gone:
        stop.append('parts missing from the model: ' + ', '.join(sorted(gone)))
    if extra:
        stop.append('parts that should not be there: ' + ', '.join(sorted(extra)))
    if gone:
        return stop, warn
    W, H = h['width'], h['height_cornice']
    for n, (x0, o0, z0, x1, o1, z1) in ext.items():
        if n in ('stoop_steps', 'stoop_railings', 'cornice', 'cornice_frieze', 'areaway', 'areaway_fence', 'chimney', 'entrance_surround'):
            if x0 < -.36 or x1 > W + .36 or o1 > 5.5:
                stop.append('%s reaches outside the plot' % n)
            continue
        side = .27 if n == 'window_shutters' and h.get('shutter_fit') == 'true' else .12      # a shutter may cross the house line, as on Irving Place in 1909
        if x0 < -side or x1 > W + side or z1 > H + .05 or o1 > 1.05:
            stop.append('%s is outside the house' % n)
    b = ext['front_brick']
    if not (near(b[0], 0) and near(b[3], W) and near(b[2], h['base_height']) and near(b[5], h['cornice_bottom'])):
        stop.append('front wall size does not match the row')
    if not near(ext['cornice'][5], H, .03) or not near(ext['cornice'][4], h['cornice_projection'] + h.get('bow_out', 0), .02):
        stop.append('cornice does not match the row')
    if door:
        d = ext['front_door']
        if not near((d[0] + d[3]) / 2, h['door_x'], .02) or not near(d[2], h['door_sill'] + .01, .02):
            stop.append('door does not match the row')
        if 'stoop_steps' in ext and not near((ext['stoop_steps'][0] + ext['stoop_steps'][3]) / 2, h['stoop_x'], .02):
            stop.append('steps do not match the row')
    # count the panes of glass: each is a closed box of 6 faces
    n = 0
    lo, hi = 1e9, -1e9
    for f in ['base'] + ['f%d' % i for i in range(1, int(h['storeys']) + 1)]:
        if h[f + '_win_type'] == 'none':
            continue
        p = [[int(q) for q in s.split('x')] for s in h[f + '_panes'].split('/')]
        k = sum(a * b for a, b in p)
        if h[f + '_win_type'] == 'casement':
            k *= 2
            t = h.get(f + '_transom_panes', 'none')
            if t != 'none':
                a, b_ = (int(q) for q in t.split('x'))
                k += 2 * max(1, a // 2) * b_
        n += k * len(h[f + '_win_x'])
        lo, hi = min(lo, h[f + '_win_x'][0] - h[f + '_win_width'] / 2), max(hi, h[f + '_win_x'][-1] + h[f + '_win_width'] / 2)
    ob = {o.name: o for o in parts}
    got = len(ob['window_glass'].data.polygons) / 6
    if got != n:
        stop.append('%g panes of glass in the model, %d in the row' % (got, n))
    s = ext['window_frames_and_sash']
    if not (near(s[0], lo) and near(s[3], hi)):
        stop.append('windows are not where the row says')
    return stop, warn
