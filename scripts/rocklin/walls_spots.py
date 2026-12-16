"""A rebuilt block's hand decisions (walls_spots/<name>.json) and its parked cars: the ones found in the photos
(walls_cars.py) plus "cars", minus "no_cars"."""
import json, math, os
import numpy as np

def load(name):
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'walls_spots', f'{name}.json')
    return json.load(open(p)) if os.path.exists(p) else {}

def parked(name):
    """[x, z, heading °, colour]"""
    S = load(name); p = os.path.expanduser(f'~/RocklinData/walls/{name}/cars.json'); auto = json.load(open(p)) if os.path.exists(p) else []
    return S.get('cars', []) + [c[:4] for c in auto if all(math.hypot(c[0] - x, c[1] - z) > 18 for x, z in S.get('no_cars', []) + [h[:2] for h in S.get('cars', [])])]

def cars(name): return [(x, z, math.radians(a)) for x, z, a, *_ in parked(name)]

def through_car(cam, x, y, z, boxes, ground_y, L=27.0, W=13.0, H=17.0):
    """Does the line from camera `cam` (x, y, z) to each point pass through a parked car's box (a little oversized)?"""
    hit = np.zeros(x.shape, bool)
    for (bx, bz, a), gy in zip(boxes, ground_y):
        c, s = math.cos(a), math.sin(a)
        f = lambda X, Z: ((X - bx) * c + (Z - bz) * s, -(X - bx) * s + (Z - bz) * c)
        (u0, v0), (u1, v1) = f(cam[0], cam[2]), f(x, z); h0, h1 = cam[1] - gy, y - gy
        t0, t1 = np.zeros(x.shape), np.ones(x.shape)
        for p0, p1, lo, hi in ((u0, u1, -L, L), (v0, v1, -W, W), (h0, h1, -10.0, H)):
            d = p1 - p0; d = np.where(np.abs(d) < 1e-6, 1e-6, d)
            a0, a1 = (lo - p0) / d, (hi - p0) / d
            t0 = np.maximum(t0, np.minimum(a0, a1)); t1 = np.minimum(t1, np.maximum(a0, a1))
        hit |= t0 < t1
    return hit


def fences(buildings, cam2):
    """The side-yard fences: a line across each gap between two neighbouring houses, 0.6 m behind the nearer front
    corner, on the side the street photos look from. → [(a, c)] in game x, z."""
    E = []
    for bi, b in enumerate(buildings):
        p = np.array(b['pts'], float).reshape(-1, 2)
        ar = 0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
        for i in range(len(p)):
            a, c = p[i], p[(i + 1) % len(p)]; L = np.linalg.norm(c - a)
            if L < 30: continue
            u = (c - a) / L; E.append((bi, a, c, u, np.array([u[1], -u[0]]) * (1 if ar > 0 else -1)))
    out = []
    for k, (bi, a, c, u, n) in enumerate(E):
        for bj, a2, c2, u2, n2 in E[k + 1:]:
            if bi == bj or n @ n2 > -0.94: continue
            d = ((a2 + c2) / 2 - a) @ n
            if not 5 < d < 55: continue
            s = sorted([0.0, (c - a) @ u]); t = sorted([(a2 - a) @ u, (c2 - a) @ u]); lo, hi = max(s[0], t[0]), min(s[1], t[1])
            if hi - lo < 25: continue
            best = None
            for q, inward in ((lo, 1), (hi, -1)):                        # which end does the street see?
                m = a + u * q + n * d / 2; dist = np.linalg.norm(cam2 - m, axis=1)
                front = (cam2 - m) @ (-u * inward) > 20
                if front.any() and (best is None or dist[front].min() < best[0]): best = (dist[front].min(), q + inward * 6)
            if best is None or best[0] > 230: continue
            f = a + u * best[1]; g = a2 + u2 * (((f - a2) @ u2)); out.append((f, g))
    return out
