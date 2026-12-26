"""Hand-sculpted (SDF) street props and weapons for LATTICE.

Blender space: Z up, "front" = -Y, origin at ground-center. Each builder returns
(sculpt, meta) with meta = dict(tris, tex, rough, metal, extra=fn or None, smooth).
"""
import math

import bpy  # noqa: F401
import numpy as np
from mathutils import Matrix

from lattice_bl import Sculpt, noise3, srgb_to_linear, hex_rgb

F = Sculpt
DARK = "#22242a"
STEEL = "#b9bec6"


def lin(h):
    return srgb_to_linear(hex_rgb(h)).astype(np.float32)


def meta(tris, tex=512, rough=0.7, metal=0.0, extra=None, smooth=1, ao=0.5, sharp=42):
    return dict(tris=tris, tex=tex, rough=rough, metal=metal, extra=extra, smooth=smooth, ao=ao, sharp=sharp)


def prop_lamp():
    sc = Sculpt((-0.35, -1.75, -0.02), (0.35, 0.35, 6.2), voxel=0.016)
    sc.cyl((0, 0, 0), (0, 0, 0.55), 0.13, "#2d3138", k=0.02)
    sc.capsule((0, 0, 0.3), (0, 0, 5.55), 0.09, 0.065, "#3a3f47", k=0.03)
    sc.capsule((0, 0, 5.55), (0, -0.55, 5.95), 0.05, 0.045, "#3a3f47", k=0.03)
    sc.capsule((0, -0.55, 5.95), (0, -1.25, 5.98), 0.045, 0.04, "#3a3f47", k=0.03)
    sc.ellipsoid((0, -1.38, 5.96), (0.17, 0.30, 0.075), "#2d3138", k=0.02)
    sc.glow(F.f_and(F.f_ellipsoid((0, -1.38, 5.93), (0.14, 0.26, 0.07)), F.f_box((0, -1.38, 5.80), (1, 1, 0.115))), "#ffd9a0")
    return sc, meta(500, 256, 0.5, 0.4)


def prop_trafficlight():
    sc = Sculpt((-0.40, -0.45, -0.02), (0.40, 0.35, 5.1), voxel=0.014)
    sc.cyl((0, 0, 0), (0, 0, 0.5), 0.13, "#1f3a2c", k=0.02)
    sc.capsule((0, 0, 0.3), (0, 0, 4.9), 0.075, 0.06, "#24513a", k=0.03)
    sc.box((0, -0.16, 4.05), (0.19, 0.13, 0.56), 0.05, "#17181c", k=0.01)
    sc.box((0, -0.02, 4.05), (0.05, 0.06, 0.10), 0.02, "#24513a", k=0.02)
    for i, (z, col) in enumerate(((4.42, "#5a1410"), (4.05, "#5a4a10"), (3.68, "#0f4a22"))):
        sc.box((0, -0.33, z + 0.13), (0.15, 0.07, 0.014), 0.01, "#17181c", k=0.006)        # visor
        sc.paint(F.f_and(F.f_box((0, -0.29, z), (1, 0.03, 1)), F.f_ellipsoid((0, -0.29, z), (0.105, 0.2, 0.105))), col)
    return sc, meta(700, 256, 0.6, 0.2)


def prop_tree_a():
    sc = Sculpt((-2.9, -2.9, -0.02), (2.9, 2.9, 7.3), voxel=0.05)
    bark, leaf = "#6b4a34", "#2f8f4a"
    sc.capsule((0, 0, 0), (0.1, 0.05, 3.1), 0.27, 0.17, bark, k=0.08)
    sc.capsule((0.1, 0.05, 2.6), (1.0, 0.3, 4.2), 0.14, 0.09, bark, k=0.08)
    sc.capsule((0.1, 0.05, 2.7), (-0.9, -0.5, 4.3), 0.14, 0.09, bark, k=0.08)
    sc.capsule((0.1, 0.05, 2.9), (0.0, 0.9, 4.5), 0.12, 0.08, bark, k=0.08)
    blobs = [((0.0, 0.0, 5.6), 1.55), ((1.35, 0.4, 4.9), 1.25), ((-1.3, -0.6, 5.0), 1.3), ((0.1, 1.35, 5.1), 1.2),
             ((0.3, -1.4, 4.9), 1.15), ((-0.9, 1.0, 5.7), 1.0), ((1.0, -0.9, 5.8), 1.0), ((-0.2, 0.1, 6.3), 1.0)]
    for c, r in blobs:
        sc.ellipsoid(c, (r, r, r * 0.72), leaf, k=0.25)
    leafc, blossom, shade = lin("#2f8f4a"), lin("#f0562b"), lin("#1f6a39")
    def extra(P, N, c):
        canopy = P[:, 2] > 3.7
        n1 = noise3(P, 2.3, 1.7)
        n2 = noise3(P, 5.1, 9.2)
        col = c.copy()
        mix = np.clip((n1 - 0.45) * 3, 0, 1)[:, None]
        col[canopy] = (shade * (1 - mix) + leafc * mix)[canopy]
        bl = canopy & (n2 > 0.62) & (N[:, 2] > -0.2)
        col[bl] = blossom
        return col
    return sc, meta(2600, 512, 0.9, 0.0, extra, smooth=2, sharp=None)


def prop_stall():
    sc = Sculpt((-1.45, -0.95, -0.02), (1.45, 0.95, 2.35), voxel=0.018)
    red, white = "#d83a2e", "#f4f1e8"
    sc.box((0, 0.05, 0.62), (0.85, 0.36, 0.30), 0.03, STEEL, k=0.01)             # cart body
    sc.box((0, 0.05, 0.30), (0.80, 0.33, 0.03), 0.02, "#6c7078", k=0.01)         # lower shelf
    for sx in (1, -1):
        for sy in (1, -1):
            sc.capsule((sx * 0.80, 0.05 + sy * 0.33, 0.12), (sx * 0.80, 0.05 + sy * 0.33, 1.98), 0.022, color="#55595f", k=0.01)
        sc.cyl((sx * 0.70, 0.42, 0.14), (sx * 0.70, 0.47, 0.14), 0.14, "#2a2a2e", k=0.004)   # wheels
    sc.box((-0.35, 0.02, 1.13), (0.42, 0.26, 0.20), 0.015, "#bfe3ea", k=0.006)   # glass case
    sc.cyl((0.45, 0.02, 0.92), (0.45, 0.02, 1.30), 0.21, "#c9ced6", k=0.01)      # stock pot
    sc.ellipsoid((0.45, 0.02, 1.31), (0.19, 0.19, 0.03), "#d9b27a", k=0.004)     # broth
    for i in range(3):
        sc.cyl((0.02 + i * 0.01, -0.22, 0.93 + i * 0.045), (0.02 + i * 0.01, -0.22, 0.965 + i * 0.045), 0.085, "#f3f0e6", k=0.003)
    awn = Matrix.Rotation(math.radians(-9), 4, "X")
    sc.box((0, -0.05, 2.03), (1.15, 0.72, 0.022), 0.012, red, k=0.004, rot=awn)
    for sx in (1, -1):   # stools
        sc.cyl((sx * 1.22, -0.55, 0.0), (sx * 1.22, -0.55, 0.30), 0.13, "#2b6fd6", k=0.01)
        sc.cyl((sx * 1.22, -0.55, 0.28), (sx * 1.22, -0.55, 0.33), 0.16, "#2b6fd6", k=0.01)
    redc, whitec = lin(red), lin(white)
    def extra(P, N, c):
        col = c.copy()
        aw = (P[:, 2] > 1.85)
        stripe = (np.floor((P[:, 0] + 2.0) / 0.2) % 2) == 0
        col[aw & stripe] = whitec
        col[aw & ~stripe] = redc
        return col
    sc.paint(F.f_box((-0.35, -0.25, 1.13), (0.36, 0.02, 0.15)), "#e9c98f")       # noodles/herbs seen through glass
    sc.paint(F.f_box((0, -0.33, 0.62), (0.6, 0.02, 0.2)), "#e0453a")             # front panel
    return sc, meta(3200, 512, 0.6, 0.2, extra)


def prop_booth():
    sc = Sculpt((-0.75, -0.75, -0.02), (0.75, 0.75, 2.85), voxel=0.016)
    frame, gold = "#1d2026", "#d8b24a"
    sc.box((0, 0, 1.16), (0.52, 0.52, 1.16), 0.07, frame, k=0.01)
    sc.box((0, 0, 2.36), (0.58, 0.58, 0.07), 0.05, gold, k=0.008)
    sc.box((0, 0, 0.05), (0.58, 0.58, 0.05), 0.03, frame, k=0.008)
    sc.capsule((0.3, 0.3, 2.4), (0.3, 0.3, 2.78), 0.016, color=gold, k=0.004)
    sc.ellipsoid((0.3, 0.3, 2.80), (0.04, 0.04, 0.04), "#3ff0e0", k=0.004)
    # four glowing side panels (thin slabs straddling each face)
    for cx, cy, hx, hy in ((0, -0.52, 0.40, 0.06), (0, 0.52, 0.40, 0.06), (0.52, 0, 0.06, 0.40), (-0.52, 0, 0.06, 0.40)):
        sc.glow(F.f_box((cx, cy, 1.22), (hx, hy, 0.86)), "#27d9c8")
    sc.paint(F.f_box((0, 0, 0.30), (1, 1, 0.012)), gold)
    sc.paint(F.f_box((0, 0, 2.12), (1, 1, 0.012)), gold)
    return sc, meta(1400, 512, 0.35, 0.5)


def prop_pole():
    sc = Sculpt((-1.15, -0.75, -0.02), (1.15, 0.75, 8.15), voxel=0.02)
    conc, cable = "#8f9296", "#141416"
    sc.capsule((0, 0, 0), (0, 0, 8.0), 0.15, 0.10, conc, k=0.03)
    sc.box((0, 0, 7.45), (0.95, 0.045, 0.045), 0.02, "#5b5e63", k=0.01)
    sc.box((0, 0, 6.85), (0.70, 0.04, 0.04), 0.02, "#5b5e63", k=0.01)
    for x in (-0.85, -0.45, 0.45, 0.85):
        sc.cyl((x, 0, 7.48), (x, 0, 7.68), 0.04, "#d9d2c0", k=0.008)
    sc.box((0.02, -0.32, 5.85), (0.26, 0.20, 0.36), 0.04, "#6f747a", k=0.012)    # transformer
    sc.cyl((0.02, -0.32, 6.2), (0.02, -0.32, 6.36), 0.07, "#d9d2c0", k=0.01)
    sc.box((0, -0.14, 5.85), (0.05, 0.10, 0.05), 0.02, "#5b5e63", k=0.02)
    # tangled cable bundles
    rng = np.random.default_rng(5)
    for i in range(7):
        a = rng.uniform(0, math.pi * 2)
        z = rng.uniform(6.2, 6.75)
        r = rng.uniform(0.18, 0.32)
        c = (math.cos(a) * 0.16, math.sin(a) * 0.16, z)
        ring = lambda P, c=c, r=r: np.sqrt((np.sqrt((P[:, 0] - c[0]) ** 2 + (P[:, 2] - c[2]) ** 2) - r) ** 2 + (P[:, 1] - c[1]) ** 2) - 0.03
        sc.add(ring, cable, k=0.012)
    sc.ellipsoid((0, 0.02, 6.55), (0.20, 0.17, 0.13), cable, k=0.03)
    sc.box((0, -0.16, 2.2), (0.16, 0.012, 0.22), 0.006, "#e9e4d2", k=0.004)      # pasted flyers
    sc.paint(F.f_box((0, -0.2, 2.26), (0.13, 0.05, 0.05)), "#d8433b")
    sc.paint(F.f_box((0, -0.2, 2.12), (0.13, 0.05, 0.012)), "#2a2a2e")
    return sc, meta(1500, 256, 0.85, 0.0)


def prop_bench():
    sc = Sculpt((-1.0, -0.42, -0.02), (1.0, 0.42, 0.98), voxel=0.012)
    wood, iron = "#a0683a", "#1e1f23"
    for i in range(4):
        sc.box((0, -0.20 + i * 0.115, 0.45), (0.90, 0.045, 0.02), 0.012, wood, k=0.004)
    for i in range(3):
        sc.box((0, 0.23 + i * 0.03, 0.60 + i * 0.12), (0.90, 0.018, 0.045), 0.012, wood, k=0.004)
    for sx in (1, -1):
        x = sx * 0.78
        sc.capsule((x, -0.26, 0.0), (x, -0.22, 0.43), 0.028, color=iron, k=0.01)
        sc.capsule((x, 0.24, 0.0), (x, 0.31, 0.90), 0.028, color=iron, k=0.01)
        sc.capsule((x, -0.24, 0.42), (x, 0.26, 0.42), 0.026, color=iron, k=0.01)
        sc.capsule((x, -0.25, 0.64), (x, 0.28, 0.64), 0.022, color=iron, k=0.01)
        sc.capsule((x, -0.25, 0.43), (x, -0.25, 0.64), 0.022, color=iron, k=0.01)
    woodc, wood2 = lin(wood), lin("#7f4f2a")
    def extra(P, N, c):
        col = c.copy()
        m = (np.abs(c - woodc).sum(1) < 0.05)
        g = (0.5 + 0.5 * np.sin(P[:, 0] * 60 + np.sin(P[:, 1] * 31) * 2))[:, None]
        col[m] = (woodc * (1 - 0.35 * g) + wood2 * 0.35 * g)[m]
        return col
    return sc, meta(900, 256, 0.75, 0.0, extra, smooth=0)


def prop_bin():
    sc = Sculpt((-0.42, -0.42, -0.02), (0.42, 0.42, 1.2), voxel=0.012)
    green = "#2f8a4c"
    sc.cyl((0, 0, 0.22), (0, 0, 0.90), 0.27, green, k=0.02)
    sc.ellipsoid((0, 0, 0.92), (0.29, 0.29, 0.20), "#267a41", k=0.015)
    sc.cyl((0, 0, 0.0), (0, 0, 0.24), 0.07, "#3a3d44", k=0.02)
    sc.cyl((0, 0, 0.0), (0, 0, 0.04), 0.22, "#3a3d44", k=0.01)
    sc.paint(F.f_and(F.f_box((0, -0.3, 0.92), (1, 0.14, 1)), F.f_ellipsoid((0, -0.3, 0.95), (0.13, 0.3, 0.075))), "#0d0e10")
    sc.paint(F.f_box((0, 0, 0.60), (1, 1, 0.03)), "#f4f1e8")
    return sc, meta(560, 256, 0.6, 0.1)


def prop_hydrant():
    sc = Sculpt((-0.34, -0.34, -0.02), (0.34, 0.34, 0.88), voxel=0.01)
    red = "#d32a25"
    sc.cyl((0, 0, 0), (0, 0, 0.06), 0.17, red, k=0.012)
    sc.cyl((0, 0, 0.03), (0, 0, 0.58), 0.115, red, k=0.015)
    sc.cyl((0, 0, 0.54), (0, 0, 0.60), 0.15, red, k=0.012)
    sc.ellipsoid((0, 0, 0.62), (0.125, 0.125, 0.14), red, k=0.012)
    sc.cyl((0, 0, 0.74), (0, 0, 0.80), 0.04, "#b9bec6", k=0.008)
    for sx in (1, -1):
        sc.cyl((sx * 0.08, 0, 0.40), (sx * 0.19, 0, 0.40), 0.058, red, k=0.01)
        sc.cyl((sx * 0.18, 0, 0.40), (sx * 0.215, 0, 0.40), 0.045, "#b9bec6", k=0.006)
    sc.cyl((0, -0.08, 0.34), (0, -0.20, 0.34), 0.07, red, k=0.01)
    sc.cyl((0, -0.19, 0.34), (0, -0.225, 0.34), 0.055, "#b9bec6", k=0.006)
    return sc, meta(600, 256, 0.5, 0.2)


def prop_cone():
    sc = Sculpt((-0.26, -0.26, -0.02), (0.26, 0.26, 0.76), voxel=0.009)
    sc.box((0, 0, 0.02), (0.20, 0.20, 0.02), 0.012, "#17171a", k=0.006)
    sc.add(F.f_and(F.f_capsule((0, 0, 0.04), (0, 0, 0.68), 0.135, 0.028), F.f_box((0, 0, 0.52), (1, 1, 0.50))), "#ff6a13", k=0.008)
    sc.paint(F.f_box((0, 0, 0.36), (1, 1, 0.045)), "#f6f4ee")
    sc.paint(F.f_box((0, 0, 0.52), (1, 1, 0.03)), "#f6f4ee")
    return sc, meta(260, 128, 0.6, 0.0)


def prop_crate():
    sc = Sculpt((-0.56, -0.56, -0.02), (0.56, 0.56, 1.06), voxel=0.012)
    wood = "#b98a52"
    sc.box((0, 0, 0.5), (0.48, 0.48, 0.48), 0.012, wood, k=0.004)
    for sx in (1, -1):
        for sy in (1, -1):
            sc.box((sx * 0.47, sy * 0.47, 0.5), (0.035, 0.035, 0.50), 0.008, "#8c6234", k=0.003)
    for z in (0.03, 0.97):
        sc.box((0, 0, z), (0.50, 0.50, 0.03), 0.008, "#8c6234", k=0.003)
    woodc, dark = lin(wood), lin("#6f4c26")
    def extra(P, N, c):
        col = c.copy()
        body = np.abs(c - woodc).sum(1) < 0.05
        gap = (np.abs(((P[:, 2] + 0.02) % 0.16) - 0.08) > 0.072)
        col[body & gap & (np.abs(N[:, 2]) < 0.5)] = dark
        g = (0.5 + 0.5 * np.sin(P[:, 0] * 45 + P[:, 1] * 45 + np.sin(P[:, 2] * 9) * 3))[:, None]
        col[body] = (col * (1 - 0.18 * g))[body]
        return col
    return sc, meta(300, 256, 0.85, 0.0, extra, smooth=0)


def prop_vending():
    sc = Sculpt((-0.62, -0.52, -0.02), (0.62, 0.52, 2.0), voxel=0.016)
    sc.box((0, 0, 0.96), (0.50, 0.40, 0.94), 0.04, "#d8382f", k=0.008)
    sc.box((0, 0, 0.04), (0.47, 0.37, 0.04), 0.02, "#2a2a2e", k=0.006)
    front = F.f_box((0, -0.40, 0), (1, 0.06, 5))
    sc.paint(F.f_and(front, F.f_box((0.36, -0.4, 1.0), (0.10, 1, 0.75))), "#f4f1e8")        # coin panel
    sc.glow(F.f_and(front, F.f_box((-0.10, -0.4, 1.20), (0.32, 1, 0.56))), "#dff3ff")       # lit window
    cans = ["#ff5d5d", "#ffd23c", "#3cc2ff", "#5fe08a", "#ff9d1a", "#c86bff"]
    for r in range(4):
        for c in range(5):
            col = cans[(r * 2 + c) % len(cans)]
            sc.glow(F.f_and(front, F.f_box((-0.34 + c * 0.12, -0.4, 0.78 + r * 0.26), (0.04, 1, 0.085))), col)
    sc.paint(F.f_and(front, F.f_box((-0.10, -0.4, 0.42), (0.30, 1, 0.09))), "#141416")      # delivery slot
    sc.paint(F.f_and(front, F.f_box((0.36, -0.4, 1.30), (0.04, 1, 0.05))), "#141416")
    sc.paint(F.f_box((0, 0, 1.80), (1, 1, 0.05)), "#f4f1e8")
    return sc, meta(500, 512, 0.45, 0.2, smooth=0)


def prop_busstop():
    sc = Sculpt((-1.95, -1.0, -0.02), (1.95, 0.9, 2.75), voxel=0.02)
    fr = "#3b4048"
    for sx in (1, -1):
        sc.capsule((sx * 1.68, 0.55, 0), (sx * 1.68, 0.55, 2.5), 0.045, color=fr, k=0.01)
        sc.capsule((sx * 1.68, 0.55, 2.5), (sx * 1.68, -0.75, 2.38), 0.04, color=fr, k=0.01)
    roof = Matrix.Rotation(math.radians(5.5), 4, "X")
    sc.box((0, -0.10, 2.50), (1.82, 0.75, 0.03), 0.02, "#e9f3f5", k=0.006, rot=roof)
    sc.box((0, 0.58, 1.35), (1.66, 0.02, 0.95), 0.012, "#9fd0d8", k=0.004)                    # back glass
    sc.box((0, 0.30, 0.46), (1.25, 0.17, 0.03), 0.015, "#c98a4b", k=0.006)                    # bench
    for sx in (1, -1):
        sc.capsule((sx * 1.05, 0.30, 0), (sx * 1.05, 0.30, 0.44), 0.03, color=fr, k=0.008)
    sc.glow(F.f_and(F.f_box((1.10, 0.56, 1.35), (0.42, 0.06, 0.72)), F.f_box((0, 0.5, 0), (5, 0.07, 5))), "#fff4d6")
    sc.paint(F.f_and(F.f_box((1.10, 0.56, 1.52), (0.34, 0.06, 0.34)), F.f_box((0, 0.5, 0), (5, 0.07, 5))), "#ff7a59")
    sc.paint(F.f_and(F.f_box((1.10, 0.56, 0.98), (0.34, 0.06, 0.10)), F.f_box((0, 0.5, 0), (5, 0.07, 5))), "#17a398")
    return sc, meta(1300, 512, 0.5, 0.2, smooth=0)


def prop_planter():
    sc = Sculpt((-0.75, -0.75, -0.02), (0.75, 0.75, 1.25), voxel=0.016)
    conc = "#a8a59d"
    box = F.f_sub(F.f_box((0, 0, 0.26), (0.56, 0.56, 0.26), 0.03), F.f_box((0, 0, 0.42), (0.47, 0.47, 0.20)))
    sc.add(box, conc, k=0.008)
    sc.box((0, 0, 0.36), (0.46, 0.46, 0.05), 0.02, "#4a3526", k=0.01)
    rng = np.random.default_rng(11)
    for i in range(9):
        a = i / 9 * math.pi * 2
        r = rng.uniform(0.12, 0.33)
        z = rng.uniform(0.62, 0.92)
        sc.ellipsoid((math.cos(a) * r, math.sin(a) * r, z), (0.20, 0.20, rng.uniform(0.2, 0.34)), "#2f9a55", k=0.07)
    sc.ellipsoid((0, 0, 0.9), (0.22, 0.22, 0.30), "#2f9a55", k=0.07)
    leaf, leaf2, pink = lin("#2f9a55"), lin("#1e6e3c"), lin("#ff6fae")
    def extra(P, N, c):
        col = c.copy()
        pl = (np.abs(c - leaf).sum(1) < 0.12) & (P[:, 2] > 0.40)
        n = noise3(P, 9.0, 3.3)
        mix = np.clip((n - 0.4) * 3, 0, 1)[:, None]
        col[pl] = (leaf2 * (1 - mix) + leaf * mix)[pl]
        col[pl & (noise3(P, 17.0, 8.1) > 0.70) & (N[:, 2] > 0.0)] = pink
        return col
    return sc, meta(900, 256, 0.85, 0.0, extra, smooth=2, sharp=None)


def prop_watertank():
    sc = Sculpt((-1.05, -0.62, -0.02), (1.05, 0.62, 1.62), voxel=0.016)
    st = "#c9ced6"
    sc.capsule((-0.55, 0, 1.08), (0.55, 0, 1.08), 0.44, color=st, k=0.01)
    sc.cyl((0.1, 0, 1.48), (0.1, 0, 1.58), 0.12, "#8e949c", k=0.01)
    for sx in (1, -1):
        for sy in (1, -1):
            sc.capsule((sx * 0.62, sy * 0.42, 0.0), (sx * 0.52, sy * 0.30, 0.75), 0.028, color="#6f747a", k=0.008)
        sc.capsule((sx * 0.57, -0.36, 0.38), (sx * 0.57, 0.36, 0.38), 0.022, color="#6f747a", k=0.008)
        sc.capsule((sx * 0.52, -0.30, 0.74), (sx * 0.52, 0.30, 0.74), 0.03, color="#6f747a", k=0.008)
    sc.capsule((-0.57, -0.36, 0.38), (0.57, -0.36, 0.38), 0.022, color="#6f747a", k=0.008)
    stc, st2 = lin(st), lin("#9aa0a9")
    def extra(P, N, c):
        col = c.copy()
        m = np.abs(c - stc).sum(1) < 0.05
        band = (np.abs(((P[:, 0] + 2) % 0.22) - 0.11) > 0.098)
        col[m & band] = st2
        return col
    return sc, meta(800, 256, 0.3, 0.8, extra, smooth=1)


def prop_ac():
    sc = Sculpt((-0.55, -0.28, -0.02), (0.55, 0.28, 0.78), voxel=0.012)
    sc.box((0, 0, 0.38), (0.45, 0.17, 0.32), 0.02, "#e6e6e1", k=0.006)
    for sx in (1, -1):
        sc.box((sx * 0.36, 0, 0.03), (0.04, 0.17, 0.03), 0.008, "#55595f", k=0.004)
    front = F.f_box((0, -0.17, 0.38), (1, 0.05, 1))
    def fan(P):
        r = np.sqrt((P[:, 0] + 0.10) ** 2 + (P[:, 2] - 0.38) ** 2)
        a = np.arctan2(P[:, 2] - 0.38, P[:, 0] + 0.10)
        ring = (r < 0.26) & (((r * 40) % 1.0 < 0.45) | (np.abs(((a / (2 * np.pi) * 16) % 1.0) - 0.5) < 0.08) | (r < 0.04))
        return np.where(ring & (np.abs(P[:, 1] + 0.17) < 0.05), -1.0, 1.0)
    sc.paint(F.f_and(front, lambda P: np.sqrt((P[:, 0] + 0.10) ** 2 + (P[:, 2] - 0.38) ** 2) - 0.27), "#22252b")
    sc.paint(fan, "#aeb3ba")
    sc.paint(F.f_and(front, F.f_box((0.32, -0.17, 0.38), (0.06, 1, 0.22))), "#c9cdd3")
    return sc, meta(300, 256, 0.5, 0.2, smooth=0)


def prop_market():
    sc = Sculpt((-1.5, -1.5, -0.02), (1.5, 1.5, 2.6), voxel=0.022)
    def canopy(P):
        rho = np.sqrt(P[:, 0] ** 2 + P[:, 1] ** 2)
        th = np.arctan2(P[:, 1], P[:, 0])
        zc = 2.46 - 0.36 * (rho / 1.30) ** 1.25
        return np.maximum(np.abs(P[:, 2] - zc) - 0.036, rho - (1.29 + 0.035 * np.cos(12 * th)))
    sc.add(canopy, "#ffffff", k=0.004)
    sc.capsule((0, 0, 0), (0, 0, 2.45), 0.03, color="#8e949c", k=0.008)
    sc.cyl((0, 0, 0), (0, 0, 0.08), 0.22, "#55595f", k=0.01)
    fruit = [("#e83f6f", (-0.62, -0.35)), ("#f4b72a", (0.05, -0.50)), ("#f0e04a", (0.68, -0.30)), ("#6fbf3a", (0.50, 0.45)), ("#f08a2a", (-0.45, 0.50))]
    rng = np.random.default_rng(3)
    for col, (x, y) in fruit:
        sc.box((x, y, 0.20), (0.27, 0.20, 0.20), 0.015, "#b98a52", k=0.004)
        for i in range(8):
            sc.ellipsoid((x + rng.uniform(-0.18, 0.18), y + rng.uniform(-0.12, 0.12), 0.42 + rng.uniform(0, 0.05)),
                         (0.075, 0.075, 0.07), col, k=0.012)
    sc.capsule((0.0, 0.0, 1.55), (0.42, 0.10, 1.50), 0.01, color="#55595f", k=0.004)
    sc.cyl((0.42, 0.10, 1.22), (0.42, 0.10, 1.26), 0.13, "#c9ced6", k=0.004)          # hanging scale pan
    sc.capsule((0.42, 0.10, 1.26), (0.42, 0.10, 1.50), 0.006, color="#55595f", k=0.003)
    cols = [lin(c) for c in ("#ff5d5d", "#ffb13c", "#ffe45c", "#5fd08a", "#4bb7ff", "#9b7bff")]
    def extra(P, N, c):
        col = c.copy()
        top = P[:, 2] > 1.9
        a = (np.arctan2(P[:, 1], P[:, 0]) / (2 * np.pi) + 0.5) * 12
        idx = (np.floor(a).astype(int)) % 6
        for i, cc in enumerate(cols):
            col[top & (idx == i)] = cc * 0.92
        return col
    return sc, meta(3000, 512, 0.75, 0.0, extra, smooth=1)


def _gun(length, height, body="#30343c", line="#27d9c8", accent="#d8b24a", mag=False, stock=False, pump=False, barrel_r=0.014):
    """Weapons: grip at the origin, barrel pointing -Y (=> +Z in glTF)."""
    sc = Sculpt((-0.06, -length - 0.06, -0.20), (0.06, 0.40 if stock else 0.12, height + 0.08), voxel=0.005)
    sc.box((0, -length * 0.42, height * 0.5), (0.018, length * 0.5, height * 0.28), 0.008, body, k=0.004)     # receiver / slide
    grip = Matrix.Rotation(math.radians(-14), 4, "X")
    sc.box((0, 0.012, -0.045), (0.016, 0.026, 0.075), 0.008, "#1b1d22", k=0.006, rot=grip)
    sc.capsule((0, -0.045, 0.0), (0, -0.085, -0.02), 0.005, color=accent, k=0.002)                              # trigger guard
    sc.capsule((0, -0.085, -0.02), (0, -0.10, 0.02), 0.005, color=accent, k=0.002)
    sc.cyl((0, -length * 0.9, height * 0.52), (0, -length - 0.03, height * 0.52), barrel_r, "#1b1d22", k=0.003)
    if mag:
        sc.box((0, -length * 0.36, -0.07), (0.013, 0.022, 0.09), 0.006, "#1b1d22", k=0.004)
    if stock:
        sc.box((0, 0.20, height * 0.42), (0.014, 0.16, 0.028), 0.008, body, k=0.006)
        sc.box((0, 0.34, height * 0.30), (0.016, 0.03, 0.06), 0.008, "#1b1d22", k=0.006)
    if pump:
        sc.box((0, -length * 0.62, height * 0.16), (0.022, 0.09, 0.02), 0.008, accent, k=0.004)
    sc.glow(F.f_box((0, -length * 0.45, height * 0.56), (0.05, length * 0.36, 0.0045)), line)
    return sc, meta(520, 256, 0.45, 0.5, smooth=0, ao=0.35)


def wpn_pistol(): return _gun(0.20, 0.06)
def wpn_smg(): return _gun(0.36, 0.075, mag=True, stock=True)
def wpn_shotgun(): return _gun(0.62, 0.07, stock=True, pump=True, barrel_r=0.02, line="#d8b24a", accent="#d8b24a")


SCULPTED = {f.__name__: f for f in (prop_lamp, prop_trafficlight, prop_tree_a, prop_stall, prop_booth, prop_pole, prop_bench,
                                     prop_bin, prop_hydrant, prop_cone, prop_crate, prop_vending, prop_busstop, prop_planter,
                                     prop_watertank, prop_ac, prop_market, wpn_pistol, wpn_smg, wpn_shotgun)}
