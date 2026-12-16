"""Thunder City's music, written and played entirely by this script (nothing sampled, nothing to license).
  ~/RocklinData/tools/geo/venv/bin/python scripts/music/compose.py [name…]   → public/city/v1/music/<name>.mp3
Two soft instrumentals for walking (walk1, walk2) and two pop songs for the car radio (drive1, drive2)."""
import os, subprocess, sys
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '../../public/city/v1/music')
rng = np.random.default_rng(7)
NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def midi(n):  # 'F#4' -> 66
    p = NOTE[n[0]] + (1 if '#' in n else -1 if 'b' in n else 0)
    return p + 12 * (int(n[-1]) + 1)


def hz(n): return 440 * 2 ** (((midi(n) if isinstance(n, str) else n) - 69) / 12)
def filt(x, f, kind='lowpass', order=2): return sosfilt(butter(order, f, kind, fs=SR, output='sos'), x, axis=0)


def env(n, a, d, s, r):
    """Attack, decay to s, release over the last r seconds (the note lasts n samples in all)."""
    t = np.arange(n) / SR
    e = np.minimum(1, t / max(a, 1e-4)) * (s + (1 - s) * np.exp(-np.maximum(0, t - a) / max(d, 1e-4)))
    k = min(n, int(r * SR))
    if k > 1: e[-k:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, k))
    return e


_tables = {}
def table(f, shape, cut):
    """One period of a band-limited wave, rolled off above `cut` Hz."""
    key = (round(f, 2), shape, cut)
    if key not in _tables:
        m = int(min(SR * 0.45 / f, 160)); k = np.arange(1, m + 1)
        a = {'saw': 1 / k, 'square': (k % 2) / k, 'tri': (k % 2) / k ** 2 * np.where(k % 4 == 1, 1, -1)}[shape]
        a = a / np.sqrt(1 + (k * f / cut) ** 4)
        ph = np.arange(2048) / 2048 * 2 * np.pi
        _tables[key] = (a[:, None] * np.sin(k[:, None] * ph)).sum(0)
    return _tables[key]


def osc(f, n, shape='saw', cut=8000, bend=None, phase=None):
    """`bend`: the pitch over time as a factor."""
    tb = table(f, shape, cut)
    step = np.full(n, f / SR) if bend is None else f / SR * bend
    p = (np.cumsum(step) + (rng.random() if phase is None else phase)) % 1 * 2048
    i = p.astype(int) % 2048; u = p - np.floor(p)
    return tb[i] * (1 - u) + tb[(i + 1) % 2048] * u


# ---------------------------------------------------------------- instruments: (note, seconds) -> mono or stereo
def felt(note, dur, v=1.0):
    """Soft upright piano: harmonics that die at their own speeds, a muffled hammer."""
    f = hz(note); T = min(dur + 1.1, 7); n = int(T * SR); t = np.arange(n) / SR
    x = np.zeros((n, 2)); B = 0.0004
    for k in range(1, int(min(14, 5200 / f)) + 1):
        fk = k * f * np.sqrt(1 + B * k * k)
        a = v * (0.9 / k ** 1.55) * np.exp(-(k - 1) * f / 2300)
        dec = 0.75 * np.exp(-t * (0.7 + 0.35 * k + f / 900)) + 0.25 * np.exp(-t * (0.22 + 0.12 * k))
        for ch, det in ((0, 0.9997), (1, 1.0003)):
            x[:, ch] += a * dec * np.sin(2 * np.pi * fk * det * t + k * 0.3)
    thump = filt(rng.standard_normal(n), 500) * np.exp(-t * 70) * 0.22 * v
    x += thump[:, None]
    return x * env(n, 0.004, 9, 1, 0.9)[:, None]


def rhodes(note, dur, v=1.0):
    f = hz(note); n = int((dur + 0.5) * SR); t = np.arange(n) / SR
    tine = np.sin(2 * np.pi * f * 14 * t) * np.exp(-t * 9) * 0.10 * v
    body = np.sin(2 * np.pi * f * t + (1.1 * v * np.exp(-t * 2.6) + 0.15) * np.sin(2 * np.pi * f * t) + tine)
    trem = 0.22 * np.sin(2 * np.pi * 4.3 * t)
    a = body * env(n, 0.005, 2.4, 0.25, 0.35) * v * 0.8
    return np.stack([a * (1 + trem), a * (1 - trem)], 1)


def pad(note, dur, v=1.0, cut=1100):
    f = hz(note); n = int((dur + 1.2) * SR); out = np.zeros((n, 2))
    for i, det in enumerate((-9, -5, 0, 4, 8)):
        o = osc(f * 2 ** (det / 1200), n, 'saw', cut); w = (i / 4) * 0.8 + 0.1
        out[:, 0] += o * np.sqrt(1 - w); out[:, 1] += o * np.sqrt(w)
    return out * env(n, 0.7, 9, 1, 1.2)[:, None] * 0.16 * v


def guitar(note, dur, v=1.0, bright=0.5, mute=False):
    """A plucked string (Karplus–Strong, computed a period at a time)."""
    f = hz(note); n = int((dur + (0.05 if mute else 0.9)) * SR); p = SR / f - 0.5; N = int(p)
    burst = rng.uniform(-1, 1, N); burst = filt(np.tile(burst, 3), 900 + 6000 * bright * v)[N:2 * N]
    burst -= np.roll(burst, int(N * 0.18)) * 0.9  # where the string is plucked
    buf = burst / (np.abs(burst).max() + 1e-9); rows = []
    loss = 0.965 if mute else 0.5 ** (1 / (f * (1.6 if f < 250 else 0.9)))
    for _ in range(n // N + 2):
        rows.append(buf)
        buf = loss * (0.5 * buf + 0.5 * np.roll(buf, 1)) if mute or bright > 0.9 else loss * (0.62 * buf + 0.38 * np.roll(buf, 1))
    x = np.concatenate(rows); late = 0.5 if mute or bright > 0.9 else 0.38; pos = np.arange(n) * ((N + late) / (SR / f)); i = np.minimum(pos.astype(int), len(x) - 2); u = pos - i  # exact tuning
    x = x[i] * (1 - u) + x[i + 1] * u
    body = filt(x, [90, 260], 'bandpass', 1) * 0.8
    return (x * 0.6 + body) * env(n, 0.001, 9, 1, 0.04 if mute else 0.25) * v


def vibes(note, dur, v=1.0):
    f = hz(note); n = int((dur + 2.2) * SR); t = np.arange(n) / SR
    x = np.sin(2 * np.pi * f * t) * np.exp(-t * 1.6) + 0.22 * np.sin(2 * np.pi * 4 * f * t) * np.exp(-t * 5) + 0.05 * np.sin(2 * np.pi * 9.8 * f * t) * np.exp(-t * 14)
    trem = 0.18 * np.sin(2 * np.pi * 5.1 * t)
    x *= env(n, 0.003, 9, 1, 0.5) * v * 0.6
    return np.stack([x * (1 + trem), x * (1 - trem)], 1)


def supersaw(note, dur, v=1.0, cut=8500, a=0.006, r=0.12):
    f = hz(note); n = int((dur + r) * SR); out = np.zeros((n, 2))
    open_ = np.exp(-np.arange(n) / SR * 3.2) * 0.6 + 0.4
    for i, det in enumerate((-13, -7, -2, 3, 8, 14)):
        ff = f * 2 ** (det / 1200); ph = rng.random(); w = (i % 2) * 0.7 + 0.15
        o = osc(ff, n, 'saw', cut, phase=ph) * open_ + osc(ff, n, 'saw', 900, phase=ph) * (1 - open_)
        out[:, 0] += o * np.sqrt(1 - w); out[:, 1] += o * np.sqrt(w)
    return out * env(n, a, 1.4, 0.7, r)[:, None] * 0.15 * v


def pluck(note, dur, v=1.0, cut=4200):
    f = hz(note); n = int((dur + 0.25) * SR); t = np.arange(n) / SR; ph = rng.random()
    o = osc(f, n, 'square', cut, phase=ph) * np.exp(-t * 16) + osc(f, n, 'tri', 2500, phase=ph) * np.exp(-t * 6)
    return o * env(n, 0.002, 9, 1, 0.1) * 0.5 * v


def bass(note, dur, v=1.0, cut=700, growl=0.6):
    f = hz(note); n = int((dur + 0.04) * SR); t = np.arange(n) / SR; ph = rng.random()
    o = osc(f, n, 'saw', cut * 3, phase=ph) * np.exp(-t * 12) * growl + osc(f, n, 'saw', cut, phase=ph) * 0.6 + np.sin(2 * np.pi * f * t) * 0.8
    return np.tanh(o * 1.1) * env(n, 0.004, 1.2, 0.8, 0.05) * 0.55 * v


VOWEL = {'a': ((800, 90, 1), (1200, 110, .55), (2700, 160, .25), (3500, 220, .12)), 'o': ((450, 70, 1), (850, 90, .4), (2600, 160, .12), (3400, 220, .07)),
         'e': ((530, 70, 1), (1850, 110, .4), (2500, 160, .28), (3500, 220, .12)), 'u': ((330, 60, 1), (900, 90, .25), (2400, 160, .06), (3300, 220, .03))}
def voice(note, dur, v=1.0, vowel='a', prev=None):
    """A wordless singer: a buzzing voice through the resonances of a mouth, sliding up from the last note."""
    f = hz(note); n = int((dur + 0.10) * SR); t = np.arange(n) / SR
    vib = 1 + 0.0055 * np.sin(2 * np.pi * 5.4 * t) * np.clip((t - 0.18) / 0.25, 0, 1)
    start = hz(prev) / f if prev else 0.965
    slide = 1 + (np.clip(start, 0.8, 1.25) - 1) * np.exp(-t * 38)
    out = np.zeros((n, 2))
    for ch, det in ((0, 1.0035), (1, 0.9965)):
        o = osc(f, n, 'saw', 5000, bend=vib * slide) + osc(f, n, 'saw', 5000, bend=vib * slide * det) * 0.7
        o += filt(rng.standard_normal(n), 3000, 'highpass') * 0.02
        for fr, bw, g in VOWEL[vowel]: out[:, ch] += filt(o, [max(60, fr - bw), fr + bw], 'bandpass', 1) * g
    return out * env(n, 0.025, 1.5, 0.8, 0.09)[:, None] * 0.9 * v


# ---------------------------------------------------------------- drums
def kick(v=1.0, soft=False):
    n = int(0.42 * SR); t = np.arange(n) / SR
    f = 46 + (90 if soft else 130) * np.exp(-t * 34)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * (9 if soft else 7.5))
    if not soft: x += filt(rng.standard_normal(n), 2500, 'highpass') * np.exp(-t * 320) * 0.35
    return np.tanh(x * (1 if soft else 1.7)) * 0.9 * v


def snare(v=1.0):
    n = int(0.3 * SR); t = np.arange(n) / SR
    x = np.sin(2 * np.pi * (185 + 60 * np.exp(-t * 60)) * t) * np.exp(-t * 24) * 0.7 + filt(rng.standard_normal(n), [1400, 9000], 'bandpass', 1) * np.exp(-t * 17) * 0.8
    return np.tanh(x * 1.3) * 0.6 * v


def clap(v=1.0):
    n = int(0.28 * SR); t = np.arange(n) / SR; e = np.exp(-t * 18) * 0.7
    for d in (0, 0.011, 0.023): e += np.where(t >= d, np.exp(-(t - d) * 160), 0)
    return np.stack([filt(rng.standard_normal(n), [900, 5200], 'bandpass', 1) * e for _ in range(2)], 1) * 0.42 * v


def hat(v=1.0, open_=False):
    n = int((0.26 if open_ else 0.06) * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), 7500, 'highpass') * np.exp(-t * (13 if open_ else 75)) * 0.26 * v


def shaker(v=1.0):
    n = int(0.1 * SR); t = np.arange(n) / SR
    return filt(rng.standard_normal(n), [4500, 11000], 'bandpass', 1) * np.minimum(1, t / 0.025) * np.exp(-t * 38) * 0.3 * v


def noise_sweep(dur, up=True, v=1.0):
    n = int(dur * SR); t = np.linspace(0, 1, n); x = rng.standard_normal((n, 2)); lo, hi = filt(x, 1200, 'highpass'), filt(x, 5000, 'highpass')
    k = t if up else 1 - t
    return (lo * (1 - k)[:, None] + hi * k[:, None]) * ((k ** 2.2) if up else np.exp(-t * 5))[:, None] * 0.16 * v


# ---------------------------------------------------------------- mixing desk
class Song:
    def __init__(s, bpm, bars, tail=4.0, swing=0.0):
        s.beat = 60 / bpm; s.n = int((bars * 4 * s.beat + tail) * SR); s.bus = {}; s.kicks = []; s.swing = swing
        s.len = bars * 4 * s.beat + tail

    def put(s, bus, x, beat, gain=1.0, pan=0.0, loose=0.0):
        """Place a sound at a beat; pan -1…1; `loose`: seconds of human timing."""
        if s.swing and abs((beat * 2) % 1) < 1e-6 and int(round(beat * 2)) % 2: beat += s.swing
        i = max(0, int((beat * s.beat + rng.normal(0, 1) * loose) * SR))
        b = s.bus.setdefault(bus, np.zeros((s.n, 2)))
        if x.ndim == 1: x = x[:, None] * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * 1.2
        m = min(len(x), s.n - i)
        if m > 0: b[i:i + m] += x[:m] * gain

    def duck(s, depth=0.6, t=0.22):
        """The pump: everything else dips when the kick hits."""
        g = np.ones(s.n); k = int(t * 1.6 * SR); d = 1 - depth * np.exp(-np.arange(k) / SR / t * 2.4)
        d[:int(0.004 * SR)] = np.linspace(1, d[0], int(0.004 * SR))
        for b in s.kicks:
            i = int(b * s.beat * SR); m = min(k, s.n - i)
            if m > 0: g[i:i + m] = np.minimum(g[i:i + m], d[:m])
        return g[:, None]


def reverb(x, secs, cut=5000, pre=0.02):
    n = int(secs * SR); t = np.arange(n) / SR
    ir = filt(rng.standard_normal((n, 2)), cut) * np.exp(-t * 6.9 / secs)[:, None] * np.minimum(1, t / 0.01)[:, None]
    ir = filt(ir, 180, 'highpass'); ir /= np.sqrt((ir ** 2).sum(0))
    ir = np.concatenate([np.zeros((int(pre * SR), 2)), ir])
    return np.stack([fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)


def echo(x, secs, fb=0.35, n=5):
    out = np.zeros_like(x); d = int(secs * SR); y = x
    for k in range(1, n + 1):
        y = filt(y, 3200)[:, ::-1] * fb
        if d * k < len(x): out[d * k:] += y[:len(x) - d * k]
    return out


def shelf(x, f, gain):
    """More (or less) of everything above f."""
    return x + filt(x, f, 'highpass', 1) * (gain - 1)


def master(s, mix, name, drive, lufs, fade):
    mix = filt(mix, 28, 'highpass'); mix /= np.sqrt((mix ** 2).mean()) / 0.14
    mix = np.tanh(mix * drive) / drive
    n = s.n; f = int(fade * SR); mix[-f:] *= (np.cos(np.linspace(0, np.pi, f)) * 0.5 + 0.5)[:, None]
    mix *= 0.89 / np.abs(mix).max()
    os.makedirs(OUT, exist_ok=True); p = os.path.join(OUT, name + '.mp3')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '2', '-i', '-', '-af', f'loudnorm=I={lufs}:TP=-1.5:LRA=11', '-ar', str(SR), '-b:a', '112k', p],
                   input=mix.astype('<f4').tobytes(), check=True)
    print(name, round(s.len, 1), 's', round(os.path.getsize(p) / 1e6, 2), 'MB')


# ---------------------------------------------------------------- the songs
def walk1():
    """Felt piano, a warm pad and vibraphone: an evening stroll in D."""
    s = Song(69, 34, 5)
    A = [('D2', 'A3 C#4 E4 F#4'), ('B1', 'A3 B3 D4 F#4'), ('G1', 'B3 D4 F#4 A4'), ('A1', 'A3 D4 E4 B4'),
         ('D2', 'A3 C#4 E4 F#4'), ('F#1', 'A3 C#4 E4 A4'), ('G1', 'B3 D4 F#4 A4'), ('A1', 'G3 C#4 E4 A4')]
    B = [('E2', 'G3 B3 D4 F#4'), ('A1', 'G3 C#4 E4 B4'), ('F#1', 'A3 C#4 E4 F#4'), ('B1', 'A3 D4 F#4 A4'),
         ('G1', 'B3 D4 F#4 A4'), ('G1', 'Bb3 D4 E4 G4'), ('D2', 'A3 D4 F#4 A4'), ('A1', 'A3 D4 E4 G4')]
    plan = A + A + B + A + [('D2', 'A3 C#4 E4 F#4'), ('D2', 'A3 D4 F#4 A4')]
    for bar, (lo, ch) in enumerate(plan):
        b = bar * 4; notes = ch.split(); full = bar >= 8; low = midi(lo)
        s.put('piano', felt(low + 12, 3.6 * s.beat, 0.55), b, loose=0.006)
        s.put('bass', np.sin(2 * np.pi * hz(low + 12) * np.arange(int(3.7 * s.beat * SR)) / SR) * env(int(3.7 * s.beat * SR), 0.05, 2, 0.5, 0.4) * 0.3, b)
        # broken chord, a different way round in the second half
        order = [0, 1, 2, 3, 2, 1, 2, 3] if bar % 2 == 0 else [0, 2, 1, 3, 2, 3, 1, 2]
        for k, o in enumerate(order):
            if bar >= 32 and k > 3: break
            s.put('piano', felt(midi(notes[o]), 1.4 * s.beat, (0.34 if k % 2 else 0.42) * rng.uniform(0.85, 1.1)), b + k * 0.5, loose=0.009)
        if bar >= 4:
            for x in notes: s.put('pad', pad(midi(x), 4 * s.beat, 0.42 if full else 0.3, 950), b)
    M = {8: [(0, 'A5', 1.5), (1.5, 'F#5', .5), (2, 'E5', 2)], 9: [(0, 'D5', 1), (1, 'F#5', 2.5)], 10: [(0.5, 'B5', 1), (1.5, 'A5', 1), (2.5, 'F#5', 1.5)], 11: [(0, 'E5', 3)],
         12: [(0, 'A5', 1.5), (1.5, 'C#6', .5), (2, 'E5', 2)], 13: [(0.5, 'A5', 1), (1.5, 'F#5', 2)], 14: [(0, 'D5', 1), (1, 'F#5', 1), (2, 'A5', 2)], 15: [(0, 'C#5', 3)],
         16: [(0, 'B5', 2), (2, 'G5', 2)], 17: [(0, 'E5', 1), (1, 'G5', 1), (2, 'C#6', 2)], 18: [(0, 'A5', 3)], 19: [(1, 'F#5', 1), (2, 'D5', 2)],
         20: [(0, 'D6', 2), (2, 'B5', 1), (3, 'A5', 1)], 21: [(0, 'Bb5', 2.5), (3, 'G5', 1)], 22: [(0, 'F#5', 4)],
         24: [(0, 'A5', 1.5), (1.5, 'F#5', .5), (2, 'E5', 2)], 25: [(0, 'D5', 1), (1, 'F#5', 2.5)], 26: [(0.5, 'B5', 1), (1.5, 'A5', 1), (2.5, 'F#5', 1.5)], 27: [(0, 'E5', 3)],
         28: [(0, 'F#5', 1.5), (1.5, 'A5', .5), (2, 'D6', 2)], 29: [(0, 'C#6', 1), (1, 'A5', 2)], 30: [(0, 'B5', 2), (2, 'A5', 2)], 31: [(0, 'E5', 2), (2, 'C#5', 2)], 32: [(0, 'D5', 4)]}
    for bar, ns in M.items():
        for t, n, d in ns: s.put('vibes', vibes(n, d * s.beat, 0.42), bar * 4 + t, loose=0.01)
    for bar in range(16, 32):
        for k in range(8): s.put('perc', shaker(0.16 if k % 2 else 0.28), bar * 4 + k * 0.5, pan=0.35, loose=0.006)
    b = s.bus; wet = b['piano'] * 0.8 + b['vibes'] * 1.1 + b['pad'] * 0.6 + b['perc'] * 0.3
    mix = b['piano'] * 0.8 + b['bass'] + b['pad'] * 0.8 + b['vibes'] * 0.6 + b['perc'] + echo(b['vibes'], s.beat * 0.75, 0.35) * 0.45 + reverb(wet, 3.0, 4200) * 0.42
    master(s, shelf(mix, 1500, 1.8), 'walk1', 1.0, -19, 4)


def walk2():
    """Finger-picked guitar over electric piano, a little swing, in G."""
    s = Song(82, 38, 5, swing=0.06)
    A = [('G2', 'D3 G3 B3 F#4', 'B3 D4 F#4'), ('E2', 'E3 G3 B3 D4', 'G3 B3 D4'), ('C3', 'E3 G3 B3 E4', 'G3 B3 E4'), ('D3', 'A3 C4 E4 F#4', 'A3 C4 F#4')]
    B = [('A2', 'E3 G3 C4 E4', 'G3 C4 E4'), ('D3', 'A3 C4 F#4 A4', 'A3 C4 E4'), ('B2', 'F#3 A3 D4 F#4', 'A3 D4 F#4'), ('E2', 'E3 G#3 B3 D4', 'G#3 B3 D4'),
         ('A2', 'E3 G3 C4 E4', 'G3 C4 E4'), ('C3', 'E3 G3 B3 D4', 'G3 B3 D4'), ('G2', 'D3 G3 B3 D4', 'B3 D4 F#4'), ('D3', 'A3 C4 E4 G4', 'A3 C4 G4')]
    plan = A + A + A + B + A + A + B[:4] + [('G2', 'D3 G3 B3 F#4', 'B3 D4 F#4'), ('G2', 'D3 G3 B3 G4', 'B3 D4 G4')]
    for bar, (lo, ch, ep) in enumerate(plan):
        b = bar * 4; n = ch.split()
        pat = [(0, lo, .75), (.5, n[1], .4), (1, n[2], .5), (1.5, n[3], .6), (2, n[0], .6), (2.5, n[2], .42), (3, n[3], .55), (3.5, n[1], .42)]
        for t, x, v in (pat if bar < 37 else pat[:4]): s.put('gtr', guitar(x, 1.5 * s.beat, v * rng.uniform(.85, 1.1), 0.35), b + t, pan=-0.25, loose=0.007)
        if bar >= 4:
            for i, x in enumerate(ep.split()):
                s.put('ep', rhodes(x, 2.6 * s.beat, 0.3), b, loose=0.012)
                if bar % 2: s.put('ep', rhodes(x, 0.9 * s.beat, 0.22), b + 2.5, loose=0.012)
        if bar >= 8 and bar < 37:
            s.put('bass', bass(midi(lo), 1.6 * s.beat, 0.5, 260, 0.1), b); s.put('bass', bass(midi(lo), 1.2 * s.beat, 0.4, 260, 0.1), b + 2.5)
            s.put('perc', kick(0.35, True), b); s.put('perc', kick(0.26, True), b + 2.5)
            for k in range(8): s.put('perc', shaker(0.2 if k % 2 else 0.32), b + k * 0.5, pan=0.3, loose=0.005)
            for k in (1, 3): s.put('perc', snare(0.10), b + k, loose=0.006)
    L = {0: [(0, 'D5', 1), (1, 'F#5', .5), (1.5, 'G5', 1.5)], 1: [(0, 'B4', 1), (1.5, 'D5', 2)], 2: [(0, 'E5', 1), (1, 'G5', 1), (2, 'E5', .5), (2.5, 'D5', 1.5)], 3: [(0.5, 'C5', 1), (1.5, 'A4', 2)],
         4: [(0, 'D5', 1), (1, 'F#5', .5), (1.5, 'B5', 1.5)], 5: [(0, 'G5', 1), (1.5, 'D5', 2)], 6: [(0, 'E5', .5), (.5, 'F#5', .5), (1, 'G5', 2)], 7: [(0, 'F#5', 1), (1, 'E5', 1), (2, 'D5', 2)]}
    H = {0: [(0, 'C5', 1), (1, 'E5', 1), (2, 'G5', 2)], 1: [(0, 'F#5', 1.5), (1.5, 'E5', 2)], 2: [(0, 'D5', 1), (1, 'F#5', 1), (2, 'A5', 2)], 3: [(0, 'G#5', 3)],
         4: [(0, 'A5', 1), (1, 'G5', 1), (2, 'E5', 2)], 5: [(0, 'D5', 1), (1, 'E5', 1), (2, 'G5', 2)], 6: [(0, 'B5', 2), (2, 'G5', 2)], 7: [(0, 'A5', 1.5), (1.5, 'F#5', 2)]}
    for at, mel, v in ((8, {k: L[k] for k in range(4)}, .4), (12, H, .38), (20, L, .42), (28, {k: H[k] for k in range(4)}, .36)):
        for k, ns in mel.items():
            for t, n, d in ns: s.put('lead', vibes(n, d * s.beat, v), (at + k) * 4 + t, loose=0.01)
    b = s.bus; wet = b['gtr'] * 0.5 + b['ep'] * 0.6 + b['lead'] + b['perc'] * 0.25
    mix = b['gtr'] * 0.62 + b['ep'] * 0.62 + b['bass'] * 0.75 + b['perc'] * 0.8 + b['lead'] * 0.6 + echo(b['lead'], s.beat * 0.75, 0.3) * 0.4 + reverb(wet, 2.2, 4500) * 0.36
    master(s, shelf(mix, 2000, 1.6), 'walk2', 1.05, -19, 4)


def arrange(s, sec, chords, hook, verse, low_oct, plucks, seed_vowels='aoeu'):
    """A pop song: `sec` is a list of (kind, bars); kinds: intro, verse, build, chorus, break, outro."""
    at = 0
    for kind, bars in sec:
        chorus = kind == 'chorus'
        for bar in range(bars):
            b = (at + bar) * 4; lo, ch = chords[bar % len(chords)]; notes = ch.split(); last = bar == bars - 1
            # drums
            if kind in ('verse', 'chorus'):
                for k in range(4):
                    if chorus or k in (0, 2): s.put('drums', kick(1), b + k); s.kicks.append(b + k)
                    if k in (1, 3):
                        s.put('drums', snare(0.85 if chorus else 0.55), b + k)
                        if chorus: s.put('drums', clap(0.9), b + k)
                if not chorus: s.put('drums', kick(0.8), b + 2.5); s.kicks.append(b + 2.5)
                for k in range(16 if chorus else 8):
                    step = k * (0.25 if chorus else 0.5); s.put('drums', hat((1, .45, .75, .45)[k % 4] * (1 if chorus else .8)), b + step, pan=0.2)
                if chorus:
                    for k in range(4): s.put('drums', hat(0.7, True), b + k + 0.5, pan=-0.25)
                if last:
                    for k in (3, 3.25, 3.5, 3.75): s.put('drums', snare(0.35 + (k - 3) * 0.6), b + k)
            if kind == 'build':
                div = 1 if bar < bars / 2 else 2 if bar < bars - 1 else 4
                for k in range(4 * div): s.put('drums', snare(0.25 + 0.5 * (bar * 4 + k / div) / (bars * 4)), b + k / div)
            if kind in ('intro', 'outro', 'break'):
                for k in range(8): s.put('drums', shaker(0.7 if k % 2 == 0 else 0.4), b + k * 0.5, pan=0.3)
            # bass
            root = midi(lo) + low_oct
            if chorus:
                for k in range(8): s.put('bass', bass(root + (12 if k % 4 == 3 else 0), 0.42 * s.beat, 1.0 if k % 2 else 0.75), b + k * 0.5)
            elif kind == 'verse':
                for t, d, v in ((0, 1.3, 1), (1.5, .4, .8), (2.5, .9, .9), (3.5, .4, .7)): s.put('bass', bass(root, d * s.beat, v, 520, 0.4), b + t)
            elif kind == 'build': s.put('bass', bass(root, 3.8 * s.beat, 0.6, 400, 0.2), b)
            # chords
            if chorus:
                for t, d in ((0, 1.4), (1.5, 1.4), (3, .9)):
                    for x in notes: s.put('chords', supersaw(midi(x), d * s.beat, 0.8), b + t)
                    s.put('chords', supersaw(midi(notes[-1]) + 12, d * s.beat, 0.3), b + t)
            else:
                for x in notes: s.put('pad', pad(midi(x), 3.9 * s.beat, 0.5 if kind != 'break' else 0.8, 1300 if kind != 'build' else 1300 + 500 * bar), b)
            # plucked figure
            if kind != 'break' or True:
                arp = notes + [notes[1], notes[2]] if len(notes) > 2 else notes
                for k, i in enumerate(plucks):
                    if i is None: continue
                    n = midi(arp[i % len(arp)]) + 12
                    s.put('pluck', pluck(n, 0.3 * s.beat, (0.75 if kind in ('intro', 'verse', 'outro') else 0.5) * (1 if k % 4 == 0 else .8)), b + k * (4 / len(plucks)), pan=0.5 if k % 2 else -0.5)
        # tune
        tune = hook if chorus else verse if kind in ('verse', 'break') else None
        if tune:
            span = max(tune) + 1; prev = None
            for rep in range(0, bars, span):
                for k, ns in tune.items():
                    if rep + k >= bars: continue
                    for j, (t, n, d) in enumerate(ns):
                        vw = seed_vowels[(k * 3 + j) % len(seed_vowels)]
                        s.put('voice', voice(n, d * s.beat * 0.96, 0.85 if chorus else 0.6, vw, prev), (at + rep + k) * 4 + t, loose=0.004); prev = n
                        if chorus: s.put('lead', supersaw(midi(n) + 12, d * s.beat * 0.9, 0.85, 9000), (at + rep + k) * 4 + t)
        if kind == 'build': s.put('fx', noise_sweep(bars * 4 * s.beat, True), at * 4)
        if chorus: s.put('fx', noise_sweep(2.2, False, 1.5), at * 4)
        at += bars


def pop_mix(s, name):
    b = s.bus; d = s.duck(0.62, 0.2); soft = s.duck(0.3, 0.16); z = np.zeros((s.n, 2)); g = lambda k: b.get(k, z)
    wet = g('voice') * 0.9 + g('lead') * 0.5 + g('pluck') * 0.5 + g('chords') * 0.25 + g('pad') * 0.3 + g('fx') * 0.5
    mix = g('drums') * 0.95 + g('bass') * d * 0.72 + g('chords') * d * 0.62 + g('pad') * d * 0.7 + g('pluck') * soft * 0.36 + filt(g('voice'), 260, 'highpass') * 0.42 + g('lead') * soft * 0.62 + g('fx') * soft \
        + g('gtr') * soft * 0.5 + echo(g('voice') * 0.6 + g('pluck') * 0.4, s.beat * 0.75, 0.34) * 0.4 * soft + reverb(wet, 1.7, 6000) * 0.3 * soft
    master(s, shelf(shelf(mix, 1600, 1.9), 7000, 1.2), name, 1.6, -15, 3.5)


def drive1():
    """Windows-down pop: 118 to the minute, A minor to C."""
    s = Song(118, 60, 3.5)
    chords = [('A2', 'A3 C4 E4'), ('F2', 'A3 C4 F4'), ('C3', 'G3 C4 E4'), ('G2', 'G3 B3 D4')]
    hook = {0: [(0, 'E5', .75), (.75, 'E5', .75), (1.5, 'D5', .5), (2, 'C5', .5), (2.5, 'D5', .5), (3, 'E5', 1)], 1: [(0, 'C5', 1.5), (2, 'A4', .5), (2.5, 'C5', .5), (3, 'D5', 1)],
            2: [(0, 'E5', .75), (.75, 'G5', .75), (1.5, 'E5', .5), (2, 'D5', .5), (2.5, 'C5', .5), (3, 'D5', 1)], 3: [(0, 'D5', 1.5), (2, 'B4', .5), (2.5, 'C5', .5), (3, 'D5', 1)],
            4: [(0, 'E5', .75), (.75, 'E5', .75), (1.5, 'D5', .5), (2, 'C5', .5), (2.5, 'D5', .5), (3, 'E5', 1)], 5: [(0, 'F5', 1), (1, 'E5', .5), (1.5, 'C5', 1), (3, 'C5', 1)],
            6: [(0, 'G5', 1), (1, 'E5', .5), (1.5, 'D5', .5), (2, 'C5', 1), (3, 'E5', 1)], 7: [(0, 'D5', 2.5)]}
    verse = {0: [(0.5, 'A4', .5), (1, 'C5', .5), (1.5, 'C5', .5), (2, 'B4', .5), (2.5, 'A4', 1)], 1: [(0.5, 'A4', .5), (1, 'C5', .5), (1.5, 'D5', .5), (2, 'C5', 1.5)],
             2: [(0.5, 'G4', .5), (1, 'C5', .5), (1.5, 'E5', .5), (2, 'D5', .5), (2.5, 'C5', 1)], 3: [(0.5, 'B4', .5), (1, 'C5', .5), (1.5, 'D5', 2)]}
    arrange(s, [('intro', 4), ('verse', 8), ('build', 4), ('chorus', 8), ('verse', 8), ('build', 4), ('chorus', 8), ('break', 4), ('chorus', 8), ('outro', 4)], chords, hook, verse, -12,
            [0, None, 2, None, 1, None, 2, 0, None, 2, None, 1, 0, None, 2, None])
    pop_mix(s, 'drive1')


def drive2():
    """Funkier: muted guitar, 106 to the minute, in E."""
    s = Song(106, 56, 3.5)
    chords = [('E2', 'G#3 B3 D#4'), ('C#3', 'G#3 C#4 E4'), ('A2', 'A3 C#4 E4'), ('B2', 'F#3 B3 D#4')]
    hook = {0: [(0, 'B4', .5), (.5, 'G#5', 1), (1.5, 'F#5', .5), (2, 'E5', 1), (3.5, 'E5', .5)], 1: [(0, 'G#5', .5), (.5, 'G#5', .5), (1, 'F#5', .5), (1.5, 'E5', 1), (3, 'C#5', .5), (3.5, 'E5', .5)],
            2: [(0, 'C#5', .5), (.5, 'A5', 1), (1.5, 'G#5', .5), (2, 'E5', 1), (3.5, 'E5', .5)], 3: [(0, 'F#5', 1), (1, 'F#5', .5), (1.5, 'G#5', .5), (2, 'F#5', 1.5)]}
    verse = {0: [(0, 'B4', .5), (.5, 'B4', .5), (1.5, 'C#5', .5), (2, 'B4', .5), (2.5, 'G#4', 1)], 1: [(1, 'G#4', .5), (1.5, 'B4', .5), (2, 'C#5', .5), (2.5, 'B4', 1)],
             2: [(0, 'A4', .5), (.5, 'C#5', .5), (1.5, 'E5', .5), (2, 'C#5', 1.5)], 3: [(0.5, 'B4', .5), (1, 'D#5', .5), (1.5, 'F#5', 2)]}
    sec = [('intro', 4), ('verse', 8), ('build', 2), ('chorus', 8), ('verse', 8), ('build', 2), ('chorus', 8), ('break', 4), ('chorus', 8), ('outro', 4)]
    arrange(s, sec, chords, hook, verse, -12, [0, None, None, 2, None, 1, None, None], 'aeoa')
    at = 0
    for kind, bars in sec:
        for bar in range(bars):
            notes = chords[bar % 4][1].split()
            if kind in ('verse', 'chorus', 'intro'):
                for t, v, m in ((0, .7, False), (.75, .5, True), (1.5, .75, False), (2.25, .45, True), (2.5, .6, True), (3, .5, True), (3.5, .75, False)):
                    for i, x in enumerate(notes): s.put('gtr', guitar(midi(x) + 12, 0.14 * s.beat if m else 0.3 * s.beat, v, 0.95, m), (at + bar) * 4 + t + i * 0.012, pan=-0.45 if bar % 2 else 0.45)
        at += bars
    pop_mix(s, 'drive2')


if __name__ == '__main__':
    for name in sys.argv[1:] or ['walk1', 'walk2', 'drive1', 'drive2']: globals()[name]()
