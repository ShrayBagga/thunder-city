"""
Builds the Rocklin, CA game map for Sunset City from OpenStreetMap + USGS elevation.

  python3 scripts/rocklin/build.py

Inputs (scripts/rocklin/raw/): roads.json, buildings.json, areas.json (Overpass `out geom`),
terrain/*.png (AWS Terrarium z14 tiles).
Outputs (public/city/v1/): rocklin.json, rocklin-h.bin (Int16 heights), rocklin-ground.jpg.

Units: 10 game units = 1 metre. +x east, +y south. Origin near the centre of Rocklin.
Map data © OpenStreetMap contributors (ODbL).
"""
import json, math, os, random
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, 'raw')
OUT = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
os.makedirs(OUT, exist_ok=True)
random.seed(7)

LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
S_LAT, W_LON, N_LAT, E_LON = 38.762, -121.318, 38.842, -121.195


def proj(lat, lon):
    return ((lon - LON0) * KX, -(lat - LAT0) * KY)


XMIN, YMIN = proj(N_LAT, W_LON)
XMAX, YMAX = proj(S_LAT, E_LON)
print('bounds (m)', round((XMAX - XMIN) / 10), 'x', round((YMAX - YMIN) / 10))

# ------------------------------------------------------------------ elevation
z = 14
x0t, x1t, y0t, y1t = map(int, open(os.path.join(RAW, 'terrain', 'range.txt')).read().split())
mos = np.zeros(((y1t - y0t + 1) * 256, (x1t - x0t + 1) * 256), np.float32)
for tx in range(x0t, x1t + 1):
    for ty in range(y0t, y1t + 1):
        a = np.asarray(Image.open(os.path.join(RAW, 'terrain', f'{tx}-{ty}.png')).convert('RGB')).astype(np.float32)
        h = a[:, :, 0] * 256 + a[:, :, 1] + a[:, :, 2] / 256 - 32768
        mos[(ty - y0t) * 256:(ty - y0t + 1) * 256, (tx - x0t) * 256:(tx - x0t + 1) * 256] = h
mos = ndimage.gaussian_filter(mos, 0.8)

CELL = 160  # 16 m
NX = int(math.ceil((XMAX - XMIN) / CELL)) + 1
NY = int(math.ceil((YMAX - YMIN) / CELL)) + 1


def dem_px(x, y):
    lon = x / KX + LON0
    lat = -y / KY + LAT0
    px = ((lon + 180) / 360 * 2 ** z - x0t) * 256
    r = np.radians(lat)
    py = ((1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * 2 ** z - y0t) * 256
    return px, py


gx = XMIN + np.arange(NX) * CELL
gy = YMIN + np.arange(NY) * CELL
GX, GY = np.meshgrid(gx, gy)
px, py = dem_px(GX, GY)
dem = ndimage.map_coordinates(mos, [py - 0.5, px - 0.5], order=1, mode='nearest') * 10  # units
print('elevation range (m)', dem.min() / 10, dem.max() / 10)


def dem_at(x, y):
    fx = (x - XMIN) / CELL
    fy = (y - YMIN) / CELL
    return float(ndimage.map_coordinates(dem, [[fy], [fx]], order=1, mode='nearest')[0])


# ------------------------------------------------------------------ roads
CLS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'link']
CLASS_OF = {
    'motorway': 0, 'trunk': 1, 'primary': 2, 'secondary': 3, 'tertiary': 4, 'residential': 5, 'unclassified': 5,
    'living_street': 5, 'service': 6, 'motorway_link': 7, 'trunk_link': 7, 'primary_link': 7, 'secondary_link': 7, 'tertiary_link': 7,
}
LANE_W = [37, 36, 35, 34, 33, 30, 27, 35]
DEF_LANES = [4, 4, 4, 2, 2, 2, 2, 1]
SHOULDER = [30, 20, 6, 6, 6, 16, 2, 14]  # per side (residential = parked-car strip)

roads = json.load(open(os.path.join(RAW, 'roads.json')))['elements']
ways = []
for e in roads:
    t = e.get('tags', {})
    hw = t.get('highway')
    if hw not in CLASS_OF or 'geometry' not in e:
        continue
    if hw == 'service' and t.get('service') not in (None, 'alley'):
        continue
    if t.get('access') in ('private', 'no') and hw == 'service':
        continue
    c = CLASS_OF[hw]
    ow = t.get('oneway')
    oneway = ow in ('yes', '1', 'true', '-1') or t.get('junction') == 'roundabout' or (c == 0 and ow != 'no') or (c == 7 and ow != 'no')
    nodes = [(g['lat'], g['lon']) for g in e['geometry']]  # shared OSM nodes have identical coordinates
    geom = [proj(g['lat'], g['lon']) for g in e['geometry']]
    if ow == '-1':
        nodes = nodes[::-1]
        geom = geom[::-1]
    try:
        lanes = int(t.get('lanes', '').split(';')[0]) if t.get('lanes') else DEF_LANES[c]
    except ValueError:
        lanes = DEF_LANES[c]
    lanes = max(1, min(lanes, 6))
    if not oneway and lanes < 2:
        lanes = 2
    ways.append(dict(nodes=nodes, geom=geom, c=c, oneway=oneway, lanes=lanes, bridge=t.get('bridge') in ('yes', 'viaduct') or t.get('layer', '0') not in ('0', '-1') and t.get('bridge') is not None, name=t.get('name') or t.get('ref') or ''))

use = {}
for w in ways:
    for i, n in enumerate(w['nodes']):
        use[n] = use.get(n, 0) + (2 if i in (0, len(w['nodes']) - 1) else 1)

node_idx, node_xy = {}, []


def gnode(nid, xy):
    if nid not in node_idx:
        node_idx[nid] = len(node_xy)
        node_xy.append(xy)
    return node_idx[nid]


def rdp(pts, eps):
    if len(pts) < 3:
        return pts
    a, b = np.array(pts[0]), np.array(pts[-1])
    ab = b - a
    L = np.hypot(*ab) or 1e-9
    d = [abs(ab[0] * (p[1] - a[1]) - ab[1] * (p[0] - a[0])) / L for p in pts[1:-1]]
    i = int(np.argmax(d))
    if d[i] > eps:
        return rdp(pts[:i + 2], eps)[:-1] + rdp(pts[i + 1:], eps)
    return [pts[0], pts[-1]]


names = ['']
name_idx = {'': 0}
edges = []
for w in ways:
    start = 0
    nodes, geom = w['nodes'], w['geom']
    for i in range(1, len(nodes)):
        if use.get(nodes[i], 0) > 1 or i == len(nodes) - 1:
            seg = geom[start:i + 1]
            if len(seg) >= 2:
                a = gnode(nodes[start], seg[0])
                b = gnode(nodes[i], seg[-1])
                if a != b:
                    if w['name'] not in name_idx:
                        name_idx[w['name']] = len(names)
                        names.append(w['name'])
                    c = w['c']
                    lanes = w['lanes']
                    lf = lanes if w['oneway'] else (lanes + 1) // 2
                    lb = 0 if w['oneway'] else lanes // 2
                    width = lanes * LANE_W[c] + SHOULDER[c] * 2
                    edges.append(dict(a=a, b=b, c=c, f=lf, r=lb, w=width, br=1 if w['bridge'] else 0, n=name_idx[w['name']], pts=rdp(seg, 6)))
            start = i
print('road graph:', len(node_xy), 'nodes', len(edges), 'edges')

# Road heights: DEM along the road, smoothed; bridges get straight decks.
node_h = [dem_at(x, y) for x, y in node_xy]
for e in edges:
    pts = e['pts']
    # resample so heights follow the ground every ~12 m
    dense = [pts[0]]
    for p, q in zip(pts, pts[1:]):
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        n = max(1, int(L / 120))
        for k in range(1, n + 1):
            dense.append((p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n))
    hs = np.array([dem_at(x, y) for x, y in dense])
    if e['br']:
        cum = np.concatenate([[0], np.cumsum(np.hypot(np.diff([d[0] for d in dense]), np.diff([d[1] for d in dense])))])
        t = cum / (cum[-1] or 1)
        ha, hb = node_h[e['a']], node_h[e['b']]
        hs = ha + (hb - ha) * t
        # keep decks above whatever they cross
        hs = np.maximum(hs, np.array([dem_at(x, y) for x, y in dense]) + 20 * np.sin(t * math.pi))
    elif len(hs) > 4:
        hs = ndimage.uniform_filter1d(hs, 5, mode='nearest')
        hs[0], hs[-1] = node_h[e['a']], node_h[e['b']]
    e['dense'] = dense
    e['hs'] = hs

# Carve the terrain so roads sit flat in it.
dist = np.full(dem.shape, 1e9, np.float32)
roadh = np.zeros(dem.shape, np.float32)
for e in edges:
    if e['br']:
        continue
    core = e['w'] / 2 + 50
    d, hs = e['dense'], e['hs']
    for (p, q, hp, hq) in zip(d, d[1:], hs, hs[1:]):
        x0, x1 = min(p[0], q[0]) - core - 140, max(p[0], q[0]) + core + 140
        y0, y1 = min(p[1], q[1]) - core - 140, max(p[1], q[1]) + core + 140
        i0, i1 = max(0, int((x0 - XMIN) / CELL)), min(NX - 1, int((x1 - XMIN) / CELL) + 1)
        j0, j1 = max(0, int((y0 - YMIN) / CELL)), min(NY - 1, int((y1 - YMIN) / CELL) + 1)
        if i1 < i0 or j1 < j0:
            continue
        cx = gx[i0:i1 + 1][None, :]
        cy = gy[j0:j1 + 1][:, None]
        vx, vy = q[0] - p[0], q[1] - p[1]
        L2 = vx * vx + vy * vy or 1e-9
        t = np.clip(((cx - p[0]) * vx + (cy - p[1]) * vy) / L2, 0, 1)
        dd = np.hypot(cx - (p[0] + t * vx), cy - (p[1] + t * vy)) - core
        hh = hp + (hq - hp) * t
        sub = dist[j0:j1 + 1, i0:i1 + 1]
        m = dd < sub
        sub[m] = dd[m]
        roadh[j0:j1 + 1, i0:i1 + 1][m] = hh[m]
blend = np.clip(dist / 140, 0, 1)
height = np.where(dist <= 0, roadh, roadh * (1 - blend) + dem * blend)
height = np.where(dist > 1e8, dem, height)
hmin = float(height.min())
np.round(height).astype('<i2').tofile(os.path.join(OUT, 'rocklin-h.bin'))

# ------------------------------------------------------------------ buildings
bl = json.load(open(os.path.join(RAW, 'buildings.json')))['elements']
buildings = []
for e in bl:
    if 'geometry' not in e:
        continue
    t = e.get('tags', {})
    pts = [proj(g['lat'], g['lon']) for g in e['geometry']]
    if len(pts) < 4:
        continue
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    pts = rdp(pts, 2.5)
    if len(pts) < 3:
        continue
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    area = 0.5 * (sum(xs[i] * ys[(i + 1) % len(pts)] - xs[(i + 1) % len(pts)] * ys[i] for i in range(len(pts))))
    if area < 0:  # make counter-clockwise in (x, y-down) consistently: store clockwise-positive
        pts = pts[::-1]
    area = abs(area) / 100  # m²
    if area < 12:
        continue
    b = t.get('building', 'yes')
    if b in ('roof', 'carport'):
        continue
    if b in ('house', 'detached', 'residential', 'semidetached_house', 'bungalow') or (b == 'yes' and area < 420):
        kind = 'house'
    elif b in ('garage', 'garages', 'shed'):
        kind = 'garage'
    elif b in ('apartments', 'dormitory', 'terrace'):
        kind = 'apartments'
    elif b in ('industrial', 'warehouse', 'manufacture', 'storage_tank'):
        kind = 'industrial'
    elif b in ('school', 'university', 'college', 'church', 'civic', 'public', 'government', 'hospital', 'fire_station'):
        kind = 'civic'
    else:
        kind = 'commercial'
    lv = None
    try:
        if 'height' in t:
            hgt = float(t['height'].split()[0]) * 10
            lv = -1
        elif 'building:levels' in t:
            lv = int(float(t['building:levels']))
    except ValueError:
        pass
    if lv is None:
        lv = {'house': 1 if area < 190 or random.random() < 0.55 else 2, 'garage': 1, 'apartments': random.choice([2, 2, 3]),
              'industrial': 1, 'civic': 2 if area > 1500 else 1, 'commercial': 1 if area < 2500 else random.choice([1, 2, 3])}[kind]
    if lv != -1:
        hgt = {'house': 30 + lv * 28, 'garage': 30, 'apartments': lv * 31 + 8, 'industrial': 75, 'civic': lv * 38 + 10, 'commercial': lv * 40 + 25}[kind]
    hgt = min(hgt, 450)
    buildings.append(dict(k=kind, z=round(hgt), p=[round(v) for p in pts for v in p]))
print('buildings:', len(buildings))

# ------------------------------------------------------------------ areas → ground texture, water, rails, trees
areas = json.load(open(os.path.join(RAW, 'areas.json')))['elements']
GW = 2048
GH = int(round(GW * (YMAX - YMIN) / (XMAX - XMIN)))
SC = GW / (XMAX - XMIN)
img = Image.new('RGB', (GW, GH), (171, 160, 104))  # Rocklin dry oak-savanna grass
dr = ImageDraw.Draw(img)


def ipt(p):
    return ((p[0] - XMIN) * SC, (p[1] - YMIN) * SC)


def rings(e):
    out = []
    if e['type'] == 'way' and 'geometry' in e:
        out.append([proj(g['lat'], g['lon']) for g in e['geometry']])
    elif e['type'] == 'relation':
        for m in e.get('members', []):
            if m.get('role') == 'outer' and 'geometry' in m:
                out.append([proj(g['lat'], g['lon']) for g in m['geometry']])
    return out


COL = {
    ('landuse', 'residential'): (122, 142, 84), ('landuse', 'grass'): (112, 150, 70), ('leisure', 'garden'): (104, 140, 66),
    ('leisure', 'park'): (100, 146, 64), ('leisure', 'pitch'): (88, 146, 58), ('landuse', 'recreation_ground'): (100, 146, 64),
    ('leisure', 'golf_course'): (96, 150, 60), ('natural', 'wood'): (84, 98, 54), ('landuse', 'forest'): (84, 98, 54),
    ('natural', 'scrub'): (118, 118, 72), ('natural', 'wetland'): (104, 120, 74), ('natural', 'grassland'): (176, 162, 104),
    ('landuse', 'meadow'): (170, 158, 100), ('landuse', 'farmland'): (164, 150, 96), ('landuse', 'commercial'): (150, 147, 138),
    ('landuse', 'retail'): (150, 147, 138), ('landuse', 'industrial'): (146, 142, 132), ('landuse', 'construction'): (168, 146, 112),
    ('natural', 'sand'): (196, 184, 156), ('natural', 'bare_rock'): (170, 166, 156), ('landuse', 'quarry'): (178, 172, 160),
    ('amenity', 'parking'): (92, 94, 98), ('leisure', 'track'): (156, 92, 70), ('leisure', 'swimming_pool'): (60, 170, 205),
    ('natural', 'water'): (60, 104, 116),
}
ORDER = ['landuse', 'natural', 'leisure', 'amenity']
draw_list = []
water, rails, wood, resid, parks, rows = [], [], [], [], [], []
for e in areas:
    t = e.get('tags', {})
    if t.get('railway') == 'rail':
        for r in rings(e):
            rails.append(r)
        continue
    if t.get('natural') == 'tree_row':
        rows.extend(rings(e))
        continue
    if t.get('waterway') in ('stream', 'canal', 'river', 'ditch'):
        for r in rings(e):
            dr.line([ipt(p) for p in r], fill=(78, 104, 84), width=2)
        continue
    for k in ORDER:
        v = t.get(k)
        if v is not None and (k, v) in COL:
            for r in rings(e):
                if len(r) >= 3:
                    draw_list.append((ORDER.index(k) if k != 'amenity' else 9, COL[(k, v)], r, (k, v)))
            break
draw_list.sort(key=lambda d: d[0])
for _, colr, r, kv in draw_list:
    dr.polygon([ipt(p) for p in r], fill=colr)
    if kv in (('natural', 'water'),):
        water.append(r)
    elif kv in (('natural', 'wood'), ('landuse', 'forest'), ('natural', 'scrub')):
        wood.append(r)
    elif kv == ('landuse', 'residential'):
        resid.append(r)
    elif kv[1] in ('park', 'garden', 'recreation_ground', 'grass', 'golf_course'):
        parks.append(r)

# Roads and buildings painted in so the minimap and distant terrain read right.
for e in edges:
    dr.line([ipt(p) for p in e['pts']], fill=(70, 72, 76), width=max(1, int(e['w'] * SC)))
for b in buildings:
    p = b['p']
    dr.polygon([ipt((p[i], p[i + 1])) for i in range(0, len(p), 2)], fill=(190, 182, 170))
img.save(os.path.join(OUT, 'rocklin-ground.jpg'), quality=86)

# Occupancy mask (2 m) so trees don't grow on roads or houses.
OS = 20
ow_, oh_ = int((XMAX - XMIN) / OS) + 1, int((YMAX - YMIN) / OS) + 1
occ = Image.new('L', (ow_, oh_), 0)
od = ImageDraw.Draw(occ)
for e in edges:
    od.line([((p[0] - XMIN) / OS, (p[1] - YMIN) / OS) for p in e['pts']], fill=255, width=int(e['w'] / OS) + 3)
for b in buildings:
    p = b['p']
    od.polygon([((p[i] - XMIN) / OS, (p[i + 1] - YMIN) / OS) for i in range(0, len(p), 2)], fill=255, outline=255)
for r in water:
    od.polygon([((p[0] - XMIN) / OS, (p[1] - YMIN) / OS) for p in r], fill=255)
occ = ndimage.binary_dilation(np.asarray(occ) > 0, iterations=2)


def free(x, y):
    i, j = int((x - XMIN) / OS), int((y - YMIN) / OS)
    return 0 <= i < ow_ and 0 <= j < oh_ and not occ[j, i]


def poly_area(r):
    return abs(sum(r[i][0] * r[(i + 1) % len(r)][1] - r[(i + 1) % len(r)][0] * r[i][1] for i in range(len(r)))) / 2


def scatter(r, per_m2, kind_fn, cap=4000):
    a = poly_area(r) / 100
    n = min(cap, int(a * per_m2))
    if n <= 0:
        return
    xs, ys = [p[0] for p in r], [p[1] for p in r]
    pim = Image.new('L', (1, 1))
    path = np.array(r)
    from matplotlib.path import Path as MPath  # noqa
    mp = MPath(path)
    got = 0
    for _ in range(n * 3):
        if got >= n:
            break
        x, y = random.uniform(min(xs), max(xs)), random.uniform(min(ys), max(ys))
        if mp.contains_point((x, y)) and free(x, y):
            trees.append((round(x), round(y), kind_fn()))
            got += 1


trees = []
for r in wood:
    scatter(r, 1 / 90, lambda: 0 if random.random() < 0.85 else 1)
for r in resid:
    scatter(r, 1 / 420, lambda: 0 if random.random() < 0.7 else 2 if random.random() < 0.5 else 1)
for r in parks:
    scatter(r, 1 / 600, lambda: 0)
for r in rows:
    for p, q in zip(r, r[1:]):
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        for k in range(int(L / 90)):
            x, y = p[0] + (q[0] - p[0]) * k * 90 / L, p[1] + (q[1] - p[1]) * k * 90 / L
            if free(x, y):
                trees.append((round(x), round(y), 0))
# Open oak savanna everywhere else (outside mapped land use).
base = np.asarray(img)
for _ in range(60000):
    x, y = random.uniform(XMIN, XMAX), random.uniform(YMIN, YMAX)
    i, j = int((x - XMIN) * SC), int((y - YMIN) * SC)
    if 0 <= i < GW and 0 <= j < GH and tuple(base[j, i]) == (171, 160, 104) and free(x, y) and random.random() < 0.55:
        trees.append((round(x), round(y), 0))
random.shuffle(trees)
trees = trees[:90000]
print('trees:', len(trees))

START = proj(38.8134972, -121.2520747)  # Rocklin High School
out = dict(
    start=[round(START[0]), round(START[1])],
    attribution='Map data © OpenStreetMap contributors (ODbL). Elevation: USGS 3DEP via AWS Terrain Tiles.',
    bounds=[round(XMIN), round(YMIN), round(XMAX), round(YMAX)],
    h=dict(nx=NX, ny=NY, x0=round(XMIN), y0=round(YMIN), cell=CELL),
    names=names,
    nodes=[round(v) for p in node_xy for v in p],
    edges=[[e['a'], e['b'], e['c'], e['f'], e['r'], e['w'], e['br'], e['n'],
            [v for (x, y), hh in zip(e['dense'], e['hs']) for v in (round(x), round(y), round(float(hh)))]] for e in edges],
    buildings=[[{'house': 0, 'garage': 1, 'apartments': 2, 'industrial': 3, 'civic': 4, 'commercial': 5}[b['k']], b['z'], b['p']] for b in buildings],
    water=[[round(v) for p in r for v in p] for r in water if poly_area(r) > 2000],
    rails=[[round(v) for p in r for v in p] for r in rails],
    trees=[v for t in trees for v in t],
)
json.dump(out, open(os.path.join(OUT, 'rocklin.json'), 'w'), separators=(',', ':'))
print('written', os.path.getsize(os.path.join(OUT, 'rocklin.json')) // 1024, 'KB json,', os.path.getsize(os.path.join(OUT, 'rocklin-h.bin')) // 1024, 'KB heights')
