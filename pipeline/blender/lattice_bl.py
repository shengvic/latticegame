"""Blender (bpy) toolkit for the LATTICE asset pipeline.

Covers what the brief asks Blender to do: fix up meshes, paint them, rig them, animate them,
and export game-ready GLB files that follow docs/DESIGN.md (bone/clip/node names, +Z forward
in glTF space, origin on the ground, meters).

Blender space used here: Z up, models face -Y (so they face +Z after glTF export),
character-left is +X.
"""
import json
import math
import os
import struct

import bpy  # must come first: it registers bmesh / mathutils
import bmesh
import numpy as np
from mathutils import Matrix, Quaternion, Vector

FPS = 30


# --------------------------------------------------------------------------- scene helpers
def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scn = bpy.context.scene
    scn.render.fps = FPS
    scn.unit_settings.system = "METRIC"
    return scn


def set_active(obj, also=()):
    bpy.ops.object.select_all(action="DESELECT")
    for o in also:
        o.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)])


# --------------------------------------------------------------------------- SDF sculpting
class Sculpt:
    """Tiny signed-distance 'sculpting' kit: smooth-union of primitives -> watertight mesh
    with per-vertex colors. Used for hand-made (non-AI) assets and for test meshes."""

    def __init__(self, lo, hi, voxel=0.012):
        self.lo = np.asarray(lo, dtype=np.float32)
        self.hi = np.asarray(hi, dtype=np.float32)
        self.voxel = voxel
        self.prims = []   # (fn, color_linear, k)
        self.paints = []  # (fn, color_linear)
        self.cuts = []    # fn  (subtractive)
        self.glows = []   # (fn, color_linear)  emissive regions

    # -- primitives (all return fn(P[N,3]) -> d[N])
    @staticmethod
    def f_capsule(a, b, ra, rb=None):
        a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
        rb = ra if rb is None else rb
        ab = b - a
        den = float(ab @ ab) + 1e-12
        def fn(P):
            t = np.clip(((P - a) @ ab) / den, 0.0, 1.0)
            c = a + t[:, None] * ab
            return np.linalg.norm(P - c, axis=1) - (ra + t * (rb - ra))
        return fn

    @staticmethod
    def f_ellipsoid(c, r):
        c = np.asarray(c, np.float32); r = np.asarray(r, np.float32)
        m = float(np.min(r))
        def fn(P):
            return (np.linalg.norm((P - c) / r, axis=1) - 1.0) * m
        return fn

    @staticmethod
    def f_box(c, half, rnd=0.0, rot=None):
        c = np.asarray(c, np.float32); half = np.asarray(half, np.float32) - rnd
        R = None if rot is None else np.asarray(Matrix(rot).to_3x3().inverted(), np.float32)
        def fn(P):
            Q = P - c
            if R is not None:
                Q = Q @ R.T
            q = np.abs(Q) - half
            return np.linalg.norm(np.maximum(q, 0.0), axis=1) + np.minimum(np.max(q, axis=1), 0.0) - rnd
        return fn

    @staticmethod
    def f_cyl(a, b, r):
        """Flat-capped cylinder from a to b."""
        a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
        ab = b - a
        L = float(np.linalg.norm(ab)); u = ab / (L + 1e-12)
        def fn(P):
            Q = P - a
            h = Q @ u
            rad = np.linalg.norm(Q - h[:, None] * u, axis=1)
            dz = np.abs(h - L / 2) - L / 2
            dr = rad - r
            return np.minimum(np.maximum(dz, dr), 0.0) + np.linalg.norm(np.maximum(np.stack([dz, dr], 1), 0.0), axis=1)
        return fn

    @staticmethod
    def f_sub(fa, fb):
        """fa with fb carved out of it (per-primitive, unlike Sculpt.cut which is global)."""
        return lambda P: np.maximum(fa(P), -fb(P))

    @staticmethod
    def f_and(fa, fb):
        return lambda P: np.maximum(fa(P), fb(P))

    # -- building
    def add(self, fn, color, k=0.015):
        self.prims.append((fn, srgb_to_linear(hex_rgb(color) if isinstance(color, str) else color), k))
        return self

    def capsule(self, a, b, ra, rb=None, color="#888888", k=0.015): return self.add(self.f_capsule(a, b, ra, rb), color, k)
    def ellipsoid(self, c, r, color="#888888", k=0.015): return self.add(self.f_ellipsoid(c, r), color, k)
    def box(self, c, half, rnd=0.01, color="#888888", k=0.01, rot=None): return self.add(self.f_box(c, half, rnd, rot), color, k)
    def cyl(self, a, b, r, color="#888888", k=0.008): return self.add(self.f_cyl(a, b, r), color, k)

    def paint(self, fn, color):
        """Recolor every surface point that lies inside fn (no geometry change)."""
        self.paints.append((fn, srgb_to_linear(hex_rgb(color) if isinstance(color, str) else color)))
        return self

    def cut(self, fn):
        self.cuts.append(fn)
        return self

    def glow(self, fn, color, paint=True):
        """Mark a painted region as emissive (baked into an emission texture)."""
        col = srgb_to_linear(hex_rgb(color) if isinstance(color, str) else color)
        self.glows.append((fn, col))
        if paint:
            self.paints.append((fn, col))
        return self

    def emission_at(self, P):
        P = np.asarray(P, np.float32)
        E = np.zeros((len(P), 3), np.float32)
        for fn, col in self.glows:
            E[fn(P) < 0] = col
        return E

    def field(self, G, want_color=True, chunk=400000):
        """Signed distance (and blended linear color) of the union at points G[N,3]."""
        G = np.asarray(G, np.float32)
        D = np.empty(len(G), np.float32)
        C = np.empty((len(G), 3), np.float32) if want_color else None
        for a in range(0, len(G), chunk):
            g = G[a:a + chunk]
            d_all = None
            c_all = None
            for fn, col, k in self.prims:
                d = fn(g).astype(np.float32)
                if d_all is None:
                    d_all = d
                    if want_color:
                        c_all = np.tile(col.astype(np.float32), (len(d), 1))
                    continue
                h = np.clip(0.5 + 0.5 * (d_all - d) / max(k, 1e-6), 0.0, 1.0)
                d_all = d_all * (1 - h) + d * h - k * h * (1 - h)
                if want_color:
                    c_all = c_all * (1 - h[:, None]) + col.astype(np.float32) * h[:, None]
            for fn in self.cuts:
                d_all = np.maximum(d_all, -fn(g).astype(np.float32))
            D[a:a + chunk] = d_all
            if want_color:
                C[a:a + chunk] = c_all
        return D, C

    def color_at(self, P):
        """Final painted color (linear RGB) at surface points P[N,3]."""
        P = np.asarray(P, np.float32)
        _, C = self.field(P, True)
        for fn, col in self.paints:
            C[fn(P) < 0] = col
        return np.clip(C, 0, 1)

    def occlusion(self, P, N, radii=(0.03, 0.08, 0.18)):
        """Cheap SDF ambient occlusion in [0,1] (1 = open)."""
        P = np.asarray(P, np.float32); N = np.asarray(N, np.float32)
        ao = np.zeros(len(P), np.float32)
        for r in radii:
            d, _ = self.field(P + N * r, False)
            ao += np.clip(d / r, 0.0, 1.0)
        return ao / len(radii)

    def build(self):
        from skimage import measure
        v = self.voxel
        axes = [np.arange(self.lo[i], self.hi[i] + v, v, dtype=np.float32) for i in range(3)]
        shape = tuple(len(a) for a in axes)
        G = np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1).reshape(-1, 3)
        D, _ = self.field(G, False)
        verts, faces, _n, _v = measure.marching_cubes(D.reshape(shape), level=0.0, spacing=(v, v, v))
        verts = (verts + self.lo).astype(np.float32)
        cols = self.color_at(verts)
        return verts, faces.astype(np.int32), cols.astype(np.float32)


# --------------------------------------------------------------------------- mesh plumbing
def mesh_object(name, verts, faces, colors=None):
    me = bpy.data.meshes.new(name)
    nv, nf = len(verts), len(faces)
    me.vertices.add(nv)
    me.vertices.foreach_set("co", np.asarray(verts, np.float32).ravel())
    me.loops.add(nf * 3)
    me.loops.foreach_set("vertex_index", np.asarray(faces, np.int32).ravel())
    me.polygons.add(nf)
    me.polygons.foreach_set("loop_start", np.arange(0, nf * 3, 3, dtype=np.int32))
    me.polygons.foreach_set("loop_total", np.full(nf, 3, dtype=np.int32))
    me.update(calc_edges=True)
    me.validate()
    if colors is not None:
        attr = me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="POINT")
        rgba = np.concatenate([np.asarray(colors, np.float32), np.ones((nv, 1), np.float32)], axis=1)
        attr.data.foreach_set("color", rgba.ravel())
        me.color_attributes.active_color = attr
        me.color_attributes.render_color_index = 0
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def fix_normals(obj):
    set_active(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def shade_smooth(obj, smooth=True):
    me = obj.data
    me.polygons.foreach_set("use_smooth", np.full(len(me.polygons), smooth, dtype=bool))
    me.update()


def decimate(obj, target_tris):
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if tris <= target_tris:
        return tris
    set_active(obj)
    mod = obj.modifiers.new("dec", "DECIMATE")
    mod.ratio = target_tris / tris
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def decimate_lod(obj, target_tris, sharp=None, keep=None):
    """In-place LOD of a finished mesh (UV-mapped, maybe skinned): collapse-decimate with the modifier at the top of the
    stack, so an Armature modifier cannot bake a pose into it. UVs and vertex groups are interpolated by Blender.
    keep: one flag per vertex; flagged vertices are spared as long as there is anything else to remove (a tree's trunk
    is a few hundred triangles beside a crown of thousands, and would otherwise be the first thing to collapse)."""
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if tris <= target_tris:
        return tris
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    set_active(obj)
    mod = obj.modifiers.new("lod", "DECIMATE")
    mod.ratio = target_tris / tris
    mod.use_collapse_triangulate = True
    group = None
    if keep is not None and keep.any() and not keep.all():
        group = obj.vertex_groups.new(name="_reduce")                 # the modifier reduces where the weight is, and spares the rest
        group.add([int(i) for i in np.nonzero(~keep)[0]], 1.0, "REPLACE")
        mod.vertex_group = group.name
        mod.vertex_group_factor = 50.0
    bpy.ops.object.modifier_move_to_index(modifier=mod.name, index=0)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    if group is not None and "_reduce" in obj.vertex_groups:
        obj.vertex_groups.remove(obj.vertex_groups["_reduce"])
    if obj.vertex_groups:
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    shade_smooth(obj)
    if sharp:
        obj.data.set_sharp_from_angle(angle=math.radians(sharp))
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def smooth_mesh(obj, iterations=2, factor=0.5):
    set_active(obj)
    mod = obj.modifiers.new("sm", "SMOOTH")
    mod.iterations = iterations
    mod.factor = factor
    bpy.ops.object.modifier_apply(modifier=mod.name)


def vertex_color_material(name="vcol", roughness=0.75, metallic=0.0, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    col = nt.nodes.new("ShaderNodeVertexColor")
    col.layer_name = "Col"
    nt.links.new(col.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float64), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def uv_unwrap(obj, angle=66.0, margin=0.004):
    set_active(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin)
    bpy.ops.object.mode_set(mode="OBJECT")


def raster_uv(obj, size):
    """Rasterize the UV layout. Returns (mask[size,size], pos[size,size,3], nrm[size,size,3])
    with row 0 = v 0 (bottom)."""
    me = obj.data
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    tl = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get("loops", tl); tl = tl.reshape(-1, 3)
    tv = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get("vertices", tv); tv = tv.reshape(-1, 3)
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", uv); uv = uv.reshape(-1, 2)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    vn = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("normal", vn); vn = vn.reshape(-1, 3)
    mask = np.zeros((size, size), bool)
    pos = np.zeros((size, size, 3), np.float32)
    nrm = np.zeros((size, size, 3), np.float32)
    T = uv[tl] * size          # [nt,3,2] pixel coords
    for i in range(nt):
        a, b, c = T[i]
        x0 = max(int(np.floor(min(a[0], b[0], c[0]) - 1)), 0); x1 = min(int(np.ceil(max(a[0], b[0], c[0]) + 1)), size)
        y0 = max(int(np.floor(min(a[1], b[1], c[1]) - 1)), 0); y1 = min(int(np.ceil(max(a[1], b[1], c[1]) + 1)), size)
        if x1 <= x0 or y1 <= y0:
            continue
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        xs = np.arange(x0, x1) + 0.5
        ys = np.arange(y0, y1) + 0.5
        X, Y = np.meshgrid(xs, ys)
        w0 = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / den
        w1 = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / den
        w2 = 1 - w0 - w1
        tol = -0.75 / (abs(den) ** 0.5 + 1e-6)      # ~0.75 px of bleed outside the triangle
        m = (w0 >= tol) & (w1 >= tol) & (w2 >= tol)
        if not m.any():
            continue
        w = np.clip(np.stack([w0[m], w1[m], w2[m]], 1), 0, 1)
        w /= w.sum(1, keepdims=True)
        sub_m = mask[y0:y1, x0:x1]
        inside = (w0[m] >= 0) & (w1[m] >= 0) & (w2[m] >= 0)
        write = inside | ~sub_m[m]                    # exact coverage wins over bleed
        yy, xx = np.nonzero(m)
        yy, xx, w = yy[write], xx[write], w[write]
        pos[y0 + yy, x0 + xx] = w @ co[tv[i]]
        nrm[y0 + yy, x0 + xx] = w @ vn[tv[i]]
        mask[y0 + yy, x0 + xx] = True
    ln = np.linalg.norm(nrm, axis=2, keepdims=True)
    nrm = nrm / np.maximum(ln, 1e-6)
    return mask, pos, nrm


def bake_texture(obj, color_fn, path, size=1024, pad=True):
    """color_fn(P[N,3], N[N,3]) -> linear RGB [N,3]. Writes an sRGB image and returns its path."""
    from PIL import Image
    from scipy import ndimage
    mask, pos, nrm = raster_uv(obj, size)
    img = np.zeros((size, size, 3), np.float32)
    img[mask] = color_fn(pos[mask], nrm[mask])
    if pad:
        idx = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
        img = img[idx[0], idx[1]]
    out = (linear_to_srgb(img) * 255 + 0.5).astype(np.uint8)[::-1]
    Image.fromarray(out).save(path, quality=92)
    return path


def image_material(name, path, roughness=0.7, metallic=0.0, emission_path=None, double_sided=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path)
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_path:
        em = nt.nodes.new("ShaderNodeTexImage")
        em.image = bpy.data.images.load(emission_path)
        nt.links.new(em.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    mat.use_backface_culling = not double_sided
    return mat


def noise3(P, scale=1.0, seed=0.0):
    """Cheap smooth pseudo-noise in [0,1] (sum of sines), good enough for blotches and wear."""
    P = np.asarray(P, np.float32) * scale + seed
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    n = (np.sin(x * 1.7 + np.sin(y * 2.3 + 1.1) * 1.3) * np.sin(y * 1.9 + np.sin(z * 2.1 + 0.4) * 1.2)
         * np.sin(z * 2.2 + np.sin(x * 1.6 + 2.7) * 1.4))
    n += 0.5 * np.sin(x * 4.1 + 0.3) * np.sin(y * 3.7 + 1.9) * np.sin(z * 4.3 + 0.8)
    return np.clip(n / 1.5 * 0.5 + 0.5, 0, 1)


def paint_from_sculpt(obj, sc, path, size=1024, ao=0.55, grime=0.0, seed=1, roughness=0.7, metallic=0.0, extra=None):
    """UV-unwrap obj and paint it per-texel from the sculpt's color field (+ SDF ambient
    occlusion and optional grime), then assign an image material."""
    uv_unwrap(obj)
    rng = np.random.default_rng(seed)
    def fn(P, N):
        c = sc.color_at(P)
        if extra is not None:
            c = extra(P, N, c)
        if ao:
            occ = sc.occlusion(P, N)
            c = c * (1 - ao + ao * occ)[:, None]
        if grime:
            n = rng.random(len(P)).astype(np.float32)
            c = c * (1 - grime * 0.5 * n)[:, None]
        return c
    bake_texture(obj, fn, path, size)
    em_path = None
    if sc.glows:
        em_path = path.replace(".png", "_em.png")
        bake_texture(obj, lambda P, N: sc.emission_at(P), em_path, size)
    for cattr in list(obj.data.color_attributes):
        obj.data.color_attributes.remove(cattr)
    obj.data.materials.clear()
    obj.data.materials.append(image_material(obj.name + "_mat", path, roughness, metallic, em_path))
    return path


def keep_largest_islands(obj, min_fraction=0.02):
    """Delete loose floating bits (common in AI-generated meshes). Keeps islands whose
    vertex count is at least min_fraction of the largest one. Returns removed vertex count."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    seen = set()
    islands = []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack = [v]
        seen.add(v.index)
        isl = []
        while stack:
            u = stack.pop()
            isl.append(u)
            for e in u.link_edges:
                w = e.other_vert(u)
                if w.index not in seen:
                    seen.add(w.index)
                    stack.append(w)
        islands.append(isl)
    biggest = max(len(i) for i in islands)
    doomed = [v for isl in islands if len(isl) < biggest * min_fraction for v in isl]
    n = len(doomed)
    if doomed:
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()
    return n


def bounds(obj):
    co = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    return co.min(0), co.max(0), co


def triangles(obj):
    """(n, 3, 3) corner positions of the mesh's triangles (object space: apply the transform first)."""
    me = obj.data
    me.calc_loop_triangles()
    idx = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", idx)
    return bounds(obj)[2][idx.reshape(-1, 3)]


def apply_transform(obj):
    set_active(obj)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def normalize_to(obj, height=None, length=None, ground=True, center_xy=True):
    """Scale uniformly to a target height (Z) or length (Y), put the base on z=0 and center."""
    apply_transform(obj)
    lo, hi, _ = bounds(obj)
    s = 1.0
    if height:
        s = height / max(hi[2] - lo[2], 1e-6)
    elif length:
        s = length / max(hi[1] - lo[1], 1e-6)
    obj.scale = (s, s, s)
    apply_transform(obj)
    lo, hi, _ = bounds(obj)
    off = Vector((0, 0, 0))
    if center_xy:
        off.x = -(lo[0] + hi[0]) / 2
        off.y = -(lo[1] + hi[1]) / 2
    if ground:
        off.z = -lo[2]
    obj.location = off
    apply_transform(obj)
    return s


# --------------------------------------------------------------------------- humanoid rig
BONES = ["root", "hips", "spine", "chest", "neck", "head",
         "upper_arm_L", "forearm_L", "hand_L", "upper_arm_R", "forearm_R", "hand_R",
         "thigh_L", "shin_L", "foot_L", "thigh_R", "shin_R", "foot_R"]


def detect_landmarks(obj, crotch=None):
    """Estimate joint positions of an A/T-pose humanoid mesh (Z up, facing -Y, feet on z=0)
    by slicing the vertex cloud. Returns dict of joint name -> Vector.
    crotch: its height as a fraction of the body's, for a figure whose legs the slicing cannot find
    (a stocky cartoon build has them far lower than a real person)."""
    lo, hi, P = bounds(obj)
    H = float(hi[2])
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    given = crotch

    def slab(z0, z1, xmin=None, xmax=None):
        m = (z >= z0 * H) & (z <= z1 * H)
        if xmin is not None: m &= x >= xmin
        if xmax is not None: m &= x <= xmax
        return P[m]

    def mid(pts, axis):
        return float((pts[:, axis].min() + pts[:, axis].max()) / 2) if len(pts) else 0.0

    # The legs are measured on the surface, not on its vertices: after the mesh is reduced, a flat trouser leg has
    # vertices 5 cm apart, and a gap that size would be read as the space between two legs or between hip and hand.
    T = triangles(obj)

    def spans(z0, z1):
        """x and y extent of the part of every triangle that lies in the slice z0..z1 (fractions of the height)."""
        a, b = z0 * H, z1 * H
        t = T[(T[:, :, 2].min(1) <= b) & (T[:, :, 2].max(1) >= a)]
        pts = [t[:, i] for i in range(3)]
        ok = [(t[:, i, 2] >= a) & (t[:, i, 2] <= b) for i in range(3)]
        for i, j in ((0, 1), (1, 2), (2, 0)):                       # where each edge passes through the slice's two faces
            p, q = t[:, i], t[:, j]
            dz = q[:, 2] - p[:, 2]
            for plane in (a, b):
                with np.errstate(divide="ignore", invalid="ignore"):
                    u = (plane - p[:, 2]) / dz
                good = np.isfinite(u) & (u > 0) & (u < 1)
                pts.append(p + (q - p) * np.where(good, u, 0.0)[:, None])
                ok.append(good)
        OK = np.stack(ok, 1)
        some = OK.any(1)
        ext = lambda axis, fn, fill: fn(np.where(OK, np.stack([c[:, axis] for c in pts], 1), fill), 1)[some]
        return ext(0, np.min, np.inf), ext(0, np.max, -np.inf), ext(1, np.min, np.inf), ext(1, np.max, -np.inf)

    def axis_gap(z0, z1):
        """Width of the empty space on the body's axis in this slice: 0 where the surface crosses it."""
        x0, x1, _, _ = spans(z0, z1)
        if np.any((x0 <= 0) & (x1 >= 0)):
            return 0.0
        left, right = x1[x1 < 0], x0[x0 > 0]
        return float(right.min() - left.max()) / H if len(left) and len(right) else 1.0

    # crotch: where the two legs join. Going up from the knees, the gap between them closes there. A gap that narrows
    # to nothing is the join itself (trousers); one that is still wide just below and then shut at once is the hem of a
    # coat, a skirt or baggy shorts, and the join is hidden somewhere above it
    parted = next((float(zz) for zz in np.arange(0.12, 0.60, 0.005) if axis_gap(zz, zz + 0.01) == 0.0), 0.47)
    below = axis_gap(parted - 0.05, parted - 0.03)
    hem = below > 0.05
    if given:
        crotch, how = float(given) * H, f"given; the legs' gap closes at {parted:.3f}, {below:.3f} wide just below"
    elif hem:
        crotch, how = max(0.40, min(parted + 0.05, 0.55)) * H, f"assumed: hidden above a hem at {parted:.3f} ({below:.3f} wide just below)"
    else:
        crotch, how = float(np.clip(parted, 0.26, 0.55)) * H, f"where the legs join ({below:.3f} wide just below)"

    J = {"_crotch": crotch / H, "_crotch_how": how}
    # legs
    for side, sg in (("L", 1.0), ("R", -1.0)):
        def leg_center(z0, z1):
            x0, x1, y0, y1 = spans(z0, z1)
            lo_, hi_ = np.minimum(x0 * sg, x1 * sg), np.maximum(x0 * sg, x1 * sg)      # as distances out from the axis
            on = hi_ > 0.005 * H
            if not on.any():
                return Vector((sg * 0.09 * H, 0.0, (z0 + z1) / 2 * H))
            lo_, hi_, y0, y1 = np.maximum(lo_[on], 0.005 * H), hi_[on], y0[on], y1[on]
            # this side's share of the body: from the axis outwards as far as the surface is unbroken. A hand hanging
            # beside the hip is in the same slice beyond a gap of air, and would drag the joint out to the side (the
            # leg then rests leaning inwards, and every pose that stands it upright becomes a wide squat)
            order = np.argsort(lo_)
            reach, last = hi_[order[0]], 0
            for n, k in enumerate(order[1:], 1):
                if lo_[k] > reach + 0.004 * H:
                    break
                reach, last = max(reach, hi_[k]), n
            part = order[: last + 1]
            return Vector((sg * float(lo_[order[0]] + reach) / 2, float(y0[part].min() + y1[part].max()) / 2, (z0 + z1) / 2 * H))
        # the ankle is under the shin, not in the middle of the foot: a foot that points outwards or forwards would
        # pull the joint with it and leave the shin leaning at rest
        ankle = leg_center(0.035, 0.065)
        shin = leg_center(0.075, 0.105)
        ankle.x, ankle.y = shin.x, shin.y
        knee_h = crotch * 0.5 + 0.03 * H
        knee = leg_center(knee_h / H - 0.015, knee_h / H + 0.015)
        hip = leg_center(crotch / H - 0.03, crotch / H)
        hip.z = crotch + 0.045 * H
        hip.x = sg * max(abs(hip.x), 0.045 * H)
        # foot: toes are the most forward (-Y) low points on this side
        s = slab(0.0, 0.05)
        s = s[s[:, 0] * sg > 0]
        toe_y = float(s[:, 1].min()) if len(s) else ankle.y - 0.12 * H
        J[f"hip_{side}"] = hip
        J[f"knee_{side}"] = knee
        J[f"ankle_{side}"] = ankle
        J[f"toe_{side}"] = Vector((ankle.x, min(toe_y, ankle.y - 0.06 * H), 0.012 * H))

    # torso axis
    def torso_center(zf):
        s = slab(zf - 0.012, zf + 0.012, -0.11 * H, 0.11 * H)
        return Vector((0.0, mid(s, 1), zf * H))
    # neck: narrowest x-extent between 0.78H and 0.92H (measured near the axis)
    best, neck_f = 1e9, 0.86
    for zf in np.arange(0.80, 0.92, 0.005):
        s = slab(zf - 0.006, zf + 0.006, -0.14 * H, 0.14 * H)
        if len(s) > 4:
            w = s[:, 0].max() - s[:, 0].min()
            if w < best:
                best, neck_f = w, zf
    neck_f = float(np.clip(neck_f, 0.82, 0.90))
    J["pelvis"] = torso_center(crotch / H + 0.045)
    J["spine"] = torso_center(crotch / H + 0.045 + (neck_f - crotch / H - 0.045) * 0.28)
    J["chest"] = torso_center(crotch / H + 0.045 + (neck_f - crotch / H - 0.045) * 0.60)
    J["neck"] = torso_center(neck_f - 0.025)
    J["head"] = torso_center(neck_f + 0.02)
    J["head_top"] = Vector((0.0, J["head"].y, H))

    # arms: the hand tip is the vertex farthest out in +-X
    for side, sg in (("L", 1.0), ("R", -1.0)):
        i = int(np.argmax(x * sg))
        tip = Vector(P[i])
        near = P[np.linalg.norm(P - P[i], axis=1) < 0.05 * H]
        tip = Vector((float(P[i][0]), float(near[:, 1].mean()), float(near[:, 2].mean())))
        # shoulder joint: inside the torso edge at shoulder height
        sh_z = (neck_f - 0.055) * H
        s = slab(neck_f - 0.07, neck_f - 0.04)
        s = s[s[:, 0] * sg > 0]
        # if arms are raised (T-pose) the slice extends to the hand; clamp to a human width
        half_w = min(float(np.abs(s[:, 0]).max()) if len(s) else 0.12 * H, 0.135 * H)
        shoulder = Vector((sg * half_w * 0.82, J["chest"].y, sh_z))
        d = tip - shoulder
        wrist = shoulder + d * 0.84
        elbow = shoulder + d * 0.46
        # snap elbow / wrist to the local limb center
        for nm, pt in (("elbow", elbow), ("wrist", wrist)):
            near = P[np.linalg.norm(P - np.array(pt), axis=1) < 0.06 * H]
            if len(near) > 6:
                c = (near.min(0) + near.max(0)) / 2
                pt.y, pt.z = float(c[1]), float(pt.z * 0.5 + c[2] * 0.5)
            J[f"{nm}_{side}"] = pt
        J[f"shoulder_{side}"] = shoulder
        J[f"tip_{side}"] = shoulder + d * 1.0
    J["_H"] = H
    return J


def build_armature(name, J):
    arm = bpy.data.armatures.new(name)
    obj = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(obj)
    set_active(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.edit_bones
    H = J["_H"]

    def bone(n, head, tail, parent=None, connect=False, deform=True):
        b = eb.new(n)
        b.head, b.tail = Vector(head), Vector(tail)
        if parent:
            b.parent = eb[parent]
            b.use_connect = connect
        b.use_deform = deform
        return b

    bone("root", (0, 0, 0), (0, 0.12 * H, 0), deform=False)
    bone("hips", J["pelvis"], J["spine"], "root")
    bone("spine", J["spine"], J["chest"], "hips", True)
    bone("chest", J["chest"], J["neck"], "spine", True)
    bone("neck", J["neck"], J["head"], "chest", True)
    bone("head", J["head"], J["head_top"], "neck", True)
    for s in ("L", "R"):
        bone(f"upper_arm_{s}", J[f"shoulder_{s}"], J[f"elbow_{s}"], "chest")
        bone(f"forearm_{s}", J[f"elbow_{s}"], J[f"wrist_{s}"], f"upper_arm_{s}", True)
        bone(f"hand_{s}", J[f"wrist_{s}"], J[f"tip_{s}"], f"forearm_{s}", True)
        bone(f"thigh_{s}", J[f"hip_{s}"], J[f"knee_{s}"], "hips")
        bone(f"shin_{s}", J[f"knee_{s}"], J[f"ankle_{s}"], f"thigh_{s}", True)
        bone(f"foot_{s}", J[f"ankle_{s}"], J[f"toe_{s}"], f"shin_{s}", True)
    bpy.ops.armature.select_all(action="SELECT")
    bpy.ops.armature.calculate_roll(type="GLOBAL_POS_Y")
    bpy.ops.object.mode_set(mode="OBJECT")
    return obj


def _unweighted(mesh_obj):
    me = mesh_obj.data
    return sum(1 for v in me.vertices if not any(g.weight > 1e-4 for g in v.groups))


def skin(mesh_obj, arm_obj):
    """Bind with automatic (bone heat) weights; if heat fails on a messy mesh, compute the
    weights on a voxel-remeshed proxy and transfer them back."""
    set_active(arm_obj, also=[mesh_obj])
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    bad = _unweighted(mesh_obj)
    method = "heat"
    if bad > 0.01 * len(mesh_obj.data.vertices):
        method = "proxy"
        for g in list(mesh_obj.vertex_groups):
            mesh_obj.vertex_groups.remove(g)
        for m in list(mesh_obj.modifiers):
            if m.type == "ARMATURE":
                mesh_obj.modifiers.remove(m)
        mesh_obj.parent = None
        proxy = mesh_obj.copy()
        proxy.data = mesh_obj.data.copy()
        bpy.context.scene.collection.objects.link(proxy)
        set_active(proxy)
        proxy.data.remesh_voxel_size = 0.02
        bpy.ops.object.voxel_remesh()
        set_active(arm_obj, also=[proxy])
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        set_active(mesh_obj)
        dt = mesh_obj.modifiers.new("dt", "DATA_TRANSFER")
        dt.object = proxy
        dt.use_vert_data = True
        dt.data_types_verts = {"VGROUP_WEIGHTS"}
        dt.vert_mapping = "POLYINTERP_NEAREST"
        bpy.ops.object.datalayout_transfer(modifier=dt.name)
        bpy.ops.object.modifier_apply(modifier=dt.name)
        bpy.data.objects.remove(proxy, do_unlink=True)
        set_active(arm_obj, also=[mesh_obj])
        bpy.ops.object.parent_set(type="ARMATURE")
        bad = _unweighted(mesh_obj)
    set_active(mesh_obj)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    return method, bad


# --------------------------------------------------------------------------- animation
def rx(deg): return Quaternion((1, 0, 0), math.radians(deg))
def ry(deg): return Quaternion((0, 1, 0), math.radians(deg))
def rz(deg): return Quaternion((0, 0, 1), math.radians(deg))


def limb(pitch=0.0, out=0.0):
    """Direction for a hanging limb: pitch > 0 swings forward (-Y), out > 0 away from the
    body along +X (mirror X for the right side). 0,0 = straight down."""
    p, o = math.radians(pitch), math.radians(out)
    return Vector((math.sin(o) * math.cos(p), -math.sin(p), -math.cos(o) * math.cos(p)))


def mirror(v):
    return Vector((-v.x, v.y, v.z))


class Animator:
    """Direction-driven FK. A pose is a dict: bone -> spec, where spec may hold
      dir : Vector  absolute armature-space direction the bone should point along
      rot : Quaternion applied in the parent's posed frame (lean/twist/tilt)
      abs : Quaternion absolute armature-space delta from rest
    Bones without a spec follow their parent rigidly. '_hips' -> Vector armature-space offset.
    """

    def __init__(self, arm_obj):
        self.arm = arm_obj
        bones = arm_obj.data.bones
        self.rest = {b.name: b.matrix_local.to_quaternion() for b in bones}
        self.rest_dir = {b.name: (b.tail_local - b.head_local).normalized() for b in bones}
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in bones}
        depth = lambda b: 0 if b.parent is None else 1 + depth(b.parent)
        self.order = [b.name for b in sorted(bones, key=depth)]
        self.prev = {}
        arm_obj.animation_data_create()
        for pb in arm_obj.pose.bones:
            pb.rotation_mode = "QUATERNION"

    def solve(self, pose):
        W, q = {}, {}
        F = pose.get("_frame")
        for n in self.order:
            p = self.parent[n]
            Wp = W[p] if p else Quaternion()
            spec = pose.get(n)
            Wb = Wp.copy()
            if spec:
                if "abs" in spec:
                    Wb = spec["abs"].copy()
                if "dir" in spec:
                    cur = Wb @ self.rest_dir[n]
                    tgt = Vector(spec["dir"]).normalized()
                    if F is not None:
                        tgt = F @ tgt
                    Wb = cur.rotation_difference(tgt) @ Wb
                if "rot" in spec:
                    Wb = Wb @ spec["rot"]
            W[n] = Wb
            R = self.rest[n]
            q[n] = R.inverted() @ (Wp.inverted() @ Wb) @ R
        loc = self.rest["hips"].inverted() @ (W["root"].inverted() @ Vector(pose.get("_hips", (0, 0, 0))))
        return q, loc

    def action(self, name, keys, loop=False):
        """keys: list of (time_seconds, pose). Creates an action and stashes it on an NLA track."""
        ad = self.arm.animation_data
        act = bpy.data.actions.new(name)
        ad.action = act
        self.prev = {}
        last = 1
        for t, pose in keys:
            frame = 1 + round(t * FPS)
            last = max(last, frame)
            q, loc = self.solve(pose)
            for pb in self.arm.pose.bones:
                qq = q[pb.name]
                pv = self.prev.get(pb.name)
                if pv is not None and pv.dot(qq) < 0:
                    qq = -qq
                self.prev[pb.name] = qq
                pb.rotation_quaternion = qq
                pb.keyframe_insert("rotation_quaternion", frame=frame)
            hips = self.arm.pose.bones["hips"]
            hips.location = loc
            hips.keyframe_insert("location", frame=frame)
        act.use_fake_user = True
        act["loop"] = bool(loop)
        ad.action = None
        tr = ad.nla_tracks.new()
        tr.name = name
        strip = tr.strips.new(name, 1, act)
        strip.name = name
        tr.mute = True
        for pb in self.arm.pose.bones:
            pb.rotation_quaternion = Quaternion()
            pb.location = (0, 0, 0)
        return act


def humanoid_clips(an, H=1.75):
    """The standard clip set from docs/DESIGN.md, authored procedurally."""
    L, R = "L", "R"
    down = lambda out=6: limb(0, out)

    def arms(lp=0, rp=0, l_el=12, r_el=12, lo=7, ro=7):
        """Relaxed arms: upper-arm pitch + elbow flex (forearm pitched further forward)."""
        return {
            "upper_arm_L": {"dir": limb(lp, lo)}, "forearm_L": {"dir": limb(lp + l_el, lo * 0.6)},
            "hand_L": {"dir": limb(lp + l_el + 4, lo * 0.4)},
            "upper_arm_R": {"dir": mirror(limb(rp, ro))}, "forearm_R": {"dir": mirror(limb(rp + r_el, ro * 0.6))},
            "hand_R": {"dir": mirror(limb(rp + r_el + 4, ro * 0.4))},
        }

    def legs(lt=0, rt=0, lk=0, rk=0, lf=0, rf=0, spread=3):
        """Thigh pitch, knee flex (shin pitched back from the thigh), foot toe-up angle."""
        foot = lambda a: Vector((0, -math.cos(math.radians(a)), math.sin(math.radians(a)) - 0.10))
        return {
            "thigh_L": {"dir": limb(lt, spread)}, "shin_L": {"dir": limb(lt - lk, spread * 0.5)}, "foot_L": {"dir": foot(lf)},
            "thigh_R": {"dir": mirror(limb(rt, spread))}, "shin_R": {"dir": mirror(limb(rt - rk, spread * 0.5))}, "foot_R": {"dir": foot(rf)},
        }

    def body(lean=0, twist=0, hips_twist=0, head_pitch=0, bob=0.0, tilt=0):
        return {
            "hips": {"rot": rz(hips_twist) @ rx(-lean * 0.3)},
            "spine": {"rot": rx(-lean * 0.35) @ rz(twist * 0.4) @ ry(tilt)},
            "chest": {"rot": rx(-lean * 0.35) @ rz(twist * 0.6)},
            "neck": {"rot": rx(lean * 0.4 - head_pitch * 0.4) @ rz(-twist * 0.5)},
            "head": {"rot": rx(lean * 0.4 - head_pitch * 0.6) @ rz(-twist * 0.5)},
            "_hips": Vector((0, 0, bob)),
        }

    def P(*parts):
        d = {}
        for p in parts:
            d.update(p)
        return d

    # idle: breathing + slight weight shift
    idle = []
    for i in range(7):
        ph = i / 6 * 2 * math.pi
        s = math.sin(ph)
        idle.append((i / 6 * 3.2, P(body(lean=1.5 + 1.2 * s, twist=1.5 * math.sin(ph + 1), bob=-0.004 * H * (1 - math.cos(ph)) / 2, tilt=0.8 * s),
                                   arms(lp=2 + 1.5 * s, rp=2 - 1.0 * s, l_el=14, r_el=14), legs(lt=1, rt=1, lk=2, rk=2))))
    an.action("idle", idle, loop=True)

    def gait(period, thigh, knee0, knee1, arm, elbow, lean, twist, bob, n=12, foot_amp=18):
        keys = []
        for i in range(n + 1):
            ph = i / n * 2 * math.pi
            sL, sR = math.sin(ph), math.sin(ph + math.pi)
            cL, cR = math.cos(ph), math.cos(ph + math.pi)
            kL = knee0 + knee1 * max(0.0, cL) ** 1.3   # flex while the leg swings forward
            kR = knee0 + knee1 * max(0.0, cR) ** 1.3
            keys.append((i / n * period, P(
                body(lean=lean, twist=-twist * sL, hips_twist=twist * 0.5 * sL, bob=-bob * H * (0.5 + 0.5 * math.cos(2 * ph))),
                arms(lp=-arm * sL, rp=-arm * sR, l_el=elbow + 10 * max(0, -sL), r_el=elbow + 10 * max(0, -sR)),
                legs(lt=thigh * sL, rt=thigh * sR, lk=kL, rk=kR, lf=foot_amp * sL * 0.6, rf=foot_amp * sR * 0.6))))
        return keys

    an.action("walk", gait(1.0, 24, 6, 48, 22, 16, 3, 5, 0.012), loop=True)
    an.action("run", gait(0.64, 42, 18, 78, 48, 78, 13, 9, 0.028, foot_amp=28), loop=True)

    # punch (right hand jab)
    guard = P(body(lean=6, twist=12), arms(lp=45, rp=50, l_el=95, r_el=100), legs(lt=10, rt=-10, lk=14, rk=16))
    wind = P(body(lean=4, twist=28), arms(lp=50, rp=20, l_el=95, r_el=120), legs(lt=10, rt=-12, lk=16, rk=18))
    hit = P(body(lean=12, twist=-30), arms(lp=40, rp=88, l_el=100, r_el=4, ro=2), legs(lt=16, rt=-16, lk=18, rk=10))
    an.action("punch", [(0.0, guard), (0.1, wind), (0.2, hit), (0.3, hit), (0.5, guard)])

    # aim (one-handed, right arm straight ahead) + shoot recoil
    def aim_pose(kick=0.0):
        return P(body(lean=3, twist=-14, head_pitch=0),
                 {"upper_arm_L": {"dir": limb(18, 10)}, "forearm_L": {"dir": limb(70, -18)}, "hand_L": {"dir": limb(80, -24)},
                  "upper_arm_R": {"dir": mirror(limb(84 + kick, 2))}, "forearm_R": {"dir": mirror(limb(88 + kick * 2.2, 0))},
                  "hand_R": {"dir": mirror(limb(90 + kick * 2.6, 0))}},
                 legs(lt=8, rt=-8, lk=8, rk=10))
    an.action("aim", [(0.0, aim_pose()), (1.0, aim_pose(0.6)), (2.0, aim_pose())], loop=True)
    an.action("shoot", [(0.0, aim_pose()), (0.04, aim_pose(9)), (0.2, aim_pose())])

    # hit flinch
    flinch = P(body(lean=-14, twist=10, head_pitch=-10), arms(lp=-20, rp=-10, l_el=40, r_el=50, lo=22, ro=18), legs(lt=-4, rt=8, lk=14, rk=18))
    neutral = P(body(lean=2), arms(lp=2, rp=2, l_el=14, r_el=14), legs(lt=1, rt=1, lk=2, rk=2))
    an.action("hit", [(0.0, neutral), (0.08, flinch), (0.2, flinch), (0.4, neutral)])

    # die: knees buckle, then the body tips backwards about the heels and ends lying on its back
    def fallen(a, lift, spread_arm=30, knee=20, head=0):
        p = P(arms(lp=-10, rp=-20, l_el=20, r_el=30, lo=spread_arm, ro=spread_arm),
              legs(lt=12, rt=-2, lk=knee, rk=knee * 0.6, spread=9))
        tip = rx(-a)                      # top of the body goes towards +Y (backwards)
        p["root"] = {"rot": tip}
        p["_frame"] = tip
        p["neck"] = {"rot": rx(head)}
        p["_hips"] = Vector((0, 0, lift * H))
        return p
    buckle = P(body(lean=-8), arms(lp=-25, rp=-25, l_el=30, r_el=30, lo=20, ro=20), legs(lt=20, rt=14, lk=46, rk=40),
               {"_hips": Vector((0, 0, -0.07 * H))})
    an.action("die", [(0.0, neutral), (0.16, buckle), (0.42, fallen(42, -0.06, 34, 46)), (0.66, fallen(80, 0.03, 48, 22, head=-8)),
                      (0.8, fallen(90, 0.062, 56, 10, head=6)), (0.9, fallen(90, 0.055, 58, 8)), (1.2, fallen(90, 0.055, 58, 8))])

    # seated poses (the game puts the character origin on the vehicle floor under the seat)
    def seated(thigh, knee, back, arm_up, arm_el, drop, out=8):
        return P({"hips": {"rot": rx(back)}, "spine": {"rot": rx(-back * 0.2)}, "chest": {"rot": rx(-back * 0.2)},
                  "neck": {"rot": rx(-back * 0.3)}, "head": {"rot": rx(-back * 0.3)}, "_hips": Vector((0, 0, -drop * H))},
                 {"upper_arm_L": {"dir": limb(arm_up, 8)}, "forearm_L": {"dir": limb(arm_up + arm_el, -4)}, "hand_L": {"dir": limb(arm_up + arm_el + 5, -6)},
                  "upper_arm_R": {"dir": mirror(limb(arm_up, 8))}, "forearm_R": {"dir": mirror(limb(arm_up + arm_el, -4))}, "hand_R": {"dir": mirror(limb(arm_up + arm_el + 5, -6))}},
                 legs(lt=thigh, rt=thigh, lk=knee, rk=knee, lf=8, rf=8, spread=out))
    an.action("drive", [(0.0, seated(82, 62, 12, 38, 38, 0.225)), (1.5, seated(82, 62, 12, 40, 38, 0.225)), (3.0, seated(82, 62, 12, 38, 38, 0.225))], loop=True)
    an.action("ride", [(0.0, seated(64, 70, -6, 44, 30, 0.15, out=14)), (1.5, seated(64, 70, -6, 46, 30, 0.15, out=14)), (3.0, seated(64, 70, -6, 44, 30, 0.15, out=14))], loop=True)


# --------------------------------------------------------------------------- export / inspect
def export_glb(path, objects, animations=False, image_format="JPEG", quality=85):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    kw = dict(filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
              export_materials="EXPORT", export_image_format=image_format, export_tangents=False,
              export_vertex_color="MATERIAL", export_all_vertex_colors=False, export_extras=False,
              export_animations=animations)
    if image_format == "JPEG":
        kw["export_jpeg_quality"] = quality
    elif image_format == "WEBP":
        kw["export_image_quality"] = quality
    if animations:
        kw.update(export_animation_mode="ACTIONS", export_force_sampling=True, export_skins=True, export_def_bones=False,
                  export_anim_slide_to_zero=True, export_optimize_animation_size=False, export_nla_strips=True,
                  export_reset_pose_bones=True, export_rest_position_armature=True)
    bpy.ops.export_scene.gltf(**kw)
    return inspect_glb(path)


def inspect_glb(path):
    with open(path, "rb") as f:
        magic, _ver, _length = struct.unpack("<4sII", f.read(12))
        assert magic == b"glTF"
        clen, _ctype = struct.unpack("<II", f.read(8))
        doc = json.loads(f.read(clen))
    info = {
        "bytes": os.path.getsize(path),
        "nodes": [n.get("name") for n in doc.get("nodes", [])],
        "meshes": len(doc.get("meshes", [])),
        "tris": 0,
        "animations": {a.get("name"): len(a.get("channels", [])) for a in doc.get("animations", [])},
        "skins": [len(s.get("joints", [])) for s in doc.get("skins", [])],
        "images": len(doc.get("images", [])),
        "materials": [m.get("name") for m in doc.get("materials", [])],
    }
    acc = doc.get("accessors", [])
    for m in doc.get("meshes", []):
        for p in m.get("primitives", []):
            if "indices" in p:
                info["tris"] += acc[p["indices"]]["count"] // 3
    return info
