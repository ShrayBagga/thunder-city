"""
Sharp road surfaces (road_texture.py) for a whole street scene, in 25.6 m tiles along the photos' path — only tiles
within 15 m of a photo (farther ground was only ever seen at a glancing angle).

  python scripts/rocklin/road_tiles.py <pilot dir> <set, e.g. hd> <name prefix> [tile m=25.6] [cm per pixel=2]

Prints the tiles' .json names for the scene's "roads" list in index.json.
"""
import json, math, os, subprocess, sys
import numpy as np

D, SET, PRE = sys.argv[1], sys.argv[2], sys.argv[3]
TILE = float(sys.argv[4]) * 10 if len(sys.argv) > 4 else 256.0
CM = sys.argv[5] if len(sys.argv) > 5 else '2'
ALIGN = f'{D}/align_game.json' if os.path.exists(f'{D}/align_game.json') else f'{D}/align.json'
A = np.array(json.load(open(ALIGN))['matrix']).reshape(4, 4).T
cams = []
for a in [l.split() for l in open(f'{D}/{SET}/sparse/0/images.txt') if not l.startswith('#')][0::2]:
    if len(a) < 10: continue
    w, x, y, z = map(float, a[1:5]); t = np.array(list(map(float, a[5:8])))
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    cams.append((A[:3, :3] @ (-R.T @ t) + A[:3, 3])[[0, 2]])
cams = np.array(cams)
x0 = math.floor((cams[:, 0].min() - 150) / TILE) * TILE; z0 = math.floor((cams[:, 1].min() - 150) / TILE) * TILE
x1 = math.ceil((cams[:, 0].max() + 150) / TILE) * TILE; z1 = math.ceil((cams[:, 1].max() + 150) / TILE) * TILE
names = []
for zt in np.arange(z0, z1, TILE):
    for xt in np.arange(x0, x1, TILE):
        dx = np.maximum(0, np.maximum(xt - cams[:, 0], cams[:, 0] - (xt + TILE))); dz = np.maximum(0, np.maximum(zt - cams[:, 1], cams[:, 1] - (zt + TILE)))
        if np.hypot(dx, dz).min() > 150: continue
        name = f'{PRE}_{int(xt)}_{int(zt)}'
        r = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), 'road_texture.py'), D, SET, name,
                            str(xt), str(zt), str(xt + TILE), str(zt + TILE), CM], capture_output=True, text=True)
        last = (r.stdout.strip().splitlines() or ['?'])[-1]
        print(name, 'ok' if r.returncode == 0 else 'FAILED', last if r.returncode == 0 else r.stderr[-400:], flush=True)
        if r.returncode == 0: names.append(f'{name}.json')
print('ROADS', json.dumps(names))
