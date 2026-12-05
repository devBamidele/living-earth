"""Rasterize Natural Earth land polygons into an equirectangular water mask.

White = water (gets specular highlight), black = land. Slightly blurred so the
coastline highlight edge is soft rather than aliased.

usage: make-water-mask.py <ne_10m_land.shp> <out.png> <width> <height>
"""
import sys

import shapefile
from PIL import Image, ImageDraw, ImageFilter

shp, out, W, H = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
SS = 2  # supersample for smoother coastlines

img = Image.new("L", (W * SS, H * SS), 255)  # start as all water
draw = ImageDraw.Draw(img)


def to_px(lon, lat):
    return ((lon + 180.0) / 360.0 * W * SS, (90.0 - lat) / 180.0 * H * SS)


def signed_area(ring):
    return sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1])) / 2


holes = []
for shape in shapefile.Reader(shp).shapes():
    parts = list(shape.parts) + [len(shape.points)]
    for a, b in zip(parts, parts[1:]):
        ring = shape.points[a:b]
        if len(ring) < 3:
            continue
        # Shapefile convention: outer rings clockwise (negative area), holes counter-clockwise.
        if signed_area(ring) > 0:
            holes.append(ring)
        else:
            draw.polygon([to_px(*p) for p in ring], fill=0)

for ring in holes:  # lakes/inland seas cut out of land polygons
    draw.polygon([to_px(*p) for p in ring], fill=255)

img = img.resize((W, H), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.8))
img.save(out, optimize=True)
print(f"→ {out} {W}x{H}")
