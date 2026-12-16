"""
Walls, by hand — garage doors whose picture was spoilt where a parked car was rubbed out of the street photo: draws the
door again from the panels of a clean door of the same house. Run it after walls_publish.py; changed pictures get new
file names, as they are cached for a year.

  python3 scripts/rocklin/walls_touchup.py [--look out.png]
"""
import json, os, sys
import numpy as np
from PIL import Image

PUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public')
# In pixels of the wall's own picture, the right way up. door: what to draw again. panels: one column of a clean door (its
# rows span the same part of the door's height). arches: one window of the row along its top. shade: clean paint of the
# door to draw, for its colour. n: columns across.
DOORS = [dict(block='rhs01', wall=117, door=(398, 115, 495, 185), panels=(610, 116, 632, 178), arches=(542, 99, 564, 115), top=(398, 99, 495, 115), shade=(399, 122, 404, 170), n=4)]


def draw(im, o):
    """The wall's picture with the door drawn again."""
    A = np.asarray(im).astype(float)
    x0, y0, x1, y1 = o['door']; w, h = x1 - x0, y1 - y0
    cut = lambda b: A[b[1]:b[3], b[0]:b[2]]
    size = lambda a, w, h: np.asarray(Image.fromarray(a.clip(0, 255).astype(np.uint8)).resize((w, h), Image.LANCZOS)).astype(float)
    xs = np.linspace(0, w, o['n'] + 1).round().astype(int)
    row = lambda b, h: np.concatenate([size(cut(b), xs[i + 1] - xs[i], h) for i in range(o['n'])], 1)
    panels = row(o['panels'], h); light = panels.mean(2, keepdims=True); paint = np.median(cut(o['shade']).reshape(-1, 3), 0)
    grain = np.random.default_rng(1).normal(0, 1.6, (h, w, 1))
    A[y0:y1, x0:x1] = paint * (1 + 0.8 * (light / np.median(light) - 1)) * np.linspace(1.03, 0.94, h)[:, None, None] + grain
    X0, Y0, X1, Y1 = o['top']; arches = row(o['arches'], Y1 - Y0); bright = np.median(arches[:, :, :].reshape(-1, 3), 0)
    A[Y0:Y1, X0:X1] = arches * (0.5 + 0.5 * paint / bright)
    return Image.fromarray(A.clip(0, 255).astype(np.uint8))


index = os.path.join(PUB, 'walls', 'index.json'); refs = json.load(open(index))
for o in DOORS:
    ref = next(r for r in refs if os.path.basename(r['url']).split('.')[0].rstrip('b') == o['block'])
    path = os.path.join(PUB, 'city', 'v1', 'walls', ref['url']); folder = os.path.dirname(path); D = json.load(open(path)); W = D['walls'][o['wall']]
    if path.endswith('b.json'): print(o['block'], 'is done already'); continue
    full, (u0, v0, u1, v1) = None, W['uv']
    old = [path]
    for kind in ('pages', 'lite'):
        name = D[kind][W['p']]; page = Image.open(os.path.join(folder, name)); S = page.width # (with its see-through parts: over the roofline)
        box = [round(v) for v in (u0 * S, (1 - v1) * S, u1 * S, (1 - v0) * S)]
        if full is None: full = draw(page.crop(box).convert('RGB'), o)
        # only the door goes back: the rest of the picture stays as it was
        k = (box[2] - box[0]) / full.width; x0, _, x1, y1 = o['door']; y0 = o['top'][1]
        door = full.crop((x0, y0, x1, y1)).resize((round((x1 - x0) * k), round((y1 - y0) * k)), Image.LANCZOS)
        page.paste(door.convert(page.mode), (box[0] + round(x0 * k), box[1] + round(y0 * k)))
        if '--look' in sys.argv:
            if kind == 'pages': page.crop(box).resize((full.width * 2, full.height * 2), Image.LANCZOS).save(sys.argv[sys.argv.index('--look') + 1])
            continue
        new = name.replace('.webp', 'b.webp'); page.save(os.path.join(folder, new), quality=88, method=6); old.append(os.path.join(folder, name)); D[kind][W['p']] = new
    if '--look' in sys.argv: continue
    json.dump(D, open(path.replace('.json', 'b.json'), 'w'), separators=(',', ':'))
    ref['url'] = ref['url'].replace('.json', 'b.json')
    for f in old: os.remove(f)
    print(o['block'], 'wall', o['wall'], 'drawn again')
if '--look' not in sys.argv: json.dump(refs, open(index, 'w'), separators=(',', ':'))
