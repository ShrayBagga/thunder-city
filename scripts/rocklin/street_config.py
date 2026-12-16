"""
The settings file for a street in the street viewer (src/pages/StreetViewerPage.tsx): how to turn the trained scene
(COLMAP frame) into metres with y up, where to start (eye height over the road, looking down the street), and who
took the photos.

  python scripts/rocklin/street_config.py <pilot dir> <set, e.g. hd> <id> <scene .spz> [light .spz] [title] [place]

Up comes from the level views (their cameras' down axis); scale and heading from the panoramas' GPS positions
(a 2D similarity fit); the ground from the scene's points under the start. Writes public/streets/<id>.json.
"""
import collections, json, math, os, sys
import numpy as np

D, SET, ID, SPZ = sys.argv[1:5]
LITE = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] != '-' else None
TITLE = sys.argv[6] if len(sys.argv) > 6 else 'Street'
PLACE = sys.argv[7] if len(sys.argv) > 7 else ''
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
meta = json.load(open(f'{D}/meta.json'))
def qrot(w, x, y, z):
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
C, downs = collections.defaultdict(list), []
for a in [l.split() for l in open(f'{D}/{SET}/sparse/0/images.txt') if not l.startswith('#')][0::2]:
    if len(a) < 10: continue
    R = qrot(*map(float, a[1:5])); t = np.array(list(map(float, a[5:8])))
    pid, k = a[9][:-4].rsplit('_', 1)
    C[pid].append(-R.T @ t)
    if int(k) < 8: downs.append(R.T @ np.array([0, 1.0, 0]))   # level views: camera y (down) in the world
up = -np.mean(downs, 0); up /= np.linalg.norm(up)
# R1: world → y up
y = up; x = np.cross([0, 0, 1.0], y); x /= np.linalg.norm(x); z = np.cross(x, y)
R1 = np.stack([x, y, z])
pids = [p for p in C if p in meta]
P = np.array([R1 @ np.mean(C[p], 0) for p in pids])
lat0 = np.mean([meta[p]['computed_geometry']['coordinates'][1] for p in pids]); lon0 = np.mean([meta[p]['computed_geometry']['coordinates'][0] for p in pids])
M = 111000.0; K = M * math.cos(math.radians(lat0))
G = np.array([[(meta[p]['computed_geometry']['coordinates'][0] - lon0) * K, -(meta[p]['computed_geometry']['coordinates'][1] - lat0) * M] for p in pids])  # east, south (m)
# 2D similarity (Umeyama) from the scene's x,z to GPS east,south — robust: refit without the worst GPS fixes
def fit(a, b):
    ma, mb = a.mean(0), b.mean(0); A, B = a - ma, b - mb
    U, S, Vt = np.linalg.svd(B.T @ A / len(a)); d = np.sign(np.linalg.det(U @ Vt))
    Rr = U @ np.diag([1, d]) @ Vt; s = (S * [1, d]).sum() / (A ** 2).sum() * len(a)
    return s, Rr, mb - s * Rr @ ma
src = P[:, [0, 2]]
keep = np.ones(len(src), bool)
for _ in range(3):
    s, R2, t2 = fit(src[keep], G[keep])
    err = np.linalg.norm((s * (R2 @ src.T)).T + t2 - G, axis=1)
    keep = err < max(2.0, np.percentile(err, 80))
if np.linalg.det(R2) < 0: raise SystemExit('the photo positions came out mirrored; check the reconstruction')
print(f'scale {s:.3f} m per scene unit; GPS fit error median {np.median(err):.2f} m (photos used {keep.sum()} of {len(keep)})')
# full transform: rotate to y-up (R1), then in the ground plane rotate+scale (R2, s) and shift (t2); height scaled by s
T = np.eye(4)
R3 = np.eye(3); R3[0, 0], R3[0, 2], R3[2, 0], R3[2, 2] = R2[0, 0], R2[0, 1], R2[1, 0], R2[1, 1]
T[:3, :3] = s * R3 @ R1
T[0, 3], T[2, 3] = t2
world = lambda p: (T[:3, :3] @ p) + T[:3, 3]
cams = np.array([world(np.mean(C[p], 0)) for p in pids])
# ground: the scene's points 1–3.5 m below cameras, near them
pts = np.array([world(np.array(list(map(float, l.split()[1:4])))) for l in open(f'{D}/{SET}/sparse/0/points3D.txt') if not l.startswith('#')])
# start: the panorama nearest the middle of all of them, looking toward the next photo of its pass
mid = cams[:, [0, 2]].mean(0)
i0 = int(np.argmin(np.linalg.norm(cams[:, [0, 2]] - mid, axis=1)))
c0 = cams[i0]
near = pts[(np.hypot(pts[:, 0] - c0[0], pts[:, 2] - c0[2]) < 4) & (pts[:, 1] < c0[1] - 1.0) & (pts[:, 1] > c0[1] - 3.5)]
ground = float(np.percentile(near[:, 1], 30)) if len(near) > 10 else float(c0[1] - 2.2)
seq = meta[pids[i0]]['sequence']
same = sorted([p for p in pids if meta[p]['sequence'] == seq], key=lambda p: meta[p]['captured_at'])
j = same.index(pids[i0]); nxt = same[j + 1] if j + 1 < len(same) else same[j - 1]
d = world(np.mean(C[nxt], 0)) - c0
if j + 1 >= len(same): d = -d
yaw = math.degrees(math.atan2(-d[0], -d[2]))
dropped = set(json.load(open(f'{D}/rigmask/dropped.json'))) if os.path.exists(f'{D}/rigmask/dropped.json') else set()
used = [p for p in pids if meta[p]['sequence'] not in dropped]
cred = collections.Counter(meta[p].get('creator') or 'unknown' for p in used)
out = {'title': TITLE, 'place': PLACE, 'url': SPZ, **({'lite': LITE} if LITE else {}),
       'matrix': [float(v) for v in T.T.ravel()], 'start': [round(float(c0[0]), 2), round(ground + 1.7, 2), round(float(c0[2]), 2)], 'yaw': round(yaw, 1),
       'photos': len(used), 'passes': len({meta[p]['sequence'] for p in used}),
       'credits': [{'name': n, 'photos': c} for n, c in cred.most_common()]}
os.makedirs(f'{ROOT}/public/streets', exist_ok=True)
json.dump(out, open(f'{ROOT}/public/streets/{ID}.json', 'w'), indent=1)
print(f'start at {out["start"]} (ground {ground:.2f} m, camera {c0[1]:.2f} m), facing {yaw:.0f}°; credits {dict(cred)}')
