"""Hand-sculpted (SDF) stylized people for LATTICE, built in an A-pose that matches the rig.

Used as (a) the test bed for rigging/animation and (b) the non-AI fallback character set.
Everything is expressed as fractions of the body height H so one function serves all builds.
"""
import math

import bpy  # noqa: F401  (registers mathutils)
import numpy as np
from mathutils import Vector

from lattice_bl import Sculpt

ARM_ANGLE = 38.0  # degrees away from vertical (A-pose)


def skeleton(H=1.75, shoulder=0.105, hip=0.052, foot=0.07, leg=1.0):
    """Joint positions (Blender space: Z up, facing -Y, left = +X)."""
    a = math.radians(ARM_ANGLE)
    arm_dir = Vector((math.sin(a), 0.0, -math.cos(a)))
    J = {"_H": H}
    J["pelvis"] = Vector((0, 0.004 * H, 0.525 * H))
    J["spine"] = Vector((0, 0.006 * H, 0.60 * H))
    J["chest"] = Vector((0, 0.006 * H, 0.70 * H))
    J["neck"] = Vector((0, 0.008 * H, 0.825 * H))
    J["head"] = Vector((0, 0.004 * H, 0.868 * H))
    J["head_top"] = Vector((0, 0.004 * H, 1.0 * H))
    for s, sg in (("L", 1.0), ("R", -1.0)):
        sh = Vector((sg * shoulder * H, 0.006 * H, 0.795 * H))
        d = Vector((sg * arm_dir.x, 0, arm_dir.z))
        J[f"shoulder_{s}"] = sh
        J[f"elbow_{s}"] = sh + d * 0.158 * H
        J[f"wrist_{s}"] = sh + d * 0.300 * H
        J[f"tip_{s}"] = sh + d * 0.395 * H
        J[f"hip_{s}"] = Vector((sg * hip * H, 0.004 * H, 0.505 * H))
        J[f"knee_{s}"] = Vector((sg * (hip + (foot - hip) * 0.5) * H, -0.002 * H, 0.275 * H))
        J[f"ankle_{s}"] = Vector((sg * foot * H, 0.012 * H, 0.048 * H))
        J[f"toe_{s}"] = Vector((sg * foot * H, -0.105 * H, 0.014 * H))
    return J


DEFAULT = dict(
    H=1.75, skin="#e2b48c", hair="#1c1a1d", hair_style="short", top="#e86a2c", top2="#17a398", sleeves="long",
    bottom="#2f3440", legs="long", shoes="#f1f1ee", sole="#2a2a2a", build=1.0, belly=0.0, head=1.0,
    backpack=None, hat=None, coat=None, belt=None, mask=None, stripe=None, eyes="#1b1b1f", gloves=None,
)


def person(**kw):
    """Returns sculpt, verts, faces, colors, joints for one stylized person."""
    S = dict(DEFAULT)
    S.update(kw)
    H = S["H"]
    b = S["build"]
    J = skeleton(H)
    sc = Sculpt((-0.46 * H, -0.20 * H, -0.01), (0.46 * H, 0.22 * H, 1.08 * H), voxel=0.0105)
    h = lambda *v: tuple(x * H for x in v)

    top, bottom, skin = S["top"], S["bottom"], S["skin"]
    # torso
    sc.ellipsoid(h(0, 0.004, 0.505), h(0.100 * b, 0.072 * b, 0.075), bottom, k=0.02)
    sc.ellipsoid(h(0, 0.004, 0.60), h(0.094 * b, 0.068 * b + S["belly"] * 0.03, 0.095), top, k=0.02)
    if S["belly"]:
        sc.ellipsoid(h(0, -0.02 - S["belly"] * 0.02, 0.585), h(0.085 * b, 0.07 * b + S["belly"] * 0.04, 0.075), top, k=0.03)
    sc.ellipsoid(h(0, 0.006, 0.715), h(0.112 * b, 0.074 * b, 0.105), top, k=0.025)
    sc.capsule(J["shoulder_L"], J["shoulder_R"], 0.047 * H * b, color=top, k=0.02)
    # neck + head
    sc.capsule(h(0, 0.008, 0.80), h(0, 0.006, 0.868), 0.032 * H, color=skin, k=0.012)
    hs = S["head"]
    sc.ellipsoid(h(0, -0.002, 0.918), h(0.068 * hs, 0.076 * hs, 0.086 * hs), skin, k=0.012)
    sc.ellipsoid(h(0.068 * hs, 0.006, 0.915), h(0.010, 0.016, 0.024), skin, k=0.006)   # ears
    sc.ellipsoid(h(-0.068 * hs, 0.006, 0.915), h(0.010, 0.016, 0.024), skin, k=0.006)
    sc.ellipsoid(h(0, -0.078 * hs, 0.905), h(0.010, 0.012, 0.014), skin, k=0.008)      # nose
    # hair
    style = S["hair_style"]
    if style == "short":
        sc.ellipsoid(h(0, 0.016, 0.945), h(0.074 * hs, 0.080 * hs, 0.072 * hs), S["hair"], k=0.006)
    elif style == "bob":
        sc.ellipsoid(h(0, 0.014, 0.942), h(0.078 * hs, 0.084 * hs, 0.078 * hs), S["hair"], k=0.006)
        sc.ellipsoid(h(0, 0.040, 0.895), h(0.078 * hs, 0.058 * hs, 0.075 * hs), S["hair"], k=0.01)
    elif style == "bun":
        sc.ellipsoid(h(0, 0.018, 0.945), h(0.073 * hs, 0.080 * hs, 0.070 * hs), S["hair"], k=0.006)
        sc.ellipsoid(h(0, 0.085, 0.955), h(0.032, 0.032, 0.032), S["hair"], k=0.01)
    elif style == "thin":
        sc.ellipsoid(h(0, 0.030, 0.940), h(0.071 * hs, 0.070 * hs, 0.066 * hs), S["hair"], k=0.006)
    # arms
    sleeve = top
    fore = top if S["sleeves"] == "long" else skin
    upper_end = 1.0 if S["sleeves"] != "none" else 0.0
    for s in ("L", "R"):
        sh, el, wr, tip = J[f"shoulder_{s}"], J[f"elbow_{s}"], J[f"wrist_{s}"], J[f"tip_{s}"]
        sc.capsule(sh, el, 0.040 * H * b, 0.032 * H * b, color=sleeve if upper_end else skin, k=0.012)
        sc.capsule(el, wr, 0.031 * H * b, 0.024 * H * b, color=fore, k=0.008)
        hand_col = S["gloves"] or skin
        sc.capsule(wr, wr + (tip - wr) * 0.78, 0.026 * H, 0.021 * H, color=hand_col, k=0.006)
        thumb = wr + (tip - wr) * 0.35 + Vector((0, -0.022 * H, 0))
        sc.ellipsoid(tuple(thumb), h(0.012, 0.016, 0.02), hand_col, k=0.006)
    # legs
    low = bottom if S["legs"] == "long" else skin
    for s in ("L", "R"):
        hp, kn, an, toe = J[f"hip_{s}"], J[f"knee_{s}"], J[f"ankle_{s}"], J[f"toe_{s}"]
        sc.capsule(hp, kn, 0.060 * H * b, 0.045 * H * b, color=bottom, k=0.015)
        sc.capsule(kn, an + Vector((0, 0, 0.02 * H)), 0.043 * H * b, 0.030 * H * b, color=low, k=0.008)
        heel = Vector((an.x, an.y + 0.022 * H, 0.030 * H))
        sc.capsule(heel, Vector((toe.x, toe.y + 0.02 * H, 0.026 * H)), 0.030 * H, 0.027 * H, color=S["shoes"], k=0.008)
    sc.cut(Sculpt.f_box(h(0, 0, -0.05), h(1, 1, 0.05)))  # flat soles on z = 0

    # outfit extras
    if S["coat"]:
        shell = Sculpt.f_capsule(h(0, 0.004, 0.60), h(0, 0.004, 0.33), 0.100 * H * b, 0.130 * H * b)
        above_hem = Sculpt.f_box(h(0, 0, 0.345 + 1.0), h(1, 1, 1.0))
        inner = Sculpt.f_capsule(h(0, 0.004, 0.52), h(0, 0.004, 0.20), 0.070 * H * b, 0.112 * H * b)
        sc.add(Sculpt.f_sub(Sculpt.f_and(shell, above_hem), inner), S["coat"], k=0.01)   # open-bottom skirt
        sc.box(h(0, 0.01, 0.845), h(0.045, 0.045, 0.022), 0.012 * H, S["coat"], k=0.008)  # collar
    if S["backpack"]:
        sc.box(h(0, 0.108, 0.70), h(0.078, 0.042, 0.10), 0.03 * H, S["backpack"], k=0.01)
        sc.box(h(0, 0.150, 0.665), h(0.05, 0.012, 0.045), 0.008 * H, S["top2"], k=0.004)
    hat = S["hat"]
    if hat == "conical":
        outer = Sculpt.f_capsule(h(0, 0.004, 1.055), h(0, 0.004, 0.965), 0.006 * H, 0.170 * H)
        inner = Sculpt.f_capsule(h(0, 0.004, 1.030), h(0, 0.004, 0.930), 0.001, 0.160 * H)
        sc.add(Sculpt.f_sub(outer, inner), "#d9c38a", k=0.004)
    elif hat == "cap":
        sc.ellipsoid(h(0, 0.008, 0.965), h(0.076, 0.082, 0.052), S["top2"], k=0.006)
        sc.box(h(0, -0.085, 0.948), h(0.06, 0.045, 0.008), 0.006 * H, S["top2"], k=0.006)
    elif hat == "helmet":
        sc.ellipsoid(h(0, 0.01, 0.955), h(0.082, 0.090, 0.072), S["top2"], k=0.006)
    elif hat == "hood":
        sc.ellipsoid(h(0, 0.022, 0.93), h(0.084, 0.088, 0.094), S["coat"] or top, k=0.01)
    if S["mask"]:
        sc.ellipsoid(h(0, -0.030, 0.915), h(0.060, 0.058, 0.078), S["mask"], k=0.004)

    # ---- paint (no geometry)
    f = Sculpt
    if not S["mask"]:
        for sx in (1, -1):
            sc.paint(f.f_ellipsoid(h(sx * 0.027, -0.070, 0.925), h(0.0115, 0.02, 0.0135)), S["eyes"])
            sc.paint(f.f_box(h(sx * 0.027, -0.072, 0.946), h(0.016, 0.02, 0.0035)), S["hair"])
        sc.paint(f.f_box(h(0, -0.070, 0.880), h(0.018, 0.02, 0.003)), "#8c4a3c")
    else:
        sc.paint(f.f_box(h(0, -0.085, 0.915), h(0.0035, 0.02, 0.07)), "#d8b24a")  # gold seam down the mask
    if S["stripe"]:
        sc.paint(f.f_box(h(0, 0, 0.665), h(0.2, 0.2, 0.012)), S["stripe"])
        for s in ("L", "R"):
            el = J[f"elbow_{s}"]
            sc.paint(f.f_ellipsoid(tuple(el), h(0.05, 0.05, 0.014)), S["stripe"])
    if S["belt"]:
        sc.paint(f.f_box(h(0, 0, 0.548), h(0.2, 0.2, 0.011)), S["belt"])
    if S["coat"]:
        sc.paint(f.f_box(h(0, -0.1, 0.55), h(0.004, 0.08, 0.30)), "#d8b24a" if S["mask"] else "#222222")
    else:
        sc.paint(f.f_box(h(0, -0.1, 0.70), h(0.0035, 0.06, 0.12)), S["top2"])       # zip / placket
    sc.paint(f.f_box(h(0, 0, 0.006), h(1, 1, 0.012)), S["sole"])
    verts, faces, cols = sc.build()
    return sc, verts, faces, cols, J


CAST = {
    # id: kwargs
    "char_player": dict(hair_style="bob", top="#e86a2c", top2="#17a398", bottom="#2c313d", shoes="#f4f4f0",
                        backpack="#17a398", stripe="#f6d24a", skin="#e3b58e", gloves="#2a2a2e"),
    "char_ped_office": dict(hair_style="short", top="#f2f4f7", top2="#2b4c8c", bottom="#27324a", shoes="#1d1d20",
                            sleeves="short", belt="#1a1a1a", skin="#d9a77d", build=1.03),
    "char_ped_vendor": dict(hair_style="bun", top="#b5476e", top2="#f1d9a0", bottom="#2a2633", shoes="#7a4f2a",
                            hat="conical", skin="#cf9f76", build=1.04, belly=0.22, H=1.62),
    "char_ped_student": dict(hair_style="short", top="#7fd6b2", top2="#ffffff", bottom="#8a8f9c", legs="short",
                             shoes="#ff5d5d", hat="hood", skin="#e6bb97", H=1.68, build=0.94),
    "char_ped_elder": dict(hair_style="thin", hair="#c9c9c9", top="#9fc4e8", top2="#ffffff", bottom="#b9a27a",
                           legs="short", sleeves="short", shoes="#5b4636", skin="#c99a72", belly=0.4, H=1.66),
    "char_guard": dict(hair_style="short", top="#1f2f57", top2="#16203d", bottom="#16203d", shoes="#111114",
                       hat="cap", stripe="#f2d53c", belt="#0d0d10", skin="#d4a37a", build=1.1, gloves="#111114", H=1.8),
    "char_weaver": dict(hair_style="none", top="#efe9dc", top2="#d8b24a", bottom="#e4ddcd", shoes="#d9d2c2",
                        coat="#f3eee2", hat="hood", mask="#fbfaf6", stripe="#d8b24a", skin="#efe9dc",
                        gloves="#f3eee2", sole="#d8b24a", build=0.96, H=1.95, head=0.96),
}
