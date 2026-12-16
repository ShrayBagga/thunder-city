"""
Walls, fences — the garden fences the lidar measured: thin straight lines 1.2–2.3 m tall, running the way the houses
do. Each is a real one, where it stands and as tall as it is; nothing is added where the lidar saw none.

  <geo venv>/bin/python scripts/rocklin/walls_fences.py <name>      → ~/RocklinData/walls/<name>/fences.json (+ fences.png to check)
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.expanduser('~/RocklinData/walls')
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
LOW, HIGH = 11.5, 23.0                # what counts as fence height, game units (10 = 1 m)
HALFW, GAP, MINL = 1.9, 38.0, 40.0    # points this far off the line belong to it; longest gap between two; shortest fence


def find(name):
    D = os.path.join(ROOT, name); L = np.load(os.path.join(D, 'lidar.npz')); P, X0, Z0, cell = L['pts'], float(L['x0']), float(L['z0']), float(L['cell'])
    g = ndimage.map_coordinates(L['ground'], [(P[:, 1] - Z0) / cell - .5, (P[:, 0] - X0) / cell - .5], order=1, mode='nearest'); h = P[:, 2] - g
    n = L['top'].shape[0] * 2; S = cell / 2; B = []
    im = Image.new('L', (n, n)); d = ImageDraw.Draw(im)
    for b in json.load(open(os.path.join(CITY, 'rocklin.json')))['buildings']:
        q = np.array(b[2], float).reshape(-1, 2)
        if q[:, 0].max() < X0 or q[:, 0].min() > X0 + n * S or q[:, 1].max() < Z0 or q[:, 1].min() > Z0 + n * S: continue
        d.polygon([((x - X0) / S, (z - Z0) / S) for x, z in q], fill=1); e = np.roll(q, -1, 0) - q; k = np.hypot(*e.T).argmax(); B.append((q.mean(0), math.atan2(e[k, 1], e[k, 0])))
    off = ndimage.distance_transform_edt(np.asarray(im) == 0) * S                     # from the houses
    j, i = (((P[:, 1] - Z0) / S).astype(int).clip(0, n - 1), ((P[:, 0] - X0) / S).astype(int).clip(0, n - 1)); out = off[j, i] > 6
    tall = (h > 27) & out; crown = ndimage.binary_dilation(np.bincount(j[tall] * n + i[tall], minlength=n * n).reshape(n, n) > 0, iterations=2)
    m = (h > LOW) & (h < HIGH) & out; Q, H = P[m][:, :2].astype(float), h[m]; under = crown[j[m], i[m]]
    cand = []
    for c, a0 in B:
        near = np.flatnonzero(np.abs(Q - c).max(1) < 300)
        if len(near) < 8: continue
        for a in np.radians([0, 90]):
            for da in np.radians(np.arange(-4, 4.1, 1)):
                u = np.array([math.cos(a0 + a + da), math.sin(a0 + a + da)]); s, t = (Q[near] - c) @ u, (Q[near] - c) @ [-u[1], u[0]]
                hist = np.bincount(((t + 450) // 1).astype(int), minlength=900); run = np.convolve(hist, np.ones(4), 'same')
                for t0 in np.flatnonzero((run >= 6) & (run == ndimage.maximum_filter1d(run, 7))) - 450 + 0.0:
                    k = np.flatnonzero(np.abs(t - t0) < HALFW); k = k[np.argsort(s[k])]; cut = np.flatnonzero(np.diff(s[k]) > GAP)
                    for r in np.split(k, cut + 1):
                        if len(r) < 6: continue
                        lo, hi = s[r[0]], s[r[-1]]; l = hi - lo
                        if l < MINL: continue
                        side = ((np.abs(t - t0) > 3) & (np.abs(t - t0) < 11) & (s > lo) & (s < hi)).sum() * (2 * HALFW / 16)      # what bushes would put on the line by chance
                        score = len(r) - 2.2 * side
                        if score > 5 and len(r) / l > 0.035: cand.append((score, near[r], c, u, t0))
    used = np.zeros(len(Q), bool); F = []
    for score, k, c, u, t0 in sorted(cand, key=lambda v: -v[0]):
        k = k[~used[k]]
        if len(k) < 6: continue
        X = Q[k]; cen = X.mean(0); w = np.linalg.svd(X - cen)[2][0]; s = np.sort((X - cen) @ w)                                   # its own best line
        for r in np.split(s, np.flatnonzero(np.diff(s) > GAP) + 1):
            if len(r) < 5 or r[-1] - r[0] < MINL * 0.8: continue
            F.append([cen + w * (r[0] - 2), cen + w * (r[-1] + 2), float(np.percentile(H[k], 70)), len(r)])
        d = np.abs((Q - cen) @ [-w[1], w[0]]); s_ = (Q - cen) @ w; used |= (d < 7) & (s_ > s[0] - 5) & (s_ < s[-1] + 5)
    road = Image.new('L', (n, n)); d = ImageDraw.Draw(road)                             # streets: those lines are parked vans and bushes
    for e in json.load(open(os.path.join(CITY, 'rocklin.json')))['edges']:
        q = [((e[8][i] - X0) / S, (e[8][i + 1] - Z0) / S) for i in range(0, len(e[8]), 3)]
        if max(p[0] for p in q) > -50 and min(p[0] for p in q) < n + 50 and max(p[1] for p in q) > -50 and min(p[1] for p in q) < n + 50: d.line(q, fill=1, width=int((e[5] + 44) / S))
    road = np.asarray(road) > 0; at = lambda M, q: M[min(max(int((q[1] - Z0) / S), 0), n - 1), min(max(int((q[0] - X0) / S), 0), n - 1)]
    F = [f for f in F if not at(road, (f[0] + f[1]) / 2)]
    # two pieces of one line, ≤ 14 m apart with no house between: one fence (trees hide the middle)
    again = True
    while again:
        again = False
        for i, f in enumerate(F):
            for o in F[i + 1:]:
                w = f[1] - f[0]; l = np.linalg.norm(w); w = w / l; v = o[1] - o[0]; v = v / np.linalg.norm(v)
                if abs(w @ [-v[1], v[0]]) > 0.1: continue
                t = np.array([(o[0] - f[0]) @ w, (o[1] - f[0]) @ w]); x = np.array([(o[0] - f[0]) @ [-w[1], w[0]], (o[1] - f[0]) @ [-w[1], w[0]]])
                gap = max(t.min() - l, -t.max())
                if np.abs(x).min() > 9 or gap > (220 if min(l, np.ptp(t)) > 60 else 140) or (gap < -5 and np.abs(x).min() > 5): continue
                E_ = sorted([f[0], f[1], o[0], o[1]], key=lambda p: (p - f[0]) @ w); mid = [E_[1] + (E_[2] - E_[1]) * k for k in np.linspace(0, 1, 9)]
                if gap > 0 and (any(at(off, q) < 2 for q in mid) or any(at(road, q) for q in mid)): continue
                f[0], f[1], f[2], f[3] = E_[0], E_[3], max(f[2], o[2]) if f[3] < o[3] else f[2], f[3] + o[3]; F = [k for k in F if k is not o]; again = True; break
            if again: break
    # ends run on to the fence or house they were cut short of (≤ 2.5 m)
    for f in F:
        for e in (0, 1):
            p, o = f[e], f[1 - e]; w = (p - o) / np.linalg.norm(p - o); best = None
            for t in np.arange(0, 26, 1.0):
                q = p + w * t; qi = int((q[0] - X0) / S), int((q[1] - Z0) / S)
                hit = 0 <= qi[0] < n and 0 <= qi[1] < n and off[qi[1], qi[0]] < 2
                for o_ in F:
                    if o_ is f: continue
                    v = o_[1] - o_[0]; l = np.linalg.norm(v); v = v / l; r = q - o_[0]; hit |= abs(r @ [-v[1], v[0]]) < 1.2 and -8 < r @ v < l + 8 and abs(v @ w) < 0.8
                if hit: best = q; break
            if best is not None: f[e] = best
    # short ones on their own are hedges: a fence meets a house or another fence
    def meets(f):
        for e in (0, 1):
            if at(off, f[e]) < 8: return True
            for o in F:
                if o is f: continue
                v = o[1] - o[0]; l = np.linalg.norm(v); v = v / l; r = f[e] - o[0]
                if abs(r @ [-v[1], v[0]]) < 12 and -12 < r @ v < l + 12: return True
        return False
    F = [f for f in F if np.linalg.norm(f[1] - f[0]) > 90 or meets(f)]
    return F, (Q, H), B, (X0, Z0, n * S)


if __name__ == '__main__':
    for name in sys.argv[1:]:
        F, (Q, H), B, (X0, Z0, W) = find(name)
        json.dump([[*np.round(a, 1).tolist(), *np.round(c, 1).tolist(), round(min(max(h + 1, 15), 20), 1)] for a, c, h, _ in F], open(os.path.join(ROOT, name, 'fences.json'), 'w'))
        s = 1.6; k = int(W / s); im = Image.new('RGB', (k, k)); d = ImageDraw.Draw(im)
        for b in json.load(open(os.path.join(CITY, 'rocklin.json')))['buildings']:
            q = np.array(b[2], float).reshape(-1, 2)
            if q[:, 0].max() > X0 and q[:, 0].min() < X0 + W and q[:, 1].max() > Z0 and q[:, 1].min() < Z0 + W: d.polygon([((x - X0) / s, (z - Z0) / s) for x, z in q], fill=(60, 60, 60))
        for x, z in Q: im.putpixel((min(int((x - X0) / s), k - 1), min(int((z - Z0) / s), k - 1)), (255, 80, 50))
        for a, c, h, _ in F: d.line([((a[0] - X0) / s, (a[1] - Z0) / s), ((c[0] - X0) / s, (c[1] - Z0) / s)], fill=(90, 230, 255))
        im.save(os.path.join(ROOT, name, 'fences.png'))
        print(f'{name}: {len(F)} fences, {sum(np.linalg.norm(c - a) for a, c, _, _ in F) / 10:.0f} m')
