# LATTICE asset pipeline - music with ACE-Step 1.5 (turbo DiT + 1.7B planner), instrumental tracks from text.
# Runs as a private Kaggle kernel on a T4. ACE-Step needs Python 3.11/3.12, so it gets its own uv environment.
# Output: /kaggle/working/music/<id>_<a|b>.flac (16-bit 44.1 kHz), meta.json with measurements, and a private dataset.
import json, os, subprocess, sys, time, traceback

T0 = time.time()
USER = "@USER@"
SPEC = json.loads("@INLINE:tracks.json@")
ONLY = "@ONLY@".strip()
DIT = "@DIT@"                      # acestep-v15-turbo
LM = "@LM@"                        # acestep-5Hz-lm-1.7B
TAKES = int("@TAKES@")             # candidates per track
DATASET = "@DATASET@"
OUT = "/kaggle/working/music"
RAW = "/tmp/ace_out"
ACE = "/tmp/ace"
os.makedirs(OUT, exist_ok=True)
os.makedirs(RAW, exist_ok=True)


def log(*a):
    line = f"[{time.time() - T0:7.0f}s] " + " ".join(str(x) for x in a)
    print(line, flush=True)
    try:                                         # the same lines travel with the results (the log API is rate-limited)
        os.makedirs(OUT, exist_ok=True)
        with open(f"{OUT}/log.txt", "a", encoding="utf-8") as f:
            f.write(line.replace(USER, "<user>") + "\n")
    except Exception:
        pass


def sh(cmd, timeout=7200, tail=3000):
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    return (r.stdout + r.stderr).strip()[-tail:]


tracks = [t for t in SPEC["tracks"] if not ONLY or t["id"] in ONLY.split(",")]
log(len(tracks), "tracks", sh("nvidia-smi --query-gpu=name,memory.free --format=csv,noheader"))
log("clone", sh(f"git clone --depth 1 -q https://github.com/ACE-Step/ACE-Step-1.5 {ACE} 2>&1 | tail -n 2; cd {ACE} && git log -1 --format='%h %cd' --date=short"))
log("uv sync", sh(f"cd {ACE} && uv sync 2>&1 | tail -n 6", timeout=3000))
log("python", sh(f"cd {ACE} && uv run --no-sync python -c \"import sys, torch; print(sys.version.split()[0], torch.__version__, torch.cuda.is_available())\" 2>&1 | tail -n 2"))
log("weights", sh(f"cd {ACE} && uv run --no-sync python -c \"from huggingface_hub import snapshot_download; snapshot_download('ACE-Step/Ace-Step1.5', local_dir='checkpoints', max_workers=8)\" 2>&1 | tail -n 2; du -sh {ACE}/checkpoints | cut -f1; ls {ACE}/checkpoints"))

GEN = r'''
import inspect, json, os, shutil, sys, time, traceback
ROOT = os.path.dirname(os.path.abspath(__file__))
job = json.load(open(os.path.join(ROOT, "job.json")))
from acestep.handler import AceStepHandler
from acestep.llm_inference import LLMHandler
from acestep.inference import GenerationParams, GenerationConfig, generate_music
print("SIG initialize_service", inspect.signature(AceStepHandler.initialize_service), flush=True)
print("SIG llm.initialize", inspect.signature(LLMHandler.initialize), flush=True)
dit, llm = AceStepHandler(), LLMHandler()
print("dit init ->", str(dit.initialize_service(project_root=ROOT, config_path=job["dit"], device="cuda"))[:600], flush=True)
ok = False
for backend in ("vllm", "pt"):
    try:
        r = llm.initialize(checkpoint_dir=os.path.join(ROOT, "checkpoints"), lm_model_path=job["lm"], backend=backend, device="cuda")
        print("llm init", backend, "->", str(r)[:600], flush=True)
        ok = True
        break
    except Exception:
        print("llm init", backend, "FAILED", traceback.format_exc()[-1200:], flush=True)
import torch
print("vram after init", round(torch.cuda.memory_allocated() / 2**30, 1), "GiB", flush=True)
fields = set(GenerationParams.__dataclass_fields__)
done = []
for t in job["tracks"]:
    t0 = time.time()
    want = dict(task_type="text2music", caption=t["caption"], lyrics="[Instrumental]", instrumental=True, bpm=t["bpm"], keyscale=t["key"],
                timesignature="4", duration=float(t["duration"]), inference_steps=job["steps"], shift=job["shift"], thinking=ok,
                use_cot_caption=False, use_cot_language=False)
    params = GenerationParams(**{k: v for k, v in want.items() if k in fields})
    seeds = [t["seed"] + i for i in range(job["takes"])]
    config = GenerationConfig(batch_size=job["takes"], use_random_seed=False, seeds=seeds, audio_format="flac")
    save = os.path.join(job["raw"], t["id"])
    os.makedirs(save, exist_ok=True)
    try:
        res = generate_music(dit, llm, params, config, save_dir=save)
    except Exception:
        print("GEN FAILED", t["id"], traceback.format_exc()[-2000:], flush=True)
        continue
    if not res.success:
        print("GEN ERROR", t["id"], str(res.error)[:800], flush=True)
        continue
    lm_meta = (res.extra_outputs or {}).get("lm_metadata")
    for i, a in enumerate(res.audios):
        dst = os.path.join(job["raw"], f"{t['id']}_{chr(97 + i)}.flac")
        shutil.copy(a["path"], dst)
        done.append(dict(id=t["id"], take=chr(97 + i), file=dst, seed=a.get("params", {}).get("seed"), sample_rate=a.get("sample_rate")))
    print(f"TRACK {t['id']} {len(res.audios)} takes in {time.time() - t0:.0f}s lm_meta {str(lm_meta)[:300]}", flush=True)
json.dump(done, open(os.path.join(job["raw"], "done.json"), "w"), indent=1)
print("GEN DONE", len(done), flush=True)
'''
open(f"{ACE}/lattice_gen.py", "w").write(GEN)
for k, t in enumerate(tracks):
    t["seed"] = 4100 + 37 * k
json.dump(dict(dit=DIT, lm=LM, takes=TAKES, steps=8, shift=3.0, raw=RAW, tracks=tracks), open(f"{ACE}/job.json", "w"))
p = subprocess.Popen(f"cd {ACE} && uv run --no-sync python lattice_gen.py 2>&1", shell=True, stdout=subprocess.PIPE, text=True)
keep = ("SIG", "dit init", "llm init", "vram", "TRACK", "GEN", "Traceback", "Error", "error", "CUDA", "OOM")
tail = []
for line in p.stdout:
    tail.append(line.rstrip()[:400])
    tail = tail[-60:]
    if line.startswith(keep) or any(w in line for w in ("Traceback", "Error:", "OutOfMemory")):
        log(line.rstrip()[:900])
p.wait()
log("generator exit", p.returncode)
if p.returncode != 0 or not os.path.exists(f"{RAW}/done.json"):
    log("LAST LINES\n" + "\n".join(tail))

# measure and convert ---------------------------------------------------------------------------------
meta = []
try:
    import librosa, numpy as np
    for d in json.load(open(f"{RAW}/done.json")):
        name = f"{d['id']}_{d['take']}"
        dst = f"{OUT}/{name}.flac"
        sh(f"ffmpeg -y -loglevel error -i {d['file']} -ar 44100 -sample_fmt s16 {dst}")
        y, sr = librosa.load(dst, sr=22050, mono=True)
        rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512)[0]
        tempo = float(np.atleast_1d(librosa.beat.beat_track(y=y, sr=sr)[0])[0])
        want = next(t for t in tracks if t["id"] == d["id"])
        m = dict(name=name, id=d["id"], seed=d["seed"], seconds=round(len(y) / sr, 1), peak=round(float(np.abs(y).max()), 3),
                 rms_db=round(float(20 * np.log10(np.sqrt((y ** 2).mean()) + 1e-9)), 1),
                 silent=round(float((rms < 0.004).mean()), 3), tempo=round(tempo, 1), bpm_asked=want["bpm"],
                 centroid=round(float(librosa.feature.spectral_centroid(y=y, sr=sr).mean())),
                 head_db=round(float(20 * np.log10(rms[:40].mean() + 1e-9)), 1), tail_db=round(float(20 * np.log10(rms[-40:].mean() + 1e-9)), 1),
                 mb=round(os.path.getsize(dst) / 1e6, 1))
        meta.append(m)
        log("MEASURE", json.dumps(m))
except Exception:
    log("measure FAILED", traceback.format_exc()[-1500:])
json.dump(dict(model=f"ACE-Step 1.5 {DIT} + {LM}", tracks=tracks, takes=meta), open(f"{OUT}/meta.json", "w"), indent=1, ensure_ascii=False)
log(len(meta), "files", sh(f"du -sh {OUT} | cut -f1"))
try:
    import kagglehub
    exec("@INLINE:../handback.py@")
    hand_back(OUT, USER, DATASET, "stage output", log)
except Exception:
    log("dataset upload FAILED", traceback.format_exc()[-1500:])
log("done")
