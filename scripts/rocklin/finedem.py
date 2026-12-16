"""
Fine ground heights for school campuses, from USGS 3DEP lidar (public domain, 1 m source, exported at 2 m).

The town-wide terrain (build.py) is ~16 m per cell: it smears a school's terraced fields, courts, stadium
and the banks between them into gentle hills, so anything snapped onto it (courts, fields, lots, paths)
came out tilted and warped. These patches are the real bare-earth surface under each campus.

  python3 scripts/rocklin/finedem.py [--offset METRES]

Also neighbourhoods built (and regraded) after the town terrain's source data, where that terrain sits metres
off the real streets and the scan clean-up would push the roads down onto it: AREAS below, each with its own datum
offset (measured the same way, against the unedited scan on the road).

Writes public/city/v1/finedem2.bin (int16 heights, game units = 0.1 m, patches back to back) and
finedem2.json (one {x0, y0, cx, cy, nx, ny, at} per patch: corner, cell size in game units, size, offset
into the int16 array). (finedem.* was the campus-only first version; /city/v1 is cached for a year, so new names.)
The patch grid is regular in lat/lon, which is linear in the game's local projection, so it lands
exactly on the game's x/y grid. --offset lines the lidar's datum up with the photo tiles (measured in the
browser against the unedited scan on open pavement; see BUDGET.md).
"""
import json, math, os, sys, urllib.request, io
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
RAW = os.path.join(HERE, 'raw', 'finedem')
LAT0, LON0 = 38.802, -121.2565
KX = 111320 * math.cos(math.radians(LAT0)) * 10
KY = 110574 * 10
CELL = 20  # game units (2 m)
OFFSET = float(sys.argv[sys.argv.index('--offset') + 1]) if '--offset' in sys.argv else 0.0

schools = json.load(open(os.path.join(CITY, 'schools.json')))
# campuses outside every area below; add indices here (~250 KB each). Rocklin High is inside 'ring1'
WANT = []
# (name, centre x, centre y, half-size in game units, datum offset in metres or None for --offset)
AREAS = [
    # the first ring of rebuilt blocks: 0.5 mile around Rocklin High, and 150 m more (same datum as the campus survey)
    ('ring1', 3925, -13872, 9600, 0.657),
    # NW Rocklin houses with rebuilt walls (walls1): the 16 m terrain is ~4 m under these streets; lidar + 0.2 m
    # matched the unedited scan at six road points to ±0.1 m
    ('walls1', -27600, -29300, 3500, 0.2),
]
os.makedirs(RAW, exist_ok=True)
meta, chunks, at = [], [], 0
boxes = [(schools[si]['name'], schools[si]['x'], schools[si]['y'], min(4000, schools[si]['r'] + 500), None, f'{si}') for si in WANT]
boxes += [(n, x, y, h, o, n) for n, x, y, h, o in AREAS]
for name, bx, by, half, off, key in boxes:
    s = {'x': bx, 'y': by}
    # pixels come back square in degrees (the server widens the box to match), so ask for that shape:
    # ~2 m across, ~2.55 m north-south
    nx = int(round(2 * half / CELL)); ny = int(round(nx * KX / KY))
    x0, y0 = s['x'] - half, s['y'] - half
    lon0, lon1 = LON0 + x0 / KX, LON0 + (x0 + 2 * half) / KX
    lat1, lat0 = LAT0 - y0 / KY, LAT0 - (y0 + 2 * half) / KY
    cache = os.path.join(RAW, f'{key}_{nx}x{ny}.tif')
    if not os.path.exists(cache):
        url = ('https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
               f'?bbox={lon0:.7f},{lat0:.7f},{lon1:.7f},{lat1:.7f}&bboxSR=4326&imageSR=4326&size={nx},{ny}'
               '&format=tiff&pixelType=F32&noDataInterpretation=esriNoDataMatchAny&interpolation=RSP_BilinearInterpolation&f=image')
        data = urllib.request.urlopen(url, timeout=120).read()
        open(cache, 'wb').write(data)
    im = Image.open(cache)
    a = np.asarray(im, dtype=np.float32)
    assert a.shape == (ny, nx) and np.isfinite(a).all() and a.min() > 0, (a.shape, a.min())
    # the real georeferencing, from the GeoTIFF itself (never trust the requested box)
    sx, sy = im.tag_v2[33550][:2]
    tlon, tlat = im.tag_v2[33922][3:5]  # top-left corner of the top-left pixel
    gx0, gy0 = (tlon - LON0) * KX, -(tlat - LAT0) * KY
    h = np.round((a + (OFFSET if off is None else off)) * 10).astype(np.int16)  # row 0 = north = smallest y, like the game grid
    meta.append({'name': name, 'x0': round(gx0, 2), 'y0': round(gy0, 2), 'cx': round(sx * KX, 4), 'cy': round(sy * KY, 4), 'nx': nx, 'ny': ny, 'at': at})
    chunks.append(h.ravel())
    at += h.size
    print(f'{name}: {nx}x{ny} @ {sx * KX / 10:.2f} x {sy * KY / 10:.2f} m, {a.min():.1f}–{a.max():.1f} m, corner {gx0:.0f},{gy0:.0f} (asked {x0},{y0})')
np.concatenate(chunks).astype('<i2').tofile(os.path.join(CITY, 'finedem2.bin'))
json.dump({'offset_m': OFFSET, 'patches': meta}, open(os.path.join(CITY, 'finedem2.json'), 'w'))
print('finedem2.bin', os.path.getsize(os.path.join(CITY, 'finedem2.bin')) // 1024, 'KB')
