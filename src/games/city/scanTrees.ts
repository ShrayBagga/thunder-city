/**
 * Google's city has every tree as a melted lump. The clean-up (photoreal.ts) takes those away, and this remembers where
 * they stood and how high they were, so the game's own trees can stand there. Only while playing: nothing is kept.
 */
import { welded } from './learned';
import type { World } from './rocklin';

export interface ScanTree { x: number; y: number; r: number; h: number; size: number }

interface Top { x: number; y: number; h: number; leaf: number }

const CELL = 40, S = 15, key = (i: number, j: number) => i * 1000003 + j;
/** How wide a crown of that height is taken to be at first (game units). */
const crown = (h: number) => Math.max(14, Math.min(55, 8 + 0.28 * h));

export class ScanTrees {
  private at = new Map<number, ScanTree[]>(); // by 4 m squares
  private tops = new Map<number, Map<number, Top>>(); // what was taken away, by the same squares
  private seen = new Map<number, number>(); // the size of the finest piece of the city that has shown each square
  /** Goes up whenever a tree comes or goes. */
  version = 0;
  count = 0;

  /**
   * One piece of the city, `size` across, was cleaned. `pts` are the corners it has (x, y): where it knows better than a
   * coarser piece did. `tops` is what was taken away: x, y, height over the ground, and whether it's the colour of leaves (1 or 0). `place`: where its trunk can stand, if anywhere.
   */
  learn(size: number, pts: ArrayLike<number>, tops: number[], place: (x: number, y: number, r: number) => [number, number] | null) {
    const mine = new Set<number>(), again = new Set<number>(); // the squares it tells us about, and those whose trees are worked out anew
    for (let k = 0; k + 1 < pts.length; k += 2) {
      const i = Math.floor(pts[k] / CELL), j = Math.floor(pts[k + 1] / CELL), q = key(i, j), had = this.seen.get(q) ?? Infinity;
      if (mine.has(q) || had < size * 0.7) continue;
      mine.add(q);
      if (had > size * 1.4) { this.seen.set(q, size); this.tops.delete(q); } // sharper than what was known; else the piece next door, as sharp, saw this square too: both count
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) again.add(key(i + a, j + b));
    }
    if (!mine.size) return;
    // what was taken away, by squares of 1.5 m: the highest in each. A tree on the seam between two pieces is half in each, so it's kept and put together
    for (let k = 0; k + 3 < tops.length; k += 4) {
      const x = tops[k], y = tops[k + 1], h = tops[k + 2], q = key(Math.floor(x / CELL), Math.floor(y / CELL));
      if (!mine.has(q)) continue;
      const s = key(Math.floor(x / S), Math.floor(y / S)); let l = this.tops.get(q); if (!l) this.tops.set(q, (l = new Map()));
      const b = l.get(s); if (!b || b.h < h || (b.h === h && b.x < x)) l.set(s, { x, y, h, leaf: tops[k + 3] });
    }
    const old: ScanTree[] = [], top = new Map<number, Top>(), all: Top[] = [], wide = new Set<number>();
    for (const q of again) {
      const l = this.at.get(q); if (l) { old.push(...l); this.at.delete(q); this.count -= l.length; }
      const i = Math.round(q / 1000003), j = q - i * 1000003;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) wide.add(key(i + a, j + b));
    }
    for (const q of wide) for (const [s, t] of this.tops.get(q) ?? []) { const b = top.get(s); if (!b || b.h < t.h || (b.h === t.h && b.x < t.x)) top.set(s, t); }
    for (const t of top.values()) if (again.has(key(Math.floor(t.x / CELL), Math.floor(t.y / CELL)))) all.push(t);
    all.sort((a, b) => b.h - a.h || a.x - b.x || a.y - b.y);
    let changed = false; const lost: ScanTree[] = []; // (those that can't stand anywhere: their rims are no trees either)
    for (const t0 of all) {
      let x = t0.x, y = t0.y; const h = t0.h;
      if (h < 28 || h > 420) continue;
      const c = crown(h);
      const beside = (t: ScanTree) => (h < t.h * 0.8 ? Math.max(c * 0.95, crown(t.h) * 1.4) : Math.max(c, t.r) * 0.95); // (what's lower right beside a crown is its rim)
      if (this.near(x, y, beside) || lost.some((t) => Math.hypot(t.x - x, t.y - y) < beside(t))) continue;
      // how much of that crown is really there (a lamp post is a lone point), and where its middle is
      let n = 0, full = 0, sx = 0, sy = 0, leafy = 0; const R = Math.ceil(c / S), ci = Math.floor(x / S), cj = Math.floor(y / S);
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
        if (i * i + j * j > R * R) continue;
        full++; const q = top.get(key(ci + i, cj + j)); if (!q || q.h < h * 0.35) continue;
        n++; sx += q.x; sy += q.y; leafy += q.leaf;
      }
      const share = n / full; if (n < 3 && size < 1700) continue;
      if (leafy < n * 0.4) { lost.push({ x, y, r: c, h, size }); continue; } // an awning, a lorry, a sign
      x = x * 0.5 + (sx / n) * 0.5; y = y * 0.5 + (sy / n) * 0.5;
      // a tree that was here already stays where it stood, or the trees would jump as the city gets sharper (unless only its rim was known)
      const was = old.find((t) => Math.hypot(t.x - x, t.y - y) < 15);
      if (was) { x = was.x; y = was.y; }
      const r = Math.max(12, c * Math.min(1, 0.55 + share * 0.7));
      const to = place(x, y, r); if (!to || to[0] !== x || to[1] !== y) lost.push({ x, y, r, h, size }); if (!to) continue; [x, y] = to;
      if (this.near(x, y, (t) => Math.max(r, t.r) * 0.8)) continue;
      this.add({ x, y, r, h: was && Math.abs(was.h - h) < h * 0.25 ? was.h : h, size });
      if (!was) changed = true;
    }
    if (changed || old.length) this.version++;
  }
  add(t: ScanTree) {
    const q = key(Math.floor(t.x / CELL), Math.floor(t.y / CELL)), l = this.at.get(q);
    if (l) l.push(t); else this.at.set(q, [t]);
    this.count++;
  }
  private near(x: number, y: number, far: (t: ScanTree) => number) {
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) for (const t of this.at.get(key(i + a, j + b)) ?? []) if (Math.hypot(t.x - x, t.y - y) < far(t)) return true;
    return false;
  }
  /** Those for which `gone` says so are no longer needed (one of our own stands there after all). */
  drop(gone: (t: ScanTree) => boolean) {
    for (const [q, l] of this.at) { const k = l.filter((t) => !gone(t)); if (k.length !== l.length) { this.count += k.length - l.length; this.version++; if (k.length) this.at.set(q, k); else this.at.delete(q); } }
  }
  each(f: (t: ScanTree) => void) { for (const l of this.at.values()) for (const t of l) f(t); }
  /** The same trees on another piece of the map. */
  moved(to: (x: number, y: number) => [number, number]) {
    const s = new ScanTrees();
    this.each((t) => { const [x, y] = to(t.x, t.y); s.add({ ...t, x, y }); });
    for (const [q, size] of this.seen) { // (squares turn and shift a little: the middle of each will do)
      const i = Math.round(q / 1000003), j = q - i * 1000003, [x, y] = to((i + 0.5) * CELL, (j + 0.5) * CELL);
      s.seen.set(key(Math.floor(x / CELL), Math.floor(y / CELL)), size);
    }
    s.version = this.version + 1;
    return s;
  }
}

/** Our own trees that stand where the city has one too get the height it has there (`near`: which ones to look at, as places in w.trees). */
export function measureTrees(w: World, tops: number[], near: number[]) {
  const S = 15, top = new Map<number, number>(), T = w.trees;
  for (let k = 0; k + 3 < tops.length; k += 4) { const q = key(Math.floor(tops[k] / S), Math.floor(tops[k + 1] / S)); if (!(top.get(q)! >= tops[k + 2])) top.set(q, tops[k + 2]); }
  if (!top.size) return;
  const seen = (w.treeSeen?.length === w.treeH.length ? w.treeSeen : (w.treeSeen = new Uint8Array(w.treeH.length)));
  for (const t of near) {
    const x = T[t], y = T[t + 1], i = t / 3, R = Math.max(12, (T[t + 2] % 1000) * 0.6); let h = 0;
    if (w.frame.home && w.treeH[i] > 0 && !seen[i]) continue; // (the lidar measured it)
    for (let b = Math.floor((y - R) / S); b <= Math.floor((y + R) / S); b++) for (let a = Math.floor((x - R) / S); a <= Math.floor((x + R) / S); a++) h = Math.max(h, top.get(key(a, b)) ?? 0);
    if (h < 28 || h > 420) continue;
    if (!seen[i] || h > w.treeH[i]) w.treeH[i] = h; // (half of it can be on the next piece)
    seen[i] = 1;
  }
}

/** Each corner's value evened out with those it hangs together with (twice), the same for corners in the same place. */
export function smoothed(raw: Float32Array, weld: Int32Array, index: ArrayLike<number> | null): Float32Array {
  const n = raw.length, m = index ? index.length : n; let v = new Float32Array(n); const c = new Uint16Array(n);
  for (let k = 0; k < n; k++) { v[weld[k]] += raw[k]; c[weld[k]]++; }
  for (let k = 0; k < n; k++) if (c[k]) v[k] /= c[k];
  for (let pass = 0; pass < 2; pass++) {
    const s = new Float32Array(n), w = new Float32Array(n);
    for (let t = 0; t + 2 < m; t += 3) {
      const a = weld[index ? index[t] : t], b = weld[index ? index[t + 1] : t + 1], d = weld[index ? index[t + 2] : t + 2], f = (v[a] + v[b] + v[d]) / 3;
      s[a] += f; s[b] += f; s[d] += f; w[a]++; w[b]++; w[d]++;
    }
    for (let k = 0; k < n; k++) if (w[k]) s[k] /= w[k]; else s[k] = v[k];
    v = s;
  }
  const out = new Float32Array(n); for (let k = 0; k < n; k++) out[k] = v[weld[k]];
  return out;
}

/**
 * Flat pieces high up (a roof, a deck) the map doesn't have, as triangles of corners: at least `least` square units in one
 * plane. Leaves never lie like that. `high`: which corners stand above the ground, outside the mapped houses.
 */
export function flatTops(wp: ArrayLike<number>, index: ArrayLike<number> | null, weld: Int32Array, high: (k: number) => boolean, least = 4000): number[] {
  const n = index ? index.length : wp.length / 3, tris: number[] = [], N: number[] = [], A: number[] = [];
  for (let t = 0; t + 2 < n; t += 3) {
    const a = weld[index ? index[t] : t], b = weld[index ? index[t + 1] : t + 1], c = weld[index ? index[t + 2] : t + 2];
    if (!high(a) || !high(b) || !high(c)) continue;
    const ux = wp[b * 3] - wp[a * 3], uy = wp[b * 3 + 1] - wp[a * 3 + 1], uz = wp[b * 3 + 2] - wp[a * 3 + 2], vx = wp[c * 3] - wp[a * 3], vy = wp[c * 3 + 1] - wp[a * 3 + 1], vz = wp[c * 3 + 2] - wp[a * 3 + 2];
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z); if (!(l > 0)) continue;
    if (y < 0) { x = -x; y = -y; z = -z; }
    if (y / l < 0.86) continue; // up to 30°
    tris.push(a, b, c); N.push(x / l, y / l, z / l); A.push(l / 2);
  }
  const m = A.length; if (!m) return [];
  const by = new Map<number, number[]>(), edge = (a: number, b: number) => Math.min(a, b) * 4194304 + Math.max(a, b);
  for (let t = 0; t < m; t++) for (let e = 0; e < 3; e++) { const q = edge(tris[t * 3 + e], tris[t * 3 + ((e + 1) % 3)]), l = by.get(q); if (l) l.push(t); else by.set(q, [t]); }
  const done = new Uint8Array(m), out: number[] = [];
  for (const s of Array.from({ length: m }, (_, i) => i).sort((a, b) => A[b] - A[a])) { // from the biggest: what lies in its plane
    if (done[s]) continue;
    const nx = N[s * 3], ny = N[s * 3 + 1], nz = N[s * 3 + 2], o = tris[s * 3], d = nx * wp[o * 3] + ny * wp[o * 3 + 1] + nz * wp[o * 3 + 2], got = [s]; let area = 0; done[s] = 1;
    for (let h = 0; h < got.length; h++) {
      const t = got[h]; area += A[t];
      for (let e = 0; e < 3; e++) for (const q of by.get(edge(tris[t * 3 + e], tris[t * 3 + ((e + 1) % 3)]))!) {
        if (done[q] || N[q * 3] * nx + N[q * 3 + 1] * ny + N[q * 3 + 2] * nz < 0.985) continue; // within 10°
        let off = 0; for (let v = 0; v < 3; v++) { const k = tris[q * 3 + v] * 3; off = Math.max(off, Math.abs(nx * wp[k] + ny * wp[k + 1] + nz * wp[k + 2] - d)); }
        if (off > 6) continue; // and 60 cm
        done[q] = 1; got.push(q);
      }
    }
    if (area >= least && got.length >= 4) for (const t of got) out.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]);
  }
  return out;
}

/**
 * What's left of a crown up in the air once the rest went: a few square metres at most, 2.5 m up or more, joined to nothing
 * (`skip`: triangles that go anyway). Not at the edge of the piece, where what it's joined to may be in the next one.
 */
export function crumbs(wp: ArrayLike<number>, index: ArrayLike<number> | null, weld: ArrayLike<number>, low: (k: number) => number, skip: (t: number) => boolean, most = 900): Set<number> {
  const n = index ? index.length : wp.length / 3, up = new Int32Array(wp.length / 3).map((_, i) => i), out = new Set<number>();
  const find = (a: number) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; }, at = (t: number) => weld[index ? index[t] : t];
  for (let t = 0; t + 2 < n; t += 3) if (!skip(t)) { const a = find(at(t)); up[find(at(t + 1))] = a; up[find(at(t + 2))] = a; }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let t = 0; t < n; t++) { const k = at(t) * 3; x0 = Math.min(x0, wp[k]); x1 = Math.max(x1, wp[k]); z0 = Math.min(z0, wp[k + 2]); z1 = Math.max(z1, wp[k + 2]); }
  const of = new Map<number, { t: number[]; area: number; fine: boolean }>();
  for (let t = 0; t + 2 < n; t += 3) {
    if (skip(t)) continue;
    const a = at(t) * 3, b = at(t + 1) * 3, c = at(t + 2) * 3, r = find(at(t)); let g = of.get(r); if (!g) of.set(r, (g = { t: [], area: 0, fine: true })); if (!g.fine) continue;
    const ux = wp[b] - wp[a], uy = wp[b + 1] - wp[a + 1], uz = wp[b + 2] - wp[a + 2], vx = wp[c] - wp[a], vy = wp[c + 1] - wp[a + 1], vz = wp[c + 2] - wp[a + 2];
    g.t.push(t); g.area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    g.fine = g.area < most && [a, b, c].every((k) => wp[k + 1] - low(k / 3) > 25 && wp[k] > x0 + 5 && wp[k] < x1 - 5 && wp[k + 2] > z0 + 5 && wp[k + 2] < z1 - 5);
  }
  for (const g of of.values()) if (g.fine) for (const t of g.t) out.add(t);
  return out;
}

/**
 * Where a tree stood against a house, the city has its leaves hanging from the roof's edge out to the lawn, and no wall; and
 * where it hung over the roof, leaves lie on it. That skin becomes the wall and the roof: a wall straight down from the roof's
 * edge, with lawn at its foot, in the colours one sees of them right round it (`rgb`: in the middle of a triangle; its edges are dark seams). `kind`: is a corner a bit of real wall (1), of
 * real roof (2), of the ground (3) or none (0); `pressed`: was it foliage that went down onto a roof; `low`: the ground there.
 * `may`: is that one to be done at all; `most`: how high a wall may stand there (a corner left up in a crown is no wall's top: that piece lies down). Returns the triangles it takes the place of (by their place in the index), and the new ones (x, y, z and a colour per corner).
 */
export function underTrees(wp: ArrayLike<number>, was: ArrayLike<number>, index: ArrayLike<number> | null, kind: (k: number) => 0 | 1 | 2 | 3, pressed: (k: number) => boolean, rgb: (a: number, b: number, c: number) => [number, number, number], low: (k: number) => number, may: (v: number[]) => boolean = () => true, most: (k: number) => number = () => Infinity): { at: number[]; pos: number[]; col: number[] } {
  const n = index ? index.length : wp.length / 3, at: number[] = [], roof: boolean[] = [], G = 25, pos: number[] = [], col: number[] = [];
  const sank = (k: number) => was[k * 3 + 1] - wp[k * 3 + 1] > 25;
  for (let t = 0; t + 2 < n; t += 3) {
    const v = [0, 1, 2].map((q) => (index ? index[t + q] : t + q)); if (!v.some(sank) || !may(v) || !v.every((k) => Number.isFinite(low(k)))) continue; // (no ground known there: leave it)
    const y = v.map((k) => wp[k * 3 + 1]), up = Math.max(...y) - Math.min(...y), o = v.map((k) => was[k * 3 + 1]);
    if (v.every((k) => sank(k) && pressed(k)) && up < 25) { at.push(t); roof.push(true); } else if (up >= 25 && (up - (Math.max(...o) - Math.min(...o)) >= 12 || v.every(sank))) { at.push(t); roof.push(false); }
  }
  if (!at.length) return { at, pos, col };
  // the colours there are, by squares of 2.5 m: what most of it is in plain light, not the windows and the shade among it
  const seen = [1, 2, 3].map(() => ({ m: new Map<number, number[][]>(), all: [] as number[][] }));
  const taken = new Map(at.map((t, i) => [t, roof[i]]));
  for (let t = 0; t + 2 < n; t += 3) {
    if (taken.has(t)) continue;
    const [a, b, c] = [0, 1, 2].map((q) => (index ? index[t + q] : t + q)), q = kind(a); if (!q || kind(b) !== q || kind(c) !== q) continue;
    const { m, all } = seen[q - 1], at_ = key(Math.floor((wp[a * 3] + wp[b * 3] + wp[c * 3]) / 3 / G), Math.floor((wp[a * 3 + 2] + wp[b * 3 + 2] + wp[c * 3 + 2]) / 3 / G)), l = m.get(at_), x = rgb(a, b, c);
    if (l) l.push(x); else m.set(at_, [x]);
    all.push(x);
  }
  const plain = (l: number[][]) => {
    const v = [...l].sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]), w = v.slice(Math.floor(v.length * 0.65), Math.max(Math.floor(v.length * 0.65) + 1, Math.ceil(v.length * 0.95)));
    return [0, 1, 2].map((e) => w.reduce((t, x) => t + x[e], 0) / w.length);
  };
  const anywhere = seen.map(({ all }) => (all.length ? plain(all) : null)), known = new Map<number, number[] | null>();
  const colour = (k: number, q: number): number[] | null => {
    const i = Math.floor(wp[k * 3] / G), j = Math.floor(wp[k * 3 + 2] / G), at_ = key(i, j) * 3 + q; let c = known.get(at_); if (c !== undefined) return c;
    const { m } = seen[q], l: number[][] = [];
    for (let r = 0; r <= 5 && l.length < 8; r++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (Math.max(Math.abs(a), Math.abs(b)) === r) l.push(...(m.get(key(i + a, j + b)) ?? []));
    c = l.length >= 3 ? plain(l) : anywhere[q];
    known.set(at_, c); return c;
  };
  const weld = welded(Float32Array.from(wp)), id = (k: number) => weld[k];
  // a wall hangs from something: corners that no piece of the house left standing has, stand alone
  const bits = crumbs(wp, index, weld, low, (t) => taken.get(t) === false), held = new Set<number>(), lone = new Set<number>();
  for (let t = 0; t + 2 < n; t += 3) if (taken.get(t) !== false && !bits.has(t)) { const v = [0, 1, 2].map((q) => (index ? index[t + q] : t + q)); if (v.every((k) => wp[k * 3 + 1] - low(k) > 12 && wp[k * 3 + 1] <= most(k))) for (const k of v) held.add(id(k)); }
  for (const [t, flat] of taken) if (!flat) for (let q = 0; q < 3; q++) { const k = index ? index[t + q] : t + q; if (!held.has(id(k))) lone.add(id(k)); }
  const top = (k: number) => (wp[k * 3 + 1] > most(k) || lone.has(id(k)) ? low(k) : wp[k * 3 + 1]), foot = (c: number[]) => c.map((x) => x * 0.82); // (darker where it meets the ground)
  const up = (k: number) => top(k) - low(k) > 12, edges = new Map<string, number>(), edge = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  at.forEach((t, i) => { if (!roof[i]) for (let q = 0; q < 3; q++) { const e = edge(id(index ? index[t + q] : t + q), id(index ? index[t + (q + 1) % 3] : t + (q + 1) % 3)); edges.set(e, (edges.get(e) ?? 0) + 1); } });
  const put = (k: number, y: number, c: number[]) => { pos.push(wp[k * 3], y, wp[k * 3 + 2]); col.push(...c); };
  const out: number[] = [...bits];
  at.forEach((t, i) => {
    if (bits.has(t)) return;
    const v = [0, 1, 2].map((q) => (index ? index[t + q] : t + q)), c = v.map((k) => (roof[i] ? colour(k, 1) ?? colour(k, 0) : colour(k, 0) ?? colour(k, 1)));
    if (!c.every((x) => x !== null)) return;
    out.push(t);
    const T = [0, 1, 2].filter((q) => up(v[q])), B = [0, 1, 2].filter((q) => !up(v[q]));
    if (roof[i] || !T.length || !B.length) { v.forEach((k, q) => put(k, roof[i] ? wp[k * 3 + 1] : top(k), (!roof[i] && !T.length && colour(k, 2)) || c[q]!)); return; }
    const g = v.map((k, q) => colour(k, 2) ?? c[q]!);
    if (T.length === 2) { // the wall under the roof's edge
      const [a, b] = T, A = v[a], Z = v[b], ca = c[a]!, cb = c[b]!;
      put(A, top(A), ca); put(Z, top(Z), cb); put(Z, low(Z), foot(cb)); put(A, top(A), ca); put(Z, low(Z), foot(cb)); put(A, low(A), foot(ca));
    }
    for (const q of v.keys()) put(v[q], T.includes(q) ? low(v[q]) : top(v[q]), g[q]); // the lawn at its foot
    for (const a of T) for (const b of B) if (edges.get(edge(id(v[a]), id(v[b]))) === 1) { put(v[a], top(v[a]), c[a]!); put(v[a], low(v[a]), foot(c[a]!)); put(v[b], top(v[b]), foot(c[a]!)); } // where the next piece isn't one of these: no gap
  });
  return { at: out, pos, col };
}
