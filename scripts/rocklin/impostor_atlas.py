"""Pack impostor.py's frames into the game's atlases: public/city/v1/trees/<name>-{color,normal}.webp + <name>.json.
Transparent pixels get their nearest leaf's colour/normal (no dark fringes once mip-mapped).

  python3 scripts/rocklin/impostor_atlas.py <raw prefix> <name>

A prefix ending in _hi (impostor.py with PX=512) makes only the sharper colours, <name>-color2.webp; light mode keeps the small ones.
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage
src, name = sys.argv[1], sys.argv[2]
meta = json.load(open(src + '.json'))
Y, Pn, PX = meta['yaw'], len(meta['pitches']), meta['px']
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1', 'trees')
os.makedirs(OUT, exist_ok=True)
HI = src.endswith('_hi')
for mode in ('color',) if HI else ('color', 'normal'):
    atlas = np.zeros((Pn * PX, Y * PX, 4), np.uint8)
    for p in range(Pn):
        for y in range(Y):
            im = np.array(Image.open(f'{src}-tmp/{mode}_{p}_{y}.png').convert('RGBA'))
            a = im[..., 3] >= 128
            if a.any():  # bleed colours outward
                _, (ii, jj) = ndimage.distance_transform_edt(~a, return_indices=True)
                rgb = im[..., :3][ii, jj]
            else:
                rgb = im[..., :3]
            fr = np.dstack([rgb, np.where(a, 255, 0).astype(np.uint8)])
            atlas[p * PX:(p + 1) * PX, y * PX:(y + 1) * PX] = fr
    if mode == 'color':
        Image.fromarray(atlas, 'RGBA').save(os.path.join(OUT, f'{name}-color{2 if HI else ""}.webp'), 'WEBP', quality=80 if HI else 88, method=6)
    else:
        Image.fromarray(atlas[..., :3], 'RGB').save(os.path.join(OUT, f'{name}-normal.webp'), 'WEBP', quality=92, method=6)
if not HI: json.dump(meta, open(os.path.join(OUT, f'{name}.json'), 'w'))
print(name, 'ok', os.path.getsize(os.path.join(OUT, f'{name}-color{2 if HI else ""}.webp')) // 1024, 'KB')
