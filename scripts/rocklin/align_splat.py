"""
Place a COLMAP reconstruction (and the Gaussian splat trained from it) in Thunder City's world.

COLMAP's frame has no scale, no north and no up. We know, per 360° photo, where it was taken (Mapillary's position)
and that its level views (k = 2..6, not tilted) have their image 'down' along gravity; the camera sat ~2.6 m over
the lidar's bare ground. So: rotate COLMAP's gravity onto -Y, then fit scale + heading + offset in the ground plane
(Umeyama), then the height.

  python3 scripts/rocklin/align_splat.py <pilot dir>     (needs <dir>/colmap/sparse/0 as TXT, <dir>/meta.json)

Writes <dir>/align.json: { matrix: 4×4 column-major, COLMAP world → game (three.js: x east, y up, z south, 10 u/m),
residual_m, panos } — the game applies it to the splat as-is.
"""
import gzip, json, math, os, sys
import numpy as np

D = sys.argv[1]
SP = os.path.join(D, 'colmap', 'sparse', '0')
CITY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1')
CAM_H = 2.6  # metres over the ground (camera on a pickup's roof rack)
LAT0, LON0 = 38.802, -121.2565
KX, KY = 111320 * math.cos(math.radians(LAT0)) * 10, 110574 * 10

def qrot(qw, qx, qy, qz):
    return np.array([[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
                     [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
                     [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]])

centres, downs = {}, []
lines = [l for l in open(os.path.join(SP, 'images.txt')) if not l.startswith('#')]
for l in lines[0::2]:
    p = l.split()
    if len(p) < 10: continue
    R = qrot(*map(float, p[1:5])); t = np.array(list(map(float, p[5:8])))
    C = -R.T @ t
    name = p[9]; pid, k = name[:-4].rsplit('_', 1)
    centres.setdefault(pid, []).append(C)
    if int(k) in (2, 3, 4, 5, 6): downs.append(R.T @ np.array([0, 1, 0]))
g = np.mean(downs, 0); g /= np.linalg.norm(g)  # gravity (down) in COLMAP's frame
# rotation taking g to -Y
up = -g; y = np.array([0, 1.0, 0]); v = np.cross(up, y); c = float(up @ y)
Vx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
Rg = np.eye(3) + Vx + Vx @ Vx * (1 / (1 + c))

meta = json.load(open(os.path.join(D, 'meta.json')))
sm = json.load(open(os.path.join(CITY, 'surface', 'rhs.json')))
ground = np.frombuffer(gzip.decompress(open(os.path.join(CITY, 'surface', 'rhs-ground.bin.gz'), 'rb').read()), '<i2').reshape(sm['ny'], sm['nx'])
def ground_at(x, z):
    i, j = int((x - sm['x0']) / sm['cell']), int((z - sm['y0']) / sm['cell'])
    return float(ground[min(max(j, 0), sm['ny'] - 1), min(max(i, 0), sm['nx'] - 1)])

src, dst, hts = [], [], []
for pid, cs in centres.items():
    if pid not in meta or len(cs) < 3: continue
    lon, lat = meta[pid]['computed_geometry']['coordinates']
    gx, gz = (lon - LON0) * KX, -(lat - LAT0) * KY
    src.append(Rg @ np.mean(cs, 0)); dst.append((gx, gz)); hts.append(ground_at(gx, gz) + CAM_H * 10)
src, dst, hts = np.array(src), np.array(dst), np.array(hts)
# 2D similarity in the ground plane (x, z) — Umeyama
A, B = src[:, [0, 2]], dst
ma, mb = A.mean(0), B.mean(0)
U, S, Vt = np.linalg.svd((B - mb).T @ (A - ma) / len(A))
Dm = np.diag([1, np.sign(np.linalg.det(U @ Vt))])
R2 = U @ Dm @ Vt
s = float(np.trace(np.diag(S) @ Dm) / ((A - ma) ** 2).sum(1).mean())
t2 = mb - s * R2 @ ma
res = np.linalg.norm((s * (R2 @ A.T)).T + t2 - B, axis=1)
# full 3D: x,z from the 2D fit, y = s*y + offset (camera heights over the lidar ground)
R3 = np.eye(3); R3[0, 0], R3[0, 2], R3[2, 0], R3[2, 2] = R2[0, 0], R2[0, 1], R2[1, 0], R2[1, 1]
M = np.eye(4); M[:3, :3] = s * R3 @ Rg
ty = float(np.median(hts - s * src[:, 1]))
M[:3, 3] = [t2[0], ty, t2[1]]
json.dump({'matrix': M.T.flatten().tolist(), 'residual_m': round(float(np.median(res)) / 10, 2), 'scale': s, 'panos': len(src)},
          open(os.path.join(D, 'align.json'), 'w'), indent=1)
print(f'{len(src)} panoramas placed; median position error {np.median(res) / 10:.2f} m, worst {res.max() / 10:.2f} m; scale {s:.3f} units per COLMAP unit')
