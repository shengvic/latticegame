# LATTICE asset pipeline - stage 1: concept images, textures and poster art with Qwen-Image-2.1.
# Runs as a private Kaggle kernel on 2 x T4 (15 GB each). The 8B text encoder and the 7B image transformer do not fit
# together, so prompts are encoded first (text encoder spread over both GPUs), the encoder is freed, and the
# transformer is then spread over both GPUs. Nothing is quantized. T4 cards have no fast bfloat16, so half precision
# (float16) is tried first and checked; bfloat16 is the fallback.
# Output: /kaggle/working/images/<id>[_<variant>].png, sheet_*.jpg, meta.json, and a private dataset with the same files.
import gc, hashlib, json, os, subprocess, sys, time, traceback

T0 = time.time()
USER = "@USER@"
SPEC = json.loads("@INLINE:../prompts.json@")
ONLY = "@ONLY@".strip()            # "" = everything; else comma separated ids or style names
VARIANTS = json.loads('@VARIANTS@')    # per style, e.g. {"char": 2, "veh": 2, "prop": 2, "tex": 1, "ad": 1}
REPO = "@REPO@"                    # Qwen/Qwen-Image-2.1-Turbo (8 steps) or Qwen/Qwen-Image-2.1 (40 steps)
DATASET = "@DATASET@"              # private dataset the results are handed back in
BUDGET = float("@BUDGET@") * 3600  # stop generating after this many seconds and hand back what exists
DTYPE = "@DTYPE@"                  # auto (fp16, falls back to bf16) | fp16 | bf16 | both (compare on the first image)
SCALE = json.loads('@SCALE@')        # per style size factor, e.g. {"char": 0.75}
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
OUT = "/kaggle/working/images"
os.makedirs(OUT, exist_ok=True)


def log(*a):
    line = f"[{time.time() - T0:7.0f}s] " + " ".join(str(x) for x in a)
    print(line, flush=True)
    try:                                         # the same lines travel with the results (the log API is rate-limited)
        os.makedirs(OUT, exist_ok=True)
        with open(f"{OUT}/log.txt", "a", encoding="utf-8") as f:
            f.write(line.replace(USER, "<user>") + "\n")
    except Exception:
        pass


def sh(cmd, timeout=3600):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    return (r.stdout + r.stderr).strip()[-3000:]


log("install", sh("pip install -q 'git+https://github.com/huggingface/diffusers' 2>&1 | tail -n 3"))
import torch  # noqa: E402
import diffusers, transformers  # noqa: E402
from huggingface_hub import snapshot_download  # noqa: E402
log("versions", diffusers.__version__, transformers.__version__, torch.__version__, [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])

items = [i for i in SPEC["items"] if i.get("style")]
if ONLY:
    keep = set(ONLY.split(","))
    items = [i for i in items if i["id"] in keep or i["style"] in keep]
jobs = []
for it in items:
    for v in range(int(VARIANTS.get(it["style"], 1))):
        seed = int(hashlib.sha256(f"{it['id']}/{v}".encode()).hexdigest()[:8], 16)
        jobs.append(dict(id=it["id"], style=it["style"], variant=v, seed=seed, size=it["size"],
                         name=it["id"] + (f"_{chr(97 + v)}" if VARIANTS.get(it["style"], 1) > 1 else ""),
                         text=(SPEC["styles"][it["style"]] + " " + it["prompt"]).strip()))
log(f"{len(items)} items, {len(jobs)} images")

path = snapshot_download(REPO, local_dir="/tmp/qwen", max_workers=8)
log("downloaded", sh(f"du -sh {path} | cut -f1"))
BF = torch.bfloat16


def mem():
    return " ".join(f"gpu{i} {torch.cuda.max_memory_allocated(i) / 2**30:.1f}G" for i in range(torch.cuda.device_count()))


def pipeline(**kw):
    from diffusers import QwenImage21Pipeline
    try:
        return QwenImage21Pipeline.from_pretrained(path, torch_dtype=BF, **kw)
    except TypeError:
        return QwenImage21Pipeline.from_pretrained(path, dtype=BF, **kw)


# ---------------------------------------------------------------- 1. text
te_cls = getattr(transformers, "Qwen3VLForConditionalGeneration")
try:
    te = te_cls.from_pretrained(path, subfolder="text_encoder", dtype=BF, device_map="auto", max_memory={0: "13GiB", 1: "13GiB"})
except TypeError:
    te = te_cls.from_pretrained(path, subfolder="text_encoder", torch_dtype=BF, device_map="auto", max_memory={0: "13GiB", 1: "13GiB"})
log("text encoder loaded", mem(), "devices", sorted(set(str(v) for v in getattr(te, "hf_device_map", {}).values())))
pipe = pipeline(transformer=None, vae=None, text_encoder=te)
embeds = {}
with torch.no_grad():
    for text in sorted(set(j["text"] for j in jobs)):
        r = pipe.encode_prompt(prompt=text, device=torch.device("cuda:0"))
        e, m = r[0], r[1]
        if m is not None and not bool(m.all()):
            raise RuntimeError("unexpected padding in a single prompt")
        embeds[text] = e.to("cpu", BF)
log(f"encoded {len(embeds)} prompts, shape {tuple(next(iter(embeds.values())).shape)}", mem())
del pipe, te
gc.collect()
torch.cuda.empty_cache()

# ---------------------------------------------------------------- 2. image
from diffusers import QwenImage21Pipeline, QwenImage21Transformer2DModel  # noqa: E402
import numpy as np  # noqa: E402

DTYPES = {"fp16": torch.float16, "bf16": torch.bfloat16}


def free():
    gc.collect()
    torch.cuda.empty_cache()


def make_decode(vae, plain, dt, log, free, torch):
    """Decoding on the second GPU, falling back per image: whole picture -> tiles of 512 -> tiles of 256 -> CPU.
    Every picture starts again at the fastest way that is known to fit (one that ran out of memory at a given size
    is not tried again at that size or larger); after a CPU decode the VAE goes back to the GPU."""
    state = {"limit": float("inf")}

    def tiling(size):
        if size and hasattr(vae, "enable_tiling"):
            try:
                vae.enable_tiling(tile_sample_min_height=size, tile_sample_min_width=size,
                                  tile_sample_stride_height=size * 3 // 4, tile_sample_stride_width=size * 3 // 4)
            except TypeError:
                vae.enable_tiling()
        elif not size and hasattr(vae, "disable_tiling"):
            vae.disable_tiling()

    def decode(z, *a, **kw):
        free()
        px = int(z.shape[-1]) * int(z.shape[-2]) * 64
        modes = ([("gpu", 0)] if px < state["limit"] else []) + [("gpu tiled 512", 512), ("gpu tiled 256", 256), ("cpu", 512)]
        for mode, size in modes:
            cpu = mode == "cpu"
            try:
                if cpu:
                    vae.to("cpu", torch.float32)
                tiling(size)
                out = plain(z.to("cpu", torch.float32) if cpu else z.to("cuda:1", dt), *a, **kw)
                x = out[0]
                if bool(torch.isfinite(x).all()) and float(x.float().std()) > 1e-3:
                    if mode != "gpu":
                        log("decode:", mode, "for", px, "px")
                    return out
                log("decode: empty or non-finite image in mode", mode)
            except torch.OutOfMemoryError:
                log("decode: out of GPU memory in mode", mode, "at", px, "px")
                if mode == "gpu":
                    state["limit"] = min(state["limit"], px)
            finally:
                if cpu:
                    vae.to("cuda:1", dt)
                free()
        raise RuntimeError("the VAE could not decode this image")

    return decode


def build(kind):
    """Transformer mostly on GPU 0, the rest and the VAE on GPU 1 (decoding one megapixel needs several GB at once)."""
    dt = DTYPES[kind]
    tr = QwenImage21Transformer2DModel.from_pretrained(path, subfolder="transformer", torch_dtype=dt, device_map="auto", max_memory={0: "11GiB", 1: "13GiB"})
    log("transformer on", " ".join(f"gpu{i} {torch.cuda.memory_allocated(i) / 2**30:.1f}G" for i in range(2)))
    try:
        p = QwenImage21Pipeline.from_pretrained(path, text_encoder=None, transformer=tr, torch_dtype=dt)
    except TypeError:
        p = QwenImage21Pipeline.from_pretrained(path, text_encoder=None, transformer=tr, dtype=dt)
    p.vae.to("cuda:1")
    p.set_progress_bar_config(disable=True)
    vae, plain = p.vae, p.vae.decode
    vae.decode = make_decode(vae, plain, dt, log, free, torch)
    return p


QwenImage21Pipeline._execution_device = property(lambda self: torch.device("cuda:0"))


def run(p, kind, j, scale=1.0):
    w, h = (int(v * scale) // 32 * 32 for v in j["size"])
    steps, bad = [], []

    def tick(pp, i, ts, kw):
        steps.append(time.time())
        if "latents" in kw and not bool(torch.isfinite(kw["latents"]).all()):
            bad.append(i)
        return kw

    t = time.time()
    with torch.no_grad():
        out = p(prompt=None, prompt_embeds=embeds[j["text"]].to("cuda:0", DTYPES[kind]), width=w, height=h,
                generator=torch.Generator("cpu").manual_seed(j["seed"]), use_kv_cache=True,
                callback_on_step_end=tick, callback_on_step_end_tensor_inputs=["latents"])
    img = out.images[0]
    a = np.asarray(img.convert("RGB"), np.float32)
    per = (steps[-1] - steps[0]) / max(1, len(steps) - 1) if len(steps) > 1 else 0
    info = dict(size=[w, h], mode=img.mode, steps=len(steps), per_step=round(per, 2), seconds=round(time.time() - t, 1),
                std=round(float(a.std()), 1), mean=round(float(a.mean()), 1), nonfinite_steps=bad)
    return img, info


kind = DTYPE if DTYPE in DTYPES else "fp16"
pipe = build(kind)
log("transformer", kind, "devices", sorted(set(str(v) for v in pipe.transformer.hf_device_map.values())), mem(), "sigmas", getattr(pipe.config, "sample_sigmas", None))
if DTYPE in ("auto", "both") and jobs:                    # is half precision usable? (T4 has no fast bfloat16)
    j = jobs[0]
    try:
        img, info = run(pipe, kind, j, SCALE.get(j["style"], 1.0))
        img.save(f"{OUT}/_probe_{kind}_{j['name']}.png")
        ok = not info["nonfinite_steps"] and info["std"] > 6
        log(f"PROBE {kind} {j['name']} {info} usable={ok}", mem())
    except Exception:
        ok = False
        log("PROBE fp16 FAILED", traceback.format_exc()[-1500:])
    if DTYPE == "both" or not ok:
        del pipe
        free()
        kind2 = "bf16"
        pipe2 = build(kind2)
        try:
            img, info = run(pipe2, kind2, j, SCALE.get(j["style"], 1.0))
            img.save(f"{OUT}/_probe_{kind2}_{j['name']}.png")
            log(f"PROBE {kind2} {j['name']} {info}", mem())
        except Exception:
            log("PROBE bf16 FAILED", traceback.format_exc()[-1500:])
        if ok:                                             # compare only: go back to the fast one
            del pipe2
            free()
            pipe = build(kind)
        else:
            pipe, kind = pipe2, kind2
how = f"{kind}, transformer split over two T4, VAE on the second"
log("generating with", how)

done, meta, failed = [], [], []
for n, j in enumerate(jobs):
    if time.time() - T0 > BUDGET:
        log("time budget reached, stopping at", n)
        break
    base = SCALE.get(j["style"], 1.0)
    for scale in (base, base * 0.8):                           # a picture that does not fit is tried once more, smaller
        try:
            img, info = run(pipe, kind, j, scale)
            if info["nonfinite_steps"] or info["std"] < 3:
                raise RuntimeError(f"empty image {info}")
            img.convert("RGB").save(f"{OUT}/{j['name']}.png")   # the model's alpha channel is opaque everywhere
            done.append(j["name"])
            meta.append(dict(name=j["name"], id=j["id"], style=j["style"], seed=j["seed"], model=REPO, dtype=kind, **info))
            log(f"{n + 1}/{len(jobs)} {j['name']} {info}", mem() if n < 3 else "")
            break
        except Exception:
            log("FAILED", j["name"], "at scale", scale, traceback.format_exc()[-1500:])
            free()
    else:
        failed.append(j["name"])
        if len(failed) >= 4 and not done:
            break

json.dump(dict(model=REPO, how=how, images=meta, failed=failed), open(f"{OUT}/meta.json", "w"), indent=1)

# contact sheets (for a quick look) -----------------------------------------------------------------
from PIL import Image, ImageDraw  # noqa: E402
cell, cols = 320, 6
for s in range(0, len(done), 24):
    part = done[s:s + 24]
    sheet = Image.new("RGB", (cols * cell, ((len(part) + cols - 1) // cols) * (cell + 18)), "#202020")
    d = ImageDraw.Draw(sheet)
    for k, name in enumerate(part):
        im = Image.open(f"{OUT}/{name}.png").convert("RGBA")
        bg = Image.new("RGBA", im.size, "#808080")
        im = Image.alpha_composite(bg, im).convert("RGB")
        im.thumbnail((cell, cell))
        x, y = (k % cols) * cell, (k // cols) * (cell + 18)
        sheet.paste(im, (x + (cell - im.width) // 2, y + (cell - im.height) // 2))
        d.text((x + 4, y + cell + 3), name, fill="#e0e0e0")
    sheet.save(f"{OUT}/sheet_{s // 24 + 1:02d}.jpg", quality=82)
log(f"{len(done)} images, {len(failed)} failed", sh(f"du -sh {OUT} | cut -f1"))

try:
    import kagglehub
    exec("@INLINE:../handback.py@")
    hand_back(OUT, USER, DATASET, "stage output", log)
except Exception:
    log("dataset upload FAILED", traceback.format_exc()[-1500:])
log("done")
