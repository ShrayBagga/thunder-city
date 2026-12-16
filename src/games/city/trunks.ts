/**
 * Tree trunks and poles are solid. The renderer (render3d.ts) puts down every tree it draws near you, with its trunk's real
 * thickness, so what stops a car, a person or a bullet is exactly what you see. Only the trunk: one walks and drives
 * under the leaves, and bushes give way.
 */
import { groove } from './dents';
import type { World } from './rocklin';
import type { Car } from './sim';

const CELL = 100, key = (i: number, j: number) => i * 1000003 + j;
/** How far from you trunks are put down (game units): further than anything there moves on its own. */
export const TRUNKS = 4500;

export class Trunks {
  private at = new Map<number, number[]>(); // by 10 m squares: x, y, radius, height, …
  private posts = new Map<number, number[]>(); // street lights and signals, the same way
  count = 0;
  private most = 0; // the thickest one
  clear() { this.at.clear(); this.count = 0; }
  add(x: number, y: number, r: number, h: number) { this.put(this.at, x, y, r, h); this.count++; }
  /** The poles standing round you, instead of those before. */
  poles(l: { x: number; y: number; r: number; h: number }[]) { this.posts.clear(); for (const p of l) this.put(this.posts, p.x, p.y, p.r, p.h); }
  private put(to: Map<number, number[]>, x: number, y: number, r: number, h: number) {
    const q = key(Math.floor(x / CELL), Math.floor(y / CELL)), l = to.get(q);
    if (l) l.push(x, y, r, h); else to.set(q, [x, y, r, h]);
    if (r > this.most) this.most = r;
  }
  /** Those whose bark is within `rad` of (x, y). */
  near(x: number, y: number, rad: number, f: (x: number, y: number, r: number, h: number) => void) {
    if (!this.count && !this.posts.size) return;
    const R = rad + this.most;
    for (let i = Math.floor((x - R) / CELL); i <= Math.floor((x + R) / CELL); i++) for (let j = Math.floor((y - R) / CELL); j <= Math.floor((y + R) / CELL); j++) {
      for (const l of [this.at.get(key(i, j)), this.posts.get(key(i, j))]) if (l) for (let k = 0; k < l.length; k += 4) if (Math.hypot(l[k] - x, l[k + 1] - y) < rad + l[k + 2]) f(l[k], l[k + 1], l[k + 2], l[k + 3]);
    }
  }
}

/** Keeps someone on foot (`rad` wide) out of the trunks. */
export function aroundTrunks(w: World, p: { x: number; y: number }, rad: number) {
  w.trunks?.near(p.x, p.y, rad, (x, y, r) => {
    const dx = p.x - x, dy = p.y - y, d = Math.hypot(dx, dy), out = rad + r - d;
    if (out <= 0) return; // (the one before pushed them clear of this one)
    p.x += d > 1e-3 ? (dx / d) * out : out; p.y += d > 1e-3 ? (dy / d) * out : 0;
  });
}

/** How far a straight line from (x, y) along (fx, fy) gets before a trunk, up to `range`. */
export function trunkAhead(w: World, x: number, y: number, fx: number, fy: number, range: number): number {
  let best = range;
  const look = (x0: number, y0: number, rad: number) => w.trunks?.near(x0, y0, rad, (tx, ty, r) => {
    const along = (tx - x) * fx + (ty - y) * fy, off = Math.abs(-(tx - x) * fy + (ty - y) * fx);
    if (along <= 0 || off >= r) return;
    best = Math.min(best, Math.max(0, along - Math.sqrt(r * r - off * off)));
  });
  for (let d = 0; d < best; d += 120) look(x + fx * (d + 60), y + fy * (d + 60), 60); // (in pieces, the nearest first)
  return best;
}

/** How far aside a walker on a path through (x, y) heading (fx, fy) steps to get round a trunk on it: smoothly out and back. + is to the left of (fx, fy) turned a quarter. */
export function sidestep(w: World, x: number, y: number, fx: number, fy: number, rad: number): number {
  let off = 0;
  w.trunks?.near(x, y, 30, (tx, ty, r) => {
    const along = (tx - x) * fx + (ty - y) * fy, lat = (x - tx) * -fy + (y - ty) * fx, R = rad + r;
    const need = R * Math.cos((Math.PI / 2) * Math.min(1, Math.abs(along) / (R * 2.5))), more = need - Math.abs(lat);
    if (more > Math.abs(off)) off = lat < 0 ? -more : more;
  });
  return off;
}

/** Which way a driver steers round the nearest trunk ahead: −1 … 1, 0 when the way is free. `half`: half the car's width. */
export function steerRound(w: World, x: number, y: number, a: number, half: number, look: number): number {
  const fx = Math.cos(a), fy = Math.sin(a);
  let best = look, turn = 0;
  w.trunks?.near(x + (fx * look) / 2, y + (fy * look) / 2, look / 2, (tx, ty, r) => {
    const along = (tx - x) * fx + (ty - y) * fy, lat = -(tx - x) * fy + (ty - y) * fx;
    if (along < 0 || along > best || Math.abs(lat) > half + r + 4) return;
    best = along; turn = (lat > 0 ? -1 : 1) * (1 - (along / look) * 0.6);
  });
  return turn;
}

export interface Bump { nx: number; ny: number; x: number; y: number; deep: number; r: number }
/** A car (a box `hl` × `hw` to each side, heading `a`, less what's been crushed) at (x, y) against the trunks: the deepest one, its push and where its bark touches. */
export function carOnTrunk(w: World, x: number, y: number, a: number, hl: number, hw: number, car?: Car): Bump | null {
  const fx = Math.cos(a), fy = Math.sin(a);
  let hit: Bump | null = null;
  w.trunks?.near(x, y, Math.hypot(hl, hw), (tx, ty, r) => {
    const rx = tx - x, ry = ty - y, lx = rx * fx + ry * fy, ly = -rx * fy + ry * fx;
    const cx = Math.max(-hl, Math.min(hl, lx)), cy = Math.max(-hw, Math.min(hw, ly)), d = Math.hypot(lx - cx, ly - cy);
    if (d >= r) return;
    let px: number, py: number, deep: number; // which way the car has to go, as the car sees it
    if (d > 1e-6) { px = (cx - lx) / d; py = (cy - ly) / d; deep = r - d; }
    else if (hl - Math.abs(lx) < hw - Math.abs(ly)) { px = lx > 0 ? -1 : 1; py = 0; deep = hl - Math.abs(lx) + r; }
    else { px = 0; py = ly > 0 ? -1 : 1; deep = hw - Math.abs(ly) + r; }
    const g = car?.dents && groove(car, lx, ly, r); // it may stand in the dent it made
    if (g && g.deep < deep) { deep = g.deep; px = g.nx; py = g.ny; }
    if (deep < 1e-3 || (hit && hit.deep >= deep)) return;
    const nx = px * fx - py * fy, ny = px * fy + py * fx; hit = { nx, ny, x: tx + nx * r, y: ty + ny * r, deep, r };
  });
  return hit;
}
