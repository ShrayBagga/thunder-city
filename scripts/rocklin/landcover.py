"""
2D land-cover analysis of Rocklin, used to make judgements about the 3D scan (and to place things in it).

Rasterises, at 4 m per pixel over the whole map:
  OSM roads (by width) and a sidewalk margin, parking lots, parks / grass / gardens, sports pitches and
  tracks, playgrounds, water and pools, railways, residential and commercial land; plus the NAIP tree map.

  python3 scripts/rocklin/landcover.py

Writes public/city/v1/landcover.png (8-bit class per pixel; the header is in landcover.json),
lots.json (parking-lot polygons, for parking our own cars where the scan had real ones) stands.json
(bleacher polygons, kept as scanned by the 3D clean-up) and pitches.json (fields and courts, each put on
one plane), and prints a
summary of what the map contains.
"""
import json, math, os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
proj = lambda lat, lon: ((lon - LON0) * KX, -(lat - LAT0) * KY)

CLASSES = ['none', 'road', 'sidewalk', 'parking', 'grass', 'pitch', 'water', 'rail', 'yard', 'commercial', 'tree']
C = {n: i for i, n in enumerate(CLASSES)}
PX = 40  # game units per pixel (4 m)

w = json.load(open(os.path.join(CITY, 'rocklin.json')))
X0, Y0, X1, Y1 = w['bounds']
W, H = math.ceil((X1 - X0) / PX), math.ceil((Y1 - Y0) / PX)
img = Image.new('L', (W, H), 0)
d = ImageDraw.Draw(img)
P = lambda x, y: ((x - X0) / PX, (y - Y0) / PX)

areas = json.load(open(os.path.join(HERE, 'raw', 'areas.json')))
els = areas['elements'] if isinstance(areas, dict) else areas
def polys(match):
    for e in els:
        t = e.get('tags', {})
        if not match(t): continue
        g = e.get('geometry')
        if g and len(g) >= 3: yield e, [P(*proj(p['lat'], p['lon'])) for p in g]
        for m in e.get('members', []) or []:
            if m.get('role') == 'outer' and m.get('geometry') and len(m['geometry']) >= 3:
                yield e, [P(*proj(p['lat'], p['lon'])) for p in m['geometry']]

# painter's order: broad land use first, specific surfaces on top
LAYERS = [
    ('yard', lambda t: t.get('landuse') == 'residential'),
    ('commercial', lambda t: t.get('landuse') in ('commercial', 'retail', 'industrial')),
    ('grass', lambda t: t.get('landuse') in ('grass', 'meadow', 'greenfield', 'recreation_ground', 'flowerbed', 'forest')
        or t.get('leisure') in ('park', 'garden', 'golf_course', 'dog_park')),
    ('pitch', lambda t: t.get('leisure') in ('pitch', 'track', 'playground', 'sports_centre', 'pitch_area')),
    ('parking', lambda t: t.get('amenity') == 'parking'),
    ('water', lambda t: t.get('leisure') == 'swimming_pool' or t.get('natural') == 'water'),
]
lots = []
for name, match in LAYERS:
    for e, poly in polys(match):
        d.polygon(poly, fill=C[name])
        if name == 'parking':
            pts = [(p[0] * PX + X0, p[1] * PX + Y0) for p in poly]
            lots.append({'id': e['id'], 'pts': [round(v) for xy in pts for v in xy]})
for r in w['water']:
    d.polygon([P(r[i], r[i + 1]) for i in range(0, len(r), 2)], fill=C['water'])
# trees (NAIP canopy) under the paved surfaces, so roads win where crowns overhang
T = w['trees']
for i in range(0, len(T), 3):
    r = (T[i + 2] % 1000) / PX
    x, y = P(T[i], T[i + 1])
    if img.getpixel((min(W - 1, max(0, int(x))), min(H - 1, max(0, int(y))))) in (C['yard'], C['grass'], C['none'], C['commercial']):
        d.ellipse([x - r, y - r, x + r, y + r], fill=C['tree'])
for r in w['rails']:
    d.line([P(r[i], r[i + 1]) for i in range(0, len(r), 2)], fill=C['rail'], width=max(1, round(50 / PX)))
# roads at their measured widths (roadwidth.py, from the aerial photos): sidewalk band first, then the road
RW = json.load(open(os.path.join(CITY, 'roadwidth.json')))
def shifted(pts, shift):
    out = []
    n = len(pts) // 3
    for i in range(n):
        a = max(0, i - 1); b = min(n - 1, i + 1)
        dx = pts[b * 3] - pts[a * 3]; dy = pts[b * 3 + 1] - pts[a * 3 + 1]; L = math.hypot(dx, dy) or 1
        out.append(P(pts[i * 3] - dy / L * shift, pts[i * 3 + 1] + dx / L * shift))
    return out
for ei, e in enumerate(w['edges']):
    cls, pts = e[2], e[8]
    if cls < 2 or cls > 6: continue  # sidewalks only along town streets (not freeways or ramps)
    hl, hr = RW[ei]
    d.line(shifted(pts, (hl - hr) / 2), fill=C['sidewalk'], width=max(1, round((hl + hr + 90) / PX)))
for ei, e in enumerate(w['edges']):
    pts = e[8]
    hl, hr = RW[ei]
    d.line(shifted(pts, (hl - hr) / 2), fill=C['road'], width=max(1, round((hl + hr) / PX)))

img.save(os.path.join(CITY, 'landcover2.png'), optimize=True)  # new name: v1 files are cached as immutable
json.dump({'x0': X0, 'y0': Y0, 'px': PX, 'w': W, 'h': H, 'classes': CLASSES}, open(os.path.join(CITY, 'landcover2.json'), 'w'))
json.dump(lots, open(os.path.join(CITY, 'lots.json'), 'w'), separators=(',', ':'))
# stadium seating (leisure=bleachers): real structures the scan has but the building list doesn't, so the 3D
# clean-up keeps them as scanned instead of flattening them as clutter
stands = [[round(v) for xy in [(p[0] * PX + X0, p[1] * PX + Y0) for p in poly] for v in xy]
          for _, poly in polys(lambda t: t.get('leisure') == 'bleachers')]
json.dump(stands, open(os.path.join(CITY, 'stands.json'), 'w'), separators=(',', ':'))
# sports fields, tracks, courts and playgrounds: each is built flat, so the 3D clean-up puts each on one plane
pitches = [[round(v) for xy in [(p[0] * PX + X0, p[1] * PX + Y0) for p in poly] for v in xy]
           for _, poly in polys(lambda t: t.get('leisure') in ('pitch', 'track', 'playground'))]
json.dump(pitches, open(os.path.join(CITY, 'pitches.json'), 'w'), separators=(',', ':'))

hist = img.histogram()
tot = W * H
print('landcover', W, 'x', H, 'px (4 m)', os.path.getsize(os.path.join(CITY, 'landcover2.png')) // 1024, 'KB')
for i, n in enumerate(CLASSES):
    print(f'  {n:11s} {hist[i] * 16 / 1e6:7.2f} km²  {100 * hist[i] / tot:5.1f}%')
print('pitches', len(pitches), 'stands', len(stands), 'parking lots', len(lots), 'lots.json', os.path.getsize(os.path.join(CITY, 'lots.json')) // 1024, 'KB')
