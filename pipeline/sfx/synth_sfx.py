"""Procedural SFX for LATTICE, synthesized with plain DSP (numpy/scipy).

One-shots are written as MP3, seamless loops as 16-bit WAV (MP3 padding breaks gapless loops).
Usage: python synth_sfx.py <out_dir>
Writes <out_dir>/<id>.(mp3|wav) and <out_dir>/sfx_manifest.json (entries for the game manifest).
"""
import json, os, subprocess, sys, tempfile
import numpy as np
import scipy.signal as sg
import soundfile as sf

SR = 44100
rng = np.random.default_rng(20261225)


# ---------- helpers ----------
def n_(d): return int(round(SR * d))
def t_(d): return np.arange(n_(d)) / SR
def white(d): return rng.standard_normal(n_(d))

def colored(d, power):
    """Noise with spectrum ~ 1/f^power (power 1 = pink, 2 = brown)."""
    n = n_(d)
    X = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = f[1]
    y = np.fft.irfft(X / f ** (power / 2), n)
    return y / (np.max(np.abs(y)) + 1e-9)

def pink(d): return colored(d, 1.0)
def brown(d): return colored(d, 2.0)

def _butter(x, fc, kind, order=2):
    fc = np.clip(np.asarray(fc, dtype=float) / (SR / 2), 1e-4, 0.999)
    sos = sg.butter(order, fc, kind, output="sos")
    return sg.sosfilt(sos, x)

def lp(x, fc, order=2): return _butter(x, fc, "low", order)
def hp(x, fc, order=2): return _butter(x, fc, "high", order)
def bp(x, lo, hi, order=2): return _butter(x, [lo, hi], "band", order)

def decay(d, tau): return np.exp(-t_(d) / tau)

def env(n, a=0.002, r=0.02):
    """Linear attack / release window of n samples."""
    e = np.ones(n)
    na, nr = max(1, int(a * SR)), max(1, int(r * SR))
    na, nr = min(na, n), min(nr, n)
    e[:na] *= np.linspace(0, 1, na)
    e[-nr:] *= np.linspace(1, 0, nr)
    return e

def sweep(f0, f1, d, curve="exp"):
    """Phase-continuous sine sweep."""
    tt = t_(d)
    if curve == "exp":
        f = f0 * (f1 / f0) ** (tt / d)
    else:
        f = f0 + (f1 - f0) * tt / d
    return np.sin(2 * np.pi * np.cumsum(f) / SR)

def osc(f, d, shape="sine", phase=0.0):
    ph = 2 * np.pi * f * t_(d) + phase
    if shape == "sine": return np.sin(ph)
    if shape == "square": return np.sign(np.sin(ph))
    if shape == "saw": return 2 * ((ph / (2 * np.pi)) % 1) - 1
    if shape == "tri": return 2 * np.abs(2 * ((ph / (2 * np.pi)) % 1) - 1) - 1
    raise ValueError(shape)

def sat(x, g=2.0): return np.tanh(x * g) / np.tanh(g)

def crush(x, bits=6, hold=4):
    q = 2 ** bits
    y = np.round(x * q) / q
    idx = (np.arange(len(y)) // hold) * hold
    return y[idx]

def place(buf, x, at, gain=1.0):
    i = n_(at)
    j = min(len(buf), i + len(x))
    if j > i: buf[i:j] += gain * x[: j - i]
    return buf

def reverb(x, rt=0.5, wet=0.2, bright=5000, tail=None):
    d = tail if tail is not None else rt * 1.5
    ir = white(d) * decay(d, rt / 6.9 * 3)  # ~-60 dB at rt
    ir = lp(ir, bright)
    ir /= np.sqrt(np.sum(ir ** 2)) + 1e-9
    y = sg.fftconvolve(x, ir)
    out = np.zeros(len(y))
    out[: len(x)] += x
    return out + wet * y

def norm(x, peak=0.89):
    return x / (np.max(np.abs(x)) + 1e-9) * peak

def trim(x, a=0.001, r=0.012):
    return x * env(len(x), a, r)

def seamless(x, xf=0.25):
    """Make a loop by crossfading the tail into the head (equal power)."""
    k = n_(xf)
    body, tail = x[:-k].copy(), x[-k:]
    w = np.linspace(0, 1, k)
    body[:k] = body[:k] * np.sin(w * np.pi / 2) + tail * np.cos(w * np.pi / 2)
    return body

def stereo(l, r=None):
    r = l if r is None else r
    n = min(len(l), len(r))
    return np.stack([l[:n], r[:n]], axis=1)

def ping(f, d, tau, partials=((1, 1.0), (2.76, 0.5), (5.4, 0.25))):
    y = np.zeros(n_(d))
    for m, a in partials:
        y += a * np.sin(2 * np.pi * f * m * t_(d) + rng.uniform(0, 6.28)) * decay(d, tau / m ** 0.5)
    return y

def pluck(f, d, tau=0.18, shape="saw", cutoff=3500):
    y = osc(f, d, shape) * 0.6 + osc(f * 1.005, d, shape) * 0.4
    y = lp(y, cutoff) * decay(d, tau)
    return trim(y, 0.003, 0.02)


# ---------- sounds ----------
def gun(d=0.38, body_tau=0.045, thump=(190, 55), thump_tau=0.05, tail_tau=0.11, zap=(1900, 320), bright=1.0, rv=0.35):
    y = np.zeros(n_(d))
    place(y, hp(white(0.006), 2500) * decay(0.006, 0.002), 0.0, 1.2 * bright)          # crack
    place(y, bp(white(d), 250, 3800) * decay(d, body_tau), 0.0, 1.0)                    # body
    place(y, sweep(thump[0], thump[1], d * 0.6) * decay(d * 0.6, thump_tau), 0.0, 1.1)  # thump
    place(y, lp(white(d), 1600) * decay(d, tail_tau), 0.004, 0.45)                      # tail
    if zap:
        place(y, sweep(zap[0], zap[1], 0.07) * decay(0.07, 0.025), 0.0, 0.28)           # pulse identity
    y = sat(y, 2.2)
    return trim(reverb(y, rt=rv, wet=0.12, bright=4500), 0.0005, 0.03)

def sfx_pistol(): return gun()
def sfx_smg(): return gun(d=0.2, body_tau=0.028, thump=(240, 90), thump_tau=0.03, tail_tau=0.05, zap=(2600, 700), bright=1.2, rv=0.2)
def sfx_shotgun(): return gun(d=0.75, body_tau=0.09, thump=(130, 38), thump_tau=0.11, tail_tau=0.26, zap=None, bright=0.9, rv=0.7)

def click(f_lo=900, f_hi=5000, d=0.02, tau=0.004):
    return bp(white(d), f_lo, f_hi) * decay(d, tau)

def sfx_reload():
    y = np.zeros(n_(0.62))
    place(y, click(1200, 4500, 0.03, 0.006), 0.03, 0.8)
    place(y, bp(white(0.12), 1500, 6000) * env(n_(0.12), 0.04, 0.05), 0.2, 0.25)       # slide
    place(y, click(700, 3800, 0.04, 0.007), 0.43, 1.0)
    place(y, ping(2150, 0.12, 0.03), 0.43, 0.25)
    place(y, click(1500, 6000, 0.02, 0.004), 0.5, 0.6)
    return trim(y)

def sfx_empty(): return trim(np.concatenate([click(1800, 7000, 0.02, 0.003), np.zeros(n_(0.05))]) + 0)

def sfx_punch():
    d = 0.24
    y = np.zeros(n_(d))
    w = white(0.1)
    wh = sg.sosfilt(sg.butter(2, [500 / (SR / 2), 1600 / (SR / 2)], "band", output="sos"), w) * env(n_(0.1), 0.05, 0.04)
    place(y, wh, 0.0, 0.5)
    place(y, sweep(130, 50, 0.14) * decay(0.14, 0.04), 0.08, 1.2)
    place(y, lp(white(0.08), 900) * decay(0.08, 0.02), 0.08, 0.9)
    return trim(sat(y, 1.8))

def sfx_hit():
    d = 0.16
    y = lp(white(d), 1400) * decay(d, 0.025) + 0.8 * sweep(260, 90, d) * decay(d, 0.03)
    y += 0.4 * np.pad(click(2000, 6000, 0.01, 0.002), (0, n_(d) - n_(0.01)))
    return trim(sat(y, 1.5))

def sfx_derez():
    d = 0.95
    y = np.zeros(n_(d))
    notes = [1568, 1318, 1047, 880, 698, 587, 440, 349, 262, 196]
    for i, f in enumerate(notes):
        blip = osc(f, 0.07, "square") * decay(0.07, 0.03)
        place(y, crush(blip, 4, 6), 0.02 + i * 0.062, 0.5 * (1 - i / 14))
    spark = hp(white(d), 3500) * (rng.random(n_(d)) > 0.985) * 6
    spark = lp(spark, 9000) * np.linspace(1, 0.1, n_(d))
    y += 0.5 * spark
    y += 0.35 * sweep(900, 70, d) * np.linspace(0.7, 0, n_(d))
    return trim(norm(reverb(y, rt=0.6, wet=0.22)), 0.002, 0.1)

def sfx_explosion():
    d = 2.4
    y = np.zeros(n_(d))
    place(y, white(0.03) * decay(0.03, 0.008), 0.0, 1.5)
    place(y, sat(sweep(75, 26, 1.6) * decay(1.6, 0.42), 3.0), 0.0, 1.6)
    place(y, lp(brown(d), 240) * decay(d, 0.7), 0.01, 2.2)
    place(y, bp(white(1.2), 200, 2500) * decay(1.2, 0.22), 0.0, 0.9)
    deb = hp(white(1.6), 1800) * (rng.random(n_(1.6)) > 0.992) * 5 * np.linspace(1, 0, n_(1.6))
    place(y, lp(deb, 7000), 0.25, 0.5)
    y = sat(y, 1.6)
    return trim(reverb(y, rt=1.2, wet=0.25, bright=2500), 0.0005, 0.25)

def metal(freqs, d, tau):
    y = np.zeros(n_(d))
    for f in freqs:
        y += np.sin(2 * np.pi * f * t_(d) + rng.uniform(0, 6.28)) * decay(d, tau * rng.uniform(0.5, 1.2)) * rng.uniform(0.4, 1)
    return y

def sfx_crash_light():
    d = 0.45
    y = bp(white(d), 180, 2600) * decay(d, 0.05)
    y += 0.9 * sweep(140, 60, d) * decay(d, 0.05)
    y += 0.25 * metal([410, 730, 1180, 1900], d, 0.06)
    for at in (0.12, 0.2, 0.27):
        place(y, click(800, 4000, 0.02, 0.005), at, 0.3)
    return trim(sat(y, 1.8))

def sfx_crash_heavy():
    d = 1.0
    y = np.zeros(n_(d))
    for at, g in ((0.0, 1.0), (0.05, 0.7), (0.13, 0.5), (0.24, 0.35)):
        place(y, bp(white(0.3), 120, 3200) * decay(0.3, 0.07), at, g)
    place(y, sat(sweep(110, 38, 0.5) * decay(0.5, 0.12), 2.5), 0.0, 1.3)
    place(y, metal([310, 523, 847, 1290, 2110, 2890], 0.8, 0.16), 0.01, 0.35)
    tink = np.zeros(n_(0.6))
    for _ in range(14):
        place(tink, ping(rng.uniform(3000, 8000), 0.08, 0.02), rng.uniform(0, 0.5), rng.uniform(0.1, 0.3))
    place(y, tink, 0.3, 0.5)
    return trim(reverb(sat(y, 1.7), rt=0.5, wet=0.15), 0.0005, 0.1)

def sfx_glass():
    d = 0.9
    y = np.zeros(n_(d))
    place(y, hp(white(0.08), 2500) * decay(0.08, 0.02), 0.0, 1.0)
    for _ in range(45):
        at = rng.exponential(0.16)
        if at < d - 0.1:
            place(y, ping(rng.uniform(2800, 9500), 0.1, rng.uniform(0.01, 0.035)), at, rng.uniform(0.08, 0.35))
    return trim(norm(y), 0.0005, 0.1)

def horn(f1, f2, d, bright):
    y = np.zeros(n_(d))
    for f, a in ((f1, 1.0), (f2, 0.9)):
        for k in range(1, 9):
            y += a / k ** 0.9 * np.sin(2 * np.pi * f * k * t_(d) + 0.3 * k)
    y = bp(sat(y / 4, 2.5), 300, bright)
    return y * env(n_(d), 0.012, 0.05)

def sfx_horn_car(): return horn(415, 520, 0.55, 3800)
def sfx_horn_scooter(): return horn(640, 795, 0.32, 5200)

def sfx_siren():
    d = 2.4  # loop: 2 full hi-lo cycles + crossfade
    tt = t_(d)
    lfo = 0.5 - 0.5 * np.cos(2 * np.pi * tt / 1.05)
    f = 620 + 340 * lfo
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sign(np.sin(ph)) * 0.6 + np.sin(ph) * 0.4 + 0.25 * np.sin(2 * ph)
    y = bp(y, 400, 3600)
    return seamless(y, 0.3)

def sfx_skid():
    d = 1.5
    y = bp(white(d), 1500, 4200) * (0.75 + 0.25 * np.sin(2 * np.pi * 23 * t_(d)))
    vib = 2350 + 90 * np.sin(2 * np.pi * 6.5 * t_(d))
    y = 0.8 * y + 0.35 * np.sin(2 * np.pi * np.cumsum(vib) / SR)
    y += 0.3 * bp(white(d), 500, 1200)
    return seamless(y, 0.3)

def sfx_door():
    d = 0.36
    y = np.zeros(n_(d))
    place(y, sweep(120, 60, 0.18) * decay(0.18, 0.04), 0.0, 1.2)
    place(y, lp(white(0.12), 700) * decay(0.12, 0.03), 0.0, 0.8)
    place(y, click(1500, 5000, 0.02, 0.004), 0.02, 0.4)
    return trim(sat(y, 1.5))

def sfx_pickup():
    y = np.zeros(n_(0.42))
    place(y, ping(880, 0.3, 0.09, ((1, 1), (2, 0.4), (3, 0.2))), 0.0, 0.7)
    place(y, ping(1320, 0.32, 0.11, ((1, 1), (2, 0.4), (3, 0.2))), 0.07, 0.8)
    return trim(y, 0.002, 0.06)

def sfx_cash():
    y = np.zeros(n_(0.6))
    place(y, ping(2637, 0.25, 0.05), 0.0, 0.6)
    place(y, ping(3520, 0.4, 0.09), 0.09, 0.8)
    place(y, click(3000, 9000, 0.03, 0.006), 0.0, 0.3)
    place(y, ping(5274, 0.3, 0.06), 0.12, 0.25)
    return trim(y, 0.001, 0.08)

def sfx_ui_click():
    d = 0.06
    return trim(np.sin(2 * np.pi * 1250 * t_(d)) * decay(d, 0.012) + 0.3 * hp(white(d), 4000) * decay(d, 0.004), 0.001, 0.01)

def sfx_ui_open():
    d = 0.28
    y = bp(white(d), 800, 5000) * env(n_(d), 0.12, 0.1) * 0.25
    place(y, ping(660, 0.16, 0.05, ((1, 1), (2, 0.3))), 0.02, 0.6)
    place(y, ping(990, 0.18, 0.06, ((1, 1), (2, 0.3))), 0.1, 0.6)
    return trim(y)

def motif(notes, step, d, shape="saw", cutoff=3200, tau=0.22, pad=None):
    y = np.zeros(n_(d))
    for i, f in enumerate(notes):
        place(y, pluck(f, 0.5, tau, shape, cutoff), i * step, 0.7)
        place(y, pluck(f * 2, 0.3, tau * 0.5, "sine", 6000), i * step, 0.2)
    if pad:
        p = sum(osc(f, d, "saw", rng.uniform(0, 6)) for f in pad) / len(pad)
        y += 0.22 * lp(p, 1400) * env(n_(d), 0.25, 0.6)
    return trim(reverb(y, rt=0.9, wet=0.25), 0.002, 0.2)

def sfx_mission_start(): return motif([293.66, 440.0, 698.46], 0.13, 1.1, pad=[146.83, 220.0])
def sfx_mission_pass(): return motif([392.0, 493.88, 587.33, 783.99, 987.77], 0.12, 1.8, cutoff=4200, pad=[196.0, 246.94, 293.66])
def sfx_mission_fail(): return motif([440.0, 415.3, 329.63, 233.08], 0.2, 1.6, shape="square", cutoff=1800, tau=0.3, pad=[110.0, 116.54])

def sfx_glitch():
    d = 0.42
    y = np.zeros(n_(d))
    at = 0.0
    while at < d - 0.03:
        seg = rng.uniform(0.012, 0.05)
        kind = rng.integers(0, 3) if at > 0 else 0
        if kind == 0:
            s = crush(osc(rng.choice([220, 440, 880, 1760, 3520]), seg, "square"), 3, int(rng.integers(3, 14)))
        elif kind == 1:
            s = crush(white(seg), 3, int(rng.integers(6, 30)))
        else:
            s = np.zeros(n_(seg))
        if rng.random() < 0.35:  # stutter
            s = np.tile(s[: max(8, len(s) // 3)], 3)[: n_(seg)]
        place(y, s * env(len(s), 0.0005, 0.002), at, rng.uniform(0.4, 1))
        at += seg
    return trim(hp(y, 150))

def sfx_dash():
    d = 0.5
    y = bp(white(d), 600, 6000) * env(n_(d), 0.18, 0.12) ** 2 * 0.6
    z = sweep(300, 2600, 0.24) * env(n_(0.24), 0.18, 0.01)
    place(y, z, 0.0, 0.45)
    place(y, sfx_glitch()[: n_(0.18)], 0.22, 0.5)
    place(y, sweep(2000, 200, 0.2) * decay(0.2, 0.05), 0.24, 0.4)
    return trim(reverb(y, rt=0.4, wet=0.2))

def sfx_overclock_in():
    d = 0.95
    tt = t_(d)
    tone = sweep(820, 110, d) * np.linspace(0.9, 0.5, n_(d))
    sub = np.sin(2 * np.pi * 55 * tt) * np.linspace(0, 0.9, n_(d))
    nz = white(d)
    out = np.zeros(n_(d))
    blk = 1024
    for i in range(0, n_(d), blk):  # closing low-pass sweep
        fc = 9000 * (1 - i / n_(d)) ** 2 + 250
        out[i:i + blk] = lp(nz[max(0, i - blk):i + blk], fc)[-min(blk, n_(d) - i):]
    y = (0.6 * tone + 0.7 * sub + 0.25 * out) * env(n_(d), 0.01, 0.12)
    return trim(reverb(sat(y, 1.4), rt=0.8, wet=0.2), 0.01, 0.15)

def sfx_overclock_out():
    d = 0.75
    y = 0.6 * sweep(110, 900, d) * np.linspace(0.5, 0.9, n_(d)) + 0.3 * bp(white(d), 400, 7000) * np.linspace(0, 1, n_(d)) ** 2
    y *= env(n_(d), 0.02, 0.08)
    place(y, ping(1320, 0.2, 0.05), d - 0.22, 0.4)
    return trim(y)

def sfx_footstep():
    d = 0.13
    y = lp(white(d), 850) * decay(d, 0.018) + 0.35 * hp(white(d), 2500) * decay(d, 0.006) + 0.6 * sweep(150, 70, d) * decay(d, 0.02)
    return trim(y, 0.0005, 0.03)

def sfx_rain_loop():
    d = 4.6
    def chan():
        base = bp(white(d), 900, 9000) * 0.5 + 0.35 * hp(white(d), 5000)
        drops = np.zeros(n_(d))
        for _ in range(520):
            place(drops, click(2000, 9000, 0.008, 0.0015), rng.uniform(0, d - 0.01), rng.uniform(0.1, 0.9))
        low = lp(brown(d), 400) * 0.6
        return seamless(base * (0.85 + 0.15 * lp(white(d), 3) * 20).clip(0.6, 1.2) + drops * 0.8 + low, 0.6)
    return stereo(chan(), chan())

def sfx_city_loop():
    d = 8.8
    def chan():
        hum = lp(brown(d), 260) * 1.6
        murmur = bp(pink(d), 300, 1300) * (0.6 + 0.4 * np.sin(2 * np.pi * 0.21 * t_(d) + rng.uniform(0, 6)))
        cic = bp(white(d), 5200, 7400) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 43 * t_(d)))) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.13 * t_(d) + rng.uniform(0, 6))) * 0.05
        y = hum + 0.55 * murmur + cic
        for _ in range(5):  # far-away scooter horns / engine passes
            at = rng.uniform(0.4, d - 1.4)
            place(y, lp(horn(rng.uniform(560, 760), rng.uniform(700, 900), rng.uniform(0.12, 0.3), 2200), 1600), at, rng.uniform(0.02, 0.06))
        for _ in range(3):
            pd = rng.uniform(1.2, 2.2)
            ps = lp(osc(rng.uniform(70, 110), pd, "saw"), 500) * np.sin(np.pi * t_(pd) / pd) ** 2
            place(y, ps, rng.uniform(0.3, d - pd - 0.3), rng.uniform(0.08, 0.16))
        return seamless(y, 0.8)
    return stereo(chan(), chan())

def engine(f0, d, harm, half, noise_bp, noise_gain, drive):
    tt = t_(d)
    y = np.zeros(n_(d))
    for k in range(1, harm + 1):
        y += (1 / k ** 0.75) * np.sin(2 * np.pi * f0 * k * tt + rng.uniform(0, 6.28))
    for k in range(1, 6, 2):  # half-order harmonics give the uneven "lope"
        y += half * (1 / k ** 0.6) * np.sin(2 * np.pi * f0 * 0.5 * k * tt + rng.uniform(0, 6.28))
    pulse = np.maximum(0, np.sin(2 * np.pi * f0 * tt)) ** 6
    nz = bp(white(d + 0.1), *noise_bp)[n_(0.1):]
    # make the noise layer periodic over the loop so it tiles without a seam
    nz = np.fft.irfft(np.fft.rfft(nz), n_(d))
    y = y / np.max(np.abs(y)) + noise_gain * nz * (0.4 + 0.6 * pulse)
    return sat(y, drive)

def sfx_engine_car_loop():
    return lp(engine(56.0, 1.0, 14, 0.45, (200, 1400), 0.22, 1.8), 4200)

def sfx_engine_scooter_loop():
    y = engine(92.0, 1.0, 18, 0.3, (500, 3200), 0.3, 2.6)
    return bp(y, 110, 5200)

def sfx_trace_up():
    y = np.zeros(n_(0.62))
    for i, f in enumerate((740, 988)):
        b = sat(osc(f, 0.2, "square") * 0.5 + osc(f * 1.5, 0.2, "sine") * 0.3, 2) * env(n_(0.2), 0.004, 0.05)
        place(y, lp(b, 3800), i * 0.24, 0.8)
    place(y, bp(white(0.5), 2000, 7000) * decay(0.5, 0.15), 0.02, 0.12)
    return trim(reverb(y, rt=0.35, wet=0.15))

def sfx_trace_clear():
    y = np.zeros(n_(0.95))
    for i, f in enumerate((1318.5, 987.77, 783.99, 523.25)):
        place(y, ping(f, 0.45, 0.14, ((1, 1), (2, 0.3), (3, 0.1))), i * 0.11, 0.6)
    place(y, bp(white(0.6), 600, 6000) * np.linspace(1, 0, n_(0.6)) ** 2, 0.0, 0.12)
    return trim(reverb(y, rt=0.8, wet=0.25), 0.002, 0.2)


SOUNDS = {
    # id: (fn, peak, loop, game volume)
    "sfx_pistol": (sfx_pistol, 0.84, False, 0.85), "sfx_smg": (sfx_smg, 0.82, False, 0.75), "sfx_shotgun": (sfx_shotgun, 0.86, False, 0.95),
    "sfx_reload": (sfx_reload, 0.7, False, 0.7), "sfx_empty": (sfx_empty, 0.5, False, 0.6), "sfx_punch": (sfx_punch, 0.85, False, 0.8),
    "sfx_hit": (sfx_hit, 0.8, False, 0.7), "sfx_derez": (sfx_derez, 0.8, False, 0.8), "sfx_explosion": (sfx_explosion, 0.97, False, 1.0),
    "sfx_crash_light": (sfx_crash_light, 0.8, False, 0.7), "sfx_crash_heavy": (sfx_crash_heavy, 0.93, False, 0.9), "sfx_glass": (sfx_glass, 0.75, False, 0.7),
    "sfx_horn_car": (sfx_horn_car, 0.8, False, 0.7), "sfx_horn_scooter": (sfx_horn_scooter, 0.75, False, 0.6), "sfx_siren": (sfx_siren, 0.7, True, 0.6),
    "sfx_skid": (sfx_skid, 0.6, True, 0.5), "sfx_door": (sfx_door, 0.8, False, 0.7), "sfx_pickup": (sfx_pickup, 0.7, False, 0.7),
    "sfx_cash": (sfx_cash, 0.7, False, 0.7), "sfx_ui_click": (sfx_ui_click, 0.5, False, 0.6), "sfx_ui_open": (sfx_ui_open, 0.6, False, 0.6),
    "sfx_mission_start": (sfx_mission_start, 0.8, False, 0.8), "sfx_mission_pass": (sfx_mission_pass, 0.85, False, 0.9), "sfx_mission_fail": (sfx_mission_fail, 0.8, False, 0.8),
    "sfx_glitch": (sfx_glitch, 0.7, False, 0.6), "sfx_dash": (sfx_dash, 0.8, False, 0.8), "sfx_overclock_in": (sfx_overclock_in, 0.85, False, 0.8),
    "sfx_overclock_out": (sfx_overclock_out, 0.8, False, 0.8), "sfx_footstep": (sfx_footstep, 0.6, False, 0.35), "sfx_rain_loop": (sfx_rain_loop, 0.6, True, 0.5),
    "sfx_city_loop": (sfx_city_loop, 0.55, True, 0.35), "sfx_engine_car_loop": (sfx_engine_car_loop, 0.7, True, 0.5), "sfx_engine_scooter_loop": (sfx_engine_scooter_loop, 0.7, True, 0.45),
    "sfx_trace_up": (sfx_trace_up, 0.75, False, 0.8), "sfx_trace_clear": (sfx_trace_clear, 0.7, False, 0.8),
}


def main(out_dir):
    os.makedirs(out_dir, exist_ok=True)
    manifest, report = {}, []
    for sid, (fn, peak, loop, vol) in SOUNDS.items():
        x = np.asarray(fn(), dtype=float)
        x = x - np.mean(x, axis=0)
        x = x / (np.max(np.abs(x)) + 1e-9) * peak
        if loop:
            path = os.path.join(out_dir, sid + ".wav")
            y = sg.resample_poly(x, 32000, SR, axis=0)
            y = y / (np.max(np.abs(y)) + 1e-9) * peak
            sf.write(path, y, 32000, subtype="PCM_16")
        else:
            path = os.path.join(out_dir, sid + ".mp3")
            with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
                sf.write(tmp.name, x, SR, subtype="PCM_16")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-codec:a", "libmp3lame", "-q:a", "4", path], check=True)
            os.unlink(tmp.name)
        dur = len(x) / SR
        rms = float(np.sqrt(np.mean(x ** 2)))
        manifest[sid] = {"url": f"assets/audio/sfx/{os.path.basename(path)}", "volume": vol, "loop": loop}
        report.append(f"{sid:26s} {dur:5.2f}s rms {rms:.3f} {os.path.getsize(path) / 1024:7.1f} KB {'loop' if loop else ''}")
    json.dump(manifest, open(os.path.join(out_dir, "sfx_manifest.json"), "w"), indent=1)
    print("\n".join(report))
    print("total KB", sum(os.path.getsize(os.path.join(out_dir, f)) for f in os.listdir(out_dir)) // 1024)


if __name__ == "__main__":
    main(sys.argv[1])
