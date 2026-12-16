/**
 * Where a building's garage goes, anywhere in the world: worked out from its outline on the map and the streets round it.
 * It depends only on the building's own place on Earth, so the same house always has the same garage with the same thing in it.
 */
import { toLL } from './place';
import { buildingsNear, coverAt, heightAt, inPoly, roadAt, type Bld, type World } from './rocklin';
import type { GarageSpec } from './garages';
import type { PhotoDoor } from './photoDoors';
import type { CarKind } from './sim';

/** Where most houses have a garage. */
const HOMELY = new Set(['US', 'CA', 'AU', 'NZ', 'PR', 'GU']);
/** Houses, garages and sheds, apartments, industry, civic, shops: how many of them have one that opens. */
const SHARE = [0.65, 0.95, 0.3, 0.55, 0.06, 0.22];
/** One garage in five has a hypercar in it; somewhat more have an everyday car; the rest, the usual clutter. */
export const HYPER_SHARE = 0.2, CAR_SHARE = 0.35;
const EVERYDAY: CarKind[] = ['sedan', 'suv', 'hatch', 'pickup', 'sedan', 'suv', 'sports'];
/** Door widths and heights there are (metres): one car, two cars, a workshop's. */
export const DOORS = { one: { w: 2.5, h: 2.15 }, two: { w: 4.9, h: 2.15 }, shop: { w: 3.6, h: 2.9 } } as const;
const GAP = 0.44; // between two doors: their two frames

/** A building's own number, 0–1, the same on every piece of the map it turns up on. */
export function luck(w: World, b: Bld, salt = 0): number {
  const { lat, lon } = toLL(w.frame, (b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2);
  let h = (Math.round(lat * 2e4) * 73856093) ^ (Math.round(lon * 2e4) * 19349663) ^ Math.imul(salt + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Its walls: the outline with the points along a straight wall left out; n points out. */
export function wallsOf(b: Bld) {
  const P: [number, number][] = [], p = b.pts, n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, j = (i + 1) % n, ax = p[i * 2] - p[h * 2], ay = p[i * 2 + 1] - p[h * 2 + 1], bx = p[j * 2] - p[i * 2], by = p[j * 2 + 1] - p[i * 2 + 1];
    if (Math.abs(ax * by - ay * bx) > 0.07 * Math.hypot(ax, ay) * Math.hypot(bx, by)) P.push([p[i * 2], p[i * 2 + 1]]);
  }
  let area = 0;
  P.forEach(([x, y], i) => { const [X, Y] = P[(i + 1) % P.length]; area += x * Y - X * y; });
  return P.map((a, i) => {
    const c = P[(i + 1) % P.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, s = area > 0 ? 1 : -1;
    return { a, c, L, nx: (s * (c[1] - a[1])) / L, ny: (-s * (c[0] - a[0])) / L };
  });
}

const near: Bld[] = [];
/** How far out of a wall, straight ahead from (x, y), the street is; null: none within reach, or something's in the way. */
function toStreet(w: World, b: Bld, x: number, y: number, nx: number, ny: number, far: number): number | null {
  for (let d = 6; d < far; d += 8) {
    const X = x + nx * d, Y = y + ny * d;
    if (roadAt(w, X, Y, 0, 16)) return d; // (its kerb)
    for (const o of buildingsNear(w, X, Y, 2, near)) if (o.id !== b.id || d > 10) if (inPoly(o.pts, X, Y)) return null;
    if (coverAt(w, X, Y) === 'water') return null;
  }
  return null;
}

/** The side of a building that looks onto its street: the direction out of the wall nearest one. */
export function streetWall(w: World, b: Bld): { nx: number; ny: number } | null {
  let best: { nx: number; ny: number } | null = null, bs = -1e9;
  for (const q of wallsOf(b)) { if (q.L < 16) continue; const d = toStreet(w, b, (q.a[0] + q.c[0]) / 2, (q.a[1] + q.c[1]) / 2, q.nx, q.ny, 420); if (d === null) continue; const s = -d + Math.min(q.L, 120) * 0.3; if (s > bs) { bs = s; best = q; } }
  return best && { nx: best.nx, ny: best.ny };
}

/** The garage of this building, if it has one. `always`: it gets one wherever it can (a mart's service bay). */
export function garageSpot(w: World, b: Bld, always = false): GarageSpec | null {
  const W = b.maxx - b.minx, H = b.maxy - b.miny;
  if (Math.min(W, H) < 34 || Math.max(W, H) > 4000 || (b.z > 0 && b.z < 22)) return null;
  const houses = b.kind === 0 && !HOMELY.has(w.country) ? 0.3 : SHARE[b.kind] ?? 0;
  if (!always && luck(w, b) >= houses) return null;
  const work = b.kind >= 3 && b.z >= 38;
  let best: { s: number; a: [number, number]; L: number; vx: number; vy: number; nx: number; ny: number; d: number } | null = null;
  for (const q of wallsOf(b)) {
    if (q.L < (work ? 48 : 35)) continue;
    const mx = (q.a[0] + q.c[0]) / 2, my = (q.a[1] + q.c[1]) / 2, d = toStreet(w, b, mx, my, q.nx, q.ny, work ? 600 : 320);
    if (d === null) continue;
    const s = -d / 100 + (q.L > 50 && q.L < 100 ? 0.6 : 0) + (q.L > 250 ? -0.3 : 0); // the front-most wall, best of all one about a garage wide
    if (best && s <= best.s) continue;
    // the frame's v runs so that u = (vy, -vx) points out
    const out = (q.c[1] - q.a[1]) * q.nx - (q.c[0] - q.a[0]) * q.ny > 0, a = out ? q.a : q.c, c = out ? q.c : q.a;
    best = { s, a, L: q.L, vx: (c[0] - a[0]) / q.L, vy: (c[1] - a[1]) / q.L, nx: q.nx, ny: q.ny, d };
  }
  if (!best) return null;
  const { a, L, vx, vy, nx, ny } = best, l = L / 10, r = luck(w, b, 1), style = luck(w, b, 2);
  const want: (keyof typeof DOORS)[][] = b.mart ? [['shop']] : work ? [['shop', 'shop'], ['shop']] : r < 0.3 ? [['one', 'two'], ['two'], ['one']] : r < 0.75 ? [['two'], ['one']] : [['one']];
  const at = (u: number, v: number): [number, number] => [a[0] + nx * u + vx * v, a[1] + ny * u + vy * v];
  for (const kinds of want) {
    const wide = kinds.reduce((s, k) => s + DOORS[k].w, 0) + GAP * (kinds.length - 1), m = (l - wide) / 2;
    if (m < 0.35) continue;
    const pad = Math.min(m - 0.1, kinds.length > 1 || kinds[0] === 'two' ? 0.7 : 1.5); // room beside the doors
    // on a long wall toward one end, on a short one in the middle
    for (const v0 of m > 1.6 ? (luck(w, b, 3) < 0.5 ? [pad + 0.3, l - wide - pad - 0.3, m] : [l - wide - pad - 0.3, pad + 0.3, m]) : [m]) {
      const v1 = v0 + wide, lo = (v0 - pad) * 10, hi = (v1 + pad) * 10;
      const free = [v0 * 10, (v0 + v1) * 5, v1 * 10].every((v) => [5, 16, 28, 40, 52].every((u) => {
        const [x, y] = at(u, v);
        return u > best!.d || (!buildingsNear(w, x, y, 2, near).some((o) => inPoly(o.pts, x, y)) && coverAt(w, x, y) !== 'water');
      }));
      if (!free) continue;
      const deep = [6.6, 6.2].find((D) => [lo + 3, (lo + hi) / 2, hi - 3].every((v) => [6, D * 5, D * 10 - 4].every((u) => inPoly(b.pts, ...at(-u, v)))));
      if (!deep) continue;
      const hs = [at(4, v0 * 10), at(4, v1 * 10), at(Math.min(40, best.d), (v0 + v1) * 5)].map(([x, y]) => heightAt(w, x, y));
      if (Math.abs(hs[0] - hs[1]) > 5 || Math.abs(hs[2] - (hs[0] + hs[1]) / 2) > 9) continue; // too steep to drive in
      let v = v0;
      const doors = kinds.map((k) => { const d = { v0: v, v1: v + DOORS[k].w, top: DOORS[k].h }; v = d.v1 + GAP; return d; });
      const has = luck(w, b, 4), hyper: CarKind = luck(w, b, 5) < 0.5 ? 'selva' : 'goblin', plain = EVERYDAY[Math.floor(luck(w, b, 6) * EVERYDAY.length)];
      const main = kinds.length - 1; // (with two doors, behind the wide one)
      const cars = kinds.map((_, i) => (i !== main ? null : has < HYPER_SHARE ? hyper : has < HYPER_SHARE + CAR_SHARE ? plain : null));
      return { a, c: at(0, L), doors, cars, deep, pad, own: { bld: b.id, work, style, fancy: has < HYPER_SHARE, street: best.d } };
    }
  }
  return null;
}

/** With the hand-made ones there, which all have one, this many of the rebuilt blocks' other garages make it one in five. */
const PHOTO_SHARE = 0.16;
/** A garage whose doors are in a rebuilt block's street photo; null if there's no house deep enough behind it. */
export function photoSpec(w: World, [block, wall, ax, ay, cx, cy, d]: PhotoDoor): GarageSpec | null {
  const L = Math.hypot(cx - ax, cy - ay), vx = (cx - ax) / L, vy = (cy - ay) / L, at = (u: number, v: number): [number, number] => [ax + vy * u + vx * v, ay - vx * u + vy * v];
  const doors = Array.from({ length: d.length / 3 }, (_, i) => ({ v0: d[i * 3], v1: d[i * 3 + 1], top: d[i * 3 + 2] })), mid = (doors[0].v0 + doors[doors.length - 1].v1) * 5;
  const [x, y] = at(-25, mid), b = buildingsNear(w, x, y, 2, near).find((q) => inPoly(q.pts, x, y));
  if (!b) return null;
  const deep = [6.6, 6.2].find((D) => [doors[0].v0 * 10 + 4, mid, doors[doors.length - 1].v1 * 10 - 4].every((v) => inPoly(b.pts, ...at(-D * 10 + 5, v))));
  if (!deep) return null;
  const has = luck(w, b, 4), main = doors.reduce((k, q, i) => (q.v1 - q.v0 > doors[k].v1 - doors[k].v0 + 0.3 ? i : k), 0), low = doors[main].top < 2.05;
  const hyper: CarKind = luck(w, b, 5) < 0.5 ? 'selva' : 'goblin', plain = low ? 'sedan' : EVERYDAY[Math.floor(luck(w, b, 6) * EVERYDAY.length)];
  return { block, wall, a: [ax, ay], c: [cx, cy], doors, deep, cars: doors.map((_, i) => (i !== main ? null : has < PHOTO_SHARE ? hyper : has < PHOTO_SHARE + CAR_SHARE ? plain : null)), photo: { style: luck(w, b, 2), fancy: has < PHOTO_SHARE } };
}
