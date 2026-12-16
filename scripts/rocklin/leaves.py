"""Leaf detail for trees seen from close by (impostors.ts): a tiling picture of leaves, 1.6 m wide. Red = how bright, green = leaf or gap."""
import math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
S, K = 512, 2; N = S * K; rng = np.random.default_rng(7)
R, G = Image.new('L', (N, N), 40), Image.new('L', (N, N), 0); dr, dg = ImageDraw.Draw(R), ImageDraw.Draw(G)
n = 2600
for i in range(n):
    t = i / n; x, y, a = rng.uniform(0, N), rng.uniform(0, N), rng.uniform(0, math.tau); L = rng.uniform(11, 19) * K; W = L * rng.uniform(0.3, 0.46); b = int(np.clip(60 + 130 * t + rng.normal(0, 22), 20, 250))
    q = [(math.cos(p) * L / 2, math.sin(p) * W / 2 * (1 - 0.35 * math.cos(p))) for p in np.linspace(0, math.tau, 14)[:-1]]; ca, sa = math.cos(a), math.sin(a)
    for ox in (-N, 0, N):
        for oz in (-N, 0, N):
            if not (-40 * K < x + ox < N + 40 * K and -40 * K < y + oz < N + 40 * K): continue
            f = lambda p: (x + ox + ca * p[0] - sa * p[1], y + oz + sa * p[0] + ca * p[1]); P = [f(p) for p in q]
            dr.polygon(P, fill=b); dr.line([f((-L / 2, 0)), f((L / 2, 0))], fill=min(b + 22, 255), width=K)
            dg.polygon(P, fill=int(255 * min(1, 0.15 + t)))
r, g = (np.asarray(i.resize((S, S), Image.BOX), np.float32) for i in (R, G)); r = r * 127 / r.mean(); g = np.argsort(np.argsort(g.ravel() + rng.uniform(0, 1, S * S))).reshape(S, S) / (S * S) * 255
out = os.path.join(os.path.dirname(__file__), '../../public/city/v1/trees/leaves.webp')
Image.fromarray(np.dstack([r, g, r]).clip(0, 255).astype(np.uint8)).save(out, quality=80, method=6); print(os.path.getsize(out), r.std())
