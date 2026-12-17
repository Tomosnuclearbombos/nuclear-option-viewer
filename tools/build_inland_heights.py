"""Height grid for a Nuclear Option map made straight from the game's terrain meshes (first used for Inverno Highlands,
game key Inland, MapId NuclearOption.Terrain_inland1, game build 27462488 / Unity 6).

    PYTHONPATH=<folder with numpy> <venv with UnityPy>/bin/python tools/build_inland_heights.py \
        --data /var/tmp/nost-fresh-27462488-tomo/NuclearOptionServer_Data --out <folder>

Reads (read only): sharedassets8.assets and its .resS (the terrain_inland1_xNyM meshes) and level8 (where the tiles sit).
The tiles hang under a "rotate180" object at y -100 (yaw 180), each at a local (x, z) of 61440 - 40960 i, -61440 + 40960 j,
so game world x = -(tileX + vx), z = -(tileZ + vz), y = vy - 100 (the game's sea is the plane y = 0).

Writes <out>/height.i16.gz (int16 metres, row 0 = north, col 0 = west, 40 m spacing, 4097 x 4097) and <out>/heights.json.
Samples with no terrain triangle are open sea (-100, the sea floor) unless enclosed by ground (a slot the game fills with a
road or airfield pad), which is filled from its neighbours.
"""
import argparse
import gzip
import json
import os
import re
import sys

import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

HALF = 81920.0
STEP = 20.0
N = 8193
TILE = 40960.0
Y_OFFSET = -100.0
SEA_FLOOR = -100


def tile_origin(i, j):
    """tile x{i}y{j}: where its mesh origin sits in the game world (x east, z north), before adding a vertex."""
    return -(61440.0 - TILE * i), -(-61440.0 + TILE * j)


def rasterize(grid, u, w, h, tri):
    """write the height of every triangle onto the grid samples it covers (u = col, w = row, in samples)."""
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
    ua, ub, uc, wa, wb, wc = u[a], u[b], u[c], w[a], w[b], w[c]
    den = (wb - wc) * (ua - uc) + (uc - ub) * (wa - wc)
    ok = np.abs(den) > 1e-9
    umin = np.ceil(np.minimum(np.minimum(ua, ub), uc)).astype(np.int64)
    umax = np.floor(np.maximum(np.maximum(ua, ub), uc)).astype(np.int64)
    wmin = np.ceil(np.minimum(np.minimum(wa, wb), wc)).astype(np.int64)
    wmax = np.floor(np.maximum(np.maximum(wa, wb), wc)).astype(np.int64)
    nu, nw = umax - umin + 1, wmax - wmin + 1
    ok &= (nu > 0) & (nw > 0)
    idx = np.nonzero(ok)[0]
    idx = idx[np.argsort(np.maximum(nu[idx], nw[idx]), kind="stable")]
    for s in range(0, len(idx), 200000):
        t = idx[s:s + 200000]
        ku, kw = int(nu[t].max()), int(nw[t].max())
        for di in range(ku):
            for dj in range(kw):
                m = (di < nu[t]) & (dj < nw[t])
                if not m.any():
                    continue
                q = t[m]
                x, y = umin[q] + di, wmin[q] + dj
                l1 = ((wb[q] - wc[q]) * (x - uc[q]) + (uc[q] - ub[q]) * (y - wc[q])) / den[q]
                l2 = ((wc[q] - wa[q]) * (x - uc[q]) + (ua[q] - uc[q]) * (y - wc[q])) / den[q]
                l3 = 1 - l1 - l2
                e = -1e-6
                inside = (l1 >= e) & (l2 >= e) & (l3 >= e) & (x >= 0) & (x < N) & (y >= 0) & (y < N)
                if not inside.any():
                    continue
                q, x, y, l1, l2, l3 = q[inside], x[inside], y[inside], l1[inside], l2[inside], l3[inside]
                hv = l1 * h[a[q]] + l2 * h[b[q]] + l3 * h[c[q]]
                cur = grid[y, x]
                grid[y, x] = np.where(np.isnan(cur), hv, np.maximum(cur, hv))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="NuclearOptionServer_Data of the new build")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    env = UnityPy.load(os.path.join(a.data, "sharedassets8.assets"))
    grid = np.full((N, N), np.nan, dtype=np.float32)
    seen = 0
    for o in env.objects:
        if o.type.name != "Mesh":
            continue
        name = o.peek_name()
        m = re.fullmatch(r"terrain_inland1_x(\d)y(\d)", name)
        if not m:
            continue
        i, j = int(m.group(1)), int(m.group(2))
        hnd = MeshHandler(o.read())
        hnd.process()
        v = np.array(hnd.m_Vertices, dtype=np.float64)
        tri = np.array(hnd.get_triangles()[0], dtype=np.int64).reshape(-1, 3)
        ox, oz = tile_origin(i, j)
        wx, wz, wy = ox - v[:, 0], oz - v[:, 2], v[:, 1] + Y_OFFSET
        rasterize(grid, (wx + HALF) / STEP, (HALF - wz) / STEP, wy, tri)
        seen += 1
        print(f"tile x{i}y{j}: {len(v)} vertices, {len(tri)} triangles", file=sys.stderr, flush=True)
    if seen != 16:
        sys.exit(f"found {seen} tiles, expected 16")
    nan = np.isnan(grid)
    print(f"samples without a triangle: {nan.mean() * 100:.1f}%", file=sys.stderr)
    sea = open_sea(nan)
    holes = nan & ~sea
    print(f"open sea {sea.mean() * 100:.1f}%, slots filled from neighbours {holes.mean() * 100:.2f}%", file=sys.stderr)
    grid[sea] = SEA_FLOOR
    fill_holes(grid, holes)
    grid = grid[::2, ::2]        # 40 m spacing: the 20 m grid is 51 MB zipped, too much for a web page
    hh = np.ascontiguousarray(np.floor(grid + 0.5), dtype="<i2")
    with gzip.open(os.path.join(a.out, "height.i16.gz"), "wb", compresslevel=9) as f:
        f.write(hh.tobytes())
    info = {"cols": hh.shape[1], "rows": hh.shape[0], "step": int(STEP * 2), "min": int(hh.min()), "max": int(hh.max()),
            "x0": -int(HALF), "x1": int(HALF), "z0": -int(HALF), "z1": int(HALF)}
    json.dump(info, open(os.path.join(a.out, "heights.json"), "w"), indent=1)
    print(info, file=sys.stderr)


def open_sea(nan):
    """the part of the no-triangle samples that joins the map edge: open sea (the rest are slots inside the land).
    Works on 16 x 16 blocks that are empty all through, so a ragged edge or a thin seam does not connect them."""
    k = 16
    n = (nan.shape[0] // k) * k
    blocks = nan[:n, :n].reshape(n // k, k, n // k, k).all(axis=(1, 3))
    reach = np.zeros_like(blocks)
    reach[0, :] = blocks[0, :]
    reach[-1, :] |= blocks[-1, :]
    reach[:, 0] |= blocks[:, 0]
    reach[:, -1] |= blocks[:, -1]
    while True:
        grow = reach.copy()
        grow[1:, :] |= reach[:-1, :]
        grow[:-1, :] |= reach[1:, :]
        grow[:, 1:] |= reach[:, :-1]
        grow[:, :-1] |= reach[:, 1:]
        grow &= blocks
        if (grow == reach).all():
            break
        reach = grow
    big = np.kron(reach, np.ones((k, k), dtype=bool))
    out = np.zeros_like(nan)
    out[:n, :n] = nan[:n, :n] & big
    return out


def fill_holes(grid, holes):
    """fill slot samples: first from known neighbours outward, then smooth them (Laplace) without touching the rest."""
    ys, xs = np.nonzero(holes)
    known = ~holes
    todo = np.ones(len(ys), dtype=bool)
    val = grid.copy()
    val[holes] = 0
    cnt = known.astype(np.float32)
    while todo.any():
        y, x = ys[todo], xs[todo]
        s = np.zeros(len(y), np.float32)
        c = np.zeros(len(y), np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            yy, xx = np.clip(y + dy, 0, N - 1), np.clip(x + dx, 0, N - 1)
            s += val[yy, xx] * cnt[yy, xx]
            c += cnt[yy, xx]
        got = c > 0
        yi, xi = y[got], x[got]
        val[yi, xi] = s[got] / c[got]
        cnt[yi, xi] = 1
        idx = np.nonzero(todo)[0]
        todo[idx[got]] = False
        if not got.any():
            val[y, x] = SEA_FLOOR
            break
    for _ in range(60):
        s = np.zeros(len(ys), np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            s += val[np.clip(ys + dy, 0, N - 1), np.clip(xs + dx, 0, N - 1)]
        val[ys, xs] = s / 4
    grid[holes] = val[holes]

if __name__ == "__main__":
    main()
