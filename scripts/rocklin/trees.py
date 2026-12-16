"""
Finds real tree canopies in the NAIP aerial chunks and writes them into
public/city/v1/rocklin.json as trees (x, y, kind*1000 + radius).

  python3 scripts/rocklin/trees.py
"""
import json, math, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
CITY = os.path.join(HERE, '..', '..', 'public', 'city', 'v1')
idx = json.load(open(os.path.join(CITY, 'aerial', 'index.json')))
world = json.load(open(os.path.join(CITY, 'rocklin.json')))
CH, NI, NJ, X0, Y0 = idx['chunk'], idx['ni'], idx['nj'], idx['x0'], idx['y0']
RES = 384  # 2.5 m per pixel for detection
PXU = CH / RES  # units per pixel

trees = []
for j in range(NJ):
    for i in range(NI):
        path = os.path.join(CITY, 'aerial', f'{i}_{j}.webp')
        if not os.path.exists(path):
            continue
        im = np.asarray(Image.open(path).convert('RGB').resize((RES, RES), Image.BILINEAR)).astype(np.float32)
        r, g, b = im[..., 0], im[..., 1], im[..., 2]
        v = (r + g + b) / 3
        # Canopy: darker, green-leaning, textured. Lawns are brighter; roofs/roads aren't green.
        exg = 2 * g - r - b
        mask = (exg > 4) & (v < 115) & (v > 18) & (g >= r * 0.95)
        # Block out roads and buildings for this chunk.
        occ = Image.new('L', (RES, RES), 0)
        od = ImageDraw.Draw(occ)
        x0, y0 = X0 + i * CH, Y0 + j * CH
        to = lambda x, y: ((x - x0) / PXU, (y - y0) / PXU)
        for e in world['edges']:
            p = e[8]
            pts = [to(p[k], p[k + 1]) for k in range(0, len(p), 3)]
            if all(not (-20 < a < RES + 20 and -20 < c < RES + 20) for a, c in pts):
                continue
            od.line(pts, fill=255, width=max(1, int(e[5] / PXU)))
        for bk, bz, p in world['buildings']:
            pts = [to(p[k], p[k + 1]) for k in range(0, len(p), 2)]
            if all(not (-5 < a < RES + 5 and -5 < c < RES + 5) for a, c in pts):
                continue
            od.polygon(pts, fill=255)
        mask &= np.asarray(occ) == 0
        mask = ndimage.binary_opening(mask, iterations=1)
        dist = ndimage.distance_transform_edt(mask)
        peaks = (dist == ndimage.maximum_filter(dist, size=5)) & (dist >= 1.4)
        ys, xs = np.nonzero(peaks)
        for py, px in zip(ys, xs):
            rad = min(900, int(dist[py, px] * PXU * 1.1 + 25))
            # dark, blue-ish greens on hillsides read as conifers occasionally
            kind = 1 if (b[py, px] > r[py, px] * 1.05 and v[py, px] < 60) else 0
            trees.append((round(x0 + (px + 0.5) * PXU), round(y0 + (py + 0.5) * PXU), kind * 1000 + rad))
print('trees found:', len(trees))
world['trees'] = [v for t in trees for v in t]
json.dump(world, open(os.path.join(CITY, 'rocklin.json'), 'w'), separators=(',', ':'))
