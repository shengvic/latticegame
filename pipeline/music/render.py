"""Render the LATTICE soundtrack. Usage: python render.py <out_dir> [track ...]"""
import json
import os
import subprocess
import sys
import time

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tracks
from dsp import SR


def sheet(x, path, title):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy import signal
    m = x.mean(1)
    f, t, Z = signal.stft(m, SR, nperseg=4096, noverlap=3072)
    P = 20 * np.log10(np.abs(Z) + 1e-7)
    fig, ax = plt.subplots(3, 1, figsize=(15, 8), gridspec_kw=dict(height_ratios=[3, 1, 1]))
    ax[0].pcolormesh(t, f, P, vmin=-95, vmax=-15, shading="auto", cmap="magma")
    ax[0].set_yscale("log"); ax[0].set_ylim(30, 18000); ax[0].set_title(title)
    k = SR // 10
    rms = np.sqrt(np.convolve(m ** 2, np.ones(k) / k, mode="same"))
    ax[1].plot(np.arange(len(m)) / SR, 20 * np.log10(rms + 1e-7)); ax[1].set_ylim(-45, 0); ax[1].set_xlim(0, len(m) / SR); ax[1].grid(alpha=.3)
    spec = 20 * np.log10(np.mean(np.abs(Z), axis=1) + 1e-9)
    ax[2].semilogx(f[1:], spec[1:]); ax[2].set_xlim(30, 18000); ax[2].grid(alpha=.3)
    fig.tight_layout(); fig.savefig(path, dpi=70); plt.close(fig)


def render(tid, out):
    fn, title, genre = tracks.TRACKS[tid]
    t0 = time.time()
    x, rep = fn()
    os.makedirs(os.path.join(out, "wav"), exist_ok=True)
    wav = os.path.join(out, "wav", tid + ".wav")
    sf.write(wav, x, SR, subtype="PCM_16")
    mp3 = os.path.join(out, tid + ".mp3")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-codec:a", "libmp3lame", "-b:a", "128k", mp3], check=True)
    sheet(x, os.path.join(out, "wav", tid + ".png"), f"{tid} - {title} ({genre})")
    rms = 20 * np.log10(np.sqrt(np.mean(x ** 2)))
    side = x[:, 0] - x[:, 1]
    info = dict(id=tid, title=title, genre=genre, seconds=round(len(x) / SR, 2), peak=round(float(np.abs(x).max()), 3), rms_db=round(float(rms), 1),
                width=round(float(np.sqrt(np.mean(side ** 2)) / (np.sqrt(np.mean(x ** 2)) + 1e-9)), 2), kb=os.path.getsize(mp3) // 1024,
                buses=rep, render_s=round(time.time() - t0, 1))
    print(json.dumps(info, ensure_ascii=False), flush=True)
    return info


if __name__ == "__main__":
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    ids = sys.argv[2:] or list(tracks.TRACKS)
    infos = [render(t, out) for t in ids]
    if not sys.argv[2:]:
        json.dump(infos, open(os.path.join(out, "wav", "info.json"), "w"), ensure_ascii=False, indent=1)
