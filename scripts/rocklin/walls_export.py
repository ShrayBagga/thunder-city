"""
Walls, step 4 — a rebuilt block, packed for the game (src/games/city/realWalls.ts).

  <geo venv>/bin/python scripts/rocklin/walls_export.py <name> [<name> …]

  walls    each photographed wall (walls_build.py): its quad and its place in a texture atlas. Texels no photo saw and
           the sky over a roofline are see-through.
  solids   what closes each house behind them: plain walls in the house's own colour on its mapped outline (moved to
           where the photos measured the walls), up to the roof.
  roofs    the measured roofs (walls_roofs.py), coloured from the aerial photo, its colours matched to the street photos'.
           A house newer than the lidar gets a plain hipped roof from its measured eaves instead; that pitch is assumed.
  ground   the street, sidewalks and yards (walls_ground.py) as tiles; where no photo saw it, the colours around it.
  zone     where all of this replaces the photo scan.
  cars     the parked cars the photos show (walls_cars.py, walls_spots/<name>.json).

Heights are the game's: the photo model leans ~1°, so everything is moved by the difference between the game's ground
(finedem2) and the photos' own road under the panoramas near it.

Writes ~/RocklinData/walls/game/<name>.json + .webp tiles (and half-size _lite ones), and index.json listing every
exported area: [{ url, centre: [x, z], radius }]. Served in dev from scripts/rocklin/raw/walls/game/; to ship, copy them
to public/city/v1/walls/ (new file names when they change: the host caches /city/v1 for a year) and the index to
public/walls/index.json.
"""
import gzip, json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.spatial import cKDTree
from walls_house import THICK, roofs
from walls_spots import load, parked

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.expanduser('~/RocklinData/walls')
OUT = os.path.join(ROOT, 'game'); os.makedirs(OUT, exist_ok=True)
CITY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1')
PAGE, PAD = 2048, 4  # atlas page size (the light pages are half); edge-copied border around each wall, for mipmaps
C = 2.5              # zone cells: 25 cm
PITCH = 0.36         # roof rise per metre in (about 20°, what these streets' roofs look like)
ROOF = np.array([116, 102, 90.0])
HEX = {'white': '#ecebe6', 'black': '#16181b', 'grey': '#9fa3a7', 'navy': '#233a5e', 'blue': '#2f6f9f', 'red': '#8a1a1f', 'green': '#3a4a3c'}
disk = lambda r: np.hypot(*np.mgrid[-r:r + 1, -r:r + 1]) <= r
blur = ndimage.gaussian_filter

FINE = [(p['x0'], p['y0'], p['cx'], p['cy'], np.fromfile(os.path.join(CITY, 'finedem2.bin'), '<i2')[p['at']:p['at'] + p['nx'] * p['ny']].reshape(p['ny'], p['nx']).astype(np.float32))
        for p in json.load(open(os.path.join(CITY, 'finedem2.json')))['patches']]
SURVEY = []
for f in ('rhs',):                                                        # the 1 m surveys the game prefers (rocklin.ts: fineHeightAt)
    J = json.load(open(os.path.join(CITY, 'surface', f'{f}.json'))); h = np.frombuffer(gzip.open(os.path.join(CITY, 'surface', f'{f}-ground.bin.gz')).read(), '<i2')
    SURVEY.append((J['x0'], J['y0'], J['cell'], J['cell'], h.reshape(J['ny'], J['nx']).astype(np.float32)))
def fine(x, z):
    """The game's ground, the same way it reads it."""
    def at(p):
        x0, z0, cx, cz, h = p; a, b = (x - x0) / cx - 0.5, (z - z0) / cz - 0.5; ny, nx = h.shape
        if a < 0 or b < 0 or a > nx - 1.001 or b > ny - 1.001: return None
        return float(ndimage.map_coordinates(h, [[b], [a]], order=1)[0]), min(a, b, nx - 1 - a, ny - 1 - b) * cx
    v = next((v for v in map(at, FINE) if v), None)
    if not v: raise SystemExit('no fine ground there: add the area to finedem.py first')
    s = next((s for s in map(at, SURVEY) if s), None)
    if not s: return v[0]
    t = min(1.0, s[1] / 200); k = t * t * (3 - 2 * t); return v[0] * (1 - k) + s[0] * k


def sky_mask(rgb):
    """Blue sky reaching down from the top edge (above a roofline the wall quad is taller than the wall)."""
    r, g, b = (rgb[..., k].astype(int) for k in range(3))
    cand = (b - r >= 12) & (b >= g - 4) & (b >= 140)
    lab, n = ndimage.label(cand)
    top = set(np.unique(lab[0][lab[0] > 0]).tolist())
    sky = np.isin(lab, list(top)) if top else np.zeros_like(cand)
    return ndimage.binary_dilation(sky, iterations=1)                     # and the blended pixel along the roofline


def corners(b, shifts):
    """The outline with each photographed edge moved to where the photos measured it."""
    p = np.array(b['pts'], float).reshape(-1, 2); n = len(p)
    ar = 0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
    E = []
    for i in range(n):
        e = p[(i + 1) % n] - p[i]; L = np.linalg.norm(e) or 1; u = e / L
        E.append((p[i] + np.array([u[1], -u[0]]) * (1 if ar > 0 else -1) * shifts.get(i, 0.0), u))
    q = []
    for i in range(n):                                                    # corner i: edge i-1 meets edge i
        (a, u), (c, v) = E[i - 1], E[i]; den = u[0] * v[1] - u[1] * v[0]
        x = a + u * (((c - a)[0] * v[1] - (c - a)[1] * v[0]) / den) if abs(den) > 0.35 else (p[i] + (c - p[i]))
        q.append(x if np.linalg.norm(x - p[i]) < 35 else p[i])
    return np.array(q), p


def roof(q, eave):
    """A hipped roof over the outline's own rectangle (along its longest edge), 25 cm past the walls."""
    e = np.roll(q, -1, 0) - q; u = e[np.linalg.norm(e, axis=1).argmax()]; u = u / np.linalg.norm(u); v = np.array([-u[1], u[0]])
    a, b = q @ u, q @ v; a0, a1, b0, b1 = a.min() - 2.5, a.max() + 2.5, b.min() - 2.5, b.max() + 2.5
    if a1 - a0 < b1 - b0: u, v, a0, a1, b0, b1 = v, -u, b0, b1, -a1, -a0
    h = (b1 - b0) / 2; m = (b0 + b1) / 2; rise = h * PITCH; r0, r1 = min(a0 + h, (a0 + a1) / 2), max(a1 - h, (a0 + a1) / 2)
    P = lambda s, t, y: [*(u * s + v * t), y]
    A, B, D, F = P(a0, b0, eave), P(a1, b0, eave), P(a1, b1, eave), P(a0, b1, eave); R0, R1 = P(r0, m, eave + rise), P(r1, m, eave + rise)
    return [[A, B, R1, R0], [D, F, R0, R1], [B, D, R1], [F, A, R0]]


def grain():
    """Fine surface detail the photos can't give from afar, as brightness (128: unchanged): concrete roof tiles (1.2 × 1.36 m)
    and stucco (4 m). Drawn here, not photographed."""
    rng = np.random.default_rng(5); n = 512
    v, u = np.mgrid[0:n, 0:n] / n; row = np.floor((1 - v) * 4); f = ((1 - v) * 4) % 1; col_ = u * 4; k = np.floor(col_).astype(int) % 4    # v runs up the slope; f: 0 at a tile's lower lip
    tone = rng.normal(0, 0.055, (4, 4))[row.astype(int) % 4, k]
    m = 1 + tone + 0.13 * np.cos((col_ % 1 - 0.35) * 2 * np.pi) + 0.06 * f - 0.42 * np.exp(-((f - 0.97) / 0.045) ** 2) + 0.10 * np.exp(-((f - 0.05) / 0.06) ** 2)
    m += ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), 1.2, mode='wrap') * 0.06
    Image.fromarray((m * 128).clip(0, 255).astype(np.uint8)).convert('RGB').save(os.path.join(OUT, 'grain_tile.webp'), quality=85)
    s_ = sum(ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), q, mode='wrap') * q * a for q, a in ((1, .10), (6, .035), (40, .06)))
    Image.fromarray(((1 + s_).clip(0.6, 1.5) * 128).astype(np.uint8)).convert('RGB').save(os.path.join(OUT, 'grain_stucco.webp'), quality=85)
    im = Image.new('L', (n, n), 104); dr = ImageDraw.Draw(im)                                    # lawn and dry grass (4 m): short blades, the bright ones on top
    for k in range(30000):
        x, y, a, l = rng.uniform(0, n), rng.uniform(0, n), rng.uniform(0, math.tau), rng.uniform(3, 8); b = int(np.clip(84 + 56 * k / 30000 + rng.normal(0, 11), 40, 190)); dx, dy = math.cos(a) * l, math.sin(a) * l
        for ox in (0, -n) if x + 8 > n else (0,):
            for oy in (0, -n) if y + 8 > n else (0,): dr.line([(x + ox, y + oy), (x + ox + dx, y + oy + dy)], fill=b)
    m = np.asarray(im, np.float32); m = m / m.mean() * (1 + ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), 12, mode='wrap') * 1.6)
    Image.fromarray((m * 128).clip(0, 255).astype(np.uint8)).convert('RGB').save(os.path.join(OUT, 'grain_soil.webp'), quality=85)
    m = 1 + sum(ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), q, mode='wrap') * q * a for q, a in ((0.7, .42), (2, .2), (6, .1)))          # grit over the street photos' ground (2 m)
    Image.fromarray((m.clip(0.5, 1.6) * 128).astype(np.uint8)).convert('RGB').save(os.path.join(OUT, 'grain_grit.webp'), quality=85)
    N = 17; b = np.minimum((np.arange(n) * N / n).astype(int), N - 1); e = (np.arange(n) * N / n) % 1; m = np.ones((n, n)) + rng.normal(0, 0.09, N)[b]                # a fence: 17 boards over 2.4 m, weathered, rusty nails
    m += ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), (34, 0.9), mode='wrap') * 1.0 + ndimage.gaussian_filter(rng.normal(0, 1, (n, n)), (60, 9), mode='wrap') * 2.6
    y = np.arange(n)[:, None] / n; m *= 1 - 0.28 * np.clip((y - 0.8) / 0.2, 0, 1) ** 2 + 0.05 * (1 - y); m[:, (e < 0.035) | (e > 0.965)] *= 0.36
    for k in range(N):
        for row in (0.14, 0.5, 0.86):
            c0, r0 = int((k + 0.5 + rng.uniform(-.12, .12)) * n / N), int((row + rng.uniform(-.004, .004)) * n); m[r0:r0 + 26, c0] *= 0.86; m[r0 - 1:r0 + 1, c0 - 1:c0 + 1] *= 0.5
        if rng.uniform() < 0.7: c0, r0 = (k + rng.uniform(.3, .7)) * n / N, rng.uniform(.1, .9) * n; v_, u_ = np.ogrid[:n, :n]; m *= 1 - 0.4 * np.exp(-(((u_ - c0) / 3) ** 2 + ((v_ - r0) / 5) ** 2))
    Image.fromarray((m.clip(0.2, 1.6) * 128).clip(0, 255).astype(np.uint8)).convert('RGB').save(os.path.join(OUT, 'grain_fence.webp'), quality=85)


def rdp(t, h, tol=0.8):
    """The few points that keep the line (t, h) within tol."""
    keep = [0, len(t) - 1]; todo = [(0, len(t) - 1)]
    while todo:
        a, b = todo.pop()
        if b - a < 2: continue
        d = np.abs(h[a:b + 1] - np.interp(t[a:b + 1], [t[a], t[b]], [h[a], h[b]])); k = int(d.argmax())
        if d[k] > tol: keep.append(a + k); todo += [(a, a + k), (a + k, b)]
    return sorted(keep)


def face(col, *corners): return [*np.clip(col, 0, 255).round().astype(int).tolist(), *[round(float(v), 1) for c in corners for v in c]]


def trim(R, base, col):
    """The boards along the roof's edges (20 cm) and the soffit behind them."""
    out = []
    for cells, own, h in R.levels:
        for ax in (0, 1):
            O, Cc, Hh, Lb = (own, cells, h, R.lab) if ax == 0 else (own.T, cells.T, h.T, R.lab.T)
            O, Cc, Lb = np.pad(O, 1), np.pad(Cc, 1), np.pad(Lb, 1, constant_values=-1); lines = {}
            for sg, A, N in ((1, slice(0, -1), slice(1, None)), (-1, slice(1, None), slice(0, -1))):
                for j, i in zip(*np.nonzero(O[:, A] & ~Cc[:, N])):            # roof on this side, none of this level on the other
                    lines.setdefault((sg, i), []).append(j - 1)             # grid line i, cell row j - 1
            n_ = R.u if ax == 0 else R.v; P = (lambda i, j: R.at(i, j)) if ax == 0 else (lambda i, j: R.at(j, i))
            for (sg, i), js in lines.items():
                js = sorted(js)
                for run in np.split(js, np.flatnonzero(np.diff(js) > 1) + 1):
                    jj = np.arange(run[0], run[-1] + 2); hh = Hh[jj, i]
                    if np.isnan(hh).any(): continue
                    k = rdp(jj.astype(float), hh)
                    for a, b in zip(k, k[1:]):
                        p, q = P(i, jj[a]), P(i, jj[b]); ha, hb = base + hh[a], base + hh[b]; pi, qi = p - n_ * sg * 7, q - n_ * sg * 7
                        out.append(face(col * 1.04, (p[0], ha - THICK, p[1]), (q[0], hb - THICK, q[1]), (q[0], hb, q[1]), (p[0], ha, p[1])))
                        out.append(face(col * 0.5, (p[0], ha - THICK, p[1]), (q[0], hb - THICK, q[1]), (qi[0], hb - THICK, qi[1]), (pi[0], ha - THICK, pi[1])))
    return out


def tiles(R, base):
    """A measured roof for the game: per level, its corner of the grid, heights in cm (-1: none) and the cells to leave out."""
    out = []
    for cells, _, h in R.levels:
        v = np.zeros(h.shape, bool)
        for a in (0, 1):
            for b in (0, 1): v[a:a + cells.shape[0], b:b + cells.shape[1]] |= cells
        j, i = np.nonzero(v); j0, j1, i0, i1 = j.min(), j.max() + 1, i.min(), i.max() + 1
        c, hh, vv = cells[j0:j1 - 1, i0:i1 - 1], h[j0:j1, i0:i1], v[j0:j1, i0:i1]; full = vv[:-1, :-1] & vv[1:, :-1] & vv[:-1, 1:] & vv[1:, 1:]
        o = R.at(i0, j0); lo = float(np.nanmin(hh[vv])); out.append({'o': [round(float(o[0]), 1), round(float(o[1]), 1)], 'u': [round(float(x), 5) for x in R.u], 'n': [int(i1 - i0), int(j1 - j0)], 'y': round(base + lo, 1),
                    'h': np.where(vv, np.round((np.nan_to_num(hh) - lo) * 10), -1).astype(int).ravel().tolist(), 'skip': np.flatnonzero((full & ~c).ravel()).tolist()})
    return out


def aerial(name, W, RS):
    """The roofs' colours as one picture over the block, in the street photos' colours (matched on the ground both saw)."""
    D = os.path.join(ROOT, name); L = np.load(os.path.join(D, 'lidar.npz')); X0, Z0 = float(L['x0']), float(L['z0']); air = np.asarray(Image.open(os.path.join(D, 'aerial.png')).convert('RGB')).astype(np.float32); px = 4.0
    G = json.load(open(os.path.join(D, 'ground', 'ground.json'))); g = np.asarray(Image.open(os.path.join(D, 'ground', 'ground.png'))); st = max(1, int(round(px / (G['cm'] / 10))))
    a = ndimage.uniform_filter(g[..., :3].astype(np.float32), (st, st, 1))[::st, ::st]; ok = ndimage.uniform_filter((g[..., 3] > 127).astype(np.float32), st)[::st, ::st] > 0.98
    j, i = np.nonzero(ok); x, z = G['x0'] + i * st * G['cm'] / 10, G['z0'] + j * st * G['cm'] / 10; u, v = ((x - X0) / px).astype(int), ((z - Z0) / px).astype(int); k = (u >= 0) & (v >= 0) & (u < air.shape[1]) & (v < air.shape[0])
    S, T = a[j[k], i[k]], air[v[k], u[k]]; out = np.empty_like(air)
    for c in range(3):
        s1, s2, t1, t2 = *np.percentile(S[:, c], (25, 80)), *np.percentile(T[:, c], (25, 80)); f = np.clip((s2 - s1) / max(t2 - t1, 1), 0.8, 1.4); out[..., c] = (air[..., c] - t2) * f + s2
        print(f'  aerial {"rgb"[c]}: {t1:.0f}–{t2:.0f} → {s1:.0f}–{s2:.0f}', end='')
    print()
    pic = out.copy()
    for R in RS:
        box = R.at(*np.meshgrid([0, R.nx], [0, R.nz])).reshape(-1, 2); i0, j0 = np.maximum(((box.min(0) - [X0, Z0]) / px).astype(int), 0); i1, j1 = ((box.max(0) - [X0, Z0]) / px).astype(int) + 1
        jj, ii = np.mgrid[j0:min(j1, air.shape[0]), i0:min(i1, air.shape[1])]; d = np.stack([X0 + (ii + .5) * px, Z0 + (jj + .5) * px], -1) - R.o; a_, b_ = d @ R.u / R.cell, d @ R.v / R.cell
        near = ndimage.binary_dilation(np.pad(R.lab >= 0, 2), iterations=2); m = ndimage.map_coordinates(near.astype(np.float32), [b_ + 1.5, a_ + 1.5], order=0) > 0.5
        for c in range(3):
            s1 = ndimage.map_coordinates(R.rgb[..., c], [b_, a_], order=1, mode='nearest'); t = air[..., c]; f = out[..., c]
            lin = np.polyfit(t[::37, ::37].ravel(), f[::37, ::37].ravel(), 1); pic[jj[m], ii[m], c] = np.polyval(lin, s1)[m]
    pic = warm(brighten(pic.clip(0, 255), shade(pic, 6, 72).clip(1, 1.8)))
    fn = f'{name}_roof.webp'; Image.fromarray(pic.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, fn), quality=88, method=6)
    return {'map': fn, 'rect': [X0, Z0, air.shape[1] * px, air.shape[0] * px]}, (out, X0, Z0, px)


REACH_, BIG = 900.0, 60000.0   # the rebuilt area: up to 90 m from a photo (its houses have measured roofs); buildings over 600 m² need photos
_all = {}
def shared():
    """Who rebuilds what, over every built block: houses go to the block whose photos show the most of them, ground to the
    block with the nearest photo. The same for every block, whatever order they are exported in."""
    if _all: return _all
    names = sorted(n for n in os.listdir(ROOT) if 'bak' not in n and all(os.path.exists(os.path.join(ROOT, n, f)) for f in ('cams.json', 'walls.json', 'ground/ground.json')) and '"at"' in open(os.path.join(ROOT, n, 'cams.json')).read(60))
    best, cams, who = {}, [], []
    for k, n in enumerate(names):
        W = json.load(open(os.path.join(ROOT, n, 'walls.json'))); R = roofs(n); c = np.array([v['at'] for v in json.load(open(os.path.join(ROOT, n, 'cams.json'))).values()])[:, [0, 2]]
        cams.append(c); who += [k] * len(c); t = cKDTree(c); score = {}
        for w in W['walls']:
            if w['b'] >= 0: score[w['b']] = score.get(w['b'], 0) + w['seen'] * math.dist(w['a'], w['c']) * (w['y1'] - w['y0']) * (0.5 if w.get('weak') else 1)
        for b in W['buildings']:
            p = np.array(b['pts'], float).reshape(-1, 2); d = t.query(p.mean(0))[0]; sc = score.get(b['id'], 0); area = abs(0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1]))
            if not (sc > 0 and area < 4 * BIG or b['id'] in R and d < REACH_ and area < BIG): continue
            v = sc + 1 / (1 + d)
            if v > best.get(b['id'], (0, 0))[0]: best[b['id']] = (v, n)
    _all.update(names=names, house={i: n for i, (_, n) in best.items()}, tree=cKDTree(np.concatenate(cams)), who=np.array(who)); return _all


def owner(x, z):
    """Which block's ground this is, and how far the nearest photo is."""
    A = shared(); d, k = A['tree'].query(np.stack([x, z], -1)); return A['who'][k], d


WOOD = np.array([[139, 120, 102], [128, 116, 104], [146, 118, 92], [134, 112, 92]])           # weathered boards
def fences(name, me, photographed):
    """The fences the lidar measured (walls_fences.py), on our ground, a post every 2.4 m; where a photo shows the fence itself, that one stays."""
    p = os.path.join(ROOT, name, 'fences.json'); out = []
    for k, (ax, az, cx, cz, h) in enumerate(json.load(open(p)) if os.path.exists(p) else []):
        a, c = np.array([ax, az]), np.array([cx, cz]); n = max(1, round(np.linalg.norm(c - a) / 24)); q = a + (c - a) * np.linspace(0, 1, n + 1)[:, None]; mid = (q[1:] + q[:-1]) / 2; who, d = owner(*mid.T); run = []
        col = WOOD[int(abs(ax + az) / 7) % 4]
        for i in range(n):
            ok = who[i] == me and d[i] < REACH_ and not any(abs(np.dot(mid[i] - f, np.array([-v[1], v[0]]))) < 9 and -3 < np.dot(mid[i] - f, v) < l + 3 for f, v, l in photographed)
            if ok:
                for e in ([i] if not run else []) + [i + 1]: run += [round(float(q[e][0]), 1), round(fine(*q[e]), 1), round(float(q[e][1]), 1)]
            if run and (not ok or i == n - 1): out.append([h, *col.tolist(), *run]); run = []
    return out


def seen25(n):
    """What of the ground this block's street photos show, 25 cm cells on the common grid: x, z of its corner and the mask."""
    G = os.path.join(ROOT, n, 'ground'); f, src = os.path.join(G, 'seen.npz'), os.path.join(G, 'ground.png')
    if not os.path.exists(f) or os.path.getmtime(f) < os.path.getmtime(src):
        J = json.load(open(os.path.join(G, 'ground.json'))); px = J['cm'] / 10; a = np.asarray(Image.open(src))[..., 3] > 127; i0, j0 = math.floor(J['x0'] / C), math.floor(J['z0'] / C)
        nx, nz = int(a.shape[1] * px / C), int(a.shape[0] * px / C); ii, jj = (((np.arange(nx) + i0 + 1.5) * C - J['x0']) / px).astype(int), (((np.arange(nz) + j0 + 1.5) * C - J['z0']) / px).astype(int)
        ii, jj = ii[ii < a.shape[1]], jj[jj < a.shape[0]]; np.savez_compressed(f + '.tmp.npz', i0=i0 + 1, j0=j0 + 1, a=a[jj][:, ii]); os.replace(f + '.tmp.npz', f)
    z = np.load(f); return int(z['i0']), int(z['j0']), z['a']


def grounds(x0, z0, nx, nz):
    """Whose ground each cell is: the nearest photo's block, unless it never saw the spot and another one did. And how far the nearest photo is."""
    A = shared(); best = np.full((nz, nx), 1e9); who = np.zeros((nz, nx), int); near = np.full((nz, nx), 1e9); i0, j0 = round(x0 / C), round(z0 / C)
    for k, n in enumerate(A['names']):
        c = A['tree'].data[A['who'] == k]
        if (c.min(0) - 900 > [x0 + nx * C, z0 + nz * C]).any() or (c.max(0) + 900 < [x0, z0]).any(): continue
        q = cKDTree(c).query(np.stack(np.meshgrid(x0 + (np.arange(0, nx + 8, 4) + 0.5) * C, z0 + (np.arange(0, nz + 8, 4) + 0.5) * C), -1))[0]      # every metre, the same places for every block: they must agree
        iz, fz, ix, fx = np.arange(nz) // 4, (np.arange(nz) % 4 / 4)[:, None], np.arange(nx) // 4, np.arange(nx) % 4 / 4; d = q[iz] * (1 - fz) + q[iz + 1] * fz; d = d[:, ix] * (1 - fx) + d[:, ix + 1] * fx
        si, sj, a = seen25(n); m = np.zeros((nz, nx), np.float32); u0, v0 = si - i0, sj - j0; y0, y1, q0, q1 = max(v0, 0), min(v0 + a.shape[0], nz), max(u0, 0), min(u0 + a.shape[1], nx)
        if y1 > y0 and q1 > q0: m[y0:y1, q0:q1] = a[y0 - v0:y1 - v0, q0 - u0:q1 - u0]
        sc = d + 600 * (1 - blur(m, 5)); t = sc < best; best[t] = sc[t]; who[t] = k; near = np.minimum(near, d)
    return who, near


def export(name):
    A_ = shared(); me = A_['names'].index(name); mine_ = lambda i: A_['house'].get(i) == name
    is_taken = lambda x, z: int(owner(np.array(x), np.array(z))[0]) != me
    W = json.load(open(os.path.join(ROOT, name, 'walls.json'))); tex_dir = os.path.join(ROOT, name, 'tex')
    road = np.array(W['road']); gap_ = np.array([fine(x, z) - y for x, z, y in road])
    def up(x, z):
        w = np.exp(-((road[:, 0] - x) ** 2 + (road[:, 1] - z) ** 2) / (2 * 150 ** 2)) + 1e-9; return float((w * gap_).sum() / w.sum())
    RF = roofs(name); rooftiles = []
    houses = {b['id']: {'b': b, 'walls': [], 'cols': [], 'px': [], 'tops': []} for b in W['buildings']}
    items = []
    for w in W['walls']:
        if w['b'] >= 0 and not mine_(w['b']) or w['b'] < 0 and is_taken(*((np.array(w['a']) + w['c']) / 2)): continue          # a neighbouring block has it
        raw = rgb = np.asarray(Image.open(os.path.join(tex_dir, w['tex'])).convert('RGB'))
        sp = os.path.join(tex_dir, w['tex'][:-4] + '_seen.png')
        seen = np.asarray(Image.open(sp)) > 127 if os.path.exists(sp) else np.ones(rgb.shape[:2], bool)
        alpha = ndimage.binary_opening(seen & ~sky_mask(rgb), iterations=1)          # no speckles
        if alpha.mean() < 0.1: continue
        dy = up(*((np.array(w['a']) + w['c']) / 2)); w['y0'] += dy; w['y1'] += dy
        if w['b'] in RF and (line := RF[w['b']].over_wall(w['a'], w['c'], w['n'])):           # nothing of the photo above the roof's underside
            h, n_ = alpha.shape; b = houses[w['b']]['b']; top = np.interp((np.arange(n_) + 0.5) / n_, *line) + b['ground'] + up(*np.array(b['pts'], float).reshape(-1, 2).mean(0))
            alpha &= (w['y1'] - (np.arange(h) + 0.5)[:, None] / h * (w['y1'] - w['y0'])) < top[None] + 0.5
            if alpha.mean() < 0.1: continue
        fl = np.where(alpha[..., None], rgb, 90).astype(np.float32); rgb = brighten(rgb.astype(np.float32), shade(fl, 24, 84), 0.3).clip(0, 255).astype(np.uint8)   # photographed in deep shade, patch by patch
        items.append((w, rgb, alpha))
        if w['b'] in houses:
            H = houses[w['b']]; H['walls'].append(w); h = alpha.shape[0]
            band = rgb[int(h * .1):int(h * .6)][alpha[int(h * .1):int(h * .6)]]
            if len(band): H['cols'].append((w, np.median(band, 0))); H['px'].append(raw[int(h * .1):int(h * .6)][alpha[int(h * .1):int(h * .6)]][::7])
            cols = alpha[:, ::8]; t = np.where(cols.any(0), cols.argmax(0), h)        # first covered row from the top
            H['tops'] += (w['y1'] - t[t < h * .6] / h * (w['y1'] - w['y0'])).tolist()
    print(f'{name}: {len(items)} of {len(W["walls"])} walls kept')

    # the solids behind them
    solids, outlines = [], []
    sun = np.array([0.35, 0.75, 0.56])
    glimpse = {int(k): np.array(v, float) for k, v in W.get('glimpse', {}).items()}; known = [(np.array(H['b']['pts'], float).reshape(-1, 2).mean(0), paint(np.concatenate(H['px']).astype(float))) for H in houses.values() if H['cols']]
    def tone(i, cen):
        """The colour of a house no photo shows well: the bit a photo caught, else like the houses around it."""
        if i in glimpse: return paint(glimpse[i][None])
        return np.median([c for _, c in sorted(known, key=lambda k: np.linalg.norm(k[0] - cen))[:3]], 0) * (1 + 0.06 * math.sin(i * 12.9)) if known else np.array([176, 160, 140.0])
    for H in houses.values():
        if not mine_(H['b']['id']): continue
        b = H['b']; cen = np.array(b['pts'], float).reshape(-1, 2).mean(0); g = fine(*cen)
        eave = float(np.clip(np.percentile(H['tops'], 30), g + 24, g + 120)) if H['tops'] else g + 27; R = RF.get(b['id']); base = b['ground'] + up(*cen)
        q, p = corners(b, {w['i']: w['shift_m'] * 10 for w in H['walls'] if w['i'] < 100}); n = len(q); ph = {w['i']: w for w in H['walls']}
        colour = paint(np.concatenate(H['px']).astype(float)) if H['cols'] else tone(b['id'], cen)     # the game lights it itself
        for i in range(n):
            a, c = q[i], q[(i + 1) % n]; e = c - a; L = np.linalg.norm(e)
            if L < 1: continue
            nr = np.array([e[1], -e[0]]) / L; nr = nr if nr @ ((a + c) / 2 - cen) > 0 else -nr
            own = next((k for w, k in H['cols'] if w['i'] == i), None)
            col = own * max(1.0, min(2.2, 80 / max(own.mean(), 1))) if own is not None else colour * 0.94
            back = nr * -1.2 if i in ph else nr * 0                                    # just behind the photo
            A, D = a + back, c + back; lo = min(fine(*a), fine(*c)) - 5
            line = R.over_wall(a, c, nr) if R else None
            t, hh = line if line else (np.array([0, 1.0]), np.full(2, eave - base)); ks = rdp(t, hh); pt = lambda f: A + (D - A) * f
            for k0, k1 in zip(ks, ks[1:]):
                P0, P1 = pt(t[k0]), pt(t[k1]); solids.append(face(col, (P0[0], lo, P0[1]), (P1[0], lo, P1[1]), (P1[0], base + hh[k1], P1[1]), (P0[0], base + hh[k0], P0[1])))
            if i in ph:                                                                # the photo stops at the house's corners
                w = ph[i]; wa, wc = np.array(w['a']), np.array(w['c']); d = wc - wa; t0, t1 = ((a - wa) @ d) / (d @ d), ((c - wa) @ d) / (d @ d)
                t0, t1 = max(0.0, min(t0, t1)), min(1.0, max(t0, t1))
                if t1 - t0 > 0.5: w['a'], w['c'], w['t'] = (wa + d * t0).tolist(), (wa + d * t1).tolist(), (t0, t1)
        if R:
            for k, (a, c, nr, lo, hi) in enumerate(R.steps()):                          # upper storeys over a lower roof
                w = ph.get(100 + k); off = nr * ((w['shift_m'] * 10 if w else 0) - 1.2); a, c = a + off, c + off; t, hh = R.over_wall(a, c, nr) or (np.array([0, 1.0]), np.full(2, hi)); ks = rdp(t, hh)
                for k0, k1 in zip(ks, ks[1:]):
                    P0, P1 = a + (c - a) * t[k0], a + (c - a) * t[k1]; solids.append(face(colour * 0.96, (P0[0], base + lo - 8, P0[1]), (P1[0], base + lo - 8, P1[1]), (P1[0], base + hh[k1], P1[1]), (P0[0], base + hh[k0], P0[1])))
            solids += trim(R, base, colour); rooftiles += tiles(R, base)
        for f in [] if R else roof(q, eave):
            P = np.array(f); N = np.cross(P[1] - P[0], P[2] - P[0])[[0, 2, 1]]; N = N / np.linalg.norm(N); N = N if N[1] > 0 else -N
            col = (ROOF * (0.72 + 0.4 * max(0.0, float(N @ sun)))).clip(0, 255)
            solids.append([*col.round().astype(int).tolist(), *[round(float(v), 1) for x, z, y in f for v in (x, y, z)]])
        outlines.append((b['id'], q))
    print(f'{name}: {len(outlines)} whole houses ({len(solids)} faces)')

    # shelf packing, tallest first
    order = sorted(range(len(items)), key=lambda k: -items[k][1].shape[0]); pages, place = [], {}
    x = y = rowh = 0
    for k in order:
        h, w_ = items[k][1].shape[:2]; bw, bh = w_ + 2 * PAD, h + 2 * PAD
        if bw > PAGE: raise SystemExit(f'wall texture {w_} px wide: wider than a page')
        if not pages or x + bw > PAGE: x = 0; y += rowh; rowh = 0
        if not pages or y + bh > PAGE: pages.append(np.zeros((PAGE, PAGE, 4), np.uint8)); x = y = rowh = 0
        rgba = np.dstack([items[k][1], items[k][2].astype(np.uint8) * 255])
        pages[-1][y:y + bh, x:x + bw] = np.pad(rgba, ((PAD, PAD), (PAD, PAD), (0, 0)), mode='edge')
        place[k] = (len(pages) - 1, x + PAD, y + PAD, w_, h); x += bw; rowh = max(rowh, bh)
    used = max(p[2] + p[4] + PAD for p in place.values() if p[0] == len(pages) - 1)     # trim the last page (a power of two)
    pages[-1] = pages[-1][:1 << math.ceil(math.log2(max(used, 64)))]
    files, lite, mb = [], [], 0
    for i, pg in enumerate(pages):
        im = Image.fromarray(pg, 'RGBA'); files.append(f'{name}_{i}.webp'); lite.append(f'{name}_lite_{i}.webp')
        im.save(os.path.join(OUT, files[-1]), quality=88, method=6); mb += os.path.getsize(os.path.join(OUT, files[-1])) / 1e6
        im.resize((pg.shape[1] // 2, pg.shape[0] // 2), Image.LANCZOS).save(os.path.join(OUT, lite[-1]), quality=85, method=6)
    walls = []
    for k, (w, rgb, alpha) in enumerate(items):
        p, px, py, tw, th = place[k]; PH = pages[p].shape[0]; t0, t1 = w.get('t', (0.0, 1.0))
        walls.append({'p': p, 'a': [round(v, 2) for v in w['a']], 'c': [round(v, 2) for v in w['c']], 'y0': round(w['y0'], 2), 'y1': round(w['y1'], 2),
                      'uv': [round((px + tw * t0) / PAGE, 6), round(1 - (py + th) / PH, 6), round((px + tw * t1) / PAGE, 6), round(1 - py / PH, 6)]})
    ends = np.array([w['a'] for w in walls] + [w['c'] for w in walls]); centre = ends.mean(0)
    spots = load(name)
    roofmap, air = aerial(name, W, [RF[i] for i, _ in outlines if i in RF])
    out = {'name': name, 'centre': [round(float(v), 1) for v in centre], 'radius': round(float(np.linalg.norm(ends - centre, axis=1).max()) + 100),
           'pages': files, 'lite': lite, 'walls': walls, 'solids': solids, 'roofs': {**roofmap, 'tiles': rooftiles} if rooftiles else None, 'fences': fences(name, me, [(np.array(w['a']), (np.array(w['c']) - w['a']) / max(math.dist(w['a'], w['c']), 1e-6), math.dist(w['a'], w['c'])) for w, _, _ in items if w['b'] < 0]), 'houses': [i for i, _ in outlines], 'ground': ground(name, outlines, spots, me, air),
           'cars': [[x, z, round(math.radians(a), 3), HEX.get(c, c)] for x, z, a, c in parked(name) if not is_taken(x, z)]}
    json.dump(out, open(os.path.join(OUT, f'{name}.json'), 'w'), separators=(',', ':'))
    print(f'{name}: {len(walls)} walls on {len(pages)} page(s), {mb:.1f} MB')
    return {'url': f'{name}.json', 'centre': out['centre'], 'radius': out['radius']}


def shade(rgb, sg, low=78.0):
    """How much to brighten: what is darker than `low` over a few metres comes up to it, at most 3.2×."""
    return np.clip(low / np.maximum(blur(rgb.mean(-1), sg), 1), 1, 4) ** 0.85


def brighten(rgb, g, grey=0.7):
    """Shade is blue in the photos: lifting it also takes the blue out."""
    g = np.asarray(g, np.float32)[..., None]; k = rgb.mean(-1, keepdims=True) * g; a = np.clip((g - 1) * 0.9, 0, grey); return rgb * g * (1 - a) + k * np.float32([1.04, 1.0, 0.93]) * a


def warm(rgb):
    """The aerial photo's shadows are dark blue: dark things get a neutral colour (pools are bright, they stay blue)."""
    d = np.clip((110 - rgb.max(-1, keepdims=True)) / 40, 0, 1); return rgb * (1 - d) + rgb.mean(-1, keepdims=True) * np.float32([1.04, 1.0, 0.93]) * d


def paint(px):
    """A house's own colour from its wall photos' pixels: the sunlit ones; stucco only seen in open shade looks blue, so that comes out."""
    k = px.mean(-1); lo, hi = np.percentile(k, (62, 90)); c = np.median(px[(k >= lo) & (k <= hi)], 0); s = float(np.clip((150 - c.mean()) / 50, 0, 1) * np.clip((c[2] / max(c[0], 1) - 0.85) / 0.15, 0, 1))
    c = c * (1 + s * (np.array([1.10, 1.0, 0.86]) - 1)); m = c.mean(); c = m + (c - m) * min(1, 0.17 * m / max(np.abs(c - m).max(), 1e-3)); return c * max(1.0, min(2.2, 132 / max(m, 1)))


def unshade(rgb, ok):
    """The aerial photo's tree shadows, taken out: what is much darker than the sunlit ground within 8 m (not water) gets its colour (the game's own trees shade it)."""
    k = rgb.mean(-1); lit = np.where(ok, k, 0); ref = blur(ndimage.percentile_filter(lit[::8, ::8], 85, size=17), 2); ref = ndimage.zoom(ref, (k.shape[0] / ref.shape[0], k.shape[1] / ref.shape[1]), order=1)[:k.shape[0], :k.shape[1]]
    wet = ndimage.binary_dilation(ndimage.binary_opening(rgb[..., 2] > rgb[..., 0] * 1.12, iterations=3), iterations=6); ok = ok & ~wet; sun = ok & (k > 0.82 * ref); w = blur(sun.astype(np.float32), 12) + 1e-3; col = blur(rgb * sun[..., None], (12, 12, 0)) / w[..., None]
    t = blur(~wet * np.clip((0.80 - k / np.maximum(ref, 1)) / 0.22, 0, 1).astype(np.float32), 1.5)[..., None] * np.clip(w * 20, 0, 1)[..., None] * 0.88
    return rgb * (1 - t) + col * 0.93 * t


def crisp(rgb, n=4):
    """Kuwahara filter: the aerial photo is soft; this gives lawns, paths and pools an edge again without inventing any."""
    k = rgb.mean(-1); best = np.full(k.shape, np.inf, np.float32); out = rgb.copy(); u = lambda a, o: ndimage.uniform_filter(a, n + 1, origin=o, mode='nearest')
    for oy in (n // 2, -(n // 2)):
        for ox in (n // 2, -(n // 2)):
            m = u(k, (oy, ox)); v = u(k * k, (oy, ox)) - m * m; t = v < best; best[t] = v[t]; c = np.stack([u(rgb[..., q], (oy, ox)) for q in range(3)], -1); out[t] = c[t]
    return out


def ground(name, outlines, spots, me, air):
    G = os.path.join(ROOT, name, 'ground'); J = json.load(open(os.path.join(G, 'ground.json'))); px = J['cm'] / 10; sun_ = os.path.join(G, 'sunlit.png'); P = np.asarray(Image.open(sun_ if os.path.exists(sun_) else os.path.join(G, 'ground.png')))          # walls_sunlit.py: without the photos' own shadows
    cams = shared()['tree'].data[shared()['who'] == me]; T = 1024; tw = T * px                   # whole tiles, up to 75 m round this block's photos
    x0, z0 = (np.floor((cams.min(0) - 750) / 10) * 10).tolist(); tx, tz = (np.ceil((cams.max(0) + 750 - [x0, z0]) / tw)).astype(int).tolist()
    nx, nz = math.ceil(tx * tw / C) + 12, math.ceil(tz * tw / C) + 12; x1, z1 = x0 + nx * C, z0 + nz * C; seg = tw / 24; gx, gz = math.ceil(x0 / seg) * seg, math.ceil(z0 / seg) * seg; ox, oz = round((J['x0'] - x0) / px), round((J['z0'] - z0) / px); oX, oZ = round((J['x0'] - gx) / px), round((J['z0'] - gz) / px)       # tiles: corners on one grid for all blocks, so their ground is flush
    ii, jj = ((np.arange(nx) + 0.5) * C / px).astype(int) - ox, ((np.arange(nz) + 0.5) * C / px).astype(int) - oz; inx, inz = (ii >= 0) & (ii < P.shape[1]), (jj >= 0) & (jj < P.shape[0])
    low = np.zeros((nz, nx, 4), np.uint8); low[np.ix_(inz, inx)] = P[jj[inz]][:, ii[inx]]; seen = low[..., 3] > 127
    def fill(p): m = Image.new('L', (nx, nz)); ImageDraw.Draw(m).polygon([((x - x0) / C, (z - z0) / C) for x, z in p], fill=1); return np.asarray(m) > 0
    mine = np.zeros((nz, nx), bool); other = np.zeros((nz, nx), bool); A = shared()
    for _, q in outlines: mine |= fill(q)
    city = json.load(open(os.path.join(CITY, 'rocklin.json')))['buildings']; done = {i for i, _ in outlines}
    for i, (_, _, pts) in enumerate(city):
        if i in done or not (min(pts[0::2]) < x1 and max(pts[0::2]) > x0 and min(pts[1::2]) < z1 and max(pts[1::2]) > z0): continue
        m = fill(np.array(pts, float).reshape(-1, 2))
        if i in A['house']: mine |= m
        else: other |= m
    who, d = grounds(x0, z0, nx, nz)
    edt = ndimage.distance_transform_edt; far = edt(~other) * C                           # from the houses the scan keeps
    area = np.pad((d < 700) | ndimage.binary_dilation(mine & (d < REACH_ + 100), disk(10)), 1); area = edt(np.pad(edt(~area) * C < 100, 60, mode="edge"))[60:-60, 60:-60] * C > 100     # near a photo, small gaps closed
    area = area[1:-1, 1:-1] & (far > 25)
    for k in spots.get('keep', []): area &= ~fill(k['poly'])
    roads = Image.new('L', (nx, nz)); dr = ImageDraw.Draw(roads)                          # streets no photo shows up close: the scan's are flat and sharp enough
    for e in json.load(open(os.path.join(CITY, 'rocklin.json')))['edges']:
        q = [((e[8][i] - x0) / C, (e[8][i + 1] - z0) / C) for i in range(0, len(e[8]), 3)]
        if max(p[0] for p in q) > -50 and min(p[0] for p in q) < nx + 50 and max(p[1] for p in q) > -50 and min(p[1] for p in q) < nz + 50: dr.line(q, fill=1, width=int((e[5] + 50) / C))
    roads = np.asarray(roads) > 0; area &= ~roads | ndimage.binary_closing(seen, disk(4)) | (who != me)
    area = ndimage.binary_opening(area, disk(2)); lab, _ = ndimage.label(area); big = np.bincount(lab.ravel()); area &= big[lab] > 400
    inside = lambda v, g, n, m: np.abs(v + (np.arange(m) + 0.5) * C - g - n * tw / 2) < n * tw / 2 - C
    area &= inside(x0, gx, tx, nx) & inside(z0, gz, tz, nz)[:, None]                          # only where the tiles reach
    zone = area & (who == me)
    # ground shows 0.5 m past the zone, tucked under the scan's edge. Where the next block takes over it fades out over that one's.
    # On a street it fades out over the scan's road instead: the game bends ours to the scan's height there.
    show = zone | ndimage.binary_dilation(zone, disk(2)) & ~area & ~roads 
    show = np.maximum(show * 1.0, np.where(roads & ~area | area & (who > me), np.clip((16 - edt(~zone) * C) / 10, 0, 1), 0))
    # where no photo saw it: the colours around it, and past 2 m the aerial photo's (roofs left out)
    lo = low[..., :3].astype(np.float32); ok = (seen & ~mine).astype(np.float32); full = np.where(seen[..., None], lo, 0); got = seen.copy()
    for sg in (2, 4, 8):
        b_ = blur(ok, sg); c = blur(lo * ok[..., None], (sg, sg, 0)) / np.maximum(b_, 1e-6)[..., None]; m = ~got & (b_ > 0.03); full[m] = c[m]; got |= m
    pic, ax, az, ap = air; rng = np.random.default_rng(2); wob = [ndimage.gaussian_filter(rng.normal(0, 1, (2 * nz, 2 * nx)).astype(np.float32), 3) * 5 / ap for _ in 'xz']             # on 12.5 cm cells, edges wobbling by a hand's width
    v, u = np.meshgrid((z0 + (np.arange(2 * nz) + 0.5) * C / 2 - az) / ap - 0.5, (x0 + (np.arange(2 * nx) + 0.5) * C / 2 - ax) / ap - 0.5, indexing='ij'); v, u = v + wob[0], u + wob[1]; twice = lambda a: a.repeat(2, 0).repeat(2, 1)
    far_ = np.stack([ndimage.map_coordinates(pic[..., k], [v, u], order=1, mode='nearest') for k in range(3)], -1).astype(np.float32); w_ = twice(~ndimage.binary_dilation(mine | other, disk(5)))
    far_ = np.where(w_[..., None], far_, blur(far_ * w_[..., None], (20, 20, 0)) / np.maximum(blur(w_.astype(np.float32), 20), 1e-3)[..., None]); far_ = unshade(warm(far_), w_); far_ = brighten(far_, shade(far_, 24))
    for _ in 'ab': far_ = crisp(far_, 6)
    k = far_.mean(-1); far_ = brighten(far_, np.where(k < 66, (44 + k / 3) / np.maximum(k, 4), 1), 0.95)     # what is still black: shade on the ground isn't
    gain = shade(np.where(got[..., None], full, 90), 8); t = np.clip(edt(~(seen & ~mine)) * C / 20, 0, 1); up2 = lambda a: np.asarray(Image.fromarray(a).resize((2 * nx, 2 * nz), Image.BILINEAR))
    t = up2(np.where(got, t, 1).astype(np.float32))[..., None]; full = up2(brighten(full, gain).clip(0, 255).astype(np.uint8)) * (1 - t) + far_ * t
    n_ = lambda sg, k: ndimage.gaussian_filter(rng.normal(0, 1, (T, T)).astype(np.float32), sg, mode='wrap') * k
    soil = (1 + n_(1, 0.16) + n_(5, 0.6))[..., None]                                          # soil and grass: fine detail the aerial photo has none of
    tiles, plain, mb = [], [], 0; pics = [Image.fromarray(v) for v in (full.clip(0, 255).astype(np.uint8), gain.astype(np.float32), (show * 255).astype(np.uint8), np.clip((edt(seen) * C - 2) / 8, 0, 1).astype(np.float32))]       # the photos' ground fades in over its last 80 cm: its raw edge is ragged
    for r in range(tz):
        for c in range(tx):
            big = lambda k, mode: np.asarray(pics[k].resize((T, T), mode, box=[q * (1 if k else 2) / C for q in (gx - x0 + c * tw, gz - z0 + r * tw, gx - x0 + (c + 1) * tw, gz - z0 + (r + 1) * tw)]))
            soft = big(2, Image.BILINEAR); vis = soft > 127
            if vis.mean() < 0.002: continue
            t = np.zeros((T, T, 4), np.uint8); y, x = r * T - oZ, c * T - oX; sub = P[max(y, 0):max(y + T, 0), max(x, 0):max(x + T, 0)]
            if sub.size: t[max(-y, 0):max(-y, 0) + sub.shape[0], max(-x, 0):max(-x, 0) + sub.shape[1]] = sub
            k = np.where(t[..., 3] < 128, 0, big(3, Image.BILINEAR))[..., None]; rgb = big(0, Image.BICUBIC) * soil * (1 - k) + brighten(t[..., :3].astype(np.float32), big(1, Image.BILINEAR)) * k
            im = Image.fromarray(np.dstack([rgb.clip(0, 255).astype(np.uint8), soft]), 'RGBA'); fn = os.path.join(OUT, f'{name}_g{len(tiles)}.webp')
            if ((t[..., 3] > 127) & vis).mean() < 0.02:                                        # aerial colours only: a small picture, the game adds the fine detail
                im = Image.fromarray(np.dstack([big(0, Image.BICUBIC).clip(0, 255).astype(np.uint8), soft]), 'RGBA').resize((512, 512), Image.BOX); plain.append(len(tiles))
            im.save(fn, quality=82, method=4, exact=True); im.resize((im.width // 2, im.height // 2), Image.BOX).save(os.path.join(OUT, f'{name}_lite_g{len(tiles)}.webp'), quality=80, method=4, exact=True)
            mb += os.path.getsize(fn) / 1e6; tiles.append([round(gx + c * tw, 2), round(gz + r * tw, 2)])
    runs = np.diff(np.flatnonzero(np.diff(np.concatenate([[False], zone.ravel(), [False]]))), prepend=0)     # run lengths: off, on, off, …
    Image.fromarray((zone * 110 + mine * 70 + other * 40).clip(0, 255).astype(np.uint8)).save(os.path.join(G, 'zone.png'))
    print(f'{name}: ground {zone.sum() * 0.0625:.0f} m² ({(zone & seen).sum() * 0.0625:.0f} from street photos) on {len(tiles)} tiles, {mb:.1f} MB')
    return {'order': me, 'size': T * px, 'tiles': tiles, 'plain': plain, 'zone': {'x0': x0, 'z0': z0, 'cell': C, 'nx': nx, 'nz': nz, 'runs': runs.tolist()}}


if __name__ == '__main__':
    idx_path = os.path.join(OUT, 'index.json')
    grain()
    for n in sys.argv[1:]:
        e = export(n); idx = {v['url']: v for v in (json.load(open(idx_path)) if os.path.exists(idx_path) else [])}; idx[e['url']] = e      # read again: several can run at once
        json.dump(list(idx.values()), open(idx_path + f'.{n}', 'w'), indent=1); os.replace(idx_path + f'.{n}', idx_path)
