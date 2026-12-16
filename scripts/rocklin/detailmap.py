"""
Detailed 2D map of an area (Rocklin High first): every feature OpenStreetMap has, plus what we derive, in
game coordinates, rendered over the NAIP aerial photo for checking.

  python3 scripts/rocklin/detailmap.py            # uses raw/detail/rhs_all.json (Overpass: nwr in bbox, out geom)

Layers: buildings (by kind), covered walkways (amenity=shelter), roads (measured widths) and service roads,
parking lots / aisles / stalls (stalls derived along each mapped aisle, then lined up with the painted stripes
in the aerial photo where they show), sidewalks and footpaths (buffered to their widths), crossings, steps,
pitches by sport, tracks, courts, playgrounds, bleachers, pools, grass / planters / scrub / wetland, fences and
gates, trees (OSM, tree rows, and the aerial-photo tree map), street lamps, signals and stop signs, light masts,
flagpole, picnic tables, benches, bins, manholes, named places.

Writes public/city/v1/detail/rhs.json (features) and docs/sunset-city/map-rhs.jpg (the review render).
"""
import json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
DOCS = os.path.join(HERE, '..', '..', 'docs', 'sunset-city')
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
proj = lambda lat, lon: ((lon - LON0) * KX, -(lat - LAT0) * KY)

SRC = os.path.join(HERE, 'raw', 'detail', 'rhs_all.json')
NAME = 'rhs'
BBOX = (38.8106, -121.2570, 38.8186, -121.2470)  # the Overpass query box (south, west, north, east)
els = json.load(open(SRC))['elements']
world = json.load(open(os.path.join(CITY, 'rocklin.json')))

# ---------------------------------------------------------------- features
F = []  # {k: kind, g: 'pt'|'line'|'poly', c: [x,y,...], t: {tags kept}}
def geom(e):
    if e['type'] == 'node': return 'pt', [*proj(e['lat'], e['lon'])]
    if e['type'] == 'way' and e.get('geometry'):
        pts = [v for p in e['geometry'] for v in proj(p['lat'], p['lon'])]
        closed = len(e['geometry']) > 3 and e['nodes'][0] == e['nodes'][-1]
        return ('poly' if closed else 'line'), pts
    if e['type'] == 'relation':
        outer = [m for m in e.get('members', []) if m.get('role') == 'outer' and m.get('geometry')]
        if outer: return 'poly', [v for p in outer[0]['geometry'] for v in proj(p['lat'], p['lon'])]
    return None, None

def kind(t, g):
    b, h, a, l, n = t.get('building'), t.get('highway'), t.get('amenity'), t.get('leisure'), t.get('natural')
    if b and g == 'poly': return 'building'
    if a == 'shelter': return 'shelter'
    if a == 'parking' and g == 'poly': return 'parking'
    if a == 'parking_space': return 'stall_osm'
    if t.get('service') == 'parking_aisle': return 'aisle'
    if h in ('footway', 'path', 'pedestrian', 'cycleway'):
        fw = t.get('footway')
        if fw == 'crossing': return 'crossing'
        if fw == 'sidewalk': return 'sidewalk'
        return 'footway'
    if h == 'steps': return 'steps'
    if h in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'motorway_link', 'primary_link', 'secondary_link', 'tertiary_link'): return 'road'
    if h == 'crossing' and g == 'pt': return 'crossing_pt'
    if h == 'street_lamp': return 'lamp'
    if h == 'traffic_signals': return 'signal'
    if h == 'stop': return 'stop'
    if l == 'pitch': return 'pitch'
    if l == 'track': return 'track'
    if l == 'playground' or t.get('playground'): return 'playground'
    if l == 'bleachers': return 'bleachers'
    if l == 'swimming_pool': return 'pool'
    if l == 'picnic_table': return 'picnic'
    if l == 'garden' or t.get('landuse') == 'flowerbed': return 'planter'
    if t.get('landuse') in ('grass', 'meadow', 'recreation_ground') or n == 'grassland': return 'grass'
    if n in ('scrub', 'shrub', 'wood', 'wetland', 'sand', 'bare_rock'): return n
    if n == 'tree': return 'tree'
    if n == 'tree_row': return 'tree_row'
    if t.get('barrier') in ('fence', 'wall', 'hedge', 'retaining_wall', 'guard_rail'): return 'fence'
    if t.get('barrier') in ('gate', 'bollard', 'lift_gate'): return 'gate'
    if t.get('man_made') == 'mast': return 'mast'
    if t.get('man_made') == 'flagpole': return 'flagpole'
    if t.get('man_made') == 'manhole': return 'manhole'
    if a == 'bench' or t.get('leisure') == 'bench': return 'bench'
    if a in ('waste_basket', 'waste_disposal', 'recycling'): return 'bin'
    if t.get('landuse') == 'paved' or t.get('area:highway'): return 'paved'
    if a or t.get('shop') or t.get('name'): return 'place'
    return None

for e in els:
    t = e.get('tags', {})
    if not t: continue
    g, pts = geom(e)
    if not g: continue
    k = kind(t, g)
    if not k: continue
    keep = {x: t[x] for x in ('name', 'building', 'sport', 'surface', 'width', 'lanes', 'highway', 'service', 'amenity', 'leisure', 'barrier', 'height', 'leaf_type', 'crossing') if x in t}
    F.append({'k': k, 'g': g, 'c': [round(v) for v in pts], 't': keep, 'id': e['id']})

# area of interest: the Overpass query's bbox (raw/detail/<name>.bbox: south,west,north,east), in game units
S_, W_, N_, E_ = BBOX
X0, Y1 = proj(S_, W_); X1, Y0 = proj(N_, E_)
inside = lambda c: any(X0 <= c[i] <= X1 and Y0 <= c[i + 1] <= Y1 for i in range(0, len(c), 2))
F = [f for f in F if inside(f['c'])]

# roads: OSM centrelines from rocklin.json with the measured widths (roadwidth.py), for the paved extent
RW = json.load(open(os.path.join(CITY, 'roadwidth.json')))
for ei, e in enumerate(world['edges']):
    pts = e[8]
    xy = [(pts[i], pts[i + 1]) for i in range(0, len(pts), 3)]
    if not any(X0 - 300 < x < X1 + 300 and Y0 - 300 < y < Y1 + 300 for x, y in xy): continue
    F.append({'k': 'road_paved', 'g': 'line', 'c': [round(v) for p in xy for v in p], 't': {'hl': RW[ei][0], 'hr': RW[ei][1], 'cls': e[2]}})

# trees seen in the aerial photos (trees.py): position and crown radius
T = world['trees']
for i in range(0, len(T), 3):
    x, y, r = T[i], T[i + 1], T[i + 2] % 1000
    if X0 - 100 < x < X1 + 100 and Y0 - 100 < y < Y1 + 100:
        F.append({'k': 'tree_photo', 'g': 'pt', 'c': [round(x), round(y)], 't': {'r': r}})

# ---------------------------------------------------------------- parking stalls along mapped aisles
def inpoly(P, x, y):
    ins = False; n = len(P) // 2; j = n - 1
    for i in range(n):
        xi, yi, xj, yj = P[2 * i], P[2 * i + 1], P[2 * j], P[2 * j + 1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi: ins = not ins
        j = i
    return ins
lots = [f['c'] for f in F if f['k'] == 'parking']
blockers = [f['c'] for f in F if f['k'] in ('planter', 'building', 'grass', 'shelter')]
STALL_W, STALL_D, AISLE_HALF = 27, 55, 35  # game units: 2.7 m × 5.5 m stalls, 7 m aisles
stalls = []
for f in [f for f in F if f['k'] == 'aisle']:
    c = f['c']
    for s in range(0, len(c) - 2, 2):
        ax, ay, bx, by = c[s], c[s + 1], c[s + 2], c[s + 3]
        L = math.hypot(bx - ax, by - ay)
        if L < STALL_W * 2: continue
        ux, uy = (bx - ax) / L, (by - ay) / L; nx, ny = -uy, ux
        n = int(L // STALL_W)
        for side in (1, -1):
            for q in range(n):
                t = (q + 0.5) * STALL_W + (L - n * STALL_W) / 2
                off = side * (AISLE_HALF + STALL_D / 2)
                cx, cy = ax + ux * t + nx * off, ay + uy * t + ny * off
                corners = [(cx + ux * dx * STALL_W / 2 + nx * dy * STALL_D / 2, cy + uy * dx * STALL_W / 2 + ny * dy * STALL_D / 2) for dx, dy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
                if not any(all(inpoly(P, x, y) for x, y in corners) for P in lots): continue
                if any(inpoly(P, cx, cy) for P in blockers): continue
                stalls.append((cx, cy, math.atan2(uy, ux) + (math.pi / 2 if side > 0 else -math.pi / 2), corners))

# ---------------------------------------------------------------- aerial photo for the area
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
CH, AX0, AY0 = idx['chunk'], idx['x0'], idx['y0']
PAD = 40
X0, X1, Y0, Y1 = X0 - PAD, X1 + PAD, Y0 - PAD, Y1 + PAD
SCALE = 0.3  # px per game unit (3.3 px/m)
W, H = int((X1 - X0) * SCALE), int((Y1 - Y0) * SCALE)
base = Image.new('RGB', (W, H), (40, 40, 40))
for i in range(int((X0 - AX0) // CH), int((X1 - AX0) // CH) + 1):
    for j in range(int((Y0 - AY0) // CH), int((Y1 - AY0) // CH) + 1):
        p = os.path.join(CITY, 'aerial', f'{i}_{j}.webp')
        if not os.path.exists(p): continue
        im = Image.open(p).convert('RGB')
        cx0, cy0 = AX0 + i * CH, AY0 + j * CH
        im = im.resize((int(CH * SCALE), int(CH * SCALE)), Image.BICUBIC)
        base.paste(im, (int((cx0 - X0) * SCALE), int((cy0 - Y0) * SCALE)))
gray = np.asarray(base).astype(np.float32)

# ---------------------------------------------------------------- sidewalks and pools seen in the photo
# Sidewalks: OSM only has them around the school. Along every street side, walk out from the measured kerb:
# a light, un-green strip 1–3 m wide starting within 3 m of the kerb (a planter strip may sit between) is a
# sidewalk. Consecutive hits become a sidewalk line (offset and width per side), unless OSM already has one.
def rgb_at(x, y):
    u, v = int((x - X0) * SCALE), int((y - Y0) * SCALE)
    if 0 <= u < W and 0 <= v < H: return gray[v, u]
    return None
mapped_sw = [f['c'] for f in F if f['k'] == 'sidewalk']
def near_mapped(x, y, r=60):
    for c in mapped_sw:
        for i in range(0, len(c) - 2, 2):
            ax, ay, bx, by = c[i], c[i + 1], c[i + 2], c[i + 3]
            vx, vy = bx - ax, by - ay; L2 = vx * vx + vy * vy or 1
            t = max(0, min(1, ((x - ax) * vx + (y - ay) * vy) / L2))
            if (x - ax - vx * t) ** 2 + (y - ay - vy * t) ** 2 < r * r: return True
    return False
photo_sw = []
for ei, e in enumerate(world['edges']):
    if e[2] < 3 or e[2] > 6: continue  # town streets
    pts = e[8]; xy = [(pts[i], pts[i + 1]) for i in range(0, len(pts), 3)]
    if not any(X0 < x < X1 and Y0 < y < Y1 for x, y in xy): continue
    hl, hr = RW[ei]
    for side, half in ((1, hl), (-1, hr)):
        run = []
        for k in range(len(xy) - 1):
            (ax, ay), (bx, by) = xy[k], xy[k + 1]
            L = math.hypot(bx - ax, by - ay)
            if L < 1: continue
            ux, uy = (bx - ax) / L, (by - ay) / L; nx, ny = -uy * side, ux * side
            for t in np.arange(0, L, 40):
                x, y = ax + ux * t, ay + uy * t
                prof = []
                for o in range(0, 60, 4):  # 0–6 m beyond the kerb, every 0.4 m
                    c = rgb_at(x + nx * (half + o), y + ny * (half + o))
                    prof.append(None if c is None else (float(c.mean()), float(2 * c[1] - c[0] - c[2])))
                road = rgb_at(x, y)
                if road is None or any(p is None for p in prof): run.append(None); continue
                rl = float(road.mean())
                hit = None
                for i0 in range(0, 8):  # start within ~3 m of the kerb
                    j = i0
                    while j < len(prof) and prof[j][0] > rl + 18 and prof[j][1] < 12: j += 1
                    if 3 <= j - i0 <= 8: hit = (half + i0 * 4, (j - i0) * 4); break  # 1.2–3.2 m wide
                if hit and not near_mapped(x + nx * (hit[0] + hit[1] / 2), y + ny * (hit[0] + hit[1] / 2)):
                    run.append((x + nx * (hit[0] + hit[1] / 2), y + ny * (hit[0] + hit[1] / 2), hit[1]))
                else: run.append(None)
        # runs of ≥ 4 consecutive hits (≥ 16 m) become sidewalk lines
        seg = []
        for r in run + [None]:
            if r is not None: seg.append(r); continue
            if len(seg) >= 4:
                photo_sw.append({'k': 'sidewalk_photo', 'g': 'line', 'c': [round(v) for p in seg for v in p[:2]], 't': {'width': round(float(np.median([p[2] for p in seg])) / 10, 1)}})
            seg = []
F.extend(photo_sw)

# Pools: clusters of pool-blue pixels (≥ 8 m²) not already mapped
from scipy import ndimage
A = gray
blue = (A[..., 2] > A[..., 0] + 45) & (A[..., 1] > A[..., 0] + 25) & (A[..., 2] > 130)
lab, n = ndimage.label(blue)
mapped_pools = [f['c'] for f in F if f['k'] == 'pool']
not_pool = [f['c'] for f in F if f['k'] in ('pitch', 'track', 'playground', 'parking', 'building', 'paved') and f['g'] == 'poly']  # blue courts etc.
photo_pools = 0
for sl, lid in zip(ndimage.find_objects(lab), range(1, n + 1)):
    if sl is None: continue
    m = lab[sl] == lid
    area_m2 = m.sum() / (SCALE * 10) ** 2
    if area_m2 < 8 or area_m2 > 400: continue
    vs, us = np.nonzero(m)
    cx, cy = (us.mean() + sl[1].start) / SCALE + X0, (vs.mean() + sl[0].start) / SCALE + Y0
    if any(inpoly(P, cx, cy) for P in mapped_pools) or any(inpoly(P, cx, cy) for P in not_pool): continue
    u0, u1, v0, v1 = sl[1].start, sl[1].stop, sl[0].start, sl[0].stop
    box = [u0, v0, u1, v0, u1, v1, u0, v1]
    F.append({'k': 'pool_photo', 'g': 'poly', 'c': [round(box[i] / SCALE + (X0 if i % 2 == 0 else Y0)) for i in range(8)], 't': {'m2': round(area_m2)}})
    photo_pools += 1

# line the stalls up with painted stripes where the photo shows them: along each stall row, the brightness
# profile at the stall's mid-depth peaks at the stripes; shift the row by the phase that best fits
def photo_at(x, y):
    u, v = int((x - X0) * SCALE), int((y - Y0) * SCALE)
    if 0 <= u < W and 0 <= v < H: return float(gray[v, u].mean())
    return None
rows = {}
for st in stalls:
    rows.setdefault((round(st[2], 2), round(st[0] / 400), round(st[1] / 400)), []).append(st)
snapped = 0
out_stalls = []
for key, row in rows.items():
    a = row[0][2]
    ux, uy = math.cos(a + math.pi / 2), math.sin(a + math.pi / 2)  # along the row
    best, bs = 0, -1
    for ph in range(0, STALL_W, 2):
        sc = 0; n = 0
        for st in row:
            for k in (-1, 1):  # stripes sit half a stall either side of the centre
                v = photo_at(st[0] + ux * (k * STALL_W / 2 + ph - STALL_W / 2), st[1] + uy * (k * STALL_W / 2 + ph - STALL_W / 2))
                if v is not None: sc += v; n += 1
        if n and sc / n > bs: bs, best = sc / n, ph
    # contrast check: stripes vs stall middles; only shift when the stripes clearly show
    mid = [photo_at(st[0] + ux * (best - STALL_W / 2), st[1] + uy * (best - STALL_W / 2)) for st in row]
    mid = [m for m in mid if m is not None]
    shift = best - STALL_W / 2 if mid and bs - sum(mid) / len(mid) > 6 else 0
    if shift: snapped += len(row)
    for st in row:
        cx, cy = st[0] + ux * shift, st[1] + uy * shift
        out_stalls.append({'k': 'stall', 'g': 'poly', 'c': [round(v) for x, y in st[3] for v in (x + ux * shift, y + uy * shift)], 't': {'a': round(st[2], 3)}})
F.extend(out_stalls)

# ---------------------------------------------------------------- save the data
os.makedirs(os.path.join(CITY, 'detail'), exist_ok=True)
json.dump({'bbox': [round(X0), round(Y0), round(X1), round(Y1)], 'features': F}, open(os.path.join(CITY, 'detail', f'{NAME}.json'), 'w'), separators=(',', ':'))

# ---------------------------------------------------------------- render
SS = 2  # supersample for clean lines
img = Image.fromarray((gray * 0.55 + 40).clip(0, 255).astype(np.uint8)).resize((W * SS, H * SS), Image.BICUBIC).convert('RGBA')
ov = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
P = lambda x, y: ((x - X0) * SCALE * SS, (y - Y0) * SCALE * SS)
pts = lambda c: [P(c[i], c[i + 1]) for i in range(0, len(c), 2)]
px_m = SCALE * SS * 10  # pixels per metre

def buffer_line(c, half):
    """Polygon strips for a polyline of half-width `half` (game units)."""
    out = []
    for i in range(0, len(c) - 2, 2):
        ax, ay, bx, by = c[i], c[i + 1], c[i + 2], c[i + 3]
        L = math.hypot(bx - ax, by - ay) or 1; nx, ny = -(by - ay) / L * half, (bx - ax) / L * half
        out.append([P(ax + nx, ay + ny), P(bx + nx, by + ny), P(bx - nx, by - ny), P(ax - nx, ay - ny)])
    return out

STYLE = {
    'grass': ((120, 200, 90, 70), None), 'planter': ((40, 140, 60, 140), (30, 110, 40, 255)), 'scrub': ((110, 150, 70, 90), None),
    'wood': ((40, 110, 50, 110), None), 'wetland': ((80, 160, 160, 100), None), 'sand': ((230, 210, 150, 120), None), 'bare_rock': ((150, 140, 130, 120), None),
    'parking': ((130, 130, 140, 90), (200, 200, 210, 255)), 'paved': ((170, 170, 170, 70), None),
    'pitch': ((90, 220, 120, 90), (60, 240, 120, 255)), 'track': ((220, 90, 70, 110), (240, 110, 80, 255)),
    'playground': ((255, 160, 40, 140), (255, 140, 0, 255)), 'bleachers': ((170, 90, 230, 160), (190, 120, 255, 255)),
    'pool': ((60, 190, 240, 170), (40, 170, 230, 255)), 'pool_photo': ((60, 190, 240, 150), (255, 255, 255, 255)),
    'shelter': ((240, 220, 80, 90), (250, 230, 60, 255)),
}
BCOL = {'school': (205, 80, 70), 'house': (240, 150, 60), 'detached': (240, 150, 60), 'apartments': (230, 120, 90), 'shed': (150, 120, 90)}
order = ['grass', 'scrub', 'wood', 'wetland', 'sand', 'bare_rock', 'paved', 'parking', 'track', 'pitch', 'playground', 'pool', 'pool_photo', 'planter']
for k in order:
    for f in F:
        if f['k'] == k and f['g'] == 'poly' and len(f['c']) >= 6:
            fill, line = STYLE[k]
            d.polygon(pts(f['c']), fill=fill, outline=line)
# roads: measured paved width, then centre line
for f in F:
    if f['k'] == 'road_paved':
        for q in buffer_line(f['c'], (f['t']['hl'] + f['t']['hr']) / 2): d.polygon(q, fill=(55, 55, 62, 150))
for f in F:
    if f['k'] == 'road':
        svc = f['t'].get('highway') == 'service'
        d.line(pts(f['c']), fill=(250, 210, 60, 230) if not svc else (200, 200, 200, 200), width=max(2, int(px_m * (0.4 if not svc else 0.25))))
# aisles, stalls
for f in F:
    if f['k'] == 'aisle': d.line(pts(f['c']), fill=(160, 220, 255, 220), width=max(2, int(px_m * 0.3)))
for f in F:
    if f['k'] == 'stall': d.polygon(pts(f['c']), outline=(255, 255, 255, 235))
# sidewalks / footways / crossings / steps
for f in F:
    if f['k'] in ('sidewalk', 'footway'):
        half = float(f['t'].get('width', 2.0 if f['k'] == 'sidewalk' else 2.5)) * 5
        for q in buffer_line(f['c'], half): d.polygon(q, fill=(245, 225, 180, 150) if f['k'] == 'sidewalk' else (230, 200, 150, 120))
for f in F:
    if f['k'] == 'sidewalk_photo':
        for q in buffer_line(f['c'], f['t']['width'] * 5): d.polygon(q, fill=(255, 200, 120, 170))
for f in F:
    if f['k'] == 'crossing':
        for q in buffer_line(f['c'], 15): d.polygon(q, fill=(255, 255, 255, 170))
    if f['k'] == 'steps':
        for q in buffer_line(f['c'], 12): d.polygon(q, fill=(255, 120, 200, 200))
for k in ('bleachers', 'shelter'):
    for f in F:
        if f['k'] == k and f['g'] == 'poly' and len(f['c']) >= 6: d.polygon(pts(f['c']), fill=STYLE[k][0], outline=STYLE[k][1])
# buildings
for f in F:
    if f['k'] == 'building' and len(f['c']) >= 6:
        col = BCOL.get(f['t'].get('building'), (200, 110, 90))
        d.polygon(pts(f['c']), fill=col + (110,), outline=col + (255,))
# fences, tree rows
for f in F:
    if f['k'] == 'fence': d.line(pts(f['c']), fill=(20, 20, 20, 230), width=max(1, int(px_m * 0.2)))
    if f['k'] == 'tree_row': d.line(pts(f['c']), fill=(30, 200, 60, 230), width=max(2, int(px_m * 0.6)))
# trees
for f in F:
    if f['k'] == 'tree_photo':
        x, y = P(*f['c']); r = max(3, f['t']['r'] * SCALE * SS)
        d.ellipse([x - r, y - r, x + r, y + r], outline=(120, 255, 120, 160), width=2)
for f in F:
    if f['k'] == 'tree':
        x, y = P(*f['c']); r = px_m * 2.5
        d.ellipse([x - r, y - r, x + r, y + r], fill=(30, 160, 50, 150), outline=(10, 90, 20, 255), width=2)
# point furniture
DOT = {'lamp': ((255, 240, 120), 1.0), 'signal': ((255, 60, 60), 1.2), 'stop': ((220, 0, 0), 1.0), 'mast': ((255, 255, 255), 1.4), 'flagpole': ((80, 160, 255), 1.4),
       'manhole': ((120, 120, 120), 0.6), 'picnic': ((160, 100, 50), 1.0), 'bench': ((180, 120, 70), 0.8), 'bin': ((90, 90, 90), 0.6), 'gate': ((255, 0, 255), 0.8),
       'crossing_pt': ((255, 255, 255), 0.6), 'stall_osm': ((255, 255, 255), 0.8), 'place': ((0, 230, 255), 1.4)}
for f in F:
    if f['k'] in DOT and f['g'] == 'pt':
        (c, s) = DOT[f['k']]; x, y = P(*f['c']); r = px_m * s
        d.ellipse([x - r, y - r, x + r, y + r], fill=c + (255,), outline=(0, 0, 0, 255))
img = Image.alpha_composite(img, ov)
# labels
d2 = ImageDraw.Draw(img)
try: font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', int(13 * SS))
except Exception: font = ImageFont.load_default()
for f in F:
    nm = f['t'].get('name') or (f['t'].get('sport') if f['k'] == 'pitch' else None)
    if not nm or f['k'] in ('road', 'road_paved'): continue
    cx = sum(f['c'][0::2]) / (len(f['c']) // 2); cy = sum(f['c'][1::2]) / (len(f['c']) // 2)
    x, y = P(cx, cy)
    d2.text((x, y), nm, fill=(255, 255, 255, 255), font=font, anchor='mm', stroke_width=3, stroke_fill=(0, 0, 0, 255))
img = img.resize((W, H), Image.LANCZOS).convert('RGB')
# legend
counts = {}
for f in F: counts[f['k']] = counts.get(f['k'], 0) + 1
leg = Image.new('RGB', (360, H), (25, 25, 30)); dl = ImageDraw.Draw(leg)
try: lf = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 15)
except Exception: lf = ImageFont.load_default()
LABELS = [('building', 'buildings', (205, 80, 70)), ('shelter', 'covered walkways', (250, 230, 60)), ('road', 'roads (centre)', (250, 210, 60)), ('road_paved', 'road surface (measured width)', (90, 90, 100)),
          ('parking', 'parking lots', (200, 200, 210)), ('aisle', 'parking aisles', (160, 220, 255)), ('stall', 'parking stalls (derived)', (255, 255, 255)), ('sidewalk', 'sidewalks', (245, 225, 180)),
          ('sidewalk_photo', 'sidewalks (from photo)', (255, 200, 120)), ('footway', 'footpaths', (230, 200, 150)), ('crossing', 'crosswalks', (255, 255, 255)), ('steps', 'steps', (255, 120, 200)), ('pitch', 'sports pitches', (60, 240, 120)),
          ('track', 'running track', (240, 110, 80)), ('playground', 'playgrounds', (255, 140, 0)), ('bleachers', 'bleachers', (190, 120, 255)), ('pool', 'pools', (40, 170, 230)), ('pool_photo', 'backyard pools (from photo)', (60, 190, 240)),
          ('grass', 'grass', (120, 200, 90)), ('planter', 'planters / gardens', (30, 110, 40)), ('tree', 'trees (mapped)', (30, 160, 50)), ('tree_photo', 'trees (aerial photo)', (120, 255, 120)),
          ('tree_row', 'tree rows', (30, 200, 60)), ('fence', 'fences / walls', (200, 200, 200)), ('gate', 'gates', (255, 0, 255)), ('lamp', 'street lamps', (255, 240, 120)),
          ('mast', 'light masts', (255, 255, 255)), ('signal', 'traffic signals', (255, 60, 60)), ('stop', 'stop signs', (220, 0, 0)), ('crossing_pt', 'crossing points', (255, 255, 255)),
          ('manhole', 'manholes', (120, 120, 120)), ('picnic', 'picnic tables', (160, 100, 50)), ('bench', 'benches', (180, 120, 70)), ('bin', 'bins', (90, 90, 90)),
          ('flagpole', 'flagpole', (80, 160, 255)), ('place', 'named places', (0, 230, 255))]
yy = 16
dl.text((16, yy), 'Rocklin High — detail map', fill=(255, 255, 255), font=lf); yy += 30
for k, lab, c in LABELS:
    n = counts.get(k, 0)
    if not n: continue
    dl.rectangle([16, yy + 3, 34, yy + 17], fill=c); dl.text((44, yy), f'{lab}: {n}', fill=(230, 230, 230), font=lf); yy += 24
dl.text((16, H - 40), 'OSM © contributors (ODbL); NAIP (public domain)', fill=(150, 150, 150), font=lf)
full = Image.new('RGB', (W + 360, H)); full.paste(img, (0, 0)); full.paste(leg, (W, 0))
os.makedirs(DOCS, exist_ok=True)
full.save(os.path.join(DOCS, f'map-{NAME}.jpg'), quality=88)
print('features', len(F), {k: counts[k] for k in sorted(counts)})
print('stalls', len(out_stalls), 'snapped to painted stripes', snapped, '| photo sidewalks', len(photo_sw), 'pools', photo_pools, '| image', full.size)
