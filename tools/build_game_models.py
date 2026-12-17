"""Models for units the Tacview packs do not have, built from the game's own prefabs (first used for Update 0.35:
C-75 Mercator, Q-4D Hammerhead, HLT TBM Launcher, HLT Nuclear TBM Launcher).

    PYTHONPATH=<folder with numpy> <venv with UnityPy>/bin/python tools/build_game_models.py \
        --data <NuclearOptionServer_Data> --out assets/models-game "CargoJet1=C-75 Mercator" ...
    ... --list CargoJet1          prints what would be drawn (node, mesh, triangles) without writing anything

Each argument is `<prefab name in resources.assets>=<recorded Name>[,<other recorded Name>]`. The prefab's visible meshes
(enabled renderers, first LOD only, no colliders, no destroyed or damage variants) are flattened into one mesh in the
prefab's own frame, converted from Unity (x right, y up, z forward, left handed) to the viewer (nose to -z, up +y) by
mirroring z and turning the triangles round, and written as <out>/<key>.glb plus <out>/index.json (the same layout as
assets/models-tacview/index.json). Meshes come from the dedicated server's files (the game keeps meshes there; its
big textures are emptied), so no colours: the viewer paints them in the side colour.
"""
import argparse
import json
import os
import re
import struct
import sys

import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

SKIP = re.compile(r"(LOD[1-9]|collider|destroyed|damage|wreck|debris|shadow|wake|flare|light|glow|smoke|fx|trail|cam)", re.I)


def quat_matrix(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0],
                     [0, 0, 0, 1]])


def local_matrix(t):
    p, q, s = t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale
    m = np.eye(4)
    m[:3, 3] = (p.x, p.y, p.z)
    r = quat_matrix((q.x, q.y, q.z, q.w))
    sc = np.diag([s.x, s.y, s.z, 1.0])
    return m @ r @ sc


class Prefabs:
    def __init__(self, data):
        self.env = UnityPy.load(os.path.join(data, "resources.assets"))
        self.byid = {o.path_id: o for o in self.env.objects}
        self.roots = {}
        for o in self.env.objects:
            if o.type.name == "GameObject":
                self.roots.setdefault(o.peek_name(), []).append(o.path_id)

    def comps(self, go):
        out = {}
        for c in go.m_Component:
            o = self.byid.get(c.component.path_id)
            if o is not None:
                out.setdefault(o.type.name, []).append(o)
        return out

    def geometry(self, ptr):
        """(mesh, vertices, triangles) of a mesh pointer, or None when the file has no geometry for it."""
        if not ptr.path_id or ptr.path_id not in self.byid:
            return None
        try:
            mesh = ptr.read()
            h = MeshHandler(mesh)
            h.process()
            v = np.array(h.m_Vertices, dtype=np.float64)
            if v.ndim != 2 or not len(v):
                return None
            tri = np.concatenate([np.array(t, dtype=np.int64).reshape(-1, 3) for t in h.get_triangles() if len(t)])
            return (mesh, v, tri) if len(tri) else None
        except Exception:
            return None

    def parts(self, root_id):
        """[(node name, mesh name, vertices (n,3) in the prefab frame, triangles (m,3))] of what is drawn."""
        root = self.byid[root_id].read()
        if "Transform" not in self.comps(root):
            return []
        out = []
        self.seen = set()
        self.walk(root, np.eye(4), out, "", True)
        return out

    def walk(self, go, parent, out, path, is_root):
        cs = self.comps(go)
        tr = cs["Transform"][0].read()
        m = np.eye(4) if is_root else parent @ local_matrix(tr)
        here = path + "/" + go.m_Name
        lod_skip = set()
        if "LODGroup" in cs:
            lods = cs["LODGroup"][0].read().m_LODs
            for lod in lods[1:]:
                for r in lod.renderers:
                    if r.renderer.path_id:
                        lod_skip.add(r.renderer.path_id)
        if go.m_IsActive and not SKIP.search(go.m_Name) and "MeshRenderer" in cs or "MeshCollider" in cs and go.m_IsActive and not SKIP.search(go.m_Name):
            rend = cs["MeshRenderer"][0] if "MeshRenderer" in cs else None
            visible = rend is None or (rend.read().m_Enabled and rend.path_id not in lod_skip)
            if visible:
                # the drawn mesh; the dedicated server often has no data for it (only the collision meshes are kept), then
                # the node's collider mesh stands in for it
                cands = []
                if "MeshFilter" in cs:
                    cands.append(cs["MeshFilter"][0].read().m_Mesh)
                if "MeshCollider" in cs:
                    cands += [c.read().m_Mesh for c in cs["MeshCollider"]]
                drawn = False
                for ptr in cands:
                    g = self.geometry(ptr)
                    if g is None:
                        continue
                    mesh, v, tri = g
                    key = (ptr.path_id, tuple(np.round(m, 2).ravel()))
                    if key not in self.seen:
                        self.seen.add(key)
                        w = (m @ np.c_[v[:, :3], np.ones(len(v))].T).T[:, :3]
                        out.append((here, mesh.m_Name, w, tri))
                    drawn = True
                    if "colmesh" not in mesh.m_Name:
                        break              # the drawn mesh itself; otherwise take every collider (a wing root has two)
                if not drawn and "gear" not in here:
                    # no mesh at all: a box collider's box (a vehicle's body or launcher is often only that)
                    for bc in cs.get("BoxCollider", []):
                        bc = bc.read()
                        c, s = bc.m_Center, bc.m_Size
                        hx, hy, hz = s.x / 2, s.y / 2, s.z / 2
                        corners = np.array([[c.x + sx * hx, c.y + sy * hy, c.z + sz * hz] for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)])
                        tri = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
                        w = (m @ np.c_[corners, np.ones(8)].T).T[:, :3]
                        out.append((here, "box", w, tri))
        for ch in tr.m_Children:
            c = ch.read()
            self.walk(self.byid[c.m_GameObject.path_id].read(), m, out, here, False)


# Wings stored folded in the prefab, as it stands parked: node name part -> (hinge x, hinge y, degrees about the nose axis)
UNFOLD = {"UCAV1": {"/wing_L": (-1.37, -0.05, 90), "/wing_R": (1.37, -0.05, -90)}}


def unfold(prefab, parts):
    out = []
    for node, mesh, v, tri in parts:
        for key, (hx, hy, deg) in UNFOLD.get(prefab, {}).items():
            if key in node:
                a, p = np.radians(deg), v.copy()
                x, y = v[:, 0] - hx, v[:, 1] - hy
                p[:, 0] = hx + x * np.cos(a) - y * np.sin(a)
                p[:, 1] = hy + x * np.sin(a) + y * np.cos(a)
                v = p
        out.append((node, mesh, v, tri))
    return out


def read_obj(path):
    """A Tacview pack mesh (nose to -z already) as one part in the prefab frame."""
    vs, ts = [], []
    for line in open(path, errors="replace"):
        s = line.split()
        if s[:1] == ["v"]:
            vs.append([float(x) for x in s[1:4]])
        elif s[:1] == ["f"]:
            i = [int(x.split("/")[0]) for x in s[1:]]
            i = [k - 1 if k > 0 else len(vs) + k for k in i]
            ts += [[i[0], i[k + 1], i[k]] for k in range(1, len(i) - 1)]
    v = np.array(vs)
    v[:, 2] = -v[:, 2]
    return ("/" + os.path.basename(path), "pack", v, np.array(ts))


def to_glb(parts, path):
    pos, idx, base = [], [], 0
    for _, _, v, tri in parts:
        p = v.copy()
        p[:, 2] = -p[:, 2]                      # Unity forward +z -> viewer nose -z
        pos.append(p)
        idx.append(tri[:, [0, 2, 1]] + base)    # mirrored, so turn the triangles round
        base += len(v)
    pos = np.concatenate(pos).astype(np.float32)
    idx = np.concatenate(idx).astype(np.uint32)
    f = pos[idx]
    n = np.cross(f[:, 1] - f[:, 0], f[:, 2] - f[:, 0])
    nrm = np.zeros_like(pos)
    for k in range(3):
        np.add.at(nrm, idx[:, k], n)
    ln = np.linalg.norm(nrm, axis=1, keepdims=True)
    nrm = (nrm / np.where(ln == 0, 1, ln)).astype(np.float32)
    pb, nb, ib = pos.tobytes(), nrm.tobytes(), idx.tobytes()
    blob = pb + nb + ib
    js = {"asset": {"version": "2.0", "generator": "Nuclear Option Viewer tools/build_game_models.py"},
          "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
          "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2}]}],
          "buffers": [{"byteLength": len(blob)}],
          "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(pb), "target": 34962},
                          {"buffer": 0, "byteOffset": len(pb), "byteLength": len(nb), "target": 34962},
                          {"buffer": 0, "byteOffset": len(pb) + len(nb), "byteLength": len(ib), "target": 34963}],
          "accessors": [{"bufferView": 0, "componentType": 5126, "count": len(pos), "type": "VEC3",
                         "min": pos.min(0).tolist(), "max": pos.max(0).tolist()},
                        {"bufferView": 1, "componentType": 5126, "count": len(pos), "type": "VEC3"},
                        {"bufferView": 2, "componentType": 5125, "count": len(idx) * 3, "type": "SCALAR"}]}
    j = json.dumps(js, separators=(",", ":")).encode()
    j += b" " * (-len(j) % 4)
    blob += b"\0" * (-len(blob) % 4)
    total = 12 + 8 + len(j) + 8 + len(blob)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(j), 0x4E4F534A) + j)
        fh.write(struct.pack("<II", len(blob), 0x004E4942) + blob)
    return pos, len(idx) // 3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default="assets/models-game")
    ap.add_argument("--chassis", action="append", default=[], help="Prefab=file.obj: that Tacview pack mesh instead of the prefab's cab")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("items", nargs="+", help="PrefabName=Recorded Name[,Other Name]")
    a = ap.parse_args()
    pf = Prefabs(a.data)
    index_path = os.path.join(a.out, "index.json")
    index = json.load(open(index_path)) if os.path.exists(index_path) and not a.list else {"models": {}, "aliases": {}, "credits": {
        "game": {"title": "Nuclear Option game files", "text": "Models built from the Nuclear Option game files, used with the developers' OK."}}}
    for item in a.items:
        prefab, _, names = item.partition("=")
        ids = pf.roots.get(prefab) or sys.exit(f"no prefab {prefab}")
        best = max(((pid, pf.parts(pid)) for pid in ids), key=lambda t: sum(len(p[3]) for p in t[1]))
        parts = unfold(prefab, best[1])
        for c in a.chassis:
            name, _, obj = c.partition("=")
            if name == prefab:
                parts = [read_obj(obj)] + [q for q in parts if "cab" not in q[1]]
        print(f"{prefab}: prefab object {best[0]}, {len(parts)} meshes, {sum(len(p[3]) for p in parts)} triangles")
        if a.list:
            for node, mesh, v, tri in parts:
                print(f"   {node}  [{mesh}]  {len(tri)} tris")
            continue
        os.makedirs(a.out, exist_ok=True)
        pos, tris = to_glb(parts, os.path.join(a.out, prefab + ".glb"))
        lo, hi = pos.min(0), pos.max(0)
        kind = "plane" if re.search(r"jet|ucav|fighter|bomber|heli", prefab, re.I) else "ground"
        index["models"][prefab] = {"file": prefab + ".glb", "kind": kind, "tris": tris,
                                   "size": {"len": round(float(hi[2] - lo[2]), 2), "wid": round(float(hi[0] - lo[0]), 2), "hgt": round(float(hi[1] - lo[1]), 2)},
                                   "source": "game", "names": [n for n in names.split(",") if n]}
        for n in names.split(","):
            if n:
                index["aliases"][n] = prefab
        print("  size", index["models"][prefab]["size"])
    if not a.list:
        json.dump(index, open(index_path, "w"), indent=1)


if __name__ == "__main__":
    main()
