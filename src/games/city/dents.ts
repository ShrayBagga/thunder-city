/**
 * What a crash does to a car. There's no damage level: whatever it ran into is pressed into it, in its own shape (a
 * pole leaves a pole's groove, a wall a flat face, the corner of a house a wedge, another car that car's bumper), and
 * what got crushed is what stops working: the engine where it sits, the wheels it bent. crumple.ts bends the metal.
 *
 * A dent is kept as the car sees it: x forward, y to the side, `a` the way it was pushed in.
 */

import type { Car } from './sim';

export type Hit = 'pole' | 'wall' | 'corner' | 'car' | 'blast' | 'shot';
export interface Dent {
  by: Hit;
  /** Where the front of the thing ended up, the way it went in, and how deep into the bodywork that is. */
  x: number; y: number; a: number; d: number;
  /** Its shape, seen from above: how round its front is, then for each side how fast it falls back (0: a flat face) and how far it goes. */
  r: number; kl: number; sl: number; kr: number; sr: number;
  /** How high it reaches (a pole or a wall: higher than any car). */
  hi: number;
  /** A round thing in the air (a bullet, a blast) at this height, instead of one standing on the ground. */
  h?: number;
}
export type Shape = Pick<Dent, 'r' | 'kl' | 'sl' | 'kr' | 'sr' | 'hi' | 'h'>;

const STEEP = 60;
/** Something round standing there: a pole, a tree. */
export const round = (r: number): Shape => ({ r, kl: STEEP, sl: r * 0.97, kr: STEEP, sr: r * 0.97, hi: 99 });
/** A flat face, reaching `sl` and `sr` to its sides. */
export const flat = (sl: number, sr: number): Shape => ({ r: 0, kl: 0, sl, kr: 0, sr, hi: 99 });
/** A corner whose two edges run off along (ax, ay) and (bx, by), for something pushed toward (ux, uy): all in one frame. */
export function wedge(ux: number, uy: number, ax: number, ay: number, bx: number, by: number, r: number): Shape {
  const s: Shape = { r, kl: STEEP, sl: 0.01, kr: STEEP, sr: 0.01, hi: 99 };
  for (const [ex, ey] of [[ax, ay], [bx, by]]) {
    const back = Math.max(0, -(ex * ux + ey * uy)), side = -ex * uy + ey * ux, ext = Math.max(0.01, Math.abs(side)), k = Math.min(STEEP, back / ext);
    if (side < 0) { if (ext > s.sl) { s.sl = ext; s.kl = k; } } else if (ext > s.sr) { s.sr = ext; s.kr = k; }
  }
  return s;
}

/**
 * How far behind its tip the face of the thing is, `s` to the side (− left, + right of the way it went in). Past its
 * edge it's the metal itself, drawn in along with it and easing back out to where it was.
 */
export function face(q: Dent, s: number): number {
  const t = Math.abs(s), k = s < 0 ? q.kl : q.kr, ext = s < 0 ? q.sl : q.sr, e = Math.min(t, ext);
  const st = q.r > 0 ? (q.r * k) / Math.sqrt(1 + k * k) : 0;
  let g = e < st ? q.r - Math.sqrt(Math.max(0, q.r * q.r - e * e)) : (q.r > 0 ? q.r - Math.sqrt(Math.max(0, q.r * q.r - st * st)) : 0) + (e - st) * k;
  if (t > ext && g < q.d) g += (q.d - g) * (1 - Math.exp(-(t - ext) / (0.7 + q.d * 0.28)));
  return g;
}
/** How far (x, y) on the car is from the thing, along the way it went in: less than nothing is inside it. */
export function clear(q: Dent, x: number, y: number): number {
  const ux = Math.cos(q.a), uy = Math.sin(q.a), dx = x - q.x, dy = y - q.y;
  return dx * ux + dy * uy + face(q, -dx * uy + dy * ux);
}
/** Whether something round standing at (x, y) fits in a dent that's there already: how far it still sticks into the metal, and the way out. */
export function groove(car: Car, x: number, y: number, r: number): { nx: number; ny: number; deep: number } | null {
  let best: { nx: number; ny: number; deep: number } | null = null;
  for (const q of car.dents ?? []) {
    if (q.h !== undefined) continue;
    const ux = Math.cos(q.a), uy = Math.sin(q.a), dx = x - q.x, dy = y - q.y, al = dx * ux + dy * uy, s = -dx * uy + dy * ux;
    let deep = 0, pu = 0, pv = 0; // the furthest any of it is past the groove's floor or sides, and the way those push: a floor back, a side sideways
    for (let i = -6; i <= 6; i++) {
      const t = (r * i) / 6.4, v = al + Math.sqrt(r * r - t * t) + face(q, s + t); if (v <= 0) continue;
      const m = (face(q, s + t + 0.1) - face(q, s + t - 0.1)) / 0.2, l = Math.hypot(1, m); pu += v / l; pv += (v * m) / l; if (v > deep) deep = v;
    }
    const l = Math.hypot(pu, pv) || 1; if (deep > 0) { pu /= l; pv /= l; deep *= pu; } else pu = 1;
    if (!best || deep < best.deep) best = { nx: ux * pu - uy * pv, ny: uy * pu + ux * pv, deep };
  }
  return best;
}
/** How much closer than `reach` a flat thing pushing along (nx, ny) can come, the car being crushed flat there already. */
export function room(car: Car, nx: number, ny: number, reach: number, half: number): number {
  let most = 0;
  for (const q of car.dents ?? []) {
    if (q.h !== undefined || q.sl + q.sr < half * 0.8) continue; // (only where something wide went in)
    const dot = Math.cos(q.a) * nx + Math.sin(q.a) * ny;
    if (dot > 0.9) most = Math.max(most, (reach + q.x * nx + q.y * ny) * Math.min(1, (dot - 0.9) / 0.06));
  }
  return most;
}

/** The wall of a house where it's touched: `pts` its outline, (x, y) on side `i` of it (the one ending at point i / 2) or at an end of that, pushing toward (ux, uy). */
export function wallAt(pts: ArrayLike<number>, i: number, x: number, y: number, ux: number, uy: number): { by: 'wall' | 'corner'; s: Shape } {
  const n = pts.length / 2, P = (k: number): [number, number] => { const q = ((k % n) + n) % n; return [pts[q * 2], pts[q * 2 + 1]]; };
  // both ways along the outline, over the points that are hardly a bend
  const run = (from: number, dir: 1 | -1): [number, number] => {
    let [cx, cy] = [x, y], ex = 0, ey = 0;
    for (let k = from, m = 0; m < n && Math.hypot(ex, ey) < 40; k += dir, m++) {
      const [px, py] = P(k), dx = px - cx, dy = py - cy, l = Math.hypot(dx, dy); if (l < 0.5) { cx = px; cy = py; continue; }
      const L = Math.hypot(ex, ey); if (L > 0 && (dx * ex + dy * ey) / (l * L) < 0.97) break;
      ex += dx; ey += dy; cx = px; cy = py;
    }
    return [ex, ey];
  };
  const [ax, ay] = run(i / 2, 1), [bx, by] = run(i / 2 - 1, -1), la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  if (la < 1 || lb < 1 || (ax * bx + ay * by) / (la * lb) < -0.96) { // a straight wall
    const s = flat(0, 0); for (const [ex, ey] of [[ax, ay], [bx, by]]) { const t = -ex * uy + ey * ux; if (t < 0) s.sl = Math.max(s.sl, -t); else s.sr = Math.max(s.sr, t); }
    return { by: 'wall', s };
  }
  return { by: 'corner', s: wedge(ux, uy, ax, ay, bx, by, 0.4) };
}

/** How far metal gives for each unit of speed, by what's hit: the narrower it is, the further it goes in. */
const GIVES: Record<Hit, number> = { pole: 0.042, corner: 0.037, wall: 0.027, car: 0.03, blast: 0, shot: 0 };
/** Below this (about 6 mph) bumpers spring back. */
const SPRINGS = 28, MOST = 10, PITS = 24;

/** How deep hitting something at `v` goes, with a dent `was` deep there already: crushed metal gives less. */
export function depth(by: Hit, v: number, tough: number, was: number, limit: number): number {
  const d = (GIVES[by] * Math.max(0, v - SPRINGS)) / Math.sqrt(tough);
  return Math.min(Math.max(limit, was), Math.hypot(was, d));
}

/** Puts a dent in: a deeper one where there was one of the same making, or one more. */
export function press(car: Car, q: Dent): void {
  const l = (car.dents ??= []);
  if (q.by === 'shot') {
    if (l.reduce((n, o) => n + (o.by === 'shot' ? 1 : 0), 0) >= PITS) l.splice(l.findIndex((o) => o.by === 'shot'), 1);
    l.push(q); return;
  }
  const near = l.findIndex((o) => o.by === q.by && o.h === undefined && q.h === undefined && Math.cos(o.a - q.a) > 0.95 && Math.abs(-(q.x - o.x) * Math.sin(q.a) + (q.y - o.y) * Math.cos(q.a)) < Math.max(1.5, q.r)
    && Math.abs(q.sl - o.sl) + Math.abs(q.sr - o.sr) < 4);
  if (near >= 0) { if (l[near].d >= q.d) return; l.splice(near, 1); }
  const big = l.filter((o) => o.by !== 'shot');
  if (big.length >= MOST) l.splice(l.indexOf(big.reduce((a, b) => (b.d < a.d ? b : a))), 1);
  l.push(q);
}

/** Where the engine is (forward of the middle, as a share of the half-length): behind the seats in the hypercars. */
const block = (car: Car, hl: number): [number, number] => (car.kind === 'selva' || car.kind === 'goblin' ? [-hl + 6.5, -hl + 16] : [hl - 6.5, hl - 16]);
/** How far into the engine the dents reach, from 0 to the whole block. */
export function engineCrush(car: Car, hl: number): number {
  const [x0, x1] = block(car, hl); let most = 0;
  for (const q of car.dents ?? []) if (q.h === undefined) for (let i = 0; i <= 3; i++) for (const y of [-4, 0, 4]) {
    const c = -clear(q, x0 + ((x1 - x0) * i) / 3, y); // (what's pushed on is pushed on: the block goes back as one)
    if (c > most) most = c;
  }
  return Math.min(Math.abs(x1 - x0), most);
}
/** How a bent front wheel pulls: − one way, + the other. */
export function bentWheels(car: Car, hl: number, hw: number): number {
  let pull = 0;
  for (const y of [-hw + 1.2, hw - 1.2]) {
    let in_ = 0; for (const q of car.dents ?? []) if (q.h === undefined) in_ = Math.max(in_, -clear(q, hl * 0.59 + 2.8, y), -clear(q, hl * 0.59, y));
    pull += Math.sign(y) * Math.min(4, in_) * 0.035;
  }
  return Math.max(-0.14, Math.min(0.14, pull));
}

/* ---------------------------------------------------------------- where two cars touch */

export interface Touch { nx: number; ny: number; deep: number; x: number; y: number }
export interface Box { x: number; y: number; a: number; vx: number; vy: number; hl: number; hw: number }
const corners = (b: Box): [number, number][] => { const fx = Math.cos(b.a), fy = Math.sin(b.a); return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [b.x + fx * b.hl * i - fy * b.hw * j, b.y + fy * b.hl * i + fx * b.hw * j]); };
const within = (b: Box, x: number, y: number, by: number) => { const fx = Math.cos(b.a), fy = Math.sin(b.a), dx = x - b.x, dy = y - b.y; return Math.abs(dx * fx + dy * fy) <= b.hl + by && Math.abs(-dx * fy + dy * fx) <= b.hw + by; };
/** Two cars as the boxes they are: the push from `a` to `b` that parts them, and the middle of where they touch. Null: they don't. */
export function touch(a: Box, b: Box, dt: number): Touch | null {
  const dx = b.x - a.x, dy = b.y - a.y, rvx = b.vx - a.vx, rvy = b.vy - a.vy;
  let best: { nx: number; ny: number; deep: number; when: number } | null = null;
  for (const o of [a, b]) for (const t of [o.a, o.a + Math.PI / 2]) {
    let nx = Math.cos(t), ny = Math.sin(t); const d = dx * nx + dy * ny; if (d < 0) { nx = -nx; ny = -ny; }
    const r = (q: Box) => Math.abs(Math.cos(q.a) * nx + Math.sin(q.a) * ny) * q.hl + Math.abs(-Math.sin(q.a) * nx + Math.cos(q.a) * ny) * q.hw;
    const deep = r(a) + r(b) - Math.abs(d); if (deep <= 0) return null;
    // the side they met on is the one they came through last: fast cars are a good way into each other by now
    const closing = -(rvx * nx + rvy * ny), when = closing > 20 && deep / closing < dt * 1.5 ? deep / closing : 10 + deep;
    if (!best || when < best.when) best = { nx, ny, deep, when };
  }
  const pts = [...corners(a).filter(([x, y]) => within(b, x, y, 0.5)), ...corners(b).filter(([x, y]) => within(a, x, y, 0.5))];
  let x = 0, y = 0;
  if (pts.length) { for (const p of pts) { x += p[0] / pts.length; y += p[1] / pts.length; } }
  else { const ra = Math.abs(Math.cos(a.a) * best!.nx + Math.sin(a.a) * best!.ny) * a.hl + Math.abs(-Math.sin(a.a) * best!.nx + Math.cos(a.a) * best!.ny) * a.hw; x = a.x + best!.nx * ra; y = a.y + best!.ny * ra; }
  return { nx: best!.nx, ny: best!.ny, deep: best!.deep, x, y };
}
/** The shape of car `o` where it's pushed toward (ux, uy): its corner furthest that way and the two sides from it, all in the world's frame. */
export function sideOf(o: Box, ux: number, uy: number): { x: number; y: number; s: Shape } {
  const fx = Math.cos(o.a), fy = Math.sin(o.a), i = fx * ux + fy * uy >= 0 ? 1 : -1, j = -fy * ux + fx * uy >= 0 ? 1 : -1;
  return { x: o.x + fx * o.hl * i - fy * o.hw * j, y: o.y + fy * o.hl * i + fx * o.hw * j,
    s: wedge(ux, uy, -fx * o.hl * 2 * i, -fy * o.hl * 2 * i, fy * o.hw * 2 * j, -fx * o.hw * 2 * j, 0) };
}

/** Where a line from (x, y) toward (tx, ty) enters the car, as the car sees it. Null: it misses. */
export function entry(car: Car, hl: number, hw: number, x: number, y: number, tx: number, ty: number): { x: number; y: number; a: number } | null {
  const fx = Math.cos(car.a), fy = Math.sin(car.a), L = (px: number, py: number) => [(px - car.x) * fx + (py - car.y) * fy, -(px - car.x) * fy + (py - car.y) * fx];
  const [x0, y0] = L(x, y), [x1, y1] = L(tx, ty), dx = x1 - x0, dy = y1 - y0; let t0 = 0, t1 = 1e9;
  for (const [p, d, h] of [[x0, dx, hl], [y0, dy, hw]]) {
    if (Math.abs(d) < 1e-9) { if (Math.abs(p) > h) return null; continue; }
    const a = (-h - p) / d, b = (h - p) / d; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 <= t1 ? { x: x0 + dx * t0, y: y0 + dy * t0, a: Math.atan2(dy, dx) } : null;
}

