# LATTICE asset pipeline - relay: re-publishes output files of an earlier kernel (attached as a source) as a private
# dataset. Used when a stage finished its work but its own hand-back failed; needs no GPU.
import glob, os, shutil, subprocess, time

T0 = time.time()
USER = "@USER@"
DATASET = "@DATASET@"
PICK = "@PICK@"                    # glob below /kaggle/input, e.g. **/music/*
AUDIO = "@AUDIO@"                  # "" keeps files as they are; "mp3" also converts .flac to 256 kbit/s MP3 and drops the .flac
OUT = "/kaggle/working/out"
os.makedirs(OUT, exist_ok=True)


def log(*a):
    print(f"[{time.time() - T0:7.0f}s]", *a, flush=True)


exec("@INLINE:../handback.py@")
print(subprocess.run("ls -R /kaggle/input | head -n 60", shell=True, capture_output=True, text=True).stdout)
src = sorted(p for p in glob.glob(f"/kaggle/input/{PICK}", recursive=True) if os.path.isfile(p))
log(len(src), "files", [os.path.basename(p) for p in src][:40])
for p in src:
    name = os.path.basename(p)
    if AUDIO == "mp3" and name.endswith(".flac"):
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", p, "-b:a", "256k", f"{OUT}/{name[:-5]}.mp3"], check=False)
    else:
        shutil.copy(p, f"{OUT}/{name}")
log("to hand back:", subprocess.run(f"du -sh {OUT} | cut -f1; ls {OUT} | wc -l", shell=True, capture_output=True, text=True).stdout.split())
ok = hand_back(OUT, USER, DATASET, "relay", log)
shutil.rmtree(OUT)                 # keep this kernel's own output small
log("done", ok)
