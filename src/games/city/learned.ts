/**
 * What Google's city has taught the game about a piece of the map (photoreal.ts): how high the ground really is (abroad),
 * and which houses are only a picture on it. The next piece of the map (usa.ts) starts with what the last one knew, as
 * the tiles on screen stay and are never looked at again.
 */
import { reframe } from './place';
import type { World } from './rocklin';

/** The whole piece is `by` higher than the free heights say. */
export function raiseMap(w: World, by: number) {
  w.lifted = by;
  for (let k = 0; k < w.hgt.length; k++) w.hgt[k] += by;
  for (const e of w.edges) for (let k = 2; k < e.pts.length; k += 3) e.pts[k] += by;
  for (const b of w.buildings) b.base += by;
}

/** A single point standing out from all those around it is a roof or a hole, not the ground. (A slope stays: its middle is the middle.) */
export function despike(w: World, i0: number, i1: number, j0: number, j1: number) {
  const H = w.hgt, n = w.hnx, fix: [number, number][] = [], by = 25; // 2.5 m
  for (let j = Math.max(2, j0 - 1); j <= Math.min(w.hny - 3, j1 + 1); j++) for (let i = Math.max(2, i0 - 1); i <= Math.min(n - 3, i1 + 1); i++) {
    const k = j * n + i;
    if (Math.abs(H[k] - (H[k - 2] + H[k + 2]) / 2) < by && Math.abs(H[k] - (H[k - 2 * n] + H[k + 2 * n]) / 2) < by) continue;
    const l: number[] = []; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) l.push(H[k + b * n + a]);
    const m = l.sort((p, q) => p - q)[12];
    if (Math.abs(H[k] - m) > by) fix.push([k, m]);
  }
  for (const [k, m] of fix) H[k] = m;
}

/** Points every 5 m down the middle of every street on the ground, by squares of 300 m. */
const ROADS = new WeakMap<World, Map<number, number[]>>(), SQ = 3000;
function roadPoints(w: World) {
  let m = ROADS.get(w);
  if (m) return m;
  ROADS.set(w, m = new Map());
  for (const e of w.edges) if (!e.bridge) for (let k = 0; k + 5 < e.pts.length; k += 3) {
    const [x, y, , X, Y] = e.pts.subarray(k, k + 6), n = Math.max(1, Math.ceil(Math.hypot(X - x, Y - y) / 50));
    for (let i = 0; i < n; i++) {
      const a = x + (X - x) * i / n, b = y + (Y - y) * i / n, key = Math.floor(a / SQ) * 4099 + Math.floor(b / SQ), l = m.get(key);
      if (l) l.push(a, b); else m.set(key, [a, b]);
    }
  }
  return m;
}

/**
 * The ground as one piece of Google's city has it (`own`, NaN where unknown; `size` across) becomes the game's own. What
 * looks like ground there can be tree tops, roofs or holes: so the streets say how high it is, each place along them
 * checked against the 50 m around it, and between the streets the piece is believed only as far as a slope can go.
 */
export function learnGround(w: World, [x0, y0, x1, y1]: number[], size: number, own: (x: number, y: number) => number) {
  const first = w.lifted === undefined, H = w.hcell, N = w.hnx;
  if (first && size < 2500) return;
  const q = (w.hq ??= new Float32Array(w.hgt.length));
  const i0 = Math.max(0, Math.floor((x0 - w.hx0) / H)), i1 = Math.min(N - 1, Math.ceil((x1 - w.hx0) / H)), j0 = Math.max(0, Math.floor((y0 - w.hy0) / H)), j1 = Math.min(w.hny - 1, Math.ceil((y1 - w.hy0) / H));
  const W = i1 - i0 + 1, D = j1 - j0 + 1, M = 5, GW = W + 2 * M, GD = D + 2 * M; // (a margin of what's known already)
  if (W < 1 || D < 1) return;
  let told = 0; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (q[j * N + i]) told++;
  const big = size > 7000 || told < W * D * 0.3; // (nothing better known here)
  const sum = new Float32Array(GW * GD), num = new Uint16Array(GW * GD), road = roadPoints(w), pad = M * H;
  for (let sj = Math.floor((y0 - pad) / SQ); sj <= Math.floor((y1 + pad) / SQ); sj++) for (let si = Math.floor((x0 - pad) / SQ); si <= Math.floor((x1 + pad) / SQ); si++) {
    const l = road.get(si * 4099 + sj); if (!l) continue;
    for (let k = 0; k < l.length; k += 2) {
      const x = l[k], y = l[k + 1], i = Math.round((x - w.hx0) / H), j = Math.round((y - w.hy0) / H), a = i - i0 + M, b = j - j0 + M;
      if (a < 0 || b < 0 || a >= GW || b >= GD || i < 0 || j < 0 || i >= N || j >= w.hny) continue;
      const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1, h = inside ? own(x, y) : !first && q[j * N + i] ? w.hgt[j * N + i] : NaN;
      if (Number.isFinite(h)) { sum[b * GW + a] += h; num[b * GW + a]++; }
    }
  }
  const was = (a: number, b: number) => w.hgt[(j0 + b - M) * N + i0 + a - M]; // (only asked where there's a street)
  const at: number[] = []; for (let k = 0; k < num.length; k++) if (num[k]) { sum[k] /= num[k]; at.push(k); }
  // each place on a street against the ones around it: a third of the way up, as what's wrong is mostly too high
  const good = new Float32Array(GW * GD).fill(NaN), l: number[] = [];
  for (const k of at) {
    const a = k % GW, b = (k / GW) | 0; if (a < M || b < M || a >= GW - M || b >= GD - M) continue;
    l.length = 0;
    for (let v = b - M; v <= b + M; v++) for (let u = a - M; u <= a + M; u++) if (num[v * GW + u]) l.push(sum[v * GW + u]);
    const m = l.sort((c, d) => c - d)[Math.floor(l.length * 0.35)];
    good[k] = Math.abs(sum[k] - m) <= 50 ? sum[k] : m;
  }
  const inner: number[] = at.filter((k) => Number.isFinite(good[k]));
  // how far off the free heights are, off the streets
  let off: Float32Array<ArrayBuffer> = new Float32Array(W * D);
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) off[j * W + i] = own(w.hx0 + (i0 + i) * H, w.hy0 + (j0 + j) * H) - w.hgt[(j0 + j) * N + i0 + i];
  let wide: Float32Array | null = null; // (as high over 300 m: no house or wood. Worked out on every third cell's lowest neighbour)
  if (size > 7000) {
    const w3 = Math.ceil(W / 3), d3 = Math.ceil(D / 3), low3 = new Float32Array(w3 * d3).fill(NaN);
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) { const v = off[j * W + i], n = ((j / 3) | 0) * w3 + ((i / 3) | 0); if (Number.isFinite(v) && !(low3[n] <= v)) low3[n] = v; }
    const o3 = opened(low3, w3, d3, 5); wide = new Float32Array(W * D);
    for (let j = 0; j < d3; j++) for (let i = 0; i < w3; i++) { // (and seen nearly everywhere there: between big roofs only their edges are)
      let n = 0, all = 0; for (let b = Math.max(0, j - 5); b <= Math.min(d3 - 1, j + 5); b++) for (let a = Math.max(0, i - 5); a <= Math.min(w3 - 1, i + 5); a++) { all++; if (Number.isFinite(low3[b * w3 + a])) n++; }
      if (n < all * 0.8) o3[j * w3 + i] = NaN;
    }
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) wide[j * W + i] = o3[((j / 3) | 0) * w3 + ((i / 3) | 0)];
  }
  off = opened(off, W, D, Math.min(4, Math.floor(Math.min(W, D) / 4)));
  const all = inner.length >= 12 ? Float32Array.from(inner, (k) => good[k] - was(k % GW, (k / GW) | 0)).sort() : off.filter(Number.isFinite).sort();
  if (!all.length) return;
  let mid = all[all.length >> 1];
  // a small piece can be nothing but roofs and trees, or a hole in the scan: it may only refine what the bigger ones said.
  // (Lower is likelier true than higher: a bigger piece often had only the tree tops.)
  // And nothing but a big piece may put the ground far up: the city is cut in height too, so one can be just the tops of towers.
  if (mid > (size > 7000 ? 1000 : big || first ? 150 : size > 1700 ? 80 : 30) || (!first && !big && mid < (size > 1700 ? -200 : -120))) return;
  if (first) { // the first piece says how far out this whole part of the map is: no cliff where the learned ground ends
    if (Math.abs(mid) > 300) mid = 0; // (no: the free heights themselves are broken here, and not by the same everywhere)
    raiseMap(w, mid);
    for (let k = 0; k < off.length; k++) { off[k] -= mid; if (wide) wide[k] -= mid; }
    mid = 0;
  }
  // the ground between the streets: near them as high as they are, further off as the free heights go on from there
  const flat = new Float32Array(W * D).fill(NaN), rel = new Float32Array(W * D).fill(NaN);
  for (const k of inner) {
    const n = (((k / GW) | 0) - M) * W + (k % GW) - M, up = good[k] - was(k % GW, (k / GW) | 0);
    if (up - mid > 80 && !(wide && wide[n] - mid > 80)) continue; // (a street under a station or a bridge: that's its roof)
    flat[n] = good[k]; rel[n] = up;
  }
  const steps = filled(flat, W, D, NaN, 20); filled(rel, W, D, mid, 20);
  // (in the far north the free heights jump by 60 m from one map sheet to the next: there the big pieces know better)
  const far = size > 1700 ? 80 : 45, low = big ? -1000 : -120;
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const n = j * W + i, k = (j0 + j) * N + i0 + i, d = steps[n]; // (cells from a street; 255: far from any)
    if (q[k] && q[k] <= size * 1.05) continue; // one as fine was here first: both sides of a seam keep its ground
    let h = w.hgt[k] + rel[n], up = far, down = low;
    if (d < 255) { const t = Math.max(0, Math.min(1, (d - 4) / 8)); h = flat[n] * (1 - t) + h * t; up = Math.min(far, 10 + 8 * d); down = -15 - 12 * d; }
    const o = w.hgt[k] + off[n];
    if (o === o && d > 0 && ((o - h <= up && o - h >= down) || (d > 4 && wide && wide[n] - rel[n] > far))) h = o;
    w.hgt[k] = h; q[k] = size;
  }
  despike(w, i0, i1, j0, j1);
}

/**
 * How far the city's own ground is off the free heights (`off`, a W×D grid, NaN where unknown), without what stands up on it:
 * anything less than 2r cells wide (tree tops, sheds, lorries) goes, slopes and dips stay.
 */
export function opened(off: Float32Array<ArrayBuffer>, W: number, D: number, r: number) {
  const run = (src: Float32Array<ArrayBuffer>, along: number, n: number, step: number, rows: number, up: boolean) => {
    const out = new Float32Array(src.length).fill(NaN);
    for (let l = 0; l < rows; l++) for (let i = 0; i < n; i++) {
      let m = NaN;
      for (let d = Math.max(0, i - r), e = Math.min(n - 1, i + r); d <= e; d++) { const v = src[l * along + d * step]; if (v === v && !(up ? m >= v : m <= v)) m = v; }
      out[l * along + i * step] = m;
    }
    return out;
  };
  if (r < 1) return off;
  const low = run(run(off, W, W, 1, D, false), 1, D, W, W, false), out = run(run(low, W, W, 1, D, true), 1, D, W, W, true);
  for (let k = 0; k < out.length; k++) if (!Number.isFinite(off[k])) out[k] = NaN;
  return out;
}

/** Unknown cells go on from the known ones around them, `most` cells far, and `mid` further off. Returns how far each was from a known one (255: too far). */
export function filled(off: Float32Array, W: number, D: number, mid: number, most: number) {
  const d = new Uint8Array(W * D).fill(255);
  let edge: number[] = [];
  for (let k = 0; k < off.length; k++) if (Number.isFinite(off[k])) { d[k] = 0; edge.push(k); }
  for (let pass = 1; pass <= most && edge.length; pass++) {
    const next: number[] = [], val: number[] = [];
    for (const e of edge) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const i = (e % W) + a, j = ((e / W) | 0) + b, k = j * W + i;
      if (i < 0 || j < 0 || i >= W || j >= D || d[k] !== 255) continue;
      let s = 0, n = 0;
      for (let v = Math.max(0, j - 1); v <= Math.min(D - 1, j + 1); v++) for (let u = Math.max(0, i - 1); u <= Math.min(W - 1, i + 1); u++) if (d[v * W + u] < pass) { s += off[v * W + u]; n++; }
      d[k] = pass; next.push(k); val.push(s / n);
    }
    next.forEach((k, i) => { off[k] = val[i]; });
    edge = next;
  }
  for (let k = 0; k < off.length; k++) if (d[k] === 255) off[k] = mid;
  for (let pass = 0; pass < 2; pass++) for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) { // (no ridge where two streets' heights meet)
    const k = j * W + i; if (d[k] < 2 || d[k] === 255) continue;
    let s = 0, n = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const p = off[k + v * W + u]; if (Number.isFinite(p)) { s += p; n++; } }
    off[k] = s / n;
  }
  return d;
}

/** Which corner stands for each: those in the same place are one (the pictures on a piece cut it up). */
export function welded(was: Float32Array) {
  const n = was.length / 3, weld = new Int32Array(n), first = new Map<number, number>(), at = (k: number) => Math.round((was[k] - was[k % 3]) * 2) + 65536;
  for (let k = 0; k < n; k++) { const key = (at(k * 3) * 131072 + at(k * 3 + 2)) * 65536 + (at(k * 3 + 1) & 65535), f = first.get(key); if (f === undefined) first.set(key, k); weld[k] = f ?? k; }
  return weld;
}

/**
 * Corners of a piece of the city (`wp` now, `was` before it was cleaned) left standing alone between ones that went down to
 * the ground: the rest of a tree, sticking up as a spike or hanging in the air. Real buildings (role 2) stay.
 * One thing that stood there is judged as one: when a good part of it was foliage and went, its trunk and its shaded side
 * go too, or they'd stay behind as stretched strips. Role 4 is a house's wall, as far as one can tell: it only goes when half
 * of what it hangs together with was a tree, or most of what's right round it.
 */
export function spikes(wp: Float32Array, index: ArrayLike<number> | null, was: Float32Array, role: Uint8Array, ground: (k: number) => number) {
  const n = wp.length / 3, up = new Uint8Array(n), out: number[] = [];
  let any = false;
  const paved = (k: number) => role[k] === 1 || role[k] === 3; // (laid already, where the game has its streets: however far that is off the scan's ground)
  for (let k = 0; k < n; k++) if (!paved(k) && Number.isFinite(wp[k * 3 + 1]) && wp[k * 3 + 1] - ground(k) > 25) { up[k] = 1; if (role[k] !== 2) any = true; }
  if (!any) return out;
  const weld = welded(was);
  const tri = index ? index.length : n, v = (t: number) => weld[index ? index[t] : t];
  const keep = new Uint8Array(n), tall = new Uint8Array(n), wall = new Uint8Array(n);
  for (let k = 0; k < n; k++) { if (up[k]) tall[weld[k]] = 1; if (role[k] === 2) keep[weld[k]] = 1; if (role[k] === 4) wall[weld[k]] = 1; }
  const stood = new Uint8Array(n), fell = new Uint8Array(n), part = Int32Array.from({ length: n }, (_, k) => k), top = (k: number) => { while (part[k] !== k) k = part[k] = part[part[k]]; return k; };
  for (let k = 0; k < n; k++) if (was[k * 3 + 1] - ground(k) > 25) { stood[weld[k]] = 1; if (was[k * 3 + 1] - wp[k * 3 + 1] > 15) fell[weld[k]] = 1; }
  const its = (k: number) => stood[k] && !keep[k];
  for (let t = 0; t < tri; t += 3) { const a = v(t), b = v(t + 1), c = v(t + 2); if (its(a) && its(b)) part[top(a)] = top(b); if (its(b) && its(c)) part[top(b)] = top(c); if (its(a) && its(c)) part[top(a)] = top(c); }
  const size = new Uint32Array(n), gone = new Uint32Array(n);
  for (let k = 0; k < n; k++) if (weld[k] === k && its(k)) { const r = top(k); size[r]++; if (fell[k] || !tall[k]) gone[r]++; }
  for (let k = 0; k < n; k++) if (tall[k] && its(k) && gone[top(k)] > size[top(k)] * (wall[k] ? 0.45 : 0.35)) tall[k] = 0;
  const hi = new Uint16Array(n), lo = new Uint16Array(n), sank = new Uint16Array(n); // (sank: stood up before)
  for (let pass = 0; pass < 6; pass++) { // what has more low neighbours than high ones goes down too (not off something that still stands whole)
    hi.fill(0); lo.fill(0); sank.fill(0);
    for (let t = 0; t < tri; t += 3) for (let a = 0; a < 3; a++) { const p = v(t + a); for (const q of [v(t + (a + 1) % 3), v(t + (a + 2) % 3)]) if (tall[q]) hi[p]++; else { lo[p]++; if (stood[q]) sank[p]++; } }
    let moved = 0;
    for (let k = 0; k < n; k++) if (tall[k] && !keep[k] && (wall[k] ? sank[k] > hi[k] : lo[k] >= hi[k] && gone[top(k)])) { tall[k] = 0; moved++; }
    if (!moved) break;
  }
  // small pieces hanging together with no building
  const root = Int32Array.from({ length: n }, (_, k) => k), find = (k: number) => { while (root[k] !== k) k = root[k] = root[root[k]]; return k; };
  for (let t = 0; t < tri; t += 3) { const a = v(t), b = v(t + 1), c = v(t + 2); if (tall[a] && tall[b]) root[find(a)] = find(b); if (tall[b] && tall[c]) root[find(b)] = find(c); if (tall[a] && tall[c]) root[find(a)] = find(c); }
  const count = new Map<number, number>();
  for (let k = 0; k < n; k++) if (tall[k]) { const r = find(k); count.set(r, (count.get(r) ?? 0) + (keep[k] || wall[k] ? 1e6 : 1)); }
  for (let k = 0; k < n; k++) if (up[k] && role[k] !== 2 && (!tall[weld[k]] || count.get(find(weld[k]))! < 40)) out.push(k);
  return out;
}

export function inherit(from: World, to: World) {
  if (from.scanTrees && Math.hypot(from.frame.lat - to.frame.lat, from.frame.lon - to.frame.lon) < 0.5) to.scanTrees = from.scanTrees.moved(reframe(from.frame, to.frame));
  if (from.frame.home || to.frame.home) return;
  if (from.hq && to.country !== 'US' && !to.hq) ground(from, to);
  if (from.seen3D?.size) houses(from, to);
}

function ground(from: World, to: World) {
  const back = reframe(to.frame, from.frame), q = from.hq!, n = from.hnx, got: [number, number, number][] = [], off: number[] = [];
  for (let j = 0; j < to.hny; j++) for (let i = 0; i < to.hnx; i++) {
    const [X, Y] = back(to.hx0 + i * to.hcell, to.hy0 + j * to.hcell), fx = (X - from.hx0) / from.hcell, fy = (Y - from.hy0) / from.hcell;
    if (fx < 0 || fy < 0 || fx >= n - 1 || fy >= from.hny - 1) continue;
    const a = Math.floor(fx), b = Math.floor(fy), tx = fx - a, ty = fy - b, k = b * n + a;
    const s = Math.max(q[k], q[k + 1], q[k + n], q[k + n + 1]);
    if (!q[k] || !q[k + 1] || !q[k + n] || !q[k + n + 1]) continue; // not learned
    const H = from.hgt, h = (H[k] * (1 - tx) + H[k + 1] * tx) * (1 - ty) + (H[k + n] * (1 - tx) + H[k + n + 1] * tx) * ty, at = j * to.hnx + i;
    got.push([at, h, s]); off.push(h - to.hgt[at]);
  }
  if (got.length < 20) return; // (a jump to somewhere else)
  raiseMap(to, off.sort((a, b) => a - b)[off.length >> 1]);
  to.hq = new Float32Array(to.hgt.length);
  for (const [at, h, s] of got) { to.hgt[at] = h; to.hq[at] = s; }
}

/** The same houses have other numbers on the new piece: they're told by where they are. */
function houses(from: World, to: World) {
  const on = reframe(from.frame, to.frame), key = (x: number, y: number) => Math.floor(x / 20) * 100003 + Math.floor(y / 20), grid = new Map<number, { x: number; y: number; id: number }[]>();
  for (const [id] of from.seen3D!) {
    const b = from.buildings[id], [x, y] = on((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2), k = key(x, y), l = grid.get(k);
    if (l) l.push({ x, y, id }); else grid.set(k, [{ x, y, id }]);
  }
  const seen = (to.seen3D ??= new Map());
  for (const b of to.buildings) {
    const x = (b.minx + b.maxx) / 2, y = (b.miny + b.maxy) / 2;
    let best = 6, id = -1;
    for (const dx of [-6, 6]) for (const dy of [-6, 6]) for (const o of grid.get(key(x + dx, y + dy)) ?? []) { const d = Math.hypot(o.x - x, o.y - y); if (d < best) { best = d; id = o.id; } }
    if (id >= 0 && !seen.has(b.id)) seen.set(b.id, from.seen3D!.get(id)!);
  }
  if (seen.size) to.allFlat ??= from.allFlat;
}

/**
 * The skin of the scan between what stayed up and what went down is no wall: stretched upright, it hangs there like a curtain.
 * And a small piece that then touches neither the ground nor a building hangs in the air: it goes too.
 * Returns the corners of the triangles that stay, or null when all do. `house`: a corner of a real building, whose sides are kept.
 */
export function noCurtains(wp: Float32Array, index: ArrayLike<number> | null, was: Float32Array, house: (k: number) => boolean, ground: (k: number) => number): number[] | null {
  const n = index ? index.length : wp.length / 3;
  let keep: number[] = [], any = false, air = false;
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [0, 1, 2].map((q) => (index ? index[t + q] : t + q));
    const hung = v.some((a, i) => {
      const b = v[(i + 1) % 3], up = Math.abs(wp[a * 3 + 1] - wp[b * 3 + 1]), top = wp[a * 3 + 1] > wp[b * 3 + 1] ? a : b;
      return up > 40 && up - Math.abs(was[a * 3 + 1] - was[b * 3 + 1]) > 35 && !house(top);
    });
    if (hung) any = true; else keep.push(...v);
  }
  for (let k = 0; k < wp.length / 3 && !air; k++) if (wp[k * 3 + 1] - ground(k) > 30 && !house(k)) air = true;
  if (!air) return any ? keep : null;
  const weld = welded(was), root = Int32Array.from({ length: weld.length }, (_, k) => k), find = (k: number) => { while (root[k] !== k) k = root[k] = root[root[k]]; return k; };
  for (let t = 0; t < keep.length; t += 3) { const a = find(weld[keep[t]]); root[find(weld[keep[t + 1]])] = a; root[find(weld[keep[t + 2]])] = a; }
  const piece = new Map<number, { fast: boolean; x0: number; x1: number; z0: number; z1: number }>();
  for (const k of keep) {
    const r = find(weld[k]), x = wp[k * 3], z = wp[k * 3 + 2]; let q = piece.get(r);
    if (!q) piece.set(r, (q = { fast: false, x0: x, x1: x, z0: z, z1: z }));
    if (q.fast) continue;
    q.x0 = Math.min(q.x0, x); q.x1 = Math.max(q.x1, x); q.z0 = Math.min(q.z0, z); q.z1 = Math.max(q.z1, z);
    if (q.x1 - q.x0 > 250 || q.z1 - q.z0 > 250 || wp[k * 3 + 1] - ground(k) < 30 || house(k)) q.fast = true;
  }
  const all = keep.length; keep = keep.filter((_, i) => piece.get(find(weld[keep[i - (i % 3)]]))!.fast);
  return any || keep.length < all ? keep : null;
}
