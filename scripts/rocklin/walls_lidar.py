"""
Walls, step 1 — the measured shape of an area from the 2018 USGS lidar (public domain; the open Entwine copy on AWS,
cached in scripts/rocklin/raw/lidar like surface.py): a top-surface map (roofs, trees, cars, fences) and the bare
ground at 0.5 m, and for every mapped building its ground level, eave height and roof top — measured, not guessed.

  <geo venv>/bin/python scripts/rocklin/walls_lidar.py <name> <lat> <lon> [half-size m=90]

Game x/z (east, south; 10 units per metre); heights are the lidar's own, in game units (the game shifts them onto its
ground when it places the area). Writes ~/RocklinData/walls/<name>/lidar.npz, buildings.json, and lidar.jpg (a
shaded check map).
"""
import json, math, os, sys, urllib.request
import numpy as np
from scipy import ndimage
from scipy.interpolate import griddata
from PIL import Image, ImageDraw
import laspy

NAME, LAT, LON = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
HALF = float(sys.argv[4]) if len(sys.argv) > 4 else 90.0
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.expanduser(f'~/RocklinData/walls/{NAME}'); os.makedirs(OUT, exist_ok=True)
PROJ = 'USGS_LPC_CA_NoCAL_Wildfires_B5a_2018'
BASE = f'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{PROJ}/'
RAW = os.path.join(HERE, 'raw', 'lidar', PROJ); os.makedirs(RAW, exist_ok=True)
LAT0, LON0 = 38.802, -121.2565
KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10
R = 6378137.0
merc = lambda lat, lon: (R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)))
CELL = 5.0  # game units: 0.5 m

# the box (+30 m around it, for occlusion by things just outside)
cx, cz = (LON - LON0) * KX, -(LAT - LAT0) * KY
H = (HALF + 30) * 10
X0, Z0, X1, Z1 = cx - H, cz - H, cx + H, cz + H
lat_s, lat_n = LAT0 - Z1 / KY, LAT0 - Z0 / KY
lon_w, lon_e = LON0 + X0 / KX, LON0 + X1 / KX
bx0, by0 = merc(lat_s, lon_w); bx1, by1 = merc(lat_n, lon_e)

ept = json.load(urllib.request.urlopen(BASE + 'ept.json')); b = ept['bounds']
def node_box(key):
    d, x, y, z = map(int, key.split('-')); s = (b[3] - b[0]) / 2 ** d
    return b[0] + x * s, b[1] + y * s, b[0] + (x + 1) * s, b[1] + (y + 1) * s
def hits(key):
    x0, y0, x1, y1 = node_box(key); return x0 < bx1 and x1 > bx0 and y0 < by1 and y1 > by0
nodes = {}
def walk(hkey):
    for k, v in json.load(urllib.request.urlopen(BASE + f'ept-hierarchy/{hkey}.json')).items():
        if not hits(k): continue
        if v == -1 and k != hkey: walk(k)
        elif v > 0: nodes[k] = v
walk('0-0-0-0')
xs, ys, zs, cl = [], [], [], []
for k in nodes:
    p = os.path.join(RAW, k + '.laz')
    if not os.path.exists(p): open(p, 'wb').write(urllib.request.urlopen(BASE + f'ept-data/{k}.laz', timeout=120).read())
    las = laspy.read(p); x, y = np.asarray(las.x), np.asarray(las.y)
    m = (x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1)
    xs.append(x[m]); ys.append(y[m]); zs.append(np.asarray(las.z)[m]); cl.append(np.asarray(las.classification)[m])
mx, my, Z, C = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs) * 10, np.concatenate(cl)
keep = ~np.isin(C, [7, 18, 13, 14, 15, 16]); mx, my, Z, C = mx[keep], my[keep], Z[keep], C[keep]
lon = np.degrees(mx / R); lat = np.degrees(2 * np.arctan(np.exp(my / R)) - math.pi / 2)
GX, GZ = (lon - LON0) * KX, -(lat - LAT0) * KY
print(f'{len(Z):,} lidar points from {len(nodes)} tiles ({len(Z) / ((X1 - X0) * (Z1 - Z0) / 100):.1f} per m²)')

NX, NZ = int((X1 - X0) / CELL), int((Z1 - Z0) / CELL)
ci = np.clip(((GZ - Z0) // CELL).astype(int), 0, NZ - 1) * NX + np.clip(((GX - X0) // CELL).astype(int), 0, NX - 1)
top = np.full(NX * NZ, -np.inf); np.maximum.at(top, ci, Z)
g = C == 2
gs = np.bincount(ci[g], Z[g], NX * NZ); gc = np.bincount(ci[g], minlength=NX * NZ)
ground = np.where(gc > 0, gs / np.maximum(gc, 1), np.nan).reshape(NZ, NX); top = top.reshape(NZ, NX)
gy, gx = np.nonzero(~np.isnan(ground)); hy, hx = np.nonzero(np.isnan(ground))
if len(hy):
    ground[hy, hx] = griddata((gy, gx), ground[gy, gx], (hy, hx), method='linear')
    if np.isnan(ground).any(): ground = ground[tuple(ndimage.distance_transform_edt(np.isnan(ground), return_distances=False, return_indices=True))]
empty = ~np.isfinite(top)
top[empty] = np.nan
top = np.where(empty, ndimage.generic_filter(np.nan_to_num(top, nan=-1e9), np.max, size=3), top)
top[top < -1e8] = np.nan
if np.isnan(top).any(): top = top[tuple(ndimage.distance_transform_edt(np.isnan(top), return_distances=False, return_indices=True))]
top = np.maximum(top, ground)

# buildings: mapped outlines touching the box, measured from the points inside them
W = json.load(open(os.path.join(HERE, '..', '..', 'public', 'city', 'v1', 'rocklin.json')))
blds = []
inner_x0, inner_z0, inner_x1, inner_z1 = cx - HALF * 10, cz - HALF * 10, cx + HALF * 10, cz + HALF * 10
for bid, (kind, zdef, pts) in enumerate(W['buildings']):
    px, pz = np.array(pts[0::2], float), np.array(pts[1::2], float)
    if px.max() < inner_x0 or px.min() > inner_x1 or pz.max() < inner_z0 or pz.min() > inner_z1: continue
    im = Image.new('L', (NX, NZ), 0); ImageDraw.Draw(im).polygon([((x - X0) / CELL, (z - Z0) / CELL) for x, z in zip(px, pz)], fill=255)
    inside = np.asarray(im) > 0
    if inside.sum() < 8: continue
    ring = ndimage.binary_dilation(inside, iterations=6) & ~ndimage.binary_dilation(inside, iterations=2)
    core = ndimage.binary_erosion(inside, iterations=1)
    edge = inside & ~ndimage.binary_erosion(inside, iterations=2)
    gz = float(np.median(ground[ring])) if ring.any() else float(np.median(ground[inside]))
    roof = top[core if core.any() else inside]
    rt = float(np.percentile(roof, 95)); eave = float(np.percentile(top[edge], 25)) if edge.any() else rt
    eave = min(max(eave, gz + 24), rt)                            # at least 2.4 m of wall
    blds.append({'id': bid, 'kind': kind, 'pts': [round(v, 1) for xz in zip(px, pz) for v in xz], 'ground': round(gz, 1),
                 'eave': round(eave, 1), 'top': round(rt, 1)})
np.savez_compressed(os.path.join(OUT, 'lidar.npz'), top=top.astype(np.float32), ground=ground.astype(np.float32), x0=X0, z0=Z0, cell=CELL,
                    pts=np.stack([GX, GZ, Z], 1).astype(np.float32), cls=C.astype(np.uint8))
json.dump({'name': NAME, 'lat': LAT, 'lon': LON, 'half': HALF, 'centre': [cx, cz], 'buildings': blds}, open(os.path.join(OUT, 'buildings.json'), 'w'))
hs = [(b['eave'] - b['ground']) / 10 for b in blds]
print(f'{len(blds)} buildings: wall height median {np.median(hs):.1f} m (range {min(hs):.1f}–{max(hs):.1f}); roof rises median {np.median([(b["top"] - b["eave"]) / 10 for b in blds]):.1f} m')
# check map: height above ground, shaded, outlines in white
hag = np.clip((top - ground) / 120, 0, 1)
gy_, gx_ = np.gradient(top)
shade = np.clip(0.6 + (gx_ - gy_) * 0.08, 0, 1)
rgb = np.stack([hag * 0.9 + 0.1, 0.35 + 0.0 * hag, (1 - hag) * 0.8 + 0.1], -1) * shade[..., None]
im = Image.fromarray((rgb * 255).astype(np.uint8)); d = ImageDraw.Draw(im)
for bl in blds: d.polygon([((bl['pts'][i] - X0) / CELL, (bl['pts'][i + 1] - Z0) / CELL) for i in range(0, len(bl['pts']), 2)], outline=(255, 255, 255))
im.save(os.path.join(OUT, 'lidar.jpg'), quality=85)
