"""Precompute per-month seasonal differences against the August mosaic.

The high-res GIBS tiles are an August Blue Marble mosaic (measured). To keep
the current month's look when zoomed in, the shader adds (month − August) to
the tile colours, or uses the month's own map where the change is large (snow,
sea ice). Computing that difference at runtime from two differently filtered
textures leaves halos along coastlines; doing it here from the same 21600-px
sources with identical downsampling makes it exactly zero wherever nothing
changed.

Output: assets/season_MM_4k.png, RGB, linear-light difference encoded as
(delta * 0.5 + 0.5) * 255. August itself has no file (difference is zero).

usage: make-season-deltas.py <source dir> <out dir> [months...]
"""
import os
import sys

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = sys.argv[1], sys.argv[2]
MONTHS = [int(m) for m in sys.argv[3:]] or [m for m in range(1, 13) if m != 8]
W, H = 4096, 2048
REF = 8


def load_linear(month):
    img = Image.open(os.path.join(SRC, f"day_{month:02d}_21600.jpg")).convert("RGB")
    small = img.resize((W, H), Image.BOX)  # identical filter for every month
    a = np.asarray(small, dtype=np.float32) / 255.0
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)  # sRGB → linear


ref = load_linear(REF)
for m in MONTHS:
    d = load_linear(m) - ref
    enc = np.clip(np.round((d * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    path = os.path.join(OUT, f"season_{m:02d}_4k.png")
    Image.fromarray(enc).save(path, optimize=True)
    big = float(np.mean(np.max(np.abs(d), axis=2) > 0.1))
    print(f"→ {os.path.basename(path)}  {os.path.getsize(path)} bytes  ({big:.1%} of pixels change > 0.1)")
