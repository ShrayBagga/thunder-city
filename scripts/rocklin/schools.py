"""
School campuses for Sunset City: clusters OSM building=school footprints into campuses and writes
public/city/v1/schools.json as [{x, y, r, name}] in game units (same projection as build.py).

  python3 scripts/rocklin/schools.py
"""
import json, math, os
from collections import Counter
HERE = os.path.dirname(os.path.abspath(__file__))
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
proj = lambda lat, lon: ((lon - LON0) * KX, -(lat - LAT0) * KY)
raw = json.load(open(os.path.join(HERE, 'raw', 'buildings.json')))
els = raw['elements'] if isinstance(raw, dict) else raw
pts = []
for e in els:
    t = e.get('tags', {})
    if t.get('building') not in ('school', 'university', 'college') and t.get('amenity') not in ('school', 'college', 'university'):
        continue
    g = e.get('geometry') or []
    if not g: continue
    xs = [proj(p['lat'], p['lon']) for p in g]
    cx = sum(p[0] for p in xs) / len(xs); cy = sum(p[1] for p in xs) / len(xs)
    pts.append((cx, cy, t.get('name') or ''))
# single-link clustering at 120 m
clusters = []
for p in pts:
    hit = [c for c in clusters if any(math.hypot(p[0] - q[0], p[1] - q[1]) < 1200 for q in c)]
    merged = [p] + [q for c in hit for q in c]
    clusters = [c for c in clusters if c not in hit] + [merged]
out = []
for c in clusters:
    if len(c) < 2: continue
    cx = sum(p[0] for p in c) / len(c); cy = sum(p[1] for p in c) / len(c)
    r = max(math.hypot(p[0] - cx, p[1] - cy) for p in c) + 400
    names = Counter(p[2] for p in c if len(p[2]) > 4).most_common(1)
    out.append({'x': round(cx), 'y': round(cy), 'r': round(min(r, 3000)), 'name': names[0][0] if names else 'School', 'n': len(c)})
out.sort(key=lambda s: -s['n'])
json.dump(out, open(os.path.join(HERE, '..', '..', 'public', 'city', 'v1', 'schools.json'), 'w'))
print(len(out), [(s['name'], s['n'], s['r']) for s in out])
