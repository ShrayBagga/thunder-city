"""
The next block to rebuild: outwards from Rocklin High, the closest houses with 360° photos that no block covers yet.

  <geo venv>/bin/python scripts/rocklin/next_block.py [how many=1]

Prints "<lat> <lon> <metres from the school> <houses>" per block, for walls_block.sh. Blocks already built (or being built)
are the folders in ~/RocklinData/walls with a buildings.json.
"""
import json, math, os, sys
import numpy as np
from scipy.spatial import cKDTree

HOME = os.path.expanduser('~/RocklinData'); LAT0, LON0 = 38.802, -121.2565; KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10
SCHOOL = np.array([3925, -13872.0]); R = 1050                                      # 105 m: what one block's photos cover
city = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1', 'rocklin.json')))['buildings']
C = np.array([np.array(p, float).reshape(-1, 2).mean(0) for _, _, p in city])
idx = json.load(open(f'{HOME}/mapillary/rocklin_index.json'))
pano = np.array([[(i['lon'] - LON0) * KX, -(i['lat'] - LAT0) * KY] for i in idx if i['pano']])
near = np.array([d < 250 for d in cKDTree(pano).query(C)[0]]); done = np.zeros(len(C), bool)
for n in os.listdir(f'{HOME}/walls'):
    f = f'{HOME}/walls/{n}/buildings.json'
    if os.path.exists(f): J = json.load(open(f)); c = np.array(J['centre']); done |= np.hypot(*(C - c).T) < J['half'] * 10 - 150
want = int(sys.argv[1]) if len(sys.argv) > 1 else 1; small = 0
while want:
    left = np.flatnonzero(near & ~done); a = C[left[np.hypot(*(C[left] - SCHOOL).T).argmin()]]; best = (-1e9, None)
    for dx in range(-900, 901, 150):
        for dz in range(-900, 901, 150):
            c = a + [dx, dz]; n = int((np.hypot(*(C[left] - c).T) < R).sum()) - 0.004 * np.hypot(*(c - SCHOOL))
            if n > best[0] and np.hypot(dx, dz) < R: best = (n, c)
    c = best[1]; got = left[np.hypot(*(C[left] - c).T) < R]; done[got] = True
    if len(got) < 8: small += len(got); continue                                   # scraps between blocks: left for the fixes at the end
    print(f'{LAT0 - c[1] / KY:.5f} {LON0 + c[0] / KX:.5f} {np.hypot(*(c - SCHOOL)) / 10:.0f} {len(got)}'); want -= 1
if small: print(f'# {small} houses left over between blocks', file=sys.stderr)
