"""Stand-in pictures for a map whose real ones are not available: a shaded relief picture and a tactical style grey one,
drawn from the height grid (made by tools/build_inland_heights.py). Used for Inverno Highlands (build 27462488) because the
dedicated server build has every big texture emptied (size 0): terrain_inland_map and terrain_inland1_basecolor_x*y* are
only in the game client. Replace these with the game's own pictures once the client files are at hand.

    python3 tools/build_inland_picture.py <folder with height.i16.gz and heights.json> <out folder, assets/maps/inverno>

Writes overview.jpg and tactical.png (4096 x 4096, 40 m per pixel, same area as the heights: x and z +-81920 m) and meta.json.
"""
import gzip
import json
import os
import sys

import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(SRC, "heights.json")))
n = info["cols"]
h = np.frombuffer(gzip.open(os.path.join(SRC, "height.i16.gz")).read(), "<i2").reshape(n, n).astype(np.float32)
step = float(info["step"])
c = (h[:-1, :-1] + h[1:, :-1] + h[:-1, 1:] + h[1:, 1:]) / 4          # one value per pixel (cell centre), 4096 x 4096
gy, gx = np.gradient(c, step)                                         # rows run north to south, so +y is south
slope = np.degrees(np.arctan(np.hypot(gx, gy)))
az, alt = np.radians(315), np.radians(42)
# light from the north west: surface normal (-gx, 1, -gy) in (east, up, south)
nx, ny, nz = -gx * 1.6, np.ones_like(gx), -gy * 1.6
ln = np.sqrt(nx * nx + ny * ny + nz * nz)
lx, ly, lz = -np.sin(az) * np.cos(alt), np.sin(alt), np.cos(az) * np.cos(alt) * -1
shade = np.clip((nx * lx + ny * ly + nz * lz) / ln, 0, 1)
shade = (shade - 0.25) / 0.6

ramp_h = np.array([0, 60, 250, 700, 1150, 1550, 1900, 2300, 2600], np.float32)
ramp_c = np.array([(176, 168, 128), (128, 140, 84), (96, 120, 64), (96, 112, 68), (122, 108, 82), (138, 126, 112),
                   (176, 172, 168), (226, 228, 232), (250, 250, 252)], np.float32)
col = np.stack([np.interp(c, ramp_h, ramp_c[:, k]) for k in range(3)], -1)
rock = np.clip((slope - 28) / 14, 0, 1)[..., None]
col = col * (1 - rock) + np.array([118, 112, 106], np.float32) * rock
lit = col * (0.5 + 0.7 * shade)[..., None]
water = c <= 0
depth = np.clip(-c / 100, 0, 1)
sea = np.stack([np.interp(depth, [0, 1], [(70, 118, 152)[k], (22, 52, 92)[k]]) for k in range(3)], -1)
rgb = np.where(water[..., None], sea, lit)
os.makedirs(OUT, exist_ok=True)
Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(os.path.join(OUT, "overview.jpg"), quality=88)

grey = np.clip(70 + 150 * shade + 30 * rock[..., 0], 0, 255)
coast = water != np.roll(water, 1, 0)
coast |= water != np.roll(water, 1, 1)
grey = np.where(water, 0, grey)
grey = np.where(coast, 255, grey)
Image.fromarray(grey.astype(np.uint8)).save(os.path.join(OUT, "tactical.png"), optimize=True)

meta = {
    "key": "inverno", "mapId": "NuclearOption.Terrain_inland1", "name": "Inverno Highlands",
    "x0": -81920, "x1": 81920, "z0": -81920, "z1": 81920,
    "height": {"file": "height.i16.gz", "cols": n, "rows": n, "step": int(step), "min": info["min"], "max": info["max"],
               "note": "int16 metres, row 0 = north (z1), col 0 = west (x0)"},
    "overview": {"file": "overview.jpg", "width": 4096, "height": 4096},
    "tactical": {"file": "tactical.png"},
    "source": "Nuclear Option game data (terrain meshes of build 27462488); pictures drawn from the heights as a stand-in",
}
json.dump(meta, open(os.path.join(OUT, "meta.json"), "w"), indent=2)
print("done", rgb.shape, "land", round(float((~water).mean()) * 100, 1), "%")
