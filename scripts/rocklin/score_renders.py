"""
Score renders of held-back views against the real photos: PSNR (higher = closer pixel values) and SSIM (0–1,
structure/sharpness match). Run per checkpoint after splat_render.html has rendered <set>/eval_poses.json into a
folder.

  python3 scripts/rocklin/score_renders.py <set dir> <render dir> [file name prefix, e.g. s07500_]
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

SET, R = sys.argv[1], sys.argv[2]
PRE = sys.argv[3] if len(sys.argv) > 3 else ''
def ssim(a, b):  # per channel, Gaussian window (Wang et al. 2004), averaged
    C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    out = []
    for c in range(3):
        x, y = a[..., c], b[..., c]
        mx, my = gaussian_filter(x, 1.5), gaussian_filter(y, 1.5)
        sxx = gaussian_filter(x * x, 1.5) - mx * mx; syy = gaussian_filter(y * y, 1.5) - my * my; sxy = gaussian_filter(x * y, 1.5) - mx * my
        out.append(((2 * mx * my + C1) * (2 * sxy + C2) / ((mx * mx + my * my + C1) * (sxx + syy + C2))).mean())
    return float(np.mean(out))
ps, ss = [], []
for v in json.load(open(f'{SET}/eval_poses.json')):
    r = np.asarray(Image.open(f'{R}/{PRE}{v["name"]}').convert('RGB'), np.float64)
    p = np.asarray(Image.open(v['photo']).convert('RGB').resize((r.shape[1], r.shape[0]), Image.LANCZOS), np.float64)
    # a view's rig mask (rig_masks.py), when it has one: score only what the scene is meant to show
    keep = np.ones(r.shape[:2], bool)
    if v.get('mask') and os.path.exists(v['mask']):
        keep = np.asarray(Image.open(v['mask']).convert('L').resize((r.shape[1], r.shape[0]))) > 127
    mse = ((r - p) ** 2)[keep].mean(); ps.append(10 * np.log10(255 ** 2 / max(mse, 1e-9)))
    if not keep.all(): r, p = np.where(keep[..., None], r, p), p   # SSIM over the whole frame, rig made identical
    ss.append(ssim(r, p))
print(f'{len(ps)} views: PSNR {np.mean(ps):.2f} dB, SSIM {np.mean(ss):.3f}')
