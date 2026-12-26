"""Build the sculpted vehicle GLBs (body + named wheel nodes). Usage: python build_vehicles.py <out_dir> [id ...]"""
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
import lattice_bl as L
import vehicles as V

def make_part(name, sc, tris, tex_path, size, roughness, metallic=0.0, smooth_it=1, ao=0.5):
    verts, faces, cols = sc.build()
    obj = L.mesh_object(name, verts, faces, cols)
    L.fix_normals(obj)
    if smooth_it:
        L.smooth_mesh(obj, iterations=smooth_it, factor=0.35)
    n = L.decimate(obj, tris)
    L.shade_smooth(obj)
    L.paint_from_sculpt(obj, sc, tex_path, size=size, ao=ao, roughness=roughness, metallic=metallic)
    return obj, n

TINTABLE = {"veh_hatch", "veh_sport", "veh_van", "veh_scooter"}   # body paint is baked neutral + a tint mask
NEUTRAL, KEY = "#ececec", "#ff00ff"


def build(vid, out_dir):
    t0 = time.time()
    L.reset_scene()
    tex = os.path.join(out_dir, "tex"); os.makedirs(tex, exist_ok=True)
    mk = (lambda **kw: V.scooter(**kw)) if vid == "veh_scooter" else (lambda **kw: V.car(vid, **kw))
    tint = vid in TINTABLE
    sc, wheels, meta = mk(body=NEUTRAL) if tint else mk()
    body, nb = make_part("body", sc, meta["tris"], os.path.join(tex, vid + "_body.png"), 1024, roughness=0.38, metallic=0.15)
    if tint:
        # chroma-key pass: the same sculpt with magenta paint tells which texels are body paint
        sck = mk(body=KEY)[0]
        def key(P, N):
            c = sck.color_at(P)
            m = np.clip(np.minimum(c[:, 0], c[:, 2]) - c[:, 1], 0.0, 1.0)
            return L.srgb_to_linear(np.repeat(m[:, None], 3, 1))      # stored values = raw mask
        L.bake_texture(body, key, os.path.join(out_dir, vid + "_mask.jpg"), 512)
    wsc = V.wheel(meta["wheel_r"], meta["wheel_w"])
    w0, nw = make_part("wheel_proto", wsc, 700, os.path.join(tex, vid + "_wheel.png"), 256, roughness=0.8, smooth_it=0, ao=0.35)
    root = bpy.data.objects.new(vid, None)
    bpy.context.scene.collection.objects.link(root)
    body.parent = root
    objs = [root, body]
    for i, (wname, (x, y, z)) in enumerate(wheels.items()):
        w = w0 if i == 0 else w0.copy()
        if i:
            bpy.context.scene.collection.objects.link(w)
        w.name = wname
        w.location = (x, y, z)
        w.parent = root
        objs.append(w)
    info = L.export_glb(os.path.join(out_dir, vid + ".glb"), objs, animations=False)
    # LOD1: same nodes and UVs, about a quarter of the triangles, no images
    lb = L.decimate_lod(body, 3200 if vid != "veh_scooter" else 2600)
    lw = L.decimate_lod(w0, 200)
    for o in objs[2:]:
        o.data = w0.data
    lod = L.export_glb(os.path.join(out_dir, vid + "_lod1.glb"), objs, animations=False, image_format="NONE")
    lo, hi, _ = L.bounds(body)
    print(f"[{vid}] lod1 body={lb} wheel={lw} {lod['bytes']//1024} KB nodes={[n for n in lod['nodes'] if n]}")
    print(f"[{vid}] body tris={nb} wheel tris={nw} size LxWxH={hi[1]-lo[1]:.2f}x{hi[0]-lo[0]:.2f}x{hi[2]:.2f} "
          f"{info['bytes']//1024} KB nodes={[n for n in info['nodes'] if n]} {time.time()-t0:.1f}s")

if __name__ == "__main__":
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    ids = sys.argv[2:] or ["veh_scooter"] + list(V.CARS)
    for vid in ids:
        build(vid, out)
