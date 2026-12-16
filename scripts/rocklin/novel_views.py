"""
Viewpoints the street scene was never photographed from, but players see it from: eye height (1.7 m), in the
truck's lane and the lanes either side, looking ahead, behind and to both front corners. They get rendered from
the trained scene, cleaned by NVIDIA's Difix with the nearest real photo as reference, and fed back into training
(the Difix3D recipe), so the scene learns what the road looks like from where people actually stand.

  python3 scripts/rocklin/novel_views.py <pilot dir> <training set dir, e.g. hd> [every=2]

Writes <training set>/novel/poses.json: per view a name, COLMAP pose (qvec, tvec: world → camera, x right,
y down, z ahead), the render size and focal length, and the reference photo.
"""
import json, math, os, sys
import numpy as np

D, SET = sys.argv[1], sys.argv[2]
EVERY = int(sys.argv[3]) if len(sys.argv) > 3 else 2
W, H, F = 1024, 768, 667.0                     # ~75° across: Difix's own working size, more detail than 90°
EYE, LANE, PITCH = 17.0, 35.0, math.radians(-4)  # game units (10 per metre)
HEADINGS = [0, 180, 35, -35]                    # degrees from the direction of travel

A = np.array(json.load(open(f'{D}/align.json'))['matrix']).reshape(4, 4).T  # COLMAP → game (column-major in file)
s = np.cbrt(np.linalg.det(A[:3, :3])); Rg = A[:3, :3] / s; tg = A[:3, 3]
to_game = lambda p: s * Rg @ p + tg
to_colmap = lambda g: Rg.T @ (g - tg) / s

def qrot(qw, qx, qy, qz):
    return np.array([[1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
                     [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
                     [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]])
def rot2q(R):
    t = np.trace(R)
    if t > 0:
        k = math.sqrt(t + 1) * 2; return [0.25 * k, (R[2, 1] - R[1, 2]) / k, (R[0, 2] - R[2, 0]) / k, (R[1, 0] - R[0, 1]) / k]
    i = int(np.argmax(np.diag(R))); j, l = (i + 1) % 3, (i + 2) % 3
    k = math.sqrt(1 + R[i, i] - R[j, j] - R[l, l]) * 2
    q = [0.0] * 4; q[0] = (R[l, j] - R[j, l]) / k; q[1 + i] = 0.25 * k; q[1 + j] = (R[j, i] + R[i, j]) / k; q[1 + l] = (R[l, i] + R[i, l]) / k
    return q

# training views (game frame): centre, forward; grouped by panorama
lines = [l.rstrip('\n') for l in open(f'{D}/{SET}/sparse/0/images.txt') if not l.startswith('#')]
views, panos = [], {}
for head in lines[0::2]:
    p = head.split()
    if len(p) < 10: continue
    R = qrot(*map(float, p[1:5])); t = np.array(list(map(float, p[5:8]))); name = p[9]
    c = to_game(-R.T @ t); fwd = Rg @ (R.T @ np.array([0, 0, 1.0]))
    k = int(name[:-4].rsplit('_', 1)[1])
    views.append((name, c, fwd, k))
    panos.setdefault(name[:-4].rsplit('_', 1)[0], []).append((c, fwd, k))

# road height under each panorama: the scene's own 3D points just below and around the camera
pts = []
for l in open(f'{D}/{SET}/sparse/0/points3D.txt'):
    if l.startswith('#'): continue
    a = l.split(); pts.append(to_game(np.array(list(map(float, a[1:4])))))
pts = np.array(pts)

out = []
order = sorted(panos, key=lambda pid: np.mean([v[0][0] for v in panos[pid]]))
for n, pid in enumerate(order):
    if n % EVERY: continue
    cs = panos[pid]; C = np.mean([v[0] for v in cs], 0)
    ahead = next((f for (c, f, k) in cs if k == 0), None)   # yaw-0 crop looks over the truck's hood: direction of travel
    if ahead is None: continue
    ahead = np.array([ahead[0], 0, ahead[2]]); ahead /= np.linalg.norm(ahead)
    right = np.array([-ahead[2], 0, ahead[0]])               # x east, z south, y up
    near = pts[(np.hypot(pts[:, 0] - C[0], pts[:, 2] - C[2]) < 60) & (pts[:, 1] < C[1] - 8)]
    ground = np.percentile(near[:, 1], 30) if len(near) > 20 else C[1] - 26
    for lane in (-LANE, 0.0, LANE):
        pos = C + right * lane; pos[1] = ground + EYE
        for hd in HEADINGS:
            a = math.radians(hd)
            d = ahead * math.cos(a) + right * math.sin(a)
            d = d * math.cos(PITCH) + np.array([0, math.sin(PITCH), 0])
            # camera axes in the game frame: z ahead, x right, y down; then into COLMAP's frame
            z = d / np.linalg.norm(d); x = np.cross(z, np.array([0, 1.0, 0])); x /= np.linalg.norm(x); y = np.cross(z, x)
            Rcw = np.stack([Rg.T @ x, Rg.T @ y, Rg.T @ z])      # rows: camera axes in COLMAP world → R (world → camera)
            Cc = to_colmap(pos); t = -Rcw @ Cc
            # reference: the real photo taken nearest this spot looking most the same way (no sky-facing crops)
            ref = min((v for v in views if v[3] < 8), key=lambda v: np.linalg.norm(v[1] - pos) / 10 +
                      math.degrees(math.acos(np.clip(np.dot(v[2] / np.linalg.norm(v[2]), z), -1, 1))) / 10)
            out.append(dict(name=f'nv_{pid}_{"LCR"[int(lane / LANE) + 1]}{hd:+d}.png', qvec=rot2q(Rcw), tvec=t.tolist(),
                            w=W, h=H, f=F, ref=ref[0], game=[round(float(v), 1) for v in pos], ground=round(float(ground), 1)))
os.makedirs(f'{D}/{SET}/novel', exist_ok=True)
json.dump(out, open(f'{D}/{SET}/novel/poses.json', 'w'))
print(f'{len(out)} viewpoints from {len(order[::EVERY])} panoramas, eye {EYE / 10:.1f} m above the road '
      f'(the photos were taken {np.median([np.mean([v[0][1] for v in panos[pid]]) for pid in order]) - np.median([o["ground"] for o in out]):.0f} units up)')
