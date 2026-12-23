"""One camera place for every house; only the lens and the upward shift change, by one formula."""
import math

AT = (-5.92, 16.09, 1.65)
PAN = math.radians(29)
SHIFT = .165
LONG, SHORT = 23.5, 17.75


def seen(x, o, z):
    """Where a point lands: right and up, in picture widths for a 36 mm lens on 36 mm film (before shift)."""
    dx, dy, dz = x - AT[0], AT[1] - o, z - AT[2]
    depth = dx * math.sin(PAN) + dy * math.cos(PAN)
    return (dx * math.cos(PAN) - dy * math.sin(PAN)) / depth, dz / depth


def camera(width, height, projection=.42):
    top = height + .15
    corners = [seen(x, o, z) for x in (0, width) for o, z in ((projection, top), (0, 0))]
    us = [c[0] for c in corners]
    hi, lo = max(c[1] for c in corners), min(c[1] for c in corners)
    m = .985
    lens = min(LONG, m * 18 / max(abs(min(us)), abs(max(us))), m * 20.25 / (hi - lo))
    k = lens / 36
    need = hi * k - m * .28125
    shift = max(SHIFT, need)
    ok = lens >= SHORT and all(abs(c[0]) * k <= .5 and -.28125 <= c[1] * k - shift <= .28125 for c in corners)
    return dict(lens=round(lens, 3), shift=round(shift, 4), corners=[(round(c[0] * k + .5, 4), round(.5 - (c[1] * k - shift) / .5625, 4)) for c in corners], ok=ok)


if __name__ == '__main__':
    for w, h in ((6.175, 11.58), (7.93, 12.8), (7.72, 16.1), (7.42, 17.3), (7.62, 17.0), (5.75, 10.9), (10.7, 16.2), (8, 17.7)):
        print(w, h, camera(w, h))
