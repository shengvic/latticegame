"""The LATTICE soundtrack, written as note data and rendered with dsp.py.

Seven original loops: a menu theme, five radio stations and the pursuit cue. They share one
four-bar signature motif ("Khung Cửi": A D C G | A ...) so the score hangs together.
"""
import numpy as np

import dsp
from dsp import SR, Song, db, mtof, n, seq

IR_HALL = dsp.reverb_ir(3.2, 0.45, 0.02, seed=21)
IR_ROOM = dsp.reverb_ir(1.3, 0.55, 0.008, seed=22)
IR_PLATE = dsp.reverb_ir(2.0, 0.7, 0.012, seed=23)


def hz(name_or_midi):
    return float(mtof(n(name_or_midi) if isinstance(name_or_midi, str) else name_or_midi))


def chord(names):
    return [hz(x) for x in names]


def play(S, bus, beat0, notes, synth, gain=1.0, pan=0.0, transpose=0, legato=1.0, vel_jit=0.0, human=0.0):
    """notes: seq() text or [(beat, midi, len)]. synth(freq, dur_seconds, midi) -> mono/stereo."""
    if isinstance(notes, str):
        notes = seq(notes)[0]
    for (t, m, ln) in notes:
        dur = ln * S.spb * legato
        sig = synth(float(mtof(m + transpose)), dur)
        g = gain * (1.0 + vel_jit * S.rng.uniform(-1, 1))
        S.put(bus, beat0 + t, sig, g, pan, dt=S.rng.normal(0, human) if human else 0.0)


def steps(S, bus, bar, idx, sound, gain=1.0, vels=None, pan=0.0, human=0.0):
    for i, st in enumerate(idx):
        v = vels[i % len(vels)] if vels else 1.0
        S.put(bus, bar * S.bpb + st / 4.0, sound, gain * v, pan, dt=abs(S.rng.normal(0, human)) if human else 0.0)


def mixdown(S, levels, rev=None, ir=IR_PLATE, dly=None, duck=None, post=None, duck_bus="kick", duck_release=0.22,
            target=-15.5, air=0.0, glue=True, final=None):
    """levels {bus: dB}; rev {bus: send dB}; dly {bus: (send dB, beats, feedback)}; duck {bus: depth}."""
    ntot = S.n + S.tail
    dry = np.zeros((ntot, 2))
    rin = np.zeros((ntot, 2))
    hit_t = S.hits.get(duck_bus, [])
    curves = {}
    for name, buf in S.buses.items():
        if name not in levels:
            raise KeyError(f"bus without a level: {name}")
        x = buf * db(levels[name])
        if post and name in post:
            x = post[name](x)
        if duck and name in duck:
            d = duck[name]
            if d not in curves:
                curves[d] = dsp.duck_curve(ntot, hit_t, depth=d, release=duck_release)
            x = x * curves[d][:, None]
        dry += x
        if dly and name in dly:
            send, beats, fb = dly[name]
            w = dsp.delay(x, beats * S.spb, fb) * db(send)
            dry += w
            rin += w * 0.5
        if rev and name in rev:
            rin += x * db(rev[name])
    out = dry + dsp.convolve(rin, ir)
    loop = S.fold(out)
    if final:
        loop = final(loop)
    two = dsp.master(np.concatenate([loop, loop]), target_rms_db=target, air_db=air, glue=glue)
    report = {}
    for k, v in S.buses.items():                           # level of each bus while it is actually sounding
        e = np.sqrt(np.mean(v ** 2, axis=1)) * db(levels[k])
        act = e[e > 1e-4]
        report[k] = round(float(20 * np.log10(np.sqrt(np.mean(act ** 2)) + 1e-9)), 1) if len(act) else None
    return two[S.n:], report


MOTIF = ["A4:1.5 D5:.5 C5:1 G4:1 | A4:3 -:1",          # the Loom's signature, one line per chord
         "F4:1.5 A4:.5 G4:1 D4:1 | F4:3 -:1",
         "G4:1.5 Bb4:.5 A4:1 D5:1 | C5:3 -:1",
         "A4:1.5 C5:.5 E5:1 D5:1 | A4:3 -:1"]


# ============================================================================ menu theme
def music_menu():
    S = Song(80, 24, seed=101)
    rng = S.rng
    cyc = [(["D3", "A3", "C4", "E4", "F4"], "D2"), (["Bb2", "F3", "A3", "D4", "F4"], "Bb1"),
           (["G2", "F3", "A3", "Bb3", "D4"], "G1"), (["A2", "E3", "G3", "C4", "E4"], "A1")]
    for c in range(12):                                   # 12 two-bar chords
        names, root = cyc[c % 4]
        b = c * 8
        S.put("pad", b - 0.5, dsp.pad(chord(names), 8.9 * S.spb, cutoff=1500 if c < 4 else 2100, attack=1.3, release=2.2, rng=rng), 1.0)
        S.put("sub", b, dsp.sub(hz(root) * 2, 8.4 * S.spb, drive=1.2, a=0.25, r=0.9), 1.0)
    zither = lambda f, d: dsp.pluck(f, max(d, 1.6), t60=2.6, damp=0.22, bright=0.75, rng=rng)
    call = ["D4:.25 F4:.25 A4:.5 D5:1 -:.5 C5:.25 A4:.25 G4:1 | -:2 A4:.5 C5:.5 D5:1",
            "Bb3:.25 D4:.25 F4:.5 A4:1 -:.5 G4:.25 F4:.25 D4:1 | -:2 F4:.5 G4:.5 A4:1",
            "G3:.25 Bb3:.25 D4:.5 G4:1 -:.5 A4:.25 G4:.25 F4:1 | -:2 D4:.5 F4:.5 G4:1",
            "A3:.25 C4:.25 E4:.5 A4:1 -:.5 G4:.25 E4:.25 D4:1 | -:2 E4:.5 G4:.5 A4:1"]
    for c in range(4):                                    # section 1: zither calls
        play(S, "pluck", c * 8, call[c], zither, 1.0, pan=-0.25 + 0.17 * c, vel_jit=0.15)
    bellv = lambda f, d: dsp.bell(f, max(d, 2.2), bright=0.8)
    for c in range(4):                                    # section 2: the motif on bells
        play(S, "bell", 32 + c * 8, MOTIF[c], bellv, 1.0, pan=0.15)
        play(S, "pluck", 32 + c * 8 + 4, call[c].split("|")[1], zither, 0.7, pan=-0.3, transpose=12)
    arp_ix = [0, 2, 1, 3, 2, 4, 3, 2, 0, 2, 1, 3, 4, 3, 2, 1]
    for c in range(4):                                    # section 3: flowing arpeggio + flute
        tones = [n(x) + 12 for x in cyc[c][0]]
        for bar in range(2):
            for i, ix in enumerate(arp_ix):
                if (c == 3 and bar == 1 and i > 7):
                    break                                  # thin out before the loop point
                v = (1.0 if i % 4 == 0 else 0.6) * rng.uniform(0.8, 1.0)
                S.put("pluck", 64 + c * 8 + bar * 4 + i / 4, zither(float(mtof(tones[ix])), 1.2), 0.62 * v, pan=0.5 * np.sin(i * 0.8))
        play(S, "bell", 64 + c * 8, MOTIF[c], bellv, 0.55, pan=-0.2, transpose=-12)
    flt = lambda f, d: dsp.flute(f, d, rng=rng)
    play(S, "flute", 64, "D5:3 C5:1 | A4:4 | F5:3 D5:1 | C5:2 A4:2 | Bb4:3 D5:1 | F5:2 G5:2 | E5:3 C5:1 | A4:4", flt, 1.0, pan=0.1)
    # the loom: a soft shuttle rhythm and a heartbeat
    tick, tick2 = dsp.rim(0.05, rng) * 0.6, dsp.hat(0.03, 6000, rng, 0.2)
    heart = dsp.kick(0.5, f0=95, f1=38, sweep=0.06, click=0.05, drive=1.1, decay=0.22)
    for bar in range(24):
        acc = [0, 3, 6, 8, 11, 13] if bar % 2 == 0 else [0, 3, 6, 10, 12, 14]
        lvl = 0.5 if bar < 8 else 1.0
        for i in acc:
            S.put("tick", bar * 4 + i / 4, tick if i % 8 == 0 else tick2, lvl * (1.0 if i % 8 == 0 else 0.7), pan=0.6 if (i // 2) % 2 else -0.6)
        if bar >= 8:
            S.put("kick", bar * 4, heart, 1.0)
            S.put("kick", bar * 4 + 0.75, heart, 0.6)
    for b in (7, 15, 23):
        S.put("fx", b * 4 - 4, dsp.noise_sweep(8 * S.spb, 300, 2400, 1.8, rng=rng), 1.0)
    return mixdown(S, dict(pad=-15, sub=-25, pluck=-3, bell=-13, flute=-16, tick=-18, kick=-17, fx=-21),
                   rev=dict(pad=-9, pluck=-7, bell=-5, flute=-6, tick=-10, fx=-6), ir=IR_HALL,
                   dly=dict(pluck=(-10, 0.75, 0.45), bell=(-10, 1.0, 0.4)), duck=dict(pad=0.25, sub=0.2), target=-18.0)


# ============================================================================ radio 1: synthwave
def radio_1():
    S = Song(108, 32, seed=202)
    rng = S.rng
    prog = [(["F3", "A3", "C4", "E4"], "F2"), (["G3", "B3", "D4", "A4"], "G2"), (["A3", "C4", "E4", "G4"], "A2"), (["E3", "G3", "B3", "D4"], "E2")]
    K, SN = dsp.kick(0.34, 150, 46, 0.04, 0.4, 2.0, 0.15), dsp.snare(0.34, 185, 0.95, 0.6, 1100, rng)
    HC, HO = dsp.hat(0.045, 8800, rng), dsp.hat(0.28, 7500, rng, 0.6)
    bass = lambda f, d: dsp.bass_saw(f, d, cutoff=520, env_amt=1900, env_decay=0.09, q=1.5, sub_mix=0.55)
    arp = lambda f, d: dsp.bass_saw(f, max(d, 0.22), cutoff=900, env_amt=5200, env_decay=0.07, q=1.1, sub_mix=0.0, pw=0.4)
    last = {"f": None}
    def lead(f, d):
        y = dsp.lead_synth(f, d, cutoff=5200, glide_from=last["f"], glide=0.035)
        last["f"] = f
        return y
    lead_a = ["C5:1.5 A4:.5 C5:1 D5:1 | E5:2 D5:1 C5:1", "D5:1.5 B4:.5 D5:1 E5:1 | G5:2 E5:1 D5:1",
              "E5:1.5 C5:.5 E5:1 G5:1 | A5:3 G5:.5 E5:.5", "G5:1.5 E5:.5 D5:1 B4:1 | E5:3 -:1"]
    lead_b = ["A5:2 G5:1 E5:1 | C5:3 D5:1", "D5:2 E5:1 G5:1 | B5:3 A5:1", "C6:2 B5:1 A5:1 | E5:3 G5:1", "B5:2 A5:1 G5:1 | E5:4"]
    for sec in range(4):
        for c in range(4):
            names, root = prog[c]
            b0 = sec * 32 + c * 8
            S.put("pad", b0, dsp.pad(chord(names) + [hz(names[0]) / 2], 8.2 * S.spb, cutoff=1300 if sec == 0 else 2600, attack=0.25, release=0.6, voices=7, rng=rng), 1.0)
            r = n(root)
            for bar in range(2):
                line = [r, r, r + 12, r, r, r + 12, r, r + 12] if bar == 0 else [r, r, r + 12, r, r, r + 12, r + 7, r + 12]
                if not (sec == 2 and c < 2):
                    for i, m in enumerate(line):
                        S.put("bass", b0 + bar * 4 + i / 2, bass(float(mtof(m)), 0.46 * S.spb), 1.0 if i % 2 == 0 else 0.85)
                if sec >= 1:
                    tones = [n(x) + 12 for x in names] + [n(names[0]) + 24]
                    for i, ix in enumerate([0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1]):
                        S.put("arp", b0 + bar * 4 + i / 4, arp(float(mtof(tones[ix])), 0.2), 0.8 if i % 4 else 1.0, pan=0.55 * np.sin(i * 1.3 + c))
            if sec in (1, 3):
                play(S, "lead", b0, lead_a[c], lead, 1.0, legato=0.96, transpose=12 if (sec == 3 and c >= 2) else 0)
            elif sec == 2:
                play(S, "lead", b0, lead_b[c], lead, 0.9, legato=0.98)
    for bar in range(32):
        sec = bar // 8
        breakdown = sec == 2 and bar % 8 < 4
        if not breakdown:
            steps(S, "kick", bar, [0, 4, 8, 12], K)
        if not (sec == 0 and bar < 4) and not breakdown:
            steps(S, "snare", bar, [4, 12], SN)
        hs = [2, 6, 10, 14] if sec < 3 else [1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15]
        steps(S, "hat", bar, hs, HC, 1.0, vels=[1.0] if sec < 3 else [0.45, 1.0, 0.45], pan=0.25)
        steps(S, "hat", bar, [0, 4, 8, 12], HC, 0.5, pan=0.25)
        if bar % 2 == 1:
            steps(S, "hat", bar, [14], HO, 0.8, pan=-0.2)
        if bar % 8 == 7:                                   # tom fill into the next section
            for i, f in enumerate((196, 165, 131, 110)):
                S.put("tom", bar * 4 + 3 + i / 4, dsp.tom(f, 0.3), 1.0, pan=-0.5 + i * 0.33)
        if sec == 2 and bar % 8 in (6, 7):                 # snare build out of the breakdown
            for i in range(8):
                S.put("snare", bar * 4 + i / 2, SN, 0.35 + 0.05 * i + (0.2 if bar % 8 == 7 else 0))
    for b in (0, 8, 24):
        S.put("fx", b * 4, dsp.crash(2.4, rng), 1.0)
    S.put("fx", 23 * 4, dsp.noise_sweep(4 * S.spb, 500, 7000, 2.0, rng=rng), 0.8)
    return mixdown(S, dict(kick=-7, snare=-10, hat=-16, tom=-13, bass=-6.5, pad=-15.5, arp=-16.5, lead=-12, fx=-22),
                   rev=dict(snare=-7, pad=-12, arp=-12, lead=-9, tom=-10, fx=-6), ir=IR_PLATE,
                   dly=dict(lead=(-11, 0.75, 0.42), arp=(-14, 0.75, 0.35)), duck=dict(bass=0.5, pad=0.62, arp=0.3), target=-14.5, air=1.0)


# ============================================================================ radio 2: lo-fi
def radio_2():
    S = Song(76, 24, swing=0.36, seed=303)
    rng = S.rng
    prog = [(["Eb3", "G3", "Bb3", "D4", "F4"], "Eb2"), (["C3", "Eb3", "G3", "Bb3", "D4"], "C2"),
            (["Ab2", "C3", "Eb3", "G3", "Bb3"], "Ab1"), (["Bb2", "Ab3", "C4", "Eb4", "F4"], "Bb1")]
    K = dsp.lpf(dsp.kick(0.4, 120, 48, 0.05, 0.15, 1.5, 0.2), 2800.0)
    SN = dsp.lpf(dsp.snare(0.2, 200, 0.7, 0.5, 900, rng), 6000.0) + 0.6 * np.pad(dsp.rim(0.07, rng), (0, int(0.2 * SR) - int(0.07 * SR)))
    HC, HO = dsp.hat(0.04, 7000, rng, 0.3), dsp.hat(0.2, 6500, rng, 0.3)
    bass = lambda f, d: dsp.bass_saw(f, d, cutoff=260, env_amt=500, env_decay=0.12, q=0.9, sub_mix=1.0)
    for bar in range(24):
        names, root = prog[bar % 4]
        b0 = bar * 4
        ns = [n(x) for x in names]
        for j, m in enumerate(ns):                         # rolled chord + a softer push
            S.put("keys", b0, dsp.epiano(float(mtof(m)), 3.7 * S.spb, 0.75), 1.0, pan=-0.3 + 0.15 * j, dt=0.017 * j + abs(rng.normal(0, 0.004)))
        for j, m in enumerate(ns[2:]):
            S.put("keys", b0 + 2.5, dsp.epiano(float(mtof(m)), 1.3 * S.spb, 0.5), 0.8, pan=0.1 * j, dt=0.014 * j)
        r = n(root)
        S.put("bass", b0, bass(float(mtof(r)), 1.4 * S.spb), 1.0)
        S.put("bass", b0 + 2.5, bass(float(mtof(r)), 0.45 * S.spb), 0.8)
        S.put("bass", b0 + 3.0, bass(float(mtof(r + (7 if bar % 2 == 0 else 12))), 0.7 * S.spb), 0.85)
        steps(S, "kick", bar, [0, 7, 10] + ([14] if bar % 4 == 3 else []), K, vels=[1.0, 0.8, 0.9, 0.7], human=0.006)
        steps(S, "snare", bar, [4, 12], SN, human=0.008)
        steps(S, "hat", bar, [0, 2, 4, 6, 8, 10, 12, 14], HC, vels=[0.6, 1.0], pan=0.3, human=0.005)
        steps(S, "hat", bar, [3, 11, 15], HC, 0.35, pan=0.3, human=0.005)
        if bar % 4 == 3:
            steps(S, "hat", bar, [14], HO, 0.7, pan=0.3)
    zither = lambda f, d: dsp.pluck(f, max(d, 1.4), t60=2.0, damp=0.3, bright=0.6, rng=rng)
    flt = lambda f, d: dsp.flute(f, d, breath=0.2, rng=rng)
    A = "Bb4:.75 C5:.25 Bb4:.5 G4:.5 F4:1 Eb4:1 | G4:1.5 F4:.5 Eb4:1 C4:1 | Eb4:.75 F4:.25 G4:1 Bb4:1 C5:1 | Bb4:3 -:1"
    A2 = "Eb5:.75 C5:.25 Bb4:.5 G4:.5 Bb4:1 C5:1 | D5:1.5 C5:.5 Bb4:1 G4:1 | F4:.75 G4:.25 Bb4:1 C5:1 Eb5:1 | F5:1 Eb5:2 -:1"
    B = "G5:2 F5:1 Eb5:1 | C5:1.5 Eb5:.5 F5:2 | Eb5:1 C5:1 Bb4:2 | C5:3 -:1"
    C = "Bb5:1.5 G5:.5 F5:2 | G5:1 Eb5:1 C5:2 | F5:1.5 Eb5:.5 C5:1 Bb4:1 | Eb5:3 -:1"
    play(S, "pluck", 16, A, zither, 1.0, pan=0.2, vel_jit=0.12, human=0.006)
    play(S, "flute", 32, B, flt, 1.0, pan=-0.15)
    play(S, "pluck", 48, A2, zither, 1.0, pan=0.2, vel_jit=0.12, human=0.006)
    play(S, "flute", 64, C, flt, 1.0, pan=-0.15)
    play(S, "pluck", 66, "-:2 G4:.5 Bb4:.5 C5:1 | -:6 Eb4:.5 G4:.5 Bb4:1 | -:4", zither, 0.7, pan=0.35)
    play(S, "keys", 80, "G5:.5 Bb5:.5 C6:1 -:2 | F5:.5 G5:.5 Bb5:1 -:2 | Eb5:.5 F5:.5 G5:1 Bb5:1 C6:1 | Bb5:2 -:2",
         lambda f, d: dsp.epiano(f, max(d, 0.9), 0.9), 0.55, pan=0.25, human=0.006)
    # vinyl: hiss + crackle
    ntot = S.n + S.tail
    hiss = dsp.bpf(rng.standard_normal(ntot), 5200.0, 0.5) * 0.25
    pops = np.zeros(ntot)
    idx = rng.integers(0, ntot, int(ntot / SR * 9))
    pops[idx] = rng.uniform(-1, 1, len(idx)) * rng.uniform(0.2, 1.0, len(idx)) ** 3
    pops = dsp.bpf(pops, 2600.0, 0.6) * 6.0
    S.bus("vinyl")[:] += np.stack([hiss + pops, np.roll(hiss, 311) + np.roll(pops, 17) * 0.8], 1)
    def tape(x):                                           # gentle wow + rolled-off top
        nn = len(x)
        t = np.arange(nn, dtype=np.float64)
        warp = t + 0.0011 * SR * np.sin(dsp.TAU * 0.5 * S.bars * t / nn * 2) + 0.0004 * SR * np.sin(dsp.TAU * 9 * S.bars * t / nn)
        y = np.stack([np.interp(warp, t, x[:, c], period=nn) for c in range(2)], 1)
        return dsp.lpf(dsp.saturate(y * 1.3, 1.4), 6200.0, 0.6)
    return mixdown(S, dict(kick=-8, snare=-8, hat=-18, bass=-9.5, keys=-15, pluck=-1, flute=-16, vinyl=-24),
                   rev=dict(keys=-12, pluck=-9, flute=-7, snare=-14), ir=IR_ROOM,
                   dly=dict(pluck=(-13, 0.75, 0.35), flute=(-14, 1.0, 0.3)), duck=dict(keys=0.3, bass=0.25, vinyl=0.15),
                   duck_release=0.3, target=-17.0, final=tape)


# ============================================================================ radio 3: vina-house style
def radio_3():
    S = Song(140, 40, seed=404)
    rng = S.rng
    prog = [(["F#3", "A3", "C#4"], "F#2"), (["D3", "F#3", "A3"], "D2"), (["E3", "G#3", "B3"], "E2"), (["C#3", "E3", "G#3"], "C#2")]
    K = dsp.kick(0.3, 190, 50, 0.03, 0.55, 2.6, 0.13)
    CL, HC, HO = dsp.clap(0.24, rng), dsp.hat(0.035, 9000, rng), dsp.hat(0.16, 8000, rng, 0.65)
    SN = dsp.snare(0.14, 210, 0.9, 0.4, 1500, rng)
    bass = lambda f, d: dsp.bass_saw(f, d, cutoff=420, env_amt=3200, env_decay=0.06, q=2.0, sub_mix=0.6)
    donk = lambda f, d: dsp.fm(f, 0.16, ratio=1.5, index=3.2, idx_decay=38.0, amp_decay=17.0)
    lead_raw = lambda f, d: dsp.supersaw(f, int(max(d, 0.12) * SR), voices=7, detune=0.012, rng=rng) * dsp.adsr(int(max(d, 0.12) * SR), 0.004, 0.08, 0.75, 0.03)[:, None]
    A = ["C#5:.5 C#5:.5 E5:.5 C#5:.5 B4:.5 A4:.5 B4:.5 C#5:.5 | F#5:1 E5:.5 C#5:.5 E5:1 -:1",
         "A4:.5 A4:.5 B4:.5 A4:.5 F#4:.5 A4:.5 B4:.5 D5:.5 | C#5:1 B4:.5 A4:.5 B4:1 -:1",
         "B4:.5 B4:.5 C#5:.5 B4:.5 G#4:.5 B4:.5 C#5:.5 E5:.5 | G#5:1 F#5:.5 E5:.5 F#5:1 -:1",
         "E5:.5 E5:.5 G#5:.5 E5:.5 C#5:.5 E5:.5 F#5:.5 G#5:.5 | F#5:1 E5:.5 C#5:.5 C#5:1.5 -:.5"]
    B = ["C#5:3 E5:1 | F#5:4", "A5:3 F#5:1 | E5:4", "B4:3 C#5:1 | E5:4", "G#5:2 F#5:2 | C#5:4"]
    for sec in range(5):
        for c in range(4):
            names, root = prog[c]
            b0 = sec * 32 + c * 8
            r = n(root)
            brk = sec == 2
            for bar in range(2):
                bb = b0 + bar * 4
                barno = sec * 8 + c * 2 + bar
                kick_on = (not brk) or barno >= 22
                if kick_on:
                    steps(S, "kick", barno, [0, 4, 8, 12], K, 0.7 if (brk and barno == 22) else 1.0)
                    for i in range(4):                     # the offbeat bass that pumps against the kick
                        S.put("bass", bb + i + 0.5, bass(float(mtof(r)), 0.42 * S.spb), 1.0)
                        if sec in (1, 3, 4):
                            S.put("donk", bb + i + 0.5, donk(float(mtof(r + 24)), 0.2), 0.8 if i % 2 else 1.0, pan=0.3 if i % 2 else -0.3)
                if not brk:
                    steps(S, "hat", barno, [2, 6, 10, 14], HO, 1.0, pan=0.2)
                    steps(S, "hat", barno, [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15], HC, 0.4, pan=-0.2)
                    if not (sec == 0 and c < 2):
                        steps(S, "clap", barno, [4, 12], CL)
            if sec == 0 and c >= 2:
                play(S, "leadlo", b0, A[c], lead_raw, 1.0, legato=0.85)
            if sec in (1, 3, 4):
                var = A[c]
                if sec == 4 and c == 3:
                    var = "E5:.5 E5:.5 G#5:.5 E5:.5 C#5:.5 E5:.5 F#5:.5 G#5:.5 | A5:.5 G#5:.5 F#5:.5 E5:.5 C#5:1 -:1"
                play(S, "lead", b0, var, lead_raw, 1.0, legato=0.85)
                if sec >= 3:
                    play(S, "lead", b0, var, lead_raw, 0.5, legato=0.85, transpose=12)
            if brk:
                S.put("pad", b0, dsp.pad(chord(names) + [hz(names[0]) * 2], 8.1 * S.spb, cutoff=2400, attack=0.4, release=0.8, voices=7, rng=rng), 1.0)
                last = {"f": None}
                def gl(f, d):
                    y = dsp.lead_synth(f, d, cutoff=4800, glide_from=last["f"], glide=0.06, vib_depth=0.009)
                    last["f"] = f
                    return y
                play(S, "solo", b0, B[c], gl, 1.0, legato=0.97)
    # snare roll through bars 20-23: eighths, sixteenths, then thirty-seconds
    roll_t = ([80 + i * 0.5 for i in range(16)] + [88 + i * 0.25 for i in range(16)]
              + [92 + i * 0.25 for i in range(8)] + [94 + i * 0.125 for i in range(16)])
    for j, t in enumerate(roll_t):
        S.put("roll", t, SN, 0.35 + 0.65 * j / len(roll_t))
    S.put("fx", 20 * 4, dsp.noise_sweep(16 * S.spb, 300, 9000, 2.2, rng=rng), 1.0)
    for b in (0, 8, 24, 32):
        S.put("fx", b * 4, dsp.crash(2.0, rng), 0.9)
    S.put("fx", 39 * 4, dsp.noise_sweep(4 * S.spb, 600, 8000, 2.0, rng=rng), 0.7)
    post = dict(leadlo=lambda x: dsp.lpf(x, 900.0, 1.2))
    return mixdown(S, dict(kick=-6.5, bass=-5, donk=-14, hat=-15, clap=-7, lead=-8.5, leadlo=-11, pad=-11, solo=-12, roll=-11, fx=-21),
                   rev=dict(clap=-9, lead=-11, leadlo=-8, pad=-10, solo=-8, roll=-10, fx=-6), ir=IR_PLATE, post=post,
                   dly=dict(lead=(-13, 0.75, 0.38), solo=(-11, 0.75, 0.45)), duck=dict(bass=0.35, lead=0.4, pad=0.5, donk=0.2, hat=0.2),
                   duck_release=0.18, target=-13.5, air=1.5)


# ============================================================================ radio 4: drum & bass
def radio_4():
    S = Song(172, 48, seed=505)
    rng = S.rng
    prog = [(["E3", "G3", "B3", "D4", "F#4"], "E2"), (["C3", "E3", "G3", "B3"], "C2"), (["A2", "C3", "E3", "G3", "B3"], "A1"), (["B2", "D3", "F#3", "A3"], "B1")]
    K = dsp.kick(0.26, 170, 52, 0.028, 0.5, 2.2, 0.11)
    SN = dsp.snare(0.2, 220, 0.9, 0.7, 1300, rng) + 0.35 * dsp.clap(0.2, rng)
    GH = dsp.snare(0.09, 240, 0.5, 0.3, 2200, rng)
    HC, HO = dsp.hat(0.03, 9500, rng), dsp.hat(0.12, 8500, rng, 0.6)
    zither = lambda f, d: dsp.pluck(f, 1.0, t60=1.6, damp=0.2, bright=0.8, rng=rng)
    bellv = lambda f, d: dsp.bell(f, max(d, 1.8), bright=0.9)
    full = {1, 2, 4, 5}
    for sec in range(6):
        for c in range(4):
            names, root = prog[c]
            b0 = sec * 32 + c * 8
            S.put("pad", b0, dsp.pad([f * 2 for f in chord(names)], 8.3 * S.spb, cutoff=3200, attack=0.5, release=0.9, voices=5, rng=rng), 1.0)
            tones = [n(x) + 12 for x in names] + [n(names[0]) + 24]
            for i in range(16):                            # eighth-note zither arpeggio
                ix = [0, 2, 1, 3, 2, 4, 3, 1][i % 8] % len(tones)
                if sec in (0, 3) or i % 2 == 0 or sec == 5:
                    S.put("arp", b0 + i / 2, zither(float(mtof(tones[ix])), 1.0), 0.9 if i % 4 == 0 else 0.6, pan=0.6 * np.sin(i * 1.1))
            f0 = hz(root)
            if sec in full:
                nb = int(8 * S.spb * SR)
                t = np.arange(nb) / SR
                cut = 260 + 520 * (0.5 + 0.5 * np.sin(dsp.TAU * t / (2 * S.spb) + c)) + (900 * (t / t[-1]) ** 3 if c == 3 else 0)
                gate = np.ones(nb)
                for (a, b) in ((2.5, 2.75), (3.5, 4.0), (5.5, 5.75), (7.0, 7.25)):   # rhythmic gaps
                    gate[int(a * S.spb * SR):int(b * S.spb * SR)] = 0.0
                gate = np.convolve(gate, np.ones(220) / 220, mode="same")
                S.put("bass", b0, dsp.reese(f0, 8 * S.spb, cut) * gate, 1.0)
                S.put("bass", b0 + 2.75, dsp.reese(f0 * 2, 0.24 * S.spb, 1400.0), 0.7)
                S.put("bass", b0 + 5.5, dsp.reese(f0 * 1.5, 0.24 * S.spb, 1200.0), 0.6)
            else:
                S.put("subb", b0, dsp.sub(f0, 7.8 * S.spb, 1.3, a=0.05, r=0.3), 1.0)
    for bar in range(48):
        sec = bar // 8
        if sec in full:
            var = bar % 8 == 7
            steps(S, "kick", bar, [0, 3, 10] if var else [0, 10], K, vels=[1.0, 0.75, 0.95])
            steps(S, "snare", bar, [4, 7, 12, 14] if var else [4, 12], SN, vels=[1.0, 0.6, 1.0, 0.8] if var else [1.0])
            steps(S, "ghost", bar, [7, 15] if not var else [9, 15], GH, 0.6)
            steps(S, "hat", bar, [0, 2, 4, 6, 8, 10, 12, 14], HC, vels=[0.7, 1.0], pan=0.25)
            steps(S, "hat", bar, [3, 5, 9, 13], HC, 0.4, pan=-0.3)
            if bar % 2 == 1:
                steps(S, "hat", bar, [6], HO, 0.7, pan=0.25)
        else:
            steps(S, "hat", bar, [0, 4, 8, 12], HC, 0.5, pan=0.25)
            steps(S, "hat", bar, [2, 6, 10, 14], HC, 0.9, pan=-0.25)
            if bar % 8 >= 6:                               # build back into the drop
                for i in range(8 if bar % 8 == 6 else 16):
                    S.put("snare", bar * 4 + i * (0.5 if bar % 8 == 6 else 0.25), GH, 0.3 + 0.045 * i)
    m1 = ["B4:3 E5:1 D5:2 A4:2 | B4:6 -:2", "G4:3 B4:1 A4:2 E4:2 | F#4:6 -:2"]
    m2 = ["A4:3 C5:1 B4:2 E5:2 | D5:6 -:2", "B4:3 D5:1 F#5:2 E5:2 | B4:6 -:2"]
    for k, line in enumerate(m1):
        play(S, "bell", 2 * 32 + k * 16, line, bellv, 1.0, pan=0.1, transpose=12)
    for k, line in enumerate(m2):
        play(S, "bell", 5 * 32 + k * 16, line, bellv, 1.0, pan=-0.1, transpose=12)
    for b in (8, 16, 32, 40):
        S.put("fx", b * 4, dsp.crash(1.8, rng), 1.0)
    for b in (7, 31, 47):
        S.put("fx", b * 4 - 4, dsp.noise_sweep(8 * S.spb, 400, 9000, 2.0, rng=rng), 0.9)
    return mixdown(S, dict(kick=-7, snare=-8, ghost=-13, hat=-15, bass=-13.5, subb=-18.5, pad=-14, arp=-4, bell=-13, fx=-22),
                   rev=dict(snare=-11, pad=-8, arp=-8, bell=-5, fx=-6, ghost=-10), ir=IR_HALL,
                   dly=dict(arp=(-10, 0.75, 0.42), bell=(-9, 1.5, 0.4)), duck=dict(bass=0.3, pad=0.3), duck_release=0.12,
                   target=-14.0, air=1.5)


# ============================================================================ radio 5: ambient
def radio_5():
    S = Song(88, 24, seed=606)
    rng = S.rng
    prog = [(["F3", "A3", "C4", "E4", "G4"], "F2"), (["E3", "G3", "C4", "D4", "B4"], "C2"), (["A2", "E3", "G3", "B3", "C4"], "A1"), (["G2", "D3", "A3", "B3", "D4"], "G1")]
    for c in range(12):
        names, root = prog[c % 4]
        b = c * 8
        S.put("pad", b - 0.75, dsp.pad(chord(names), 9.2 * S.spb, cutoff=1700, attack=1.6, release=2.4, voices=7, detune=0.007, rng=rng, lfo=0.09), 1.0)
        S.put("sub", b, dsp.sub(hz(root) * 2, 7.7 * S.spb, 1.1, a=0.12, r=0.6), 1.0)
    penta = [n(x) for x in ("C5", "D5", "E5", "G5", "A5", "C6", "D6", "E6")]
    for i in range(24 * 8):                                # glassy bells scattered over the pentatonic
        if rng.random() < (0.2 if i < 64 else 0.3) and not (i % 8 == 0):
            m = int(rng.choice(penta))
            S.put("bell", i / 2, dsp.bell(float(mtof(m)), 2.6, bright=rng.uniform(0.4, 0.8)), rng.uniform(0.45, 1.0), pan=rng.uniform(-0.7, 0.7))
    flt = lambda f, d: dsp.flute(f, d, breath=0.2, vib_depth=0.007, rng=rng)
    play(S, "flute", 32, "E5:3 D5:1 | C5:2 A4:2 | G4:3 A4:1 | C5:4 | E5:2 G5:2 | A5:3 G5:1 | E5:2 D5:2 | D5:4", flt, 1.0, pan=-0.1, legato=0.97)
    zither = lambda f, d: dsp.pluck(f, max(d, 2.0), t60=3.0, damp=0.2, bright=0.7, rng=rng)
    play(S, "pluck", 64, "A4:1 C5:1 D5:2 | E5:3 -:1 | G5:1 E5:1 D5:2 | C5:3 -:1 | A4:1 C5:1 E5:2 | D5:3 -:1 | B4:1 D5:1 G5:2 | E5:2 D5:2", zither, 1.0, pan=0.2, vel_jit=0.1)
    K = dsp.kick(0.45, 100, 42, 0.05, 0.08, 1.2, 0.2)
    RM, SH = dsp.rim(0.06, rng), dsp.shaker(0.07, rng)
    for bar in range(8, 24):
        steps(S, "kick", bar, [0, 10], K, vels=[1.0, 0.7])
        steps(S, "rim", bar, [8], RM, pan=0.3)
        steps(S, "shaker", bar, [0, 2, 4, 6, 8, 10, 12, 14], SH, vels=[0.5, 1.0], pan=-0.35)
    for b in range(0, 24, 4):                              # slow "water" swells
        d = 16 * S.spb
        up = dsp.noise_sweep(d / 2, 280, 1500, 1.2, True, rng)
        dn = dsp.noise_sweep(d / 2, 1500, 280, 1.2, False, rng)
        S.put("water", b * 4, np.concatenate([up, dn]), 1.0, pan=-0.4 if (b // 4) % 2 else 0.4)
    return mixdown(S, dict(pad=-14.5, sub=-25, bell=-13, flute=-16, pluck=-1, kick=-16, rim=-23, shaker=-27, water=-22),
                   rev=dict(pad=-8, bell=-3, flute=-5, pluck=-6, rim=-8, water=-6, shaker=-12), ir=IR_HALL,
                   dly=dict(bell=(-8, 1.5, 0.5), pluck=(-11, 0.75, 0.4), flute=(-14, 1.0, 0.3)), duck=dict(pad=0.2, sub=0.15), target=-18.5)


# ============================================================================ pursuit cue
def music_chase():
    S = Song(152, 32, seed=707)
    rng = S.rng
    K = dsp.kick(0.28, 180, 50, 0.03, 0.6, 2.6, 0.12)
    SN = dsp.snare(0.22, 200, 1.0, 0.65, 1200, rng)
    HC, HO = dsp.hat(0.03, 9000, rng), dsp.hat(0.14, 8000, rng, 0.6)
    bass = lambda f, d: dsp.bass_saw(f, d, cutoff=380, env_amt=2600, env_decay=0.05, q=2.2, sub_mix=0.55, pw=0.35)
    vel = [1, .55, .75, .55, .9, .55, .75, .65, 1, .55, .75, .55, .9, .65, .85, .75]
    CH = {"Dm": ["D4", "F4", "A4", "D5"], "Eb": ["Eb4", "G4", "Bb4", "Eb5"], "Gm": ["G3", "Bb3", "D4", "G4"], "Cm": ["C4", "Eb4", "G4", "C5"]}
    ROOT = {"Dm": n("D2"), "Eb": n("Eb2"), "Gm": n("G2"), "Cm": n("C2")}
    def harmony(bar):                                      # chord for each half bar
        k = bar % 8
        if k in (6,):
            return ["Gm", "Gm"]
        if k == 7:
            return ["Cm", "Eb"]
        return ["Dm", "Dm"] if k % 2 == 0 else ["Dm", "Eb"]
    for bar in range(32):
        sec = bar // 8
        hh = harmony(bar)
        for i in range(16):
            ch = hh[i // 8]
            m = ROOT[ch] + (12 if i in (6, 14) else 0)
            S.put("bass", bar * 4 + i / 4, bass(float(mtof(m)), 0.2 * S.spb), vel[i])
        stab_at = [0, 6, 12] if bar % 2 == 0 else [0, 6, 8, 12, 14]
        for st in stab_at:
            ch = hh[st // 8]
            S.put("stab", bar * 4 + st / 4, dsp.stab(chord(CH[ch]), 0.2 if st % 4 else 0.3, 5600, rng), 1.0 if st == 0 else 0.8)
        steps(S, "kick", bar, [0, 4, 8, 12] + ([14] if bar % 2 == 1 else []), K, vels=[1, 1, 1, 1, 0.8])
        if not (bar % 8 == 7):
            steps(S, "snare", bar, [4, 12], SN)
        steps(S, "hat", bar, list(range(16)), HC, vels=[0.5, 0.35, 1.0, 0.35], pan=0.2)
        if bar % 2 == 1:
            steps(S, "hat", bar, [10], HO, 0.8, pan=-0.2)
        if bar % 8 == 7:                                   # roll + toms into the next section
            for i in range(8):
                S.put("snare", bar * 4 + i / 4, SN, 0.4 + 0.05 * i)
            for i in range(16):
                S.put("snare", bar * 4 + 2 + i / 8, SN, 0.5 + 0.03 * i)
            for i, f in enumerate((147, 131, 110, 98)):
                S.put("tom", bar * 4 + 3 + i / 4, dsp.tom(f, 0.25), 1.0, pan=-0.5 + 0.33 * i)
        if bar % 8 == 0:
            S.put("fx", bar * 4, dsp.crash(2.0, rng), 1.0)
        if sec == 2:                                       # alarm arpeggio
            tones = [n(x) + 12 for x in CH[hh[0]]]
            for i in range(16):
                S.put("arp", bar * 4 + i / 4, dsp.fm(float(mtof(tones[[0, 1, 2, 3, 2, 1][i % 6]])), 0.14, 2.0, 2.2, 30.0, 14.0), 0.9 if i % 4 == 0 else 0.6, pan=0.7 * np.sin(i * 0.9))
    last = {"f": None}
    def siren(f, d):
        y = dsp.lead_synth(f, d, cutoff=5200, pw=0.25, glide_from=last["f"], glide=0.05, vib_depth=0.01)
        last["f"] = f
        return y
    call = "A4:1.5 D5:.5 C5:1 G4:1 | A4:3 -:1 | A4:1.5 D5:.5 Eb5:1 D5:1 | C5:1 Bb4:1 A4:2"
    answer = "D5:1.5 F5:.5 Eb5:1 C5:1 | D5:3 -:1 | G5:1 F5:1 Eb5:1 D5:1 | C5:.5 D5:.5 Eb5:1 D5:2"
    play(S, "lead", 32, call, siren, 1.0, legato=0.96)
    play(S, "lead", 48, answer, siren, 1.0, legato=0.96)
    play(S, "lead", 96, call, siren, 1.0, legato=0.96, transpose=12)
    play(S, "lead", 96, call, siren, 0.5, legato=0.96)
    play(S, "lead", 112, answer, siren, 1.0, legato=0.96, transpose=12)
    for b in (7, 15, 23, 31):
        S.put("fx", b * 4, dsp.noise_sweep(4 * S.spb, 500, 9000, 2.2, rng=rng), 0.9)
    return mixdown(S, dict(kick=-6.5, snare=-10, hat=-14, tom=-12, bass=-1.5, stab=-4.5, lead=-11, arp=-14, fx=-21),
                   rev=dict(snare=-11, stab=-9, lead=-9, arp=-9, tom=-10, fx=-6), ir=IR_ROOM,
                   dly=dict(lead=(-12, 0.75, 0.4), arp=(-12, 0.75, 0.35)), duck=dict(bass=0.3, stab=0.3, lead=0.2), duck_release=0.14,
                   target=-13.0, air=1.5)


TRACKS = {
    "music_menu": (music_menu, "Khung Cửi", "theme"),
    "radio_1": (radio_1, "Đêm Hải Đăng", "synthwave"),
    "radio_2": (radio_2, "Cà Phê Sữa Đá", "lo-fi"),
    "radio_3": (radio_3, "Bay Phố", "vina-house"),
    "radio_4": (radio_4, "Chỉ Rối", "drum & bass"),
    "radio_5": (radio_5, "Mặt Hồ", "ambient"),
    "music_chase": (music_chase, "Độ Lệch", "pursuit"),
}
