"""Models for names the older Tacview packs do not have, from the game developers' own Tacview pack
(github.com/Shockfront-Studios/Nuclear-Option-Tacview-Assets, release 0.35, copyright Shockfront Studios, used with
their OK to Tomo). Replaces the collision mesh stand-ins of build_game_models.py.

    python tools/build_dev_pack_models.py PACK NAMES.json [--out assets/models-game]

PACK is the unzipped release (Meshes/*.obj), read as data only. NAMES.json is the live feed converter's table:
{"<mesh>": [recorded Name, Type, call sign]}. A mesh is taken when its recorded Name has no model in
assets/models-tacview. Needs numpy.
"""
import argparse
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_tacview_models as t

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COPYRIGHT = "Copyright (c) 2026 Shockfront Studios. All rights reserved."
# bridges between the habitats: the game's own recorder numbers them
EXTRA = {"HabitatBridge1": ["HabitatBridge1"] + [f"HabitatBridge1 ({i})" for i in range(1, 8)]}


def kind(type_):
    for word, k in (("Rotorcraft", "heli"), ("Air+", "plane"), ("Sea+", "ship"), ("Building", "building"),
                    ("Weapon", "weapon"), ("Projectile", "weapon"), ("Misc", "weapon")):
        if word in type_:
            return k
    return "ground"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pack")
    ap.add_argument("names")
    ap.add_argument("--out", default=os.path.join(ROOT, "assets", "models-game"))
    a = ap.parse_args()
    old = json.load(open(os.path.join(ROOT, "assets", "models-tacview", "index.json")))
    have = lambda n: old["aliases"].get(n, n) in old["models"]
    table = json.load(open(a.names))
    table = table.get("names", table)
    os.makedirs(a.out, exist_ok=True)
    for f in glob.glob(os.path.join(a.out, "*.glb")):
        os.remove(f)
    index = {"models": {}, "aliases": {}, "credits": {"game": {
        "title": "Nuclear Option Tacview Assets", "author": "Shockfront Studios",
        "url": "https://github.com/Shockfront-Studios/Nuclear-Option-Tacview-Assets", "text": COPYRIGHT}}}
    rows = {k: v for k, v in table.items() if isinstance(v, list) and len(v) >= 2 and isinstance(v[0], str)}
    for k in EXTRA:
        rows.setdefault(k, [k, "Ground+Static+Building", ""])
    for key, row in sorted(rows.items()):
        obj = os.path.join(a.pack, "Meshes", key + ".obj")
        names = [n for n in dict.fromkeys([row[0], key, *EXTRA.get(key, [])]) if n and n != "???" and not have(n)]
        if not names or have(row[0]) or not os.path.exists(obj):
            if names and not have(row[0]):
                print("no mesh in the pack:", key, row)
            continue
        parts = t.prepare(*t.read_obj(obj))
        parts, _, _ = t.fix_inside_out(parts)
        pos, nrm, col, idx = t.vertex_buffers(parts)
        t.write_glb(os.path.join(a.out, key + ".glb"), key, pos, nrm, col, idx, COPYRIGHT)
        s = pos.max(0) - pos.min(0)
        index["models"][key] = {"file": key + ".glb", "kind": kind(row[1]), "tris": len(idx) // 3,
                                "size": {"len": round(float(s[2]), 2), "wid": round(float(s[0]), 2), "hgt": round(float(s[1]), 2)},
                                "source": "game", "names": names}
        for n in names:
            index["aliases"].setdefault(n, key)
        print(f"{key}: {names} {len(idx) // 3} tris {index['models'][key]['size']}")
    json.dump(index, open(os.path.join(a.out, "index.json"), "w"), indent=1)


if __name__ == "__main__":
    main()
