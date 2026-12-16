"""
Download Mapillary 360° panoramas (CC-BY-SA) around a point, for a street scene: spread out (one per `spacing` metres
of each pass) and shared fairly across passes, so the scene gets many different viewpoints rather than one camera
standing still.

  python3 scripts/rocklin/mapillary_fetch.py <out dir> <lat> <lon> [radius m=60] [max panoramas=320] [spacing m=2]

Writes <out>/pano/<id>.jpg (the original resolution) and <out>/meta.json (id → position, compass angle, rotation,
capture time, pass, size, contributor — the contributors must be credited if the scene is shown). Token:
MAPILLARY_TOKEN in .env.local (never printed). Re-running skips panoramas already downloaded.
"""
import collections, json, math, os, sys, time, urllib.parse, urllib.request

OUT, LAT, LON = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
RAD = float(sys.argv[4]) if len(sys.argv) > 4 else 60.0
MAXN = int(sys.argv[5]) if len(sys.argv) > 5 else 320
SPACE = float(sys.argv[6]) if len(sys.argv) > 6 else 2.0
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
tok = next(l.split('=', 1)[1].strip().strip('"\'') for l in open(os.path.join(ROOT, '.env.local')) if l.startswith('MAPILLARY_TOKEN='))
M = 111000.0; K = M * math.cos(math.radians(LAT))
FIELDS = 'id,captured_at,sequence,geometry,computed_geometry,computed_altitude,computed_compass_angle,computed_rotation,width,height,creator'

def get(url):
    for attempt in range(4):
        try: return urllib.request.urlopen(urllib.request.Request(url, headers={'Authorization': f'OAuth {tok}'}), timeout=120).read()
        except Exception:
            if attempt == 3: raise
            time.sleep(3 * (attempt + 1))

# everything in the box, in quarters (the API caps each answer)
dla, dlo = RAD / M, RAD / K
found = {}
for a in range(2):
    for b in range(2):
        la, lo = LAT - dla + a * dla, LON - dlo + b * dlo
        q = urllib.parse.urlencode({'fields': FIELDS, 'bbox': f'{lo:.6f},{la:.6f},{lo + dlo:.6f},{la + dla:.6f}', 'is_pano': 'true', 'limit': 2000})
        for x in json.loads(get(f'https://graph.mapillary.com/images?{q}')).get('data', []):
            if x.get('computed_geometry'): found[x['id']] = x
near = [x for x in found.values() if math.hypot((x['computed_geometry']['coordinates'][0] - LON) * K, (x['computed_geometry']['coordinates'][1] - LAT) * M) <= RAD]
# thin each pass to one photo per SPACE metres, then deal them out round-robin across passes
passes = collections.defaultdict(list)
for x in sorted(near, key=lambda x: x['captured_at']): passes[x['sequence']].append(x)
thinned = {}
for sq, xs in passes.items():
    out, last = [], None
    for x in xs:
        lo, la = x['computed_geometry']['coordinates']
        if last is None or math.hypot((lo - last[0]) * K, (la - last[1]) * M) >= SPACE: out.append(x); last = (lo, la)
    thinned[sq] = out
pick = []
while len(pick) < MAXN and any(thinned.values()):
    for sq in sorted(thinned, key=lambda s: -len(thinned[s])):
        if thinned[sq] and len(pick) < MAXN: pick.append(thinned[sq].pop(0))
print(f'{len(near)} panoramas within {RAD:.0f} m from {len(passes)} passes; taking {len(pick)}', flush=True)

os.makedirs(os.path.join(OUT, 'pano'), exist_ok=True)
meta_path = os.path.join(OUT, 'meta.json')
meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
for n, x in enumerate(pick):
    path = os.path.join(OUT, 'pano', f"{x['id']}.jpg")
    if not os.path.exists(path):
        u = json.loads(get(f"https://graph.mapillary.com/{x['id']}?fields=thumb_original_url"))['thumb_original_url']
        data = urllib.request.urlopen(u, timeout=180).read()  # the image itself (CDN link, no token)
        open(path + '.part', 'wb').write(data); os.replace(path + '.part', path)
    meta[x['id']] = {k: x.get(k) for k in FIELDS.split(',')} | {'creator': (x.get('creator') or {}).get('username')}
    if n % 20 == 19: json.dump(meta, open(meta_path, 'w')); print(f'{n + 1}/{len(pick)}', flush=True)
json.dump(meta, open(meta_path, 'w'))
print('done;', 'contributors:', dict(collections.Counter(v['creator'] for v in meta.values())))
