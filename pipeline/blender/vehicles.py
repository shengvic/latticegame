"""Hand-sculpted (SDF) stylized vehicles for LATTICE.

Blender space: Z up, front = -Y, left = +X. Each vehicle is returned as parts:
  body sculpt (painted per-texel later) + wheel placements. Dimensions follow docs/DESIGN.md.
"""
import math

import bpy  # noqa: F401
import numpy as np

from lattice_bl import Sculpt

GLASS = "#16222e"
DARK = "#1b1c20"
CHROME = "#c9cdd3"
TYRE = "#17171a"


def f_frustum(z0, z1, bot, top, rnd=0.05):
    """Tapered box between heights z0..z1. bot/top = (half_x, y_min, y_max). Approximate SDF."""
    def fn(P):
        t = np.clip((P[:, 2] - z0) / (z1 - z0), 0.0, 1.0)
        hx = bot[0] + (top[0] - bot[0]) * t
        y0 = bot[1] + (top[1] - bot[1]) * t
        y1 = bot[2] + (top[2] - bot[2]) * t
        dx = np.abs(P[:, 0]) - (hx - rnd)
        dy = np.maximum(y0 + rnd - P[:, 1], P[:, 1] - (y1 - rnd))
        dz = np.maximum(z0 + rnd - P[:, 2], P[:, 2] - (z1 - rnd))
        q = np.stack([dx, dy, dz], 1)
        return np.linalg.norm(np.maximum(q, 0.0), axis=1) + np.minimum(np.max(q, axis=1), 0.0) - rnd
    return fn


def f_halfspace_y(y, sign):
    """sign=+1 keeps y > value (inside where y > value)."""
    return lambda P: (y - P[:, 1]) * sign


CARS = {
    # L W H: overall size. wr wheel radius. wb wheelbase. cl ground clearance. hood/belt/roof heights.
    # cab: (front_bottom, rear_bottom, front_top, rear_top) as y positions (front is negative).
    "veh_hatch": dict(L=3.90, W=1.75, H=1.50, wr=0.31, wb=2.50, cl=0.20, hood=0.86, belt=0.94,
                      cab=(-0.85, 1.90, -0.25, 1.62), cab_top_w=0.60, body="#f2b619", accent="#1d1d21",
                      nose=0.10, tail=0.04),
    "veh_taxi": dict(L=4.60, W=1.80, H=1.45, wr=0.32, wb=2.75, cl=0.19, hood=0.84, belt=0.92,
                     cab=(-1.00, 1.45, -0.30, 0.95), cab_top_w=0.60, body="#5fd3a6", accent="#f4f5f2",
                     nose=0.12, tail=0.10, two_tone=True, roof_sign="#f6c21c"),
    "veh_sport": dict(L=4.40, W=1.90, H=1.25, wr=0.34, wb=2.60, cl=0.13, hood=0.70, belt=0.80,
                      cab=(-0.55, 1.75, 0.25, 0.95), cab_top_w=0.56, body="#ff4d3d", accent="#17171a",
                      nose=0.22, tail=0.08, black_roof=True, spoiler=True, fender=0.10),
    "veh_van": dict(L=5.20, W=2.00, H=2.20, wr=0.35, wb=3.20, cl=0.24, hood=1.05, belt=1.18,
                    cab=(-2.10, 2.56, -1.55, 2.50), cab_top_w=0.90, body="#f3f3ef", accent="#f07a1a",
                    nose=0.06, tail=0.0, van=True, stripe="#f07a1a"),
    "veh_patrol": dict(L=4.70, W=1.90, H=1.70, wr=0.37, wb=2.80, cl=0.27, hood=1.02, belt=1.10,
                       cab=(-0.95, 2.28, -0.45, 2.10), cab_top_w=0.70, body="#f4f5f2", accent="#1f2f57",
                       nose=0.06, tail=0.02, patrol=True, stripe="#f2d53c"),
}


def car(vid, body=None):
    S = CARS[vid]
    L, W, H = S["L"], S["W"], S["H"]
    wr, wb, cl = S["wr"], S["wb"], S["cl"]
    hood, belt = S["hood"], S["belt"]
    roof = H - (0.12 if S.get("patrol") else 0.0) - (0.10 if S.get("roof_sign") else 0.0)
    hw = W / 2
    yf, yr = -L / 2, L / 2
    axle_f = -wb / 2 - 0.02
    axle_r = wb / 2 - 0.02
    track = hw - 0.17
    sc = Sculpt((-hw - 0.14, yf - 0.16, -0.02), (hw + 0.14, yr + 0.16, H + 0.12), voxel=0.02)
    body = body or S["body"]

    # lower body: full-length slab up to the hood line, nose/tail pulled in a bit
    sc.add(f_frustum(cl, hood, (hw - 0.03, yf + 0.02, yr - 0.02), (hw - 0.06, yf + S["nose"], yr - S["tail"]), rnd=0.10), body, k=0.03)
    # shoulder: from windshield base to the rear, up to the belt line
    cf_b, cr_b, cf_t, cr_t = S["cab"]
    sc.add(f_frustum(hood - 0.12, belt, (hw - 0.05, cf_b - 0.25, min(cr_b + 0.2, yr - 0.03)), (hw - 0.09, cf_b - 0.02, min(cr_b + 0.05, yr - 0.03)), rnd=0.07), body, k=0.05)
    # greenhouse
    top_hw = hw * S["cab_top_w"] + 0.18
    sc.add(f_frustum(belt - 0.10, roof, (hw - 0.10, cf_b, cr_b), (top_hw, cf_t, cr_t), rnd=0.09), body, k=0.04)
    # fender bulges over the wheels (their crown sits just above the hood line)
    fender_rz = hood + S.get("fender", 0.035) - (cl + wr * 1.05)
    for sx in (1, -1):
        for ay in (axle_f, axle_r):
            sc.ellipsoid((sx * (hw - 0.19), ay, cl + wr * 1.05), (0.16, wr + 0.22, fender_rz), body, k=0.06)
    # bumpers
    sc.box((0, yf + 0.10, cl + 0.16), (hw - 0.08, 0.10, 0.13), 0.06, DARK, k=0.02)
    sc.box((0, yr - 0.09, cl + 0.16), (hw - 0.08, 0.09, 0.13), 0.06, DARK, k=0.02)
    # side mirrors
    for sx in (1, -1):
        sc.ellipsoid((sx * (hw + 0.02), cf_b + 0.28, belt + 0.06), (0.10, 0.06, 0.055), body, k=0.02)
    if S.get("spoiler"):
        sc.box((0, yr - 0.20, hood + 0.20), (hw - 0.18, 0.10, 0.018), 0.012, DARK, k=0.005)
        for sx in (1, -1):
            sc.box((sx * (hw - 0.45), yr - 0.22, hood + 0.10), (0.02, 0.05, 0.10), 0.01, DARK, k=0.01)
    if S.get("roof_sign"):
        sc.box((0, (cf_t + cr_t) / 2, roof + 0.07), (0.26, 0.09, 0.075), 0.03, S["roof_sign"], k=0.01)
    if S.get("patrol"):
        sc.box((0, (cf_t + cr_t) / 2 - 0.25, roof + 0.07), (hw * 0.48, 0.10, 0.06), 0.03, "#dfe3ea", k=0.008)
        for sx in (1, -1):   # bull bar
            sc.capsule((sx * 0.38, yf - 0.05, cl + 0.10), (sx * 0.38, yf - 0.06, hood - 0.12), 0.035, color=DARK, k=0.01)
        sc.capsule((-0.38, yf - 0.06, hood - 0.14), (0.38, yf - 0.06, hood - 0.14), 0.035, color=DARK, k=0.01)
        sc.capsule((-0.38, yf - 0.06, cl + 0.34), (0.38, yf - 0.06, cl + 0.34), 0.03, color=DARK, k=0.01)

    # wheel wells + flat underside
    for sx in (1, -1):
        for ay in (axle_f, axle_r):
            sc.cut(Sculpt.f_cyl((sx * (hw - 0.36), ay, wr), (sx * (hw + 0.3), ay, wr), wr + 0.075))
    sc.cut(Sculpt.f_box((0, 0, cl - 0.5), (hw + 1, L, 0.5)))

    # ------------------------------------------------ paint
    f = Sculpt
    band0, band1 = belt + 0.035, roof - 0.085
    inside_cab = f_frustum(belt - 0.2, roof + 0.2, (hw + 0.2, cf_b - 0.02, cr_b + 0.02), (top_hw + 0.3, cf_t - 0.25, cr_t + 0.25), rnd=0.0)
    band = f.f_box((0, 0, (band0 + band1) / 2), (hw + 1, L, (band1 - band0) / 2))
    if S.get("two_tone"):
        sc.paint(f.f_box((0, 0, belt + 0.02 + 2), (hw + 1, L, 2)), S["accent"])            # white upper
    if S.get("black_roof"):
        sc.paint(f.f_box((0, 0, band1 + 2), (hw + 1, L, 2)), S["accent"])
    if S.get("patrol"):
        sc.paint(f.f_box((0, 0, cl + 0.30), (hw + 1, L, 0.34)), S["accent"])                # navy lower half
        sc.paint(f.f_box((0, 0, cl + 0.71), (hw + 1, L, 0.045)), S["stripe"])
    if S.get("van"):
        sc.paint(f.f_box((0, 0, hood - 0.20), (hw + 1, L, 0.10)), S["stripe"])
    sc.paint(f.f_and(inside_cab, band), GLASS)
    # pillars (body color) on the flanks only
    pillar_col = S["accent"] if (S.get("black_roof") or S.get("two_tone")) else body
    span = cr_b - cf_b
    pill_y = [cf_b + span * 0.42, cr_b - 0.42] if not S.get("van") else [cf_b + 1.15]
    if vid == "veh_sport":
        pill_y = []
    for py in pill_y:
        for sx in (1, -1):
            sc.paint(f.f_and(f.f_box((sx * hw, py, (band0 + band1) / 2), (0.42, 0.042, (band1 - band0) / 2 + 0.05)), band), pillar_col)
    if S.get("van"):   # panel van: no glass behind the front doors
        sc.paint(f.f_and(f.f_box((0, (cf_b + 1.20 + cr_b) / 2 + 0.2, (band0 + band1) / 2), (hw + 1, (cr_b - cf_b - 1.35) / 2 + 0.2, 1.0)), band), body)
        sc.paint(f.f_box((0, yr - 0.02, hood + 0.5), (0.008, 0.2, 0.75)), "#9a9a96")        # rear door seam
    # lights / grille / plates (thin slabs at the ends)
    front = f.f_box((0, yf + 0.06, 0), (hw + 1, 0.16, 5))
    rear = f.f_box((0, yr - 0.06, 0), (hw + 1, 0.16, 5))
    hl_z = hood - 0.20
    for sx in (1, -1):
        sc.paint(f.f_and(front, f.f_ellipsoid((sx * (hw - 0.33), yf, hl_z), (0.20, 0.5, 0.075))), "#fff3cf")
        sc.paint(f.f_and(rear, f.f_ellipsoid((sx * (hw - 0.30), yr, hl_z + 0.02), (0.20, 0.5, 0.065))), "#d81f26")
        sc.paint(f.f_and(rear, f.f_ellipsoid((sx * (hw - 0.30), yr, hl_z - 0.10), (0.10, 0.5, 0.03))), "#ff9d1a")
    sc.paint(f.f_and(front, f.f_box((0, yf, hl_z - 0.02), (hw - 0.62, 0.5, 0.055))), "#101114")       # grille
    sc.paint(f.f_and(front, f.f_box((0, yf, cl + 0.17), (0.24, 0.5, 0.055))), "#ece9d8")              # plates
    sc.paint(f.f_and(rear, f.f_box((0, yr, cl + 0.42), (0.24, 0.5, 0.055))), "#ece9d8")
    if S.get("patrol"):
        mid = (cf_t + cr_t) / 2 - 0.25
        sc.paint(f.f_box((hw * 0.26, mid, roof + 0.09), (hw * 0.24, 0.2, 0.06)), "#2b5bff")
        sc.paint(f.f_box((-hw * 0.26, mid, roof + 0.09), (hw * 0.24, 0.2, 0.06)), "#ff2b2b")
    # door seams + handles (resolved by the per-texel paint)
    seam_col = "#00000000"
    side = lambda y, z0, z1, t=0.007: f.f_box((0, y, (z0 + z1) / 2), (hw + 1, t, (z1 - z0) / 2))
    flank = lambda sx: f.f_box((sx * hw, 0, 0), (0.25, L, 5))
    doors = [cf_b + 0.10, cf_b + span * 0.42] + ([cr_b - 0.42] if not S.get("van") and vid != "veh_sport" else [])
    if vid == "veh_sport":
        doors = [cf_b - 0.05, cf_b + span * 0.62]
    for sx in (1, -1):
        for dy in doors:
            sc.paint(f.f_and(flank(sx), side(dy, cl + 0.16, belt + 0.02)), "#00000a" if not S.get("patrol") else "#0c1226")
        for dy in doors[1:]:
            sc.paint(f.f_and(flank(sx), f.f_box((0, dy - 0.16, belt - 0.10), (hw + 1, 0.07, 0.016))), CHROME)
    sc.paint(f.f_box((0, 0, cl + 0.012), (hw + 1, L, 0.016)), DARK)                                   # sills / underside

    wheels = {
        "wheel_fl": (track, axle_f, wr), "wheel_fr": (-track, axle_f, wr),
        "wheel_rl": (track, axle_r, wr), "wheel_rr": (-track, axle_r, wr),
    }
    return sc, wheels, dict(wheel_r=wr, wheel_w=0.22 if wr < 0.36 else 0.26, tris=11000)


def wheel(radius, width, rim="#b9bdc4", hub="#3a3d44"):
    """A wheel centered on the origin, spinning about X. Outer faces at +-width/2."""
    hwid = width / 2
    sc = Sculpt((-hwid - 0.03, -radius - 0.03, -radius - 0.03), (hwid + 0.03, radius + 0.03, radius + 0.03), voxel=max(0.008, radius / 28))
    sc.add(Sculpt.f_cyl((-hwid + 0.03, 0, 0), (hwid - 0.03, 0, 0), radius - 0.03), TYRE, k=0.002)
    f = Sculpt
    # round the tyre shoulders: union of a slimmer cylinder + torus-ish inflate
    sc.prims[-1] = (lambda P, fn=sc.prims[-1][0]: fn(P) - 0.03, sc.prims[-1][1], 0.002)
    # dished rim
    sc.cut(f.f_cyl((hwid - 0.035, 0, 0), (hwid + 0.1, 0, 0), radius * 0.62))
    sc.cut(f.f_cyl((-hwid - 0.1, 0, 0), (-hwid + 0.035, 0, 0), radius * 0.62))
    rim_r = radius * 0.64
    def rad(P): return np.sqrt(P[:, 1] ** 2 + P[:, 2] ** 2)
    sc.paint(lambda P: rad(P) - rim_r, rim)
    def spokes(P):
        a = np.arctan2(P[:, 2], P[:, 1])
        r = rad(P)
        s = np.abs(((a / (2 * np.pi) * 5) % 1.0) - 0.5)       # 5 spokes
        gap = (s < 0.30) & (r > radius * 0.22) & (r < radius * 0.56)
        return np.where(gap, -1.0, 1.0)
    sc.paint(spokes, "#1c1d21")
    sc.paint(lambda P: rad(P) - radius * 0.16, hub)
    return sc


def scooter(body=None):
    """Step-through scooter, 1.85 x 0.70 x 1.15."""
    L, H = 1.85, 1.15
    wr = 0.235
    yf, yr = -L / 2, L / 2
    ax_f, ax_r = yf + wr + 0.02, yr - wr - 0.04
    teal, seat, dark = body or "#17a398", "#b8895a", DARK
    sc = Sculpt((-0.42, yf - 0.08, -0.02), (0.42, yr + 0.08, H + 0.1), voxel=0.012)
    f = Sculpt
    # rear body under the seat
    sc.ellipsoid((0, ax_r - 0.10, 0.52), (0.19, 0.44, 0.20), teal, k=0.03)
    sc.capsule((0, ax_r - 0.42, 0.46), (0, ax_r + 0.16, 0.56), 0.15, 0.11, color=teal, k=0.04)
    # floorboard
    sc.box((0, -0.10, 0.27), (0.17, 0.30, 0.045), 0.035, teal, k=0.04)
    # front leg shield, slightly raked
    sc.capsule((0, ax_f + 0.18, 0.30), (0, ax_f + 0.10, 0.88), 0.07, 0.06, color=teal, k=0.03)
    sc.box((0, ax_f + 0.15, 0.60), (0.20, 0.035, 0.27), 0.03, teal, k=0.03, rot=None)
    # front fender + fork
    sc.ellipsoid((0, ax_f, wr + 0.10), (0.085, wr + 0.03, 0.10), teal, k=0.02)
    for sx in (1, -1):
        sc.capsule((sx * 0.075, ax_f, wr), (sx * 0.045, ax_f + 0.09, 0.80), 0.02, color=CHROME, k=0.006)
    # headset + handlebar + headlight + mirrors
    sc.ellipsoid((0, ax_f + 0.08, 0.95), (0.13, 0.10, 0.10), teal, k=0.03)
    sc.capsule((-0.30, ax_f + 0.14, 0.99), (0.30, ax_f + 0.14, 0.99), 0.022, color=dark, k=0.006)
    for sx in (1, -1):
        sc.capsule((sx * 0.20, ax_f + 0.14, 0.99), (sx * 0.31, ax_f + 0.14, 0.99), 0.03, color=dark, k=0.004)   # grips
        sc.capsule((sx * 0.17, ax_f + 0.12, 1.00), (sx * 0.26, ax_f + 0.10, 1.12), 0.008, color=CHROME, k=0.003)
        sc.ellipsoid((sx * 0.27, ax_f + 0.10, 1.13), (0.045, 0.012, 0.035), CHROME, k=0.003)
    # seat
    sc.ellipsoid((0, ax_r - 0.24, 0.755), (0.155, 0.36, 0.055), seat, k=0.012)
    sc.box((0, ax_r + 0.24, 0.72), (0.10, 0.05, 0.012), 0.01, CHROME, k=0.006)      # rear rack
    # rear fender / engine block / exhaust
    sc.ellipsoid((0, ax_r, wr + 0.11), (0.09, wr + 0.02, 0.09), teal, k=0.02)
    sc.box((0.02, ax_r - 0.16, 0.26), (0.11, 0.17, 0.09), 0.04, "#3b3e45", k=0.02)
    sc.capsule((-0.16, ax_r - 0.20, 0.22), (-0.17, ax_r + 0.12, 0.25), 0.045, color=CHROME, k=0.01)
    # kickstand hint (keeps the silhouette grounded)
    sc.capsule((0.10, -0.02, 0.24), (0.16, 0.02, 0.03), 0.012, color=dark, k=0.004)
    # wheel clearance
    for ay in (ax_f, ax_r):
        sc.cut(f.f_cyl((-0.062, ay, wr), (0.062, ay, wr), wr + 0.035))
    # paint
    sc.paint(f.f_and(f.f_box((0, ax_f - 0.02, 0.93), (0.5, 0.07, 0.5)), f.f_ellipsoid((0, ax_f, 0.95), (0.075, 0.3, 0.06))), "#fff3cf")
    sc.paint(f.f_and(f.f_box((0, yr - 0.02, 0.6), (0.5, 0.10, 0.5)), f.f_ellipsoid((0, yr - 0.02, 0.60), (0.07, 0.3, 0.035))), "#d81f26")
    sc.paint(f.f_box((0, ax_f + 0.11, 0.62), (0.012, 0.03, 0.2)), "#f4f5f2")           # shield stripe
    sc.paint(f.f_box((0, -0.10, 0.318), (0.13, 0.24, 0.012)), "#2a2c31")              # rubber floor mat
    wheels = {"wheel_f": (0.0, ax_f, wr), "wheel_r": (0.0, ax_r, wr)}
    return sc, wheels, dict(wheel_r=wr, wheel_w=0.11, tris=9000)
