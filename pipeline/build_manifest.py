"""Copy the finished assets into game/assets and write game/assets/manifest.json.

Usage: python pipeline/build_manifest.py [--dry] [--no-ai-textures] [--skip-tex=<id prefix>,...] [--dsp-music] [--no-ai-models]
                                         [--embed-textures] [--plain-glb]
The images inside each GLB are written as files of their own (assets/models/tex/<model>.jpg, referenced from the GLB as
"tex/<model>.jpg"): a loader fetches an embedded image through a blob: URL, which a strict content security policy
refuses, while a file beside the model is always allowed. --embed-textures leaves the GLBs as Blender exported them.
Each model is written as "<id>.glb.json" = {"glb": "<base64 of the GLB>"}, because the page the game is published on
answers 415 for .glb / .bin / .gltf and always serves JSON; --plain-glb writes ordinary "<id>.glb" files instead (the
game loads either). Files of an earlier build that the new manifest does not name are removed.
Sources: pipeline/work/{people,vehicles,props}/*.glb (+ *_mask.jpg), pipeline/work/ads, pipeline/work/tex + manifest_extra.json,
game/assets/audio/{sfx,music}.
Models listed under "use" in pipeline/ai_models.json are taken from pipeline/work/ai/{people,vehicles,props} instead (the
Hunyuan3D meshes finished by blender/import_ai.py); every other model is the one sculpted in Blender.
"""
import base64
import json
import os
import shutil
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, "pipeline", "work")
ASSETS = os.environ.get("LATTICE_ASSETS") or os.path.join(ROOT, "game", "assets")     # another folder: trial builds
AI = os.environ.get("LATTICE_AI_DIR") or os.path.join(WORK, "ai")                      # another folder: trying re-imported models
DRY = "--dry" in sys.argv
# --skip-tex=<prefix>[,<prefix>...] leaves AI textures with these id prefixes out (the game then draws that part procedurally)
SKIP_TEX = tuple(p for a in sys.argv if a.startswith("--skip-tex=") for p in a.split("=", 1)[1].split(",") if p)

# Body colours the game may give a tintable vehicle (the GLB paint is baked neutral, the mask says where paint is).
TINTS = {
    "veh_hatch": ["#f2b619", "#e8e4d8", "#3f7fd9", "#d9483b", "#2f9a6b", "#8a8f99", "#f08ab0", "#30343c"],
    "veh_sport": ["#ff4d3d", "#ffd21f", "#23c7d9", "#f4f4f0", "#7a3cff", "#1f1f24"],
    "veh_van": ["#f3f3ef", "#d8dde3", "#f6d98a", "#9fc6e8", "#b9e0c0"],
    "veh_scooter": ["#17a398", "#e8493f", "#f2c12e", "#f4f1e8", "#3d6fd9", "#f08ab0", "#22252b", "#7fc86a"],
}

# Useful points, in model space (meters, Y up, +Z forward) -> saves the game from guessing.
ANCHORS = {
    "prop_lamp": {"light": [0, 5.83, 1.38], "color": "#ffd9a0"},
    "prop_trafficlight": {"red": [0, 4.42, 0.30], "amber": [0, 4.05, 0.30], "green": [0, 3.68, 0.30], "lensRadius": 0.105},
    "prop_booth": {"glow": "#27d9c8"},
    "wpn_pistol": {"muzzle": [0, 0.031, 0.23]},
    "wpn_smg": {"muzzle": [0, 0.039, 0.39]},
    "wpn_shotgun": {"muzzle": [0, 0.036, 0.65]},
}

# Built by the pipeline but not placed by the city generator yet: keep them out of the download.
UNUSED = {"prop_market"}

# Beyond this many metres the geometry-only "<id>_lod1.glb" is drawn with the main file's materials.
LOD_DISTANCE = {"people": 22, "vehicles": 40, "props": 45}

MUSIC = {
    "music_menu": dict(title="Khung Cửi", station=None, genre="theme"),
    "radio_1": dict(title="Đêm Hải Đăng", station="SÓNG 98.6", genre="synthwave"),
    "radio_2": dict(title="Cà Phê Sữa Đá", station="Hẻm Lo-fi 88.1", genre="lo-fi"),
    "radio_3": dict(title="Bay Phố", station="Vina Bass 102.4", genre="vina-house"),
    "radio_4": dict(title="Chỉ Rối", station="Chỉ Rối FM", genre="drum & bass"),
    "radio_5": dict(title="Mặt Hồ", station="Mặt Hồ 91.5", genre="ambient"),
    "music_chase": dict(title="Độ Lệch", station=None, genre="pursuit"),
}


WRITTEN = set()


def copy(src, dst):
    """Copy into the game folder. The game may be running tests against that folder: a file is replaced in one step
    (written beside it, then renamed), and files that are no longer wanted are removed at the end, not before."""
    WRITTEN.add(os.path.abspath(dst))
    if not DRY:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if not (os.path.exists(dst) and os.path.getsize(dst) == os.path.getsize(src) and open(dst, "rb").read() == open(src, "rb").read()):
            shutil.copyfile(src, dst + ".part")
            os.replace(dst + ".part", dst)
    return os.path.getsize(src)


def split_glb(data, stem):
    """Take the images out of a GLB. Returns (GLB bytes whose images are `uri: "tex/<name>"`, {name: image bytes})."""
    jlen = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + jlen])
    blob = data[20 + jlen + 8:20 + jlen + 8 + struct.unpack_from("<I", data, 20 + jlen)[0]] if len(data) > 20 + jlen else b""
    part = lambda v: blob[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]
    images = [im for im in doc.get("images", []) if "bufferView" in im]
    if not images:
        return data, {}
    files, gone = {}, set()
    for k, im in enumerate(images):
        ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[im["mimeType"]]
        name = f"{stem}.{ext}" if len(images) == 1 else f"{stem}_{k}.{ext}"
        view = im.pop("bufferView")
        files[name] = part(doc["bufferViews"][view])
        gone.add(view)
        im["uri"] = "tex/" + name
    out, views, where = bytearray(), [], {}
    for i, v in enumerate(doc["bufferViews"]):                       # the rest of the buffer, packed again
        if i in gone:
            continue
        out += b"\0" * (-len(out) % 4)
        where[i] = len(views)
        views.append({**v, "byteOffset": len(out)})
        out += part(v)
    out += b"\0" * (-len(out) % 4)
    doc["bufferViews"] = views
    doc["buffers"] = [{"byteLength": len(out)}]
    for acc in doc.get("accessors", []):
        if "bufferView" in acc:
            acc["bufferView"] = where[acc["bufferView"]]
        for side in ("indices", "values"):
            if "sparse" in acc:
                acc["sparse"][side]["bufferView"] = where[acc["sparse"][side]["bufferView"]]
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    head = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(out))
    return head + struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(out), 0x004E4942) + bytes(out), files


def put(data, dst):
    """Write bytes into the game folder in one step, unless the file already holds them."""
    WRITTEN.add(os.path.abspath(dst))
    if not DRY and not (os.path.exists(dst) and os.path.getsize(dst) == len(data) and open(dst, "rb").read() == data):
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(dst + ".part", "wb") as f:
            f.write(data)
        os.replace(dst + ".part", dst)
    return len(data)


WRAP = "--plain-glb" not in sys.argv                           # --wrap-glb, the old spelling of the default, is accepted and ignored


def model_url(name):
    """Where the game finds a model file: "<id>.glb", or the wrapped "<id>.glb.json" (see copy_model)."""
    return f"assets/models/{name}" + (".json" if WRAP else "")


def copy_model(src, dst):
    """A GLB with its images written beside it first, so it never names a missing file (or as it is: --embed-textures).
    Written as "<name>.glb.json" = {"glb": "<base64 of the file>"} unless --plain-glb: the page the game is published
    on serves text, images, audio and scripts but answers 415 for .glb / .bin / .gltf, and JSON is always served."""
    data = open(src, "rb").read()
    size = 0
    if "--embed-textures" not in sys.argv:
        data, files = split_glb(data, os.path.basename(dst)[:-4])
        size = sum(put(body, os.path.join(os.path.dirname(dst), "tex", name)) for name, body in files.items())
    if WRAP:
        return size + put(json.dumps({"glb": base64.b64encode(data).decode("ascii")}).encode("ascii"), dst + ".json")
    return size + put(data, dst)


def main():
    manifest = {"version": 1, "models": {}, "textures": {}, "images": {}, "audio": {"music": {}, "sfx": {}}}
    total = 0
    use_file = os.path.join(ROOT, "pipeline", "ai_models.json")
    ai_use = set(json.load(open(use_file))["use"]) if os.path.exists(use_file) and "--no-ai-models" not in sys.argv else set()
    global SKIP_TEX                                                 # textures looked at and turned down ("skip_textures")
    if os.path.exists(use_file):
        SKIP_TEX = SKIP_TEX + tuple(json.load(open(use_file)).get("skip_textures", []))
    if os.environ.get("LATTICE_AI_USE"):                            # trial builds: another list, without touching the file
        ai_use = set(os.environ["LATTICE_AI_USE"].split(","))
    ai_used = []
    for sub in ("people", "vehicles", "props"):
        base = os.path.join(WORK, sub)
        if not os.path.isdir(base):
            continue
        for f in sorted(os.listdir(base)):
            if not f.endswith(".glb") or f.endswith("_lod1.glb"):
                continue
            mid = f[:-4]
            if mid in UNUSED:
                continue
            ai = mid in ai_use and os.path.exists(os.path.join(AI, sub, f))
            d = os.path.join(AI, sub) if ai else base
            total += copy_model(os.path.join(d, f), os.path.join(ASSETS, "models", f))
            entry = {"url": model_url(f)}
            if ai:
                ai_used.append(mid)
                entry["origin"] = "image-to-3d"
                points = os.path.join(d, mid + "_anchors.json")     # lamp and wheel positions measured on the mesh
                if os.path.exists(points):
                    entry["anchors"] = json.load(open(points))
            mask = os.path.join(d, mid + "_mask.jpg")
            if os.path.exists(mask):
                total += copy(mask, os.path.join(ASSETS, "models", mid + "_mask.jpg"))
                entry["tintMask"] = f"assets/models/{mid}_mask.jpg"
                entry["tints"] = TINTS.get(mid, [])
            lod = os.path.join(d, mid + "_lod1.glb")
            if os.path.exists(lod):
                total += copy_model(lod, os.path.join(ASSETS, "models", mid + "_lod1.glb"))
                entry["lods"] = [{"url": model_url(mid + "_lod1.glb"), "distance": LOD_DISTANCE[sub]}]
            if mid in ANCHORS and not ai:
                entry["anchors"] = ANCHORS[mid]
            elif mid in ANCHORS:                                    # colours and the like still apply; measured points win
                entry["anchors"] = {**{k: v for k, v in ANCHORS[mid].items() if isinstance(v, str)}, **entry.get("anchors", {})}
            manifest["models"][mid] = entry
    sfx_manifest = os.path.join(ASSETS, "audio", "sfx", "sfx_manifest.json")
    if os.path.exists(sfx_manifest):
        manifest["audio"]["sfx"] = json.load(open(sfx_manifest))
        total += sum(os.path.getsize(os.path.join(os.path.dirname(ASSETS), e["url"])) for e in manifest["audio"]["sfx"].values())
    for mid, meta in MUSIC.items():
        p = os.path.join(ASSETS, "audio", "music", mid + ".mp3")
        # ACE-Step loops (music/ai_loops.py) replace the DSP-rendered stand-ins (music/render.py) where they exist
        for sub in (("music",) if "--dsp-music" in sys.argv else ("music_ai", "music")):
            src = os.path.join(WORK, sub, mid + ".mp3")
            if os.path.exists(src):
                copy(src, p)
                break
        if os.path.exists(p):
            manifest["audio"]["music"][mid] = {"url": f"assets/audio/music/{mid}.mp3", "loop": True, "volume": 0.8, **{k: v for k, v in meta.items() if v}}
            total += os.path.getsize(p)
    ads = os.path.join(WORK, "ads")                                 # billboard art rendered in Blender (build_ads.py)
    if os.path.isdir(ads):
        for f in sorted(os.listdir(ads)):
            if f.startswith("tex_billboard_") and f.endswith(".jpg"):
                total += copy(os.path.join(ads, f), os.path.join(ASSETS, "tex", f))
                manifest["textures"][f[:-4]] = {"url": f"assets/tex/{f}", "meters": [12, 6]}
    extra = os.path.join(WORK, "manifest_extra.json")              # AI-generated textures / images (postprocess_images.py)
    if os.path.exists(extra) and "--no-ai-textures" not in sys.argv:
        ex = json.load(open(extra))
        for k in ("textures", "images"):
            for tid, entry in ex.get(k, {}).items():
                src = os.path.join(WORK, "tex", os.path.basename(entry["url"]))
                if not os.path.exists(src) or (SKIP_TEX and tid.startswith(SKIP_TEX)):
                    continue
                total += copy(src, os.path.join(ASSETS, "tex", os.path.basename(entry["url"])))
                manifest[k][tid] = entry
    if not DRY:
        tmp = os.path.join(ASSETS, "manifest.json.part")
        json.dump(manifest, open(tmp, "w"), ensure_ascii=False, indent=1)
        os.replace(tmp, os.path.join(ASSETS, "manifest.json"))
        for sub in ("models", "tex"):                               # what an earlier build left behind and nothing refers to now
            for d, _, names in os.walk(os.path.join(ASSETS, sub)):
                for f in names:
                    if os.path.abspath(os.path.join(d, f)) not in WRITTEN:
                        os.remove(os.path.join(d, f))
                        print("removed stale", os.path.relpath(os.path.join(d, f), ASSETS))
    if ai_use:
        print(f"image-to-3D models used: {len(ai_used)} {sorted(ai_used)}; listed but missing: {sorted(ai_use - set(ai_used))}")
    print(f"models {len(manifest['models'])}  sfx {len(manifest['audio']['sfx'])}  music {len(manifest['audio']['music'])}  "
          f"textures {len(manifest['textures'])}  payload {total / 1e6:.1f} MB{'  (dry run)' if DRY else ''}")


if __name__ == "__main__":
    main()
