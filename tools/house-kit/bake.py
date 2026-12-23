"""Brick and stone pictures in the colors of the 1854 color guide: each is a present picture times one color, in linear light.
python bake.py      reads tex/<from>_diff.jpg, writes tex/<name>_diff.jpg. Never reads its own output."""
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__)) + '/tex/'
# sunlight and the picture's film look make colors lighter and pinker; these factors bring them back to the guide's swatches
BRICK, STONE, PAINT, LIGHT = (.79, .66, .48), (.795, .880, .761), (.8, .8, .7), (.8, .8, .75)
BAKED = {   # name: (made from, guide color, factor)
    'brick_dark': ('brick', '74342f', BRICK), 'brick_red': ('brick', '8e4f3e', BRICK), 'brick_brown': ('brick', '825549', BRICK), 'brick_orange': ('brick', 'a85a43', BRICK), 'brick_deep': ('brick', '5f3a31', BRICK),
    'paint_white': ('brickpaint', 'e0d8c6', LIGHT), 'paint_drab': ('brickpaint', 'b9a688', LIGHT),
    'ashlar_warm': ('ashlar', '8a5c4e', STONE), 'brownstone_warm': ('brownstone', '8a5c4e', STONE)}


def linear(v):
    return np.where(v <= .04045, v / 12.92, ((v + .055) / 1.055) ** 2.4)


def screen(v):
    return np.where(v <= .0031308, v * 12.92, 1.055 * np.clip(v, 1e-9, None) ** (1 / 2.4) - .055)


def target(code, factor):
    return linear(np.array([int(code[k:k + 2], 16) / 255 for k in (0, 2, 4)])) * factor


def read(name):
    return np.asarray(Image.open(HERE + name + '_diff.jpg').convert('RGB'))


def mean(a):
    return np.array([(np.bincount(a[..., k].ravel(), minlength=256) * linear(np.arange(256) / 255)).sum() / a[..., k].size for k in range(3)])


if __name__ == '__main__':
    for name, (src, code, factor) in BAKED.items():
        a, want = read(src), target(code, factor)
        k = want / mean(a)
        table = [np.round(255 * np.clip(screen(linear(np.arange(256) / 255) * q), 0, 1)).astype('uint8') for q in k]
        Image.fromarray(np.dstack([table[c][a[..., c]] for c in range(3)])).save(HERE + name + '_diff.jpg', quality=93, subsampling=0)
        off = np.abs(mean(read(name)) / want - 1).max()
        print('%-16s off by %.1f%%  %d KB' % (name, 100 * off, os.path.getsize(HERE + name + '_diff.jpg') / 1024))
        if off > .03:
            raise SystemExit('too far from its color')
