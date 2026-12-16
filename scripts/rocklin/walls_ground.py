"""
Walls, step 3 — an area's own ground (road, sidewalks, driveways, front yards), straight from its street panoramas.

Every few centimetres of ground is copied from the closest panorama that saw it, unless that one disagrees with what
the others agree on there (a passing car, a person): then the next closest. Low frequencies are matched between photos
(asphalt looks lighter at a glancing angle), detail is never blended. Heights are the lidar ground; the photo model's
own lean (~1°) is taken out with the road level under each panorama. Where nobody saw the ground (under a parked car,
behind a house) the texture is see-through.

  <geo venv>/bin/python scripts/rocklin/walls_ground.py <name> <pilot dir> [cm per pixel=4] [reach m=17]

Reads what walls_build.py reads plus its align.json and walls.json. Writes ~/RocklinData/walls/<name>/ground/:
ground.png (RGBA, north up), ground.json (bounds in game units, cm per pixel), and base.jpg (a quick look).
"""
import json, math, os, sys, collections
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from walls_spots import cars, through_car

NAME, D = sys.argv[1], sys.argv[2]
CM = float(sys.argv[3]) if len(sys.argv) > 3 else 4.0
REACH = (float(sys.argv[4]) if len(sys.argv) > 4 else 17.0) * 10
W = os.path.expanduser(f'~/RocklinData/walls/{NAME}'); OUT = os.path.join(W, 'ground'); os.makedirs(OUT, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None
M = np.array(json.load(open(f'{W}/align.json'))['matrix']).reshape(4, 4).T; A, T = M[:3, :3], M[:3, 3]; Ai = np.linalg.inv(A)
cam_h = json.load(open(f'{W}/align.json'))['camera_height_m'] * 10
B = json.load(open(f'{W}/walls.json'))['buildings']
L = np.load(f'{W}/lidar.npz'); LG, LX0, LZ0, LC = L['ground'], float(L['x0']), float(L['z0']), float(L['cell'])
meta = json.load(open(f'{D}/meta.json'))
lid = lambda x, z: ndimage.map_coordinates(LG, [(z - LZ0) / LC - 0.5, (x - LX0) / LC - 0.5], order=1, mode='nearest')
to_game = lambda X: (A @ np.atleast_2d(X).T).T + T
def qrot(w, x, y, z):
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def Ry(deg):
    a = math.radians(deg); return np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])

# panoramas: centre and orientation, as in walls_build.py
C, Qs = collections.defaultdict(list), collections.defaultdict(list)
for a in [l.split() for l in open(f'{D}/colmap/sparse/0/images.txt') if not l.startswith('#')][0::2]:
    if len(a) < 10: continue
    R = qrot(*map(float, a[1:5])); t = np.array(list(map(float, a[5:8]))); pid, k = a[9][:-4].rsplit('_', 1)
    C[pid].append(-R.T @ t); Qs[pid].append(Ry(int(k) * 45) @ R)
pids = [p for p in C if p in meta and len(C[p]) >= 3]
cc = np.array([np.mean(C[p], 0) for p in pids]); G = to_game(cc)
def avg(Rs):
    U, _, Vt = np.linalg.svd(sum(Rs)); return U @ np.diag([1, 1, np.linalg.det(U @ Vt)]) @ Vt
Q = [avg(Qs[p]) for p in pids]
# the automatic rig masks also hide the road (it looks the same in every photo); a hand-drawn one of the survey truck
# (rigmask_marker_truck.png, whole panorama, white = truck) wins where the area has it
if os.path.exists(f'{D}/rigmask_marker_truck.png'):
    rig = collections.defaultdict(lambda m=np.asarray(Image.open(f'{D}/rigmask_marker_truck.png').convert('L')) > 127: m)
else: rig = {f[:-4]: np.asarray(Image.open(f'{D}/rigmask/{f}')) > 127 for f in os.listdir(f'{D}/rigmask') if f.endswith('.png')}
LB = {}
def label(i):
    """What Mapillary recognised there (mapillary_labels.py): 4 tree or shrub, 5 pole, 6 thing, 7 person, 8 vehicle …"""
    if i not in LB: f = f'{D}/labels/{pids[i]}.png'; LB[i] = np.asarray(Image.open(f)) if os.path.exists(f) else None
    return LB[i]
IM = {}
def pano(i):
    if i not in IM: IM[i] = np.asarray(Image.open(f'{D}/pano/{pids[i]}.jpg').convert('RGB'))
    return IM[i]
# how far the photo model sits above the lidar, under each panorama: its lean, taken out where we look things up
lean = G[:, 1] - cam_h - lid(G[:, 0], G[:, 2])
def leanAt(x, z):
    w = np.exp(-((x[..., None] - G[:, 0]) ** 2 + (z[..., None] - G[:, 2]) ** 2) / (2 * 150 ** 2)) + 1e-9
    return (w * lean).sum(-1) / w.sum(-1)

PX = CM / 10
X0, Z0 = math.floor((G[:, 0].min() - REACH) / 10) * 10, math.floor((G[:, 2].min() - REACH) / 10) * 10
X1, Z1 = G[:, 0].max() + REACH, G[:, 2].max() + REACH
print(f'{len(pids)} panoramas; ground {(X1 - X0) / 10:.0f} × {(Z1 - Z0) / 10:.0f} m; photo model {np.median(lean) / 10:.2f} m off the lidar (spread {lean.std() / 10:.2f})')
# coarse grid (20 cm): heights, house footprints, and which texels each panorama can see past the houses
LO = 2.0; nx, nz = int((X1 - X0) / LO), int((Z1 - Z0) / LO)
gx, gz = np.meshgrid(X0 + (np.arange(nx) + 0.5) * LO, Z0 + (np.arange(nz) + 0.5) * LO)
Y = lid(gx.ravel(), gz.ravel()).reshape(nz, nx).astype(np.float32)
Yl = np.zeros_like(Y)
for r in range(0, nz, 64): Yl[r:r + 64] = Y[r:r + 64] + leanAt(gx[r:r + 64], gz[r:r + 64])
city = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1', 'rocklin.json')))['buildings']
have = {b['id'] for b in B}                                                             # plus the neighbours' outlines
B = B + [{'pts': pts} for i, (_, _, pts) in enumerate(city) if i not in have and min(pts[0::2]) < X1 and max(pts[0::2]) > X0 and min(pts[1::2]) < Z1 and max(pts[1::2]) > Z0]
house = Image.new('L', (nx, nz)); d = ImageDraw.Draw(house)
for b in B: p = np.array(b['pts']).reshape(-1, 2); d.polygon([((x - X0) / LO, (z - Z0) / LO) for x, z in p], fill=255)
house = np.asarray(house) > 0; solid = ndimage.binary_erosion(house, iterations=4)     # 0.8 m in: outlines are that loose

def project(i, x, y, z):
    v = (Ai @ (np.stack([x, y, z]) - T[:, None])).T - cc[i]; n = np.linalg.norm(v, axis=1); dp = (v / n[:, None]) @ Q[i].T
    lon = np.arctan2(dp[:, 0], dp[:, 2]); lat = np.arcsin(np.clip(-dp[:, 1], -1, 1)); im = pano(i); h, w = im.shape[:2]
    u, vv = (lon / (2 * math.pi) + 0.5) * w - 0.5, (0.5 - lat / math.pi) * h - 0.5
    rm = rig[meta[pids[i]]['sequence']] if isinstance(rig, collections.defaultdict) else rig.get(meta[pids[i]]['sequence']); ok = lat > math.radians(-62)
    veg = np.zeros(len(u), np.float32)
    if (lb := label(i)) is not None:
        at = lb[np.clip((vv / h * lb.shape[0]).astype(int), 0, lb.shape[0] - 1), (u / w * lb.shape[1]).astype(int) % lb.shape[1]]
        ok &= ~np.isin(at, (2, 3, 5, 6, 7, 8)); veg = np.where(at == 4, 1000, 0).astype(np.float32)      # plants only where no photo shows the ground behind them
    if rm is not None: ok &= ~rm[np.clip((vv / h * rm.shape[0]).astype(int), 0, rm.shape[0] - 1), (u / w * rm.shape[1]).astype(int) % rm.shape[1]]
    return ok, u, vv, veg
def sample(im, u, v, blur=0):
    h, w = im.shape[:2]; u = u % w; v = np.clip(v, 0, h - 2); i, j = u.astype(int), v.astype(int); fu, fv = (u - i)[:, None], (v - j)[:, None]; i2 = (i + 1) % w
    return ((im[j, i] * (1 - fu) + im[j, i2] * fu) * (1 - fv) + (im[j + 1, i] * (1 - fu) + im[j + 1, i2] * fu) * fv).astype(np.float32)

CARS = cars(NAME); CY = [float(lid(np.array([x]), np.array([z]))[0]) for x, z, _ in CARS]
CL = [float(leanAt(np.array([x]), np.array([z]))[0]) for x, z, _ in CARS]
def low(i):
    """Panorama i's view of the ground within reach, at 20 cm."""
    i0, i1 = max(0, int((G[i, 0] - REACH - X0) / LO)), min(nx, int((G[i, 0] + REACH - X0) / LO)); j0, j1 = max(0, int((G[i, 2] - REACH - Z0) / LO)), min(nz, int((G[i, 2] + REACH - Z0) / LO))
    x, z = gx[j0:j1, i0:i1], gz[j0:j1, i0:i1]; dist = np.hypot(x - G[i, 0], z - G[i, 2])
    ok = dist < REACH
    # blocked by a house: march from the camera towards each texel over the footprints
    S = 40; t = (np.arange(S) + 0.5) / S
    for q in t:
        ci = ((G[i, 0] + (x - G[i, 0]) * q - X0) / LO).astype(int).clip(0, nx - 1); cj = ((G[i, 2] + (z - G[i, 2]) * q - Z0) / LO).astype(int).clip(0, nz - 1)
        ok &= ~solid[cj, ci]
    nb = [k for k, (cx, cz, _) in enumerate(CARS) if math.hypot(cx - G[i, 0], cz - G[i, 2]) < REACH + 30]   # nor seen past a parked car
    if nb: ok &= ~through_car(G[i], x, Yl[j0:j1, i0:i1], z, [CARS[k] for k in nb], [CY[k] + CL[k] for k in nb])
    f = ok.ravel(); col = np.zeros((f.size, 3), np.float32)
    o, u, v, veg = project(i, x.ravel()[f], Yl[j0:j1, i0:i1].ravel()[f], z.ravel()[f])
    im = pano(i); s = np.zeros((f.sum(), 3), np.float32)
    for du, dv in ((-4, 0), (4, 0), (0, -2), (0, 2), (0, 0)): s += sample(im, u + du, v + dv) / 5
    col[f] = s; f2 = f.copy(); f2[f] = o; dist = dist.ravel().copy(); dist[f] += veg; dist = dist.reshape(x.shape)
    return (j0, j1, i0, i1), col.reshape(*x.shape, 3), f2.reshape(x.shape), dist
with ThreadPoolExecutor(8) as ex: V = list(ex.map(low, range(len(pids))))
# what the nearest 7 views agree on, per 20 cm
K = 7; near = np.full((K, nz, nx), np.inf, np.float32); cols = np.full((K, nz, nx, 3), np.nan, np.float32)
for (j0, j1, i0, i1), c, ok, dist in V:
    dd = np.where(ok, dist, np.inf).astype(np.float32); cur = c.copy()
    for k in range(K):
        n, cl = near[k, j0:j1, i0:i1], cols[k, j0:j1, i0:i1]; m = dd < n
        n[m], dd[m] = dd[m], n[m].copy(); tmp = cl[m].copy(); cl[m] = cur[m]; cur[m] = tmp
seen = np.isfinite(near[0]); cols[(near >= 1000) & (near[:1] < 1000)] = np.nan
with np.errstate(all='ignore'):
    base = np.nanmedian(cols, 0); spread = np.nanmedian(np.abs(cols - base).mean(-1), 0)
base = np.where(seen[..., None], base, 0).astype(np.float32); spread = np.where(seen, spread, 99)
# under and behind parked cars nobody saw the ground: carry the colours around it in (the game parks a car there)
hid = np.zeros((nz, nx), bool)
for cx, cz, a in CARS:
    u, v = (gx - cx) * math.cos(a) + (gz - cz) * math.sin(a), -(gx - cx) * math.sin(a) + (gz - cz) * math.cos(a); hid |= (np.abs(u) < 45) & (np.abs(v) < 45)
hid &= ~seen & ~house; fl, w = base * seen[..., None], seen.astype(np.float32); filled = np.zeros_like(base); got = np.zeros((nz, nx), bool)
for sg in (1.5, 3, 6, 12, 24):
    dn = ndimage.gaussian_filter(w, sg); c = ndimage.gaussian_filter(fl, (sg, sg, 0)) / np.maximum(dn, 1e-6)[..., None]; m = hid & ~got & (dn > 0.08); filled[m] = c[m]; got |= m
grain = np.random.default_rng(1).normal(0, 3, (nz, nx, 1)); base[got] = (filled + grain)[got]; seen |= got; spread[got] = 0
Image.fromarray(base.clip(0, 255).astype(np.uint8)).save(f'{OUT}/base.jpg', quality=88)
Image.fromarray((np.clip(spread * 4, 0, 255)).astype(np.uint8)).save(f'{OUT}/spread.jpg')
print(f'seen {seen.mean() * 100:.0f}% of the box, {(seen & ~house).sum() * 0.04:.0f} m² of open ground; views disagree (> 20/255) on {(spread[seen] > 20).mean() * 100:.0f}%', flush=True)
if '--quick' in sys.argv: sys.exit()
np.savez_compressed(f'{OUT}/low.npz', base=base, spread=spread, seen=seen, house=house)

# brightness of each panorama against what they agree on, over 1 m
SIG = 10 / LO
def gain(i):
    (j0, j1, i0, i1), c, ok, dist = V[i]; b = base[j0:j1, i0:i1]; m = (ok & (np.abs(c - b).mean(-1) < 45)).astype(np.float32)
    g = ndimage.gaussian_filter; den = g(m, SIG)[..., None] + 1e-3
    return np.clip((g(b * m[..., None], (SIG, SIG, 0)) / den + 4) / (g(c * m[..., None], (SIG, SIG, 0)) / den + 4), 0.6, 1.7)
GA = [gain(i) for i in range(len(pids))]
nX, nZ = int((X1 - X0) / PX), int((Z1 - Z0) / PX); out = np.zeros((nZ, nX, 4), np.uint8); TS = 256
lowc = lambda a, x, z: a[((z - Z0) / LO).astype(int).clip(0, nz - 1), ((x - X0) / LO).astype(int).clip(0, nx - 1)]
def tile(o):
    r0, c0 = o; r1, c1 = min(nZ, r0 + TS), min(nX, c0 + TS)
    x, z = np.meshgrid(X0 + (np.arange(c0, c1) + 0.5) * PX, Z0 + (np.arange(r0, r1) + 0.5) * PX); x, z = x.ravel(), z.ravel()
    sn = lowc(seen, x, z)
    if not sn.any(): return
    fx, fz = (x - X0) / LO - 0.5, (z - Z0) / LO - 0.5
    y = ndimage.map_coordinates(Yl, [fz, fx], order=1, mode='nearest')
    ref = np.stack([ndimage.map_coordinates(base[..., k], [fz, fx], order=1, mode='nearest') for k in range(3)], -1)
    mx, mz = x.mean(), z.mean(); R_ = TS * PX * 0.71
    cams = [i for i in range(len(pids)) if math.hypot(G[i, 0] - mx, G[i, 2] - mz) < REACH + R_]
    cams.sort(key=lambda i: math.hypot(G[i, 0] - mx, G[i, 2] - mz)); cams = cams[:14]
    best = np.full(len(x), np.inf); col = ref.copy()
    for i in cams:
        (j0, j1, i0, i1), _, ok, _ = V[i]
        ci, cj = ((x - X0) / LO).astype(int) - i0, ((z - Z0) / LO).astype(int) - j0
        inn = (ci >= 0) & (cj >= 0) & (ci < i1 - i0) & (cj < j1 - j0); m = inn.copy(); m[inn] = ok[cj[inn], ci[inn]]
        dist = np.hypot(x - G[i, 0], z - G[i, 2]); m &= dist < best                       # could only lose otherwise
        if not m.any(): continue
        o_, u, v, veg = project(i, x[m], y[m], z[m]); dist[m] += veg; s = sample(pano(i), u, v) * GA[i][cj[m], ci[m]]
        good = o_ & (dist[m] < best[m]) & (np.abs(s - ref[m]).mean(-1) < 34); k = np.nonzero(m)[0][good]
        col[k] = s[good]; best[k] = dist[k]
    a = np.where(sn, 255, 0)
    out[r0:r1, c0:c1] = np.concatenate([col.clip(0, 255), a[:, None]], 1).reshape(r1 - r0, c1 - c0, 4).astype(np.uint8)
with ThreadPoolExecutor(8) as ex: list(ex.map(tile, [(r, c) for r in range(0, nZ, TS) for c in range(0, nX, TS)]))
Image.fromarray(out, 'RGBA').save(f'{OUT}/ground.png', compress_level=3)
json.dump({'x0': X0, 'z0': Z0, 'x1': X0 + nX * PX, 'z1': Z0 + nZ * PX, 'cm': CM}, open(f'{OUT}/ground.json', 'w'))
print(f'DONE {nX} × {nZ} at {CM} cm')
