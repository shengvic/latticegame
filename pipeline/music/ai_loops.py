"""Turn the ACE-Step takes into the game's looping music files.

Usage: python ai_loops.py <takes_dir> <out_dir> [id=take ...]        (e.g. radio_1=b forces a take)
Reads  <takes_dir>/<id>_<a|b>.flac|mp3 and pipeline/kaggle/music/tracks.json.
Writes <out_dir>/<id>.mp3 (128 kbit/s, loops end to start), <out_dir>/wav/<id>.png (spectrogram sheet) and info.json.

A generated take has an intro and a faded ending, so it cannot be looped as it is. For every take the beat grid is
tracked; loop candidates run from a beat A after the intro to a beat B a whole number of four-bar phrases later and
before the ending. The candidate whose last bar sounds most like the bar before A wins (log-mel correlation), and the
end of the loop is cross-faded into the audio that leads up to A, so the wrap continues into A the way the take did.
Nobody listened to the result: the choice between takes is made from these measurements only.
"""
import json
import os
import subprocess
import sys

import librosa
import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 44100
# loudness of the hand-made tracks these replace (the game's mix was balanced against them)
TARGET_RMS = {"music_menu": -18.0, "radio_1": -15.0, "radio_2": -17.0, "radio_3": -14.5, "radio_4": -14.5, "radio_5": -18.5, "music_chase": -14.0}
LENGTH = {"music_menu": (56, 92), "music_chase": (48, 80)}            # loop length range in seconds; radio default below
PEAK = 0.89


def load(path):
    y, sr = librosa.load(path, sr=SR, mono=False)
    if y.ndim == 1:
        y = np.stack([y, y])
    return y.T.astype(np.float32)                                    # [n, 2]


def analyse(x, bpm):
    m = x.mean(1)
    hop = 512
    env = librosa.onset.onset_strength(y=m, sr=SR, hop_length=hop)
    tempo, beats = librosa.beat.beat_track(onset_envelope=env, sr=SR, hop_length=hop, start_bpm=bpm, tightness=200, units="time")
    period = float(np.median(np.diff(beats))) if len(beats) > 8 else 60.0 / bpm
    bar = 240.0 / bpm
    per_bar = max(1, int(round(bar / period)))                       # tracked beats per bar (2 / 4 / 8)
    rms = librosa.feature.rms(y=m, frame_length=4096, hop_length=hop)[0]
    t = np.arange(len(rms)) * hop / SR
    body = np.median(rms[(t > 10) & (t < t[-1] - 20)]) if t[-1] > 40 else np.median(rms)
    quiet = rms < 0.5 * body
    # the ending: the last moment from which the level never comes back to half of the body level
    k = len(rms) - 1
    while k > 0 and quiet[k]:
        k -= 1
    end = float(t[k])
    mel = librosa.power_to_db(librosa.feature.melspectrogram(y=m, sr=SR, n_fft=2048, hop_length=hop, n_mels=64), ref=np.max)
    return dict(beats=np.asarray(beats), period=period, per_bar=per_bar, end=end, mel=mel, hop=hop,
                tempo=60.0 / period, steady=float(np.std(np.diff(beats)) / period) if len(beats) > 8 else 9.9,
                silent=float((rms < 0.004).mean()), duration=len(m) / SR)


def similarity(mel, hop, ta, tb, w):
    n = max(4, int(w * SR / hop))
    a1, b1 = int(ta * SR / hop), int(tb * SR / hop)
    if a1 - n < 0 or b1 - n < 0 or b1 > mel.shape[1]:
        return -1.0
    A, B = mel[:, a1 - n:a1].ravel(), mel[:, b1 - n:b1].ravel()
    A, B = A - A.mean(), B - B.mean()
    return float(A @ B / (np.linalg.norm(A) * np.linalg.norm(B) + 1e-9))


def best_loop(an, lo, hi):
    beats, pb = an["beats"], an["per_bar"]
    bar = an["period"] * pb
    best = None
    for i, ta in enumerate(beats):
        if ta < max(2.0, 2 * bar) or ta > 48:
            continue
        for bars in range(8, 96, 4):
            j = i + bars * pb
            if j >= len(beats):
                break
            tb = float(beats[j])
            if tb > an["end"] - 0.3 or not (lo <= tb - ta <= hi):
                continue
            s = similarity(an["mel"], an["hop"], ta, tb, bar)
            score = s + 0.04 * (tb - ta - lo) / max(hi - lo, 1) + (0.03 if bars % 8 == 0 else 0)
            if best is None or score > best["score"]:
                best = dict(score=score, sim=s, a=float(ta), b=tb, bars=bars)
    return best


def render(x, a, b, fade):
    A, B, F = int(a * SR), int(b * SR), int(fade * SR)
    out = x[A:B].copy()
    k = np.linspace(0, 1, F, dtype=np.float32)[:, None]
    out[-F:] = x[B - F:B] * np.cos(k * np.pi / 2) + x[A - F:A] * np.sin(k * np.pi / 2)   # equal power
    return out


def master(x, rms_db):
    x = x - x.mean(0, keepdims=True)
    x = x * (10 ** (rms_db / 20) / (np.sqrt((x ** 2).mean()) + 1e-9))
    knee = 0.62                                                         # soft limiter: leaves the body alone, rounds the peaks
    a = np.abs(x)
    over = a > knee
    x[over] = np.sign(x[over]) * (knee + (PEAK - knee) * np.tanh((a[over] - knee) / (PEAK - knee)))
    return x


def sheet(x, path, title):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from scipy import signal
    m = np.concatenate([x.mean(1), x.mean(1)[: SR * 6]])               # the wrap is at the dashed line
    f, t, Z = signal.stft(m, SR, nperseg=4096, noverlap=3072)
    fig, ax = plt.subplots(2, 1, figsize=(15, 6), gridspec_kw=dict(height_ratios=[3, 1]))
    ax[0].pcolormesh(t, f, 20 * np.log10(np.abs(Z) + 1e-7), vmin=-95, vmax=-15, shading="auto", cmap="magma")
    ax[0].set_yscale("log"); ax[0].set_ylim(30, 18000); ax[0].set_title(title); ax[0].axvline(len(x) / SR, color="w", ls="--")
    k = SR // 10
    rms = np.sqrt(np.convolve(m ** 2, np.ones(k) / k, mode="same"))
    ax[1].plot(np.arange(len(m)) / SR, 20 * np.log10(rms + 1e-7)); ax[1].set_ylim(-45, 0); ax[1].set_xlim(0, len(m) / SR); ax[1].grid(alpha=.3)
    ax[1].axvline(len(x) / SR, color="k", ls="--")
    fig.tight_layout(); fig.savefig(path, dpi=60); plt.close(fig)


def main():
    src, out = sys.argv[1], sys.argv[2]
    force = dict(a.split("=") for a in sys.argv[3:] if "=" in a)
    only = [a for a in sys.argv[3:] if "=" not in a]
    spec = json.load(open(os.path.join(HERE, "..", "kaggle", "music", "tracks.json"), encoding="utf-8"))
    os.makedirs(os.path.join(out, "wav"), exist_ok=True)
    infos = []
    for tr in spec["tracks"]:
        tid = tr["id"]
        if only and tid not in only:
            continue
        lo, hi = LENGTH.get(tid, (64, 104))
        cands = []
        for take in "abcd":
            p = next((os.path.join(src, f"{tid}_{take}{e}") for e in (".flac", ".mp3", ".wav") if os.path.exists(os.path.join(src, f"{tid}_{take}{e}"))), None)
            if not p or (tid in force and force[tid] != take):
                continue
            x = load(p)
            an = analyse(x, tr["bpm"])
            loop = best_loop(an, lo, hi)
            ratio = an["tempo"] / tr["bpm"]
            off = min(abs(ratio - r) / r for r in (0.5, 1.0, 2.0))
            row = dict(take=take, tempo=round(an["tempo"], 1), tempo_off=round(off, 3), steady=round(an["steady"], 3), silent=round(an["silent"], 3),
                       ending=round(an["end"], 1), duration=round(an["duration"], 1), loop=loop)
            row["rank"] = (loop["sim"] if loop else -1) - 4 * off - 2 * an["silent"] - 0.5 * min(an["steady"], 1)
            cands.append((row, x, an))
            print(f"  {tid}_{take}: tempo {row['tempo']} (asked {tr['bpm']}, off {off:.1%}) beat jitter {row['steady']} silent {row['silent']} body ends {row['ending']}s "
                  f"loop {None if not loop else (round(loop['a'], 2), round(loop['b'], 2), loop['bars'], round(loop['sim'], 3))} rank {row['rank']:.3f}", flush=True)
        cands = [c for c in cands if c[0]["loop"]]
        if not cands:
            print(f"{tid}: no usable take")
            continue
        row, x, an = max(cands, key=lambda c: c[0]["rank"])
        loop = row["loop"]
        fade = float(np.clip(an["period"] * (1 if an["period"] > 0.3 else 2), 0.25, 0.75))
        y = master(render(x, loop["a"], loop["b"], fade), TARGET_RMS.get(tid, -16.0))
        wav = os.path.join(out, "wav", tid + ".wav")
        sf.write(wav, y, SR, subtype="PCM_16")
        mp3 = os.path.join(out, tid + ".mp3")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-codec:a", "libmp3lame", "-b:a", "128k", mp3], check=True)
        sheet(y, os.path.join(out, "wav", tid + ".png"), f"{tid} take {row['take']} - loop of {loop['bars']} bars")
        seam = float(np.abs(y[0] - y[-1]).max())
        info = dict(id=tid, title=tr["title"], take=row["take"], seconds=round(len(y) / SR, 2), bars=loop["bars"], from_s=round(loop["a"], 2), to_s=round(loop["b"], 2),
                    similarity=round(loop["sim"], 3), tempo=row["tempo"], bpm_asked=tr["bpm"], crossfade_s=round(fade, 2), peak=round(float(np.abs(y).max()), 3),
                    rms_db=round(float(20 * np.log10(np.sqrt((y ** 2).mean()))), 1), seam_step=round(seam, 4), kb=os.path.getsize(mp3) // 1024)
        infos.append(info)
        os.remove(wav)
        print(json.dumps(info, ensure_ascii=False), flush=True)
    json.dump(infos, open(os.path.join(out, "info.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
