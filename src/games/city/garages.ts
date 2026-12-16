/**
 * Garages that open, on real houses, with a room and maybe a car behind the door. In the rebuilt blocks (realWalls.ts)
 * the door in the street photo is the door that rolls up, each measured by hand. Everywhere else in the world the
 * house's outline says where its garage goes (garageSpots.ts), and only those near a player are in the game.
 *
 * A garage's frame, in game units (10 to the metre): the origin is the wall's corner `a`, u points out to the street
 * (the garage is at u < 0), v runs along the wall. The room and what's drawn in it: garage3d.ts.
 */
import { buildingsNear, inPoly, type Garages, type World } from './rocklin';
import { garageSpot, photoSpec } from './garageSpots';
import { PHOTO_DOORS } from './photoDoors';
import { byGarageDoor } from './homes';
import { doorNear, goIn } from './shops';
import { respray } from './places';
import { HYPER, MODELS, PAINT, spawnCar, toast, type Car, type CarKind, type City } from './sim';

/** A door on the photo: from v to v along the wall, and its top over the wall's foot (metres). */
interface DoorSpec { v0: number; v1: number; top: number }
export interface GarageSpec {
  /** The rebuilt block and which of its walls (as in its file); none: found on the map. */
  block?: string; wall?: number;
  a: [number, number]; c: [number, number];
  doors: DoorSpec[];
  /** Behind each door: a car to find, or nothing. */
  cars: (CarKind | null)[];
  /** How deep the room is (metres). */
  deep?: number;
  /** The rebuilt roof hangs down in front of its doors: cut away this far out (metres). */
  droop?: number;
  /** The house you can walk into (homes.ts) that this is the garage of. */
  home?: string;
  /** Room beside the doors (metres). */
  pad?: number;
  /** Found on the map: its building, whether it's a workshop's, the look of its doors (0–1), and whether a hypercar lives there. */
  /** One more of the rebuilt blocks' doors (photoDoors.ts), in the game while someone is near. */
  photo?: { style: number; fancy: boolean };
  own?: { bld: number; work: boolean; style: number; fancy: boolean; /** How far out the street is (units). */ street: number };
}

export const GARAGES: GarageSpec[] = [
  { block: 'rhs01', wall: 107, a: [3937.05, -15584.56], c: [3831.05, -15625.56], doors: [{ v0: 3.75, v1: 6.25, top: 2.12 }, { v0: 6.7, v1: 11.3, top: 2.12 }], cars: ['goblin', 'selva'], home: 'home:0' },
  { block: 'rhs01', wall: 17, a: [4113.24, -16854.49], c: [4041.24, -16744.59], doors: [{ v0: 4.2, v1: 6.65, top: 2.45 }, { v0: 7.55, v1: 12.3, top: 2.45 }], cars: [null, 'goblin'] },
  { block: 'rhs01', wall: 14, a: [3917.65, -16515.83], c: [3825.75, -16578.77], doors: [{ v0: 3.1, v1: 5.5, top: 2.45 }, { v0: 6, v1: 10.75, top: 2.45 }], cars: ['sports', 'selva'] },
  { block: 'rhs01', wall: 163, a: [4785.19, -15401.72], c: [4858.1, -15285.86], doors: [{ v0: 3.2, v1: 5.45, top: 2.3 }, { v0: 6.3, v1: 11, top: 2.25 }], cars: [null, 'selva'] },
  { block: 'rhs01', wall: 120, a: [3174.44, -15739.09], c: [3242.39, -15655.16], doors: [{ v0: 1.75, v1: 6.45, top: 2.3 }], cars: ['goblin'], deep: 6.2 },
  { block: 'rhs03', wall: 3, a: [3046.04, -18252.84], c: [2920.58, -18212.88], doors: [{ v0: 2.95, v1: 5.3, top: 2.15 }, { v0: 5.6, v1: 10.6, top: 2.15 }], cars: [null, 'selva'] },
  { block: 'rhs02', wall: 66, a: [1912.31, -17325.63], c: [1963.56, -17268.52], doors: [{ v0: 0.1, v1: 3.95, top: 2.3 }, { v0: 4.55, v1: 6.9, top: 2.3 }], cars: ['goblin', null] },
  { block: 'rhs08', wall: 45, a: [3691.78, -8052.28], c: [3609.9, -8023.23], doors: [{ v0: 0.4, v1: 2.75, top: 2.6 }, { v0: 3.4, v1: 8.3, top: 2.6 }], cars: ['sports', 'goblin'] },
  { block: 'rhs08', wall: 40, a: [3524.27, -7982.23], c: [3427.35, -7949.26], doors: [{ v0: 2.45, v1: 6.7, top: 2.5 }, { v0: 7.5, v1: 9.8, top: 2.5 }], cars: ['selva', null] },
  { block: 'rhs09', wall: 2, a: [2152.41, -6951.47], c: [2135.75, -6854.32], doors: [{ v0: 1.5, v1: 6.45, top: 2.6 }, { v0: 7.25, v1: 9.5, top: 2.6 }], cars: ['selva', null], droop: 2.2 },
  { block: 'rhs09', wall: 43, a: [2867.63, -8226.1], c: [2910.5, -8135.37], doors: [{ v0: 0.35, v1: 2.55, top: 2.5 }, { v0: 3.4, v1: 8.3, top: 2.5 }], cars: [null, 'goblin'] },
  { block: 'rhs10', wall: 12, a: [5761.12, -8344.4], c: [5668.06, -8343.5], doors: [{ v0: 0.6, v1: 5.3, top: 2.6 }, { v0: 5.7, v1: 7.95, top: 2.65 }], cars: ['goblin', null] },
  { block: 'rhs10', wall: 36, a: [6816.37, -7912.57], c: [6718.37, -8052.56], doors: [{ v0: 1.4, v1: 3.95, top: 2.05 }, { v0: 4.3, v1: 9.5, top: 2.1 }], cars: [null, 'selva'] },
];

/** On maps and signs. */
export const GARAGE_COLOR = '#ff9a3d';
/** The hypercars' paints: loud ones. */
export const LOUD = ['#c9d400', '#3a0f6b', '#0c57c9', '#c50f1f', '#0f1113', '#e8500c', '#0a7a53', '#eceef0', '#d8a400', '#12b3c7'];
/** How far from a door's middle line its button works (units): out on the drive, and inside. */
const REACH = 26;
const WALL = 2;       // the front wall's inner face is that far behind the photo
const BENCH = 7;      // the cabinets along the back
const ROLL = 1 / 2.4; // a door takes 2.4 s
const SEEN = 2600;    // cars stand in garages this near
/** Those found on the map: which ones you see the doors of, which work, and when they stop. */
export const FRONTS = 2200;
const LIVE = 520, GONE = 1100;
const REFILL = 480;   // seconds until another car is in an emptied one

export interface Door { v0: number; v1: number; /** Its top over the wall's foot (units). */ top: number; /** 0 shut … 1 open. */ open: number; want: boolean }
interface Slot { kind: CarKind | null; car: number; emptyT: number; n: number }

export class Garage {
  /** Along the wall, and out to the street. */
  readonly vx: number; readonly vy: number; readonly ux: number; readonly uy: number;
  /** The heading out of it. */
  readonly a: number;
  /** The room: from v to v, and how deep. */
  readonly left: number; readonly right: number; readonly deep: number;
  readonly doors: Door[];
  readonly slots: Slot[];
  /** The house's map outline (-1: not on the map), how far it stands out in front of the photo's wall, and from v to v. */
  readonly bld: number = -1;
  /** In a Thunder Mart's own building (marts.ts). */
  readonly mart: boolean;
  /** Its block is standing. */
  on = false;
  /** A body shop's bay (places.ts): drive in, the door comes down, and the car's fixed. How far along, and the car done last. */
  service = false; work = 0; did = -1;
  /** The block was made again and its wall isn't there now (garage3d.ts). */
  lost = false;
  /** The game its cars and doors belong to (a new game starts them afresh). */
  game: City | null = null;
  private ahead = 0; private s0: number; private s1: number;

  /** Found on the map: where its front really is (garageFronts.ts): the floor's height, and how far out from the map's wall. */
  fit: { y: number; off: number; /** The street's height where its drive meets it. */ street: number } | null = null;
  /** Its front is this much further out than the map says: the whole garage moves. */
  moveTo(off: number) {
    const d = off - (this.fit?.off ?? 0);
    for (const s of this.slots) { // with the cars in it
      const k = s.car >= 0 ? this.game?.cars.find((q) => q.id === s.car) : null;
      if (k && this.inside(k.x, k.y)) { k.x += this.ux * d; k.y += this.uy * d; }
    }
    this.spec.a = [this.spec.a[0] + this.ux * d, this.spec.a[1] + this.uy * d]; this.spec.c = [this.spec.c[0] + this.ux * d, this.spec.c[1] + this.uy * d];
    this.ahead = Math.max(0, this.ahead - d);
  }

  constructor(w: World, readonly id: number, readonly spec: GarageSpec) {
    const [ax, ay] = spec.a, L = Math.hypot(spec.c[0] - ax, spec.c[1] - ay);
    this.vx = (spec.c[0] - ax) / L; this.vy = (spec.c[1] - ay) / L;
    this.ux = this.vy; this.uy = -this.vx; // (seen from the street the wall runs from a, on the right, to c)
    this.a = Math.atan2(this.uy, this.ux);
    this.doors = spec.doors.map((d) => ({ v0: d.v0 * 10, v1: d.v1 * 10, top: d.top * 10, open: 0, want: false }));
    this.slots = spec.cars.map((kind) => ({ kind, car: -1, emptyT: -1e9, n: 0 }));
    this.deep = (spec.deep ?? 6.6) * 10; this.mart = !!spec.own && w.buildings[spec.own.bld]?.mart === true;
    const pad = (spec.pad ?? 0.6) * 10;
    this.left = Math.max(1, this.doors[0].v0 - pad); this.right = Math.min(L - 0.5, this.doors[this.doors.length - 1].v1 + pad);
    this.s0 = this.left - 5; this.s1 = this.right + 5;
    const mid = this.at(-30, (this.left + this.right) / 2);
    for (const b of buildingsNear(w, mid.x, mid.y, 2)) {
      if (!inPoly(b.pts, mid.x, mid.y)) continue;
      this.bld = b.id;
      const p = b.pts;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { // its front: along the wall, over the doors
        const q = this.local(p[j], p[j + 1]), r = this.local(p[i], p[i + 1]), lo = Math.min(q.v, r.v), hi = Math.max(q.v, r.v);
        if (Math.abs(q.u - r.u) > 5 || Math.max(q.u, r.u) < -15 || hi < this.left + 10 || lo > this.right - 10) continue;
        this.ahead = Math.max(this.ahead, q.u, r.u); this.s0 = Math.min(this.s0, lo); this.s1 = Math.max(this.s1, hi);
      }
    }
  }

  /** Not one of the hand-made ones: one of the many, in the game only near a player. */
  get found() { return !!(this.spec.own || this.spec.photo); }
  local(x: number, y: number) { const dx = x - this.spec.a[0], dy = y - this.spec.a[1]; return { u: dx * this.ux + dy * this.uy, v: dx * this.vx + dy * this.vy }; }
  at(u: number, v: number) { return { x: this.spec.a[0] + this.ux * u + this.vx * v, y: this.spec.a[1] + this.uy * u + this.vy * v }; }
  mid(i: number) { const d = this.doors[i]; return (d.v0 + d.v1) / 2; }
  /** In the room? */
  inside(x: number, y: number) { const { u, v } = this.local(x, y); return u < 0 && u > -this.deep && v > this.left && v < this.right; }
  /** In the way of a door, as far as `far` out from it? */
  onDrive(x: number, y: number, far: number) { const { u, v } = this.local(x, y); return u > -this.deep && u < far && this.doors.some((d) => v > d.v0 - 8 && v < d.v1 + 8); }
  /** Right in front of it, under its eaves? */
  eaves(x: number, y: number) { const { u, v } = this.local(x, y); return u >= -WALL && u < this.ahead + 14 && v > this.left - 10 && v < this.right + 10; }
  /** Any door far enough up to see in (or out)? */
  get ajar() { return this.doors.some((d) => d.open > 0.12); }
  /** Not solid house here: the room with a door open, and the mouth of that door. */
  covers(x: number, y: number) {
    if (!this.ajar) return false;
    const { u, v } = this.local(x, y);
    if (u < 0) return u > -this.deep && v > this.left && v < this.right;
    return u < this.ahead + 2 && this.doors.some((d) => d.open > 0.12 && v > d.v0 && v < d.v1);
  }

  /** The stretches of front wall you can't walk through now. */
  private front(): [number, number][] {
    const out: [number, number][] = [];
    let s = this.s0;
    for (const d of this.doors) if (d.open > 0.8) { out.push([s, d.v0 - 1]); s = d.v1 + 1; }
    out.push([s, this.s1]);
    return out;
  }

  /**
   * Keep a circle out of the garage's walls, in place of the house's map outline here. `undefined`: not at the garage;
   * null: there, and touching nothing.
   */
  push(p: { x: number; y: number }, rad: number): { nx: number; ny: number; depth: number } | null | undefined {
    const q = this.local(p.x, p.y), room = q.v > this.left && q.v < this.right && q.u > -this.deep;
    if (q.v < this.s0 || q.v > this.s1 || q.u > this.ahead + rad + 2 || (q.u < -WALL - 10 && !room)) return undefined;
    const u0 = q.u, v0 = q.v, outer = q.u > -WALL - rad + 4; // (a fast car a good way into the wall: back out; someone inside is never a step of 4 past it)
    for (const [a, b] of this.front()) {
      const v = Math.max(a, Math.min(b, q.v)), dv = q.v - v;
      if (Math.abs(dv) >= rad) continue;
      if (dv === 0) { if (outer) { if (q.u < rad) q.u = rad; } else if (q.u > -WALL - rad) q.u = -WALL - rad; continue; }
      const u = Math.max(-WALL, Math.min(0, q.u)), d = Math.hypot(q.u - u, dv); // round a door's edge
      if (d < rad && d > 1e-6) { q.u = u + ((q.u - u) * rad) / d; q.v = v + (dv * rad) / d; }
    }
    if (q.u < -WALL) {
      if (!room) return undefined;
      q.u = Math.max(q.u, -this.deep + BENCH + rad); q.v = Math.max(this.left + rad, Math.min(this.right - rad, q.v));
    }
    const du = q.u - u0, dv = q.v - v0, depth = Math.hypot(du, dv);
    if (depth < 1e-6) return null;
    const to = this.at(q.u, q.v); p.x = to.x; p.y = to.y;
    return { nx: (this.ux * du + this.vx * dv) / depth, ny: (this.uy * du + this.vy * dv) / depth, depth };
  }

  /** Someone who was in the room stays behind its shut doors, whatever shoved them (a parked car's nose, squeezing past). */
  keep(p: { x: number; y: number }, rad: number) {
    const { u, v } = this.local(p.x, p.y);
    if (u <= -WALL - rad || u > 40 || this.doors.some((d) => d.open > 0.8 && v > d.v0 - 1 && v < d.v1 + 1)) return;
    const to = this.at(-WALL - rad, Math.max(this.left + rad, Math.min(this.right - rad, v))); p.x = to.x; p.y = to.y;
  }

  /** How far from (x0, y0) toward (x1, y1) you can see before one of its walls: 0–1.  */
  sight(x0: number, y0: number, x1: number, y1: number): number {
    const p = this.local(x0, y0), q = this.local(x1, y1), du = q.u - p.u, dv = q.v - p.v, m = 4;
    let k = 1;
    const hit = (t: number, v: number) => { if (t > 0 && t < k && v > this.left - 2 && v < this.right + 2) k = t; };
    if (p.u * q.u < 0) { // through the front: in an open door, or not
      const t = p.u / -du, v = p.v + dv * t;
      if (!this.doors.some((d) => d.open > 0.5 && v > d.v0 + m && v < d.v1 - m)) { const s = (p.u - Math.sign(p.u) * m) / -du; if (v > this.s0 && v < this.s1) k = Math.min(k, Math.max(0, s)); }
    }
    if (p.u < 0 || q.u < 0) {
      if (q.u < -this.deep + m) hit((-this.deep + m - p.u) / du, p.v + (dv * (-this.deep + m - p.u)) / du);
      for (const [w, s] of [[this.left + m, -1], [this.right - m, 1]]) if ((q.v - w) * s > 0 && (p.v - w) * s <= 0) { const t = (w - p.v) / dv; if (p.u + du * t < 0) k = Math.min(k, t); }
    }
    return Math.max(0, k);
  }
}

/** The garages in the game now: the hand-measured ones whose block is standing, and those found near the players. */
export function garagesOf(w: World): Garage[] {
  const all = (w.garages ??= (w.frame.home ? GARAGES.map((s, i) => new Garage(w, i, s)) : []) as Garages) as unknown as Garage[];
  for (const g of all) g.on = !g.lost && (g.spec.block === undefined || !!w.spotCars?.has(g.spec.block));
  return all.filter((g) => g.on);
}

const photos = new WeakMap<World, Garage[]>();
/** The other garages in Rocklin's rebuilt blocks, whose rooms fit where they are. */
export function photosOf(w: World): Garage[] {
  let all = photos.get(w);
  if (all) return all;
  photos.set(w, (all = []));
  if (!w.frame.home) return all;
  const made = GARAGES.map((s, i) => new Garage(w, i, s));
  const meets = (a: Garage, b: Garage) => Math.hypot(a.spec.a[0] - b.spec.a[0], a.spec.a[1] - b.spec.a[1]) < 400 && [0.02, 0.35, 0.65, 0.98].some((i) => [0.02, 0.35, 0.65, 0.98].some((j) => { const p = a.at(-a.deep * i, a.left + (a.right - a.left) * j); return b.inside(p.x, p.y); }));
  PHOTO_DOORS.forEach((row, i) => {
    const spec = photoSpec(w, row); if (!spec) return;
    const g = new Garage(w, 500 + i, spec);
    if (![...made, ...all!].some((q) => meets(g, q) || meets(q, g))) all!.push(g);
  });
  return all;
}

/** The garages found on a map so far, by building (null: it hasn't got one). */
interface Finds { by: Map<number, Garage | null>; near: Garage[]; t: number; /** Shops whose building has been looked at again since they opened. */ shops: Set<string> }
const finds = new WeakMap<World, Finds>();
/** Those whose doors you can see from where the players are. */
export const frontsOf = (w: World): Garage[] => finds.get(w)?.near ?? [];
/** A few times a second: look at the buildings round the players, and bring the garages near them into the game. */
export function findGarages(c: City, dt: number, all = false) {
  const w = c.world;
  let F = finds.get(w);
  if (!F) finds.set(w, (F = { by: new Map(), near: [], t: 0, shops: new Set() }));
  if ((F.t -= dt) > 0 && !all) return;
  F.t = 0.25;
  for (const s of c.shops) if (!F.shops.has(s.key)) { // a shop has opened there: look at the building again
    F.shops.add(s.key);
    const g = F.by.get(s.bld); if (!g || !(w.garages as unknown as Garage[] | undefined)?.includes(g)) F.by.delete(s.bld);
  }
  const who = c.seats.map((q) => q.player), far = (g: Garage) => Math.min(...who.map((p) => Math.hypot(p.x - g.spec.a[0], p.y - g.spec.a[1])));
  const flying = who.every((p) => p.plane >= 0);
  let left = all ? 1e9 : 25;
  const seen = new Map<number, Garage>();
  if (!flying) for (const p of who) {
    const list = buildingsNear(w, p.x, p.y, FRONTS).map((b) => ({ b, d: Math.hypot((b.minx + b.maxx) / 2 - p.x, (b.miny + b.maxy) / 2 - p.y) })).sort((a, b) => a.d - b.d);
    for (const { b } of list) {
      let g = F.by.get(b.id);
      if (g === undefined) {
        if (left-- <= 0) break;
        const taken = GARAGES.some((q) => w.frame.home && inPoly(b.pts, (q.a[0] + q.c[0]) / 2, (q.a[1] + q.c[1]) / 2));
        const fix = c.shops.some((q) => q.bld === b.id && q.kind === 'body'), spec = taken ? null : garageSpot(w, b, b.mart === true || fix);
        g = spec ? new Garage(w, 1000 + b.id, spec) : null;
        if (g && fix) { g.service = true; for (const s of g.slots) s.kind = null; }
        if (g) for (const q of c.shops) if (g && q.bld === b.id) { const { u, v } = g.local(q.x, q.y); if (Math.abs(u) < 60 && v > g.left - 40 && v < g.right + 40) g = null; } // not through a shop's front door
        F.by.set(b.id, g);
      }
      if (g && !g.lost && !w.rebuilt?.(g.spec.a[0], g.spec.a[1]) && !w.rebuilt?.(g.spec.c[0], g.spec.c[1])) seen.set(g.id, g); // (the rebuilt blocks have their own)
    }
  }
  F.near = [...seen.values()];
  garagesOf(w);
  const live = w.garages as unknown as Garage[], keep = live.filter((g) => {
    if (!g.found) return true;
    const kept = c.cars.some((k) => (k.kept || k.driver === 'player') && Math.abs(k.x - g.spec.a[0]) < 200 && Math.abs(k.y - g.spec.a[1]) < 200 && g.inside(k.x, k.y));
    if (kept || (!g.lost && far(g) < GONE)) return true;
    for (const s of g.slots) { const k = s.car >= 0 ? c.cars.find((q) => q.id === s.car) : null; if (k && g.inside(k.x, k.y)) { k.gone = true; k.garage = undefined; } s.car = -1; }
    for (const d of g.doors) { d.open = 0; d.want = false; }
    return false;
  });
  for (const g of seen.values()) if (!keep.includes(g) && far(g) < LIVE) keep.push(g);
  if (!flying && w.spotCars) for (const g of photosOf(w)) if (!g.lost && w.spotCars.has(g.spec.block!) && far(g) < LIVE && !keep.includes(g)) keep.push(g);
  w.garages = keep as unknown as Garages;
}
export function garageAt(w: World, x: number, y: number): Garage | null {
  for (const g of garagesOf(w)) if (Math.abs(g.spec.a[0] - x) < 250 && Math.abs(g.spec.a[1] - y) < 250 && g.inside(x, y)) return g;
  return null;
}
/** The garage with this number, if it's in the game now. */
export const garageById = (w: World, id: number) => ((w.garages as unknown as Garage[] | undefined) ?? []).find((g) => g.id === id) ?? null;
/** Would something standing here be in the way of a garage's door? */
export function atGarageDoor(w: World, x: number, y: number) {
  return garagesOf(w).some((g) => g.onDrive(x, y, 150)); // (nor parked on the street across its drive)
}

/** The garage door the (swapped-in) player is at, on foot: how far, and which. */
export function doorAt(c: City): { g: Garage; i: number; d: number } | null {
  const pl = c.player;
  if (pl.car >= 0 || pl.plane >= 0 || pl.shop !== undefined || pl.swim || c.status !== 'play') return null;
  let best: { g: Garage; i: number; d: number } | null = null;
  for (const g of garagesOf(c.world)) {
    const { u, v } = g.local(pl.x, pl.y);
    if (u < -g.deep || u > REACH * 2 || v < g.left - REACH || v > g.right + REACH) continue;
    g.doors.forEach((d, i) => {
      const dv = Math.max(d.v0 - v, 0, v - d.v1), dist = Math.hypot(Math.max(0, Math.abs(u) - 6), dv);
      if (dist < REACH && (!best || dist < best.d)) best = { g, i, d: dist };
    });
  }
  return best;
}
/** The way from a garage into its house, when the player stands at it. */
function homeDoor(c: City) {
  const pl = c.player, g = pl.car < 0 && pl.shop === undefined && c.status === 'play' ? garageAt(c.world, pl.x, pl.y) : null;
  if (!g?.spec.home) return null;
  const p = g.local(pl.x, pl.y), s = c.shops.find((q) => q.key === g.spec.home);
  return s && p.u < -g.deep + 26 && p.v < g.left + 24 ? s : null;
}
/** Where you come into a home's garage from the house. */
export function garageOfHome(c: City, key: string) {
  const g = garagesOf(c.world).find((q) => q.spec.home === key);
  return g ? { ...g.at(-g.deep + BENCH + 9, g.left + 12), a: g.a } : null;
}

/** The garage door the button works now: not while a shop's (or the house's own) front door is closer. */
function mine(c: City) {
  const at = doorAt(c), s = at && doorNear(c);
  return s && Math.hypot(s.x - c.player.x, s.y - c.player.y) < at.d + 4 ? null : at;
}
/** The button, at a garage: the door up or down, or into the house. */
export function useGarage(c: City): boolean {
  const s = homeDoor(c);
  if (s) { goIn(c, s); const at = byGarageDoor(c, s); if (at) { c.player.x = at.x; c.player.y = at.y; c.player.a = at.a; } return true; }
  const at = mine(c);
  if (!at) return false;
  const d = at.g.doors[at.i];
  d.want = !d.want;
  return true;
}
/** What the button would do here. */
export function garageHint(c: City): string | null {
  if (homeDoor(c)) return 'go into the house';
  const at = mine(c);
  return at ? (at.g.doors[at.i].want ? 'close the garage' : 'open the garage') : null;
}
/** Can the player get at this car? Not through a garage's shut door. */
export function canReach(c: City, car: Car) {
  const g = garageAt(c.world, car.x, car.y), at = garageAt(c.world, c.player.x, c.player.y);
  return g === at || !!(g ?? at)?.doors.some((d) => d.open > 0.8);
}

/** Once a tick: doors move, cars stand in their places, and a driver's doors open by themselves. */
export function stepGarages(c: City, dt: number) {
  findGarages(c, dt);
  const all = garagesOf(c.world);
  if (!all.length) return;
  for (const g of all) {
    if (g.game !== c) { g.game = c; for (const d of g.doors) { d.open = 0; d.want = false; } for (const s of g.slots) { s.car = -1; s.emptyT = -1e9; s.n = 0; } }
    let near = Infinity;
    for (const q of c.seats) {
      const pl = q.player, p = g.local(pl.x, pl.y);
      near = Math.min(near, Math.hypot(p.u, p.v - (g.left + g.right) / 2));
      const car = pl.car >= 0 ? c.cars.find((k) => k.id === pl.car) : null;
      if (!car || p.u < -g.deep || p.u > 110 || pl.shop !== undefined) continue;
      const toward = -(Math.cos(car.a) * g.ux + Math.sin(car.a) * g.uy), slow = Math.hypot(car.vx, car.vy) < 260;
      if (g.service && serve(c, g, car, p.u, dt)) continue;
      g.doors.forEach((d) => { if (p.v > d.v0 - 8 && p.v < d.v1 + 8 && (p.u < 0 ? p.v > d.v0 && p.v < d.v1 : toward > 0.7 && slow)) d.want = true; });
    }
    if (near > 600) for (const d of g.doors) d.want = false; // nobody about: shut again
    for (const d of g.doors) {
      if (!d.want && d.open > 0 && near < 700) { // something in the doorway: back up it goes
        const busy = (x: number, y: number, r: number) => { const p = g.local(x, y); return Math.abs(p.u) < r && p.v > d.v0 - 4 && p.v < d.v1 + 4; };
        if (c.seats.some((q) => q.player.shop === undefined && q.player.car < 0 && busy(q.player.x, q.player.y, 8)) || c.cars.some((k) => Math.abs(k.x - g.spec.a[0]) < 200 && busy(k.x, k.y, MODELS[k.kind].l / 2 + 2)) || c.peds.some((k) => busy(k.x, k.y, 8))) d.want = true;
      }
      d.open = Math.max(0, Math.min(1, d.open + (d.want ? ROLL : -ROLL) * dt));
    }
    stock(c, g, near);
    if (near < (g.found ? 90 : 350) && !told.has(c)) { told.add(c); toast(c, 'That garage opens. Have a look inside.'); }
  }
}
/** A car in a body shop's bay: stopped inside, the door comes down, it's fixed and painted, and up it goes. False: not being seen to. */
function serve(c: City, g: Garage, car: Car, u: number, dt: number): boolean {
  if (u > 0) { if (u > 60 && g.did === car.id) g.did = -1; return false; }
  if (g.did === car.id) return false; // done: out you go
  if (u > -MODELS[car.kind].l / 2 - 3 || Math.hypot(car.vx, car.vy) > 14) { g.work = 0; return false; }
  for (const d of g.doors) d.want = false;
  if (g.doors.some((d) => d.open > 0)) { g.work = 0; return true; }
  if ((g.work += dt) < 2.6) return true;
  g.work = 0; g.did = car.id; respray(c, car);
  return false;
}
const told = new WeakSet<City>();

/** A garage's cars: there while someone is in the neighbourhood; a taken one is replaced later, while nobody looks. */
function stock(c: City, g: Garage, near: number) {
  const SEE = g.found ? 420 : SEEN, HIDE = g.found ? 900 : SEEN + 900;
  g.slots.forEach((s, i) => {
    if (!s.kind) return;
    const car = s.car >= 0 ? c.cars.find((k) => k.id === s.car) : null;
    if (s.car >= 0 && (!car || !g.inside(car.x, car.y))) { // driven off (or gone with the old map)
      if (car) { car.garage = undefined; s.emptyT = c.t; s.n++; }
      s.car = -1;
    } else if (car && near > HIDE && car.driver === 'none') { car.gone = true; car.garage = undefined; s.car = -1; }
    if (g.spec.own && !g.fit) return; // not measured yet: it has no floor, and the car would stand on the roof
    if (s.car >= 0 || near > SEE || c.t - s.emptyT < REFILL || (s.n > 0 && near < 900)) return;
    const m = MODELS[s.kind], u = -10 - m.l / 2, v = g.mid(i), at = g.at(u, v);
    if (c.cars.some((k) => Math.hypot(k.x - at.x, k.y - at.y) < (k.driver === 'player' || g.inside(k.x, k.y) ? 25 : 0))) return; // someone parked their own there
    const k = spawnCar(c, s.kind, (HYPER.has(s.kind) ? LOUD : PAINT)[(g.id * 3 + i * 5 + s.n * 7) % (HYPER.has(s.kind) ? LOUD : PAINT).length], at.x, at.y, g.a, 'none');
    k.garage = g.id; s.car = k.id;
  });
}
/** Cars left in a garage stay there. */
export function keepParked(c: City, car: Car) {
  if (garageAt(c.world, car.x, car.y)) car.garage ??= -1;
}
