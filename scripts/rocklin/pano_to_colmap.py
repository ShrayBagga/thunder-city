"""
360° street photos (Mapillary, CC-BY-SA) → normal camera views for COLMAP, plus the list of view pairs worth
matching. Each panorama is cut into 8 views around the horizon (90° wide, 74° tall), so the street, the houses on
both sides and the sky line all get covered; the car the camera sat on is mostly below the bottom edge.

  python3 scripts/rocklin/pano_to_colmap.py <pilot dir>      (expects <dir>/pano/*.jpg and <dir>/meta.json)

Writes <dir>/colmap/images/<pano>_<k>.jpg and <dir>/colmap/pairs.txt.
"""
import json, math, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

D = sys.argv[1]
OUT = os.path.join(D, 'colmap')
IMG = os.path.join(OUT, 'images')
os.makedirs(IMG, exist_ok=True)
meta = json.load(open(os.path.join(D, 'meta.json')))
W, H, HFOV = 1280, 960, math.radians(90)
YAWS = [k * 45 for k in range(8)]
f = (W / 2) / math.tan(HFOV / 2)

# view rays for one crop (camera looking along +z, x right, y down)
u, v = np.meshgrid(np.arange(W) + 0.5 - W / 2, np.arange(H) + 0.5 - H / 2)
rays = np.stack([u / f, v / f, np.ones_like(u)], -1)
rays /= np.linalg.norm(rays, axis=-1, keepdims=True)

def crop(pano: np.ndarray, yaw_deg: float, pitch_deg: float = 0.0) -> np.ndarray:
    ph, pw = pano.shape[:2]
    y, p = math.radians(yaw_deg), math.radians(pitch_deg)
    Ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    Rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    d = rays @ (Ry @ Rx).T
    lon = np.arctan2(d[..., 0], d[..., 2])           # 0 = the panorama's centre column
    lat = np.arcsin(np.clip(-d[..., 1], -1, 1))      # up is +
    px = (lon / (2 * math.pi) + 0.5) * pw - 0.5
    py = (0.5 - lat / math.pi) * ph - 0.5
    out = np.empty((H, W, 3), np.uint8)
    for c in range(3):
        out[..., c] = ndimage.map_coordinates(pano[..., c], [py, px % pw], order=1, mode='wrap')
    return out

ids = sorted(meta)
# Rig masks (rig_masks.py), when present: views stay level and each gets a mask (black = the rig: car roof, walker…),
# for COLMAP (<dir>/colmap/masks/<view>.jpg.png) and the trainer. Passes whose rig couldn't be found are left out.
RIGDIR = os.path.join(D, 'rigmask')
RIG = {}
if os.path.isdir(RIGDIR):
    dropped = set(json.load(open(os.path.join(RIGDIR, 'dropped.json')))) if os.path.exists(os.path.join(RIGDIR, 'dropped.json')) else set()
    ids = [i for i in ids if meta[i]['sequence'] not in dropped and os.path.exists(os.path.join(RIGDIR, meta[i]['sequence'] + '.png'))]
    RIG = {sq: np.asarray(Image.open(os.path.join(RIGDIR, sq + '.png'))) > 127 for sq in {meta[i]['sequence'] for i in ids}}
    os.makedirs(os.path.join(OUT, 'masks'), exist_ok=True)

# The vehicle the camera rode on moves with it, so it would become a ghost in the 3D. On these runs it's always the
# same place in the panorama: straight ahead of the centre column and below the horizon (the cab of the truck the
# camera sat behind; checked against a map of what stays still between consecutive photos). Views that see that
# zone are tilted upward until it's out of frame; the road ahead is still seen by the other passes' side views.
SW, SH = 512, 256
lon_s = ((np.arange(SW) + 0.5) / SW - 0.5) * 360
lat_s = (0.5 - (np.arange(SH) + 0.5) / SH) * 180
VEHICLE = (np.abs(lon_s)[None, :] < 38) & (lat_s[:, None] < -9)
vehicle = {meta[i]['sequence']: VEHICLE for i in ids}
seq_of = {i: meta[i]['sequence'] for i in ids}

def view_px(yaw_deg: float, pitch_deg: float) -> tuple:
    y, p = math.radians(yaw_deg), math.radians(pitch_deg)
    Ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    Rx = np.array([[1, 0, 0], [0, math.cos(p), -math.sin(p)], [0, math.sin(p), math.cos(p)]])
    d = rays[::8, ::8] @ (Ry @ Rx).T
    lon = np.arctan2(d[..., 0], d[..., 2]); lat = np.arcsin(np.clip(-d[..., 1], -1, 1))
    return (((lon / (2 * math.pi) + 0.5) * SW).astype(int) % SW, np.clip(((0.5 - lat / math.pi) * SH).astype(int), 0, SH - 1))

pitch = {}
for i in ids:
    if RIG:
        for k in range(8): pitch[(i, k)] = 0.0
        continue
    m = vehicle[seq_of[i]]
    for k, yaw in enumerate(YAWS):
        p = 0.0
        while p < 40:
            xs, ys = view_px(yaw, p)
            if m[ys, xs].mean() < 0.002: break
            p += 5
        pitch[(i, k)] = p

for n, pid in enumerate(ids):
    if all(os.path.exists(os.path.join(IMG, f'{pid}_{k}.jpg')) for k in range(8)): continue
    pano = np.asarray(Image.open(os.path.join(D, 'pano', f'{pid}.jpg')).convert('RGB'))
    for k, yaw in enumerate(YAWS):
        Image.fromarray(crop(pano, yaw, pitch[(pid, k)])).save(os.path.join(IMG, f'{pid}_{k}.jpg'), quality=94)
        if RIG:  # the rig, seen through this view: black
            rig = RIG[seq_of[pid]]; rh, rw = rig.shape
            y_, p_ = math.radians(yaw), math.radians(pitch[(pid, k)])
            Ry = np.array([[math.cos(y_), 0, math.sin(y_)], [0, 1, 0], [-math.sin(y_), 0, math.cos(y_)]])
            Rx = np.array([[1, 0, 0], [0, math.cos(p_), -math.sin(p_)], [0, math.sin(p_), math.cos(p_)]])
            d = rays @ (Ry @ Rx).T
            lon = np.arctan2(d[..., 0], d[..., 2]); la = np.arcsin(np.clip(-d[..., 1], -1, 1))
            xs = ((lon / (2 * math.pi) + 0.5) * rw).astype(int) % rw; ys = np.clip(((0.5 - la / math.pi) * rh).astype(int), 0, rh - 1)
            Image.fromarray(np.where(rig[ys, xs], 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'masks', f'{pid}_{k}.jpg.png'))
    print(f'{n + 1}/{len(ids)}', end='\r', flush=True)
print()
print('views tilted up to clear the vehicle:', sum(1 for v in pitch.values() if v > 0), 'of', len(pitch))

# pairs: views of the same panorama next to each other (45° overlap), and views of nearby panoramas facing about
# the same way in the world (the panorama's centre column points along its compass angle)
LAT0 = 38.802
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
pos = {i: ((meta[i]['computed_geometry']['coordinates'][0]) * KX, (meta[i]['computed_geometry']['coordinates'][1]) * KY) for i in ids}
head = {i: float(meta[i].get('computed_compass_angle') or 0) for i in ids}
PAIR_M = float(os.environ.get("PAIR_M", 30))  # dense captures (photos 2 m apart) need far less than 30 m
pairs = set()
for i in ids:
    for k in range(8):
        pairs.add((f'{i}_{k}.jpg', f'{i}_{(k + 1) % 8}.jpg'))
for a in ids:
    for b in ids:
        if a >= b or math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1]) > PAIR_M: continue
        for ka in range(8):
            wa = head[a] + YAWS[ka]
            for kb in range(8):
                wb = head[b] + YAWS[kb]
                if abs((wa - wb + 180) % 360 - 180) <= 50: pairs.add((f'{a}_{ka}.jpg', f'{b}_{kb}.jpg'))
with open(os.path.join(OUT, 'pairs.txt'), 'w') as fh:
    for a, b in sorted(pairs): fh.write(f'{a} {b}\n')
print(len(ids) * 8, 'views,', len(pairs), 'pairs to match')
