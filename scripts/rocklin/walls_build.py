"""
Walls, step 2 — real building walls for an area, textured from the street panoramas, with nothing guessed:
  1. placement: the area's COLMAP model (levelled by its cameras, fitted to their GPS, then nudged so the photos'
     facade points sit on the mapped building outlines) in game coordinates; heights on the lidar ground
  2. heights: each building's wall top from the photos' own 3D points along its walls (the 2018 lidar predates newer
     houses); roof peak from the lidar where it saw the house, else from the photos' points over the footprint
  3. textures: for every 2.5 cm of every wall, the one panorama that saw it closest and most head-on, not blocked by
     another building (2D ray test against all outlines) and not hidden by the camera rig; if that photo disagrees
     with the next ones (a tree, a car, a person in front only it saw from there), the next one wins. Brightness
     matched per photo over ~1 m, like the road (road_texture.py).

  <geo venv>/bin/python scripts/rocklin/walls_build.py <name> <pilot dir> [cm per pixel=2.5]

Reads ~/RocklinData/walls/<name>/{buildings.json, lidar.npz} (walls_lidar.py) and <pilot dir>/{meta.json, pano/,
rigmask/, colmap/sparse/0}. Writes ~/RocklinData/walls/<name>/: walls.json (every wall quad, its texture and
heights; roofs), tex/<building>_<wall>.jpg, align.json (COLMAP → game), and check images.
"""
import json, math, os, sys, collections
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.spatial import cKDTree
from walls_house import roofs
from walls_spots import cars, fences, through_car

NAME, D = sys.argv[1], sys.argv[2]
CM = float(sys.argv[3]) if len(sys.argv) > 3 else 2.5
OUT = os.path.expanduser(f'~/RocklinData/walls/{NAME}'); os.makedirs(os.path.join(OUT, 'tex'), exist_ok=True)
B = json.load(open(os.path.join(OUT, 'buildings.json')))
L = np.load(os.path.join(OUT, 'lidar.npz'))
LT, LG, LX0, LZ0, LC = L['top'], L['ground'], float(L['x0']), float(L['z0']), float(L['cell'])
meta = json.load(open(os.path.join(D, 'meta.json')))
LAT0, LON0 = 38.802, -121.2565
KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10
def lid(grid, x, z):
    return ndimage.map_coordinates(grid, [np.atleast_1d((z - LZ0) / LC - 0.5), np.atleast_1d((x - LX0) / LC - 0.5)], order=1, mode='nearest')
def qrot(w, x, y, z):
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def Ry(deg):
    a = math.radians(deg); return np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])

# ------------------------------------------------------------------ 1. cameras and placement
SP = os.path.join(D, 'colmap', 'sparse', '0')
C, Qs, downs = collections.defaultdict(list), collections.defaultdict(list), []
for a in [l.split() for l in open(os.path.join(SP, 'images.txt')) if not l.startswith('#')][0::2]:
    if len(a) < 10: continue
    R = qrot(*map(float, a[1:5])); t = np.array(list(map(float, a[5:8])))
    pid, k = a[9][:-4].rsplit('_', 1); k = int(k)
    C[pid].append(-R.T @ t); Qs[pid].append(Ry(k * 45) @ R); downs.append(R.T @ np.array([0, 1.0, 0]))
pids = [p for p in C if p in meta and len(C[p]) >= 3]
cam_c = {p: np.mean(C[p], 0) for p in pids}
def avgrot(Rs):
    U, _, Vt = np.linalg.svd(sum(Rs)); return U @ np.diag([1, 1, np.linalg.det(U @ Vt)]) @ Vt
cam_q = {p: avgrot(Qs[p]) for p in pids}                       # world (COLMAP) → panorama
up = -np.mean(downs, 0); up /= np.linalg.norm(up)
x_ = np.cross([0, 0, 1.0], up); x_ /= np.linalg.norm(x_); z_ = np.cross(x_, up)
R1 = np.stack([x_, up, z_])                                     # COLMAP → levelled (y up)
P = np.array([R1 @ cam_c[p] for p in pids])
G = np.array([[(meta[p]['computed_geometry']['coordinates'][0] - LON0) * KX, -(meta[p]['computed_geometry']['coordinates'][1] - LAT0) * KY] for p in pids])
def fit(a, b, w=None):
    w = np.ones(len(a)) if w is None else w; w = w / w.sum()
    ma, mb = (a * w[:, None]).sum(0), (b * w[:, None]).sum(0); A, Bm = a - ma, b - mb
    U, S, Vt = np.linalg.svd((Bm * w[:, None]).T @ A); d = np.sign(np.linalg.det(U @ Vt))
    Rr = U @ np.diag([1, d]) @ Vt; s = (S * [1, d]).sum() / (w[:, None] * A ** 2).sum()
    return s, Rr, mb - s * Rr @ ma
keep = np.ones(len(pids), bool)
for _ in range(3):
    s, R2, t2 = fit(P[keep][:, [0, 2]], G[keep])
    err = np.linalg.norm((s * (R2 @ P[:, [0, 2]].T)).T + t2 - G, axis=1); keep = err < max(15, np.percentile(err, 80))
print(f'{len(pids)} panoramas placed by COLMAP; GPS fit {s:.2f} game units per COLMAP unit, median error {np.median(err) / 10:.2f} m')
R3 = np.eye(3); R3[0, 0], R3[0, 2], R3[2, 0], R3[2, 2] = R2[0, 0], R2[0, 1], R2[1, 0], R2[1, 1]
A = s * R3 @ R1                                                 # COLMAP → game (rotation + scale)
tvec = np.array([t2[0], 0.0, t2[1]])
MERGED = os.path.isdir(os.path.join(D, 'colmap', 'pieces')) and os.environ.get('REFIT') != '1'
if MERGED: A, tvec = np.eye(3) * 100.0, np.zeros(3)             # merge_models.py already put it on the map, group by group: keep that
to_game = lambda X: (A @ np.atleast_2d(X).T).T + tvec

# heights: cameras over the road; the photos' own road points give the camera height, the lidar the road level
pts3 = np.array([list(map(float, l.split()[1:4])) for l in open(os.path.join(SP, 'points3D.txt')) if not l.startswith('#')])
Pg = to_game(pts3)
camg = np.array([to_game(cam_c[p])[0] for p in pids])
tree = cKDTree(Pg[:, [0, 2]])
hs = []
for c in camg:
    near = Pg[tree.query_ball_point(c[[0, 2]], 40)]
    below = c[1] - near[:, 1]; below = below[(below > 12) & (below < 40)]
    if len(below) > 8: hs.append(np.percentile(below, 30))
cam_h = float(np.median(hs)) if hs else 25.0
road = lid(LG, camg[:, 0], camg[:, 2])
dy = float(np.median(road + cam_h - camg[:, 1]))
tvec[1] = dy; Pg[:, 1] += dy; camg[:, 1] += dy
print(f'camera {cam_h / 10:.2f} m over the road; height shift {dy / 10:.2f} m onto the lidar ground')

# nudge onto the outlines: facade points (1–6 m up, 3–25 m from a camera) against the nearest outline edge
segs = []
for b in B['buildings']:
    p = np.array(b['pts']).reshape(-1, 2); p = np.vstack([p, p[:1]])
    for i in range(len(p) - 1): segs.append((p[i], p[i + 1], b['id'], i))
S0 = np.array([s_[0] for s_ in segs]); S1 = np.array([s_[1] for s_ in segs])
gnd = lid(LG, Pg[:, 0], Pg[:, 2])
dcam, _ = cKDTree(camg[:, [0, 2]]).query(Pg[:, [0, 2]])
fac = Pg[(Pg[:, 1] - gnd > 10) & (Pg[:, 1] - gnd < 60) & (dcam > 30) & (dcam < 250)][:, [0, 2]]
def seg_dist(q):
    d = S1 - S0; tt = np.clip(((q[:, None, :] - S0) * d).sum(-1) / (d * d).sum(-1), 0, 1)
    foot = S0 + tt[..., None] * d; dist = np.linalg.norm(q[:, None, :] - foot, axis=-1); j = dist.argmin(1)
    return dist[np.arange(len(q)), j], foot[np.arange(len(q)), j]
shift, rot = np.zeros(2), 0.0
cen = camg[:, [0, 2]].mean(0)
sub = fac[np.random.default_rng(0).choice(len(fac), min(len(fac), 4000), replace=False)] if len(fac) else fac
for it in range(12):
    c_, s_ = math.cos(rot), math.sin(rot)
    q = (sub - cen) @ np.array([[c_, s_], [-s_, c_]]) + cen + shift
    dist, foot = seg_dist(q)
    ok = dist < 25
    if ok.sum() < 30: break
    # rigid 2D step on the inliers: turn by the best-fit angle, slide by the mean gap (damped)
    _, R2b, _ = fit(q[ok], foot[ok]); rot += math.atan2(R2b[1, 0], R2b[0, 0]) * 0.7
    shift += (foot[ok].mean(0) - q[ok].mean(0)) * 0.7
print(f'facade points {len(fac)}; nudge onto the outlines: {np.linalg.norm(shift) / 10:.2f} m, {math.degrees(rot):.2f}°; '
      f'facade points within 0.5 m of a wall: {(dist < 5).mean() * 100:.0f}% (was {(seg_dist(sub)[0] < 5).mean() * 100:.0f}%)')
if MERGED: rot, shift = 0.0, np.zeros(2)                        # each group is on its houses already
c_, s_ = math.cos(rot), math.sin(rot)
Rn = np.array([[c_, 0, -s_], [0, 1, 0], [s_, 0, c_]])           # same rotation in 3D about y (x,z plane)
Tn = np.array([cen[0], 0, cen[1]]) - Rn @ np.array([cen[0], 0, cen[1]]) + np.array([shift[0], 0, shift[1]])
A = Rn @ A; tvec = Rn @ tvec + Tn
to_game = lambda X: (A @ np.atleast_2d(X).T).T + tvec
to_colmap = lambda g: (np.linalg.inv(A) @ (np.atleast_2d(g) - tvec).T).T
Pg = to_game(pts3); camg = np.array([to_game(cam_c[p])[0] for p in pids])
M4 = np.eye(4); M4[:3, :3] = A; M4[:3, 3] = tvec
json.dump({'matrix': [float(v) for v in M4.T.ravel()], 'camera_height_m': cam_h / 10}, open(os.path.join(OUT, 'align.json'), 'w'))
Ai = np.linalg.inv(A); Ai /= np.cbrt(abs(np.linalg.det(Ai)))     # every photo's place, and game direction → panorama direction (walls_cars.py)
json.dump({p: {'at': [round(float(v), 2) for v in camg[k]], 'R': [round(float(v), 6) for v in (cam_q[p] @ Ai).ravel()], 'road': round(float(camg[k][1] - cam_h), 2)} for k, p in enumerate(pids)}, open(os.path.join(OUT, 'cams.json'), 'w'))

# ------------------------------------------------------------------ 2. heights from the photos (and lidar)
# the photo model leans ~1° against the lidar: how far it sits above it, from the road under the panoramas near (x, z)
lean_i = camg[:, 1] - cam_h - lid(LG, camg[:, 0], camg[:, 2])
def lean(x, z):
    w = np.exp(-((camg[:, 0] - x) ** 2 + (camg[:, 2] - z) ** 2) / (2 * 150 ** 2)) + 1e-9
    return float((w * lean_i).sum() / w.sum())
CARS = cars(NAME); CY = [float(lid(LG, x, z)[0]) + lean(x, z) for x, z, _ in CARS]
tree = cKDTree(Pg[:, [0, 2]])
for b in B['buildings']:
    p = np.array(b['pts']).reshape(-1, 2)
    up_ = lean(*p.mean(0))                                       # lidar heights into the photos' frame
    for k in ('ground', 'eave', 'top'): b[k] += up_
    cx_, cz_ = p.mean(0); rad = np.linalg.norm(p - [cx_, cz_], axis=1).max() + 10
    idx = tree.query_ball_point([cx_, cz_], rad)
    near = Pg[idx]
    bs = [s_ for s_ in segs if s_[2] == b['id']]
    if len(near) and bs:
        a0 = np.array([s_[0] for s_ in bs]); a1 = np.array([s_[1] for s_ in bs])
        dd = a1 - a0; tt = np.clip(((near[:, None, [0, 2]] - a0) * dd).sum(-1) / (dd * dd).sum(-1), 0, 1)
        dist = np.linalg.norm(near[:, None, [0, 2]] - (a0 + tt[..., None] * dd), axis=-1).min(1)
        onwall = near[(dist < 6) & (near[:, 1] > b['ground'] + 15)]
    else: onwall = np.zeros((0, 3))
    lidar_roof = b['top'] - b['ground'] > 28                    # the 2018 lidar saw a roof here
    if len(onwall) >= 15:
        b['eave_photo'] = float(np.percentile(onwall[:, 1], 90))
    b['wall_top'] = b['eave'] if lidar_roof else b.get('eave_photo', b['ground'] + 30)
    if lidar_roof and 'eave_photo' in b and abs(b['eave_photo'] - b['eave']) < 12: b['wall_top'] = 0.5 * (b['eave'] + b['eave_photo'])
    b['wall_top'] = float(np.clip(b['wall_top'], b['ground'] + 24, b['ground'] + 140))
    b['roof_top'] = b['top'] if lidar_roof else b['wall_top'] + 18     # 1.8 m roof rise where nothing measured it
    b['measured'] = 'lidar' if lidar_roof else ('photos' if 'eave_photo' in b else 'none')
print('wall tops:', collections.Counter(b['measured'] for b in B['buildings']), '; wall height median',
      f"{np.median([(b['wall_top'] - b['ground']) / 10 for b in B['buildings']]):.1f} m")

# ------------------------------------------------------------------ 3. wall textures
rig = {}
for f in os.listdir(os.path.join(D, 'rigmask')):
    if f.endswith('.png'): rig[f[:-4]] = np.asarray(Image.open(os.path.join(D, 'rigmask', f))) > 127
labs = {}
def label(p):
    """What Mapillary recognised there (mapillary_labels.py): 3 sky, 4 tree, 5 pole, 6 thing, 7 person, 8 vehicle, 9 the survey car."""
    if p not in labs:
        f = os.path.join(D, 'labels', f'{p}.png'); labs[p] = np.asarray(Image.open(f)) if os.path.exists(f) else None
    return labs[p]
imgs = {}
def pano(p):
    if p not in imgs:
        if len(imgs) > 24: imgs.pop(next(iter(imgs)))
        imgs[p] = np.asarray(Image.open(os.path.join(D, 'pano', f'{p}.jpg')).convert('RGB'))
    return imgs[p]
def sample(img, px, py):
    return np.stack([ndimage.map_coordinates(img[..., c], [py, px % img.shape[1]], order=1, mode='wrap') for c in range(3)], -1)
def carry(tex, ok):
    """Fill what isn't ok from the colours around it, smoothly (halving the picture until every hole closes)."""
    if min(ok.shape) < 2: return np.broadcast_to(np.median(tex[ok], 0) if ok.any() else np.float32([180, 170, 160]), tex.shape).copy()
    h, w = ok.shape; H2, W2 = (h + 1) // 2, (w + 1) // 2; t = np.zeros((H2, W2, 3), np.float32); n = np.zeros((H2, W2), np.float32)
    for a in (0, 1):
        for b in (0, 1): q, k = tex[a::2, b::2], ok[a::2, b::2]; t[:q.shape[0], :q.shape[1]] += q * k[..., None]; n[:q.shape[0], :q.shape[1]] += k
    small = carry(t / np.maximum(n, 1)[..., None], n > 0); up = np.stack([ndimage.zoom(small[..., c], 2, order=1, grid_mode=True, mode='nearest')[:h, :w] for c in range(3)], -1)
    return np.where(ok[..., None], tex, up)
def blocked(cam2, pts2, own):
    """2D: does the segment camera → point cross any outline edge (except the wall itself)?"""
    a = cam2[None, None, :]; bq = pts2[:, None, :]; c0 = S0[None]; c1 = S1[None]
    def cross(u, v): return u[..., 0] * v[..., 1] - u[..., 1] * v[..., 0]
    r = bq - a; s_ = c1 - c0; den = cross(r, s_)
    with np.errstate(divide='ignore', invalid='ignore'):
        t = cross(c0 - a, s_) / den; u = cross(c0 - a, r) / den
    hit = (t > 0.0) & (t < 0.985) & (u >= 0) & (u <= 1) & (np.abs(den) > 1e-9)
    hit[:, own] = False
    return hit.any(1)
def agree(a0, a1, nrm, y0, H_, own):
    """Where a wall without 3D points really stands: slid −2.8 to +1.8 m, the place where the best photos of it show the same picture.
    → (slide, how well they agree there (−1–1), or None when fewer than two photos see it)"""
    nu, nv = max(8, int(np.linalg.norm(a1 - a0) / 0.6)), max(8, int(H_ / 0.6)); u, v = [g.ravel() for g in np.meshgrid((np.arange(nu) + 0.5) / nu, (np.arange(nv) + 0.5) / nv)]
    mid = (a0 + a1) / 2; rel = cam2 - mid; d = np.linalg.norm(rel, axis=1); cs = rel @ nrm / np.maximum(d, 1e-6)
    order = [j for j in np.argsort(d / np.maximum(cs, 0.05)) if cs[j] > 0.3 and d[j] < 350][:12]; js = []
    for j in order:                                                      # up to four, from places at least 2 m apart, that see most of it
        if all(np.linalg.norm(cam2[j] - cam2[k]) > 20 for k in js) and (~blocked(cam2[j], a0 + np.linspace(.1, .9, 5)[:, None] * (a1 - a0) + nrm * 0.5, own)).mean() > 0.7: js.append(j)
        if len(js) == 4: break
    best = None
    for sl in np.arange(-28, 18.1, 2.0):
        X = np.stack([a0[0] + u * (a1[0] - a0[0]) + nrm[0] * sl, y0 + v * H_, a0[1] + u * (a1[1] - a0[1]) + nrm[1] * sl], -1); Xc = to_colmap(X); cols, oks = [], []
        for j in js:
            pid = pids[j]; q = Xc - cam_c[pid]; dp = (q / np.linalg.norm(q, axis=1)[:, None]) @ cam_q[pid].T; lb = label(pid); img = pano(pid); h, w = img.shape[:2]
            fx, fy = np.arctan2(dp[:, 0], dp[:, 2]) / (2 * math.pi) + 0.5, 0.5 - np.arcsin(np.clip(-dp[:, 1], -1, 1)) / math.pi
            cols.append(ndimage.map_coordinates(img[..., 1], [fy * h - 0.5, (fx * w - 0.5) % w], order=1, mode='wrap', output=np.float32)); oks.append(lb[np.clip((fy * lb.shape[0]).astype(int), 0, lb.shape[0] - 1), (fx * lb.shape[1]).astype(int) % lb.shape[1]] == 2)
        r = []
        for a in range(len(js)):
            for b in range(a):
                m = oks[a] & oks[b]
                if m.sum() < 0.25 * len(u): continue
                p, q = cols[a][m] - cols[a][m].mean(), cols[b][m] - cols[b][m].mean(); sp, sq = p.std(), q.std()
                r.append(0.5 if max(sp, sq) < 9 else float((p * q).mean() / max(sp * sq, 1e-3)))          # both plain: fine anywhere
        if r and (best is None or np.mean(r) - 0.004 * abs(sl) > best[2]): best = (float(sl), float(np.mean(r)), float(np.mean(r) - 0.004 * abs(sl)))
    return best[:2] if best else None
PX = CM / 10                                                    # game units per texel
walls, nw, GLIMPSE, AG = [], 0, {}, []                                   # GLIMPSE: the colour of houses only partly seen
cam2 = camg[:, [0, 2]]
# the fences closing the gaps between houses, textured the same way (1.9 m high)
FENCES = []
for k, (f0, f1) in enumerate(fences(B['buildings'], cam2)):
    gy = float(lid(LG, *((f0 + f1) / 2))[0]) + lean(*((f0 + f1) / 2))
    FENCES.append({'id': -1 - k, 'pts': [float(v) for v in (*f0, *f1)], 'ground': gy, 'wall_top': gy + 19, 'fence': True})
print(f'{len(FENCES)} fences between houses')
ROOFS = roofs(NAME)                                             # measured: each wall then reaches exactly to its roof
for b in B['buildings'] + FENCES:
    p = np.array(b['pts']).reshape(-1, 2); R = ROOFS.get(b['id'])
    area2 = 0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])   # >0: counter-clockwise in x,z
    edges = [(i, p[i], p[(i + 1) % len(p)], None) for i in range(len(p))]
    if R: edges += [(100 + k, a, c, (n, lo, hi)) for k, (a, c, n, lo, hi) in enumerate(R.steps())]   # upper storeys, set back over a lower roof
    def points(a0, a1, along, nrm, lo, hi):
        """The photos' own 3D points on a wall: how far off the mapped line each is."""
        L_ = np.linalg.norm(a1 - a0); q = Pg[tree.query_ball_point((a0 + a1) / 2, L_ / 2 + 20)]; r = q[:, [0, 2]] - a0; t_al, off = r @ along, r @ nrm
        return off[(t_al > 2) & (t_al < L_ - 2) & (np.abs(off) < 15) & (q[:, 1] > lo) & (q[:, 1] < hi)]
    N_, T_ = [], []                                                 # how far the measured walls say this house sits off the map
    for i, a0, a1, step in edges if not b.get('fence') else []:
        Lw = np.linalg.norm(a1 - a0)
        if Lw < 15 or step: continue
        along = (a1 - a0) / Lw; nrm = np.array([along[1], -along[0]]) * (1 if area2 > 0 else -1); off = points(a0, a1, along, nrm, b['ground'] + 8, b['wall_top'])
        if len(off) >= max(40, Lw * 1.5): N_.append(nrm); T_.append(np.median(off))
    slide = np.linalg.solve(np.array(N_).T @ N_ + 0.3 * np.eye(2), np.array(N_).T @ T_) if N_ else np.zeros(2)
    for i, a0, a1, step in edges:
        Lw = np.linalg.norm(a1 - a0)
        if Lw < (6 if b.get('fence') else 15): continue                                    # under 1.5 m: a jog, skip
        along = (a1 - a0) / Lw
        nrm = np.array([along[1], -along[0]]) * (1 if area2 > 0 else -1) if step is None else step[0]   # outward
        own = [k for k, s_ in enumerate(segs) if s_[2] == b['id'] and (step or s_[3] == i)]
        mid_ = (a0 + a1) / 2 + nrm * 10
        base_y = min(float(lid(LG, *(q + nrm * 6))[0]) for q in (a0 * 0.9 + a1 * 0.1, (a0 + a1) / 2, a0 * 0.1 + a1 * 0.9)) + lean(*mid_) - 2   # the ground in front of it, 20 cm down
        wtop = b['wall_top']
        if step: base_y, wtop = b['ground'] + step[1] - 3, b['ground'] + step[2]
        elif R and (line := R.over_wall(a0, a1, nrm)): wtop = b['ground'] + float(np.clip(np.percentile(line[1], 98), 22, 160))
        H_ = wtop - base_y
        if H_ < 5: continue
        # where the photos actually see this wall: their 3D points within ±1.5 m of it, along its length and height.
        # Too few: the wall isn't seen (a side behind a fence, a back yard) — no photo texture. Enough: slide the wall
        # to the points' median offset (the map's outlines are off by up to a metre or two).
        mid = (a0 + a1) / 2
        off = points(a0, a1, along, nrm, base_y + 2 if step else b['ground'] + 8, wtop); support = len(off)
        weak = not b.get('fence') and support < (12 if step else max(40, Lw * 1.5))            # a plain wall or garage door gives few points: placed with its house, textured only where a photo shows "building"
        if weak and label(pids[0]) is None: continue
        shift_n = 0.0 if b.get('fence') else float(nrm @ slide) if weak else float(np.median(off))
        if weak:
            fit_ = agree(a0 + nrm * shift_n, a1 + nrm * shift_n, nrm, base_y + 2, H_ - 2, own); AG.append(fit_[1] if fit_ else np.nan)
            if fit_ is None or fit_[1] < 0.35: continue                          # the photos show different things there (mostly the next house), or only one sees it
            shift_n += fit_[0]
        a0, a1 = a0 + nrm * shift_n, a1 + nrm * shift_n
        nu, nv = max(2, int(Lw / PX)), max(2, int(H_ / PX))
        # cameras in front of this wall, near enough
        rel = cam2 - (a0 + a1) / 2
        front = [j for j in range(len(pids)) if rel[j] @ nrm > 10 and np.linalg.norm(rel[j]) < 400]
        if not front: continue
        us = (np.arange(nu) + 0.5) / nu; vs = (np.arange(nv) + 0.5) / nv
        base2 = a0[None] + us[:, None] * (a1 - a0)[None]                       # texel columns on the ground
        vis = {j: ~blocked(cam2[j], base2 + nrm * 0.5, own) for j in front}     # per column, per camera
        uu, vv = np.meshgrid(us, vs)                                            # (nv, nu), v from the bottom
        Xg = np.stack([a0[0] + uu * (a1[0] - a0[0]), base_y + vv * H_, a0[1] + uu * (a1[1] - a0[1])], -1).reshape(-1, 3)
        Xc = to_colmap(Xg)
        cand, expo = [], []; skyish = np.zeros(len(Xg), int)                            # how many photos see sky there
        for j in front:
            pid = pids[j]; Cc = cam_c[pid]; Q = cam_q[pid]
            v_ = Xc - Cc; dist = np.linalg.norm(v_, axis=1); dp = (v_ / dist[:, None]) @ Q.T
            lon = np.arctan2(dp[:, 0], dp[:, 2]); lat = np.arcsin(np.clip(-dp[:, 1], -1, 1))
            img = pano(pid); ph, pw = img.shape[:2]
            px = (lon / (2 * math.pi) + 0.5) * pw - 0.5; py = (0.5 - lat / math.pi) * ph - 0.5
            rm = rig.get(meta[pid]['sequence'])
            okr = np.ones(len(px), bool) if rm is None else ~rm[np.clip((py / ph * rm.shape[0]).astype(int), 0, rm.shape[0] - 1), (px / pw * rm.shape[1]).astype(int) % rm.shape[1]]
            ok = okr & np.tile(vis[j], nv)
            cosang = np.abs(((Xg[:, [0, 2]] - cam2[j]) / np.maximum(np.linalg.norm(Xg[:, [0, 2]] - cam2[j], axis=1)[:, None], 1e-6)) @ nrm)
            ok &= cosang > 0.22                                         # up to 77° off head-on, past 60° only where nothing better exists (side walls between houses)
            score = np.where(ok, np.linalg.norm(Xg - camg[j], axis=1) / np.maximum(cosang, 0.2) + (cosang < 0.5) * 5e4, np.inf)
            nb = [k for k, (cx, cz, _) in enumerate(CARS) if min(np.linalg.norm(cam2[j] - [cx, cz]), np.linalg.norm(mid_ - [cx, cz])) < 120]
            if (lb := label(pid)) is not None:
                at = lb[np.clip((py / ph * lb.shape[0]).astype(int), 0, lb.shape[0] - 1), (px / pw * lb.shape[1]).astype(int) % lb.shape[1]]
                skyish += okr & np.tile(vis[j], nv) & (at == 3); score = np.where((at >= 3) | (weak & (at != 2)), np.inf, np.where(at != (0 if b.get('fence') else 2), score + 1e5, score))   # only the house itself; the ground in front of it last
            elif nb: score = np.where(through_car(camg[j], Xg[:, 0], Xg[:, 1], Xg[:, 2], [CARS[k] for k in nb], [CY[k] for k in nb]), score + 1e6, score)   # a parked car in the way: last resort
            good = np.flatnonzero(score < 9e4); good = good[:: max(1, len(good) // 400)]                        # an underexposed or blown-out photo counts less
            lum = float(np.median(sample(img, px[good], py[good]))) if len(good) > 20 else 110.0; expo.append(float(np.clip(lum / 75, 0.25, 1) if lum < 225 else 0.35))
            cand.append((j, px, py, score))
        # one photo for as much of the wall as it can give (close, head-on, nothing in the way), then the next for what is
        # left: mixing photos texel by texel tears everything that isn't flat (porches, frames, eaves)
        sc = np.stack([c[3] for c in cand]).reshape(len(cand), -1); col = np.zeros((len(Xg), 3), np.float32); seen = np.zeros(len(Xg), bool)
        for lim in (9e4, 1e12):                                                  # the second round: whatever else there is
            use = np.where(sc < lim, 1 / np.maximum(sc, 1), 0); use = np.where(sc >= 9e4, 1e-6, use) * (sc < lim) * np.array(expo)[:, None]
            while not seen.all():
                g = (use * ~seen).sum(1); c = int(g.argmax()); m = ~seen & (use[c] > 0)
                if m.sum() < 0.004 * len(Xg): break
                j, px, py, _ = cand[c]; new = sample(pano(pids[j]), px[m], py[m])
                ok2 = seen & (use[c] > 0)                                         # match its light to what is there already, next to the gap first
                by = ok2 & ndimage.binary_dilation(m.reshape(nv, nu), iterations=16).ravel(); both = np.flatnonzero(by if by.sum() > 300 else ok2)
                if len(both) > 200:
                    both = both[:: max(1, len(both) // 3000)]; new = new * np.clip((np.median(col[both], 0) + 4) / (np.median(sample(pano(pids[j]), px[both], py[both]), 0) + 4), 0.6, 1.7)
                col[m] = new; seen |= m
        tex = col.reshape(nv, nu, 3)[::-1]                                       # image row 0 = top of the wall
        seen_img = seen.reshape(nv, nu)[::-1]
        if weak and 0.01 < seen_img.mean() and b['id'] >= 0: GLIMPSE.setdefault(b['id'], []).append((int(seen_img.sum()), *np.median(tex[seen_img], 0).round().astype(int).tolist()))
        if b.get('fence') and label(pids[0]) is not None and (sc.min(0) < 9e4).mean() < 0.35: continue     # no fence in the photos there
        if seen_img.mean() < (0.4 if weak else 0.15): continue                   # nobody saw this wall: leave it out
        # hidden in every photo (a tree, a car): the wall's colours around it carry on; open sky stays open
        fill = carry(tex, seen_img); band = tex[seen_img]; flat = np.median(band, 0); away = ndimage.distance_transform_edt(~seen_img)[..., None] * CM / 100   # m from anything photographed
        near_ = np.exp(-(away / 0.35) ** 2); grain_ = ndimage.gaussian_filter(np.random.default_rng(nw).normal(0, 1, seen_img.shape), 0.8)[..., None] * 9
        tex = np.where(seen_img[..., None], tex, fill * near_ + flat * (1 - near_) + grain_)     # past that: plain stucco in the wall's own colour, no smears
        if label(pids[0]) is not None: seen_img = seen_img | (skyish.reshape(nv, nu)[::-1] < 2)
        fn = f"{b['id']}_{i}.jpg"
        Image.fromarray(tex.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, 'tex', fn), quality=88)
        Image.fromarray((seen_img * 255).astype(np.uint8)).save(os.path.join(OUT, 'tex', fn[:-4] + '_seen.png'))  # photographed texels (the rest is filler)
        walls.append({'b': b['id'], 'i': i, 'a': [float(a0[0]), float(a0[1])], 'c': [float(a1[0]), float(a1[1])], 'y0': base_y, 'y1': wtop,
                      'tex': fn, 'seen': round(float(seen_img.mean()), 2), 'support': support, 'shift_m': round(shift_n / 10, 2),
                      'n': [float(nrm[0]), float(nrm[1])], **({'step': 1} if step else {}), **({'weak': 1} if weak else {})})
        nw += 1
    print(f"building {b['id']}: {sum(1 for w in walls if w['b'] == b['id'])} walls", flush=True)
json.dump({'name': NAME, 'centre': B['centre'], 'cmPerPixel': CM, 'walls': walls, 'glimpse': {k: max(v)[1:] for k, v in GLIMPSE.items()},
           'road': [[round(float(c[0]), 1), round(float(c[2]), 1), round(float(c[1] - cam_h), 1)] for c in camg],  # the road under each photo, this frame

           'buildings': [{k: b[k] for k in ('id', 'pts', 'ground', 'wall_top', 'roof_top', 'measured')} for b in B['buildings']]},
          open(os.path.join(OUT, 'walls.json'), 'w'))
print(f'plain walls placed by agreement: {np.mean(np.array(AG) >= 0.35) * 100:.0f}% of {len(AG)}, {np.isnan(AG).sum()} seen by one photo or none')
print(f'DONE {nw} textured walls on {len({w["b"] for w in walls})} buildings')
