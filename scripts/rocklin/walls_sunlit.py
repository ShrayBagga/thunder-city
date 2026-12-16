"""Street photos' shadows out of the ground pictures: the game casts its own, and two suns in one street look wrong.

    walls_sunlit.py <block> …        ground/ground.png → ground/sunlit.png (walls_export.py uses it)

Asphalt in shade goes back to the colour of the sunlit asphalt around it, keeping its own cracks and marks; drives and
pavements to the sunlit paving around the shadow. Lawns and soil stay: nobody can tell dark grass from shaded grass.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.expanduser('~/RocklinData/walls'); CITY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/city/v1')
i_ = np.arange(256) / 255; LIN = np.where(i_ <= 0.04045, i_ / 12.92, ((i_ + 0.055) / 1.055) ** 2.4).astype(np.float32)
S, R, PAD, STEP = 16, 16, 384, 2048          # cells of 64 cm; the road's colour from 10 m around; pieces of 80 m


def srgb(v): v = np.clip(v, 0, 1); return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055) * 255


def guided(I, ok, r, eps):
    """Edge-keeping blur: flat inside a shadow, sharp at its edge."""
    u = lambda a: ndimage.uniform_filter(a, 2 * r + 1, mode='nearest'); n = u(ok) + 1e-4
    m = u(I * ok) / n; a = u(I * I * ok) / n - m * m; a = a / (a + eps); return u(a * ok) / n * I + u(m * (1 - a) * ok) / n


def sunlit(rgb, seen, road, mid, usual):
    ok = seen.astype(np.float32); V = LIN[rgb]; G = np.log(V + 0.004); base = np.stack([guided(G[..., k], ok, 7, 0.02) for k in range(3)], -1); B = np.exp(base); L = np.exp(base.mean(-1))
    h, w = L.shape; h8, w8 = h // S, w // S; cell = lambda a: a[:h8 * S, :w8 * S].reshape(h8, S, w8, S).mean((1, 3)); mk = (mid & seen).astype(np.float32); rk = ndimage.uniform_filter(road.astype(np.float32), 11) * ok
    cw = cell(mk); c = np.stack([cell(B[..., k] * mk) for k in range(3)], -1) / np.maximum(cw, 1e-3)[..., None]; l = c.mean(-1); good = (cw > 0.5) & (l < 1.35 * usual.mean());          # not the kerb, not a white line
    ref = np.zeros((h8, w8, 3), np.float32)
    for j, i in zip(*np.nonzero(ndimage.binary_dilation(good, iterations=6))):            # the road in the sun: the brighter part of it around
        a, b = slice(max(j - R, 0), j + R + 1), slice(max(i - R, 0), i + R + 1); g = good[a, b]; q = l[a, b][g]; ref[j, i] = usual
        if len(q) < 12: continue
        s = c[a, b][g & (l[a, b] >= np.percentile(q, 60))].mean(0)
        if s.mean() > 0.6 * usual.mean(): ref[j, i] = s                                     # else the whole stretch is in shade
    on = (ref[..., 0] > 0).astype(np.float32); g_ = lambda a: ndimage.gaussian_filter(a, 4); ref = np.stack([g_(ref[..., k]) for k in range(3)], -1) / np.maximum(g_(on), 1e-3)[..., None] * (g_(on) > 0.02)[..., None]      # no steps
    r = np.stack([np.pad(ndimage.zoom(ref[..., k], S, order=1), ((0, h - h8 * S), (0, w - w8 * S)), mode='edge') for k in range(3)], -1); rl = r.mean(-1)
    q = L / np.maximum(rl, 1e-3); blue = np.clip((B[..., 2] / B[..., 0] - 1.05) / 0.25, 0, 1) * np.clip((B[..., 2] / B[..., 1] - 0.98) / 0.06, 0, 1)
    core = np.clip((ndimage.distance_transform_edt(road[::4, ::4]) - 2.5) / 6, 0, 1).astype(np.float32); core = np.asarray(Image.fromarray(core).resize((w, h), Image.BILINEAR))          # 0.4 to 1.4 m inside the mapped edge
    # nearer the kerb and beyond it (drives, pavements): the sunlit paving around the shadow
    t0 = np.clip((0.78 - q) / 0.22, 0, 1) * rk * (rl > 0.01); f4 = lambda m: m[:h // 4 * 4, :w // 4 * 4].reshape(h // 4, 4, w // 4, 4, *m.shape[2:]).mean((1, 3))
    grey = (B[..., 2] > 0.5 * B[..., 1]) & (B[..., 1] > 0.72 * B[..., 0]) & (B[..., 1] < 1.08 * B[..., 0]) & (L > 0.5 * usual.mean()) & (blue < 0.3) & (t0 < 0.1) & seen; gw = f4(grey.astype(np.float32)); gc = f4(B * grey[..., None]); fill = np.zeros_like(gc); got = np.zeros(gw.shape, bool)
    for sg in (3, 6, 12, 24):
        n = ndimage.gaussian_filter(gw, sg); m = ~got & (n > 0.06); fill[m] = np.stack([ndimage.gaussian_filter(gc[..., k], sg) for k in range(3)], -1)[m] / n[m][:, None]; got |= m
    sm = r[::4, ::4][:gw.shape[0], :gw.shape[1]]; fill = np.where(got[..., None], fill, sm)                                    # nothing sunlit around: as the road's
    fill = np.stack([np.asarray(Image.fromarray(fill[..., k]).resize((w, h), Image.BILINEAR)) for k in range(3)], -1); fl = fill.mean(-1); fq = L / np.maximum(fl, 1e-3)
    off = np.clip((0.62 - fq) / 0.2, 0, 1) * np.maximum(blue * np.clip((fq - 0.08) / 0.07, 0, 1), t0) * (fl > 0.02); o4 = f4(off.astype(np.float32))
    o4 = ndimage.uniform_filter(ndimage.grey_dilation(ndimage.grey_closing(o4, 11), 3), 3); grass = np.clip((B[..., 1] / B[..., 2] - 1.2) / 0.2, 0, 1)         # its black middle and its soft edge too
    off = np.maximum(off, np.asarray(Image.fromarray(o4).resize((w, h), Image.BILINEAR)) * (1 - grass) * np.clip((0.97 - fq) / 0.15, 0, 1))
    t = np.maximum(t0 * core, off * (1 - core)); r = r * core[..., None] + fill * (1 - core[..., None]); t = t[..., None]
    n = np.random.default_rng(3).normal(0, 1, (h, w)).astype(np.float32); n = np.exp(n * 0.1 + ndimage.gaussian_filter(n, 1.2) * 0.35)[..., None]         # the asphalt's grain, which shade hides
    return srgb(V * (1 - t) + r * np.clip(np.exp(G - base), 0.72, 2.2) * n * t).round().astype(np.uint8)


def run(name):
    G = os.path.join(ROOT, name, 'ground'); J = json.load(open(os.path.join(G, 'ground.json'))); px = J['cm'] / 10; P = np.asarray(Image.open(os.path.join(G, 'ground.png'))); out = P.copy(); H, W = P.shape[:2]
    im, im2 = Image.new('L', (W, H)), Image.new('L', (W, H)); d, d2 = ImageDraw.Draw(im), ImageDraw.Draw(im2)
    for e in json.load(open(os.path.join(CITY, 'rocklin.json')))['edges']:
        q = [((e[8][i] - J['x0']) / px, (e[8][i + 1] - J['z0']) / px) for i in range(0, len(e[8]), 3)]
        if max(p[0] for p in q) > -200 and min(p[0] for p in q) < W + 200 and max(p[1] for p in q) > -200 and min(p[1] for p in q) < H + 200: d.line(q, fill=1, width=int((e[5] + 6) / px), joint='curve'); d2.line(q, fill=1, width=int(e[5] * 0.5 / px))
    road, mid = np.asarray(im) > 0, np.asarray(im2) > 0; s = LIN[P[::8, ::8, :3]][mid[::8, ::8] & (P[::8, ::8, 3] > 127)]; l = s.mean(-1); usual = s[(l > np.percentile(l, 50)) & (l < np.percentile(l, 80))].mean(0)
    for y in range(0, H, STEP):
        for x in range(0, W, STEP):
            y0, x0 = max(y - PAD, 0) // S * S, max(x - PAD, 0) // S * S; a, b = slice(y0, min(y + STEP + PAD, H)), slice(x0, min(x + STEP + PAD, W)); seen = P[a, b, 3] > 127
            if not seen.any(): continue
            o = sunlit(P[a, b, :3], seen, road[a, b], mid[a, b], usual); out[y:y + STEP, x:x + STEP, :3] = o[y - y0:y - y0 + STEP, x - x0:x - x0 + STEP]
    Image.fromarray(out).save(os.path.join(G, 'sunlit.png'), compress_level=1); print(name, 'road in the sun', srgb(usual).round())


if __name__ == '__main__':
    for n in sys.argv[1:]: run(n)
