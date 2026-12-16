"""
COLMAP often leaves a block's photos in several separate pieces (two streets nothing links). This puts every piece in one
frame: levelled by its own cameras, fitted to their GPS, set on the lidar ground, then slid so its facade points sit on the
mapped houses. Mapillary's positions can be 20 m off, so each group is also fitted to its raw GPS, and the aerial photo
(aerial_fit.py) decides which is right. A piece that COLMAP folded (two look-alike houses taken for one) is split where the GPS disagrees.
walls_build.py and walls_ground.py then read it all as one model.

  <geo venv>/bin/python scripts/rocklin/merge_models.py <name> <pilot dir>

Reads <pilot dir>/colmap/pieces/<k>/{images,points3D}.txt, writes <pilot dir>/colmap/sparse/0/ (frame: game axes, metres × 0.1).
"""
import collections, json, math, os, sys
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from aerial_fit import Aerial

NAME, D = sys.argv[1], sys.argv[2]; W = os.path.expanduser(f'~/RocklinData/walls/{NAME}'); U = 100.0   # game units per unit of the merged frame
L = np.load(f'{W}/lidar.npz'); LG, LX0, LZ0, LC = L['ground'], float(L['x0']), float(L['z0']), float(L['cell'])
lid = lambda x, z: ndimage.map_coordinates(LG, [(z - LZ0) / LC - 0.5, (x - LX0) / LC - 0.5], order=1, mode='nearest')
meta = json.load(open(f'{D}/meta.json')); LAT0, LON0 = 38.802, -121.2565; KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10
FINE = os.environ.get('FINE') == '1'; AIR = Aerial(W, D); Ry = lambda k: np.array([[math.cos(k), 0, math.sin(k)], [0, 1, 0], [-math.sin(k), 0, math.cos(k)]])
gps = lambda q: np.array([(q['coordinates'][0] - LON0) * KX, -(q['coordinates'][1] - LAT0) * KY])
EDGES = np.array([(*p, *q) for b in json.load(open(f'{W}/buildings.json'))['buildings'] for P in [np.array(b['pts']).reshape(-1, 2)] for p, q in zip(P, np.roll(P, -1, 0))])
def rot(w, x, y, z): return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def quat(R):
    K = np.array([[R[0, 0] - R[1, 1] - R[2, 2], 0, 0, 0], [R[0, 1] + R[1, 0], R[1, 1] - R[0, 0] - R[2, 2], 0, 0], [R[0, 2] + R[2, 0], R[1, 2] + R[2, 1], R[2, 2] - R[0, 0] - R[1, 1], 0], [R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1], R.trace()]]) / 3
    v = np.linalg.eigh(K)[1][:, -1]; q = v[[3, 0, 1, 2]]; return q if q[0] > 0 else -q


rng = np.random.default_rng(0)
def agree(P, G):
    """Groups of panoramas whose places in the model match their GPS under one scale, turn and shift (within 2.5 m)."""
    z, w, left, out = P @ [1, 1j], G @ [1, 1j], np.arange(len(P)), []
    while len(left) >= 5:
        best = (0, None)
        for _ in range(6000):
            i, j = rng.choice(left, 2, replace=False)
            if abs(w[i] - w[j]) < 100 or abs(z[i] - z[j]) < 1e-6: continue
            s = (w[i] - w[j]) / (z[i] - z[j]); ok = abs(s * z[left] + w[i] - s * z[i] - w[left]) < 25
            if ok.sum() > best[0]: best = (ok.sum(), ok)
        if best[0] < 5: break
        out.append(left[best[1]]); left = left[~best[1]]
    return out


def place(dirn):
    cams = [(rot(*map(float, a[1:5])), np.array(list(map(float, a[5:8]))), a) for a in (l.split() for l in [l for l in open(f'{dirn}/images.txt') if not l.startswith('#')][0::2]) if len(a) >= 10]
    pano = lambda a: a[9][:-4].rsplit('_', 1)[0]; C = collections.defaultdict(list)
    for R, t, a in cams: C[pano(a)].append(-R.T @ t)
    pids = [p for p in C if p in meta and len(C[p]) >= 3]
    if len(pids) < 5: return []
    up = -np.mean([R.T @ [0, 1.0, 0] for R, _, _ in cams], 0); up /= np.linalg.norm(up); x_ = np.cross([0, 0, 1.0], up); x_ /= np.linalg.norm(x_); R1 = np.stack([x_, up, np.cross(x_, up)])
    P = np.array([R1 @ np.mean(C[p], 0) for p in pids])[:, [0, 2]]; G = np.array([[(meta[p]['computed_geometry']['coordinates'][0] - LON0) * KX, -(meta[p]['computed_geometry']['coordinates'][1] - LAT0) * KY] for p in pids])
    groups = agree(P, G); of = {pids[i]: g for g, idx in enumerate(groups) for i in idx}; img = {a[0]: of.get(pano(a), -1) for _, _, a in cams}
    pts, own = [], []                                                         # a point belongs to the group most of its photos are in
    for l in open(f'{dirn}/points3D.txt'):
        if l.startswith('#'): continue
        q = l.split(); pts.append(list(map(float, q[1:4]))); own.append(collections.Counter(img.get(i, -1) for i in q[8::2]).most_common(1)[0][0])
    pts, own = np.array(pts), np.array(own); out = []
    for g, idx in enumerate(groups):
        m = fit([c for c in cams if img[c[2][0]] == g], [pids[i] for i in idx], C, P[idx], G[idx], R1, pts[own == g])
        if m: out.append(m)
    return out


def fit(cams, pids, C, P, G, R1, pts):
    if len(pts) < 50: return None
    def seat(G):
        """Size, turn and place from these positions, on the lidar ground; and each panorama as aerial_fit wants it."""
        ma, mb = P.mean(0), G.mean(0); u, S, vt = np.linalg.svd((G - mb).T @ (P - ma)); d = np.sign(np.linalg.det(u @ vt)); r = u @ np.diag([1, d]) @ vt; s = (S * [1, d]).sum() / ((P - ma) ** 2).sum(); t2 = mb - s * r @ ma
        err = np.linalg.norm(s * P @ r.T + t2 - G, axis=1)
        R3 = np.eye(3); R3[0, 0], R3[0, 2], R3[2, 0], R3[2, 2] = r[0, 0], r[0, 1], r[1, 0], r[1, 1]; Rg = R3 @ R1; T = np.array([t2[0], 0, t2[1]])
        cen = s * np.array([np.mean(C[p], 0) for p in pids]) @ Rg.T + T; RP = collections.defaultdict(list)
        for R, t, a in cams: p, k = a[9][:-4].rsplit('_', 1); RP[p].append(Ry(math.radians(int(k) * 45)) @ R @ Rg.T)
        return s, Rg, T, cen, [(p, cen[i], np.mean(RP[p], 0)) for i, p in enumerate(pids)], err
    s, Rg, T, cen, at, err = seat(G); span = np.ptp(G, 0).max(); air = ''
    if np.median(err) > 0.03 * span: return None                              # too short a stretch for its GPS: size and turn unsure
    if all(meta[p].get('geometry') for p in pids):
        Gr = np.array([gps(meta[p]['geometry']) for p in pids]); raw = np.median(Gr - G, 0) / 10
        if len(pids) >= 8 and (FINE or np.linalg.norm(Gr - G, axis=1).max() > 80):   # ask the aerial photo
            opt = [(v[0], 0, 'Mapillary’s places', (s, Rg, T, cen, err), v[1:]) for v in AIR.choose(at, [(0, 0)])[0]]
            opt += [(v[0], 1, 'shifted', (s, Rg, T, cen, err), v[1:]) for v in AIR.choose(at, [tuple(raw)])[0]]
            if span > 1000: q = seat(Gr); opt += [(v[0], 2, 'raw GPS', (*q[:4], q[5]), v[1:]) for v in AIR.choose(q[4], [(0, 0)])[0] if np.median(q[5]) < 0.05 * span]
            opt.sort(key=lambda o: -o[0]); best = opt[0]; base = next(o for o in opt if o[1] == 0)
            if not (best[1] and best[0] > 1.1 * base[0]): best = base
            if best[1] or (FINE and len(pids) >= 15 and base[0] > 0.04):
                s, Rg, T, cen, err = best[3]; T, cen = T.copy(), cen.copy(); T[[0, 2]] += np.array(best[4]) * 10; cen[:, [0, 2]] += np.array(best[4]) * 10
                air = f', placed by {best[2]} and the aerial photo: {np.median(np.linalg.norm(cen[:, [0, 2]] - G, axis=1)) / 10:.1f} m from Mapillary’s places'
            air += ' (aerial fit ' + ', '.join(f'{o[2]} {o[0]:.3f}' for o in opt) + ')'
    T[1] += (up := np.median(lid(cen[:, 0], cen[:, 2]) + 22.6 - cen[:, 1])); cen[:, 1] += up
    X = s * pts @ Rg.T + T
    h = X[:, 1] - lid(X[:, 0], X[:, 2]); near = cKDTree(cen[:, [0, 2]]).query(X[:, [0, 2]])[0]; F = X[(h > 10) & (h < 60) & (near > 30) & (near < 250)][:, [0, 2]]; sh = np.zeros(2)
    if len(F) > 6000: F = F[:: len(F) // 6000]
    a, e = EDGES[:, :2], EDGES[:, 2:] - EDGES[:, :2]
    for lim in (25, 25, 18, 18, 12, 12, 10, 10):                              # onto the houses
        q = F + sh; tt = np.clip(((q[:, None] - a) * e).sum(-1) / np.maximum((e * e).sum(-1), 1e-6), 0, 1); f = a + tt[..., None] * e; dd = np.linalg.norm(q[:, None] - f, axis=-1); j = dd.argmin(1); k = np.arange(len(q)); ok = dd[k, j] < lim
        if ok.sum() < 100: break
        sh += np.clip(np.mean(f[k, j][ok] - q[ok], 0), -4, 4)
    if np.linalg.norm(sh) > 25: sh = np.zeros(2)                              # GPS is never that far off: the fit slid onto the wrong edges
    T[[0, 2]] += sh; X[:, [0, 2]] += sh
    print(f'  {len(cams)} views, {len(pids)} panoramas: GPS error {np.median(err) / 10:.2f} m, slid {np.linalg.norm(sh) / 10:.2f} m onto the houses{air}')
    return [(R @ Rg.T, s * Rg @ (-R.T @ t) + T, a) for R, t, a in cams], X


P = os.path.join(D, 'colmap', 'pieces'); got = [m for k in sorted(os.listdir(P), key=int) for m in place(os.path.join(P, k))]
O = os.path.join(D, 'colmap', 'sparse', '0'); os.makedirs(O, exist_ok=True); seen = set()
with open(f'{O}/images.txt', 'w') as f:
    for cams, _ in sorted(got, key=lambda m: -len(m[0])):                      # a photo in two pieces: the bigger one's
        mine = {a[9][:-4].rsplit('_', 1)[0] for _, _, a in cams} - seen; seen |= mine
        for R, c, a in cams:
            if a[9][:-4].rsplit('_', 1)[0] in mine: f.write(' '.join([a[0], *(f'{v:.9f}' for v in quat(R)), *(f'{v:.6f}' for v in -R @ (c / U)), a[8], a[9]]) + '\n\n')
with open(f'{O}/points3D.txt', 'w') as f:
    n = 0
    for _, X in got:
        for x in X / U: n += 1; f.write(f'{n} {x[0]:.6f} {x[1]:.6f} {x[2]:.6f} 128 128 128 0\n')
print(f'{NAME}: {len(got)} pieces joined, {len(seen)} of {len(meta)} panoramas placed')


def slim(f, keep):
    """The pieces stay for a later redo, without the half gigabyte of 2D points nothing here reads."""
    if os.path.getsize(f) < 5e6: return
    with open(f) as a, open(f + '.tmp', 'w') as b:
        n = 0
        for l in a:
            if l.startswith('#'): b.write(l); continue
            b.write(keep(l, n)); n += 1
    os.replace(f + '.tmp', f)
def track(l, _): q = l.split(); q[9::2] = ['0'] * len(q[9::2]); return ' '.join(q) + '\n'
for k in os.listdir(P):
    slim(f'{P}/{k}/images.txt', lambda l, n: l if n % 2 == 0 else '\n'); slim(f'{P}/{k}/points3D.txt', track)
