"""Build rigged + animated GLB characters from the hand-sculpted cast (people.py).
Usage: python build_people.py <out_dir> [id ...]"""
import os, sys, time, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lattice_bl as L
import people

def build(cid, out_dir, tris=9000, lod_tris=2300):
    t0 = time.time()
    L.reset_scene()
    spec = dict(people.CAST[cid])
    sc, verts, faces, cols, J = people.person(**spec)
    obj = L.mesh_object(cid, verts, faces, cols)
    L.fix_normals(obj)
    L.smooth_mesh(obj, iterations=2, factor=0.4)
    n = L.decimate(obj, tris)
    L.shade_smooth(obj)
    os.makedirs(os.path.join(out_dir, "tex"), exist_ok=True)
    L.paint_from_sculpt(obj, sc, os.path.join(out_dir, "tex", cid + ".png"), size=1024, ao=0.5, roughness=0.78)
    # rest the feet on the ground, keep the sculpted joints in sync
    lo, hi, _ = L.bounds(obj)
    det = L.detect_landmarks(obj)
    arm = L.build_armature(cid + "_rig", J)
    method, bad = L.skin(obj, arm)
    an = L.Animator(arm)
    L.humanoid_clips(an, H=J["_H"])
    path = os.path.join(out_dir, cid + ".glb")
    info = L.export_glb(path, [arm, obj], animations=True)
    # LOD1: same rig and UVs, a quarter of the triangles, no images or clips (the game reuses the main file's)
    n1 = L.decimate_lod(obj, lod_tris)
    lod = L.export_glb(os.path.join(out_dir, cid + "_lod1.glb"), [arm, obj], animations=False, image_format="NONE")
    # how far is the automatic landmark detector from the authored joints? (sanity for AI meshes)
    err = {k: round((det[k] - J[k]).length, 3) for k in J if k != "_H" and k in det}
    worst = sorted(err.items(), key=lambda kv: -kv[1])[:5]
    print(f"[{cid}] tris={n} skin={method} unweighted={bad} H={hi[2]:.3f} {info['bytes']//1024} KB "
          f"clips={list(info['animations'])} joints={info['skins']} lod1={n1} tris {lod['bytes']//1024} KB "
          f"joints={lod['skins']} {time.time()-t0:.1f}s")
    print(f"   landmark detector worst errors (m): {worst}")
    return info

if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    ids = sys.argv[2:] or list(people.CAST)
    for cid in ids:
        build(cid, out)
