"""Small numpy/numba synth + mixing toolkit used to sequence the LATTICE soundtrack.

Everything here is plain DSP (oscillators, physical-model plucks, FM, filters, convolution
reverb, bus compression); the tracks themselves are written as note data in tracks.py.
"""
import numpy as np
from numba import njit
from scipy import ndimage, signal

SR = 44100
TAU = 2.0 * np.pi

_NOTE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def n(name):
    """'F#3' / 'Bb2' -> MIDI number (C4 = 60)."""
    p = _NOTE[name[0]]
    i = 1
    while name[i] in "#b":
        p += 1 if name[i] == "#" else -1
        i += 1
    return p + 12 * (int(name[i:]) + 1)


def mtof(m):
    return 440.0 * 2.0 ** ((np.asarray(m, dtype=np.float64) - 69.0) / 12.0)


def db(x):
    return 10.0 ** (x / 20.0)


def seq(text):
    """'A4:1.5 D5:.5 -:1 C5:1' -> [(beat_offset, midi|None, length_beats)]; '|' is ignored."""
    out, t = [], 0.0
    for tok in text.split():
        if tok == "|":
            continue
        name, ln = tok.split(":")
        ln = float(ln)
        if name != "-":
            out.append((t, n(name), ln))
        t += ln
    return out, t


# ----------------------------------------------------------------------------- envelopes
def adsr(nsamp, a=0.005, d=0.1, s=0.7, r=0.1, hold=None):
    """ADSR over nsamp samples; the release starts at `hold` seconds (default nsamp - r)."""
    t = np.arange(nsamp) / SR
    hold = (nsamp / SR - r) if hold is None else hold
    hold = max(hold, 1e-4)
    att = np.clip(t / max(a, 1e-5), 0, 1)
    dec = s + (1 - s) * np.exp(-np.maximum(t - a, 0) / max(d, 1e-5) * 3.0)
    env = att * dec
    rel = np.clip(1.0 - (t - hold) / max(r, 1e-5), 0, 1)
    return env * rel ** 1.5


def fade(x, a=0.002, r=0.01):
    x = np.array(x, dtype=np.float64, copy=True)
    na, nr = min(int(a * SR), len(x) // 2), min(int(r * SR), len(x) // 2)
    if na > 0:
        x[:na] *= (np.linspace(0, 1, na) if x.ndim == 1 else np.linspace(0, 1, na)[:, None])
    if nr > 0:
        x[-nr:] *= (np.linspace(1, 0, nr) if x.ndim == 1 else np.linspace(1, 0, nr)[:, None])
    return x


# ----------------------------------------------------------------------------- oscillators
@njit(cache=True)
def _saw(freq, phase0):
    nn = len(freq)
    y = np.empty(nn)
    t = phase0 % 1.0
    for i in range(nn):
        dt = freq[i] / SR
        v = 2.0 * t - 1.0
        if t < dt:
            x = t / dt
            v -= x + x - x * x - 1.0
        elif t > 1.0 - dt:
            x = (t - 1.0) / dt
            v -= x * x + x + x + 1.0
        y[i] = v
        t += dt
        if t >= 1.0:
            t -= 1.0
    return y


def _freq_arr(freq, nsamp):
    f = np.asarray(freq, dtype=np.float64)
    return np.full(nsamp, float(f)) if f.ndim == 0 else f[:nsamp].astype(np.float64)


def saw(freq, nsamp, phase=0.0):
    return _saw(_freq_arr(freq, nsamp), float(phase))


def square(freq, nsamp, pw=0.5, phase=0.0):
    f = _freq_arr(freq, nsamp)
    return 0.5 * (_saw(f, float(phase)) - _saw(f, float(phase) + pw))


def sine(freq, nsamp, phase=0.0):
    f = _freq_arr(freq, nsamp)
    return np.sin(TAU * (np.cumsum(f) / SR + phase))


def tri(freq, nsamp, phase=0.0):
    f = _freq_arr(freq, nsamp)
    p = (np.cumsum(f) / SR + phase) % 1.0
    return 4.0 * np.abs(p - 0.5) - 1.0


def supersaw(freq, nsamp, voices=7, detune=0.011, spread=0.8, rng=None):
    """Detuned saw stack -> stereo [n,2]."""
    rng = rng or np.random.default_rng(0)
    f = _freq_arr(freq, nsamp)
    out = np.zeros((nsamp, 2))
    for v in range(voices):
        off = (v - (voices - 1) / 2) / max((voices - 1) / 2, 1)
        s = _saw(f * (1.0 + detune * off * (0.75 + 0.5 * rng.random())), rng.random())
        pan = off * spread
        g = 1.0 if v == voices // 2 else 0.75
        out[:, 0] += s * g * np.sqrt(0.5 * (1 - pan))
        out[:, 1] += s * g * np.sqrt(0.5 * (1 + pan))
    return out / np.sqrt(voices)


# ----------------------------------------------------------------------------- filters
@njit(cache=True)
def _svf(x, fc, q, mode):
    y = np.empty_like(x)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / q
    for i in range(len(x)):
        f = fc[i]
        if f > 0.45 * SR:
            f = 0.45 * SR
        g = np.tan(np.pi * f / SR)
        a1 = 1.0 / (1.0 + g * (g + k))
        a2 = g * a1
        a3 = g * a2
        v3 = x[i] - ic2
        v1 = a1 * ic1 + a2 * v3
        v2 = ic2 + a2 * ic1 + a3 * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        if mode == 0:
            y[i] = v2
        elif mode == 1:
            y[i] = v1
        else:
            y[i] = x[i] - k * v1 - v2
    return y


def _filt(x, fc, q, mode):
    x = np.asarray(x, dtype=np.float64)
    fca = _freq_arr(fc, len(x))
    if x.ndim == 2:
        return np.stack([_svf(np.ascontiguousarray(x[:, c]), fca, float(q), mode) for c in range(x.shape[1])], 1)
    return _svf(np.ascontiguousarray(x), fca, float(q), mode)


def lpf(x, fc, q=0.707): return _filt(x, fc, q, 0)
def bpf(x, fc, q=1.0): return _filt(x, fc, q, 1)
def hpf(x, fc, q=0.707): return _filt(x, fc, q, 2)


def shelf_tilt(x, pivot=900.0, low_db=0.0, high_db=0.0):
    """Very small tone control: split at pivot, rescale both halves."""
    lo = lpf(x, pivot)
    return lo * db(low_db) + (x - lo) * db(high_db)


# ----------------------------------------------------------------------------- instruments
@njit(cache=True)
def _ks(period, nsamp, t60, damp, exc):
    L = int(period) + 4
    buf = np.zeros(L)
    for i in range(min(L, len(exc))):
        buf[i] = exc[i]
    y = np.empty(nsamp)
    g = 0.001 ** (period / (SR * t60))
    d = period - damp / (1.0 - damp)          # compensate the loss filter's delay
    if d < 2.0:
        d = 2.0
    lp = 0.0
    wp = 0
    for i in range(nsamp):
        rp = wp - d
        while rp < 0:
            rp += L
        i0 = int(rp)
        fr = rp - i0
        i1 = i0 + 1
        if i1 >= L:
            i1 -= L
        s = buf[i0] * (1.0 - fr) + buf[i1] * fr
        lp = (1.0 - damp) * s + damp * lp
        v = lp * g
        y[i] = s
        buf[wp] = v
        wp += 1
        if wp >= L:
            wp = 0
    return y


def pluck(freq, dur, t60=2.2, damp=0.25, bright=0.6, pos=0.18, rng=None):
    """Karplus-Strong string (zither / guitar-like). bright 0..1, pos = pick position."""
    rng = rng or np.random.default_rng(0)
    nsamp = int(dur * SR)
    period = SR / float(freq)
    L = int(period) + 4
    exc = rng.uniform(-1, 1, L)
    # pick brightness (one-pole) and pick position (comb) shape the burst
    a = 1.0 - bright
    for i in range(1, L):
        exc[i] = (1 - a) * exc[i] + a * exc[i - 1]
    k = max(1, int(period * pos))
    exc = exc - np.roll(exc, k) * 0.9
    exc[int(period):] = 0.0
    exc /= np.max(np.abs(exc)) + 1e-9
    y = _ks(period, nsamp, float(t60), float(damp), exc)
    y *= (float(freq) / 330.0) ** 0.5                # high strings ring thinner: lift them ~3 dB/octave
    return fade(y, 0.0005, min(0.03, dur / 4))


def fm(freq, dur, ratio=1.0, index=2.0, idx_decay=5.0, amp_decay=2.5, attack=0.003, release=0.05):
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    mod = np.sin(TAU * freq * ratio * t) * index * np.exp(-t * idx_decay)
    y = np.sin(TAU * freq * t + mod)
    env = np.clip(t / attack, 0, 1) * np.exp(-t * amp_decay)
    return fade(y * env, 0.0, release)


def epiano(freq, dur, vel=0.8):
    """Rhodes-ish: mellow FM body + a short bright tine."""
    body = fm(freq, dur, ratio=1.0, index=1.1 * vel + 0.25, idx_decay=4.0, amp_decay=0.9)
    tine = fm(freq, dur, ratio=14.0, index=0.55 * vel, idx_decay=28.0, amp_decay=16.0)
    return (body + 0.22 * tine) * (0.55 + 0.45 * vel)


def bell(freq, dur, bright=1.0):
    a = fm(freq, dur, ratio=3.5, index=2.6 * bright, idx_decay=3.0, amp_decay=1.9)
    b = fm(freq * 2.0, dur, ratio=1.41, index=1.2 * bright, idx_decay=6.0, amp_decay=3.2)
    return 0.7 * a + 0.3 * b


def flute(freq, dur, vib=5.3, vib_depth=0.006, breath=0.16, rng=None):
    """Bamboo-flute-like voice: sine-ish tone with a scooped attack, late vibrato and breath."""
    rng = rng or np.random.default_rng(0)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    scoop = 1.0 - 0.028 * np.exp(-t / 0.035)
    vibenv = np.clip((t - 0.18) / 0.35, 0, 1)
    f = freq * scoop * (1.0 + vib_depth * vibenv * np.sin(TAU * vib * t))
    ph = np.cumsum(f) / SR
    y = np.sin(TAU * ph) + 0.32 * np.sin(TAU * 2 * ph + 0.4) + 0.10 * np.sin(TAU * 3 * ph) + 0.05 * np.sin(TAU * 4 * ph)
    noise = bpf(rng.standard_normal(nsamp), np.full(nsamp, min(freq * 2.2, 9000.0)), 1.4)
    env = adsr(nsamp, a=0.055, d=0.25, s=0.82, r=min(0.12, dur / 3))
    chiff = np.exp(-t / 0.03)
    return (y * 0.6 + noise * breath * (0.6 + 1.6 * chiff)) * env


def sub(freq, dur, drive=1.6, a=0.004, r=0.03):
    nsamp = int(dur * SR)
    y = np.tanh(sine(freq, nsamp) * drive) / np.tanh(drive)
    return y * adsr(nsamp, a=a, d=0.2, s=0.9, r=min(r, dur / 3))


def bass_saw(freq, dur, cutoff=900.0, env_amt=2400.0, env_decay=0.12, q=1.6, sub_mix=0.5, pw=None):
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    osc = saw(freq, nsamp) if pw is None else square(freq, nsamp, pw) * 1.4
    osc = osc + 0.5 * saw(freq * 1.005, nsamp, 0.37)
    fc = cutoff + env_amt * np.exp(-t / env_decay)
    y = lpf(osc, fc, q) + sub_mix * sine(freq, nsamp)
    return y * adsr(nsamp, a=0.003, d=0.15, s=0.75, r=min(0.04, dur / 3)) * 0.6


def reese(freq, dur, cutoff, rng=None):
    """Detuned-saw bass with a moving filter; cutoff may be an array."""
    nsamp = int(dur * SR)
    osc = saw(freq * 0.994, nsamp, 0.1) + saw(freq * 1.006, nsamp, 0.6) + 0.6 * saw(freq * 2.003, nsamp, 0.3)
    y = lpf(osc, cutoff, 1.3) * 0.45 + 0.7 * sine(freq, nsamp)
    return np.tanh(y * 1.3) * adsr(nsamp, a=0.008, d=0.2, s=0.9, r=min(0.05, dur / 3))


def lead_synth(freq, dur, vib_depth=0.006, cutoff=4200.0, pw=0.32, glide_from=None, glide=0.05):
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    f = np.full(nsamp, float(freq))
    if glide_from:
        f = freq * (glide_from / freq) ** np.exp(-t / glide)
    f = f * (1.0 + vib_depth * np.clip((t - 0.15) / 0.25, 0, 1) * np.sin(TAU * 5.6 * t))
    y = 0.6 * square(f, nsamp, pw) + 0.5 * saw(f * 1.004, nsamp, 0.2) + 0.25 * saw(f * 0.5, nsamp, 0.5)
    y = lpf(y, cutoff * (0.55 + 0.45 * np.exp(-t / 0.25)), 1.2)
    return y * adsr(nsamp, a=0.008, d=0.2, s=0.8, r=min(0.08, dur / 3))


def pad(freqs, dur, cutoff=1800.0, attack=0.6, release=1.2, voices=5, detune=0.009, rng=None, lfo=0.13):
    """Chord pad -> stereo. freqs = list of Hz."""
    rng = rng or np.random.default_rng(0)
    nsamp = int(dur * SR)
    out = np.zeros((nsamp, 2))
    for f in freqs:
        out += supersaw(f, nsamp, voices=voices, detune=detune, rng=rng)
    out /= np.sqrt(len(freqs))
    t = np.arange(nsamp) / SR
    fc = cutoff * (1.0 + 0.35 * np.sin(TAU * lfo * t + rng.random() * TAU))
    out = lpf(out, fc, 0.8)
    env = np.clip(t / attack, 0, 1) ** 1.3 * np.clip((dur - t) / release, 0, 1) ** 1.3
    return out * env[:, None]


def stab(freqs, dur=0.22, cutoff=5200.0, rng=None):
    rng = rng or np.random.default_rng(0)
    nsamp = int(dur * SR)
    out = np.zeros((nsamp, 2))
    for f in freqs:
        out += supersaw(f, nsamp, voices=5, detune=0.014, rng=rng)
    t = np.arange(nsamp) / SR
    out = lpf(out, cutoff * np.exp(-t / (dur * 0.6)) + 400.0, 1.0)
    return out * (np.exp(-t / (dur * 0.45)) * np.clip(t / 0.002, 0, 1))[:, None] / np.sqrt(len(freqs))


# ----------------------------------------------------------------------------- drums
def kick(dur=0.36, f0=160.0, f1=44.0, sweep=0.042, click=0.35, drive=1.8, decay=0.16, rng=None):
    rng = rng or np.random.default_rng(1)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    f = f1 + (f0 - f1) * np.exp(-t / sweep)
    body = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / decay)
    c = hpf(rng.standard_normal(nsamp), 2500.0) * np.exp(-t / 0.004) * click
    y = np.tanh((body + c) * drive) / np.tanh(drive)
    return fade(y, 0.0003, 0.02)


def snare(dur=0.24, tone=190.0, snap=0.75, body=0.55, lo=1400.0, rng=None):
    rng = rng or np.random.default_rng(2)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    tn = (np.sin(TAU * tone * t * (1 + 0.5 * np.exp(-t / 0.012))) + 0.5 * np.sin(TAU * tone * 1.77 * t)) * np.exp(-t / 0.055) * body
    nz = hpf(rng.standard_normal(nsamp), lo) * np.exp(-t / (dur * 0.33)) * snap
    return fade(np.tanh((tn + nz) * 1.4), 0.0003, 0.02)


def clap(dur=0.26, rng=None):
    rng = rng or np.random.default_rng(3)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    nz = bpf(rng.standard_normal(nsamp), 1500.0, 0.9) + 0.4 * hpf(rng.standard_normal(nsamp), 4000.0)
    env = np.zeros(nsamp)
    for d0 in (0.0, 0.011, 0.023):
        env += np.where(t >= d0, np.exp(-(t - d0) / 0.008), 0.0) * 0.8
    env += np.where(t >= 0.03, np.exp(-(t - 0.03) / 0.07), 0.0)
    return fade(np.tanh(nz * env * 1.6), 0.0003, 0.02)


def hat(dur=0.05, fc=8500.0, rng=None, metal=0.5):
    rng = rng or np.random.default_rng(4)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    nz = rng.standard_normal(nsamp)
    m = np.zeros(nsamp)
    for fr in (3170.0, 4390.0, 5430.0, 6710.0, 8130.0, 9870.0):
        m += np.sign(np.sin(TAU * fr * t))
    y = hpf(nz * (1 - metal) + m / 6.0 * metal * 1.6, fc)
    return fade(y * np.exp(-t / (dur * 0.35)), 0.0002, 0.004)


def rim(dur=0.07, rng=None):
    rng = rng or np.random.default_rng(5)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    y = (np.sin(TAU * 820 * t) + 0.6 * np.sin(TAU * 1730 * t)) * np.exp(-t / 0.012) + 0.4 * hpf(rng.standard_normal(nsamp), 3000.0) * np.exp(-t / 0.004)
    return fade(y, 0.0002, 0.01)


def tom(freq=110.0, dur=0.3):
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    f = freq * (1 + 0.6 * np.exp(-t / 0.03))
    return fade(np.tanh(np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / (dur * 0.33)) * 1.5), 0.0005, 0.02)


def shaker(dur=0.06, rng=None):
    rng = rng or np.random.default_rng(6)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2
    return bpf(rng.standard_normal(nsamp), 6500.0, 1.2) * env


def crash(dur=2.2, rng=None):
    rng = rng or np.random.default_rng(7)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    y = hpf(rng.standard_normal(nsamp), 3800.0) * np.exp(-t / (dur * 0.28))
    return fade(y, 0.001, 0.2)


def noise_sweep(dur, f0, f1, q=2.5, rise=True, rng=None):
    """Riser / faller made of band-passed noise."""
    rng = rng or np.random.default_rng(8)
    nsamp = int(dur * SR)
    t = np.arange(nsamp) / SR
    fc = f0 * (f1 / f0) ** (t / dur)
    y = bpf(rng.standard_normal(nsamp), fc, q)
    env = (t / dur) ** 2 if rise else (1 - t / dur) ** 2
    return fade(y * env, 0.01, 0.01)


# ----------------------------------------------------------------------------- effects
def reverb_ir(t60=2.2, bright=0.5, predelay=0.012, seed=11):
    """Synthetic stereo impulse response: decaying noise whose highs die faster."""
    rng = np.random.default_rng(seed)
    nsamp = int((t60 * 1.15 + predelay) * SR)
    t = np.arange(nsamp) / SR
    ir = np.zeros((nsamp, 2))
    for c in range(2):
        nz = rng.standard_normal(nsamp)
        lo = lpf(nz, 700.0)
        mid = lpf(nz, 3500.0) - lo
        hi = nz - lo - mid
        y = lo * np.exp(-6.9 * t / (t60 * 1.15)) + mid * np.exp(-6.9 * t / t60) + hi * bright * np.exp(-6.9 * t / (t60 * (0.25 + 0.45 * bright)))
        y *= np.clip(t / 0.006, 0, 1)                      # soft onset: no slap
        for _ in range(6):                                 # a few early reflections
            k = int(rng.uniform(0.004, 0.045) * SR)
            y[k] += rng.uniform(-1, 1) * 6.0
        ir[:, c] = y
    pd = int(predelay * SR)
    ir = np.concatenate([np.zeros((pd, 2)), ir])[:nsamp]
    return ir / np.sqrt(np.sum(ir ** 2, axis=0, keepdims=True))


def convolve(x, ir):
    out = np.zeros((len(x) + len(ir) - 1, 2))
    for c in range(2):
        out[:, c] = signal.fftconvolve(x[:, c], ir[:, c])
    return out[:len(x)]


def delay(x, time_s, fb=0.45, taps=7, lp=3500.0, pingpong=True):
    """Feedback delay (wet only) as a finite tap series; x is stereo [n,2]."""
    d = int(time_s * SR)
    out = np.zeros_like(x)
    cur = lpf(x, lp)
    g = 1.0
    for k in range(1, taps + 1):
        g *= fb if k > 1 else 1.0
        if k * d >= len(x):
            break
        src = cur
        if pingpong:
            src = np.stack([cur.mean(1) * (1.0 if k % 2 else 0.25), cur.mean(1) * (0.25 if k % 2 else 1.0)], 1)
        out[k * d:] += src[:len(x) - k * d] * g
    return out


def duck_curve(nsamp, hit_times, depth=0.6, hold=0.02, release=0.22):
    """Sidechain gain curve (1 = untouched) pumping after every hit time (seconds)."""
    g = np.ones(nsamp)
    shape_n = int((hold + release) * SR)
    t = np.arange(shape_n) / SR
    shape = 1.0 - depth * np.where(t < hold, 1.0, np.exp(-(t - hold) / (release * 0.4)))
    for ht in hit_times:
        a = int(ht * SR)
        if a >= nsamp:
            continue
        b = min(a + shape_n, nsamp)
        g[a:b] = np.minimum(g[a:b], shape[:b - a])
    return ndimage.uniform_filter1d(g, 96)


@njit(cache=True)
def _comp_gain(level, thresh, ratio, att, rel):
    g = np.empty(len(level))
    env = 0.0
    ca = np.exp(-1.0 / (att * SR))
    cr = np.exp(-1.0 / (rel * SR))
    for i in range(len(level)):
        l = level[i]
        if l > env:
            env = ca * env + (1 - ca) * l
        else:
            env = cr * env + (1 - cr) * l
        if env > thresh:
            g[i] = (thresh + (env - thresh) / ratio) / env
        else:
            g[i] = 1.0
    return g


def compress(x, thresh_db=-16.0, ratio=2.5, att=0.012, rel=0.16):
    level = np.max(np.abs(x), axis=1) if x.ndim == 2 else np.abs(x)
    g = _comp_gain(level, db(thresh_db), ratio, att, rel)
    return x * (g[:, None] if x.ndim == 2 else g)


def limiter(x, ceiling_db=-1.0, look=0.004):
    c = db(ceiling_db)
    k = int(look * SR) | 1
    pk = ndimage.maximum_filter1d(np.max(np.abs(x), axis=1), k)
    g = np.minimum(1.0, c / np.maximum(pk, 1e-9))
    g = ndimage.uniform_filter1d(ndimage.minimum_filter1d(g, k), k)
    return x * g[:, None]


def saturate(x, drive=1.0):
    return np.tanh(x * drive) / np.tanh(drive)


def widen(x, amount=1.0):
    m = x.mean(1, keepdims=True)
    return m + (x - m) * amount


def _rms(x):
    return float(np.sqrt(np.mean(x ** 2)) + 1e-12)


def master(x, target_rms_db=-15.5, glue=True, hp=28.0, air_db=0.0, drive=1.0):
    x = hpf(x, hp)
    if air_db:
        x = shelf_tilt(x, 5000.0, 0.0, air_db)
    x = x * (db(-18.0) / _rms(x))                  # work at a known level
    if glue:
        x = compress(x, -13.0, 2.0, 0.02, 0.2)
    x = np.tanh(x * drive)                         # soft knee on the loudest peaks
    x = x * (db(target_rms_db) / _rms(x))
    return np.clip(limiter(x, -1.0), -0.985, 0.985)


# ----------------------------------------------------------------------------- arrangement
class Song:
    """A fixed-length loop. Sounds placed near the end spill over and are folded back to the
    start, so the result loops seamlessly (tails included)."""

    def __init__(self, bpm, bars, beats_per_bar=4, swing=0.0, seed=0, tail=9.0):
        self.bpm, self.bars, self.bpb = bpm, bars, beats_per_bar
        self.spb = 60.0 / bpm
        self.swing = swing
        self.n = int(round(bars * beats_per_bar * self.spb * SR))
        self.tail = int(tail * SR)
        self.buses = {}
        self.rng = np.random.default_rng(seed)
        self.hits = {}

    @property
    def beats(self):
        return self.bars * self.bpb

    def time(self, beat):
        """Beat -> seconds, delaying every off 16th by the swing amount."""
        s16 = beat * 4.0
        k = int(round(s16))
        t = beat * self.spb
        if self.swing and abs(s16 - k) < 1e-6 and k % 2 == 1:
            t += self.swing * self.spb / 4.0
        return t

    def bus(self, name):
        if name not in self.buses:
            self.buses[name] = np.zeros((self.n + self.tail, 2))
        return self.buses[name]

    def put(self, bus, beat, sig, gain=1.0, pan=0.0, dt=0.0):
        buf = self.bus(bus)
        a = int(round((self.time(beat % self.beats) + dt) * SR))
        a = max(a, 0)
        sig = np.asarray(sig)
        if sig.ndim == 1:
            sig = np.stack([sig * np.sqrt(0.5 * (1 - pan)) * 1.414, sig * np.sqrt(0.5 * (1 + pan)) * 1.414], 1)
        b = min(a + len(sig), len(buf))
        buf[a:b] += sig[:b - a] * gain
        self.hits.setdefault(bus, []).append(a / SR)

    def fold(self, x):
        y = x[:self.n].copy()
        k = min(self.tail, self.n)
        y[:k] += x[self.n:self.n + k]
        return y

    def bar(self, b, beat=0.0):
        return b * self.bpb + beat
