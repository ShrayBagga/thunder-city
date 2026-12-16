/**
 * Bends a car's own metal round what it hit (dents.ts says what, where and how deep). Where something went in, the
 * panels are cut into small enough pieces to take its shape, the skin is laid onto it, what's behind is squeezed up
 * rather than poking through, the bonnet buckles, the wheels are pushed back whole and the glass there breaks.
 *
 * Plain arrays in the car's own space (x forward, y up, z to the side; y = 0 the road): no three.js in here.
 */
import { face, type Dent } from './dents';
import type { CarKind } from './sim';

export interface Piece {
  pos: Float32Array; nor: Float32Array;
  uv?: Float32Array; col?: Float32Array; colN?: number;
  /** How battered each point is: 0 as new … 1 scraped to the metal; 2 and up: broken (a lamp that's out, a bullet's hole). */
  hurt: Float32Array;
  ix: Uint32Array;
  /** Points and indices in use: the arrays have room to grow. */
  n: number; m: number;
  glass: boolean; lamp: boolean;
  /** Something in it has moved since it was last drawn. */
  changed: boolean;
}
export interface Wheel { x: number; z: number; r: number; half: number }

/** The cars' wheels, measured from their models: front and back axle, how far out (front, back), how big (front, back), half their width. */
const WHEELS: Record<CarKind, [number, number, number, number, number, number, number]> = {
  sedan: [14.65, -13.75, 8, 8, 3.32, 3.32, 1.2], hatch: [13.35, -13.6, 7.8, 7.8, 3.2, 3.2, 1.1], suv: [14.3, -12.9, 8.1, 8.1, 3.45, 3.45, 1.2], sports: [14.5, -13, 8.35, 8.1, 3.5, 3.5, 1.5],
  pickup: [18.8, -15.6, 9, 9, 4.6, 4.6, 2], van: [15.9, -14.3, 8.3, 8.3, 3.65, 3.65, 1.2], taxi: [16, -13.55, 8.3, 8.3, 3.45, 3.45, 1.2], police: [15.4, -13, 7.45, 7.45, 3.15, 3.15, 1.3],
  selva: [13.5, -15, 8.85, 9, 3.65, 3.72, 1.7], goblin: [12.4, -14.3, 8.3, 9.3, 3.5, 4.2, 1.8],
};
export const wheelsOf = (kind: CarKind): Wheel[] => { const [xf, xb, zf, zb, rf, rb, half] = WHEELS[kind]; return [1, -1].flatMap((s) => [{ x: xf, z: zf * s, r: rf, half }, { x: xb, z: zb * s, r: rb, half }]); };

/** The same for every copy of a point, whatever part it's in: value noise, −1 … 1. */
function noise(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k;
  const at = (a: number, b: number, c: number) => { let n = Math.imul(i + a, 374761393) ^ Math.imul(j + b, 668265263) ^ Math.imul(k + c, 2147483647 ^ 0x5bd1e995); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1; };
  const u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g), w = h * h * (3 - 2 * h), mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v), mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
}
const ease = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const CELL = 0.8, ROWS = 28;

/** One thing pressed into the car: how any point of it moves. */
class Stamp {
  private ux: number; private uz: number;
  /** How far to the side it matters, and how far in. */
  readonly side: number; readonly deep: number;
  private cols: number; private skin: Float32Array;
  constructor(readonly q: Dent) {
    this.ux = Math.cos(q.a); this.uz = Math.sin(q.a);
    const ext = q.h !== undefined ? Math.min(q.r * 0.97, q.r) : Math.max(q.sl, q.sr);
    this.side = Math.min(34, ext + (q.by === 'shot' ? 0.5 : 1 + q.d * 1.6)); this.deep = q.by === 'shot' ? 0.8 : 1.5 + q.d * 2.3;
    this.cols = Math.ceil((this.side * 2) / CELL) + 2;
    this.skin = new Float32Array(this.cols * ROWS).fill(1e6);
  }
  /** A point as the thing sees it: along the way it goes in, and to the side. */
  along(x: number, z: number) { return (x - this.q.x) * this.ux + (z - this.q.y) * this.uz; }
  aside(x: number, z: number) { return -(x - this.q.x) * this.uz + (z - this.q.y) * this.ux; }
  /** Where its face is, `s` to the side and at height `y`. */
  front(s: number, y: number): number {
    const q = this.q;
    if (q.h !== undefined) return -face(q, Math.hypot(s, y - q.h));
    const over = y - q.hi; // (a bumper: rounded off at the top)
    return -face(q, s) - (over > 0 ? over * 1.4 + over * over * 0.15 : 0);
  }
  touches(x: number, y: number, z: number): boolean {
    const s = this.aside(x, z); if (Math.abs(s) > this.side) return false;
    const f = this.front(s, y), al = this.along(x, z);
    return al < f + this.deep && f > -this.q.d - 3;
  }
  /** Whether a triangle may be near it, however big it is. */
  meets(P: Float32Array, a: number, b: number, c: number): boolean {
    const q = this.q, s0 = this.aside(P[a], P[a + 2]), s1 = this.aside(P[b], P[b + 2]), s2 = this.aside(P[c], P[c + 2]);
    if (Math.min(s0, s1, s2) > this.side || Math.max(s0, s1, s2) < -this.side) return false;
    if (Math.min(this.along(P[a], P[a + 2]), this.along(P[b], P[b + 2]), this.along(P[c], P[c + 2])) > this.deep) return false;
    return q.h === undefined || (Math.min(P[a + 1], P[b + 1], P[c + 1]) < q.h + this.side && Math.max(P[a + 1], P[b + 1], P[c + 1]) > q.h - this.side);
  }
  /** Notes where the skin is: what it meets first, going in. */
  see(x: number, y: number, z: number) {
    const s = this.aside(x, z), i = Math.floor((s + this.side) / CELL), j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= this.cols || j >= ROWS) return;
    const al = this.along(x, z), k = j * this.cols + i; if (al < this.skin[k]) this.skin[k] = al;
  }
  /** Once everything's been seen: a smooth skin with no holes in it. */
  settle() {
    const { cols, skin } = this, get = (A: Float32Array, i: number, j: number) => A[Math.max(0, Math.min(ROWS - 1, j)) * cols + Math.max(0, Math.min(cols - 1, i))];
    for (let pass = 0; pass < 2; pass++) { const was = skin.slice(); for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) if (was[j * cols + i] > 9e5) { let m = 1e6; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) m = Math.min(m, get(was, i + a, j + b)); skin[j * cols + i] = m; } }
    const low = skin.slice(); for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) low[j * cols + i] = Math.min(get(skin, i, j - 1), get(skin, i, j), get(skin, i, j + 1)); // (the edge of a bonnet goes with the bumper under it)
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) { let t = 0, n = 0; for (let a = -1; a <= 1; a++) { const v = get(low, i + a, j), w = a ? 1 : 2; if (v < 9e5) { t += v * w; n += w; } } skin[j * cols + i] = n ? t / n : 1e6; }
  }
  private skinAt(s: number, y: number): number {
    const u = (s + this.side) / CELL - 0.5, v = y / CELL - 0.5, i = Math.max(0, Math.min(this.cols - 2, Math.floor(u))), j = Math.max(0, Math.min(ROWS - 2, Math.floor(v))), f = Math.max(0, Math.min(1, u - i)), g = Math.max(0, Math.min(1, v - j));
    const A = this.skin, k = j * this.cols + i; let t = 0, n = 0;
    for (const [o, w] of [[k, (1 - f) * (1 - g)], [k + 1, f * (1 - g)], [k + this.cols, (1 - f) * g], [k + this.cols + 1, f * g]]) if (w > 0 && A[o] < 9e5) { t += A[o] * w; n += w; }
    return n ? t / n : 1e6;
  }
  readonly out = [0, 0, 0]; moved = 0; worn = 0;
  /** Where a point goes (`out`), how far that is (`moved`) and how scraped it gets (`worn`). */
  move(x: number, y: number, z: number, plain = false) {
    const o = this.out, q = this.q; o[0] = x; o[1] = y; o[2] = z; this.moved = 0; this.worn = 0;
    const s = this.aside(x, z); if (Math.abs(s) > this.side) return;
    const al = this.along(x, z), f = this.front(s, y); if (al > f + this.deep * 1.2) return;
    const E = this.skinAt(s, y), D = Math.max(0, f - E), M = 0.35 + D * 1.25, p = al - E, all = D + M;
    if (D < 0.01 && al >= f) return;
    if (p >= all && al >= f) return;
    let to = p > 0 ? f + (M * p) / all : f + Math.max(-0.12, 0.1 * p);
    if (to < al && al >= f) to = al;
    const w = Math.max(0, Math.min(1, p / all)), shot = q.by === 'shot';
    let up = 0;
    if (!plain && !shot && D > 0.25) {
      // off the thing itself the metal is creased; a bonnet folds up in the middle
      const off = ease(0, 1.2, al > f ? p : 0) + ease(0, 1.5, Math.abs(s) - Math.max(s < 0 ? q.sl : q.sr, 0)), rough = Math.min(0.55, D * 0.085) * Math.min(1, off) * (1 - w * w);
      const sign = noise(x * 0.55 + 7, y * 0.55, z * 0.55), fine = noise(x * 1.3, y * 1.3 + 31, z * 1.3);
      to = Math.max(f - 0.1, to + rough * (sign * 0.9 + fine * 0.45 + 0.25 * Math.sin(p * 2.3 + sign * 3)));
      up = Math.min(2.4, D * 0.3) * Math.sin(Math.PI * Math.sqrt(w)) ** 2 * ease(5.2, 7.6, y) * (1 - ease(9.5, 12, y)) * (0.8 + 0.5 * sign);
    }
    const by = to - al; o[0] = x + by * this.ux; o[1] = y + up; o[2] = z + by * this.uz;
    this.moved = Math.hypot(by, up);
    const ext = s < 0 ? q.sl : q.sr, on = q.h !== undefined ? Math.hypot(s, y - q.h) < q.r : Math.abs(s) < ext + 0.4;
    if (shot) this.worn = Math.hypot(s, y - q.h!) < q.r * 0.75 ? 3 : 0.8 * (1 - ease(q.r, q.r * 2.2, Math.hypot(s, y - q.h!)));
    else if (q.by !== 'blast' && al < f + 0.25) this.worn = on ? 0.75 + 0.25 * noise(x * 2, y * 2, z * 2) : 0.55 * (1 - ease(0.2, 1.4 + q.d * 0.4, Math.abs(s) - ext));
  }
}

function grow(p: Piece, n: number, m: number) {
  const more = (A: Float32Array, k: number) => { if (A.length >= n * k) return A; const B = new Float32Array(Math.ceil(n * 1.3) * k); B.set(A); return B; };
  if (p.pos.length < n * 3) { p.pos = more(p.pos, 3); p.nor = more(p.nor, 3); p.hurt = more(p.hurt, 1); if (p.uv) p.uv = more(p.uv, 2); if (p.col) p.col = more(p.col, p.colN!); }
  if (p.ix.length < m) { const I = new Uint32Array(Math.ceil(m * 1.3)); I.set(p.ix); p.ix = I; }
}

/** Cuts the triangles round the dent until none has a side longer than `fine` where it matters (`coarse` further off). Points shared by two parts are cut alike, so no gaps open up. */
function cut(p: Piece, st: Stamp, fine: number, coarse: number) {
  const q = st.q, tip = q.h !== undefined || q.r > 0 ? Math.max(q.r, 0.4) + 1.2 : 0;
  for (let pass = 0; pass < 10; pass++) {
    const P = p.pos, I = p.ix, mids = new Map<number, number>(), todo: number[] = [];
    let n = p.n;
    const split = (a: number, b: number): number => { // the middle of this side, if it has to be cut: −1 if not
      const x = (P[a * 3] + P[b * 3]) / 2, y = (P[a * 3 + 1] + P[b * 3 + 1]) / 2, z = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
      const l2 = (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
      if (l2 < fine * fine || !st.meets(P, a * 3, b * 3, b * 3)) return -1;
      const s = st.aside(x, z), r = q.h !== undefined ? Math.hypot(s, y - q.h) : Math.abs(s), long = r < tip || (tip && l2 > 4 * (r - tip) * (r - tip) * 1.2) ? fine : coarse;
      if (l2 < long * long) return -1;
      const key = a < b ? a * 4194304 + b : b * 4194304 + a; let v = mids.get(key);
      if (v === undefined) { v = n++; mids.set(key, v); }
      return v;
    };
    for (let t = 0; t < p.m; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2]; if (!st.meets(P, a * 3, b * 3, c * 3)) continue;
      const ab = split(a, b), bc = split(b, c), ca = split(c, a);
      if (ab >= 0 || bc >= 0 || ca >= 0) todo.push(t, ab, bc, ca);
    }
    if (!todo.length || n > 260000) return;
    grow(p, n, p.m + todo.length * 3);
    const A = p.pos, N = p.nor, J = p.ix;
    for (const [key, v] of mids) {
      const a = Math.floor(key / 4194304), b = key % 4194304;
      for (let k = 0; k < 3; k++) { A[v * 3 + k] = (A[a * 3 + k] + A[b * 3 + k]) / 2; N[v * 3 + k] = N[a * 3 + k] + N[b * 3 + k]; }
      const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1; for (let k = 0; k < 3; k++) N[v * 3 + k] /= l;
      if (p.uv) for (let k = 0; k < 2; k++) p.uv[v * 2 + k] = (p.uv[a * 2 + k] + p.uv[b * 2 + k]) / 2;
      if (p.col) for (let k = 0; k < p.colN!; k++) p.col[v * p.colN! + k] = (p.col[a * p.colN! + k] + p.col[b * p.colN! + k]) / 2;
      p.hurt[v] = (p.hurt[a] + p.hurt[b]) / 2;
    }
    p.n = n;
    const d2 = (a: number, b: number) => (A[a * 3] - A[b * 3]) ** 2 + (A[a * 3 + 1] - A[b * 3 + 1]) ** 2 + (A[a * 3 + 2] - A[b * 3 + 2]) ** 2;
    for (let i = 0; i < todo.length; i += 4) {
      const t = todo[i]; let a = J[t], b = J[t + 1], c = J[t + 2], ab = todo[i + 1], bc = todo[i + 2], ca = todo[i + 3];
      const put = (first: boolean, x: number, y: number, z: number) => { const o = first ? t : p.m; J[o] = x; J[o + 1] = y; J[o + 2] = z; if (!first) p.m += 3; };
      const k = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
      if (k === 3) { put(true, a, ab, ca); put(false, ab, b, bc); put(false, ca, bc, c); put(false, ab, bc, ca); continue; }
      while (k === 1 ? ab < 0 : ca >= 0) { [a, b, c] = [b, c, a]; [ab, bc, ca] = [bc, ca, ab]; } // turned so that the cut sides come first
      if (k === 1) { put(true, a, ab, c); put(false, ab, b, c); continue; }
      put(true, ab, b, bc);
      if (d2(a, bc) < d2(ab, c)) { put(false, a, ab, bc); put(false, a, bc, c); } else { put(false, a, ab, c); put(false, ab, bc, c); }
    }
  }
}

/** Presses `q` into the car: all its pieces at once. `fine`: how small to cut the metal where it takes the thing's shape. */
export function dent(parts: Piece[], q: Dent, wheels: Wheel[], fine = 0.5): void {
  const st = new Stamp(q), shot = q.by === 'shot', coarse = fine * 2.1;
  // which pieces are near it at all
  const hit = parts.filter((p) => { for (let i = 0; i < p.m; i += 3) if (st.meets(p.pos, p.ix[i] * 3, p.ix[i + 1] * 3, p.ix[i + 2] * 3)) return true; return false; });
  for (const p of hit) cut(p, st, shot ? Math.min(0.28, fine) : fine, shot ? 0.6 : coarse);
  for (const p of hit) { // where the skin is
    const P = p.pos, I = p.ix;
    for (let t = 0; t < p.m; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      if (!st.touches(P[a], P[a + 1], P[a + 2]) && !st.touches(P[b], P[b + 1], P[b + 2]) && !st.touches(P[c], P[c + 1], P[c + 2])) continue;
      const long = Math.max(Math.abs(P[a] - P[b]) + Math.abs(P[a + 1] - P[b + 1]) + Math.abs(P[a + 2] - P[b + 2]), Math.abs(P[a] - P[c]) + Math.abs(P[a + 1] - P[c + 1]) + Math.abs(P[a + 2] - P[c + 2])), k = Math.max(1, Math.min(12, Math.ceil(long / 0.6)));
      for (let i = 0; i <= k; i++) for (let j = 0; i + j <= k; j++) { const u = i / k, v = j / k, w = 1 - u - v; st.see(P[a] * w + P[b] * u + P[c] * v, P[a + 1] * w + P[b + 1] * u + P[c + 1] * v, P[a + 2] * w + P[b + 2] * u + P[c + 2] * v); }
    }
  }
  st.settle();
  // wheels go back whole: as far as what hit them, or what they're bolted to, pushes
  const ux = Math.cos(q.a), uz = Math.sin(q.a), push = wheels.map((w) => {
    if (q.h !== undefined) return 0;
    st.move(w.x, w.r, w.z, true); const own = st.moved, s = st.aside(w.x, w.z);
    let d = own; for (const t of [-0.8, 0, 0.8]) { const lat = s + t * (Math.abs(uz) * w.r + Math.abs(ux) * w.half); d = Math.max(d, st.front(lat, w.r) - (st.along(w.x, w.z) - Math.abs(ux) * w.r * Math.sqrt(1 - t * t * uz * uz) - Math.abs(uz) * w.half)); }
    return d > 0.05 ? d : 0;
  });
  for (const p of hit) {
    const P = p.pos, N = p.nor, n = p.n, gone = p.glass ? new Uint8Array(n) : null, o = st.out;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      let on = -1; for (let k = 0; k < wheels.length; k++) { const w = wheels[k]; if (Math.abs(z - w.z) < w.half + 0.35 && (x - w.x) ** 2 + (y - w.r) ** 2 < (w.r + 0.12) ** 2) on = k; }
      if (on >= 0 && !shot) { const d = push[on]; if (d) { const w = wheels[on], t = Math.min(0.3, d * 0.05) * Math.sign(w.z) * (ux < 0 ? 1 : -1), c = Math.cos(t), s = Math.sin(t), X = x - w.x, Z = z - w.z; P[i * 3] = w.x + X * c - Z * s + ux * d; P[i * 3 + 2] = w.z + X * s + Z * c + uz * d; const a = N[i * 3], b = N[i * 3 + 2]; N[i * 3] = a * c - b * s; N[i * 3 + 2] = a * s + b * c; p.changed = true; } continue; }
      st.move(x, y, z); if (!st.moved && !st.worn) continue;
      const X = o[0], Y = o[1], Z = o[2], d = st.moved, worn = st.worn * (st.worn > 1 || shot ? 1 : ease(0.1, 0.6, -(N[i * 3] * ux + N[i * 3 + 2] * uz))); p.changed = true; // (scraped where it faced the thing)
      if (d > 1e-4) { // the surface there turns as its two directions do
        const a = N[i * 3], b = N[i * 3 + 1], c = N[i * 3 + 2], e = 0.12; let tx: number, ty: number, tz: number;
        if (Math.abs(b) < 0.8) { const l = Math.hypot(a, c); tx = c / l; ty = 0; tz = -a / l; } else { const l = Math.hypot(b, c); tx = 0; ty = -c / l; tz = b / l; }
        const sx = b * tz - c * ty, sy = c * tx - a * tz, sz = a * ty - b * tx;
        const v = (k: number, f: number) => { const g = k ? f * e : 0, h = k ? 0 : f * e; st.move(x + tx * g + sx * h, y + ty * g + sy * h, z + tz * g + sz * h); return [o[0], o[1], o[2]]; };
        const t1 = v(1, 1), t0 = v(1, -1), s1 = v(0, 1), s0 = v(0, -1), ax = t1[0] - t0[0], ay = t1[1] - t0[1], az = t1[2] - t0[2], bx = s1[0] - s0[0], by = s1[1] - s0[1], bz = s1[2] - s0[2];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz);
        if (l > 1e-4) { nx /= l; ny /= l; nz /= l; N[i * 3] = nx; N[i * 3 + 1] = ny; N[i * 3 + 2] = nz; }
      }
      P[i * 3] = X; P[i * 3 + 1] = Y; P[i * 3 + 2] = Z;
      p.hurt[i] = p.lamp && d > 0.8 ? 2 : Math.max(p.hurt[i], worn);
      if (gone && (d > 0.6 || worn > 2)) gone[i] = 1;
    }
    if (gone) { let m = 0; const I = p.ix; for (let t = 0; t < p.m; t += 3) { if (gone[I[t]] || gone[I[t + 1]] || gone[I[t + 2]]) continue; I[m] = I[t]; I[m + 1] = I[t + 1]; I[m + 2] = I[t + 2]; m += 3; } if (m !== p.m) { p.m = m; p.changed = true; } }
  }
}

/** A piece of a car to bend, copied from its arrays. */
export function piece(src: { pos: ArrayLike<number>; nor: ArrayLike<number>; uv?: ArrayLike<number>; col?: ArrayLike<number>; colN?: number; ix?: ArrayLike<number> | null; glass?: boolean; lamp?: boolean }): Piece {
  const n = src.pos.length / 3, ix = src.ix ? Uint32Array.from(src.ix) : Uint32Array.from({ length: n }, (_, i) => i);
  return { pos: Float32Array.from(src.pos), nor: Float32Array.from(src.nor), uv: src.uv && Float32Array.from(src.uv), col: src.col && Float32Array.from(src.col), colN: src.colN, hurt: new Float32Array(n), ix, n, m: ix.length, glass: !!src.glass, lamp: !!src.lamp, changed: false };
}

/** What a car has been through since it was last bent. `from`: its body as new, the first time. */
export interface Bend { id: string; kind: CarKind; dents: Dent[]; fine: number; /** Bumpers it has lost: 1 front, 2 back. */ lost: number; from?: (Parameters<typeof piece>[0] & { name: string })[] }
/** The pieces that changed (`i`: which), just as long as they need to be. */
export interface Bent { id: string; parts: { i: number; pos: Float32Array; nor: Float32Array; uv?: Float32Array; col?: Float32Array; colN?: number; hurt: Float32Array; ix: Uint32Array }[] }

/** Keeps the dented cars' bodies between crashes. */
export class Bender {
  private all = new Map<string, { parts: Piece[]; names: string[]; lost: number }>();
  drop(id: string) { this.all.delete(id); }
  bend(m: Bend): Bent {
    let b = this.all.get(m.id);
    if (!b) { const from = m.from ?? []; this.all.set(m.id, b = { parts: from.map(piece), names: from.map((p) => p.name), lost: 0 }); }
    for (const q of m.dents) dent(b.parts, q, wheelsOf(m.kind), m.fine);
    if (m.lost !== b.lost) { b.lost = m.lost; this.bumpers(b.parts, b.names, m.lost); }
    const parts: Bent['parts'] = [];
    b.parts.forEach((p, i) => {
      if (!p.changed) return;
      p.changed = false;
      parts.push({ i, pos: p.pos.slice(0, p.n * 3), nor: p.nor.slice(0, p.n * 3), uv: p.uv?.slice(0, p.n * 2), col: p.col?.slice(0, p.n * p.colN!), colN: p.colN, hurt: p.hurt.slice(0, p.n), ix: p.ix.slice(0, p.m) });
    });
    return { id: m.id, parts };
  }
  /** The drawn cars' bumpers are parts of their own: off with them. */
  private bumpers(parts: Piece[], names: string[], lost: number) {
    let L = 0; for (const p of parts) for (let j = 0; j < p.n; j++) L = Math.max(L, p.pos[j * 3]);
    L -= 1.8;
    parts.forEach((p, i) => {
      if (names[i] !== 'trim' && names[i] !== 'plate') return;
      let n = 0;
      for (let t = 0; t < p.m; t += 3) { const at = p.ix[t] * 3, x = p.pos[at]; if (p.pos[at + 1] < 5.4 && ((lost & 1 && x > L) || (lost & 2 && x < -L))) continue; for (let j = 0; j < 3; j++) p.ix[n++] = p.ix[t + j]; }
      if (n !== p.m) { p.m = n; p.changed = true; }
    });
  }
}
