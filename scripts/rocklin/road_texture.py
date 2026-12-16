"""
A sharp road surface for a street scene, straight from the real panoramas — no AI, no averaging.

The trained 3D scene smears the road (every view's guess is blended). But the road is flat, so each panorama can be
projected onto it exactly. For every 2 cm patch of ground this picks ONE panorama — the closest one that saw it (not
the logo cap, not the truck's hood) — and copies its pixel. If that panorama shows something the others don't (a
passing car), the next-closest is used instead.

The ground itself comes from the scene's own 3D points (COLMAP's sparse points on the asphalt), so the texture sits
exactly where the scene's road is.

  python scripts/rocklin/road_texture.py <pilot dir> <set, e.g. hd> <out name> x0 z0 x1 z1 [cm per pixel=2] [scene set/ply=hd_fix/fix_15000.ply]

Bounds in game units (10 per metre). Writes scripts/rocklin/raw/splats/<out>.jpg and <out>.json (bounds, the ground
height grid in game units, metres per pixel) for streetSplats.ts.
"""
import json, math, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

D, SET, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
X0, Z0, X1, Z1 = map(float, sys.argv[4:8])
CM = float(sys.argv[8]) if len(sys.argv) > 8 else 2.0
PLYSET, PLYNAME = (sys.argv[9].split('/') if len(sys.argv) > 9 else ('hd_fix', 'fix_15000.ply'))  # the scene shown in game
HERE = os.path.dirname(os.path.abspath(__file__))

# align_game.json: align.json tilted onto the lidar ground (where the game's people and cars stand), when present
ALIGN = f'{D}/align_game.json' if os.path.exists(f'{D}/align_game.json') else f'{D}/align.json'
A = np.array(json.load(open(ALIGN))['matrix']).reshape(4, 4).T  # column-major in the file
s = np.cbrt(np.linalg.det(A[:3, :3])); Rg = A[:3, :3] / s; tg = A[:3, 3]
to_game = lambda p: (s * (Rg @ np.atleast_2d(p).T)).T + tg
to_colmap = lambda g: ((np.atleast_2d(g) - tg) @ Rg) / s           # rows: Rgᵀ(g − t)/s
def qrot(qw, qx, qy, qz):
    return np.array([[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)], [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)], [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]])
def M(yaw):
    y = math.radians(yaw); return np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])

# panoramas: centre + orientation (from their level side views, yaw 90/270), as in project_pano.py
pan = {}
for a in [l.split() for l in open(f'{D}/{SET}/sparse/0/images.txt') if not l.startswith('#')][0::2]:
    if len(a) < 10: continue
    pid, k = a[9][:-4].rsplit('_', 1); k = int(k)
    R = qrot(*map(float, a[1:5])); t = np.array(list(map(float, a[5:8])))
    e = pan.setdefault(pid, {'C': [], 'Q': []}); e['C'].append(-R.T @ t)
    if k in (2, 6): e['Q'].append(M(k * 45) @ R)
cams = []
for pid, e in pan.items():
    if not e['Q']: continue
    U, _, Vt = np.linalg.svd(sum(e['Q'])); Q = U @ np.diag([1, 1, np.linalg.det(U @ Vt)]) @ Vt
    C = np.mean(e['C'], 0); cams.append((pid, C, Q, to_game(C)[0]))
G = np.array([c[3] for c in cams])
print(f'{len(cams)} panoramas; game x {G[:, 0].min():.0f}..{G[:, 0].max():.0f}, z {G[:, 2].min():.0f}..{G[:, 2].max():.0f}')

# ground: the scene's sparse points that lie 1.5–3.5 m under a nearby camera, as a smooth height field (1 m cells)
pts = np.array([list(map(float, l.split()[1:4])) for l in open(f'{D}/{SET}/sparse/0/points3D.txt') if not l.startswith('#')])
P = to_game(pts)
near = np.full(len(P), np.inf); below = np.zeros(len(P))
for c in G:
    d = np.hypot(P[:, 0] - c[0], P[:, 2] - c[2]); m = d < near; near[m] = d[m]; below[m] = c[1] - P[m, 1]
gp = P[(near < 150) & (below > 15) & (below < 35)]
print(f'{len(gp)} ground points; camera height above them: median {np.median(below[(near < 40) & (below > 15) & (below < 35)]) / 10:.2f} m')
CELL = 10.0
gx0, gz0 = X0 - 4 * CELL, Z0 - 4 * CELL
nx, nz = int(math.ceil((X1 - gx0) / CELL)) + 5, int(math.ceil((Z1 - gz0) / CELL)) + 5
ix = np.clip(((gp[:, 0] - gx0) / CELL).astype(int), 0, nx - 1); iz = np.clip(((gp[:, 2] - gz0) / CELL).astype(int), 0, nz - 1)
inside = (gp[:, 0] >= gx0) & (gp[:, 0] < gx0 + nx * CELL) & (gp[:, 2] >= gz0) & (gp[:, 2] < gz0 + nz * CELL)
H = np.full((nz, nx), np.nan); cnt = np.zeros((nz, nx), int)
for j, i, y in zip(iz[inside], ix[inside], gp[inside, 1]):
    cnt[j, i] += 1
vals = {}
for j, i, y in zip(iz[inside], ix[inside], gp[inside, 1]): vals.setdefault((j, i), []).append(y)
for (j, i), v in vals.items(): H[j, i] = np.median(v)
# fill cells without points from the camera path (camera height above road, measured above) and smooth
cam_h = np.median(below[(near < 40) & (below > 15) & (below < 35)])
gx, gz = np.meshgrid(gx0 + (np.arange(nx) + 0.5) * CELL, gz0 + (np.arange(nz) + 0.5) * CELL)
w = 1 / (np.hypot(gx[..., None] - G[:, 0], gz[..., None] - G[:, 2]) ** 2 + 1)
from_cams = (w * (G[:, 1] - cam_h)).sum(-1) / w.sum(-1)
known = ~np.isnan(H) & (cnt >= 3)
H = np.where(known, H, np.nan)
# robust: a known cell far from its neighbours' median is a stray point (a hedge, a car)
med = ndimage.generic_filter(np.where(known, H, from_cams), np.median, size=5)
known &= np.abs(H - med) < 3.0
Hf = np.where(known, H, from_cams)
Hf = ndimage.gaussian_filter(Hf, 1.0)
print(f'ground grid {nx}×{nz} cells of 1 m; {known.sum()} from points, rest from the camera path; heights {np.nanmin(Hf):.1f}..{np.nanmax(Hf):.1f}')
ground_at = lambda x, z: ndimage.map_coordinates(Hf, [(z - gz0) / CELL - 0.5, (x - gx0) / CELL - 0.5], order=1, mode='nearest')

# the texture: one panorama per texel
PX = CM / 100 * 10  # game units per pixel
W, Ht = int(round((X1 - X0) / PX)), int(round((Z1 - Z0) / PX))
print(f'texture {W}×{Ht} at {CM} cm per pixel')
mid = np.array([(X0 + X1) / 2, (Z0 + Z1) / 2])
use = sorted(range(len(cams)), key=lambda i: np.hypot(*(G[i, [0, 2]] - mid)))
use = [i for i in use if np.hypot(*(G[i, [0, 2]] - mid)) < np.hypot(X1 - X0, Z1 - Z0) / 2 + 250]
print(f'{len(use)} panoramas can see this patch')
imgs = {}
def pano(i):
    if i not in imgs: imgs[i] = np.asarray(Image.open(f'{D}/pano/{cams[i][0]}.jpg').convert('RGB'))
    return imgs[i]
def project(i, gxx, gzz):
    """Where ground points (game x, z) fall in panorama i: (valid, distance in game units, pixel x, pixel y)."""
    gyy = ground_at(gxx.ravel(), gzz.ravel())
    Pc = to_colmap(np.stack([gxx.ravel(), gyy, gzz.ravel()], -1))
    pid, C, Q, Cg = cams[i]
    v = Pc - C; dist = np.linalg.norm(v, axis=1); dp = (v / dist[:, None]) @ Q.T
    lon = np.arctan2(dp[:, 0], dp[:, 2]); lat = np.arcsin(np.clip(-dp[:, 1], -1, 1))
    ok = (lat > math.radians(-36)) & ~((np.abs(lon) < math.radians(40)) & (lat < math.radians(-8))) & (dist * s < 250)
    img = pano(i); ph, pw = img.shape[:2]
    return ok, dist * s, (lon / (2 * math.pi) + 0.5) * pw - 0.5, (0.5 - lat / math.pi) * ph - 0.5
def sample(img, px, py):
    return np.stack([ndimage.map_coordinates(img[..., ch], [py, px % img.shape[1]], order=1, mode='wrap') for ch in range(3)], -1)

# 1) at 8 cm: every panorama's view of the ground, a smooth blend of them all (low frequencies only — blending
#    those costs no detail), a brightness gain per panorama that matches it to the blend (asphalt looks lighter at
#    a glancing angle), and where the views disagree (not flat ground: hedges, poles, parked cars → left to the scene)
LO = 4; PXL = PX * LO
wl, hl = int(math.ceil(W / LO)), int(math.ceil(Ht / LO))
lx, lz = np.meshgrid(X0 + (np.arange(wl) + 0.5) * PXL, Z0 + (np.arange(hl) + 0.5) * PXL)
Ls, Ms, Ds = [], [], []
for i in use:
    ok, dist, px, py = project(i, lx, lz)
    col = np.zeros((lx.size, 3), np.float32)
    if ok.any(): col[ok] = sample(pano(i), px[ok], py[ok])
    Ls.append(col.reshape(hl, wl, 3)); Ms.append(ok.reshape(hl, wl)); Ds.append(np.where(ok, dist, np.inf).reshape(hl, wl))
Ls, Ms, Ds = np.stack(Ls), np.stack(Ms), np.stack(Ds)
SIG = 10.0 / PXL  # 1 m
def smooth(a, m):  # normalised convolution: blur only where m
    num = ndimage.gaussian_filter(a * m[..., None], (SIG, SIG, 0)); den = ndimage.gaussian_filter(m.astype(np.float32), SIG)
    return num / np.maximum(den, 1e-6)[..., None], den
wts = Ms / np.maximum(Ds, 1.0) ** 2
base = (Ls * wts[..., None]).sum(0) / np.maximum(wts.sum(0), 1e-12)[..., None]
base_s, _ = smooth(base, wts.sum(0) > 0)
gains = np.ones_like(Ls)
for k in range(len(use)):
    if not Ms[k].any(): continue
    lk, den = smooth(Ls[k], Ms[k])
    gains[k] = np.clip((base_s + 4) / (lk + 4), 0.6, 1.7)
Lc = Ls * gains
# not flat ground = where the trained 3D scene has solid points 0.3–3 m up (hedges, poles, bins, parked cars):
# those stay the scene's job; the texture is cut out there
ply = f'{D}/{PLYSET}/splat/{PLYNAME}'
with open(ply, 'rb') as fh:
    hdr = b''
    while not hdr.endswith(b'end_header\n'): hdr += fh.readline()
    props = [l.split()[-1].decode() for l in hdr.split(b'\n') if l.startswith(b'property')]
    nv = int([l for l in hdr.split(b'\n') if l.startswith(b'element vertex')][0].split()[-1])
    arr = np.frombuffer(fh.read(nv * 4 * len(props)), np.float32).reshape(nv, len(props))
xyz = to_game(arr[:, [props.index('x'), props.index('y'), props.index('z')]])
opa = 1 / (1 + np.exp(-arr[:, props.index('opacity')]))
size = np.exp(arr[:, [props.index(f'scale_{k}') for k in range(3)]]).max(1) * s
inb = (xyz[:, 0] > X0) & (xyz[:, 0] < X1) & (xyz[:, 2] > Z0) & (xyz[:, 2] < Z1) & (opa > 0.04) & (size < 6)
up = xyz[inb, 1] - ground_at(xyz[inb, 0], xyz[inb, 2])
sel = (up > 3) & (up < 30); solid = xyz[inb][sel]; sop = opa[inb][sel]
occ = np.zeros((hl, wl), np.float32)
np.add.at(occ, (np.clip(((solid[:, 2] - Z0) / PXL).astype(int), 0, hl - 1), np.clip(((solid[:, 0] - X0) / PXL).astype(int), 0, wl - 1)), sop)
occ = ndimage.gaussian_filter(occ, 1.5)
OCC = float(os.environ.get('ROAD_OCC', 0.08))
near_m = np.where(Ms, Ds, np.inf).min(0) / 10                      # closest photo that saw it, metres
green = (2 * base[..., 1] - base[..., 0] - base[..., 2]) > 14          # planting (asphalt and concrete are grey)
green = ndimage.binary_opening(green, iterations=1)
# the map's land cover (<pilot>/cover.png, exported from the game): on mapped road, sidewalk and parking, ground is
# flat by definition — cut only for something solid standing on it (a pole, a parked car), however far the photo
# was or whatever colour the paint is (green bike lanes); elsewhere the stricter rules
paved = np.zeros((hl, wl), bool)
if os.path.exists(f'{D}/cover.json'):
    cm = json.load(open(f'{D}/cover.json')); cv = np.asarray(Image.open(f'{D}/cover.png').convert('L')).astype(int) // cm['scale']
    ci = np.clip(((lx - cm['x0']) / cm['cell']).astype(int), 0, cv.shape[1] - 1); cj = np.clip(((lz - cm['z0']) / cm['cell']).astype(int), 0, cv.shape[0] - 1)
    paved = np.isin(cv[cj, ci], [cm['classes'].index(k) for k in ('road', 'sidewalk', 'parking')])
flat = (Ms.sum(0) >= 1) & np.where(paved, (occ < OCC * 3) & (near_m < 22), (occ < OCC) & (near_m < 15) & ~green)
flat = ndimage.binary_opening(ndimage.binary_closing(flat, iterations=2), iterations=3)
flat = ndimage.binary_erosion(flat, iterations=1)
alpha = (ndimage.gaussian_filter(flat.astype(np.float32), 1.0) * 255).astype(np.uint8)
print(f'flat ground (kept): {flat.mean() * 100:.0f}% of the patch')

# 2) at full resolution: one panorama per texel — the closest that saw it, unless it disagrees with the next ones
#    (something passing that only it saw) — times that panorama's gain
out = np.zeros((Ht, W, 3), np.uint8); src = np.full((Ht, W), -1, np.int16)
xs = X0 + (np.arange(W) + 0.5) * PX
K = 4; BAND = 256
for r0 in range(0, Ht, BAND):
    r1 = min(Ht, r0 + BAND)
    gxx, gzz = np.meshgrid(xs, Z0 + (np.arange(r0, r1) + 0.5) * PX)
    proj = [project(i, gxx, gzz) for i in use]
    dstack = np.stack([np.where(p[0], p[1], np.inf) for p in proj], 0)
    order = np.argsort(dstack, 0)[:K]
    samp = np.zeros((K, gxx.size, 3), np.float32); valid = np.zeros((K, gxx.size), bool)
    gl = ((gzz.ravel() - Z0) / PXL - 0.5, (gxx.ravel() - X0) / PXL - 0.5)
    for kk in range(K):
        for ci, (ok, dist, px, py) in enumerate(proj):
            m = (order[kk] == ci) & np.isfinite(dstack[ci])
            if not m.any(): continue
            g = np.stack([ndimage.map_coordinates(gains[ci][..., ch], [gl[0][m], gl[1][m]], order=1, mode='nearest') for ch in range(3)], -1)
            samp[kk, m] = sample(pano(use[ci]), px[m], py[m]) * g
            valid[kk, m] = True
    ref = np.nanmedian(np.where(valid[1:, ..., None], samp[1:], np.nan), 0)
    pick = np.zeros(gxx.size, int)
    for kk in range(K - 1):
        bad = valid[kk] & np.isfinite(ref[:, 0]) & (np.abs(samp[kk] - ref).mean(-1) > 38) & (pick == kk)
        pick[bad] = kk + 1
    pick = np.minimum(pick, valid.sum(0).clip(1) - 1)
    out[r0:r1] = samp[pick, np.arange(gxx.size)].reshape(r1 - r0, W, 3).clip(0, 255).astype(np.uint8)
    src[r0:r1] = np.where(valid.any(0), order[pick, np.arange(gxx.size)], -1).reshape(r1 - r0, W)
    print(f'  rows {r1}/{Ht}', flush=True)

os.makedirs(f'{HERE}/raw/splats', exist_ok=True)
Image.fromarray(out).save(f'{HERE}/raw/splats/{OUT}.jpg', quality=88)
Image.fromarray(alpha).save(f'{HERE}/raw/splats/{OUT}_mask.png')  # 8 cm: where the ground is flat (white)
# heights for the mesh: 1 m grid over the texture's bounds
hx = np.arange(X0, X1 + 0.01, CELL); hz = np.arange(Z0, Z1 + 0.01, CELL)
hxx, hzz = np.meshgrid(hx, hz)
hy = ground_at(hxx.ravel(), hzz.ravel()).reshape(hxx.shape)
json.dump({'img': f'{OUT}.jpg', 'mask': f'{OUT}_mask.png', 'x0': X0, 'z0': Z0, 'x1': X1, 'z1': Z1, 'cell': CELL, 'nx': len(hx), 'nz': len(hz),
           'heights': [round(float(v), 2) for v in hy.ravel()], 'cmPerPixel': CM, 'cameraHeightM': round(float(cam_h) / 10, 2)},
          open(f'{HERE}/raw/splats/{OUT}.json', 'w'))
print(f'wrote {OUT}.jpg ({os.path.getsize(f"{HERE}/raw/splats/{OUT}.jpg") / 1e6:.1f} MB) and {OUT}.json; '
      f'{(src < 0).mean() * 100:.1f}% of texels unseen')
