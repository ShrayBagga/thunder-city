"""
Bakes USDA NAIP aerial photos (public domain, via USGS The National Map) into
960 m chunks for Sunset City: public/city/v1/aerial/{i}_{j}.webp

  python3 scripts/rocklin/aerial.py
"""
import io, json, math, os, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageEnhance, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'public', 'city', 'v1', 'aerial')
os.makedirs(OUT, exist_ok=True)
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
meta = json.load(open(os.path.join(HERE, '..', '..', 'public', 'city', 'v1', 'rocklin.json')))
X0, Y0, X1, Y1 = meta['bounds']
CH = 9600  # 960 m
PX = 2048
NI, NJ = math.ceil((X1 - X0) / CH), math.ceil((Y1 - Y0) / CH)
URL = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'


def job(ij):
    i, j = ij
    path = os.path.join(OUT, f'{i}_{j}.webp')
    if os.path.exists(path):
        return 'skip'
    x0, y0 = X0 + i * CH, Y0 + j * CH
    x1, y1 = x0 + CH, y0 + CH
    w, e = x0 / KX + LON0, x1 / KX + LON0
    n, s = -y0 / KY + LAT0, -y1 / KY + LAT0
    # Pixel aspect must match the degree aspect, or the server silently widens the bbox.
    ph = round(PX * (n - s) / (e - w))
    q = f'{URL}?bbox={w},{s},{e},{n}&bboxSR=4326&imageSR=4326&size={PX},{ph}&format=jpg&compressionQuality=90&f=image'
    for attempt in range(4):
        try:
            req = urllib.request.Request(q, headers={'User-Agent': 'sunset-city-mapgen/1.0'})
            data = urllib.request.urlopen(req, timeout=120).read()
            im = Image.open(io.BytesIO(data)).convert('RGB')
            break
        except Exception as ex:  # noqa
            time.sleep(5 * (attempt + 1))
    else:
        return 'fail'
    # NAIP comes out hazy: restore contrast and colour.
    im = ImageOps.autocontrast(im, cutoff=0.6)
    im = ImageEnhance.Color(im).enhance(1.25)
    im = ImageEnhance.Contrast(im).enhance(1.08)
    im.save(path, 'WEBP', quality=58, method=5)
    return os.path.getsize(path)


jobs = [(i, j) for j in range(NJ) for i in range(NI)]
done = 0
with ThreadPoolExecutor(6) as ex:
    for r in ex.map(job, jobs):
        done += 1
        if done % 10 == 0:
            print(done, '/', len(jobs), r, flush=True)
json.dump({'chunk': CH, 'px': PX, 'ni': NI, 'nj': NJ, 'x0': X0, 'y0': Y0,
           'attribution': 'Aerial imagery: USDA NAIP via USGS The National Map (public domain)'},
          open(os.path.join(OUT, 'index.json'), 'w'))
print('done', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB')
