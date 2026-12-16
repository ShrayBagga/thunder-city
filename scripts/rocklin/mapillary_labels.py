"""
What Mapillary recognised in each downloaded photo (its own segmentation, free through the API): cars, trees, people,
bins, poles, lawn, road … drawn as a label picture per panorama. Same licence as the photos (CC-BY-SA).

  <geo venv>/bin/python scripts/rocklin/mapillary_labels.py <pilot dir>

Writes <pilot dir>/labels/<photo>.png (2048 × 1024, values: LABELS) and <photo>.json: each vehicle's outline (0–1 across
and down the panorama). Re-running skips photos already done. MAPILLARY_TOKEN in .env.local (never printed).
"""
import base64, json, os, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw

# drawn in this order: later ones cover earlier ones
LABELS = {'ground': 1, 'building': 2, 'sky': 3, 'tree': 4, 'pole': 5, 'thing': 6, 'person': 7, 'vehicle': 8, 'rig': 9}
W, H = 2048, 1024


def kind(v):
    if v.startswith('void--ego') or v == 'void--car-mount': return 'rig'
    if v.startswith('human'): return 'person'
    if v.startswith('object--vehicle'): return 'vehicle'
    if v in ('object--support--pole', 'object--support--utility-pole', 'object--street-light') or v.startswith('object--traffic'): return 'pole'
    if v.startswith('object') or v.startswith('animal'): return 'thing'
    if v == 'nature--vegetation': return 'tree'
    if v == 'nature--sky': return 'sky'
    if v.startswith(('construction--flat', 'nature--terrain', 'marking', 'void--ground')) or 'curb' in v: return 'ground'
    if v.startswith('construction--structure--building'): return 'building'


def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 127) << s; s += 7
        if c < 128: return r, i
def fields(b):
    i = 0
    while i < len(b):
        k, i = varint(b, i); f, t = k >> 3, k & 7
        if t == 0: v, i = varint(b, i)
        elif t == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
        else: n = 4 if t == 5 else 8; v = b[i:i + n]; i += n
        yield f, v
def rings(geom):
    """The outlines in a detection (a tiny vector tile): [[(x, y) …] …], 0–1 from the photo's top left."""
    out = []
    for f, layer in fields(base64.b64decode(geom)):
        if f != 3: continue
        L = list(fields(layer)); ext = next((v for f, v in L if f == 5), 4096)
        for f, feat in L:
            if f != 2: continue
            g = next((v for f, v in fields(feat) if f == 4), b''); i = x = y = 0; ring = []
            while i < len(g):
                c, i = varint(g, i); op, n = c & 7, c >> 3
                if op == 7: out.append(ring); ring = []; continue
                for _ in range(n):
                    dx, i = varint(g, i); dy, i = varint(g, i); x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1)
                    if op == 1 and ring: out.append(ring); ring = []
                    ring.append((x / ext, y / ext))
            if len(ring) > 2: out.append(ring)
    return [r for r in out if len(r) > 2]


if __name__ == '__main__':
    D = sys.argv[1]; OUT = os.path.join(D, 'labels'); os.makedirs(OUT, exist_ok=True)
    ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
    tok = next(l.split('=', 1)[1].strip().strip('"\'') for l in open(os.path.join(ROOT, '.env.local')) if l.startswith('MAPILLARY_TOKEN='))

    def job(pid):
        if os.path.exists(os.path.join(OUT, f'{pid}.json')): return 'had'
        for a in range(5):
            try:
                d = json.load(urllib.request.urlopen(urllib.request.Request(f'https://graph.mapillary.com/{pid}/detections?fields=value,geometry&limit=2000', headers={'Authorization': 'OAuth ' + tok}), timeout=90))['data']; break
            except Exception: time.sleep(2 ** a)
        else: return 'failed'
        if not d: return 'none'
        im = Image.new('L', (W, H)); dr = ImageDraw.Draw(im); cars = []
        items = sorted(((LABELS[k], x) for x in d if (k := kind(x['value']))), key=lambda t: t[0])
        for lab, x in items:
            R = rings(x['geometry'])
            for r in R: dr.polygon([(a * W, b * H) for a, b in r], fill=lab)
            if lab == LABELS['vehicle'] and R: cars.append({'k': x['value'].split('--')[-1], 'r': [[round(v, 4) for v in p] for p in max(R, key=len)]})
        im.save(os.path.join(OUT, f'{pid}.png')); json.dump(cars, open(os.path.join(OUT, f'{pid}.json'), 'w')); return 'ok'

    ids = [f[:-4] for f in sorted(os.listdir(os.path.join(D, 'pano'))) if f.endswith('.jpg')]
    with ThreadPoolExecutor(6) as ex: res = list(ex.map(job, ids))
    print(f'labels for {len(ids)} photos:', {r: res.count(r) for r in set(res)})
