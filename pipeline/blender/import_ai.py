"""Stage 3 (Blender): AI meshes from Hunyuan3D -> game-ready GLB files.

Usage: python import_ai.py <shapes_dir> <out_root> [id ...] [--yaw=<deg>] [--tex=<px>]

The image-to-3D model returns one textured lump per object: arbitrary scale, turned the way the reference picture
was drawn, 40k triangles, floating crumbs, no skeleton. This script does what the brief gives to Blender:
  * fix   - weld, drop loose parts, make normals consistent, turn the model to the game's axes (models face -Y here,
            +Z after export), scale it to the size of the hand-built stand-in it replaces, put its base on the ground,
            decimate to the game's triangle budget
  * paint - touch up the generated texture (levels, saturation, fill unpainted texels) and re-save it at game size
  * rig   - characters get the game's 18-bone skeleton from automatic landmarks and bone-heat weights
  * move  - the ten procedural clips (idle, walk, run, punch, aim, shoot, hit, die, drive, ride)
  * export- GLB + a quarter-size LOD, under <out_root>/{people,vehicles,props}/ like the stand-ins they replace
"""
import json
import math
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector

import lattice_bl as L

WORK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "work")
STANDIN = WORK                                   # the hand-built set in work/{people,vehicles,props}: size reference and fallback
FRONT_WIDE = {"prop_bench", "prop_busstop", "prop_vending", "prop_booth", "prop_market"}     # not the stall: its awning is as deep as it is wide
MATCH_HEIGHT = {"prop_stall", "prop_busstop", "prop_watertank", "prop_bench", "prop_hydrant"}   # sized by height, not by the largest side
ROOTED = {"prop_lamp", "prop_pole", "prop_tree_a", "prop_tree_palm", "prop_trafficlight"}       # the origin is where it stands, not the box centre
DEFAULT_YAW = {"veh_scooter": 180.0}                                   # generated facing backwards
CROTCH = {}                                                            # id -> crotch / body height, to overrule what the slicing finds
# The generated trees are toy-shaped: a trunk twice as thick as the stand-in's (the game collides with a circle of the
# stand-in's size), a small crown, and under the palm a mound of grass that would lie on the pavement.
#   trunk: thickness factor at the foot and under the crown; crown: scale (x, y, z); mound: cut the base off
TREE = {
    "prop_tree_palm": dict(trunk=(0.55, 0.85), crown=(1.35, 1.35, 1.35), mound=True),
    "prop_tree_a": dict(trunk=(0.62, 1.0), crown=(1.0, 1.4, 1.0), mound=False),      # its crown came out flat, front to back
}


# --------------------------------------------------------------------------- reading
def ref_size(kind, mid):
    """Blender-space (x, y, z) size, triangle count and LOD triangle count of the stand-in with this id."""
    out = {}
    for suffix, key in (("", "main"), ("_lod1", "lod")):
        p = os.path.join(STANDIN, kind, mid + suffix + ".glb")
        if not os.path.exists(p):
            continue
        with open(p, "rb") as f:
            f.read(12)
            clen, _ = struct.unpack("<II", f.read(8))
            doc = json.loads(f.read(clen))
        lo, hi, tris = np.full(3, 1e9), np.full(3, -1e9), 0
        acc = doc.get("accessors", [])
        for node in doc.get("nodes", []):
            if "mesh" not in node:
                continue
            t = np.array(node.get("translation", [0, 0, 0]), float)
            for prim in doc["meshes"][node["mesh"]]["primitives"]:
                a = acc[prim["attributes"]["POSITION"]]
                lo, hi = np.minimum(lo, np.array(a["min"]) + t), np.maximum(hi, np.array(a["max"]) + t)
                tris += acc[prim["indices"]]["count"] // 3
        size = hi - lo
        out[key] = dict(size=(float(size[0]), float(size[2]), float(size[1])), tris=tris)
    return out


def load_ai(path):
    """Import the GLB as one mesh object. Returns (object, texture[h,w,3] sRGB 0..1 with row 0 at the bottom, or None)."""
    L.reset_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    L.set_active(meshes[0], also=meshes[1:])
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    L.apply_transform(obj)
    for o in list(bpy.context.scene.objects):
        if o is not obj:
            bpy.data.objects.remove(o, do_unlink=True)
    img = None
    for m in obj.data.materials:
        if not (m and m.use_nodes):
            continue
        bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        todo, seen = ([l.from_node for l in bsdf.inputs["Base Color"].links] if bsdf else []), set()
        while todo and img is None:
            n = todo.pop()
            if n.name in seen:
                continue
            seen.add(n.name)
            if n.type == "TEX_IMAGE" and n.image is not None:
                img = n.image
            todo += [l.from_node for i in n.inputs for l in i.links]
    tex = None
    if img is not None:
        w, h = img.size
        buf = np.empty(w * h * img.channels, np.float32)
        img.pixels.foreach_get(buf)
        tex = buf.reshape(h, w, img.channels)[:, :, :3].copy()
    return obj, tex


# --------------------------------------------------------------------------- fixing
def clean(obj):
    L.set_active(obj)
    before = len(obj.data.vertices)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.mesh.delete_loose()
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    welded = before - len(obj.data.vertices)
    crumbs = L.keep_largest_islands(obj, 0.02)
    return welded, crumbs


def rotate_z(obj, deg):
    if abs(deg) > 1e-3:
        obj.rotation_mode = "XYZ"                # glTF imports arrive in quaternion mode, where rotation_euler is ignored
        obj.rotation_euler = (0, 0, math.radians(deg))
        L.apply_transform(obj)


def min_rect(P):
    """Smallest rectangle around the footprint. Returns (angle of its long side from +X in degrees, long/short ratio)."""
    from scipy.spatial import ConvexHull
    xy = np.asarray(P[:, :2], np.float64)
    hull = xy[ConvexHull(xy).vertices]
    best = None
    for i in range(len(hull)):
        e = hull[(i + 1) % len(hull)] - hull[i]
        n = np.linalg.norm(e)
        if n < 1e-9:
            continue
        c, s = e / n
        q = hull @ np.array([[c, s], [-s, c]]).T
        ext = q.max(0) - q.min(0)
        if best is None or ext[0] * ext[1] < best[0]:
            best = (ext[0] * ext[1], math.degrees(math.atan2(s, c)), ext)
    _, ang, ext = best
    if ext[1] > ext[0]:
        ang, ext = ang + 90.0, ext[::-1]
    return ang, float(ext[0] / max(ext[1], 1e-9))


def wrap(deg, period):
    """Fold an angle into (-period/2, period/2]."""
    d = (deg + period / 2) % period - period / 2
    return d + period if d <= -period / 2 else d


def align(obj, long_axis, min_ratio=1.12):
    """Turn about Z by the smallest angle that puts the footprint's long side on `long_axis` ('x' or 'y').
    The picture shows the object from its front (people) or front three-quarter (vehicles, props), so the smallest
    turn keeps the front on -Y. Returns (degrees turned, long/short ratio)."""
    ang, ratio = min_rect(L.bounds(obj)[2])
    if ratio < min_ratio:
        return 0.0, ratio
    turn = wrap((0.0 if long_axis == "x" else 90.0) - ang, 180.0)
    rotate_z(obj, turn)
    return turn, ratio


def align_box(obj, front_wide):
    """Box-like props: square the footprint to the axes with the smallest turn; props with a front get their wide
    side on X, keeping the face the picture showed towards -Y."""
    ang, ratio = min_rect(L.bounds(obj)[2])
    if ratio < 1.04:
        return 0.0, ratio
    turn = wrap(-ang, 90.0)                       # some side onto X, |turn| <= 45
    rotate_z(obj, turn)
    lo, hi, _ = L.bounds(obj)
    if front_wide and (hi[1] - lo[1]) > (hi[0] - lo[0]) * 1.08:
        extra = -90.0 if turn > 0 else 90.0       # the side face that was visible becomes the front
        rotate_z(obj, extra)
        turn += extra
    return turn, ratio


# --------------------------------------------------------------------------- painting
def match_darks(a, ref_path):
    """The paint model tints dark cloth and hair (olive green on black trousers). Where the picture it painted from
    has neutral darks, pull the texture's darks back to the picture's saturation; mid-tones and lights stay."""
    from PIL import Image
    if not (ref_path and os.path.exists(ref_path)):
        return a, ""
    r = np.asarray(Image.open(ref_path).convert("RGBA"), np.float32) / 255

    def dark_sat(rgb, m):
        v = rgb.max(2)
        s = (v - rgb.min(2)) / np.maximum(v, 1e-4)
        d = m & (v < 0.32) & (v > 0.02)
        return (float(np.median(s[d])) if d.sum() > 400 else None), v

    s_ref, _ = dark_sat(r[..., :3], r[..., 3] > 0.5)
    s_tex, v = dark_sat(a, np.ones(a.shape[:2], bool))
    if s_ref is None or s_tex is None or s_tex < s_ref + 0.12:
        return a, ""
    k = max(s_ref / s_tex, 0.12)
    t = np.clip((v - 0.22) / 0.12, 0, 1)
    f = (k + (1 - k) * t * t * (3 - 2 * t))[..., None]
    g = (a * np.array([0.299, 0.587, 0.114], np.float32)).sum(2, keepdims=True)
    return np.clip(g + (a - g) * f, 0, 1), f"darks desaturated x{k:.2f} (picture {s_ref:.2f}, paint {s_tex:.2f})"


def touch_up(tex, src=None, sat=1.08, gamma=1.0, lift=0.0):
    """Light grading of the generated texture: fill never-painted (pure black) texels from their neighbours, bring
    tinted darks back to the picture the mesh was made from (<id>_rgba.png next to the GLB), a little saturation,
    optional gamma / lift."""
    from scipy import ndimage
    a = tex.astype(np.float32)
    empty = a.max(2) < 0.012
    filled = 0
    if 0 < empty.mean() < 0.9:
        idx = ndimage.distance_transform_edt(empty, return_distances=False, return_indices=True)
        a = a[idx[0], idx[1]]
        filled = float(empty.mean())
    a, note = match_darks(a, src[:-4] + "_rgba.png" if src else None)
    if note:
        print("    paint:", note)
    g = a.mean(2, keepdims=True)
    a = np.clip(g + (a - g) * sat, 0, 1)
    if gamma != 1.0:
        a = a ** gamma
    if lift:
        a = a * (1 - lift) + lift
    return a, filled


def save_texture(tex, path, size):
    from PIL import Image
    im = Image.fromarray((np.clip(tex[::-1], 0, 1) * 255 + 0.5).astype(np.uint8))
    if im.size[0] != size:
        im = im.resize((size, size), Image.LANCZOS)
    im.save(path)
    return path


def set_material(obj, name, path, roughness, metallic=0.0):
    obj.data.materials.clear()
    obj.data.materials.append(L.image_material(name, path, roughness=roughness, metallic=metallic))


def prepare(src, mid, yaw):
    obj, tex = load_ai(src)
    obj.name = mid
    raw = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    welded, crumbs = clean(obj)
    rotate_z(obj, yaw)
    return obj, tex, f"raw {raw} tris, welded {welded} verts, removed {crumbs} loose verts"


# --------------------------------------------------------------------------- characters
def build_char(cid, src, out_root, yaw=0.0, tex_px=1024, tris=9000, lod_tris=2300):
    t0 = time.time()
    out = os.path.join(out_root, "people")
    os.makedirs(os.path.join(out, "tex"), exist_ok=True)
    ref = ref_size("people", cid)
    obj, tex, note = prepare(src, cid, yaw)
    turn, ratio = align(obj, "x")                                     # arms of the A-pose span X
    H = ref["main"]["size"][2] if ref else 1.75
    L.normalize_to(obj, height=H)
    # stand on the body's own axis: the bounding box is pulled off-centre by a backpack or an uneven arm
    lo, hi, P = L.bounds(obj)
    torso = P[(P[:, 2] > 0.45 * H) & (P[:, 2] < 0.75 * H) & (np.abs(P[:, 0]) < 0.14 * H)]
    feet = P[P[:, 2] < 0.06 * H]
    if len(torso) > 20 and len(feet) > 10:
        cx = float((torso[:, 0].min() + torso[:, 0].max()) / 2)
        cy = float((feet[:, 1].min() + feet[:, 1].max()) / 2) * 0.5 + float((torso[:, 1].min() + torso[:, 1].max()) / 2) * 0.5
        obj.location = (-cx, -cy, 0)
        L.apply_transform(obj)
    n = L.decimate(obj, tris)
    L.shade_smooth(obj)
    filled = 0.0
    if tex is not None:
        tex, filled = touch_up(tex, src)
        set_material(obj, cid, save_texture(tex, os.path.join(out, "tex", cid + ".png"), tex_px), roughness=0.78)
    J = L.detect_landmarks(obj, crotch=CROTCH.get(cid))
    arm = L.build_armature(cid + "_rig", J)
    method, bad = L.skin(obj, arm)
    an = L.Animator(arm)
    L.humanoid_clips(an, H=J["_H"])
    info = L.export_glb(os.path.join(out, cid + ".glb"), [arm, obj], animations=True)
    n1 = L.decimate_lod(obj, lod_tris)
    lod = L.export_glb(os.path.join(out, cid + "_lod1.glb"), [arm, obj], animations=False, image_format="NONE")
    lo, hi, _ = L.bounds(obj)
    fr = lambda k: f"{J[k].z / H:.2f}"
    print(f"[{cid}] {note}; turned {yaw + turn:.1f} deg (footprint {ratio:.2f}); H={H:.2f} W={hi[0] - lo[0]:.2f} D={hi[1] - lo[1]:.2f}; "
          f"tris {n} / lod {n1}; skin={method} unweighted={bad}; texture {'none' if tex is None else tex_px} (filled {filled:.1%}); "
          f"{info['bytes'] // 1024} KB + {lod['bytes'] // 1024} KB; clips {len(info['animations'])}; joints {info['skins']}; {time.time() - t0:.0f}s")
    print(f"    landmarks (fraction of height): hip {fr('hip_L')} knee {fr('knee_L')} ankle {fr('ankle_L')} neck {fr('neck')} "
          f"shoulder {fr('shoulder_L')} x={J['shoulder_L'].x / H:.2f} wrist x={J['wrist_L'].x / H:.2f} z={fr('wrist_L')} | R wrist x={J['wrist_R'].x / H:.2f}")
    print(f"    legs: crotch {J['_crotch']:.2f} ({J['_crotch_how']}); hip x L {J['hip_L'].x / H:+.3f} R {J['hip_R'].x / H:+.3f}; "
          f"knee x L {J['knee_L'].x / H:+.3f} R {J['knee_R'].x / H:+.3f}; ankle x L {J['ankle_L'].x / H:+.3f} R {J['ankle_R'].x / H:+.3f}")
    return info


# --------------------------------------------------------------------------- props
def shape_tree(obj, trunk, crown, mound):
    """Reshape a generated tree (metres, standing on z = 0): slimmer trunk, larger crown, no mound under it."""
    import bmesh
    step = 0.1
    note = []

    def rings(P):
        """Per 10 cm of height: centre of what stands there and how far it reaches from that centre."""
        out = []
        for z in np.arange(0.0, float(P[:, 2].max()), step):
            s = P[(P[:, 2] >= z) & (P[:, 2] < z + step)]
            if len(s) < 3:
                out.append(None)
                continue
            c = (s[:, :2].min(0) + s[:, :2].max(0)) / 2
            out.append((z, c, float(np.hypot(*(s[:, :2] - c).T).max())))
        return out

    def trunk_radius(R, z0=1.4, z1=2.0):
        r = [q[2] for q in R if q and z0 <= q[0] < z1]
        return float(np.median(r)) if r else 0.3

    _, _, P = L.bounds(obj)
    if mound:
        R = rings(P)
        ref = trunk_radius(R)
        wide = [q[0] for q in R if q and q[0] < 1.4 and q[2] > 1.6 * ref]
        if wide:
            cut = max(wide) + step
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut), plane_no=(0, 0, 1), clear_inner=True)
            bm.to_mesh(obj.data)
            bm.free()
            obj.data.update()
            tufts = L.keep_largest_islands(obj, 0.05)                 # the tips of the grass that stood higher than the cut
            _, _, P = L.bounds(obj)
            P[:, 2] -= cut
            note.append(f"mound cut at {cut:.2f} m ({tufts} tuft verts dropped)")
    R = rings(P)
    ref = trunk_radius(R)
    # the crown starts where something first reaches far out from the trunk
    top = next((q[0] for q in R if q and q[0] > 1.5 and q[2] > 2.2 * ref), float(P[:, 2].max()))
    line = [(q[0] + step / 2, q[1], q[2]) for q in R if q and q[0] < top]          # the trunk's own line, slab by slab
    zs = np.array([q[0] for q in line])
    cx = np.interp(P[:, 2], zs, np.array([q[1][0] for q in line]))
    cy = np.interp(P[:, 2], zs, np.array([q[1][1] for q in line]))
    ctop = np.array([line[-1][1][0], line[-1][1][1]])
    z = P[:, 2]
    low = min(2.0, 0.6 * top)
    f = trunk[0] + (trunk[1] - trunk[0]) * np.clip((z - low) / max(top - low, 1e-3), 0, 1)      # thickness along the trunk
    below = z < top
    P[below, 0] = cx[below] + (P[below, 0] - cx[below]) * f[below]
    P[below, 1] = cy[below] + (P[below, 1] - cy[below]) * f[below]
    # above: the crown grows from the trunk's top; the trunk inside it widens from its own thickness to the crown's scale
    up = ~below
    d = np.hypot(P[:, 0] - ctop[0], P[:, 1] - ctop[1])
    inner = np.clip((z - top) / 0.5, 0, 1)
    inner = np.where(d > 1.8 * line[-1][2], 1.0, inner)                                         # leaves: the full scale at once
    sx = trunk[1] + (crown[0] - trunk[1]) * inner
    sy = trunk[1] + (crown[1] - trunk[1]) * inner
    P[up, 0] = ctop[0] + (P[up, 0] - ctop[0]) * sx[up]
    P[up, 1] = ctop[1] + (P[up, 1] - ctop[1]) * sy[up]
    P[up, 2] = top + (P[up, 2] - top) * crown[2]
    obj.data.vertices.foreach_set("co", P.astype(np.float32).ravel())
    obj.data.update()
    note.append(f"trunk x{trunk[0]}..x{trunk[1]} up to {top:.2f} m (was {2 * ref:.2f} m thick at 1.7 m), crown x{crown}")
    return "; ".join(note), top


def drop_pale_lump(obj, tex, box, spread=0.10, floor=0.47):
    """Delete the colourless faces inside a box (metres, after sizing): the bus shelter came with a white lump of
    nothing in particular behind its poster. box = (x0, x1, y0, y1, z0, z1); a face goes when its texel is grey or
    white (channels within `spread` of each other, none below `floor`)."""
    import bmesh
    me = obj.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    vi = np.empty(n * 3, np.int32); me.loop_triangles.foreach_get("vertices", vi)
    li = np.empty(n * 3, np.int32); me.loop_triangles.foreach_get("loops", li)
    pi = np.empty(n, np.int32); me.loop_triangles.foreach_get("polygon_index", pi)
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].data.foreach_get("uv", uv)
    c = L.bounds(obj)[2][vi.reshape(-1, 3)].mean(1)
    t = uv.reshape(-1, 2)[li.reshape(-1, 3)].mean(1)
    h, w = tex.shape[:2]
    col = tex[np.clip((t[:, 1] % 1 * h).astype(int), 0, h - 1), np.clip((t[:, 0] % 1 * w).astype(int), 0, w - 1)]
    pale = (col.max(1) - col.min(1) < spread) & (col.min(1) > floor)
    inside = (c[:, 0] > box[0]) & (c[:, 0] < box[1]) & (c[:, 1] > box[2]) & (c[:, 1] < box[3]) & (c[:, 2] > box[4]) & (c[:, 2] < box[5])
    doomed = set(int(i) for i in pi[pale & inside])
    if not doomed:
        return "no pale lump found"
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in doomed], context="FACES")
    bm.to_mesh(me)
    bm.free()
    me.update()
    crumbs = L.keep_largest_islands(obj, 0.02)
    return f"pale lump removed: {len(doomed)} faces, {crumbs} loose verts after it"


REPAIR = {"prop_busstop": lambda obj, tex: drop_pale_lump(obj, tex, (-1.2, 1.2, 0.12, 0.9, 0.28, 2.0))}


def build_prop(pid, src, out_root, yaw=0.0, tex_px=512):
    t0 = time.time()
    out = os.path.join(out_root, "props")
    os.makedirs(os.path.join(out, "tex"), exist_ok=True)
    ref = ref_size("props", pid)
    obj, tex, note = prepare(src, pid, yaw)
    turn, ratio = align_box(obj, pid in FRONT_WIDE)
    lo, hi, _ = L.bounds(obj)
    dims = hi - lo
    if ref:
        rs = ref["main"]["size"]
        k = 2 if pid in MATCH_HEIGHT else int(np.argmax(rs))          # match the stand-in's largest dimension, or its height
        obj.scale = (rs[k] / dims[k],) * 3
        L.apply_transform(obj)
    trunk_top = None
    if pid in TREE:
        L.normalize_to(obj)
        more, trunk_top = shape_tree(obj, **TREE[pid])
        note += "; " + more
        if ref:                                                       # the reshaping changed the size it was matched to
            lo, hi, _ = L.bounds(obj)
            obj.scale = (rs[k] / (hi - lo)[k],) * 3
            trunk_top *= rs[k] / (hi - lo)[k]
            L.apply_transform(obj)
    L.normalize_to(obj)                                               # centre, base on the ground
    if pid in REPAIR and tex is not None:
        note += "; " + REPAIR[pid](obj, tex)
        L.normalize_to(obj)
    points = {}
    if pid in ROOTED:
        # a lamp's arm or a leaning trunk pulls the box centre away from the foot, and the game plants the origin
        lo, hi, P = L.bounds(obj)
        foot = P[P[:, 2] < max(0.05, 0.03 * hi[2])]
        obj.location = (-float((foot[:, 0].min() + foot[:, 0].max()) / 2), -float((foot[:, 1].min() + foot[:, 1].max()) / 2), 0)
        L.apply_transform(obj)
    if pid == "prop_lamp":
        # the light sits under the lamp head: the top of the model, away from the pole (game axes: y up, +z forward)
        lo, hi, P = L.bounds(obj)
        reach = np.hypot(P[:, 0], P[:, 1])
        head = P[(P[:, 2] > 0.88 * hi[2]) & (reach > 0.55 * reach[P[:, 2] > 0.88 * hi[2]].max())]
        points["light"] = [round(float(np.median(head[:, 0])), 3), round(float(np.percentile(head[:, 2], 8)) - 0.03, 3), round(-float(np.median(head[:, 1])), 3)]
    budget = max(300, min(3500, int(ref["main"]["tris"] * 1.6))) if ref else 1500
    n = L.decimate(obj, budget)
    L.shade_smooth(obj)
    filled = 0.0
    if tex is not None:
        tex, filled = touch_up(tex, src)
        set_material(obj, pid, save_texture(tex, os.path.join(out, "tex", pid + ".png"), tex_px), roughness=0.7)
    info = L.export_glb(os.path.join(out, pid + ".glb"), [obj], animations=False)
    extra = ""
    if points:
        json.dump(points, open(os.path.join(out, pid + "_anchors.json"), "w"))
        extra = f" anchors {points}"
    if ref and "lod" in ref:
        keep = L.bounds(obj)[2][:, 2] < trunk_top if trunk_top else None      # a distant tree still needs its trunk
        lo0, hi0, _ = L.bounds(obj)
        n1 = L.decimate_lod(obj, max(80, ref["lod"]["tris"]), keep=keep)
        # collapsing a rounded shape to a hundred triangles shrinks it (the hydrant lost a fifth of its height): give the
        # distant version the size of the near one, so the object does not change size where the two are swapped
        lo1, hi1, P = L.bounds(obj)
        fit = (hi0 - lo0) / np.maximum(hi1 - lo1, 1e-6)
        if np.abs(fit - 1).max() > 0.02:
            obj.data.vertices.foreach_set("co", ((P - lo1) * fit + lo0).astype(np.float32).ravel())
            obj.data.update()
        else:
            fit = None
        lod = L.export_glb(os.path.join(out, pid + "_lod1.glb"), [obj], animations=False, image_format="NONE")
        extra += f" / lod {n1} ({lod['bytes'] // 1024} KB" + (f", stretched x{fit[0]:.2f} y{fit[1]:.2f} z{fit[2]:.2f} to the model's size)" if fit is not None else ")")
    lo, hi, _ = L.bounds(obj)
    want = "x".join(f"{v:.2f}" for v in ref["main"]["size"]) if ref else "?"
    print(f"[{pid}] {note}; turned {yaw + turn:.1f} deg (footprint {ratio:.2f}); size {hi[0] - lo[0]:.2f}x{hi[1] - lo[1]:.2f}x{hi[2]:.2f} (stand-in {want}); "
          f"tris {n}{extra}; texture {'none' if tex is None else tex_px} (filled {filled:.1%}); {info['bytes'] // 1024} KB; {time.time() - t0:.0f}s")
    return info


# --------------------------------------------------------------------------- vehicles
TINTABLE = {"veh_hatch", "veh_sport", "veh_van", "veh_scooter"}        # the game repaints these (neutral paint + tint mask)
WELL = (0.045, 0.046, 0.055)                                           # wheel-well colour, sRGB


def find_wheels(P, two_wheeler, prior, prior_r, prior_w):
    """Wheels of a grounded, axis-aligned vehicle (front at -Y, left at +X) from its lowest points.
    Returns {node name: dict(x, y, r, w, sx)} and a note; falls back to the stand-in's layout where it finds nothing."""
    lo, hi = P.min(0), P.max(0)
    ymid = (lo[1] + hi[1]) / 2
    out, notes = {}, []
    for name, (px, py, pr) in prior.items():
        sx = 0 if two_wheeler else (1 if px > 0 else -1)
        front = py < 0
        side = (P[:, 1] < ymid) == front
        if sx:
            side &= P[:, 0] * sx > 0.15 * (hi[0] - lo[0]) / 2
        low = P[side & (P[:, 2] < 0.05)]
        if len(low) < 6:
            out[name] = dict(x=px, y=py, r=prior_r, w=prior_w, sx=sx)
            notes.append(f"{name}: not found, stand-in position")
            continue
        yc = float(np.median(low[:, 1]))
        near = P[side & (np.abs(P[:, 1] - yc) < 0.22) & (P[:, 2] < 0.14)]
        if sx:
            ax = np.abs(near[:, 0])
            x_out, x_in = float(np.percentile(ax, 98)), float(np.percentile(ax, 4))
            w = float(np.clip(x_out - x_in, 0.16, 0.30))
            xc = x_out - w / 2
        else:
            w = float(np.clip(np.percentile(near[:, 0], 97) - np.percentile(near[:, 0], 3), 0.09, 0.16))
            xc, x_out = 0.0, w / 2
        rs = []
        for h in (0.05, 0.075, 0.10, 0.125):                           # chord of the tyre circle at height h
            band = P[side & (np.abs(P[:, 2] - h) < 0.012) & (np.abs(P[:, 1] - yc) < 0.75 * prior_r * 1.4)]
            if sx:
                band = band[np.abs(band[:, 0]) > x_out - 0.10]
            if len(band) >= 4:
                c = float(band[:, 1].max() - band[:, 1].min()) / 2
                rs.append((c * c + h * h) / (2 * h))
        r = float(np.median(rs)) if rs else prior_r
        if not (0.72 * prior_r <= r <= 1.35 * prior_r):
            notes.append(f"{name}: radius {r:.2f} implausible, stand-in {prior_r:.2f}")
            r = prior_r
        out[name] = dict(x=sx * xc, y=yc, r=r, w=w, sx=sx)
    # symmetry: one radius and width per vehicle, axles square to the body, equal track
    r = float(np.median([v["r"] for v in out.values()]))
    w = float(np.median([v["w"] for v in out.values()]))
    for v in out.values():
        v["r"], v["w"] = r, w
    if not two_wheeler:
        for a, b in (("wheel_fl", "wheel_fr"), ("wheel_rl", "wheel_rr")):
            y = (out[a]["y"] + out[b]["y"]) / 2
            x = (abs(out[a]["x"]) + abs(out[b]["x"])) / 2
            out[a].update(y=y, x=x)
            out[b].update(y=y, x=-x)
    return out, "; ".join(notes)


def paint_mask(tex, valid):
    """Body paint = the dominant saturated hue of the texture. Returns (mask 0..1, hue in degrees)."""
    import colorsys  # noqa: F401
    r, g, b = tex[..., 0], tex[..., 1], tex[..., 2]
    mx, mn = tex.max(2), tex.min(2)
    v, c = mx, mx - mn
    sat = np.where(mx > 1e-4, c / np.maximum(mx, 1e-4), 0)
    hue = np.zeros_like(mx)
    m = c > 1e-4
    rc = np.where(m, ((g - b) / np.maximum(c, 1e-4)) % 6, 0)
    gc = np.where(m, (b - r) / np.maximum(c, 1e-4) + 2, 0)
    bc = np.where(m, (r - g) / np.maximum(c, 1e-4) + 4, 0)
    hue = np.where(mx == r, rc, np.where(mx == g, gc, bc)) * 60.0
    wgt = (sat * v * valid * (sat > 0.3) * (v > 0.25)).ravel()
    hist, edges = np.histogram(hue.ravel(), bins=72, range=(0, 360), weights=wgt)
    hist = np.convolve(np.concatenate([hist[-2:], hist, hist[:2]]), np.ones(5) / 5, "valid")
    h0 = float(edges[int(np.argmax(hist))] + 2.5)
    dh = np.abs((hue - h0 + 180) % 360 - 180)
    step = lambda x, a, b_: np.clip((x - a) / (b_ - a), 0, 1)
    mask = (1 - step(dh, 22, 38)) * step(sat, 0.22, 0.42) * step(v, 0.16, 0.32)
    return mask.astype(np.float32), h0, float((mask * valid).sum() / max(valid.sum(), 1))


def squash_top(obj, z0, target, blend=0.12, least=0.72):
    """Lower an object to `target` height by compressing only what lies above z0. The compression sets in smoothly over
    `blend` metres, so no crease appears. Returns the factor used above the blend (1.0 = nothing done)."""
    me = obj.data
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    z = co[:, 2] - co[:, 2].min()
    h = float(z.max())
    if h <= target * 1.03 or h - z0 - blend <= 0.2:
        return 1.0
    k = max(least, (target - z0 - blend / 2) / (h - z0 - blend / 2))
    t = np.clip(z - z0, 0, blend)
    over = np.clip(z - z0 - blend, 0, None)
    co[:, 2] = co[:, 2].min() + np.minimum(z, z0) + t + (k - 1) * t * t / (2 * blend) + k * over
    me.vertices.foreach_set("co", co.ravel())
    me.update()
    return float(k)


def build_vehicle(vid, src, out_root, yaw=0.0, tex_px=1024):
    import vehicles as V
    import build_vehicles as BV
    from PIL import Image
    t0 = time.time()
    out = os.path.join(out_root, "vehicles")
    os.makedirs(os.path.join(out, "tex"), exist_ok=True)
    two = vid == "veh_scooter"
    ref = ref_size("vehicles", vid)
    _, prior, meta = V.scooter() if two else V.car(vid)
    body, tex, note = prepare(src, "body", yaw)
    turn, ratio = align(body, "y")
    L.normalize_to(body, length=ref["main"]["size"][1] if ref else 4.2)
    squeeze, squash = 1.0, 1.0
    if ref and not two:
        # generated cars are chunkier than the box the game drives and collides: bring the width to the stand-in's
        # (seen from the side nothing changes, so the wheels stay round)
        lo, hi, _ = L.bounds(body)
        squeeze = float(np.clip(ref["main"]["size"][0] / (hi[0] - lo[0]), 0.86, 1.0))
        if squeeze < 0.97:
            body.scale = (squeeze, 1, 1)
            L.apply_transform(body)
        # ... and taller: toy proportions put a saloon's roof above a person's head. Everything above the wheels is
        # pressed down until the car is at most 1.25 x the stand-in's height; the wheels and their arches keep their shape
        squash = squash_top(body, 2.15 * meta["wheel_r"], 1.25 * ref["main"]["size"][2])
    nb = L.decimate(body, meta["tris"])
    L.shade_smooth(body)
    P = L.bounds(body)[2]
    if two:
        # mirrors, the stand and the handlebar skew a two-wheeler's footprint: square it on its own contact patches
        # (second pass: only what lies close to the wheel line, which leaves the stand's foot out)
        for window in (None, 0.09):
            low = P[P[:, 2] < 0.04]
            if window:
                low = low[np.abs(low[:, 0] - np.median(low[:, 0])) < window]
            ymid = (P[:, 1].min() + P[:, 1].max()) / 2
            f, b = low[low[:, 1] < ymid], low[low[:, 1] >= ymid]
            if len(f) < 4 or len(b) < 4:
                break
            xf, yf, xb, yb = (float(np.median(a)) for a in (f[:, 0], f[:, 1], b[:, 0], b[:, 1]))
            fine = wrap(-90.0 - math.degrees(math.atan2(yf - yb, xf - xb)), 360.0)
            if abs(fine) >= 20:
                break
            rotate_z(body, fine)
            turn += fine
            L.normalize_to(body, length=ref["main"]["size"][1] if ref else 1.9)
            P = L.bounds(body)[2]
            low = P[P[:, 2] < 0.04]                                  # put the wheel line, not the mirrors, on x = 0
            body.location = (-float(np.median(low[:, 0])), 0, 0)
            L.apply_transform(body)
            P = L.bounds(body)[2]
    wheels, wnote = find_wheels(P, two, prior, meta["wheel_r"], meta["wheel_w"])
    r, w = next(iter(wheels.values()))["r"], next(iter(wheels.values()))["w"]

    # ---- paint: touch up, darken what becomes wheel well, split off the body colour as a tint mask
    tex, filled = touch_up(tex if tex is not None else np.full((tex_px, tex_px, 3), 0.6, np.float32), src)
    tex = np.asarray(Image.fromarray((tex * 255).astype(np.uint8)).resize((tex_px, tex_px), Image.LANCZOS), np.float32) / 255
    mask, pos, _ = L.raster_uv(body, tex_px)
    well = np.zeros(mask.shape, bool)
    if not two:
        for v in wheels.values():
            d2 = (pos[..., 1] - v["y"]) ** 2 + (pos[..., 2] - v["r"]) ** 2
            well |= mask & (d2 < (1.10 * v["r"]) ** 2) & (pos[..., 0] * v["sx"] > abs(v["x"]) - v["w"] / 2 - 0.03)
        from scipy import ndimage
        well = ndimage.binary_dilation(well, iterations=2)
        tex[well] = WELL
    tint_note = ""
    if vid in TINTABLE:
        pm, hue, share = paint_mask(tex, (mask & ~well).astype(np.float32))
        if min(hue, 360 - hue) < 30 and not two:
            # red paint swallows the red tail lamps: at the rear corners, where the lamps sit, the paint keeps its own
            # colour whatever tint the game gives the car
            lo_, hi_ = P.min(0), P.max(0)
            lamp = (pos[..., 1] > hi_[1] - 0.30) & (np.abs(np.abs(pos[..., 0]) - 0.378 * (hi_[0] - lo_[0])) < 0.22) \
                & (np.abs(pos[..., 2] - 0.46 * hi_[2]) < 0.13)
            pm = np.where(mask & lamp, 0.0, pm).astype(np.float32)
        val = tex.max(2)
        ref_v = float(np.median(val[(pm > 0.8) & mask])) if ((pm > 0.8) & mask).sum() > 50 else 0.8
        grey = np.clip(val / max(ref_v, 0.2) * 0.90, 0, 1)[..., None].repeat(3, 2)
        tex = tex * (1 - pm[..., None]) + grey * pm[..., None]
        Image.fromarray((pm[::-1] * 255).astype(np.uint8)).convert("RGB").save(os.path.join(out, vid + "_mask.jpg"), quality=90)
        tint_note = f"paint hue {hue:.0f} deg on {share:.0%} of the body; "
    set_material(body, vid + "_body", save_texture(tex, os.path.join(out, "tex", vid + "_body.png"), tex_px), roughness=0.38, metallic=0.15)

    # ---- wheels
    root = bpy.data.objects.new(vid, None)
    bpy.context.scene.collection.objects.link(root)
    body.name = "body"
    body.parent = root
    objs = [root, body]
    if two:
        # the scooter's own wheels are cut loose so they can spin: faces inside the tyre circle near the centre plane
        me = body.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        for name, v in wheels.items():
            inside = ((co[:, 1] - v["y"]) ** 2 + (co[:, 2] - v["r"]) ** 2 < (0.97 * v["r"]) ** 2) & (np.abs(co[:, 0]) < v["w"] / 2 + 0.012)
            sel = np.array([all(inside[i] for i in p.vertices) for p in me.polygons], bool)
            if sel.sum() < 12:
                continue
            L.set_active(body)
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_mode(type="FACE")
            bpy.ops.mesh.select_all(action="DESELECT")
            bpy.ops.object.mode_set(mode="OBJECT")
            me.polygons.foreach_set("select", sel)
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.separate(type="SELECTED")
            bpy.ops.object.mode_set(mode="OBJECT")
            part = next(o for o in bpy.context.selected_objects if o is not body)
            part.name = name
            c = Vector((0.0, v["y"], v["r"]))
            part.data.transform(__import__("mathutils").Matrix.Translation(-c))
            part.location = c
            part.parent = root
            objs.append(part)
            me = body.data
            co = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
        nw = sum(len(o.data.polygons) for o in objs[2:])
    else:
        me = body.data
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        for v in wheels.values():                                      # push the generated wheel back into a dark well
            x_in = abs(v["x"]) - v["w"] / 2 - 0.03
            sel = ((co[:, 1] - v["y"]) ** 2 + (co[:, 2] - v["r"]) ** 2 < (1.08 * v["r"]) ** 2) & (co[:, 0] * v["sx"] > x_in)
            co[sel, 0] = v["sx"] * x_in
        me.vertices.foreach_set("co", co.ravel())
        me.update()
        w0, nw = BV.make_part("wheel_proto", V.wheel(r, w), 700, os.path.join(out, "tex", vid + "_wheel.png"), 256, roughness=0.8, smooth_it=0, ao=0.35)
        for i, (name, v) in enumerate(wheels.items()):
            o = w0 if i == 0 else w0.copy()
            if i:
                bpy.context.scene.collection.objects.link(o)
            o.name = name
            o.location = (v["x"], v["y"], v["r"])
            o.parent = root
            objs.append(o)
    info = L.export_glb(os.path.join(out, vid + ".glb"), objs, animations=False)

    # ---- lamp anchors (glTF space: x right... the game mirrors x, y up, z forward)
    P = L.bounds(body)[2]
    lo, hi = P.min(0), P.max(0)
    def surface(x, z, front):
        near = P[(np.abs(P[:, 0] - x) < 0.10) & (np.abs(P[:, 2] - z) < 0.10)]
        return float(near[:, 1].min() if front else near[:, 1].max()) if len(near) else float(lo[1] if front else hi[1])
    hx = 0.0 if two else 0.36 * (hi[0] - lo[0])
    hz = (0.78 if two else 0.42) * hi[2]
    tz = (0.50 if two else 0.46) * hi[2]
    hx, hz, tz = float(hx), float(hz), float(tz)
    anchors = {"head": {"x": round(hx, 3), "y": round(hz, 3), "z": round(-surface(hx, hz, True), 3)},
               "tail": {"x": round(hx * 1.05, 3), "y": round(tz, 3), "z": round(-surface(hx * 1.05, tz, False), 3)}}
    if vid == "veh_patrol":
        top = P[P[:, 2] > hi[2] - 0.06]
        anchors["siren"] = {"x": round(float(np.percentile(np.abs(top[:, 0]), 80)) * 0.6, 3), "y": round(float(hi[2]) - 0.03, 3), "z": round(-float(top[:, 1].mean()), 3)}
    anchors["wheels"] = {k: [round(v["x"], 3), round(v["r"], 3), round(-v["y"], 3)] for k, v in wheels.items()}
    plain = lambda o: {k: plain(v) for k, v in o.items()} if isinstance(o, dict) else [plain(v) for v in o] if isinstance(o, list) else float(o)
    json.dump(plain(anchors), open(os.path.join(out, vid + "_anchors.json"), "w"), indent=1)

    # ---- LOD
    lb = L.decimate_lod(body, 3200 if not two else 2600)
    if not two:
        L.decimate_lod(objs[2], 200)
        for o in objs[3:]:
            o.data = objs[2].data
    else:
        for o in objs[2:]:
            L.decimate_lod(o, 220)
    lod = L.export_glb(os.path.join(out, vid + "_lod1.glb"), objs, animations=False, image_format="NONE")
    print(f"[{vid}] {note}; turned {yaw + turn:.1f} deg (footprint {ratio:.2f}); LxWxH {hi[1] - lo[1]:.2f}x{hi[0] - lo[0]:.2f}x{hi[2]:.2f} "
          f"(stand-in {ref['main']['size'][1]:.2f}x{ref['main']['size'][0]:.2f}x{ref['main']['size'][2]:.2f}{f', top pressed x{squash:.2f}' if squash < 1 else ''}); body {nb} tris, wheels {nw}; "
          f"wheel r={r:.3f} w={w:.2f} at {[(round(v['x'], 2), round(v['y'], 2)) for v in wheels.values()]} {wnote}; {tint_note}"
          f"texture {tex_px} (filled {filled:.1%}); {info['bytes'] // 1024} KB + lod {lod['bytes'] // 1024} KB (body {lb}); nodes {[n for n in info['nodes'] if n]}; {time.time() - t0:.0f}s")
    return info


# --------------------------------------------------------------------------- weapons
MUZZLE = {"wpn_pistol": 0.23, "wpn_smg": 0.39, "wpn_shotgun": 0.65}     # stand-ins: metres from the grip to the muzzle


def build_weapon(wid, src, out_root, yaw=0.0, tex_px=256):
    """Guns are drawn from the side, so the mesh arrives with its length across the picture. Put the barrel on -Y, the
    top of the grip at the origin (where the hand bone holds it) and write the muzzle point the game flashes at."""
    t0 = time.time()
    out = os.path.join(out_root, "props")
    os.makedirs(os.path.join(out, "tex"), exist_ok=True)
    ref = ref_size("props", wid)
    obj, tex, note = prepare(src, wid, yaw)
    turn, ratio = align(obj, "y", min_ratio=1.0)
    lo, hi, P = L.bounds(obj)
    ln = hi[1] - lo[1]
    ends = [P[P[:, 1] < lo[1] + 0.08 * ln], P[P[:, 1] > hi[1] - 0.08 * ln]]
    tall = [float(e[:, 2].max() - e[:, 2].min()) for e in ends]
    if tall[0] > tall[1]:                                             # the thin end is the muzzle; grip and stock are behind
        rotate_z(obj, 180.0)
        turn += 180.0
    want = ref["main"]["size"][1] if ref else MUZZLE[wid] + 0.1
    lo, hi, _ = L.bounds(obj)
    obj.scale = (want / (hi[1] - lo[1]),) * 3
    L.apply_transform(obj)
    lo, hi, P = L.bounds(obj)
    ln, ht = hi[1] - lo[1], hi[2] - lo[2]
    # underside profile along the gun: the grip (and a magazine) hang below the receiver
    n = 48
    edges = np.linspace(lo[1], hi[1], n + 1)
    which = np.clip(np.searchsorted(edges, P[:, 1]) - 1, 0, n - 1)
    under = np.array([P[which == k, 2].min() if (which == k).any() else np.nan for k in range(n)])
    seen = ~np.isnan(under)
    under = np.interp(np.arange(n), np.flatnonzero(seen), under[seen])   # a coarse mesh leaves slices without a vertex
    line = float(np.median(under[: n // 2]))                          # receiver / barrel underside in the front half
    hang = under < line - 0.22 * ht
    runs, k = [], 0
    while k < n:
        if hang[k]:
            j = k
            while j + 1 < n and hang[j + 1]:
                j += 1
            runs.append((k, j))
            k = j + 1
        else:
            k += 1
    centre = lambda r: (edges[r[0]] + edges[r[1] + 1]) / 2
    guess = lo[1] + MUZZLE[wid]                                       # where the stand-in's grip would be
    grips = [r for r in runs if centre(r) > lo[1] + 0.3 * ln]
    tip = P[P[:, 1] < lo[1] + 0.04 * ln]
    tip_z = float((tip[:, 2].min() + tip[:, 2].max()) / 2)
    if grips:
        g = min(grips, key=lambda r: abs(centre(r) - guess))
        y0, z0, how = float(centre(g)), line - 0.015, f"grip found at {(centre(g) - lo[1]) / ln:.0%} of the length"
    else:
        y0, z0, how = float(guess), tip_z - 0.033, "no grip found: muzzle put where the stand-in has it"
    x0 = float(np.median(P[:, 0]))
    obj.location = (-x0, -y0, -z0)
    L.apply_transform(obj)
    budget = max(300, min(1200, int(ref["main"]["tris"] * 1.6))) if ref else 700
    nt = L.decimate(obj, budget)
    L.shade_smooth(obj)
    filled = 0.0
    if tex is not None:
        tex, filled = touch_up(tex, src)
        set_material(obj, wid, save_texture(tex, os.path.join(out, "tex", wid + ".png"), tex_px), roughness=0.5)
    info = L.export_glb(os.path.join(out, wid + ".glb"), [obj], animations=False)
    lo, hi, _ = L.bounds(obj)
    muzzle = [0.0, round(tip_z - z0, 3), round(-float(lo[1]), 3)]     # glTF axes: up, then forward
    json.dump({"muzzle": muzzle}, open(os.path.join(out, wid + "_anchors.json"), "w"))
    print(f"[{wid}] {note}; turned {yaw + turn:.1f} deg; {how}; size {hi[0] - lo[0]:.2f}x{hi[1] - lo[1]:.2f}x{hi[2] - lo[2]:.2f} "
          f"(stand-in {'x'.join(f'{v:.2f}' for v in ref['main']['size']) if ref else '?'}); muzzle {muzzle}; tris {nt}; "
          f"texture {'none' if tex is None else tex_px} (filled {filled:.1%}); {info['bytes'] // 1024} KB; {time.time() - t0:.0f}s")
    return info


BUILDERS = {"char_": build_char, "prop_": build_prop, "veh_": build_vehicle, "wpn_": build_weapon}

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    opts = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--") and "=" in a)
    src_dir, out_root, ids = args[0], args[1], args[2:]
    if not ids:
        ids = sorted(f[:-4] for f in os.listdir(src_dir) if f.endswith(".glb") and not f.endswith("_untextured.glb"))
    for mid in ids:
        fn = next((f for p, f in BUILDERS.items() if mid.startswith(p)), None)
        src = os.path.join(src_dir, mid + ".glb")
        if fn is None or not os.path.exists(src):
            print(f"[{mid}] skipped ({'no builder' if fn is None else 'no file'})")
            continue
        kw = dict(yaw=float(opts.get("yaw", DEFAULT_YAW.get(mid, 0))))
        if "tex" in opts:
            kw["tex_px"] = int(opts["tex"])
        fn(mid, src, out_root, **kw)
