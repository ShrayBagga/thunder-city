"""
Measures each road's real paved width from the NAIP aerial photos (OSM widths are estimates and often
too narrow), so the game knows where the asphalt ends: pedestrians walk on the real sidewalk, and the
land-cover map's road and sidewalk bands cover the whole road.

Every ~10 m along an edge (away from intersections), a profile perpendicular to the road walks out from
the centreline until the ground turns noticeably lighter (concrete kerb or sidewalk) or green (verge);
each side's half-width is the median over the edge, clamped to a sane range around the OSM estimate.

  python3 scripts/rocklin/roadwidth.py

Writes public/city/v1/roadwidth.json: [[left, right], ...] half-widths per edge in game units, where
"left" is the +offset side of rocklin.ts edgePoint (normal = (-dy, dx)).
"""
import json, math, os
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
w = json.load(open(os.path.join(CITY, 'rocklin.json')))
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
CH, X0, Y0, PXN = idx['chunk'], idx['x0'], idx['y0'], idx['px']
chunks = {}

def img(i, j):
    k = (i, j)
    if k not in chunks:
        p = os.path.join(CITY, 'aerial', f'{i}_{j}.webp')
        chunks[k] = np.asarray(Image.open(p).convert('RGB')).astype(np.int16) if os.path.exists(p) else None
    return chunks[k]

def px(x, y):
    i, j = int((x - X0) // CH), int((y - Y0) // CH)
    a = img(i, j)
    if a is None: return None
    h, wd = a.shape[:2]
    u = int((x - X0 - i * CH) / CH * wd); v = int((y - Y0 - j * CH) / CH * h)
    if 0 <= u < wd and 0 <= v < h: return a[v, u]
    return None

luma = lambda c: 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
exg = lambda c: 2 * c[1] - c[0] - c[2]

out, grown, n_meas, meas_ratio = [], [], 0, []
for e in w['edges']:
    cls, width, pts = e[2], e[5], e[8]
    half = width / 2
    P = [(pts[k], pts[k + 1]) for k in range(0, len(pts), 3)]
    seg = [math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]) for k in range(len(P) - 1)]
    L = sum(seg)
    sides = {1: [], -1: []}
    s = 150.0
    while s < L - 150:  # skip 15 m at each end: intersections
        acc, k = 0.0, 0
        while k < len(seg) - 1 and acc + seg[k] < s: acc += seg[k]; k += 1
        t = (s - acc) / (seg[k] or 1)
        x = P[k][0] + (P[k + 1][0] - P[k][0]) * t; y = P[k][1] + (P[k + 1][1] - P[k][1]) * t
        dx = (P[k + 1][0] - P[k][0]) / (seg[k] or 1); dy = (P[k + 1][1] - P[k][1]) / (seg[k] or 1)
        nx, ny = -dy, dx
        ref = [px(x + nx * o, y + ny * o) for o in (-15, 0, 15)]
        ref = [c for c in ref if c is not None]
        if ref:
            rl = float(np.median([luma(c) for c in ref]))
            for side in (1, -1):
                o, hit = 20.0, None
                limit = half + 90
                while o < limit:
                    c = px(x + nx * o * side, y + ny * o * side)
                    if c is None: break
                    if luma(c) > rl + 24 or exg(c) > 14: hit = o; break  # concrete kerb/sidewalk, or a green verge
                    o += 5.0
                if hit is not None: sides[side].append(hit)
        s += 100
    res = []
    for side in (1, -1):
        v = sides[side]
        if len(v) >= 3:
            m = float(np.median(v)); n_meas += 1; meas_ratio.append((cls, m / half))
        else:
            m = half
        if cls in (0, 1, 7): m = half  # freeways/ramps: light concrete fools the kerb test; trust OSM
        res.append(int(round(min(half + 40, max(half * 0.9, m)))))  # within 90 % … +4 m of the OSM estimate
    grown.append((res[0] + res[1]) / 2 - half)
    out.append(res)

json.dump(out, open(os.path.join(CITY, 'roadwidth.json'), 'w'), separators=(',', ':'))
g = np.array(grown)
print('edges', len(out), 'sides measured', n_meas, 'of', 2 * len(out))
print('half-width change vs OSM (m): median %.2f, mean %.2f, p90 %.2f' % (np.median(g) / 10, g.mean() / 10, np.percentile(g, 90) / 10))
mr = np.array([r for _, r in meas_ratio]); mc = np.array([c for c, _ in meas_ratio])
for c in sorted(set(mc.tolist())): sel = mc == c; print(' class', c, 'measured sides', sel.sum(), 'ratio p10/p50/p90 %.2f %.2f %.2f' % tuple(np.percentile(mr[sel], [10, 50, 90])))
print('roadwidth.json', os.path.getsize(os.path.join(CITY, 'roadwidth.json')) // 1024, 'KB')
