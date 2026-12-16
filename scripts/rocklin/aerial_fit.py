"""
Where do a group of street photos really belong? Draws the ground they see from above (road, kerbs, lawns, driveways)
and slides it over the 2022 USDA aerial photo until they match. Phones' and survey cars' GPS, and Mapillary's own
corrected positions, can be 15–25 m off; the aerial photo is good to about a metre.

  from aerial_fit import Aerial; A = Aerial(<walls dir>, <pilot dir>); peaks = A.match([(pano id, position, R), …], reach m)

R turns game directions into panorama directions (as in walls cams.json), position in game units (camera).
"""
import json, os
import numpy as np
from PIL import Image
from scipy import ndimage

PX = 4.0                                    # game units per pixel of aerial.png (40 cm)
NEAR, FAR = 25.0, 130.0                     # ground used: 2.5–13 m from the camera


def grad(I, s=1.2): return np.stack([ndimage.gaussian_filter(I, s, order=(0, 1)), ndimage.gaussian_filter(I, s, order=(1, 0))])
def unit(E): return E / (np.sqrt((E ** 2).sum(0)) + 3)


class Aerial:
    def __init__(self, W, D):
        L = np.load(f'{W}/lidar.npz'); self.x0, self.z0 = float(L['x0']), float(L['z0']); self.D = D; self.im = {}
        self.A = np.asarray(Image.open(f'{W}/aerial.png').convert('L'), np.float32); self.EA = unit(grad(self.A))
        truck = f'{D}/rigmask_marker_truck.png'; self.rig = np.asarray(Image.open(truck).convert('L').resize((1024, 512))) > 127 if os.path.exists(truck) else None

    def pano(self, i):
        if i not in self.im:
            a = np.asarray(Image.open(f'{self.D}/pano/{i}.jpg').convert('L').resize((1024, 512), Image.BOX), np.float32)
            f = f'{self.D}/labels/{i}.png'; m = np.asarray(Image.open(f).resize((1024, 512), Image.NEAREST)) == 1 if os.path.exists(f) else np.ones_like(a, bool)
            self.im[i] = a, (m & ~self.rig if self.rig is not None else m)
        return self.im[i]

    def top(self, cams, h=23.2):
        """The group's ground from above on the aerial photo's grid, and where it has any."""
        H, W = self.A.shape; S, N = np.zeros((H, W), np.float32), np.zeros((H, W), np.float32)
        r = int(FAR / PX) + 1
        for i, at, R in cams:
            a, m = self.pano(i); ci, cj = (at[0] - self.x0) / PX - .5, (at[2] - self.z0) / PX - .5
            j0, j1, i0, i1 = max(0, int(cj) - r), min(H, int(cj) + r + 2), max(0, int(ci) - r), min(W, int(ci) + r + 2)
            if j0 >= j1 or i0 >= i1: continue
            jj, ii = np.mgrid[j0:j1, i0:i1]; dx, dz = (ii - ci) * PX, (jj - cj) * PX; d = np.hypot(dx, dz); ok = (d > NEAR) & (d < FAR)
            v = np.stack([dx, np.full_like(dx, -h), dz], -1)[ok] @ np.asarray(R).reshape(3, 3).T; v /= np.linalg.norm(v, axis=1, keepdims=True)
            u = ((np.arctan2(v[:, 0], v[:, 2]) / (2 * np.pi) + .5) * 1024).astype(int) % 1024; w = np.clip(((np.arcsin(np.clip(v[:, 1], -1, 1)) / np.pi + .5) * 512).astype(int), 0, 511)
            k = m[w, u] / d[ok] ** 2; S[jj[ok], ii[ok]] += a[w, u] * k; N[jj[ok], ii[ok]] += k
        M = N > 0; return np.where(M, S / np.maximum(N, 1e-9), 0), M

    def score(self, T, M, reach):
        R = int(reach * 10 / PX); fill = ndimage.distance_transform_edt(~M, return_distances=False, return_indices=True); T = T[tuple(fill)]
        M = ndimage.binary_erosion(M, iterations=3); H, W = M.shape; EG = unit(grad(T)) * M; F = lambda a: np.fft.rfft2(a, s=(2 * H, 2 * W))
        n = np.fft.fftshift(sum(np.fft.irfft2(F(self.EA[c]) * np.conj(F(EG[c])), s=(2 * H, 2 * W)) for c in (0, 1)))
        return n[H - R:H + R + 1, W - R:W + R + 1] / max(M.sum(), 1), int(M.sum())

    def match(self, cams, reach=25, k=3):
        """The best places: [(metres east, metres south, score), …] best first, then how much ground it was judged on."""
        S, n = self.score(*self.top(cams), reach); R = S.shape[0] // 2; out = []; self.S = S; P = S.copy()
        for _ in range(k):
            j, i = np.unravel_index(P.argmax(), P.shape); out.append((round((i - R) * PX / 10, 1), round((j - R) * PX / 10, 1), round(float(P[j, i]), 3))); P[max(0, j - 6):j + 7, max(0, i - 6):i + 7] = -9
        return out, n

    def choose(self, cams, anchors, near=6):
        """The shift (metres east, south) that fits best within `near` of one of the anchors, its score, and each anchor's best."""
        S, n = self.score(*self.top(cams), 32); R = S.shape[0] // 2; w = int(near * 10 / PX); got = []
        for ax, az in anchors:
            i0, j0 = int(round(ax * 10 / PX)) + R, int(round(az * 10 / PX)) + R
            if not (w <= i0 < S.shape[1] - w and w <= j0 < S.shape[0] - w): continue
            P = S[j0 - w:j0 + w + 1, i0 - w:i0 + w + 1]; j, i = np.unravel_index(P.argmax(), P.shape)
            got.append((float(P[j, i]), (i + i0 - w - R) * PX / 10, (j + j0 - w - R) * PX / 10))
        return got, n
