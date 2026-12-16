"""
Walls — the measured roofs (walls_roofs.py) as walls_build.py and walls_export.py use them: how high a roof stands over a
point, where a wall under it ends, and the walls of upper storeys that rise out of a lower roof.
"""
import json, os
import numpy as np

EAVE = 4.5   # how far roofs reach past the walls (game units: 45 cm) where no photo measured the wall
THICK = 2.0  # roof edge, 20 cm


class Roof:
    def __init__(s, r):
        s.o, s.u, s.cell, s.nx, s.nz = np.array(r['o'], float), np.array(r['u'], float), r['cell'], r['nx'], r['nz']
        s.v = np.array([-s.u[1], s.u[0]]); s.rgb = np.array(r['rgb'], np.float32).reshape(s.nz, s.nx, 3); n = (s.nz - 1) * (s.nx - 1); s.levels = []
        for l in r['levels']:
            c, own = (np.unpackbits(np.array(l[k], np.uint8))[:n].reshape(s.nz - 1, s.nx - 1) > 0 for k in ('cells', 'own'))
            s.levels.append((c, own, np.array([np.nan if h is None else h for h in l['h']], float).reshape(s.nz, s.nx)))
        s.lab = np.full((s.nz - 1, s.nx - 1), -1)
        for k, (_, own, _) in enumerate(s.levels): s.lab[own] = k

    def at(s, i, j): return s.o + s.u * (np.asarray(i, float)[..., None] * s.cell) + s.v * (np.asarray(j, float)[..., None] * s.cell)

    def height(s, q):
        """The roof's height over the house's ground at points q (nan where there is none)."""
        d = np.atleast_2d(q) - s.o; a, b = d @ s.u / s.cell, d @ s.v / s.cell; i, j = np.floor(a).astype(int), np.floor(b).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < s.nx - 1) & (j < s.nz - 1); i, j = np.where(ok, i, 0), np.where(ok, j, 0); out = np.full(len(d), np.nan); fa, fb = a - i, b - j
        for k, (_, _, h) in enumerate(s.levels):
            m = ok & (s.lab[j, i] == k)
            out[m] = (h[j, i] * (1 - fa) * (1 - fb) + h[j, i + 1] * fa * (1 - fb) + h[j + 1, i] * (1 - fa) * fb + h[j + 1, i + 1] * fa * fb)[m]
        return out

    def over_wall(s, a, c, n=None):
        """Along a wall a → c: where (0–1) and how high the roof's underside meets it. n: outward."""
        a, c = np.array(a, float), np.array(c, float); t = np.linspace(0, 1, max(3, int(np.linalg.norm(c - a) / 2.5))); p = a + t[:, None] * (c - a); h = np.full(len(t), np.nan)
        for d in (0, -2, -4, -7, -11, 3):                                  # the outline can lie a little outside the roof
            m = np.isnan(h); h[m] = s.height(p[m] + np.asarray(n) * d) if m.any() else h[m]
        ok = ~np.isnan(h)
        return (t, np.interp(t, t[ok], h[ok]) - THICK) if ok.sum() >= 2 else None

    def steps(s):
        """Walls rising out of a lower roof: (a, c, outward normal, foot height, top height)."""
        E = {}
        for ax in (0, 1):
            A = s.lab[:, :-1] if ax == 0 else s.lab[:-1].T; Bc = s.lab[:, 1:] if ax == 0 else s.lab[1:].T
            H = [(h if ax == 0 else h.T) for _, _, h in s.levels]           # [along, across]
            for j, i in zip(*np.nonzero((A >= 0) & (Bc >= 0) & (A != Bc))):
                k, m = A[j, i], Bc[j, i]; hk, hm = (np.nanmean([H[q][j, i + 1], H[q][j + 1, i + 1]]) if not np.isnan([H[q][j, i + 1], H[q][j + 1, i + 1]]).all() else np.nan for q in (k, m))
                if np.isnan(hk) or np.isnan(hm) or abs(hk - hm) < 6: continue
                hi, lo, sg = (k, m, 1) if hk > hm else (m, k, -1)            # sg: the low side lies towards +across
                E.setdefault((ax, hi, lo, sg), []).append((j, i + 1, min(hk, hm), max(hk, hm)))
        out = []
        for (ax, hi, lo, sg), es in E.items():
            es.sort(); runs = []
            for e in es:
                r = next((r for r in runs if 0 <= e[0] - r[-1][0] <= 2 and abs(e[1] - r[-1][1]) <= 1), None)
                r.append(e) if r else runs.append([e])
            for r in runs:
                r = np.array(r, float); j0, j1, line = r[:, 0].min(), r[:, 0].max() + 1, np.median(r[:, 1])
                if j1 - j0 < 3: continue
                n = (s.u if ax == 0 else s.v) * sg; P = (lambda j: s.at(line, j)) if ax == 0 else (lambda j: s.at(j, line))
                out.append((P(j0) - n * EAVE, P(j1) - n * EAVE, n, float(r[:, 2].min()), float(r[:, 3].max()) - THICK))
        return out


def roofs(name):
    p = os.path.expanduser(f'~/RocklinData/walls/{name}/roofs.json')
    return {int(k): Roof(v) for k, v in json.load(open(p)).items()} if os.path.exists(p) else {}
