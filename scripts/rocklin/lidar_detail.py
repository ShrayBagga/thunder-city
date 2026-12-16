"""
Small things in the lidar for the rebuilt near city: the fence runs it caught, shrubs and hedges, street and
field lights, and the cars parked on driveways and kerbs (2018). Reads the raw point cloud surface.py cached
and its 1 m grids; run with the same Python (laspy, numpy, scipy, pillow):

  python3 -I scripts/rocklin/lidar_detail.py

Writes public/city/v1/surface/rhs-detail2.json (game units; heights in decimetres) and a check image
docs/sunset-city/detail-rhs.jpg (aerial photo, fences red, walls orange, shrubs green, lights yellow, cars blue).
"""
import glob, gzip, json, math, os
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw
import laspy

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
DOCS = os.path.join(HERE, '..', '..', 'docs', 'sunset-city')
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
ground = grid('ground', '<i2').astype(np.float32)  # game units
top = grid('top', '<i2').astype(np.float32)
cls = grid('class', np.uint8)

# ---------------------------------------------------------------- points
S, W, N, E = BBOX
bx0, by0 = merc(S, W); bx1, by1 = merc(N, E)
xs, ys, zs, rn, nr = [], [], [], [], []
for p in sorted(glob.glob(os.path.join(RAW, '*.laz'))):
    las = laspy.read(p)
    x, y, c = np.asarray(las.x), np.asarray(las.y), np.asarray(las.classification)
    m = (x >= bx0) & (x <= bx1) & (y >= by0) & (y <= by1) & ~np.isin(c, [7, 18])
    xs.append(x[m]); ys.append(y[m]); zs.append(np.asarray(las.z)[m]); rn.append(np.asarray(las.return_number)[m]); nr.append(np.asarray(las.number_of_returns)[m])
mx, my, Z = np.concatenate(xs), np.concatenate(ys), np.concatenate(zs)
RN, NR = np.concatenate(rn), np.concatenate(nr)
lon = np.degrees(mx / R); lat = np.degrees(2 * np.arctan(np.exp(my / R)) - math.pi / 2)
GX, GY = (lon - LON0) * KX, -(lat - LAT0) * KY
ci, cj = ((GX - X0) // CELL).astype(np.int64), ((GY - Y0) // CELL).astype(np.int64)
ok = (ci >= 0) & (cj >= 0) & (ci < NX) & (cj < NY)
GX, GY, Z, RN, NR, ci, cj = GX[ok], GY[ok], Z[ok], RN[ok], NR[ok], ci[ok], cj[ok]
HAG = ((Z + OFF) * 10 - ground[cj, ci]) / 10  # metres above the bare ground
print(f'{len(Z):,} points')

# ---------------------------------------------------------------- the map: where things can't be
det = json.load(open(os.path.join(CITY, 'detail', f'{NAME}.json')))['features']
FS = 2  # fine grid: 0.5 m
FNX, FNY = NX * FS, NY * FS
def raster(scale, polys=(), lines=()):
    im = Image.new('L', (NX * scale, NY * scale), 0); d = ImageDraw.Draw(im)
    P = lambda c: [((c[q] - X0) / CELL * scale, (c[q + 1] - Y0) / CELL * scale) for q in range(0, len(c), 2)]
    for c in polys:
        if len(c) >= 6: d.polygon(P(c), fill=1, outline=1)
    for c, w in lines:
        if len(c) >= 4: d.line(P(c), fill=1, width=max(1, int(round(w / CELL * scale))))
    return np.asarray(im, bool)
bldPolys = [f['c'] for f in det if f['k'] == 'building' and f['g'] == 'poly'] + [b[2] for b in json.load(open(os.path.join(CITY, 'rocklin.json')))['buildings']]
roads = [(f['c'], float(f['t']['hl']) + float(f['t']['hr'])) for f in det if f['k'] == 'road_paved']
lots = [f['c'] for f in det if f['k'] in ('parking', 'paved') and f['g'] == 'poly']
sports = [f['c'] for f in det if f['k'] in ('pitch', 'track', 'playground', 'sand') and f['g'] == 'poly']
pools = [f['c'] for f in det if f['k'] in ('pool', 'pool_photo') and f['g'] == 'poly']
mapFence = [f['c'] for f in det if f['k'] == 'fence']
bldF = ndimage.binary_dilation(raster(FS, bldPolys) | np.kron(cls == 4, np.ones((FS, FS), bool)), iterations=2)
roadF = raster(FS, lines=roads)
lotF = raster(FS, lots)
sportF = raster(FS, sports)
poolF = raster(FS, pools)
fenceMapF = ndimage.binary_dilation(raster(FS, lines=[(c, 10) for c in mapFence]), iterations=3)
up2 = lambda a: np.kron(a, np.ones((FS, FS), a.dtype))
vehF = ndimage.binary_dilation(up2(cls == 5), iterations=1)

# ---------------------------------------------------------------- fences and walls: thin, solid, 1–2.6 m
fi, fj = ((GX - X0) / (CELL / FS)).astype(np.int64), ((GY - Y0) / (CELL / FS)).astype(np.int64)
fi = fi.clip(0, FNX - 1); fj = fj.clip(0, FNY - 1)
fidx = fj * FNX + fi
mid = (HAG >= 0.9) & (HAG <= 2.7)
nmid = np.bincount(fidx[mid], minlength=FNX * FNY).reshape(FNY, FNX)
nveg = np.bincount(fidx[mid & (RN < NR)], minlength=FNX * FNY).reshape(FNY, FNX)  # split pulses: leaves
nhi = np.bincount(fidx[HAG > 3.0], minlength=FNX * FNY).reshape(FNY, FNX)
hiNear = ndimage.maximum_filter(nhi, size=3) > 0  # anything over 3 m within 0.5 m: a tree, a roof edge, a car top
cand = (nmid >= 1) & ~hiNear & ~bldF & ~roadF & ~vehF & ~poolF & ~fenceMapF
print('fence candidate cells', int(cand.sum()))
# blobs (shrubs, cars, piles) vs lines: a blob survives an opening with a 1.5 m square, a fence line doesn't
blob = ndimage.binary_dilation(ndimage.binary_opening(cand, np.ones((3, 3), bool)), iterations=1)
line = cand & ~blob
lab, nl = ndimage.label(ndimage.binary_closing(line, np.ones((3, 3), bool)) & ~blob, np.ones((3, 3), bool))
rng = np.random.default_rng(7)
fences = []
step = CELL / FS
for sl, li in zip(ndimage.find_objects(lab), range(1, nl + 1)):
    if sl is None: continue
    m = (lab[sl] == li) & cand[sl]
    if m.sum() < 6: continue
    yy, xx = np.nonzero(m)
    pts = np.stack([(xx + sl[1].start + 0.5) * step + X0, (yy + sl[0].start + 0.5) * step + Y0], 1)  # game units
    veg = nveg[sl][m].astype(float); tot = nmid[sl][m].astype(float)
    rem = np.ones(len(pts), bool)
    for _ in range(12):
        P = pts[rem]
        if len(P) < 6: break
        best, bi = 0, None
        for _t in range(150):
            a, b = rng.choice(len(P), 2, replace=False)
            d = P[b] - P[a]; L = np.hypot(*d)
            if L < 15: continue
            u = d / L
            dist = np.abs((P[:, 0] - P[a, 0]) * u[1] - (P[:, 1] - P[a, 1]) * u[0])
            inl = dist < 4.0
            if inl.sum() > best: best, bi = inl.sum(), (P[a], u)
        if bi is None or best < 6: break
        o, u = bi
        dist = np.abs((P[:, 0] - o[0]) * u[1] - (P[:, 1] - o[1]) * u[0]); inl = dist < 4.0
        Q = P[inl]
        c0 = Q.mean(0); ev, evec = np.linalg.eigh(np.cov((Q - c0).T)); u = evec[:, 1]  # refine by PCA
        s = (Q - c0) @ u
        order = np.argsort(s); s = s[order]
        cuts = np.nonzero(np.diff(s) > 16)[0]  # gaps over 1.6 m split the run
        runs = np.split(np.arange(len(s)), cuts + 1)
        run = max(runs, key=len)
        s0, s1 = s[run[0]], s[run[-1]]
        idx_all = np.nonzero(rem)[0][inl][order]
        rem[idx_all[run]] = False
        Lr = s1 - s0
        if Lr < 30 or len(run) < 6: continue
        occ = len(np.unique(np.floor(s[run] / step))) / max(1, Lr / step)
        if occ < 0.45: continue
        sel = idx_all[run]
        vf = veg[sel].sum() / max(1, tot[sel].sum())
        if vf > 0.45: continue  # leafy: a hedge, not a fence
        p0, p1 = c0 + u * s0, c0 + u * s1
        # height: the fence's top over the bare ground, from the points along it
        sel_pts = (np.abs((GX - p0[0]) * u[1] - (GY - p0[1]) * u[0]) < 4) & mid
        tt = ((GX - p0[0]) * u[0] + (GY - p0[1]) * u[1])
        sel_pts &= (tt > 0) & (tt < Lr)
        h = float(np.percentile(HAG[sel_pts], 90)) if sel_pts.sum() > 4 else 1.8
        fences.append([p0[0], p0[1], p1[0], p1[1], min(2.5, max(1.1, h))])
print('fence segments', len(fences))

# merge pieces of one fence: nearly parallel, in line, ends within 2.5 m
def merge(segs):
    segs = [list(s) for s in segs]
    changed = True
    while changed:
        changed = False
        for i in range(len(segs)):
            for j in range(i + 1, len(segs)):
                a, b = segs[i], segs[j]
                ua = np.array([a[2] - a[0], a[3] - a[1]]); La = np.hypot(*ua); ua /= La
                ub = np.array([b[2] - b[0], b[3] - b[1]]); Lb = np.hypot(*ub); ub /= Lb
                if abs(ua @ ub) < math.cos(math.radians(10)): continue
                off = abs((b[0] - a[0]) * ua[1] - (b[1] - a[1]) * ua[0]) + abs((b[2] - a[0]) * ua[1] - (b[3] - a[1]) * ua[0])
                if off > 2 * 6: continue
                ta = [0, La]; tb = sorted([(b[0] - a[0]) * ua[0] + (b[1] - a[1]) * ua[1], (b[2] - a[0]) * ua[0] + (b[3] - a[1]) * ua[1]])
                gap = max(tb[0] - ta[1], ta[0] - tb[1])
                if gap > 25: continue
                t0, t1 = min(ta[0], tb[0]), max(ta[1], tb[1])
                o = np.array(a[:2])
                p0, p1 = o + ua * t0, o + ua * t1
                h = (a[4] * La + b[4] * Lb) / (La + Lb)
                segs[i] = [p0[0], p0[1], p1[0], p1[1], h]; segs.pop(j); changed = True; break
            if changed: break
    return segs
fences = merge(fences)
# square them up with the nearest house (tract fences run with the lots): snap within 12°
bc = []
for c in bldPolys:
    q = np.array(c, float).reshape(-1, 2)
    if len(q) < 3: continue
    e = np.diff(np.vstack([q, q[:1]]), axis=0); Ls = np.hypot(e[:, 0], e[:, 1]); k = int(np.argmax(Ls))
    bc.append((q.mean(0), math.atan2(e[k, 1], e[k, 0])))
BC = np.array([b[0] for b in bc]); BA = np.array([b[1] for b in bc])
out = []
for f in fences:
    mxy = np.array([(f[0] + f[2]) / 2, (f[1] + f[3]) / 2]); L = math.hypot(f[2] - f[0], f[3] - f[1])
    a = math.atan2(f[3] - f[1], f[2] - f[0])
    k = int(np.argmin(np.hypot(*(BC - mxy).T)))
    if np.hypot(*(BC[k] - mxy)) < 400:
        best = min((BA[k] + q * math.pi / 2 for q in range(-4, 5)), key=lambda t: abs(math.remainder(a - t, math.pi)))
        if abs(math.remainder(a - best, math.pi)) < math.radians(12): a = best
    ux, uy = math.cos(a), math.sin(a)
    out.append([mxy[0] - ux * L / 2, mxy[1] - uy * L / 2, mxy[0] + ux * L / 2, mxy[1] + uy * L / 2, f[4]])
fences = out
# walls: long, tall runs beside a road (sound walls) are block; the rest are wood
roadD = ndimage.distance_transform_edt(~roadF) * step
def walltype(f):
    L = math.hypot(f[2] - f[0], f[3] - f[1])
    ds = [roadD[int((f[1] + (f[3] - f[1]) * t - Y0) / step), int((f[0] + (f[2] - f[0]) * t - X0) / step)] for t in (0.25, 0.5, 0.75)
          if 0 <= int((f[1] + (f[3] - f[1]) * t - Y0) / step) < FNY and 0 <= int((f[0] + (f[2] - f[0]) * t - X0) / step) < FNX]
    return 1 if (L > 250 and ds and max(ds) < 120 and f[4] > 1.6) else 0
lidarFences = [f for f in fences if math.hypot(f[2] - f[0], f[3] - f[1]) >= 30]

# lidar runs count only in the neighbourhoods (on campus and in lots they are rows of cars, racks, rails)
houseMask = np.zeros((FNY, FNX), bool)
im_ = Image.new('L', (FNX, FNY), 0); d_ = ImageDraw.Draw(im_)
for k_, z_, pts_ in json.load(open(os.path.join(CITY, 'rocklin.json')))['buildings']:
    if k_ == 0 and len(pts_) >= 6: d_.polygon([((pts_[q] - X0) / step, (pts_[q + 1] - Y0) / step) for q in range(0, len(pts_), 2)], fill=1)
houseD = ndimage.distance_transform_edt(~np.asarray(im_, bool)) * step
def at(F_, x, y):
    i, j = int((x - X0) / step), int((y - Y0) / step)
    return F_[j, i] if 0 <= i < FNX and 0 <= j < FNY else None
fences = [f for f in lidarFences if (at(houseD, (f[0] + f[2]) / 2, (f[1] + f[3]) / 2) or 1e9) < 250]
fenceOut = [[round(f[0]), round(f[1]), round(f[2]), round(f[3]), round(f[4] * 10), walltype(f)] for f in fences if math.hypot(f[2] - f[0], f[3] - f[1]) >= 20]
print('fences', len(fenceOut), 'walls', sum(f[5] for f in fenceOut), 'total m', round(sum(math.hypot(f[2] - f[0], f[3] - f[1]) for f in fenceOut) / 10))

# ---------------------------------------------------------------- shrubs and hedges: low vegetation, 0.4–2.4 m
hag1 = (top - ground) / 10
no1 = (raster(1, bldPolys) | raster(1, lines=roads) | raster(1, lots) | raster(1, sports) | raster(1, pools))
# the aerial photo, 1 px per metre: shrubs are dark foliage; tall dry grass and weeds are bright
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
ACH, AX0, AY0 = idx['chunk'], idx['x0'], idx['y0']
photo = Image.new('L', (NX, NY), 255)
for pth in glob.glob(os.path.join(CITY, 'aerial', '*_*.webp')):
    a, b = map(int, os.path.basename(pth)[:-5].split('_'))
    cx0, cy0 = AX0 + a * ACH, AY0 + b * ACH
    if cx0 > X0 + NX * CELL or cy0 > Y0 + NY * CELL or cx0 + ACH < X0 or cy0 + ACH < Y0: continue
    photo.paste(Image.open(pth).convert('L').resize((int(ACH / CELL), int(ACH / CELL))), (int((cx0 - X0) / CELL), int((cy0 - Y0) / CELL)))
lum = ndimage.uniform_filter(np.asarray(photo, np.float32), 2)
low = (cls == 2) & ~no1 & (hag1 >= 0.6) & (lum < 105)
low &= ndimage.binary_opening(low | ((cls == 3) & (hag1 < 4)), np.ones((2, 2), bool))  # at least a 2 × 2 m clump
hmax = ndimage.maximum_filter(np.where(low, hag1, 0), size=3)
ii = np.argwhere(low)
rng.shuffle(ii)
taken = {}
SP = 14  # 1.4 m between shrub centres
shrubs = []
for (j, i) in ii:
    x, y = X0 + (i + rng.uniform(0.2, 0.8)) * CELL, Y0 + (j + rng.uniform(0.2, 0.8)) * CELL
    gx, gy = int(x // SP), int(y // SP)
    if any(math.hypot(x - q[0], y - q[1]) < SP for a in range(-1, 2) for b in range(-1, 2) for q in taken.get((gx + a, gy + b), ())): continue
    h = float(min(2.4, max(0.5, hmax[j, i])))
    taken.setdefault((gx, gy), []).append((x, y))
    shrubs += [round(x), round(y), round(h * 10)]
print('shrubs', len(shrubs) // 3)

# ---------------------------------------------------------------- lights from the lidar's poles
pavedF = roadF | lotF
pd, (pj, pi) = ndimage.distance_transform_edt(~pavedF, return_indices=True)
sportD = ndimage.distance_transform_edt(~(sportF | lotF)) * step
mapLamps = [f['c'][:2] for f in det if f['k'] in ('lamp', 'mast') and f['g'] == 'pt']
lights = []
for p in meta['poles']:
    x, y, h = p['x'], p['y'], p['h']
    i, j = int((x - X0) / step), int((y - Y0) / step)
    if not (0 <= i < FNX and 0 <= j < FNY) or bldF[j, i] or h < 5.5: continue
    d = pd[j, i] * step
    if h >= 13:
        if sportD[j, i] < 400: lights.append([x, y, round(h * 10), 2, 0])
        continue
    if d > 70: continue  # off the pavement: a flagpole, a sign, a tree the shape test kept
    if d < 5:  # standing in a parking lot: a shoebox on top
        lights.append([x, y, round(h * 10), 1, 0]); continue
    tx, ty = X0 + (pi[j, i] + 0.5) * step, Y0 + (pj[j, i] + 0.5) * step
    lights.append([x, y, round(h * 10), 0, round(math.atan2(ty - y, tx - x), 2)])
for (x, y) in mapLamps:  # the map's lamps the lidar missed
    if all(math.hypot(x - q[0], y - q[1]) > 40 for q in lights):
        i, j = int((x - X0) / step), int((y - Y0) / step)
        if 0 <= i < FNX and 0 <= j < FNY:
            tx, ty = X0 + (pi[j, i] + 0.5) * step, Y0 + (pj[j, i] + 0.5) * step
            d = pd[j, i] * step
            lights.append([round(x), round(y), 85, 0 if d >= 5 else 1, round(math.atan2(ty - y, tx - x), 2) if d >= 5 else 0])
print('lights', len(lights), {t: sum(1 for q in lights if q[3] == t) for t in (0, 1, 2)})

# ---------------------------------------------------------------- parked cars off the lots (driveways, kerbs)
cars = []
for v in meta['vehicles']:
    i, j = int((v['x'] - X0) / step), int((v['y'] - Y0) / step)
    if not (0 <= i < FNX and 0 <= j < FNY) or lotF[j, i] or v['l'] > 7.5: continue
    cars.append([v['x'], v['y'], v['a'], 1 if v['truck'] else 0])
print('driveway/kerb cars', len(cars))

json.dump({'source': 'USGS 3DEP lidar 2018 (public domain), scripts/rocklin/lidar_detail.py', 'fences': fenceOut, 'shrubs': shrubs, 'lights': lights, 'cars': cars},
          open(os.path.join(CITY, 'surface', f'{NAME}-detail2.json'), 'w'), separators=(',', ':'))

# ---------------------------------------------------------------- check image: aerial photo + what was found
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
ACH, AX0, AY0 = idx['chunk'], idx['x0'], idx['y0']
SC = 4  # px per metre
im = Image.new('RGB', (NX * SC, NY * SC), (40, 40, 40))
for pth in glob.glob(os.path.join(CITY, 'aerial', '*_*.webp')):
    a, b = map(int, os.path.basename(pth)[:-5].split('_'))
    cx0, cy0 = AX0 + a * ACH, AY0 + b * ACH
    if cx0 > X0 + NX * CELL or cy0 > Y0 + NY * CELL or cx0 + ACH < X0 or cy0 + ACH < Y0: continue
    tile = Image.open(pth).convert('L').convert('RGB').resize((int(ACH / CELL * SC), int(ACH / CELL * SC)))
    im.paste(tile, (int((cx0 - X0) / CELL * SC), int((cy0 - Y0) / CELL * SC)))
d = ImageDraw.Draw(im)
T = lambda x, y: ((x - X0) / CELL * SC, (y - Y0) / CELL * SC)
for k in range(0, len(shrubs), 3):
    x, y = T(shrubs[k], shrubs[k + 1]); r = 2.5
    d.ellipse([x - r, y - r, x + r, y + r], fill=(60, 220, 60))
for f in fenceOut: d.line([T(f[0], f[1]), T(f[2], f[3])], fill=(255, 140, 0) if f[5] else (255, 40, 40), width=3)
for q in lights:
    x, y = T(q[0], q[1]); r = 5 if q[3] == 2 else 4
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 235, 40))
for c in cars:
    x, y = T(c[0], c[1]); d.rectangle([x - 5, y - 5, x + 5, y + 5], outline=(60, 140, 255), width=2)
im.save(os.path.join(DOCS, f'detail-{NAME}.jpg'), quality=85)
print('wrote', os.path.join('public/city/v1/surface', f'{NAME}-detail2.json'))
