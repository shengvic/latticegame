# LATTICE asset pipeline - stage 2: image -> textured 3D mesh with Hunyuan3D (shape 2.1, texture paint 2.0 turbo).
# Runs as a private Kaggle kernel on 2 x T4. Each GPU runs one worker; all shapes are made first, the shape model is
# freed, then all textures are painted (the two models do not fit one T4 together).
# Input : the images of stage 1 (kernel source), chosen by name with SELECT.
# Output: /kaggle/working/shapes/<id>.glb (textured), <id>_rgba.png (cut-out input), meta.json, and a private dataset.
import glob, json, os, subprocess, sys, time, traceback

T0 = time.time()
USER = "@USER@"
SELECT = "@SELECT@".strip()        # image names, comma separated (e.g. char_player_a,veh_scooter)
SHAPE = "@SHAPE@"                  # 2.1 | 2.0 | 2.0-turbo | mini-turbo
PAINT = "@PAINT@"                  # hunyuan3d-paint-v2-0-turbo | hunyuan3d-paint-v2-0 | none
FACES = int("@FACES@")             # face budget of the mesh that gets painted
OCTREE = int("@OCTREE@")           # marching-cubes resolution of the shape decoder (380 = the model's default)
STEPS = int("@STEPS@")             # 0 = the default of the chosen shape model (50; 8 for the turbo ones)
DATASET = "@DATASET@"
HY = "/tmp/hy2"
ENV = "/tmp/hyenv"                 # the system packages plus the library versions hy3dgen was written for
PY = f"{ENV}/bin/python"
# transformers 5 renamed the Dinov2 layers (the shape model's image encoder then no longer takes its weights) and
# newer diffusers refuse the paint model's own pipeline code; these are the last versions without either change
PINS = "transformers==4.57.6 diffusers==0.32.2 huggingface_hub==0.36.0 tokenizers==0.22.1 peft==0.17.1"
TMP = "/tmp/hy_work"
OUT = "/kaggle/working/shapes"
for d in (TMP, OUT):
    os.makedirs(d, exist_ok=True)


def log(*a):
    line = f"[{time.time() - T0:7.0f}s] " + " ".join(str(x) for x in a)
    print(line, flush=True)
    try:                                         # the same lines travel with the results (the log API is rate-limited)
        os.makedirs(OUT, exist_ok=True)
        with open(f"{OUT}/log.txt", "a", encoding="utf-8") as f:
            f.write(line.replace(USER, "<user>") + "\n")
    except Exception:
        pass


def sh(cmd, timeout=3600, tail=2500):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    return f"(exit {r.returncode}) " + (r.stdout + r.stderr).strip()[-tail:]


# ---------------------------------------------------------------- setup
log("clone", sh(f"git clone --depth 1 -q https://github.com/Tencent-Hunyuan/Hunyuan3D-2 {HY} 2>&1 | tail -n 2; cd {HY} && git log -1 --format='%h %cd' --date=short"))
# ---------------------------------------------------------------- inputs
found = {os.path.splitext(os.path.basename(p))[0]: p for p in glob.glob("/kaggle/input/**/*.png", recursive=True)}
found["demo"] = f"{HY}/assets/demo.png"                 # the repository's own example, for testing this stage alone
log("input images:", len(found), sorted(found)[:80])
names = [n for n in SELECT.split(",") if n] or sorted(n for n in found if n.startswith(("char_", "veh_", "prop_", "wpn_")))
jobs = []
for k, n in enumerate(names):
    if n not in found:
        log("MISSING input", n)
        continue
    base = n[:-2] if n[-2:] in ("_a", "_b", "_c", "_d") else n
    jobs.append(dict(name=base, image=found[n], seed=1234 + k, faces=FACES))
log(len(jobs), "jobs")

log("example 2.1\n" + sh(f"cat {HY}/examples/shape_gen_v2_1.py | grep -v '^#' | head -n 60", tail=3000))
log("pip", sh("pip install -q pymeshlab xatlas rembg onnxruntime omegaconf trimesh pygltflib pybind11 ninja 2>&1 | tail -n 4"))
log("env", sh(f"(uv venv -q --system-site-packages --python {sys.executable} {ENV} 2>&1 || {sys.executable} -m venv --system-site-packages {ENV} 2>&1) | tail -n 3; "
              f"(uv pip install -q --python {PY} --no-deps {PINS} 2>&1 || {PY} -m pip install -q --no-deps {PINS} 2>&1) | tail -n 5"))
log("versions", sh(PY + " -c \"import sys, torch, transformers, diffusers, huggingface_hub, tokenizers, peft, numpy; "
                   "print(sys.version.split()[0], 'torch', torch.__version__, 'transformers', transformers.__version__, 'diffusers', diffusers.__version__, "
                   "'hub', huggingface_hub.__version__, 'tokenizers', tokenizers.__version__, 'peft', peft.__version__, 'numpy', numpy.__version__, transformers.__file__)\" 2>&1 | tail -n 4"))
log("paint loaders\n" + sh(f"cd {HY}/hy3dgen/texgen && grep -n 'from_pretrained\\|custom_pipeline' pipelines.py utils/*.py | cut -c1-220", tail=3000))
log("rasterizer", sh(f"cd {HY}/hy3dgen/texgen/custom_rasterizer && (python setup.py install 2>&1 | tail -n 25)", tail=5000))
log("renderer", sh(f"cd {HY}/hy3dgen/texgen/differentiable_renderer && (python setup.py install 2>&1 | tail -n 12); ls; ls build/*/ 2>/dev/null | head", tail=3500))
for what in ("from custom_rasterizer import rasterize, interpolate", "import hy3dgen; from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline, FaceReducer, FloaterRemover, DegenerateFaceRemover",
             "from hy3dgen.rembg import BackgroundRemover", "from hy3dgen.texgen import Hunyuan3DPaintPipeline"):
    log("import check:", what.split(" import ")[-1][:60], "->", sh(f"cd {HY} && {PY} -c \"import torch; {what}; print('ok')\" 2>&1 | tail -n 6", tail=1500))
if "NVIDIA" not in sh("nvidia-smi -L 2>&1 | head -n 3") and "GPU 0" not in sh("nvidia-smi -L 2>&1 | head -n 3"):
    log("no GPU in this session: setup check only", sh("pip list 2>/dev/null | grep -i -E '^(torch|diffusers|transformers|pymeshlab|xatlas|rembg|onnxruntime|trimesh|numpy|setuptools|pybind11) '"))
    sys.exit(0)

WORKER = r'''
import json, os, sys, time, traceback
phase, joblist, cfg = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
sys.path.insert(0, cfg["hy"])
os.chdir(cfg["hy"])
import torch
from PIL import Image
import fcntl, gc
jobs = json.load(open(joblist))
tag = f"[{phase} gpu{os.environ.get('CUDA_VISIBLE_DEVICES')}]"
def log(*a): print(tag, *a, flush=True)
def vram(): return f"{torch.cuda.max_memory_allocated() / 2**30:.1f}G"
def ram():
    m = dict(l.split(":", 1) for l in open("/proc/meminfo").read().splitlines() if ":" in l)
    return f"ram free {int(m['MemAvailable'].split()[0]) / 2**20:.1f}/{int(m['MemTotal'].split()[0]) / 2**20:.0f}G"
def claim(name):
    """Every worker reads the whole list and takes what nobody has taken, so a worker that dies costs one job, not its half."""
    try:
        os.close(os.open(f"{cfg['tmp']}/{name}.{phase}.claim", os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        return True
    except FileExistsError:
        return False
# one model load at a time: the 2.1 shape checkpoint needs about 22 GB of RAM while it loads, and the session has 31
gate = open(f"{cfg['tmp']}/load.lock", "w")
fcntl.flock(gate, fcntl.LOCK_EX)
log("loading,", ram())
if phase == "shape":
    from hy3dgen.rembg import BackgroundRemover
    from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline, FaceReducer, FloaterRemover, DegenerateFaceRemover
    routes = {"2.1": [("tencent/Hunyuan3D-2.1", dict(subfolder="hunyuan3d-dit-v2-1", use_safetensors=False, variant="fp16")), 50],
              "2.0": [("tencent/Hunyuan3D-2", dict(subfolder="hunyuan3d-dit-v2-0", variant="fp16")), 50],
              "2.0-turbo": [("tencent/Hunyuan3D-2", dict(subfolder="hunyuan3d-dit-v2-0-turbo", variant="fp16")), 8],
              "mini-turbo": [("tencent/Hunyuan3D-2mini", dict(subfolder="hunyuan3d-dit-v2-mini-turbo", variant="fp16")), 8]}
    pipe = None
    for key in [cfg["shape"], "2.0", "mini-turbo"]:
        (repo, kw), steps = routes[key]
        try:
            pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(repo, **kw)
            log("shape model", key, repo, kw, vram())
            break
        except Exception as e:
            log("shape model", key, "FAILED", type(e).__name__, str(e)[:500].replace("\n", " "), "...", traceback.format_exc()[-700:].replace("\n", " | "))
    rembg = BackgroundRemover()
    gc.collect()
    fcntl.flock(gate, fcntl.LOCK_UN)
    log("loaded,", ram())
    for j in jobs:
        if os.path.exists(f"{cfg['tmp']}/{j['name']}_shape.glb") or not claim(j["name"]):
            continue
        t = time.time()
        try:
            im = Image.open(j["image"])
            if im.mode != "RGBA" or sum(im.getchannel("A").histogram()[:128]) < 0.02 * im.width * im.height:
                im = rembg(im.convert("RGB"))                   # no real cut-out in the file: make one
            box = im.getbbox()
            im.save(f"{cfg['tmp']}/{j['name']}_rgba.png")
            mesh = pipe(image=im, num_inference_steps=cfg["steps"] or steps, octree_resolution=cfg["octree"], num_chunks=20000,
                        generator=torch.manual_seed(j["seed"]), output_type="trimesh")[0]
            raw = len(mesh.faces)
            mesh = FloaterRemover()(mesh)
            mesh = DegenerateFaceRemover()(mesh)
            mesh = FaceReducer()(mesh, max_facenum=j["faces"])
            mesh.export(f"{cfg['tmp']}/{j['name']}_shape.glb")
            log(f"SHAPE {j['name']} cutout {box} raw {raw} faces -> {len(mesh.faces)} bounds {mesh.bounds.round(3).tolist()} {time.time() - t:.0f}s vram {vram()}")
        except Exception:
            log("SHAPE FAILED", j["name"], traceback.format_exc()[-1800:])
            torch.cuda.empty_cache()
else:
    import trimesh
    from hy3dgen.texgen import Hunyuan3DPaintPipeline
    pipe = Hunyuan3DPaintPipeline.from_pretrained("tencent/Hunyuan3D-2", subfolder=cfg["paint"])
    gc.collect()
    fcntl.flock(gate, fcntl.LOCK_UN)
    log("paint model", cfg["paint"], vram(), ram())
    for j in jobs:
        t = time.time()
        src = f"{cfg['tmp']}/{j['name']}_shape.glb"
        if not os.path.exists(src) or os.path.exists(f"{cfg['out']}/{j['name']}.glb") or not claim(j["name"]):
            continue
        try:
            mesh = trimesh.load(src, force="mesh")
            im = Image.open(f"{cfg['tmp']}/{j['name']}_rgba.png")
            mesh = pipe(mesh, image=im)
            mesh.export(f"{cfg['out']}/{j['name']}.glb")
            log(f"PAINT {j['name']} {len(mesh.faces)} faces {os.path.getsize(cfg['out'] + '/' + j['name'] + '.glb') / 1e6:.1f} MB {time.time() - t:.0f}s vram {vram()}")
        except Exception:
            log("PAINT FAILED", j["name"], traceback.format_exc()[-1800:])
            torch.cuda.empty_cache()
log("worker done")
'''
open(f"{TMP}/worker.py", "w").write(WORKER)
cfg = json.dumps(dict(hy=HY, tmp=TMP, out=OUT, shape=SHAPE, paint=PAINT, octree=OCTREE, steps=STEPS))


def run_phase(phase, done_file):
    """Both GPUs work through one shared list. A job whose worker died is released and tried once more."""
    import threading
    for attempt in range(3):
        todo = [j for j in jobs if not os.path.exists(done_file(j)) and (phase == "shape" or os.path.exists(f"{TMP}/{j['name']}_shape.glb"))]
        todo = [j for j in todo if j.get(phase + "_tries", 0) < 2]
        if not todo:
            break
        for j in todo:
            j[phase + "_tries"] = j.get(phase + "_tries", 0) + 1
            if os.path.exists(f"{TMP}/{j['name']}.{phase}.claim"):
                os.remove(f"{TMP}/{j['name']}.{phase}.claim")
        lst = f"{TMP}/jobs_{phase}.json"
        json.dump(todo, open(lst, "w"))
        log(f"{phase} round {attempt + 1}: {len(todo)} jobs")
        procs = []
        for g in range(min(2, len(todo))):
            env = dict(os.environ, CUDA_VISIBLE_DEVICES=str(g), PYTHONUNBUFFERED="1")
            procs.append(subprocess.Popen([PY, f"{TMP}/worker.py", phase, lst, cfg], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True))

        def pump(p):
            last = []
            for line in p.stdout:
                line = line.rstrip()
                last.append(line[:300])
                del last[:-40]
                if line.startswith("[") or "Traceback" in line or "Error" in line:
                    log(line[:2400])
            p.wait()
            if p.returncode != 0:
                log(f"{phase} worker exit {p.returncode} (-9 = killed, usually out of memory)\n" + "\n".join(last[-25:]))
        th = [threading.Thread(target=pump, args=(p,)) for p in procs]
        [t.start() for t in th]
        [t.join() for t in th]


run_phase("shape", lambda j: f"{TMP}/{j['name']}_shape.glb")
log("shapes:", len(glob.glob(f"{TMP}/*_shape.glb")))
if PAINT != "none":
    run_phase("paint", lambda j: f"{OUT}/{j['name']}.glb")
for j in jobs:                                           # keep the cut-outs, and the bare shape when painting failed
    n = j["name"]
    if os.path.exists(f"{TMP}/{n}_rgba.png"):
        sh(f"cp {TMP}/{n}_rgba.png {OUT}/")
    if not os.path.exists(f"{OUT}/{n}.glb") and os.path.exists(f"{TMP}/{n}_shape.glb"):
        sh(f"cp {TMP}/{n}_shape.glb {OUT}/{n}_untextured.glb")
done = sorted(os.path.basename(p) for p in glob.glob(f"{OUT}/*.glb"))
json.dump(dict(shape=SHAPE, paint=PAINT, faces=FACES, octree=OCTREE, steps=STEPS, files=done), open(f"{OUT}/meta.json", "w"), indent=1)
log(len(done), "meshes", sh(f"du -sh {OUT} | cut -f1"))
try:
    import kagglehub
    exec("@INLINE:../handback.py@")
    hand_back(OUT, USER, DATASET, f"Hunyuan3D shape {SHAPE} paint {PAINT}: {len(done)} meshes", log)
except Exception:
    log("dataset upload FAILED", traceback.format_exc()[-1500:])
log("done")
