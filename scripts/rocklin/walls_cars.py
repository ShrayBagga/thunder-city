"""
Walls, step 2b — the parked cars, found from the photos: Mapillary outlined every vehicle in every panorama
(mapillary_labels.py); a car-sized box is slid and turned on the ground until its outline matches those in several
panoramas at once. Cars that only one or two photos saw (passing traffic) are left out.

  <geo venv>/bin/python scripts/rocklin/walls_cars.py <name> <pilot dir>

Needs walls_build.py's cams.json. Writes ~/RocklinData/walls/<name>/cars.json: [x, z, heading °, colour, score, photos].
walls_spots/<name>.json can add cars ("cars") or drop wrong ones ("no_cars": [[x, z], …]).
"""
import json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

NAME, D = sys.argv[1], sys.argv[2]
DIR = os.path.expanduser(f'~/RocklinData/walls/{NAME}')
CAMS = json.load(open(f'{DIR}/cams.json')); ID = list(CAMS); AT = np.array([CAMS[p]['at'] for p in ID]); R = np.array([CAMS[p]['R'] for p in ID]).reshape(-1, 3, 3)
L = np.load(f'{DIR}/lidar.npz'); LG, LX0, LZ0, LC = L['ground'], float(L['x0']), float(L['z0']), float(L['cell'])
lid = lambda x, z: ndimage.map_coordinates(LG, [np.atleast_1d((z - LZ0) / LC - 0.5), np.atleast_1d((x - LX0) / LC - 0.5)], order=1, mode='nearest')
LEAN = np.array([CAMS[p]['road'] for p in ID]) - lid(AT[:, 0], AT[:, 2])
def ground(x, z):
    w = np.exp(-((AT[:, 0] - x) ** 2 + (AT[:, 2] - z) ** 2) / (2 * 150 ** 2)) + 1e-9; return float(lid(x, z)[0] + (w * LEAN).sum() / w.sum())
W, H = 2048, 1024
DET = []
for k, p in enumerate(ID):
    f = f'{D}/labels/{p}.json'; ds = []
    for c in json.load(open(f)) if os.path.exists(f) else []:
        r = np.array(c['r']) * [W, H]; lo, hi = r.min(0), r.max(0)
        if hi[0] - lo[0] < 14 or hi[0] - lo[0] > 620 or hi[1] - lo[1] < 8 or hi[1] > H * 0.70 or c['k'] in ('bicycle', 'motorcycle', 'on-rails', 'boat', 'other-vehicle', 'wheeled-slow'): continue     # too far, or the survey truck itself
        ds.append((r, lo, hi))
    DET.append(ds)


def project(k, X):
    d = (X - AT[k]) @ R[k].T; n = np.linalg.norm(d, axis=1)
    return np.stack([(np.arctan2(d[:, 0], d[:, 2]) / (2 * np.pi) + 0.5) * W, (0.5 + np.arcsin(np.clip(d[:, 1] / n, -1, 1)) / np.pi) * H], 1)
def hull(p):
    p = sorted(map(tuple, p)); out = []
    for seq in (p, p[::-1]):
        h = []
        for q in seq:
            while len(h) > 1 and (h[-1][0] - h[-2][0]) * (q[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0]) <= 0: h.pop()
            h.append(q)
        out += h[:-1]
    return out
# a car: body, then cabin (length from, to; half width; height from, to), game units
BODY = [(-23.5, 23.5, 9.2, 2.0, 9.5), (-18, 9, 7.4, 9.5, 15.5)]
CORN = [np.array([[l, h, w] for l in (a, b) for w in (-c, c) for h in (d, e)], float) for a, b, c, d, e in BODY]
def outline(k, x, z, a, gy):
    c, s = math.cos(a), math.sin(a); out = []
    for C in CORN:
        X = np.stack([x + C[:, 0] * c - C[:, 2] * s, gy + C[:, 1], z + C[:, 0] * s + C[:, 2] * c], 1); q = project(k, X)
        q[:, 0] = q[0, 0] + (q[:, 0] - q[0, 0] + W / 2) % W - W / 2; out.append(hull(q))
    return out
def iou(k, polys):
    """The box's outline in photo k against the vehicle it fits best there."""
    P = np.concatenate([np.array(p) for p in polys]); lo, hi = P.min(0), P.max(0); best = 0
    for r, dlo, dhi in DET[k]:
        off = round((lo[0] - dlo[0]) / W) * W
        a0, a1 = min(lo[0], dlo[0] + off), max(hi[0], dhi[0] + off)
        if hi[0] < dlo[0] + off or lo[0] > dhi[0] + off or hi[1] < dlo[1] or lo[1] > dhi[1] or a1 - a0 > 900: continue
        b0, b1 = min(lo[1], dlo[1]), max(hi[1], dhi[1]); s = min(4.0, 90 / max(a1 - a0, 1)); sz = (int((a1 - a0) * s) + 2, int((b1 - b0) * s) + 2)
        A, B = Image.new('1', sz), Image.new('1', sz); da = ImageDraw.Draw(A)
        for p in polys: da.polygon([((x - a0) * s, (y - b0) * s) for x, y in p], fill=1)
        ImageDraw.Draw(B).polygon([((x + off - a0) * s, (y - b0) * s) for x, y in r], fill=1)
        A, B = np.asarray(A), np.asarray(B); u = (A | B).sum(); best = max(best, (A & B).sum() / u if u else 0)
    return best
def score(q, ks, gy):
    v = sorted((iou(k, outline(k, q[0], q[1], q[2], gy)) for k in ks), reverse=True); n = max(3, int(len(v) * 0.7)); return float(np.mean(v[:n])), int(sum(i > 0.55 for i in v))


def seeds():
    """Where each outlined vehicle touches the ground, plus half a car further from the camera."""
    out = []
    for k, ds in enumerate(DET):
        for r, lo, hi in ds:
            low = r[r[:, 1] > hi[1] - 0.25 * (hi[1] - lo[1])].mean(0); low[1] = hi[1] - 1
            lon, lat = (low[0] / W - 0.5) * 2 * np.pi, (low[1] / H - 0.5) * np.pi                          # lat: down
            d = np.array([math.cos(lat) * math.sin(lon), math.sin(lat), math.cos(lat) * math.cos(lon)]) @ R[k]
            if d[1] > -0.03: continue
            g = CAMS[ID[k]]['road']
            for _ in range(4): t = (g - AT[k][1]) / d[1]; p = AT[k] + d * t; g = ground(p[0], p[2]) if t * 1 < 400 else g
            dist = math.hypot(p[0] - AT[k][0], p[2] - AT[k][2])
            if dist < 260: e = np.array([p[0] - AT[k][0], p[2] - AT[k][2]]) / max(dist, 1); out.append((*(np.array([p[0], p[2]]) + e * 10), dist))
    out.sort(key=lambda s: s[2]); keep = []
    for s in out:
        near = [q for q in keep if math.hypot(q[0] - s[0], q[1] - s[1]) < 9]
        if near: near[0][2] += 1
        else: keep.append([s[0], s[1], 1])
    return [s for s in keep if s[2] >= 2]
def fit(s):
    x, z = s[:2]; gy = ground(x, z); dist = np.hypot(AT[:, 0] - x, AT[:, 2] - z); ks = [k for k in np.argsort(dist)[:9] if 25 < dist[k] < 230]
    if len(ks) < 3: return None
    best = (-1, 0, None)
    for a in np.arange(0, np.pi, np.pi / 8):
        v = score((x, z, a), ks, gy); best = max(best, (*v, (x, z, a)), key=lambda t: t[0])
    q, st = best[2], np.array([8, 8, 0.35])
    for _ in range(7):
        for i in (0, 1, 2):
            for sg in (-1, 1):
                t = list(q); t[i] += sg * st[i]; v = score(t, ks, gy)
                if v[0] > best[0]: best = (*v, tuple(t)); q = best[2]
        st = st * 0.68
    return (best[0], best[1], *best[2])
def colour(c):
    """The paint: the doors' pixels in the nearest photos."""
    _, _, x, z, a = c; gy = ground(x, z); dist = np.hypot(AT[:, 0] - x, AT[:, 2] - z); px = []
    u, v = np.meshgrid(np.linspace(-17, 17, 24), np.linspace(5.5, 8.5, 5)); u, v = u.ravel(), v.ravel()
    for k in [k for k in np.argsort(dist)[:5] if dist[k] > 25][:3]:
        side = 1 if (AT[k, 2] - z) * math.cos(a) - (AT[k, 0] - x) * math.sin(a) > 0 else -1; w = 9.2 * side
        q = project(k, np.stack([x + u * math.cos(a) - w * math.sin(a), gy + v, z + u * math.sin(a) + w * math.cos(a)], 1))
        im = Image.open(f'{D}/pano/{ID[k]}.jpg').convert('RGB'); s = im.width / W; px += [im.getpixel((int(i * s) % im.width, min(im.height - 1, int(j * s)))) for i, j in q]
    return '#%02x%02x%02x' % tuple(int(v) for v in np.percentile(np.array(px), 60, axis=0))


if __name__ == '__main__':
    S = seeds()
    with ProcessPoolExecutor(8) as ex: F = [f for f in ex.map(fit, S, chunksize=4) if f]
    F = sorted((f for f in F if f[0] > 0.5 and f[1] >= 3), key=lambda f: -f[0]); keep = []
    for f in F:
        c, s = math.cos(f[4]), math.sin(f[4])
        if all(abs((k[2] - f[2]) * c + (k[3] - f[3]) * s) > 36 or abs(-(k[2] - f[2]) * s + (k[3] - f[3]) * c) > 17 for k in keep): keep.append(f)
    out = [[round(f[2], 1), round(f[3], 1), round(math.degrees(f[4]) % 180, 1), colour(f), round(f[0], 2), f[1]] for f in keep]
    txt = json.dumps(out); open(f'{DIR}/cars.json', 'w').write(txt)          # all or nothing: the other steps read it
    print(f'{NAME}: {len(out)} parked cars from {sum(map(len, DET))} outlines ({len(S)} places tried); fit {np.median([o[4] for o in out]) if out else 0:.2f}')
