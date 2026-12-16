"""
Every Mapillary photo (CC-BY-SA) over the Thunder City map — 360° and ordinary — as one index: id, position,
compass angle, time, pass, panorama or not, size, contributor. A box with more than the API returns in one answer
(2000) is split in four, recursively, so nothing is cut off.

  python3 scripts/rocklin/imagery_index.py [out=~/RocklinData/mapillary/rocklin_index.json]

Token: MAPILLARY_TOKEN in .env.local (never printed).
"""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/RocklinData/mapillary/rocklin_index.json')
tok = next(l.split('=', 1)[1].strip().strip('"\'') for l in open(os.path.join(ROOT, '.env.local')) if l.startswith('MAPILLARY_TOKEN='))
LAT0, LON0, DLON, DLAT = 38.802, -121.2565, 0.0612, 0.0398   # the game map (rocklin.ts)
FIELDS = 'id,captured_at,is_pano,sequence,computed_geometry,computed_compass_angle,width,height,creator,camera_type'

def get(lo0, la0, lo1, la1):
    q = urllib.parse.urlencode({'fields': FIELDS, 'bbox': f'{lo0:.6f},{la0:.6f},{lo1:.6f},{la1:.6f}', 'limit': 2000})
    for attempt in range(4):
        try:
            req = urllib.request.Request(f'https://graph.mapillary.com/images?{q}', headers={'Authorization': f'OAuth {tok}'})
            return json.load(urllib.request.urlopen(req, timeout=60)).get('data', [])
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None  # still failing (too dense to answer in time): caller splits

found, boxes, done, split = {}, [(LON0 - DLON, LAT0 - DLAT, LON0 + DLON, LAT0 + DLAT)], 0, 0
# start from a 12 × 8 grid so the first answers come back quickly
gx, gy = 12, 8
boxes = [(LON0 - DLON + 2 * DLON * i / gx, LAT0 - DLAT + 2 * DLAT * j / gy, LON0 - DLON + 2 * DLON * (i + 1) / gx, LAT0 - DLAT + 2 * DLAT * (j + 1) / gy) for i in range(gx) for j in range(gy)]
with ThreadPoolExecutor(6) as ex:
    while boxes:
        res = list(ex.map(lambda b: (b, get(*b)), boxes))
        boxes = []
        for b, d in res:
            if d is None or len(d) >= 2000:          # cut off or timed out: split in four
                lo0, la0, lo1, la1 = b; lm, am = (lo0 + lo1) / 2, (la0 + la1) / 2
                if lo1 - lo0 < 0.0004: print('  too dense even at 40 m, partial:', b, flush=True)
                else: boxes += [(lo0, la0, lm, am), (lm, la0, lo1, am), (lo0, am, lm, la1), (lm, am, lo1, la1)]; split += 1
            if d:
                for x in d: found[x['id']] = x
            done += 1
        print(f'{done} boxes asked, {split} split, {len(found)} photos so far; {len(boxes)} boxes to go', flush=True)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
rows = []
for x in found.values():
    g = x.get('computed_geometry')
    if not g: continue
    rows.append({'id': x['id'], 'lon': g['coordinates'][0], 'lat': g['coordinates'][1], 'pano': bool(x.get('is_pano')),
                 't': x.get('captured_at'), 'seq': x.get('sequence'), 'heading': x.get('computed_compass_angle'),
                 'w': x.get('width'), 'h': x.get('height'), 'by': (x.get('creator') or {}).get('username'), 'cam': x.get('camera_type')})
json.dump(rows, open(OUT, 'w'))
pan = sum(r['pano'] for r in rows)
print(f'DONE {len(rows)} photos ({pan} 360°, {len(rows) - pan} ordinary), {len({r["seq"] for r in rows})} passes, '
      f'{len({r["by"] for r in rows})} contributors -> {OUT}')
