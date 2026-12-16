"""
Surface map of an area (Rocklin High first) from USGS 3DEP lidar: not just the bare ground, but the real top of
everything — roofs, trees, cars, poles — and what each metre is.

Source: the 2018 USGS lidar point cloud (USGS_LPC_CA_NoCAL_Wildfires_B5a_2018, ~7.7 returns per m² here,
public domain), read from the open Entwine Point Tile copy on AWS. Needs `pip install laspy lazrs numpy scipy
pillow` (run it with that Python):

  python3 scripts/rocklin/surface.py

Writes, per 1 m cell over the box:
  public/city/v1/surface/rhs.json        header: grid origin/size, datum offset, legends, objects
  public/city/v1/surface/rhs-top.bin.gz     int16 top-surface height (game units, photo-tile frame)
  public/city/v1/surface/rhs-ground.bin.gz  int16 bare-ground height (same frame; filled under roofs)
  public/city/v1/surface/rhs-class.bin.gz   uint8 what's on top: 0 none, 1 ground, 2 low veg, 3 tree, 4 building,
                                          5 vehicle, 6 pole/structure, 7 water, 8 other
and objects (trees with height and crown radius, buildings' real heights and roof shape, vehicles, poles), plus
docs/sunset-city/surface-rhs.jpg (shaded relief by class) and surface-rhs-3d.jpg (oblique 3D view).
"""
import json, math, os, sys, urllib.request
import numpy as np
from scipy import ndimage
from scipy.interpolate import griddata
from PIL import Image, ImageDraw, ImageFont
import laspy

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
DOCS = os.path.join(HERE, '..', '..', 'docs', 'sunset-city')
NAME = 'rhs'
BBOX = (38.8106, -121.2570, 38.8186, -121.2470)  # south, west, north, east (same box as detailmap.py)
PROJ = 'USGS_LPC_CA_NoCAL_Wildfires_B5a_2018'
BASE = f'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/{PROJ}/'
RAW = os.path.join(HERE, 'raw', 'lidar', PROJ)
CELL = 10  # game units: 1 m

LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
R = 6378137.0
def merc(lat, lon): return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))

# ---------------------------------------------------------------- fetch the point-cloud tiles over the box
S, W, N, E = BBOX
bx0, by0 = merc(S, W); bx1, by1 = merc(N, E)
os.makedirs(RAW, exist_ok=True)
ept = json.load(urllib.request.urlopen(BASE + 'ept.json'))
b = ept['bounds']
def node_box(key):
    d, x, y, z = map(int, key.split('-')); s = (b[3] - b[0]) / 2 ** d
    return b[0] + x * s, b[1] + y * s, b[0] + (x + 1) * s, b[1] + (y + 1) * s
def hits(key):
    x0, y0, x1, y1 = node_box(key); return x0 < bx1 and x1 > bx0 and y0 < by1 and y1 > by0
nodes = {}
def walk(hkey):
    h = json.load(urllib.request.urlopen(BASE + f'ept-hierarchy/{hkey}.json'))
    for k, v in h.items():
        if not hits(k): continue
        if v == -1 and k != hkey: walk(k)
        elif v > 0: nodes[k] = v
walk('0-0-0-0')
xs, ys, zs, cl, rn, nr = [], [], [], [], [], []
for k in nodes:
    p = os.path.join(RAW, k + '.laz')
    if not os.path.exists(p):
        data = urllib.request.urlopen(BASE + f'ept-data/{k}.laz', timeout=120).read()
        open(p, 'wb').write(data)
    las = laspy.read(p)
    x, y = np.asarray(las.x), np.asarray(las.y)
    m = (x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1)
    xs.append(x[m]); ys.append(y[m]); zs.append(np.asarray(las.z)[m]); cl.append(np.asarray(las.classification)[m]); rn.append(np.asarray(las.return_number)[m]); nr.append(np.asarray(las.number_of_returns)[m])
mx, my, Z, C = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs), np.concatenate(cl).astype(np.int16)
RN, NR = np.concatenate(rn), np.concatenate(nr)
print(f'{len(Z):,} points from {len(nodes)} tiles; classes', dict(zip(*np.unique(C, return_counts=True))))

# web mercator → lat/lon → game units
lon = np.degrees(mx / R); lat = np.degrees(2 * np.arctan(np.exp(my / R)) - math.pi / 2)
GX, GY = (lon - LON0) * KX, -(lat - LAT0) * KY
keep = ~np.isin(C, [7, 18, 13, 14, 15, 16])  # noise, high noise, wires (towers stay)
GX, GY, Z, C, RN, NR = GX[keep], GY[keep], Z[keep], C[keep], RN[keep], NR[keep]

# ---------------------------------------------------------------- grids
X0, Y0 = math.floor(GX.min() / CELL) * CELL, math.floor(GY.min() / CELL) * CELL
NX, NY = int((GX.max() - X0) // CELL) + 1, int((GY.max() - Y0) // CELL) + 1
ci = ((GY - Y0) // CELL).astype(np.int64) * NX + ((GX - X0) // CELL).astype(np.int64)
n = NX * NY
top = np.full(n, -np.inf); np.maximum.at(top, ci, Z)
topcls = np.zeros(n, np.int16)
order = np.argsort(Z)  # the highest point in each cell wins (last write)
topcls[ci[order]] = C[order]
cnt = np.bincount(ci, minlength=n)
ng_ = C != 2
multi = np.bincount(ci[ng_ & (RN < NR)], minlength=n); ngc = np.bincount(ci[ng_], minlength=n)
g = C == 2
gsum = np.bincount(ci[g], Z[g], minlength=n); gcnt = np.bincount(ci[g], minlength=n)
ground = np.where(gcnt > 0, gsum / np.maximum(gcnt, 1), np.nan)
top = top.reshape(NY, NX); topcls = topcls.reshape(NY, NX); ground = ground.reshape(NY, NX); cnt = cnt.reshape(NY, NX)
fmulti = (multi / np.maximum(ngc, 1)).reshape(NY, NX); ngc = ngc.reshape(NY, NX)

# bare ground everywhere: interpolate across roofs and canopy from the ground returns around them
gy, gx = np.nonzero(~np.isnan(ground))
hy, hx = np.nonzero(np.isnan(ground))
if len(hy):
    ground[hy, hx] = griddata((gy, gx), ground[gy, gx], (hy, hx), method='linear')
    still = np.isnan(ground)
    if still.any():
        idx = ndimage.distance_transform_edt(still, return_distances=False, return_indices=True)
        ground = ground[tuple(idx)]
# top surface: cells with no return take their neighbours' (3×3 max), then nearest; lone spikes (a bird, a
# stray return) more than 3 m over every neighbour come down to the neighbourhood
empty = ~np.isfinite(top)
top[empty] = np.nan
filled = ndimage.generic_filter(np.nan_to_num(top, nan=-1e9), np.max, size=3)
top = np.where(empty & (filled > -1e8), filled, top)
if np.isnan(top).any():
    idx = ndimage.distance_transform_edt(np.isnan(top), return_distances=False, return_indices=True)
    top = top[tuple(idx)]
med = ndimage.median_filter(top, size=3)
spike = (top - med > 3) & (cnt <= 2)
top[spike] = med[spike]
top = np.maximum(top, ground)
hag = top - ground  # height above ground

# datum: line the lidar's ground up with the bare-earth patch already in use (finedem = 3DEP DEM + offset)
fm = json.load(open(os.path.join(CITY, 'finedem.json'))); fp = fm['patches'][0]
fh = np.fromfile(os.path.join(CITY, 'finedem.bin'), dtype='<i2')[fp['at']:fp['at'] + fp['nx'] * fp['ny']].reshape(fp['ny'], fp['nx']).astype(np.float32)
cy_, cx_ = np.mgrid[0:NY, 0:NX]
wx, wy = X0 + (cx_ + 0.5) * CELL, Y0 + (cy_ + 0.5) * CELL
u, v = ((wx - fp['x0']) / fp['cx'] - 0.5).astype(int), ((wy - fp['y0']) / fp['cy'] - 0.5).astype(int)
ok = (u >= 0) & (v >= 0) & (u < fp['nx']) & (v < fp['ny'])
off = float(np.median(fh[v[ok], u[ok]] / 10 - ground[ok]))  # metres to add to lidar heights → photo-tile frame
print(f'datum: +{off:.2f} m to the lidar heights to match the photo city (finedem); spread {np.percentile(fh[v[ok], u[ok]] / 10 - ground[ok] - off, [5, 95]).round(2)}')

# ---------------------------------------------------------------- what's on top of each metre
# This survey only labels ground vs unclassified, so the rest is judged here, from several clues:
#   footprints  — mapped buildings (and covered walkways) say "structure"
#   the laser   — pulses that split into several returns went through leaves: vegetation
#   the photo   — green in the NAIP aerial photo: vegetation
#   the shape   — leftover blobs by size and height: vehicles, poles, unmapped buildings
# 0 none, 1 ground, 2 low vegetation (< 2 m), 3 tree, 4 building, 5 vehicle, 6 pole/structure, 7 water, 8 other
world = json.load(open(os.path.join(CITY, 'rocklin.json')))
def raster(polys, dilate=0):
    im_ = Image.new('L', (NX, NY), 0); dr = ImageDraw.Draw(im_)
    for pts in polys:
        if len(pts) >= 6: dr.polygon([((pts[q] - X0) / CELL, (pts[q + 1] - Y0) / CELL) for q in range(0, len(pts), 2)], fill=1, outline=1)
    m_ = np.asarray(im_, bool)
    return ndimage.binary_dilation(m_, iterations=dilate) if dilate else m_
inB = raster([bd[2] for bd in world['buildings']], 1)
det = json.load(open(os.path.join(CITY, 'detail', f'{NAME}.json')))['features']
inShelter = raster([f_['c'] for f_ in det if f_['k'] in ('shelter', 'bleachers') and f_['g'] == 'poly'], 1)
paved = raster([f_['c'] for f_ in det if f_['k'] in ('parking', 'paved') and f_['g'] == 'poly'])
for f_ in det:
    if f_['k'] == 'road_paved':
        c_ = f_['c']; hw = (f_['t']['hl'] + f_['t']['hr']) / 2
        im_ = Image.fromarray(paved.astype(np.uint8)); ImageDraw.Draw(im_).line([((c_[q] - X0) / CELL, (c_[q + 1] - Y0) / CELL) for q in range(0, len(c_), 2)], fill=1, width=max(1, int(2 * hw / CELL)))
        paved = np.asarray(im_, bool)
# photo greenness per cell (NAIP)
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
ACH, AX0, AY0 = idx['chunk'], idx['x0'], idx['y0']
green = np.zeros((NY, NX), np.float32)
chunks = {}
cyy, cxx = np.mgrid[0:NY, 0:NX]
wxx, wyy = X0 + (cxx + 0.5) * CELL, Y0 + (cyy + 0.5) * CELL
ii, jj = ((wxx - AX0) // ACH).astype(int), ((wyy - AY0) // ACH).astype(int)
for (a_, b_) in set(zip(ii.ravel().tolist(), jj.ravel().tolist())):
    pth = os.path.join(CITY, 'aerial', f'{a_}_{b_}.webp')
    if not os.path.exists(pth): continue
    arr = np.asarray(Image.open(pth).convert('RGB')).astype(np.float32)
    hh, ww = arr.shape[:2]
    sel = (ii == a_) & (jj == b_)
    uu = ((wxx[sel] - AX0 - a_ * ACH) / ACH * ww).astype(int).clip(0, ww - 1); vv = ((wyy[sel] - AY0 - b_ * ACH) / ACH * hh).astype(int).clip(0, hh - 1)
    px_ = arr[vv, uu]
    green[sel] = 2 * px_[:, 1] - px_[:, 0] - px_[:, 2]
green = ndimage.uniform_filter(green, 3)
rough = ndimage.generic_filter(top, np.std, size=3)
fm3 = ndimage.uniform_filter(fmulti, 3)

k = np.full((NY, NX), 8, np.uint8)
k[hag < 0.4] = 1
up = hag >= 0.4
veg = up & ~inB & ((fm3 >= 0.18) | (green > 8))
k[veg & (hag < 2)] = 2
k[veg & (hag >= 2)] = 3
k[up & inB & (hag >= 2)] = 4
k[up & inShelter & ~veg & (k == 8)] = 6
k[(ground < np.percentile(ground, 0.5)) & (hag < 0.4) & (green < -10)] = 1
# leftovers standing on the ground: judge each blob by its size, height and smoothness
other = (k == 8) & up
lab, nl = ndimage.label(other)
vehicles, poles, unmapped = [], [], 0
for sl, li in zip(ndimage.find_objects(lab), range(1, nl + 1)):
    if sl is None: continue
    m = lab[sl] == li
    area, hmax, rgh = int(m.sum()), float(hag[sl][m].max()), float(rough[sl][m].mean())
    yy, xx = np.nonzero(m)
    cxw, cyw = X0 + (xx.mean() + sl[1].start + 0.5) * CELL, Y0 + (yy.mean() + sl[0].start + 0.5) * CELL
    onPaved = paved[sl][m].mean() > 0.5
    if 4 <= area <= 45 and 1.2 <= hmax <= 4.2 and onPaved:
        cov = np.cov(np.vstack([xx, yy])) if area > 2 else np.eye(2)
        ev, evec = np.linalg.eigh(cov)
        a = math.atan2(evec[1, 1], evec[0, 1])
        L, Wd = 4 * math.sqrt(max(ev[1], 0.1)), 4 * math.sqrt(max(ev[0], 0.1))
        vehicles.append({'x': round(cxw), 'y': round(cyw), 'a': round(a, 2), 'l': round(L, 1), 'w': round(Wd, 1), 'h': round(hmax, 1), 'truck': hmax > 2.6 or area > 20})
        k[sl][m] = 5
    elif area <= 3 and hmax >= 3:
        poles.append({'x': round(cxw), 'y': round(cyw), 'h': round(hmax, 1)})
        k[sl][m] = 6
    elif area > 45 and hmax > 2.5 and rgh < 1.2:
        k[sl][m] = 4; unmapped += 1  # a building the map doesn't have (flat, solid, big)
    elif hmax >= 2 and rgh >= 1.2:
        k[sl][m] = 3  # rough and tall: vegetation the other clues missed
print(f'classified: unmapped buildings {unmapped}, vehicles {len(vehicles)}, poles {len(poles)}; cells by class', dict(zip(*np.unique(k, return_counts=True))))

# trees: tops = local maxima of the canopy height (smoothed), ≥ 3 m; crown = the canopy cells nearest each top
canopy = np.where(k == 3, hag, 0)
sm = ndimage.gaussian_filter(canopy, 1.0)
peaks = (sm == ndimage.maximum_filter(sm, size=5)) & (canopy >= 3)
py, px = np.nonzero(peaks)
trees = []
if len(py):
    dist, (iy, ix) = ndimage.distance_transform_edt(~peaks, return_indices=True)
    owner = np.full((NY, NX), -1)
    pid = -np.ones((NY, NX), int); pid[py, px] = np.arange(len(py))
    owner = pid[iy, ix]
    area = np.bincount(owner[(k == 3) & (dist < 12)].ravel(), minlength=len(py))
    for i, (yy, xx) in enumerate(zip(py, px)):
        trees.append({'x': round(X0 + (xx + 0.5) * CELL), 'y': round(Y0 + (yy + 0.5) * CELL), 'h': round(float(canopy[yy, xx]), 1), 'r': round(math.sqrt(max(area[i], 1) / math.pi), 1)})

# buildings: each mapped footprint's real roof height above the ground, and flat vs pitched
from PIL import ImageDraw as _D
blds = []
for bi, bd in enumerate(world['buildings']):
    pts = bd[2]
    bxs, bys = pts[0::2], pts[1::2]
    if max(bxs) < X0 or min(bxs) > X0 + NX * CELL or max(bys) < Y0 or min(bys) > Y0 + NY * CELL: continue
    i0, i1 = max(0, int((min(bxs) - X0) // CELL)), min(NX, int((max(bxs) - X0) // CELL) + 1)
    j0, j1 = max(0, int((min(bys) - Y0) // CELL)), min(NY, int((max(bys) - Y0) // CELL) + 1)
    if i1 - i0 < 2 or j1 - j0 < 2: continue
    mimg = Image.new('L', (i1 - i0, j1 - j0), 0)
    _D.Draw(mimg).polygon([((bxs[q] - X0) / CELL - i0, (bys[q] - Y0) / CELL - j0) for q in range(len(bxs))], fill=1)
    m = np.asarray(mimg, bool) & (hag[j0:j1, i0:i1] > 2)
    if m.sum() < 4: continue
    hs = hag[j0:j1, i0:i1][m]
    p10, p50, p95 = np.percentile(hs, [10, 50, 95])
    blds.append({'i': bi, 'h': round(float(p50), 1), 'max': round(float(p95), 1), 'eave': round(float(p10), 1), 'roof': 'pitched' if p95 - p10 > 1.5 else 'flat', 'm2': int(m.sum())})

# ---------------------------------------------------------------- save
out = os.path.join(CITY, 'surface'); os.makedirs(out, exist_ok=True)
toG = lambda a: np.round((a + off) * 10).astype('<i2')
import gzip
for nm, arr in ((f'{NAME}-top.bin.gz', toG(top)), (f'{NAME}-ground.bin.gz', toG(ground)), (f'{NAME}-class.bin.gz', k.astype(np.uint8))):
    open(os.path.join(out, nm), 'wb').write(gzip.compress(arr.tobytes(), 9))  # the game unpacks them (DecompressionStream)
json.dump({'source': f'USGS 3DEP lidar {PROJ} (public domain)', 'x0': X0, 'y0': Y0, 'cell': CELL, 'nx': NX, 'ny': NY, 'datum_m': round(off, 3),
           'classes': ['none', 'ground', 'low veg', 'tree', 'building', 'vehicle', 'pole', 'water', 'other'],
           'trees': trees, 'buildings': blds, 'vehicles': vehicles, 'poles': poles}, open(os.path.join(out, f'{NAME}.json'), 'w'), separators=(',', ':'))
print(f'grid {NX}x{NY} @ 1 m; trees {len(trees)} (median {np.median([t["h"] for t in trees] or [0]):.1f} m, max {max([t["h"] for t in trees] or [0]):.1f} m); '
      f'buildings {len(blds)} (median {np.median([b2["h"] for b2 in blds]):.1f} m); vehicles {len(vehicles)} (trucks {sum(v2["truck"] for v2 in vehicles)}); poles {len(poles)}')

# ---------------------------------------------------------------- renders
# 1) shaded relief of the top surface, coloured by what's there (ground tinted by elevation)
gyy, gxx = np.gradient(top, 1.0)
shade = np.clip(0.55 + (-gxx * 0.6 - gyy * 0.6) / np.sqrt(1 + gxx ** 2 + gyy ** 2) * 1.2, 0.15, 1.15)
el = (ground - np.percentile(ground, 2)) / max(1e-3, np.percentile(ground, 98) - np.percentile(ground, 2))
base_rgb = np.stack([0.78 + 0.12 * el, 0.72 + 0.08 * el, 0.6 - 0.05 * el], -1)
COLS = {2: (0.55, 0.75, 0.35), 4: (0.85, 0.45, 0.38), 5: (0.2, 0.55, 1.0), 6: (1.0, 1.0, 1.0), 7: (0.3, 0.6, 0.9), 8: (0.7, 0.7, 0.7), 0: (0.2, 0.2, 0.2)}
rgb = base_rgb.copy()
for kk, c in COLS.items(): rgb[k == kk] = c
tre = k == 3
th = np.clip(hag / 25, 0, 1)
rgb[tre] = np.stack([0.15 + 0.1 * (1 - th[tre]), 0.45 + 0.25 * (1 - th[tre]), 0.15 + 0.05 * th[tre]], -1)
bh = np.clip(hag / 15, 0, 1)
rgb[k == 4] = np.stack([0.95 - 0.3 * bh[k == 4], 0.55 - 0.25 * bh[k == 4], 0.45 - 0.2 * bh[k == 4]], -1)
img = (np.clip(rgb * shade[..., None], 0, 1) * 255).astype(np.uint8)
im = Image.fromarray(img).resize((NX * 2, NY * 2), Image.NEAREST)
leg = Image.new('RGB', (330, NY * 2), (25, 25, 30)); d = ImageDraw.Draw(leg)
try: f = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 16)
except Exception: f = ImageFont.load_default()
y = 16
d.text((16, y), 'Rocklin High — surface (lidar 2018)', fill=(255, 255, 255), font=f); y += 34
for lab_, c in [('ground (tint = elevation)', (200, 185, 150)), ('low vegetation < 2 m', COLS[2]), ('trees (darker = taller)', (40, 140, 50)), ('buildings (darker = taller)', (210, 110, 90)),
                ('vehicles', COLS[5]), ('poles / structures', COLS[6]), ('water', COLS[7]), ('other', COLS[8])]:
    c = tuple(int(v * 255) if isinstance(v, float) else v for v in c)
    d.rectangle([16, y + 3, 34, y + 19], fill=c); d.text((44, y), lab_, fill=(230, 230, 230), font=f); y += 26
y += 14
for line in [f'trees: {len(trees)} (tallest {max([t["h"] for t in trees] or [0]):.0f} m)', f'buildings measured: {len(blds)}', f'vehicles (2018): {len(vehicles)}', f'poles: {len(poles)}',
             f'ground {np.nanmin(ground) + off:.0f}–{np.nanmax(ground) + off:.0f} m', f'top {np.nanmax(top) + off:.0f} m max']:
    d.text((16, y), line, fill=(200, 200, 200), font=f); y += 24
d.text((16, NY * 2 - 30), 'USGS 3DEP lidar (public domain)', fill=(140, 140, 140), font=f)
full = Image.new('RGB', (NX * 2 + 330, NY * 2)); full.paste(im, (0, 0)); full.paste(leg, (NX * 2, 0))
full.save(os.path.join(DOCS, f'surface-{NAME}.jpg'), quality=90)

# 2) oblique 3D view (voxel-space style): camera south of the box, high up, looking north and down; rows are
#    drawn near to far with perspective in both directions; heights exaggerated ×1.3
VW, VH = 1800, 1100
view = np.zeros((VH, VW, 3), np.uint8)
sky_ = np.linspace(0, 1, VH)[:, None]
view[:] = (np.array([120, 160, 215]) * (1 - sky_ * 0.4) + np.array([200, 215, 235]) * sky_ * 0.4).astype(np.uint8)[:, None, :]
ybuf = np.full(VW, VH, np.int32)
gmin = float(np.percentile(ground, 1))
cam_h = float(np.percentile(top, 99.5)) + 260.0  # metres
back = 420  # camera this many cells south of the near edge
f_ = 900.0; horizon = -260.0; zx = 1.3
camx = NX / 2
edge_y = None
for j in range(NY - 1, -1, -1):  # near (south) to far: each row only fills what nearer rows left open
    dz = (NY - 1 - j) + back
    sx = np.arange(VW)
    wx = (camx + (sx - VW / 2) * dz / f_).astype(int)
    okx = (wx >= 0) & (wx < NX)
    if not okx.any(): continue
    hcol = np.where(okx, top[j, np.clip(wx, 0, NX - 1)], -1e9)
    sy = (horizon + (cam_h - hcol) * zx * f_ / dz).astype(np.int64)
    sy = np.clip(sy, 0, VH)
    colr = img[j, np.clip(wx, 0, NX - 1)]
    if edge_y is None:  # the near edge of the map: start the occlusion line there instead of filling to the bottom
        edge_y = int(sy[okx].max()); ybuf = np.where(okx, sy + 6, ybuf).astype(np.int32)
    for x in np.nonzero(okx & (sy < ybuf))[0]:
        view[sy[x]:ybuf[x], x] = colr[x]
    ybuf = np.where(okx, np.minimum(ybuf, sy), ybuf)
Image.fromarray(view[:min(VH, edge_y + 12)]).save(os.path.join(DOCS, f'surface-{NAME}-3d.jpg'), quality=88)
print('renders written')
