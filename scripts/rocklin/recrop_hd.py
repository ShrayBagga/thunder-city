"""
Full-detail training set from an already-solved pilot: re-cut the 360° photos at the panoramas' own resolution
(90° views, 1920 px wide = 21 px per degree, like the 7680 px source) and add views looking up (tree tops, roof
lines), without running COLMAP again. Every view of a panorama shares its centre and differs by a known rotation, so
the panorama's orientation comes from its views COLMAP already placed, and any new view's pose follows from it.

  python3 scripts/rocklin/recrop_hd.py <pilot dir> [YYYY-MM-DD HH | all] [out name=hd]
  (an hour keeps only photos from that capture hour, UTC: steadier light, but fewer views of the road)

Writes <pilot dir>/<out>/images/*.jpg and <pilot dir>/<out>/sparse/0/{cameras,images,points3D}.txt (same frame as
<pilot dir>/colmap/sparse/0, so <pilot dir>/align.json still places it).
"""
import datetime, json, math, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

D = sys.argv[1]
ONLY = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != 'all' else None
SRC = os.path.join(D, 'colmap', 'sparse', '0')
OUT = os.path.join(D, sys.argv[3] if len(sys.argv) > 3 else 'hd')
IMG = os.path.join(OUT, 'images')
SP = os.path.join(OUT, 'sparse', '0')
os.makedirs(IMG, exist_ok=True); os.makedirs(SP, exist_ok=True)
meta = json.load(open(os.path.join(D, 'meta.json')))

OLD_W, OLD_F = 1280, 640.0
W, H, HFOV = 1920, 1440, math.radians(90)
F = (W / 2) / math.tan(HFOV / 2)
SCALE = F / OLD_F
YAWS = [k * 45 for k in range(8)]
UP = [(k * 90, 45.0) for k in range(4)]  # extra views: up at the canopy and roof lines

def M(yaw_deg, pitch_deg):
    """Camera → panorama rotation for a crop (same convention as pano_to_colmap.crop: x right, y down, z ahead)."""
    y, p = math.radians(yaw_deg), math.radians(pitch_deg)
    Ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    Rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    return Ry @ Rx

u, v = np.meshgrid(np.arange(W) + 0.5 - W / 2, np.arange(H) + 0.5 - H / 2)
rays = np.stack([u / F, v / F, np.ones_like(u)], -1)
rays /= np.linalg.norm(rays, axis=-1, keepdims=True)

def crop(pano, yaw_deg, pitch_deg):
    ph, pw = pano.shape[:2]
    d = rays @ M(yaw_deg, pitch_deg).T
    lon = np.arctan2(d[..., 0], d[..., 2]); lat = np.arcsin(np.clip(-d[..., 1], -1, 1))
    px = (lon / (2 * math.pi) + 0.5) * pw - 0.5; py = (0.5 - lat / math.pi) * ph - 0.5
    out = np.empty((H, W, 3), np.uint8)
    for c in range(3):
        out[..., c] = ndimage.map_coordinates(pano[..., c], [py, px % pw], order=1, mode='wrap')
    return out

# the tilt each original view got to keep the truck out of frame (same rule as pano_to_colmap.py)
SW, SH = 512, 256
lon_s = ((np.arange(SW) + 0.5) / SW - 0.5) * 360
lat_s = (0.5 - (np.arange(SH) + 0.5) / SH) * 180
VEHICLE = (np.abs(lon_s)[None, :] < 38) & (lat_s[:, None] < -9)
def view_px(yaw_deg, pitch_deg):
    d = rays[::12, ::12] @ M(yaw_deg, pitch_deg).T
    lon = np.arctan2(d[..., 0], d[..., 2]); lat = np.arcsin(np.clip(-d[..., 1], -1, 1))
    return (((lon / (2 * math.pi) + 0.5) * SW).astype(int) % SW, np.clip(((0.5 - lat / math.pi) * SH).astype(int), 0, SH - 1))
# rig masks (rig_masks.py), when present: no tilt, and every view gets <out>/masks/<view>.png (black = the rig)
RIGDIR = os.path.join(D, 'rigmask')
RIG = {}
if os.path.isdir(RIGDIR):
    for f in os.listdir(RIGDIR):
        if f.endswith('.png'): RIG[f[:-4]] = np.asarray(Image.open(os.path.join(RIGDIR, f))) > 127
    os.makedirs(os.path.join(OUT, 'masks'), exist_ok=True)
def rig_mask(seq, yaw_deg, pitch_deg):
    rig = RIG[seq]; rh, rw = rig.shape
    d = rays @ M(yaw_deg, pitch_deg).T
    lon = np.arctan2(d[..., 0], d[..., 2]); lat = np.arcsin(np.clip(-d[..., 1], -1, 1))
    xs = ((lon / (2 * math.pi) + 0.5) * rw).astype(int) % rw; ys = np.clip(((0.5 - lat / math.pi) * rh).astype(int), 0, rh - 1)
    return np.where(rig[ys, xs], 0, 255).astype(np.uint8)
def tilt(yaw):
    if RIG: return 0.0
    p = 0.0
    while p < 40:
        xs, ys = view_px(yaw, p)
        if VEHICLE[ys, xs].mean() < 0.002: break
        p += 5
    return p

def qrot(qw, qx, qy, qz):
    return np.array([[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
                     [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
                     [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]])
def rot2q(R):
    t = np.trace(R)
    if t > 0:
        s = math.sqrt(t + 1) * 2; return [0.25 * s, (R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s]
    i = int(np.argmax(np.diag(R))); j, k = (i + 1) % 3, (i + 2) % 3
    s = math.sqrt(1 + R[i, i] - R[j, j] - R[k, k]) * 2
    q = [0.0] * 4; q[0] = (R[k, j] - R[j, k]) / s; q[1 + i] = 0.25 * s; q[1 + j] = (R[j, i] + R[i, j]) / s; q[1 + k] = (R[k, i] + R[i, k]) / s
    return q

def hour(pid):
    return datetime.datetime.fromtimestamp(meta[pid]['captured_at'] / 1000, datetime.timezone.utc).strftime('%Y-%m-%d %H')

# the solved views
lines = [l.rstrip('\n') for l in open(os.path.join(SRC, 'images.txt')) if not l.startswith('#')]
views = {}
for head, pts in zip(lines[0::2], lines[1::2]):
    p = head.split()
    if len(p) < 10: continue
    iid, q, t, name = int(p[0]), list(map(float, p[1:5])), np.array(list(map(float, p[5:8]))), p[9]
    pid, k = name[:-4].rsplit('_', 1)
    views[name] = dict(id=iid, R=qrot(*q), t=t, pid=pid, k=int(k), pts=pts)
pids = sorted({v['pid'] for v in views.values() if ONLY is None or hour(v['pid']) == ONLY})
print(len(pids), 'panoramas', f'(captured {ONLY} UTC)' if ONLY else '')

out_images, keep_ids, next_id, spread = [], set(), max(v['id'] for v in views.values()) + 1, []
for n, pid in enumerate(pids):
    mine = [v for v in views.values() if v['pid'] == pid]
    if len(mine) < 3: continue
    pitch = {k: tilt(YAWS[k]) for k in range(8)}
    # panorama orientation (world → panorama) from each solved view, averaged on SO(3)
    Qs = [M(YAWS[v['k']], pitch[v['k']]) @ v['R'] for v in mine]
    U, _, Vt = np.linalg.svd(sum(Qs)); Q = U @ np.diag([1, 1, np.linalg.det(U @ Vt)]) @ Vt
    spread.append(max(math.degrees(math.acos(np.clip((np.trace(Q.T @ q) - 1) / 2, -1, 1))) for q in Qs))
    C = np.mean([-v['R'].T @ v['t'] for v in mine], 0)
    pano = None
    todo = [(k, YAWS[k], pitch[k]) for k in range(8)] + [(8 + j, y, p) for j, (y, p) in enumerate(UP)]
    for k, yaw, p in todo:
        name = f'{pid}_{k}.jpg'
        old = views.get(name)
        R = old['R'] if old else M(yaw, p).T @ Q
        t = old['t'] if old else -R @ C
        iid = old['id'] if old else next_id
        if not old: next_id += 1
        keep_ids.add(iid)
        pts = ''
        if old and old['pts'].strip():
            a = old['pts'].split()
            pts = ' '.join(f'{float(a[i]) * SCALE:.2f} {float(a[i + 1]) * SCALE:.2f} {a[i + 2]}' for i in range(0, len(a), 3))
        q = rot2q(R)
        out_images.append(f'{iid} {q[0]:.9f} {q[1]:.9f} {q[2]:.9f} {q[3]:.9f} {t[0]:.9f} {t[1]:.9f} {t[2]:.9f} 1 {name}\n{pts}\n')
        path = os.path.join(IMG, name)
        if not os.path.exists(path):
            if pano is None: pano = np.asarray(Image.open(os.path.join(D, 'pano', f'{pid}.jpg')).convert('RGB'))
            Image.fromarray(crop(pano, yaw, p)).save(path, quality=95)
        if RIG and not os.path.exists(os.path.join(OUT, 'masks', f'{pid}_{k}.png')):
            Image.fromarray(rig_mask(meta[pid]['sequence'], yaw, p)).save(os.path.join(OUT, 'masks', f'{pid}_{k}.png'))
    print(f'{n + 1}/{len(pids)}', end='\r', flush=True)
print()
print(f'{len(out_images)} views; panorama orientation agreement: median {np.median(spread):.2f}°, worst {max(spread):.2f}°')

# starting points: COLMAP's points seen by at least two kept views; observations of dropped points become -1
kept_pts = set()
with open(os.path.join(SP, 'points3D.txt'), 'w') as fh:
    for l in open(os.path.join(SRC, 'points3D.txt')):
        if l.startswith('#'): continue
        a = l.split()
        track = [(a[i], a[i + 1]) for i in range(8, len(a), 2) if int(a[i]) in keep_ids]
        if len(track) < 2: continue
        fh.write(' '.join(a[:8] + [x for pair in track for x in pair]) + '\n'); kept_pts.add(a[0])
print(len(kept_pts), 'points kept for the start')
def fix(entry):
    head, pts = entry.split('\n', 1)
    a = pts.split()
    for i in range(2, len(a), 3):
        if a[i] != '-1' and a[i] not in kept_pts: a[i] = '-1'
    return head + '\n' + ' '.join(a) + '\n'
out_images = [fix(e) for e in out_images]

with open(os.path.join(SP, 'cameras.txt'), 'w') as fh:
    fh.write(f'1 PINHOLE {W} {H} {F} {F} {W / 2} {H / 2}\n')
with open(os.path.join(SP, 'images.txt'), 'w') as fh:
    fh.writelines(out_images)
