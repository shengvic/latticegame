"""Build the sculpted street props + weapons. Usage: python build_props.py <out_dir> [id ...]"""
import math
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np

import lattice_bl as L
import props as PR


# Triangle budgets of the distance LODs (same UVs, drawn with the main file's material).
LODS = {"prop_tree_a": 650, "prop_stall": 800, "prop_pole": 380, "prop_watertank": 240, "prop_busstop": 400, "prop_market": 800,
        "prop_booth": 450, "prop_lamp": 160, "prop_trafficlight": 220, "prop_bench": 260, "prop_planter": 260, "prop_bin": 180,
        "prop_hydrant": 180, "prop_vending": 160}


def build_sculpted(pid, out_dir):
    t0 = time.time()
    L.reset_scene()
    tex = os.path.join(out_dir, "tex"); os.makedirs(tex, exist_ok=True)
    sc, m = PR.SCULPTED[pid]()
    verts, faces, cols = sc.build()
    obj = L.mesh_object(pid, verts, faces, cols)
    L.fix_normals(obj)
    if m["smooth"]:
        L.smooth_mesh(obj, iterations=m["smooth"], factor=0.35)
    n = L.decimate(obj, m["tris"])
    L.shade_smooth(obj)
    if m["sharp"]:
        obj.data.set_sharp_from_angle(angle=math.radians(m["sharp"]))
    L.paint_from_sculpt(obj, sc, os.path.join(tex, pid + ".png"), size=m["tex"], ao=m["ao"],
                        roughness=m["rough"], metallic=m["metal"], extra=m["extra"])
    info = L.export_glb(os.path.join(out_dir, pid + ".glb"), [obj])
    lo, hi, _ = L.bounds(obj)
    if pid in LODS:
        n1 = L.decimate_lod(obj, LODS[pid], sharp=m["sharp"])
        lod = L.export_glb(os.path.join(out_dir, pid + "_lod1.glb"), [obj], image_format="NONE")
        print(f"[{pid}] lod1 tris={n1} {lod['bytes']//1024} KB", flush=True)
    print(f"[{pid}] tris={n} size XYZ={hi[0]-lo[0]:.2f}x{hi[1]-lo[1]:.2f}x{hi[2]-lo[2]:.2f} zmin={lo[2]:.3f} "
          f"{info['bytes']//1024} KB images={info['images']} {time.time()-t0:.1f}s", flush=True)


# ------------------------------------------------------------------ palm (direct mesh, vertex colors)
def build_palm(out_dir, pid="prop_tree_palm"):
    t0 = time.time()
    L.reset_scene()
    rng = np.random.default_rng(7)
    V, C, T = [], [], []
    lin = lambda h: L.srgb_to_linear(L.hex_rgb(h))

    def add_v(p, c):
        V.append(np.asarray(p, np.float32)); C.append(np.asarray(c, np.float32)); return len(V) - 1

    # trunk: bent, tapered, sawtooth rings
    HT, S, R = 7.3, 8, 22
    bark_a, bark_b = lin("#8a6a48"), lin("#6a4e34")
    def center(t):
        return np.array([0.55 * t * t - 0.12 * math.sin(t * math.pi), 0.18 * math.sin(t * 2.2), HT * t], np.float32)
    rings = []
    for i in range(R + 1):
        t = i / R
        rad = (0.25 - 0.11 * t + 0.13 * (1 - t) ** 6) * (1.0 + (0.10 if i % 2 else 0.0))
        c = center(t)
        ring = []
        for s in range(S):
            a = s / S * 2 * math.pi
            ring.append(add_v(c + np.array([math.cos(a) * rad, math.sin(a) * rad, 0], np.float32), bark_a if i % 2 else bark_b))
        rings.append(ring)
    for i in range(R):
        for s in range(S):
            a, b = rings[i][s], rings[i][(s + 1) % S]
            c, d = rings[i + 1][s], rings[i + 1][(s + 1) % S]
            T.append((a, b, d)); T.append((a, d, c))
    top = center(1.0)
    cap = add_v(top + np.array([0, 0, 0.25], np.float32), lin("#5d7a35"))
    for s in range(S):
        T.append((rings[R][s], rings[R][(s + 1) % S], cap))

    # fronds: a spine that droops, with a serrated leaflet triangle on each side of every segment
    g_dark, g_mid, g_tip, g_dry = lin("#1c6e36"), lin("#2f9448"), lin("#59b85a"), lin("#a8a04a")
    n_fr = 15
    for k in range(n_fr):
        az = k / n_fr * 2 * math.pi + rng.uniform(-0.12, 0.12)
        tier = k % 3
        e0 = math.radians((62, 34, 8)[tier] + rng.uniform(-6, 6))
        droop = math.radians((105, 100, 85)[tier] + rng.uniform(-8, 8))
        Lf = (2.9, 3.4, 3.1)[tier] * rng.uniform(0.92, 1.08)
        N = 11
        out = np.array([math.cos(az), math.sin(az), 0], np.float32)
        lat = np.array([-math.sin(az), math.cos(az), 0], np.float32)
        p = top + np.array([0, 0, 0.12], np.float32) + out * 0.10
        pts, tans = [p.copy()], []
        for j in range(N):
            s = (j + 0.5) / N
            pitch = e0 - droop * s ** 1.4
            tan = out * math.cos(pitch) + np.array([0, 0, math.sin(pitch)], np.float32)
            tans.append(tan)
            p = p + tan * (Lf / N)
            pts.append(p.copy())
        tint = rng.uniform(0.88, 1.08)
        spine = []
        for j, q in enumerate(pts):
            s = j / N
            col = (g_dark * (1 - s) + g_mid * s) * tint
            if tier == 2 and s > 0.75:
                col = col * 0.6 + g_dry * 0.4
            spine.append(add_v(q, col))
        for j in range(N):
            s = (j + 0.5) / N
            w = 0.80 * math.sin(math.pi * (0.06 + 0.90 * s)) ** 0.6
            tan = tans[j]
            up = np.cross(lat, tan); up /= np.linalg.norm(up) + 1e-9
            mid = (pts[j] + pts[j + 1]) / 2
            for side in (1, -1):
                tipp = mid + side * lat * w * 0.90 - up * w * 0.38 + tan * w * 0.30
                tcol = g_tip * tint if not (tier == 2 and s > 0.7) else (g_tip * 0.5 + g_dry * 0.5)
                tv = add_v(tipp, tcol)
                T.append((spine[j], spine[j + 1], tv) if side > 0 else (spine[j + 1], spine[j], tv))

    # coconuts
    def sphere(c, r, col, seg=6, rg=4):
        base = len(V)
        for i in range(rg + 1):
            th = i / rg * math.pi
            for s in range(seg):
                ph = s / seg * 2 * math.pi
                add_v(np.asarray(c, np.float32) + r * np.array([math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)], np.float32), col)
        for i in range(rg):
            for s in range(seg):
                a = base + i * seg + s; b = base + i * seg + (s + 1) % seg
                c2 = a + seg; d = b + seg
                T.append((a, c2, d)); T.append((a, d, b))
    for a in (0.4, 2.3, 4.1, 5.3):
        sphere(top + np.array([math.cos(a) * 0.26, math.sin(a) * 0.26, -0.20], np.float32), 0.15, lin("#7a5a2c"))

    obj = L.mesh_object(pid, np.array(V), np.array(T, np.int32), np.array(C))
    bpy.context.view_layer.objects.active = obj
    L.set_active(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.delete_loose()
    bpy.ops.object.mode_set(mode="OBJECT")
    L.shade_smooth(obj)
    obj.data.set_sharp_from_angle(angle=math.radians(50))
    mat = L.vertex_color_material(pid + "_mat", roughness=0.85)
    mat.use_backface_culling = False
    obj.data.materials.append(mat)
    info = L.export_glb(os.path.join(out_dir, pid + ".glb"), [obj])
    lo, hi, _ = L.bounds(obj)
    print(f"[{pid}] tris={info['tris']} size XYZ={hi[0]-lo[0]:.2f}x{hi[1]-lo[1]:.2f}x{hi[2]-lo[2]:.2f} zmin={lo[2]:.3f} "
          f"{info['bytes']//1024} KB {time.time()-t0:.1f}s", flush=True)


if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    ids = sys.argv[2:] or list(PR.SCULPTED) + ["prop_tree_palm"]
    for pid in ids:
        try:
            if pid == "prop_tree_palm":
                build_palm(out)
            else:
                build_sculpted(pid, out)
        except Exception as e:  # keep going, report at the end
            import traceback; traceback.print_exc()
            print(f"[{pid}] FAILED: {e}", flush=True)
