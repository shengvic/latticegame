# LATTICE asset pipeline - environment probe (Kaggle kernel, GPU + internet).
# Everything is printed to the log: hardware, package versions, which model repos can be downloaded,
# the exact usage code of each model (read from the cloned repos), and whether results can be handed
# back as a private dataset.
import base64, json, os, re, subprocess, sys, time, urllib.request

T0 = time.time()
USER = "@USER@"                      # filled in by run.py at push time
OUT_DATASET = "lattice-probe-out"


def sh(cmd, timeout=300, tail=4000):
    try:
        r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
        return (r.stdout + r.stderr).strip()[-tail:]
    except Exception as e:
        return f"ERR {e!r}"[:300]


def section(name, text, limit=6000):
    text = text if isinstance(text, str) else json.dumps(text, indent=1, ensure_ascii=False, default=str)
    print(f"\n=====[{name}] t={time.time() - T0:.0f}s=====\n{text[:limit]}", flush=True)


def get(url, limit=200000, timeout=40):
    req = urllib.request.Request(url, headers={"User-Agent": "probe"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(limit)


def reach(url):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "probe"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status
    except Exception as e:
        return f"ERR {e!r}"[:160]


# ---------------------------------------------------------------- A. machine
hw = {
    "gpu": sh("nvidia-smi --query-gpu=index,name,memory.total,memory.free,driver_version --format=csv,noheader"),
    "cpu": os.cpu_count(), "mem": sh("free -g | sed -n 2p"),
    "disk": sh("df -h /kaggle/working /tmp /root /kaggle/input 2>/dev/null | cat"),
    "python": sys.version.split()[0],
    "torch": sh("python -c \"import torch;print(torch.__version__, torch.version.cuda, torch.cuda.is_available(), torch.cuda.device_count(), torch.cuda.is_bf16_supported() if torch.cuda.is_available() else None)\""),
    "tools": sh("which git git-lfs ffmpeg cmake ninja g++ nvcc aria2c uv 2>&1 | tr '\\n' ' '; g++ --version | head -1; nvcc --version 2>&1 | tail -1; ls /usr/local | tr '\\n' ' '"),
    "pip": sh("pip list 2>/dev/null | grep -i -E '^(torch|torchvision|torchaudio|diffusers|transformers|accelerate|huggingface[-_]hub|safetensors|xformers|bitsandbytes|optimum[-a-z]*|gguf|onnxruntime[-a-z]*|trimesh|pymeshlab|open3d|rembg|kagglehub|kaggle|numpy|pillow|scipy|opencv[-a-z]*|einops|sentencepiece|peft|torchsde|librosa|soundfile|vllm|pytorch[-_]lightning|lightning|bpy|xatlas|pygltflib|uv)\\s'", tail=3000),
    "env": sorted(k for k in os.environ if "KAGGLE" in k or "HF_" in k or k.startswith("CUDA")),
}
section("hardware", hw)
section("net", {u: reach(u) for u in [
    "https://huggingface.co/api/models/Qwen/Qwen-Image-2.1", "https://github.com", "https://pypi.org/simple/pip/",
    "https://raw.githubusercontent.com/github/gitignore/main/README.md", "https://www.modelscope.cn", "https://download.pytorch.org/whl/cu124/"]})

# ---------------------------------------------------------------- B. model repos
try:
    from huggingface_hub import HfApi
    api = HfApi()

    def files(repo):
        try:
            info = api.model_info(repo, files_metadata=True)
            sib = [(s.rfilename, round((s.size or 0) / 1e9, 2)) for s in info.siblings]
            return {"gated": info.gated, "modified": str(info.last_modified)[:10], "lib": info.library_name,
                    "total_gb": round(sum(s for _, s in sib), 1), "n": len(sib),
                    "big": [f"{n}:{s}" for n, s in sib if s >= 0.05][:70],
                    "tags": [t for t in (info.tags or []) if not t.startswith(("arxiv", "region"))][:10]}
        except Exception as e:
            return f"ERR {e!r}"[:160]

    def search(q, n=25):
        try:
            return [f"{m.id} | {str(m.last_modified)[:10]} | dl {m.downloads} | gated {m.gated} | {m.pipeline_tag}" for m in api.list_models(search=q, sort="downloads", direction=-1, limit=n)]
        except Exception as e:
            return [f"ERR {e!r}"[:200]]

    section("hf search", {q: search(q) for q in ["Qwen-Image-2.1", "Hunyuan3D", "Ace-Step1.5", "ACE-Step", "Z-Image"]}, 12000)
    repos = ["Qwen/Qwen-Image-2.1", "Qwen/Qwen-Image-2.1-Turbo", "Comfy-Org/Qwen-Image-2.1", "Tongyi-MAI/Z-Image-Turbo",
             "tencent/Hunyuan3D-2.1", "tencent/Hunyuan3D-2", "tencent/Hunyuan3D-2mini", "tencent/Hunyuan3D-2mv",
             "ACE-Step/Ace-Step1.5", "ZhengPeng7/BiRefNet", "briaai/RMBG-2.0"]
    for r in repos:
        section(f"hf files {r}", files(r), 5000)
    # download speed: first 300 MB of a large file
    try:
        t = time.time()
        url = "https://huggingface.co/tencent/Hunyuan3D-2mini/resolve/main/hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors"
        req = urllib.request.Request(url, headers={"User-Agent": "probe", "Range": "bytes=0-314572799"})
        n = 0
        with urllib.request.urlopen(req, timeout=60) as r:
            while True:
                b = r.read(1 << 22)
                if not b:
                    break
                n += len(b)
        section("hf speed", f"{n / 1e6:.0f} MB in {time.time() - t:.1f}s = {n / 1e6 / (time.time() - t):.0f} MB/s")
    except Exception as e:
        section("hf speed", f"ERR {e!r}")
except Exception as e:
    section("hf", f"ERR {e!r}")

# ---------------------------------------------------------------- C. usage code, first hand
os.makedirs("/tmp/src", exist_ok=True)


def clone(url, name):
    return sh(f"cd /tmp/src && git clone --depth 1 -q {url} {name} 2>&1 | tail -n 2; ls {name} | tr '\\n' ' '", timeout=400)


def show(path, limit=9000, grep=None):
    try:
        text = open(path, encoding="utf-8", errors="ignore").read()
    except Exception as e:
        return section(f"file {path}", f"ERR {e!r}")
    if grep:
        text = "\n".join(l for l in text.splitlines() if re.search(grep, l))
    section(f"file {path.replace('/tmp/src/', '')}", text, limit)


section("clone qwen", clone("https://github.com/QwenLM/Qwen-Image-2.1", "qwen"))
show("/tmp/src/qwen/README.md", 16000)
try:
    tree = json.loads(get("https://api.github.com/repos/huggingface/diffusers/git/trees/main?recursive=1", 8_000_000))
    q = [t["path"] for t in tree.get("tree", []) if "qwenimage" in t["path"].lower() or "qwen_image" in t["path"].lower()]
    section("diffusers qwen files", q, 5000)
    p21 = [p for p in q if p.endswith(".py") and "21" in p and "pipeline" in p.split("/")[-1]]
    for p in p21[:2]:
        src = get(f"https://raw.githubusercontent.com/huggingface/diffusers/main/{p}", 400000).decode("utf-8", "ignore")
        i = src.find("def __call__")
        section(f"diffusers {p} __init__", src[src.find("def __init__"):][:2200])
        section(f"diffusers {p} __call__", src[i:i + 7000])
        j = src.find("EXAMPLE_DOC_STRING")
        section(f"diffusers {p} example", src[j:j + 2500])
except Exception as e:
    section("diffusers tree", f"ERR {e!r}")
section("pip dry-run", sh("pip install --dry-run 'transformers>=5.17' 'git+https://github.com/huggingface/diffusers' accelerate bitsandbytes 2>&1 | tail -n 6", timeout=500, tail=2500))

section("clone ace", clone("https://github.com/ACE-Step/ACE-Step-1.5", "ace"))
section("ace tree", sh("cd /tmp/src/ace && ls docs docs/en 2>/dev/null | tr '\\n' ' '; echo; ls acestep | tr '\\n' ' '; echo; ls examples 2>/dev/null | head -n 40 | tr '\\n' ' '; echo; sed -n 1,80p pyproject.toml"), 6000)
show("/tmp/src/ace/README.md", 9000)
for cand in sh("cd /tmp/src/ace && ls docs/en | grep -i -E 'infer|api|cli|usage|tutorial' | head -n 4").split():
    show(f"/tmp/src/ace/docs/en/{cand}", 14000)
section("ace api", sh("cd /tmp/src/ace && grep -n -E '^(def |class |    def (generate|__init__|__call__|initialize|create_sample|format_sample|understand)|@dataclass)' acestep/inference.py acestep/handler.py acestep/llm_inference.py 2>/dev/null | cut -c1-220 | head -n 90", tail=9000), 9000)
section("ace inference.py dataclasses", sh("cd /tmp/src/ace && awk '/^@dataclass/{p=1} p{print} /^def /{p=0}' acestep/inference.py 2>/dev/null | cut -c1-200 | head -n 260", tail=16000), 16000)
section("ace examples", sh("cd /tmp/src/ace && ls examples/* 2>/dev/null | head -n 30; for f in $(ls examples/*/*.json 2>/dev/null | head -n 2); do echo == $f; head -c 1500 $f; done", tail=5000), 5000)

section("clone hy21", clone("https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1", "hy21"))
show("/tmp/src/hy21/requirements.txt", 3500)
show("/tmp/src/hy21/demo.py", 3500)
section("hy21 shape call", sh("cd /tmp/src/hy21 && grep -n -A40 'def __call__' hy3dshape/hy3dshape/pipelines.py | cut -c1-170 | head -n 110; grep -n -B2 -A28 'def from_pretrained\\|def from_single_file' hy3dshape/hy3dshape/pipelines.py | cut -c1-170 | head -n 90", tail=12000), 12000)
section("hy21 paint config", sh("cd /tmp/src/hy21 && sed -n 1,140p hy3dpaint/textureGenPipeline.py | cut -c1-170", tail=9000), 9000)
section("hy21 gradio low_vram", sh("cd /tmp/src/hy21 && grep -n -i 'low_vram\\|cpu_offload\\|octree\\|num_inference_steps\\|num_chunks\\|rembg\\|BackgroundRemover\\|FaceReducer\\|FloaterRemover\\|DegenerateFaceRemover' gradio_app.py | cut -c1-190 | head -n 60", tail=8000), 8000)

section("clone hy2", clone("https://github.com/Tencent-Hunyuan/Hunyuan3D-2", "hy2"))
show("/tmp/src/hy2/requirements.txt", 2500)
show("/tmp/src/hy2/minimal_demo.py", 3500)
section("hy2 examples", sh("cd /tmp/src/hy2 && ls examples | tr '\\n' ' '; for f in examples/fast_shape_gen_multiview.py examples/shape_gen_mini.py examples/faster_shape_gen_with_flashvdm_mini_turbo.py examples/fast_texture_gen_multiview.py; do echo; echo == $f; sed -n 1,80p $f 2>/dev/null | cut -c1-170; done", tail=11000), 11000)
section("hy2 texgen", sh("cd /tmp/src/hy2 && sed -n 1,120p hy3dgen/texgen/pipelines.py | cut -c1-170", tail=8000), 8000)

# ---------------------------------------------------------------- D. handing results back
try:
    import kagglehub
    section("kagglehub", {"version": kagglehub.__version__, "whoami": repr(getattr(kagglehub, "whoami", lambda: "n/a")())[:200]})
    d = "/kaggle/working/handback"
    os.makedirs(d, exist_ok=True)
    open(f"{d}/hello.txt", "w").write(f"probe {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
    open(f"{d}/blob.bin", "wb").write(os.urandom(1 << 20))
    try:
        r = kagglehub.dataset_upload(f"{USER}/{OUT_DATASET}", d, version_notes="probe")
        section("dataset_upload", f"OK {r!r}")
    except Exception as e:
        import traceback
        section("dataset_upload", "ERR " + traceback.format_exc()[-2500:])
except Exception as e:
    section("kagglehub", f"ERR {e!r}")

section("b64 test", base64.b64encode(bytes(range(256)) * 4).decode())
section("done", f"total {time.time() - T0:.0f}s")
