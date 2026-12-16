/**
 * Finds a map tile's real trees in the government's aerial photos (NAIP, public domain), as scripts/rocklin/trees.py did
 * for Rocklin, but with their infrared band: leaves are bright in it, roofs and streets are not. Photos differ a lot from
 * state to state, so each is judged against its own streets, whose place and colour we know.
 */
import { tileLat, tileLon, Z } from './place';
import type { Tile } from './usaBuild';

const PX = 1024, K = 4096 / PX, W = 20037508.342789244, S = (2 * W) / 2 ** Z;

/** lat, lon, kind × 1000 + crown radius, height (game units) of each tree in tile (tx, ty). */
export async function findTrees(tx: number, ty: number, t: Tile, pixels: (url: string) => Promise<{ d: ArrayLike<number>; w: number; h: number }>, debug?: (mask: Uint8Array, at: number[]) => void): Promise<number[]> {
  const bbox = [-W + tx * S, W - (ty + 1) * S, -W + (tx + 1) * S, W - ty * S].join(',');
  const { d } = await pixels(`https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${PX},${PX}&format=jpg&bandIds=3,0,1&f=image`);
  const n = PX * PX, m = (20 * Math.cos((tileLat(ty + 0.5) * Math.PI) / 180) * S) / PX / 2; // game units per pixel
  // streets, roofs: where a tree's trunk can't be
  const used = new Uint8Array(n), X = (gx: number) => (gx - tx * 4096) / K, Y = (gy: number) => (gy - ty * 4096) / K;
  const road: number[] = [];
  const LANES = [160, 120, 120, 90, 80, 75, 50, 50];
  for (const s of t.segs) {
    if (s.flags.some((f) => f.kind === 'tunnel')) continue;
    const r = Math.max(1, LANES[s.cls] / 2 / m);
    for (const l of s.runs) for (let i = 1; i < l.length; i++) {
      const x0 = X(l[i - 1][0]), y0 = Y(l[i - 1][1]), x1 = X(l[i][0]), y1 = Y(l[i][1]), k = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
      for (let q = 0; q <= k; q++) {
        const cx = x0 + ((x1 - x0) * q) / (k || 1), cy = y0 + ((y1 - y0) * q) / (k || 1), ix = Math.round(cx), iy = Math.round(cy);
        if (ix >= 0 && iy >= 0 && ix < PX && iy < PX) road.push(iy * PX + ix);
        for (let b = Math.max(0, Math.ceil(cy - r)); b <= Math.min(PX - 1, cy + r); b++) for (let a = Math.max(0, Math.ceil(cx - r)); a <= Math.min(PX - 1, cx + r); a++) if ((a - cx) ** 2 + (b - cy) ** 2 <= r * r) used[b * PX + a] = 1;
      }
    }
  }
  for (const b of t.buildings) {
    const p = b.pts.map(([x, y]) => [X(x), Y(y)]), y0 = Math.max(0, Math.ceil(Math.min(...p.map((q) => q[1])))), y1 = Math.min(PX - 1, Math.max(...p.map((q) => q[1])));
    for (let y = y0; y <= y1; y++) {
      const xs: number[] = [];
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y)) xs.push(p[j][0] + ((y - p[j][1]) / (p[i][1] - p[j][1])) * (p[i][0] - p[j][0]));
      xs.sort((a, c) => a - c);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(PX - 1, xs[i + 1]); x++) used[y * PX + x] = 1;
    }
  }
  const green = (i: number) => (d[i * 4] - d[i * 4 + 1]) / (d[i * 4] + d[i * 4 + 1] + 20), mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1] ?? 0;
  const bright = mid(road.filter((_, i) => i % 7 === 0).map((i) => d[i * 4 + 1])); // streets in the sun only: downtown, half are in shadow
  const sun = road.filter((i, k) => k % 5 === 0 && d[i * 4 + 1] >= bright), ok = sun.length > 50;
  const g0 = ok ? mid(sun.map(green)) : 0, r0 = ok ? mid(sun.map((i) => d[i * 4 + 1])) : 130, n0 = ok ? mid(sun.map((i) => d[i * 4])) : 130;
  // leaves: far greener than the street (judged against the greenest things in this photo), darker in red light than the
  // lawn beside them, and not just the dark of a tall building's shadow
  const G: number[] = [], R: number[] = [];
  for (let i = 0; i < n; i += 97) if (!used[i]) { G.push(green(i) - g0); R.push(d[i * 4 + 1]); }
  G.sort((a, b) => a - b); R.sort((a, b) => a - b);
  const gMin = Math.max(0.085, 0.42 * (G[Math.floor(G.length * 0.97)] ?? 0.3)), lo = R[Math.floor(R.length * 0.03)] ?? 40, rMax = lo + 0.58 * Math.max(10, r0 - lo);
  const tall = t.buildings.filter((b) => b.h > 25).length > t.buildings.length * 0.08 ? 1 : 0.74; // among towers, shade is everywhere
  const leaf = new Uint8Array(n);
  for (let i = 0; i < n; i++) leaf[i] = !used[i] && green(i) - g0 > gMin && d[i * 4 + 1] < rMax && d[i * 4] > n0 * tall ? 1 : 0;
  // one pixel of crumbs off, then how far each leaf is from the edge of its crown (two-pass distance, in thirds of a pixel)
  const open = new Uint8Array(n);
  for (let y = 1; y < PX - 1; y++) for (let x = 1; x < PX - 1; x++) { const i = y * PX + x; open[i] = leaf[i] && leaf[i - 1] + leaf[i + 1] + leaf[i - PX] + leaf[i + PX] >= 3 ? 1 : 0; }
  const D = new Int16Array(n);
  for (let y = 1; y < PX - 1; y++) for (let x = 1; x < PX - 1; x++) { const i = y * PX + x; if (open[i]) D[i] = Math.min(D[i - 1] + 3, D[i - PX] + 3, D[i - PX - 1] + 4, D[i - PX + 1] + 4); }
  for (let y = PX - 2; y > 0; y--) for (let x = PX - 2; x > 0; x--) { const i = y * PX + x; if (open[i]) D[i] = Math.min(D[i], D[i + 1] + 3, D[i + PX] + 3, D[i + PX + 1] + 4, D[i + PX - 1] + 4); }
  // a tree stands where that peaks; in a wood, where every crown touches the next, one every few metres
  const taken = new Uint8Array(n), out: number[] = [], at: number[] = [];
  const peaks: number[] = [];
  for (let y = 3; y < PX - 3; y++) for (let x = 3; x < PX - 3; x++) {
    const i = y * PX + x;
    if (D[i] < 3) continue;
    let top = true;
    for (let b = -2; b <= 2 && top; b++) for (let a = -2; a <= 2; a++) if (D[i + b * PX + a] > D[i]) { top = false; break; }
    if (top) peaks.push(i);
  }
  const noise = (i: number) => { let h = Math.imul(i ^ 61, 0x27d4eb2d); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
  const plant = (i: number, r: number) => {
    const x = i % PX, y = (i / PX) | 0, c = Math.max(2.3, Math.min(r, 70 / m) * 1.15);
    for (let b = Math.max(0, Math.ceil(y - c)); b <= Math.min(PX - 1, y + c); b++) for (let a = Math.max(0, Math.ceil(x - c)); a <= Math.min(PX - 1, x + c); a++) if ((a - x) ** 2 + (b - y) ** 2 <= c * c) taken[b * PX + a] = 1;
    const rad = Math.round(Math.max(14, Math.min(70, r * m * 1.1 + 8))), dark = d[i * 4] < 95 && d[i * 4 + 1] < r0 * 0.45 ? 1 : 0;
    out.push(tileLat(ty + (y + 0.5) / PX), tileLon(tx + (x + 0.5) / PX), dark * 1000 + rad, Math.round(Math.max(32, Math.min(230, rad * (dark ? 3.4 : 2.1) * (0.85 + noise(i) * 0.35)))));
    at.push(x, y, r);
  };
  for (const i of peaks.sort((a, b) => D[b] - D[a] || noise(a) - noise(b))) if (!taken[i]) plant(i, D[i] / 3 + 0.5);
  for (let y = 3; y < PX - 3; y += 4) for (let x = 3; x < PX - 3; x += 4) { const i = y * PX + x; if (D[i] >= 6 && !taken[i]) plant(i, Math.min(D[i] / 3, 45 / m)); }
  debug?.(leaf, at);
  return out;
}
