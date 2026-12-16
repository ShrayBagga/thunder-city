"""
The lidar's own 3D shape for the rebuilt near city, straight from the 2018 point cloud (the cached tiles
surface.py downloaded). Run with the same Python (laspy, numpy, scipy):

  python3 -I scripts/rocklin/lidar_scan.py

Writes, for the 'rhs' survey:
  public/city/v1/surface/rhs-roof2.bin.gz  int16, 0.5 m cells over the survey (2·nx × 2·ny, row-major, delta-coded per
      row): the scanned roof surface, game units in the photo-tile frame, on building cells only (0 elsewhere).
      Top of the highest return in each half-metre, holes filled from their neighbours, lone spikes and
      overhanging branches taken out.
  public/city/v1/surface/rhs-veg.bin.gz   the vegetation's own points (trees, hedges, shrubs), thinned to one per
      25 cm voxel: per point int16 x, y (game units from the survey origin), int16 z (game units, photo frame),
      uint8 depth into the canopy (255 = top), uint8 kind (0 tree, 1 shrub / hedge). Struct of arrays.
"""
import glob, gzip, json, math, os
import numpy as np
from scipy import ndimage
import laspy

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
NAME = 'rhs'
BBOX = (38.8106, -121.2570, 38.8186, -121.2470)
RAW = os.path.join(HERE, 'raw', 'lidar', 'USGS_LPC_CA_NoCAL_Wildfires_B5a_2018')
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
R = 6378137.0
def merc(lat, lon): return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))

meta = json.load(open(os.path.join(CITY, 'surface', f'{NAME}.json')))
X0, Y0, CELL, NX, NY, OFF = meta['x0'], meta['y0'], meta['cell'], meta['nx'], meta['ny'], meta['datum_m']
def grid(nm, dt): return np.frombuffer(gzip.decompress(open(os.path.join(CITY, 'surface', f'{NAME}-{nm}.bin.gz'), 'rb').read()), dt).reshape(NY, NX)
ground = grid('ground', '<i2').astype(np.float32)
top1 = grid('top', '<i2').astype(np.float32)
cls = grid('class', np.uint8)

S, W, N, E = BBOX
bx0, by0 = merc(S, W); bx1, by1 = merc(N, E)
xs, ys, zs, rn, nr, lc = [], [], [], [], [], []
for p in sorted(glob.glob(os.path.join(RAW, '*.laz'))):
    las = laspy.read(p)
    x, y, c = np.asarray(las.x), np.asarray(las.y), np.asarray(las.classification)
    m = (x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1) & ~np.isin(c, [7, 18])
    xs.append(x[m]); ys.append(y[m]); zs.append(np.asarray(las.z)[m]); lc.append(c[m])
mx, my, Z, LC = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs), np.concatenate(lc)
lon = np.degrees(mx / R); lat = np.degrees(2 * np.arctan(np.exp(my / R)) - math.pi / 2)
GX, GY = (lon - LON0) * KX, -(lat - LAT0) * KY
ci, cj = ((GX - X0) // CELL).astype(np.int64), ((GY - Y0) // CELL).astype(np.int64)
ok = (ci >= 0) & (cj >= 0) & (ci < NX) & (cj < NY)
GX, GY, Z, LC, ci, cj = GX[ok], GY[ok], Z[ok], LC[ok], ci[ok], cj[ok]
ZG = (Z + OFF) * 10  # game units, photo frame
HAG = (ZG - ground[cj, ci]) / 10
K1 = cls[cj, ci]  # what the 1 m cell is (surface.py)
print(f'{len(Z):,} points')

# ---------------------------------------------------------------- roofs, 0.5 m
FS = 2; FNX, FNY = NX * FS, NY * FS; STEP = CELL / FS
fi = ((GX - X0) / STEP).astype(np.int64).clip(0, FNX - 1); fj = ((GY - Y0) / STEP).astype(np.int64).clip(0, FNY - 1)
bld1 = cls == 4
bldF = np.kron(bld1, np.ones((FS, FS), bool))
pts = bldF[fj, fi] & (LC != 2) & (HAG > 1.5)
roof = np.full(FNY * FNX, -1e9, np.float32)
np.maximum.at(roof, (fj * FNX + fi)[pts], ZG[pts])
roof = roof.reshape(FNY, FNX)
have = roof > -1e8
# the outline at half a metre: a half-metre inside the 1 m building mask where the laser only hit the ground is
# outside the wall (the 1 m mask rounds every edge out to the metre)
gnd = np.bincount((fj * FNX + fi)[bldF[fj, fi] & (HAG < 0.6)], minlength=FNX * FNY).reshape(FNY, FNX)
bldF = bldF & ~((gnd > 0) & ~have)
# overhanging branches: a half-metre more than 1.5 m over its building neighbours' median is a tree, not roof
med = ndimage.median_filter(np.where(have, roof, np.nan), size=5, mode='nearest')
spike = have & np.isfinite(med) & (roof - med > 15)
roof[spike] = -1e9; have &= ~spike
# fill holes from neighbours (repeated 3×3 mean of the known cells), only on building cells
val = np.where(have, roof, 0.0); w = have.astype(np.float32)
for _ in range(6):
    need = bldF & (w == 0)
    if not need.any(): break
    s = ndimage.uniform_filter(val * (w > 0), 3) * 9; c = ndimage.uniform_filter((w > 0).astype(np.float32), 3) * 9
    fill = need & (c > 0)
    val[fill] = s[fill] / c[fill]; w[fill] = 1
roofOut = np.where(bldF & (w > 0), np.rint(val), 0).astype(np.int16)
# light denoise: 3×3 median on the roof cells (keeps ridges and edges, drops single bad returns)
m3 = ndimage.median_filter(roofOut, size=3)
roofOut = np.where(roofOut > 0, np.where(m3 > 0, m3, roofOut), 0).astype(np.int16)
lab0, n0 = ndimage.label(roofOut > 0)
if n0:
    sz = ndimage.sum(roofOut > 0, lab0, range(1, n0 + 1))
    roofOut[np.isin(lab0, 1 + np.nonzero(sz < 12)[0])] = 0  # specks under 3 m²: a stray return, not a building
print('roof cells (0.5 m)', int((roofOut > 0).sum()))
# Roofs are planes: find each roof's facets in the scan (sequential RANSAC, 15 cm), put every cell on its
# facet, and keep the scan as it is where no facet fits (chimneys, AC units, vents, skylights, dormer bits).
lab, nlab = ndimage.label(roofOut > 0)
roofP = roofOut.astype(np.float32).copy()
rng = np.random.default_rng(3)
nPlanes = 0
for sl, li in zip(ndimage.find_objects(lab), range(1, nlab + 1)):
    if sl is None: continue
    m = lab[sl] == li
    if m.sum() < 20: continue
    yy, xx = np.nonzero(m)
    P = np.stack([xx * STEP, yy * STEP, roofOut[sl][m].astype(np.float64)], 1)
    planes, members, rem = [], [], np.ones(len(P), bool)
    for _ in range(min(16, 2 + len(P) // 200)):
        idx = np.nonzero(rem)[0]
        if len(idx) < 24: break
        best, bc = None, 0
        for _t in range(200):
            a, b, c = P[rng.choice(idx, 3, replace=False)]
            nrm = np.cross(b - a, c - a); nn = np.linalg.norm(nrm)
            if nn < 1e-6: continue
            nrm /= nn
            if abs(nrm[2]) < 0.4: continue  # steeper than ~66°: not a roof
            cnt = int((np.abs((P[idx] - a) @ nrm) < 1.5).sum())
            if cnt > bc: bc, best = cnt, (a, nrm)
        if best is None or bc < 24: break
        a, nrm = best
        inl = idx[np.abs((P[idx] - a) @ nrm) < 1.5]
        # one facet is one connected patch: keep the biggest connected piece of the inliers
        g_ = np.zeros(m.shape, bool); g_[yy[inl], xx[inl]] = True
        gl, gn = ndimage.label(g_)
        if gn > 1:
            sizes = ndimage.sum(g_, gl, range(1, gn + 1)); keepL = 1 + int(np.argmax(sizes))
            inl = inl[gl[yy[inl], xx[inl]] == keepL]
        A = np.c_[P[inl, 0], P[inl, 1], np.ones(len(inl))]
        coef = np.linalg.lstsq(A, P[inl, 2], rcond=None)[0]
        inl = inl[np.abs(A @ coef - P[inl, 2]) < 2.0]
        if len(inl) < 24: break
        planes.append(coef); members.append(inl); rem[inl] = False
    if not planes: continue
    nPlanes += len(planes)
    # labels stay where each facet was found; cells no facet claimed take their nearest facet's label
    L = np.full(m.shape, -1, np.int32)
    for q, inl in enumerate(members): L[yy[inl], xx[inl]] = q
    if (L[yy, xx] < 0).any():
        _, (iy, ix) = ndimage.distance_transform_edt(L < 0, return_indices=True)
        L = L[iy, ix]
    lbl = L[yy, xx]
    zf = np.array([planes[q] @ (P[i, 0], P[i, 1], 1.0) for i, q in enumerate(lbl)])
    # what stands clear of its facet in a small patch (chimney, AC unit, vent stack) stays as scanned
    bump = np.zeros(m.shape, bool); bump[yy, xx] = (P[:, 2] - zf) > 6
    bl, bn = ndimage.label(bump)
    if bn:
        small = np.isin(bl, 1 + np.nonzero(ndimage.sum(bump, bl, range(1, bn + 1)) <= 16)[0])
        keepRaw = small[yy, xx]
    else:
        keepRaw = np.zeros(len(P), bool)
    out = np.where(keepRaw, P[:, 2], zf)
    blk = roofP[sl]; blk[yy, xx] = out; roofP[sl] = blk
roofOut = np.where(roofOut > 0, np.rint(roofP), 0).astype(np.int16)
print('roof facets', nPlanes, 'over', nlab, 'roofs')
d = np.diff(roofOut.astype(np.int32), axis=1, prepend=0).astype(np.int16)  # delta per row: compresses ~5×
open(os.path.join(CITY, 'surface', f'{NAME}-roof2.bin.gz'), 'wb').write(gzip.compress(d.astype('<i2').tobytes(), 9))

# ---------------------------------------------------------------- vegetation points
treeC = ndimage.binary_dilation(cls == 3, iterations=1) & ~bld1
shrubC = (cls == 2) & ~bld1
isTree = treeC[cj, ci] & (HAG > 1.2) & (LC != 2)
isShrub = shrubC[cj, ci] & (HAG > 0.25) & (HAG < 3.0) & (LC != 2) & ~isTree
sel = isTree | isShrub
vx, vy, vz, vk, vh = GX[sel], GY[sel], ZG[sel], isShrub[sel].astype(np.uint8), HAG[sel]
# one point per 25 cm voxel (the highest)
VX = 2.5
key = (((vy - Y0) // VX).astype(np.int64) * 40000 + ((vx - X0) // VX).astype(np.int64)) * 4000 + (vz // VX).astype(np.int64)
order = np.lexsort((-vz, key))
key, first = key[order], np.ones(len(order), bool)
first[1:] = key[1:] != key[:-1]
keep = order[first]
vx, vy, vz, vk, vh = vx[keep], vy[keep], vz[keep], vk[keep], vh[keep]
# depth into the canopy: per 1 m column, 0 at the lowest leaf return, 255 at the top
col = ((vy - Y0) // CELL).astype(np.int64) * NX + ((vx - X0) // CELL).astype(np.int64)
lo = np.full(NX * NY, 1e9, np.float32); hi = np.full(NX * NY, -1e9, np.float32)
np.minimum.at(lo, col, vz); np.maximum.at(hi, col, vz)
lo = ndimage.grey_erosion(lo.reshape(NY, NX), size=3).ravel(); hi = ndimage.grey_dilation(hi.reshape(NY, NX), size=3).ravel()
dep = np.clip((vz - lo[col]) / np.maximum(5, hi[col] - lo[col]) * 255, 0, 255).astype(np.uint8)
# order by 16 m block so the game can skip far ones cheaply, and so neighbours compress together
blk = ((vy - Y0) // 160).astype(np.int64) * 1000 + ((vx - X0) // 160).astype(np.int64)
o = np.lexsort((vz, vx, blk))
arrs = [np.rint(vx[o] - X0).astype('<i2'), np.rint(vy[o] - Y0).astype('<i2'), np.rint(vz[o]).astype('<i2'), dep[o], vk[o]]
n = len(o)
print('vegetation points', n, 'trees', int((vk == 0).sum()), 'shrubs', int((vk == 1).sum()))
hdr = np.array([n], '<u4').tobytes()
open(os.path.join(CITY, 'surface', f'{NAME}-veg.bin.gz'), 'wb').write(gzip.compress(hdr + b''.join(a.tobytes() for a in arrs), 9))
for f in (f'{NAME}-roof2.bin.gz', f'{NAME}-veg.bin.gz'):
    print(f, round(os.path.getsize(os.path.join(CITY, 'surface', f)) / 1e6, 2), 'MB')
