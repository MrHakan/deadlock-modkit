#!/usr/bin/env python3
"""Write tools/dlmod/trainer/clips.json: how the web trainer's heroes stand, run, shoot and hit.

The clips are Quaternius' Universal Animation Library 1 and 2 (Standard), released as CC0, which allows
keeping them here. They hold none of the game's own animations: those stay on the player's computer.
Only how the bones move is taken, under the names the game's heroes have for them. Needed only to take
other clips from the libraries:

    python tools/update_trainer_clips.py [folder with the two zips, else they are downloaded]
"""
import base64
import io
import json
import pathlib
import re
import struct
import sys
import urllib.request
import zipfile

import numpy as np

SOURCE = "https://opengameart.org/sites/default/files/"
ZIPS = ["universal_animation_librarystandard.zip", "universal_animation_library_2standard.zip"]
GLB = re.compile(r"(AnimationLibrary_Godot|UAL2)_Standard\.glb$")
OUT = pathlib.Path(__file__).parent / "dlmod/trainer/clips.json"
ABOUT = "Universal Animation Library 1 and 2 by Quaternius (quaternius.com), CC0 1.0"

# What the page shows, the clip that shows it, and the part of it to take in seconds.
CLIPS = {
    "rest": ("Idle_Loop",), "ready": ("Pistol_Idle_Loop",), "aim": ("Pistol_Aim_Neutral",), "run": ("Jog_Fwd_Loop",), "jog": ("Sprint_Loop",),
    "air": ("Jump_Loop",), "dash": ("Roll", 0.05, 1.15), "light": ("Punch_Jab",), "heavy": ("Punch_Cross",), "slash": ("Sword_Regular_A",), "strike": ("Sword_Attack", 0.1, 1.2),
    "parry": ("Sword_Block",), "reload": ("Pistol_Reload",), "use": ("OverhandThrow", 0.1, 1.1), "cast": ("Spell_Simple_Shoot",), "stun": ("Zombie_Idle_Loop",), "sleep": ("Zombie_Idle_Loop",), "lift": ("Swim_Idle_Loop",),
}
QUICK = re.compile(r"^(run|jog|light|heavy|slash|strike|dash)$")  # 24 frames a second of these, 12 of the rest

# The libraries' bones under the heroes' names.
SIDE = {"clavicle": ("shoulder", "clavicle"), "arm_upper": ("upper_arm", "upperarm"), "arm_lower": ("forearm", "lowerarm"), "hand": ("hand", "hand"),
        "leg_upper": ("thigh", "thigh"), "leg_lower": ("shin", "calf"), "ankle": ("foot", "foot"), "ball": ("toe", "ball")}
MIDDLE = {"pelvis": ("hips", "pelvis"), "spine_0": ("spine.001", "spine_01"), "spine_1": ("spine.002", "spine_02"), "spine_2": ("spine.003", "spine_03"),
          "neck_0": ("neck", "neck_01"), "head": ("head", "Head")}
BONES = list(MIDDLE) + [f"{b}_{s}" for s in "LR" for b in SIDE]
KNOWN = {}
for bone, (first, second) in MIDDLE.items():
    KNOWN["DEF-" + first] = KNOWN[second] = bone
for bone, (first, second) in SIDE.items():
    for s in "LR":
        KNOWN[f"DEF-{first}.{s}"] = KNOWN[f"{second}_{s.lower()}"] = f"{bone}_{s}"

WIDTH = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}


def accessor(gltf, body, i):
    a = gltf["accessors"][i]
    if a["componentType"] != 5126 or a.get("sparse"):
        raise SystemExit("the libraries' tracks are not plain floats any more")
    view, width = gltf["bufferViews"][a["bufferView"]], WIDTH[a["type"]]
    start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
    return np.frombuffer(body, "<f4", a["count"] * width, start).reshape(-1, width).astype(float)


def times(a, b):
    """The turn b and then the turn a, for quaternions x y z w."""
    ax, ay, az, aw = np.moveaxis(a, -1, 0)
    bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([ax * bw + aw * bx + ay * bz - az * by, ay * bw + aw * by + az * bx - ax * bz, az * bw + aw * bz + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz], -1)


def turn(q, v):
    t = 2 * np.cross(q[..., :3], v)
    return v + q[..., 3:] * t + np.cross(q[..., :3], t)


def track(keys, values, at, kind, turns):
    k = np.clip(np.searchsorted(keys, at, side="right") - 1, 0, len(keys) - 1)
    after = np.minimum(k + 1, len(keys) - 1)
    a, b = values[k], values[after]
    if kind == "STEP":
        return a
    gap = keys[after] - keys[k]
    part = np.clip(np.where(gap > 0, (at - keys[k]) / np.where(gap > 0, gap, 1), 0), 0, 1)[:, None]
    if turns:
        b = np.where((a * b).sum(1, keepdims=True) < 0, -b, b)
    out = a + (b - a) * part
    return out / np.linalg.norm(out, axis=1, keepdims=True) if turns else out


class Library:
    def __init__(self, data):
        length = struct.unpack("<I", data[12:16])[0]
        self.gltf, self.body = json.loads(data[20:20 + length]), data[28 + length:]
        self.nodes = self.gltf["nodes"]
        self.parent = {c: i for i, n in enumerate(self.nodes) for c in n.get("children", [])}
        self.at = {KNOWN[n["name"]]: i for i, n in enumerate(self.nodes) if n.get("name") in KNOWN}
        self.clips = {a["name"]: a for a in self.gltf.get("animations", [])}

    def world(self, name=None, at=np.zeros(1)):
        """How each of the heroes' bones is turned, and where the hips, feet and hands are."""
        tracks = {}
        for c in self.clips[name]["channels"] if name else []:
            s = self.clips[name]["samplers"][c["sampler"]]
            tracks[c["target"]["node"], c["target"]["path"]] = track(
                accessor(self.gltf, self.body, s["input"])[:, 0], accessor(self.gltf, self.body, s["output"]), at, s.get("interpolation"), c["target"]["path"] == "rotation")
        seen = {}

        def go(i):
            if i is None:
                return np.tile([0.0, 0, 0, 1], (len(at), 1)), np.zeros((len(at), 3))
            if i not in seen:
                q, p = go(self.parent.get(i))
                n = self.nodes[i]
                turned = tracks.get((i, "rotation"), np.array([n.get("rotation", [0, 0, 0, 1])], float))
                moved = tracks.get((i, "translation"), np.array([n.get("translation", [0, 0, 0])], float))
                seen[i] = times(q, np.broadcast_to(turned, q.shape)), p + turn(q, np.broadcast_to(moved, p.shape))
            return seen[i]
        return {b: go(self.at[b]) for b in BONES}


def pack(values, scale):
    """Whole numbers, each as its difference from the frame before: that compresses well."""
    whole = np.round(values * scale).astype(np.int64)
    whole[1:] = whole[1:] - whole[:-1].copy()
    return base64.b64encode(whole.astype("<i2").tobytes()).decode()


def main():
    folder, libraries = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None, []
    for name in ZIPS:
        data = (folder / name).read_bytes() if folder else urllib.request.urlopen(SOURCE + name, timeout=120).read()
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            libraries.append(Library(z.read(next(n for n in z.namelist() if GLB.search(n)))))
    still = libraries[0].world()
    out = {"about": ABOUT, "bones": BONES, "still": {
        "turns": [round(float(v), 5) + 0.0 for b in BONES for v in still[b][0][0]], "spots": [round(float(v), 4) + 0.0 for b in BONES for v in still[b][1][0]]}, "clips": {}}
    for shows, (name, *part) in CLIPS.items():
        library = next(x for x in libraries if name in x.clips)
        long = max(accessor(library.gltf, library.body, s["input"])[-1, 0] for s in library.clips[name]["samplers"])
        start, end = part or (0, long)
        frames = max(2, round((end - start) * (24 if QUICK.match(shows) else 12)) + 1)
        world = library.world(name, np.linspace(start, end, frames))
        rest = library.world()
        turns = []
        for b in BONES:  # from how the bone is turned in the T pose to how it is now
            q = times(world[b][0], rest[b][0] * [-1, -1, -1, 1])
            for f in range(len(q)):
                if (q[f] * (q[f - 1] if f else [0, 0, 0, 1])).sum() < 0:
                    q[f] = -q[f]
            turns.append(q)
        low = np.minimum(world["ball_L"][1][:, 1] - rest["ball_L"][1][:, 1], world["ball_R"][1][:, 1] - rest["ball_R"][1][:, 1])
        hips = world["pelvis"][1] - rest["pelvis"][1]
        out["clips"][shows] = {"time": round(float(end - start), 4), "frames": frames, "turns": pack(np.concatenate(turns, 1), 16000),
                               "hips": pack(np.concatenate([hips, low[:, None]], 1), 8000)}
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
