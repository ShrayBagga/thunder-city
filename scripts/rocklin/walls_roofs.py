"""
Walls, step 3b — the real roofs: each house's roof fitted as flat planes to the 2018 USGS lidar (about 6 points per m²,
public domain), coloured from the 2022 USDA aerial photo (NAIP, 60 cm, public domain). Houses built after the lidar, or
hidden under trees, get none (the exporter then closes them with a plain hipped roof).

  <geo venv>/bin/python scripts/rocklin/walls_roofs.py <name>

Also slides the mapped outlines in buildings.json onto the measured roofs.
Writes ~/RocklinData/walls/<name>/roofs.json: { building id: { o, u, nx, nz, cell, rgb, levels: [{ cells, own, h }] } } — a grid
in the house's own axes (o + u·i·cell + v·j·cell, v = u turned 90°); a level is one continuous piece of roof: which cells it
covers (bits; own: not counting the bit tucked under an upper storey) and its corner heights over the lidar's bare ground at the house. And roofs.jpg, a check picture.
"""
import io, json, math, os, sys, urllib.request
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree
from PIL import Image, ImageDraw

NAME = sys.argv[1]
DIR = os.path.expanduser(f'~/RocklinData/walls/{NAME}')
LAT0, LON0 = 38.802, -121.2565
KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10
CELL, TOL, OVER = 5.0, 1.5, 9.0          # grid 50 cm; a point is on a plane within 15 cm; roofs reach up to 90 cm past the mapped outline
L = np.load(os.path.join(DIR, 'lidar.npz')); P, CLS = L['pts'].astype(float), L['cls']
B = json.load(open(os.path.join(DIR, 'buildings.json')))['buildings']
X0, Z0, LC = float(L['x0']), float(L['z0']), float(L['cell']); NZ, NX = L['top'].shape
rng = np.random.default_rng(1)

# the aerial photo over the same box, about 25 cm per pixel
PX = 4.0; W, H = int(NX * LC / PX), int(NZ * LC / PX); ap = os.path.join(DIR, 'aerial.png')
if not os.path.exists(ap):
    w, e, n, s = X0 / KX + LON0, (X0 + NX * LC) / KX + LON0, -Z0 / KY + LAT0, -(Z0 + NZ * LC) / KY + LAT0
    ph = round(W * (n - s) / (e - w))                                    # the server keeps degrees square
    u = ('https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage'
         f'?bbox={w},{s},{e},{n}&bboxSR=4326&imageSR=4326&size={W},{ph}&format=png&interpolation=RSP_CubicConvolution&f=image')
    im = Image.open(io.BytesIO(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'mapgen/1.0'}), timeout=180).read())).convert('RGB')
    im.resize((W, H), Image.LANCZOS).save(ap)
AIR = np.asarray(Image.open(ap).convert('RGB')).astype(np.float32)


def inside(poly, pts):
    a, b = poly, np.roll(poly, -1, 0); x, y = pts[:, 0:1], pts[:, 1:2]
    c = (a[:, 1] > y) != (b[:, 1] > y); t = (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / np.where(b[:, 1] == a[:, 1], 1e-9, b[:, 1] - a[:, 1]) + a[:, 0]
    return (c & (x < t)).sum(1) % 2 == 1
def edge_d(poly, pts):
    d = np.full(len(pts), 1e9)
    for a, b in zip(poly, np.roll(poly, -1, 0)):
        e = b - a; t = np.clip(((pts - a) @ e) / max(e @ e, 1e-9), 0, 1); d = np.minimum(d, np.hypot(*(pts - a - t[:, None] * e).T))
    return d


def planes(q):
    """Flat faces in a house's points: RANSAC, biggest first, each grown to one connected patch."""
    left = np.arange(len(q)); out = []; tree = cKDTree(q[:, :2])
    while len(left) > 25 and len(out) < 14:
        best = None; sub = q[left]; near = cKDTree(sub[:, :2])
        for _ in range(260):
            i = rng.integers(len(sub)); nb = near.query_ball_point(sub[i, :2], 28)
            if len(nb) < 6: continue
            a, b, c = sub[rng.choice(nb, 3, replace=False)]; n = np.cross(b - a, c - a); L_ = np.linalg.norm(n)
            if L_ < 60 or abs(n[2]) / L_ < 0.62: continue                  # no sliver picks, nothing steeper than 52°
            n /= n[2]; k = np.abs((sub - a) @ n) < TOL * 1.0 * math.sqrt(n @ n); s = k.sum()
            if best is None or s > best[0]: best = (s, k)
        if best is None or best[0] < 22: break
        k = best[1]
        for _ in range(3):
            A = np.c_[sub[k][:, :2], np.ones(k.sum())]; co = np.linalg.lstsq(A, sub[k][:, 2], rcond=None)[0]
            k = np.abs(np.c_[sub[:, :2], np.ones(len(sub))] @ co - sub[:, 2]) < TOL * math.sqrt(1 + co[0] ** 2 + co[1] ** 2)
            if k.sum() < 10: break
        idx = np.flatnonzero(k)
        if len(idx) < 22: left = left[~k] if k.any() else left[:-1]; continue
        g = cKDTree(sub[idx, :2]).query_pairs(12, output_type='ndarray')   # its biggest patch (1.2 m steps)
        from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
        _, lab = connected_components(coo_matrix((np.ones(len(g)), (g[:, 0], g[:, 1])), shape=(len(idx),) * 2), directed=False)
        idx = idx[lab == np.bincount(lab).argmax()]
        if len(idx) >= 22: out.append((co, left[idx]))
        left = np.delete(left, idx)
    return out


def onto_roof(poly, g):
    """The mapped outline is off by up to a metre or two: slide it to where it covers the measured roof best."""
    c, r = poly.mean(0), np.abs(poly - poly.mean(0)).max() + 45
    i0, j0, i1, j1 = int((c[0] - r - X0) / LC), int((c[1] - r - Z0) / LC), int((c[0] + r - X0) / LC), int((c[1] + r - Z0) / LC)
    if i0 < 0 or j0 < 0 or i1 >= NX or j1 >= NZ: return np.zeros(2)
    up = 2; hi = ((L['top'] - L['ground'])[j0:j1, i0:i1] > 22).repeat(up, 0).repeat(up, 1); s_ = LC / up; best = (-1, None)
    for dx in np.arange(-20, 21, 2.5):
        for dz in np.arange(-20, 21, 2.5):
            im = Image.new('L', hi.shape[::-1]); ImageDraw.Draw(im).polygon([((x + dx - X0) / s_ - i0 * up, (z + dz - Z0) / s_ - j0 * up) for x, z in poly], fill=1); m = np.asarray(im) > 0
            ring = ndimage.binary_dilation(m, iterations=5) & ~m             # roof inside, none just outside; a metre costs a little
            v_ = hi[m].mean() - 0.6 * hi[ring].mean() - 0.004 * math.hypot(dx, dz) / 2.5
            if v_ > best[0]: best = (v_, np.array([dx, dz]))
    return best[1] if best[0] > 0.45 else np.zeros(2)              # no roof there in 2018: leave it


roofs, stats, moved = {}, [], []
for b in B:
    b.setdefault('pts0', b['pts'])
    d_ = onto_roof(np.array(b['pts0'], float).reshape(-1, 2), b['ground']); moved.append(math.hypot(*d_) / 10)
    b['pts'] = [round(float(v), 1) for v in (np.array(b['pts0'], float).reshape(-1, 2) + d_).ravel()]
    poly = np.array(b['pts'], float).reshape(-1, 2); g = b['ground']; lo, hi = poly.min(0) - 12, poly.max(0) + 12
    near = (P[:, 0] > lo[0]) & (P[:, 0] < hi[0]) & (P[:, 1] > lo[1]) & (P[:, 1] < hi[1]) & (P[:, 2] > g + 21) & (CLS != 2)
    q = P[near]
    if len(q): q = q[inside(poly, q[:, :2]) | (edge_d(poly, q[:, :2]) < OVER)]
    area = abs(0.5 * np.sum(poly[:, 0] * np.roll(poly[:, 1], -1) - np.roll(poly[:, 0], -1) * poly[:, 1])) / 100
    if len(q) < 1.5 * area: stats.append((b['id'], 'no roof in the lidar')); continue
    F = planes(q)
    if not F: stats.append((b['id'], 'no flat faces')); continue
    lab = np.full(len(q), -1)
    for k, (_, idx) in enumerate(F): lab[idx] = k
    on = lab >= 0; qq, ll = q[on], lab[on]; tree = cKDTree(qq[:, :2]); co = np.array([c for c, _ in F])
    cen = np.array([qq[ll == k].mean(0) if (ll == k).any() else [0, 0, 0] for k in range(len(F))])
    # the house's own axes: its walls' main direction
    e = np.roll(poly, -1, 0) - poly; ang = np.arctan2(e[:, 1], e[:, 0]) * 4; w = np.hypot(*e.T); th = math.atan2((w * np.sin(ang)).sum(), (w * np.cos(ang)).sum()) / 4
    u = np.array([math.cos(th), math.sin(th)]); v = np.array([-u[1], u[0]])
    s, t = qq[:, :2] @ u, qq[:, :2] @ v; s0, t0 = s.min() - 2, t.min() - 2; nx, nz = int((s.max() + 2 - s0) / CELL) + 2, int((t.max() + 2 - t0) / CELL) + 2
    o = u * s0 + v * t0; at = lambda i, j: o + u * (np.asarray(i)[..., None] * CELL) + v * (np.asarray(j)[..., None] * CELL)
    cj, ci_ = np.mgrid[0:nz - 1, 0:nx - 1]; C0 = at(ci_ + 0.5, cj + 0.5).reshape(-1, 2)   # cell centres
    d, nn = tree.query(C0, k=7); votes = ll[nn]; face = np.array([np.bincount(r, minlength=len(F)).argmax() for r in votes]).reshape(nz - 1, nx - 1)
    has = (d[:, 0] < 5).reshape(face.shape)
    has = ndimage.binary_closing(np.pad(has, 6), np.ones((7, 7)))[6:-6, 6:-6] | has; has = ndimage.binary_fill_holes(has); has = ndimage.binary_opening(has, np.ones((3, 3)))
    # faces that fold into each other make one level; a drop between two (an upper storey over a garage roof) starts another
    zf = (np.c_[C0, np.ones(len(C0))] @ co.T).reshape(*face.shape, len(F)); jump = {}
    for A, Bc in (((slice(None), slice(0, -1)), (slice(None), slice(1, None))), ((slice(0, -1), slice(None)), (slice(1, None), slice(None)))):
        fa, fb, ok = face[A], face[Bc], has[A] & has[Bc]; za, zb = zf[A], zf[Bc]
        for j, i in zip(*np.nonzero(ok & (fa != fb))):
            m, n = fa[j, i], fb[j, i]; jump.setdefault((min(m, n), max(m, n)), []).append(abs((za[j, i, m] + zb[j, i, m] - za[j, i, n] - zb[j, i, n]) / 2))
    lev = np.arange(len(F))
    for (m, n), js in jump.items():
        if len(js) >= 2 and np.median(js) < 4.5: lev[lev == lev[n]] = lev[m]
    L_ = lev[face]; sizes = np.bincount(L_[has], minlength=len(F))
    for _ in range(3):                                                   # straight edges between levels
        cnt = np.stack([ndimage.uniform_filter((has & (L_ == k)).astype(float), 5) for k in range(len(F))]); L_ = np.where(has, cnt.argmax(0), L_)
    ar = has.sum() * CELL * CELL / 100
    if ar < 0.55 * area: stats.append((b['id'], f'only {ar:.0f} of {area:.0f} m² seen')); continue
    levels = []
    for k in np.unique(L_[has]):
        own = ndimage.binary_opening(has & (L_ == k), np.ones((2, 2)))
        if own.sum() < 10: continue
        cells = own | (ndimage.binary_dilation(own, iterations=2) & has)     # and a metre under the upper storey beside it (cut back below)
        mem = np.flatnonzero(lev == k); use = np.isin(ll, mem)
        if use.sum() < 8: continue
        vm = np.zeros((nz, nx), bool)
        for dj in (0, 1):
            for di in (0, 1): vm[dj:nz - 1 + dj, di:nx - 1 + di] |= cells
        vj, vi = np.nonzero(vm); V = at(vi.astype(float), vj.astype(float)); tr = cKDTree(qq[use][:, :2]); lu = ll[use]
        _, nn = tr.query(V, k=min(6, use.sum())); z = np.empty(len(V))
        for i, r in enumerate(lu[nn]):                                   # crisp ridges and valleys: where faces meet, the lower or the upper one
            a = np.bincount(r).argmax(); z0_ = z[i] = co[a] @ [*V[i], 1]
            for n in set(r.tolist()) - {a}:
                zk = co[n] @ [*V[i], 1]
                if abs(zk - z0_) < 7: z[i] = min(z[i], zk) if co[n] @ [*cen[a][:2], 1] > cen[a][2] else max(z[i], zk)
        h = np.full((nz, nx), np.nan); h[vj, vi] = z - g; levels.append([cells, own, h])
    if not levels: stats.append((b['id'], 'no levels')); continue
    mid = lambda h: (h[:-1, :-1] + h[1:, :-1] + h[:-1, 1:] + h[1:, 1:]) / 4
    for lv in levels:
        for ot in levels:
            if ot is not lv: lv[0] = lv[0] & ~(ot[1] & ~lv[1] & ~(mid(ot[2]) > mid(lv[2]) + 4))
    Gv = at(*np.meshgrid(np.arange(nx, dtype=float), np.arange(nz, dtype=float))).reshape(-1, 2)
    ix, iy = (Gv[:, 0] - X0) / PX - 0.5, (Gv[:, 1] - Z0) / PX - 0.5
    rgb = np.stack([ndimage.map_coordinates(AIR[..., c], [iy, ix], order=1, mode='nearest') for c in range(3)], 1).reshape(nz, nx, 3)
    # colours from the middle of the roof outwards (the photo's edges mix in lawn, and it lies within a metre or so)
    core = np.zeros((nz, nx), bool); core[:-1, :-1] = ndimage.binary_erosion(has, iterations=2); core = core if core.any() else np.ones_like(core)
    rgb = rgb[tuple(ndimage.distance_transform_edt(~core, return_distances=False, return_indices=True))]
    roofs[b['id']] = {'o': o.round(1).tolist(), 'u': u.round(5).tolist(), 'nx': nx, 'nz': nz, 'cell': CELL, 'rgb': rgb.round().astype(int).reshape(-1, 3).tolist(),
                      'levels': [{'cells': np.packbits(c).tolist(), 'own': np.packbits(w_).tolist(), 'h': [None if np.isnan(x) else round(float(x), 1) for x in h.ravel()]} for c, w_, h in levels]}
    cov = on.mean()
    stats.append((b['id'], f'{len(F)} faces, {cov * 100:.0f}% of points on them'))
J = json.load(open(os.path.join(DIR, 'buildings.json'))); J['buildings'] = B; json.dump(J, open(os.path.join(DIR, 'buildings.json'), 'w'))
json.dump(roofs, open(os.path.join(DIR, 'roofs.json'), 'w'), separators=(',', ':'))
fits = [int(s.split()[0]) for _, s in stats if 'faces,' in s]
print(f'outlines moved {np.median(moved):.2f} m (typical), {max(moved):.1f} m (most)')
print(f'{NAME}: {len(roofs)} of {len(B)} roofs measured (typically {np.median(fits) if fits else 0:.0f} flat faces); the rest: {[s for s in stats if "faces," not in s[1]][:12]}')

im = Image.fromarray(AIR.astype(np.uint8)); dr = ImageDraw.Draw(im)
sh = np.zeros((H, W), np.float32); m = np.zeros((H, W), bool)
for r in roofs.values():
    u = np.array(r['u']); v = np.array([-u[1], u[0]]); n_, w_ = r['nz'], r['nx']
    for lv in r['levels']:
        z = np.array([np.nan if x is None else x for x in lv['h']], float).reshape(n_, w_); c_ = np.unpackbits(np.array(lv['cells'], np.uint8))[:(n_ - 1) * (w_ - 1)].reshape(n_ - 1, w_ - 1) > 0
        gx = (z[:-1, 1:] - z[:-1, :-1] + z[1:, 1:] - z[1:, :-1]) / 2; gz = (z[1:, :-1] - z[:-1, :-1] + z[1:, 1:] - z[:-1, 1:]) / 2
        l = 0.5 + ((gx * u[0] + gz * v[0]) - (gx * u[1] + gz * v[1])) * 0.12
        up = 4; jj, ii = np.mgrid[0:(n_ - 1) * up, 0:(w_ - 1) * up] / up; p = np.array(r['o']) + u * (ii[..., None] * CELL) + v * (jj[..., None] * CELL)
        a, c = ((p[..., 1] - Z0) / PX).astype(int).clip(0, H - 1), ((p[..., 0] - X0) / PX).astype(int).clip(0, W - 1); k = c_[jj.astype(int), ii.astype(int)]
        sh[a[k], c[k]] = np.nan_to_num(l[jj.astype(int), ii.astype(int)][k], nan=0.5); m[a[k], c[k]] = True
out = AIR * 0.55; out[m] = (np.clip(sh, 0, 1)[..., None] * 255)[m]
im2 = Image.fromarray(out.clip(0, 255).astype(np.uint8)); dr = ImageDraw.Draw(im2)
for b in B: dr.polygon([((b['pts'][i] - X0) / PX, (b['pts'][i + 1] - Z0) / PX) for i in range(0, len(b['pts']), 2)], outline=(255, 210, 0))
im2.save(os.path.join(DIR, 'roofs.jpg'), quality=88)
