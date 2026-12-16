"""
A lighter street scene for weak computers (Chromebooks): keep the N points that matter most — opacity times the area
each covers — and drop the faint specks. Writes a .ply in the same format, for splat_to_game.mjs.

  python scripts/rocklin/splat_prune.py <in.ply> <out.ply> [keep=250000] [size weight=0.5] [max distance, scene units]

size weight: how much bigger points are favoured (score = opacity × area^(weight/2)); lower keeps more fine detail.
max distance: drop points farther than this from the scene's middle (stray floaters).
"""
import sys
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
N = int(sys.argv[3]) if len(sys.argv) > 3 else 250000
WT = float(sys.argv[4]) if len(sys.argv) > 4 else 0.5
FAR = float(sys.argv[5]) if len(sys.argv) > 5 else None
with open(src, 'rb') as fh:
    hdr = b''
    while not hdr.endswith(b'end_header\n'): hdr += fh.readline()
    props = [l.split()[-1].decode() for l in hdr.split(b'\n') if l.startswith(b'property')]
    n = int([l for l in hdr.split(b'\n') if l.startswith(b'element vertex')][0].split()[-1])
    a = np.frombuffer(fh.read(n * 4 * len(props)), np.float32).reshape(n, len(props))
opa = 1 / (1 + np.exp(-a[:, props.index('opacity')]))
sc = np.exp(a[:, [props.index(f'scale_{k}') for k in range(3)]])
area = np.sort(sc, 1)[:, 1:].prod(1)               # the two largest axes: what it covers on screen
score = opa * area ** (WT / 2)
if FAR:
    xyz = a[:, [props.index(k) for k in 'xyz']]
    score[np.linalg.norm(xyz - np.median(xyz, 0), axis=1) > FAR] = -1
keep = np.argsort(-score)[:N]
keep = keep[score[keep] >= 0]
keep.sort()
out = a[keep]
hdr2 = hdr.replace(f'element vertex {n}'.encode(), f'element vertex {len(out)}'.encode())
with open(dst, 'wb') as fh: fh.write(hdr2); fh.write(out.astype(np.float32).tobytes())
print(f'{len(out)} of {n} points kept ({len(out) / n * 100:.0f}%)')
