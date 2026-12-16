/**
 * Houses you can walk into: the real shell, made-up rooms.
 *
 * The outside is the real house: its outline from the map, which part has an upstairs from the 2018 USGS lidar's
 * roof heights, and the front door, garage doors and front windows where the street photos (Mapillary) show them,
 * measured by hand. The rooms inside are made up to fit: nobody's actual floor plan is known or used. They're laid
 * out the way houses like it usually are (living rooms at the front, the kitchen by the garage, bedrooms upstairs off
 * a hall), each grown from a seed until the house is full.
 *
 * In the game a house is a shop of kind 'home' (shops.ts): the same door, the same "inside" for the police and the
 * camera. Its frame is the shop's, in metres here: u out of the front (the house is at u < 0), v along the front.
 */
import { footprint, furnish, type Act, type Item } from './furnish';
import { toXY } from './place';
import { buildingsNear, inPoly, type Bld, type World } from './rocklin';
import { garageOfHome } from './garages';
import { fromRoom, goOut, polyDist, toRoom, type Shop } from './shops';
import { act, toast, type City, type Input } from './sim';
import { GUNS } from './weapons';

/** A rectangle in a house's frame (metres). */
export interface Box { u0: number; u1: number; v0: number; v1: number }

/** What the photos and the lidar say about one house, in its frame (metres). */
export interface HomeSpec {
  /** The frame's origin: on the map outline's front wall, in front of the door (the porch's mouth if it is set back). */
  lat: number; lon: number;
  /** The front door: its middle, and how wide. */
  door: { u: number; v: number; w: number };
  /** Inside the outline but outdoors (porches). */
  cut?: Box[];
  garage?: Box;
  /** The garage doors on its front wall, from v to v. */
  garageDoors?: [number, number][];
  /** Where there is an upstairs. */
  upper?: Box[];
  /** Windows the photos show on the front walls: on the wall at u, from v0 to v1, sill and head over that floor. */
  windows?: { floor: number; u: number; v0: number; v1: number; sill: number; head: number }[];
}

/**
 * The houses measured so far. North of Rocklin High: a two-storey stucco house with a three-car garage. The front
 * door is set back in a porch beside the garage; the lidar puts the upstairs over everything but the front 3.8 m
 * (garage front and porch) and the single-storey wing on the left, which has one tall shuttered window.
 */
export const HOMES: HomeSpec[] = [{
  lat: 38.8160852, lon: -121.25199,
  door: { u: -1.5, v: 0, w: 0.95 },
  cut: [{ u0: -1.5, u1: 0.5, v0: -1.7, v1: 1.35 }],
  garage: { u0: -6.5, u1: 0.5, v0: 2.45, v1: 10.5 },
  garageDoors: [[2.72, 4.82], [5.12, 9.52]],
  upper: [{ u0: -17.4, u1: -3.8, v0: -1.7, v1: 10.5 }],
  windows: [
    { floor: 0, u: 0, v0: 1.45, v1: 1.85, sill: 0.35, head: 2.05 }, // the narrow window by the porch
    { floor: 0, u: -4.95, v0: -2.6, v1: -1.7, sill: 0.8, head: 3.0 }, // the wing's tall one
    { floor: 1, u: -3.8, v0: 5.38, v1: 6.92, sill: 1.0, head: 2.2 }, // over the garage, with the shutters
    { floor: 1, u: -3.8, v0: 2.62, v1: 3.12, sill: 1.55, head: 2.1 },
  ],
}];

/** Heights (m): the upstairs floor, the ceilings downstairs (under the upstairs / single-storey) and upstairs. */
export const FH = 3.0, CEIL0 = 2.75, TALL = 3.2, CEIL1 = 2.6;

export type RoomKind = 'foyer' | 'den' | 'living' | 'dining' | 'family' | 'kitchen' | 'laundry' | 'powder' | 'garage' | 'stair' | 'hall' | 'master' | 'bed' | 'bath' | 'mbath' | 'closet';
export interface Room {
  id: number; kind: RoomKind; floor: number;
  /** How big it wants to be (m²), and is. */
  want: number; area: number;
  cells: number[];
  /** Its middle (u, v). */
  mid: [number, number];
}
export type HoleKind = 'door' | 'arch' | 'front' | 'garage' | 'window' | 'frosted' | 'slider';
export interface Hole {
  /** Along the wall (m), and from the floor up. */
  t0: number; t1: number; y0: number; y1: number; kind: HoleKind;
  /** A door's leaf: hinged at t0 (or t1 when `hinge1`), swung open into the low (-1) or high (+1) side. */
  swing?: number; hinge1?: boolean;
}
export interface Wall {
  floor: number;
  /** The line u = at (on 'u', running along v) or v = at (on 'v'), from s0 to s1 along it. */
  on: 'u' | 'v'; at: number; s0: number; s1: number;
  /** The rooms on its low and high side (-1: outdoors). */
  lo: number; hi: number;
  /** Height over its floor. */
  h: number;
  kind: 'wall' | 'rail' | 'open';
  holes: Hole[];
}
export interface Stair {
  box: Box;
  /** Which way is up: along u or v, and the sign. */
  along: 'u' | 'v'; sign: number;
  run: number;
}
export interface Plan {
  us: number[]; vs: number[]; nu: number; nv: number;
  /** Per floor, per cell: its room (-1 outdoors or no floor). */
  own: Int16Array[];
  /** Per floor, per cell: the ceiling's height over that floor. */
  ceil: Float32Array[];
  rooms: Room[]; walls: Wall[]; stair: Stair | null;
  door: { u: number; v: number; w: number };
  /** Walls for walking into, per floor: [u0, v0, u1, v1, half thickness]. */
  solid: number[][][];
  /** The furniture (furnish.ts). */
  items: Item[];
  /** What of it you walk into, per floor: [u0, v0, u1, v1, item id]. */
  blocks: number[][][];
  /** What's switched on or open (lights default on, doors default open): see `homeUse`. */
  on: Record<string, boolean>;
  /** Closed doors, per floor: [u0, v0, u1, v1, half thickness], like `solid`. */
  shut: number[][][];
}

/* ------------------------------------------------------------------ the rooms a house has */
interface Want { kind: RoomKind; area: number; at: [number, number]; hall?: boolean }
/** Where each room likes to be: (0 front … 1 back, -1 the side away from the garage … 1 the garage's side). */
const DOWN: Want[] = [
  { kind: 'living', area: 22, at: [0.25, -1] },
  { kind: 'family', area: 26, at: [1, -0.4] },
  { kind: 'kitchen', area: 18, at: [0.75, 0.9] },
  { kind: 'dining', area: 13, at: [0.65, -1] },
  { kind: 'laundry', area: 5, at: [0.5, 1] },
  { kind: 'powder', area: 3, at: [0.45, 0.35] },
  { kind: 'den', area: 11, at: [0.5, 0.65] },
];
const UP: Want[] = [
  { kind: 'master', area: 20, at: [1, 0], hall: true },
  { kind: 'mbath', area: 9, at: [1, 1] },
  { kind: 'bed', area: 12, at: [0, -1], hall: true },
  { kind: 'bed', area: 12, at: [0, 1], hall: true },
  { kind: 'bath', area: 5.5, at: [0.15, 0.2], hall: true },
  { kind: 'bed', area: 12, at: [0.6, -1], hall: true },
  { kind: 'bed', area: 12, at: [0.6, 1], hall: true },
];
/** How far past its size each kind of room may grow to fill the house. */
const MAXK: Partial<Record<RoomKind, number>> = { den: 1.6, powder: 1.35, laundry: 1.5, bath: 1.5, mbath: 1.6, closet: 1, foyer: 2.2, bed: 2.6, master: 2.4 };
const PUBLIC = new Set<RoomKind>(['foyer', 'living', 'dining', 'family', 'kitchen', 'hall']);
const OPEN = new Set(['kitchen|family', 'family|kitchen', 'kitchen|dining', 'dining|kitchen', 'family|dining', 'dining|family']);
/** Whom a room's one door opens onto, best first. */
const ACCESS: Partial<Record<RoomKind, RoomKind[]>> = {
  den: ['foyer', 'hall', 'living', 'family', 'kitchen', 'dining'],
  powder: ['foyer', 'hall', 'family', 'kitchen', 'living', 'dining', 'laundry'],
  laundry: ['kitchen', 'hall', 'family', 'foyer', 'dining'],
  garage: ['laundry', 'kitchen', 'foyer', 'hall', 'family', 'dining', 'living'],
  bed: ['hall', 'living', 'family', 'foyer', 'dining'],
  master: ['hall', 'living', 'family', 'foyer'],
  bath: ['hall', 'bed', 'foyer', 'family'],
  mbath: ['master', 'hall'],
  closet: ['master', 'bed', 'hall', 'foyer', 'living', 'family'],
};
const WIN: Partial<Record<RoomKind, { w: number; sill: number; head: number; kind: HoleKind }>> = {
  living: { w: 1.8, sill: 0.5, head: 2.15, kind: 'window' }, den: { w: 1.5, sill: 0.75, head: 2.15, kind: 'window' }, family: { w: 1.8, sill: 0.5, head: 2.15, kind: 'window' },
  dining: { w: 1.5, sill: 0.6, head: 2.15, kind: 'window' }, kitchen: { w: 1.2, sill: 1.05, head: 2.15, kind: 'window' },
  master: { w: 1.8, sill: 0.75, head: 2.15, kind: 'window' }, bed: { w: 1.5, sill: 0.75, head: 2.15, kind: 'window' },
  bath: { w: 0.75, sill: 1.35, head: 2.05, kind: 'frosted' }, mbath: { w: 0.9, sill: 1.35, head: 2.05, kind: 'frosted' },
  powder: { w: 0.6, sill: 1.4, head: 2.05, kind: 'frosted' }, laundry: { w: 0.75, sill: 1.35, head: 2.05, kind: 'frosted' },
};

/* ------------------------------------------------------------------ geometry helpers */
const inBox = (b: Box, u: number, v: number) => u >= b.u0 && u <= b.u1 && v >= b.v0 && v <= b.v1;
function inOutline(p: [number, number][], u: number, v: number) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [ui, vi] = p[i], [uj, vj] = p[j];
    if ((vi > v) !== (vj > v) && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) ins = !ins;
  }
  return ins;
}

/** A fine raster (10 cm) of where there's floor, with a running sum so any box can be checked at once. */
class Mask {
  readonly n: number; readonly m: number; private sum: Int32Array;
  constructor(readonly u0: number, readonly v0: number, u1: number, v1: number, f: (u: number, v: number) => boolean) {
    this.n = Math.ceil((u1 - u0) / 0.1); this.m = Math.ceil((v1 - v0) / 0.1);
    this.sum = new Int32Array((this.n + 1) * (this.m + 1));
    for (let j = 0; j < this.m; j++) for (let i = 0; i < this.n; i++) {
      const k = (j + 1) * (this.n + 1) + i + 1;
      this.sum[k] = (f(u0 + (i + 0.5) * 0.1, v0 + (j + 0.5) * 0.1) ? 1 : 0) + this.sum[k - 1] + this.sum[k - this.n - 1] - this.sum[k - this.n - 2];
    }
  }
  /** Floor all over the box? */
  all(b: Box) {
    const i0 = Math.round((b.u0 - this.u0) / 0.1), i1 = Math.round((b.u1 - this.u0) / 0.1), j0 = Math.round((b.v0 - this.v0) / 0.1), j1 = Math.round((b.v1 - this.v0) / 0.1);
    if (i0 < 0 || j0 < 0 || i1 > this.n || j1 > this.m || i1 <= i0 || j1 <= j0) return false;
    const W = this.n + 1, s = this.sum[j1 * W + i1] - this.sum[j0 * W + i1] - this.sum[j1 * W + i0] + this.sum[j0 * W + i0];
    return s === (i1 - i0) * (j1 - j0);
  }
  /** How much of the box has floor (0–1). */
  part(b: Box) {
    const i0 = Math.max(0, Math.round((b.u0 - this.u0) / 0.1)), i1 = Math.min(this.n, Math.round((b.u1 - this.u0) / 0.1));
    const j0 = Math.max(0, Math.round((b.v0 - this.v0) / 0.1)), j1 = Math.min(this.m, Math.round((b.v1 - this.v0) / 0.1));
    const all = Math.max(1, Math.round((b.u1 - b.u0) / 0.1) * Math.round((b.v1 - b.v0) / 0.1));
    if (i1 <= i0 || j1 <= j0) return 0;
    const W = this.n + 1;
    return (this.sum[j1 * W + i1] - this.sum[j0 * W + i1] - this.sum[j1 * W + i0] + this.sum[j0 * W + i0]) / all;
  }
}

const RUN = 4.0, STAIR_W = 1.1, HALL_W = 1.15;
/** A box from the stair's frame: `a` along the climb from its bottom end (negative: before it), `b` across from its low side. */
function stairBox(along: 'u' | 'v', sign: number, base: number, side: number, a0: number, a1: number, b0: number, b1: number): Box {
  const p = base + sign * a0, q = base + sign * a1;
  return along === 'u' ? { u0: Math.min(p, q), u1: Math.max(p, q), v0: side + b0, v1: side + b1 } : { u0: side + b0, u1: side + b1, v0: Math.min(p, q), v1: Math.max(p, q) };
}
/** Where the stairs go: a straight flight with floor at both ends, near the front door, along a wall if it can. */
function placeStair(m0: Mask, m1: Mask, door: { u: number; v: number }, lo: [number, number], hi: [number, number], uLines: number[], vLines: number[]) {
  let best: { s: Stair; land: Box; score: number } | null = null;
  const tries = (a: number, b: number, at: number[], off: number) => {
    const out = at.flatMap((x) => [x + 0.01, x - off - 0.01]);
    for (let x = a; x <= b; x += 0.15) out.push(x);
    return out.filter((x) => x >= a - 1e-6 && x <= b + 1e-6);
  };
  for (const along of ['u', 'v'] as const) for (const sign of [-1, 1]) {
    const [a0, a1] = along === 'u' ? [lo[0], hi[0]] : [lo[1], hi[1]], [b0, b1] = along === 'u' ? [lo[1], hi[1]] : [lo[0], hi[0]];
    const bases = tries(a0, a1, along === 'u' ? uLines : vLines, 0).map((x) => x + (sign < 0 ? -0.01 : 0.01) * 2), sides = tries(b0, b1 - STAIR_W, along === 'u' ? vLines : uLines, STAIR_W);
    for (const base of bases) for (const side of sides) {
      const box = stairBox(along, sign, base, side, 0, RUN, 0, STAIR_W);
      if (!m0.all(box) || !m1.all(box)) continue;
      if (!m0.all(stairBox(along, sign, base, side, -1.0, 0, 0, STAIR_W))) continue; // room to step on at the bottom
      if (!m1.all(stairBox(along, sign, base, side, RUN, RUN + 1.2, 0, STAIR_W))) continue; // and off at the top
      const bu = along === 'u' ? base - sign * 0.5 : side + STAIR_W / 2, bv = along === 'u' ? side + STAIR_W / 2 : base - sign * 0.5;
      const d = Math.hypot(bu - door.u, bv - door.v);
      if (d < 1.3) continue; // not in the doorway
      let score = -d;
      const wallLo = 1 - m0.part(stairBox(along, sign, base, side, 0, RUN, -0.3, 0)), wallHi = 1 - m0.part(stairBox(along, sign, base, side, 0, RUN, STAIR_W, STAIR_W + 0.3));
      score += Math.max(wallLo, wallHi) * 2.5; // against a wall (or the garage)
      if (!best || score > best.score) best = { s: { box, along, sign, run: RUN }, score, land: stairBox(along, sign, base, side, RUN, RUN + HALL_W, 0, STAIR_W) };
    }
  }
  return best;
}

/**
 * The upstairs hall: from the top of the stairs straight across the floor both ways; where the far side is too deep
 * for one room, a spur down its middle with a room across the end (the main bedroom, usually).
 */
function upHall(m1: Mask, s: Stair, land: Box): { halls: Box[]; end: Box | null } {
  const across: 'u' | 'v' = s.along === 'u' ? 'v' : 'u';
  const strip = (b: Box, d: number, k: number): Box => (across === 'u' ? (d > 0 ? { ...b, u0: b.u1, u1: b.u1 + k } : { ...b, u1: b.u0, u0: b.u0 - k }) : (d > 0 ? { ...b, v0: b.v1, v1: b.v1 + k } : { ...b, v1: b.v0, v0: b.v0 - k }));
  const hall = { ...land };
  for (const d of [-1, 1]) for (let g = 0; g < 200 && m1.all(strip(hall, d, 0.1)); g++) Object.assign(hall, d > 0 ? (across === 'u' ? { u1: hall.u1 + 0.1 } : { v1: hall.v1 + 0.1 }) : (across === 'u' ? { u0: hall.u0 - 0.1 } : { v0: hall.v0 - 0.1 }));
  // how deep the floor goes on past the hall, at its middle
  const mid = across === 'u' ? (hall.u0 + hall.u1) / 2 : (hall.v0 + hall.v1) / 2;
  const probe = (k: number): Box => { const a = s.sign > 0 ? (s.along === 'u' ? hall.u1 : hall.v1) : (s.along === 'u' ? hall.u0 : hall.v0), p = a + s.sign * k; return s.along === 'u' ? { u0: Math.min(a, p), u1: Math.max(a, p), v0: mid - 0.05, v1: mid + 0.05 } : { u0: mid - 0.05, u1: mid + 0.05, v0: Math.min(a, p), v1: Math.max(a, p) }; };
  let depth = 0;
  while (depth < 30 && m1.all(probe(depth + 0.1))) depth += 0.1;
  if (depth < 6.5) return { halls: [hall], end: null };
  const sp = probe(depth - 3.6), all = probe(depth), w = HALL_W / 2;
  // the room across the spur's end: as wide as the hall runs, from the spur's end to the far wall
  const far = s.along === 'u' ? { u0: Math.min(all.u0, all.u1, s.sign > 0 ? sp.u1 : all.u0), u1: s.sign > 0 ? all.u1 : sp.u0, v0: hall.v0, v1: hall.v1 } : { v0: s.sign > 0 ? sp.v1 : all.v0, v1: s.sign > 0 ? all.v1 : sp.v0, u0: hall.u0, u1: hall.u1 };
  return { halls: [hall, s.along === 'u' ? { ...sp, v0: mid - w, v1: mid + w } : { ...sp, u0: mid - w, u1: mid + w }], end: far };
}

/** Grid lines through the outline's corners and every other edge that isn't crowding one (no slivers), then split
 *  to at most 60 cm. */
function lines(main: number[], more: number[], lo: number, hi: number) {
  const out: number[] = [];
  for (const x of [lo, hi, ...main].sort((a, b) => a - b)) if (x >= lo - 1e-6 && x <= hi + 1e-6 && (!out.length || x - out[out.length - 1] > 0.05)) out.push(x);
  for (const x of more) if (x > lo && x < hi && out.every((y) => Math.abs(x - y) > 0.45)) out.push(x);
  out.sort((a, b) => a - b);
  const res = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const d = out[i] - out[i - 1], n = Math.max(1, Math.ceil(d / 0.6 - 1e-6));
    for (let k = 1; k <= n; k++) res.push(out[i - 1] + (d * k) / n);
  }
  return res;
}

/* ------------------------------------------------------------------ the plan */
/** Lay out a house: `outline` in its frame (metres), and what was measured. */
export function planHome(outline: [number, number][], spec: HomeSpec): Plan {
  const lo: [number, number] = [Infinity, Infinity], hi: [number, number] = [-Infinity, -Infinity];
  for (const [u, v] of outline) { lo[0] = Math.min(lo[0], u); lo[1] = Math.min(lo[1], v); hi[0] = Math.max(hi[0], u); hi[1] = Math.max(hi[1], v); }
  const cut = spec.cut ?? [], garage = spec.garage, upper = spec.upper ?? [];
  const inside = (u: number, v: number) => inOutline(outline, u, v) && !cut.some((b) => inBox(b, u, v));
  const m0 = new Mask(lo[0], lo[1], hi[0], hi[1], (u, v) => inside(u, v) && !(garage && inBox(garage, u, v)));
  const m1 = new Mask(lo[0], lo[1], hi[0], hi[1], (u, v) => inside(u, v) && upper.some((b) => inBox(b, u, v)));
  const twoUp = upper.length > 0;
  const lineU = [...outline.map((p) => p[0]), ...cut.flatMap((b) => [b.u0, b.u1]), ...(garage ? [garage.u0, garage.u1] : []), ...upper.flatMap((b) => [b.u0, b.u1])];
  const lineV = [...outline.map((p) => p[1]), ...cut.flatMap((b) => [b.v0, b.v1]), ...(garage ? [garage.v0, garage.v1] : []), ...upper.flatMap((b) => [b.v0, b.v1])];
  const st = twoUp ? placeStair(m0, m1, spec.door, lo, hi, lineU, lineV) : null;

  const up = st ? upHall(m1, st.s, st.land) : { halls: [], end: null }, halls = up.halls;
  // the main suite across the end of the hall's spur: the bedroom, and its bathroom at the garage's end
  let suite: Box[] = [];
  if (up.end) {
    const e = up.end, gside = garage ? (garage.v0 + garage.v1) / 2 > (e.v0 + e.v1) / 2 : true, bw = 2.7;
    suite = st!.s.along === 'u' ? (gside ? [{ ...e, v1: e.v1 - bw }, { ...e, v0: e.v1 - bw }] : [{ ...e, v0: e.v0 + bw }, { ...e, v1: e.v0 + bw }])
      : (gside ? [{ ...e, u1: e.u1 - bw }, { ...e, u0: e.u1 - bw }] : [{ ...e, u0: e.u0 + bw }, { ...e, u1: e.u0 + bw }]);
  }
  const boxes = [...cut, ...(garage ? [garage] : []), ...upper, ...(st ? [st.s.box, st.land] : []), ...halls, ...suite];
  const us = lines(outline.map((p) => p[0]), [spec.door.u, ...boxes.flatMap((b) => [b.u0, b.u1])], lo[0], hi[0]);
  const vs = lines(outline.map((p) => p[1]), boxes.flatMap((b) => [b.v0, b.v1]), lo[1], hi[1]);
  const nu = us.length - 1, nv = vs.length - 1, N = nu * nv;
  const cu = (k: number) => (us[k % nu] + us[(k % nu) + 1]) / 2, cv = (k: number) => (vs[Math.floor(k / nu)] + vs[Math.floor(k / nu) + 1]) / 2;
  const area = (k: number) => (us[(k % nu) + 1] - us[k % nu]) * (vs[Math.floor(k / nu) + 1] - vs[Math.floor(k / nu)]);
  const floors = twoUp ? 2 : 1;
  const own = Array.from({ length: floors }, () => new Int16Array(N).fill(-1));
  for (let k = 0; k < N; k++) {
    const u = cu(k), v = cv(k);
    if (!inside(u, v)) continue;
    own[0][k] = -2;
    if (twoUp && upper.some((b) => inBox(b, u, v))) own[1][k] = -2;
  }
  const nb = (k: number) => {
    const i = k % nu, j = Math.floor(k / nu), out: number[] = [];
    if (i > 0) out.push(k - 1); if (i < nu - 1) out.push(k + 1); if (j > 0) out.push(k - nu); if (j < nv - 1) out.push(k + nu);
    return out;
  };
  const rooms: Room[] = [];
  const room = (kind: RoomKind, floor: number, want: number): Room => { const r: Room = { id: rooms.length, kind, floor, want, area: 0, cells: [], mid: [0, 0] }; rooms.push(r); return r; };
  const take = (r: Room, k: number) => { own[r.floor][k] = r.id; r.cells.push(k); r.area += area(k); };
  const fixed = (kind: RoomKind, floor: number, b: Box) => {
    const r = room(kind, floor, 0);
    for (let k = 0; k < N; k++) if (own[floor][k] === -2 && inBox(b, cu(k), cv(k))) take(r, k);
    r.want = r.area;
    return r;
  };
  if (garage) fixed('garage', 0, garage);
  if (st) {
    fixed('stair', 0, st.s.box); fixed('stair', 1, st.s.box);
    const h = fixed('hall', 1, st.land);
    for (let k = 0; k < N; k++) if (own[1][k] === -2 && halls.some((b) => inBox(b, cu(k), cv(k)))) take(h, k);
    h.want = h.area;
    if (suite.length) { fixed('master', 1, suite[0]); fixed('mbath', 1, suite[1]); }
  }
  // the front hall, just inside the door
  const cellAt = (u: number, v: number) => {
    const i = us.findIndex((x, n) => n < nu && u >= x && u <= us[n + 1]), j = vs.findIndex((x, n) => n < nv && v >= x && v <= vs[n + 1]);
    return i < 0 || j < 0 ? -1 : j * nu + i;
  };
  const foyer = room('foyer', 0, 7), fk = cellAt(spec.door.u - 0.3, spec.door.v);
  if (fk >= 0 && own[0][fk] === -2) take(foyer, fk);

  // the rest, each from a seed where that kind of room likes to be
  const gv = garage ? Math.sign((garage.v0 + garage.v1) / 2 - spec.door.v) || 1 : 1;
  const program = twoUp ? [DOWN.map((w) => ({ ...w, floor: 0 })), UP.map((w) => ({ ...w, floor: 1 }))].flat() : [...DOWN, ...UP].map((w) => ({ ...w, floor: 0, hall: false }));
  for (let f = 0; f < floors; f++) { // as many bedrooms as fit
    const room0 = [...own[f].keys()].filter((k) => own[f][k] === -2).reduce((a, k) => a + area(k), 0);
    const placed = (w: Want) => rooms.some((r) => r.floor === f && r.kind === w.kind && (w.kind === 'master' || w.kind === 'mbath'));
    let want = program.filter((w) => w.floor === f && !placed(w)).reduce((a, w) => a + w.area, 0);
    for (let i = program.length - 1; i >= 0 && want > room0 * 0.8; i--) if (program[i].floor === f && program[i].kind === 'bed') { want -= program[i].area; program.splice(i, 1); }
  }
  const hallNext = (f: number, k: number) => nb(k).some((n) => own[f][n] >= 0 && rooms[own[f][n]].kind === 'hall');
  for (const w of program) {
    const f = w.floor;
    if (rooms.some((r) => r.floor === f && r.kind === w.kind && (w.kind === 'master' || w.kind === 'mbath'))) continue; // already laid out
    let free = [...own[f].keys()].filter((k) => own[f][k] === -2);
    if (w.hall && free.some((k) => hallNext(f, k))) free = free.filter((k) => hallNext(f, k));
    if (!free.length) continue;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < N; k++) if (own[f][k] !== -1) { u0 = Math.min(u0, cu(k)); u1 = Math.max(u1, cu(k)); v0 = Math.min(v0, cv(k)); v1 = Math.max(v1, cv(k)); }
    const tu = u1 - w.at[0] * (u1 - u0), tv = (v0 + v1) / 2 + (w.at[1] * gv * (v1 - v0)) / 2;
    let bk = -1, bs = Infinity;
    for (const k of free) {
      let s = Math.hypot(cu(k) - tu, cv(k) - tv);
      for (const r of rooms) if (r.floor === f && r.cells.length && !['garage', 'stair', 'hall'].includes(r.kind)) s += Math.max(0, 2.2 - Math.hypot(cu(k) - cu(r.cells[0]), cv(k) - cv(r.cells[0]))) * 4; // apart from the other seeds
      if (s < bs) { bs = s; bk = k; }
    }
    take(room(w.kind, f, w.area), bk);
  }

  // grow them as rectangles, the most behind first, until full or stuck; then bigger, while there's room
  const growable = rooms.filter((r) => !['garage', 'stair', 'hall'].includes(r.kind) && r.cells.length);
  const rect = new Map<number, [number, number, number, number]>(growable.map((r) => [r.id, [r.cells[0] % nu, r.cells[0] % nu, Math.floor(r.cells[0] / nu), Math.floor(r.cells[0] / nu)]]));
  const strip = (r: Room, side: number): number[] | null => {
    const [i0, i1, j0, j1] = rect.get(r.id)!, out: number[] = [];
    if (side < 2) { const i = side ? i1 + 1 : i0 - 1; if (i < 0 || i >= nu) return null; for (let j = j0; j <= j1; j++) out.push(j * nu + i); }
    else { const j = side === 3 ? j1 + 1 : j0 - 1; if (j < 0 || j >= nv) return null; for (let i = i0; i <= i1; i++) out.push(j * nu + i); }
    return out.every((k) => own[r.floor][k] === -2) ? out : null;
  };
  for (const scale of [1, 1.35, 1.8, 2.6, 4]) {
    const stuck = new Set<number>();
    for (let guard = 0; guard < 4000; guard++) {
      const live = growable.filter((r) => !stuck.has(r.id) && r.area < r.want * Math.min(scale, MAXK[r.kind] ?? 99)).sort((a, b) => a.area / a.want - b.area / b.want);
      if (!live.length) break;
      for (const r of live) {
        let best: number[] | null = null, bside = -1, bsc = Infinity;
        for (let side = 0; side < 4; side++) {
          const s = strip(r, side);
          if (!s) continue;
          const [i0, i1, j0, j1] = rect.get(r.id)!;
          const ni0 = side === 0 ? i0 - 1 : i0, ni1 = side === 1 ? i1 + 1 : i1, nj0 = side === 2 ? j0 - 1 : j0, nj1 = side === 3 ? j1 + 1 : j1;
          const du = us[ni1 + 1] - us[ni0], dv = vs[nj1 + 1] - vs[nj0], asp = Math.max(du, dv) / Math.min(du, dv);
          if (asp > 2.4 && r.area > r.want * 0.3) continue;
          if (asp < bsc) { bsc = asp; best = s; bside = side; }
        }
        if (!best) { stuck.add(r.id); continue; }
        for (const k of best) take(r, k);
        const q = rect.get(r.id)!;
        if (bside === 0) q[0]--; else if (bside === 1) q[1]++; else if (bside === 2) q[2]--; else q[3]++;
      }
    }
  }
  // a thin gap (under 1.6 m) between a room and an outside wall, all along it: the room runs on to the wall
  for (const r of growable) for (let side = 0; side < 4; side++) {
    const q = rect.get(r.id)!, saved = [...q] as [number, number, number, number], got: number[] = [];
    let depth = 0, s2: number[] | null;
    while ((s2 = strip(r, side))) {
      const k0 = s2[0], i = k0 % nu, j = Math.floor(k0 / nu);
      depth += side < 2 ? us[i + 1] - us[i] : vs[j + 1] - vs[j];
      got.push(...s2);
      s2.forEach((k) => (own[r.floor][k] = -3)); // held while we look further
      if (side === 0) q[0]--; else if (side === 1) q[1]++; else if (side === 2) q[2]--; else q[3]++;
    }
    const [i0, i1, j0, j1] = q, beyond: number[] = [];
    if (side === 0 && i0 > 0) for (let j = j0; j <= j1; j++) beyond.push(j * nu + i0 - 1);
    if (side === 1 && i1 < nu - 1) for (let j = j0; j <= j1; j++) beyond.push(j * nu + i1 + 1);
    if (side === 2 && j0 > 0) for (let i = i0; i <= i1; i++) beyond.push((j0 - 1) * nu + i);
    if (side === 3 && j1 < nv - 1) for (let i = i0; i <= i1; i++) beyond.push((j1 + 1) * nu + i);
    const wall = (side === 0 && i0 === 0) || (side === 1 && i1 === nu - 1) || (side === 2 && j0 === 0) || (side === 3 && j1 === nv - 1) || beyond.every((k) => own[r.floor][k] === -1);
    got.forEach((k) => (own[r.floor][k] = -2));
    if (got.length && depth <= 1.6 && wall) got.forEach((k) => take(r, k));
    else { q[0] = saved[0]; q[1] = saved[1]; q[2] = saved[2]; q[3] = saved[3]; }
  }
  // what's left goes to a room it touches: the one it fits best (fewest new corners), then the one most behind
  for (let f = 0; f < floors; f++) {
    for (const pass of [0]) for (let changed = true; changed;) { // in rounds, so every room still growing creeps out one cell at a time
      changed = false;
      const give: [number, number][] = [];
      for (let k = 0; k < N; k++) {
        if (own[f][k] !== -2) continue;
        let br = -1, bs = -Infinity;
        for (const n of nb(k)) {
          const id = own[f][n];
          if (id < 0) continue;
          const r = rooms[id];
          if (r.kind === 'garage' || r.kind === 'stair') continue;
          const same = nb(k).filter((m) => own[f][m] === id).length;
          const over = r.area > r.want * (MAXK[r.kind] ?? 99) ? 70 : 0; // full up: only if nothing else is there (the hall before a bloated bathroom)
          if (pass === 0 && (over || r.kind === 'hall')) continue;
          const s = same * 10 - r.area / Math.max(1, r.want) - over - (r.kind === 'hall' ? 60 : 0) - (r.kind === 'foyer' ? 4 : 0);
          if (s > bs) { bs = s; br = id; }
        }
        if (br >= 0) give.push([k, br]);
      }
      for (const [k, id] of give) { take(rooms[id], k); changed = true; }
    }
    for (let k = 0; k < N; k++) { // each patch nobody growing could reach goes whole to one room: the hall's if it touches it, else the one it touches most
      if (own[f][k] !== -2) continue;
      const patch: number[] = [], todo = [k], seen = new Set<number>([k]);
      while (todo.length) { const q = todo.pop()!; patch.push(q); for (const n of nb(q)) if (own[f][n] === -2 && !seen.has(n)) { seen.add(n); todo.push(n); } }
      const touch = new Map<number, number>();
      for (const q of patch) for (const n of nb(q)) { const id = own[f][n]; if (id >= 0 && rooms[id].kind !== 'garage' && rooms[id].kind !== 'stair') touch.set(id, (touch.get(id) ?? 0) + 1); }
      const pick = [...touch].sort((a, b) => Number(rooms[b[0]].kind === 'hall') - Number(rooms[a[0]].kind === 'hall') || b[1] - a[1])[0];
      if (pick) for (const q of patch) take(rooms[pick[0]], q);
    }
    for (let k = 0; k < N; k++) if (own[f][k] === -2) { // shut in: a closet
      const r = room('closet', f, 0), todo = [k];
      while (todo.length) { const q = todo.pop()!; if (own[f][q] !== -2) continue; take(r, q); todo.push(...nb(q)); }
      r.want = r.area;
    }
  }
  for (const r of rooms) {
    let su = 0, sv = 0;
    for (const k of r.cells) { su += cu(k) * area(k); sv += cv(k) * area(k); }
    r.mid = r.area ? [su / r.area, sv / r.area] : [0, 0];
  }

  // ceilings: higher where nothing is overhead
  const ceil = own.map((o, f) => {
    const c = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      if (o[k] < 0) continue;
      c[k] = f === 1 ? CEIL1 : floors > 1 && own[1][k] >= 0 ? CEIL0 : rooms[o[k]].kind === 'garage' ? CEIL0 : TALL;
    }
    return c;
  });

  // walls: wherever two rooms (or a room and the outdoors) meet, run by run
  const walls: Wall[] = [];
  for (let f = 0; f < floors; f++) {
    const o = own[f];
    for (const on of ['u', 'v'] as const) {
      const nA = on === 'u' ? nu + 1 : nv + 1, nB = on === 'u' ? nv : nu;
      for (let a = 0; a < nA; a++) {
        let run: Wall | null = null;
        for (let b = 0; b < nB; b++) {
          const kLo = on === 'u' ? (a > 0 ? b * nu + a - 1 : -1) : (a > 0 ? (a - 1) * nu + b : -1);
          const kHi = on === 'u' ? (a < nu ? b * nu + a : -1) : (a < nv ? a * nu + b : -1);
          const rl = kLo >= 0 ? o[kLo] : -1, rh = kHi >= 0 ? o[kHi] : -1;
          const h = Math.max(kLo >= 0 && rl >= 0 ? ceil[f][kLo] : 0, kHi >= 0 && rh >= 0 ? ceil[f][kHi] : 0);
          const s0 = on === 'u' ? vs[b] : us[b], s1 = on === 'u' ? vs[b + 1] : us[b + 1], at = on === 'u' ? us[a] : vs[a];
          if (rl === rh || (rl < 0 && rh < 0)) { run = null; continue; }
          if (run && run.lo === rl && run.hi === rh && run.h === h && Math.abs(run.s1 - s0) < 1e-6) { run.s1 = s1; continue; }
          run = { floor: f, on, at, s0, s1, lo: rl, hi: rh, h, kind: 'wall', holes: [] };
          walls.push(run);
        }
      }
    }
  }
  const len = (w: Wall) => w.s1 - w.s0;
  const between = (a: number, b: number) => walls.filter((w) => (w.lo === a && w.hi === b) || (w.lo === b && w.hi === a));
  const links = new Map<number, Set<number>>(rooms.map((r) => [r.id, new Set<number>()]));
  const join = (a: number, b: number) => { links.get(a)!.add(b); links.get(b)!.add(a); };
  /** A door (or a wide opening) between two rooms, on the longest stretch of wall they share. */
  const opening = (a: Room, b: Room, kind: 'door' | 'arch') => {
    const ws = between(a.id, b.id).filter((w) => w.kind === 'wall').sort((p, q) => len(q) - len(p));
    const w = ws[0], width = kind === 'arch' ? Math.min(len(w ?? ws[0]) - 0.3, Math.max(0.9, Math.min(2.4, len(w ?? ws[0]) * 0.6))) : a.kind === 'closet' || b.kind === 'closet' || a.kind === 'powder' || b.kind === 'powder' ? 0.76 : 0.86;
    if (!w || len(w) < width + 0.1) return false;
    let t0 = (w.s0 + w.s1 - width) / 2, hinge1 = false;
    if (kind === 'door' && len(w) > width + 0.3) { // near the end closer to the room it opens from
      const from = PUBLIC.has(a.kind) || a.kind === 'hall' ? a : b, along = w.on === 'u' ? from.mid[1] : from.mid[0];
      if (along < (w.s0 + w.s1) / 2) { t0 = w.s0 + 0.12; } else { t0 = w.s1 - 0.12 - width; hinge1 = true; }
    }
    const priv = PUBLIC.has(a.kind) ? b : a; // the door swings into the private room
    w.holes.push({ t0, t1: t0 + width, y0: 0, y1: kind === 'arch' ? 2.3 : 2.05, kind, ...(kind === 'door' ? { swing: w.lo === priv.id ? -1 : 1, hinge1 } : {}) });
    join(a.id, b.id);
    return true;
  };
  const shared = (a: Room, b: Room) => between(a.id, b.id).reduce((s, w) => s + len(w), 0);
  const nbrs = (r: Room) => [...new Set(walls.filter((w) => w.lo === r.id || w.hi === r.id).map((w) => (w.lo === r.id ? w.hi : w.lo)).filter((x) => x >= 0))].map((x) => rooms[x]);

  // the stairs: open at the bottom downstairs and at the top upstairs, a railing where the hall runs beside them
  if (st) {
    const s = st.s, endAt = (top: boolean) => (s.along === 'u' ? (s.sign > 0) === top ? s.box.u1 : s.box.u0 : (s.sign > 0) === top ? s.box.v1 : s.box.v0);
    for (const w of walls) {
      const r0 = w.lo >= 0 ? rooms[w.lo] : null, r1 = w.hi >= 0 ? rooms[w.hi] : null;
      const sr = r0?.kind === 'stair' ? r0 : r1?.kind === 'stair' ? r1 : null, other = sr === r0 ? r1 : r0;
      if (!sr || !other) continue;
      const across = w.on === s.along; // a wall across the flight: at one of its ends
      if (across && Math.abs(w.at - endAt(sr.floor === 1)) < 0.3) { w.kind = 'open'; join(sr.id, other.id); }
      else if (!across && sr.floor === 1 && other.kind === 'hall') w.kind = 'rail';
    }
    const s0 = rooms.find((r) => r.kind === 'stair' && r.floor === 0), s1 = rooms.find((r) => r.kind === 'stair' && r.floor === 1);
    if (s0 && s1) join(s0.id, s1.id);
  }
  // open plan downstairs: kitchen, family and dining run together; the other living rooms through wide openings
  for (const a of rooms) for (const b of rooms) {
    if (a.id >= b.id || a.floor !== b.floor || !PUBLIC.has(a.kind) || !PUBLIC.has(b.kind)) continue;
    const L = shared(a, b);
    if (L < 1.2) continue;
    if (OPEN.has(`${a.kind}|${b.kind}`) && L > 2.5) { for (const w of between(a.id, b.id)) w.kind = 'open'; join(a.id, b.id); }
    else opening(a, b, 'arch');
  }
  // every other room: one door, onto the best room next to it
  for (const r of rooms) {
    const pref = ACCESS[r.kind];
    if (!pref) continue;
    const ns = nbrs(r).filter((n) => shared(r, n) >= 0.95);
    for (const k of pref) { const n = ns.find((x) => x.kind === k); if (n && opening(r, n, 'door')) break; }
  }
  const lau = rooms.find((r) => r.kind === 'laundry'), gar = rooms.find((r) => r.kind === 'garage');
  if (lau && gar && !links.get(lau.id)!.has(gar.id) && shared(lau, gar) >= 0.95) opening(lau, gar, 'door');
  // anything still cut off gets a door to a room you can reach
  for (let pass = 0; pass < 6; pass++) {
    const seen = new Set<number>([foyer.id]), todo = [foyer.id];
    while (todo.length) for (const n of links.get(todo.pop()!)!) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    const lost = rooms.filter((r) => !seen.has(r.id) && r.cells.length);
    if (!lost.length) break;
    for (const r of lost) {
      const n = nbrs(r).filter((x) => seen.has(x.id) && x.kind !== 'garage' && x.kind !== 'stair' && shared(r, x) >= 0.85)
        .sort((p, q) => Number(PUBLIC.has(q.kind)) - Number(PUBLIC.has(p.kind)) || shared(r, q) - shared(r, p))[0];
      if (n) opening(r, n, 'door');
    }
  }

  // the outside: front door, garage doors, the windows the photos show on the front; made-up ones elsewhere
  const outer = walls.filter((w) => w.kind === 'wall' && (w.lo < 0) !== (w.hi < 0));
  const fits = (w: Wall, t0: number, t1: number) => w.holes.every((h) => t1 < h.t0 - 0.1 || t0 > h.t1 + 0.1);
  const front = (w: Wall) => w.on === 'u' && w.hi < 0;
  const fd = outer.find((w) => w.floor === 0 && front(w) && Math.abs(w.at - spec.door.u) < 0.06 && spec.door.v > w.s0 && spec.door.v < w.s1);
  fd?.holes.push({ t0: spec.door.v - spec.door.w / 2, t1: spec.door.v + spec.door.w / 2, y0: 0, y1: 2.05, kind: 'front' });
  for (const [a, b] of spec.garageDoors ?? []) {
    const w = outer.find((x) => x.floor === 0 && front(x) && rooms[x.lo]?.kind === 'garage' && a < x.s1 && b > x.s0);
    w?.holes.push({ t0: Math.max(a, w.s0 + 0.1), t1: Math.min(b, w.s1 - 0.1), y0: 0, y1: 2.15, kind: 'garage' });
  }
  for (const m of spec.windows ?? []) for (const w of outer) {
    if (w.floor !== m.floor || !front(w) || Math.abs(w.at - m.u) > 0.15 || m.v0 >= w.s1 - 0.05 || m.v1 <= w.s0 + 0.05) continue;
    const t0 = Math.max(m.v0, w.s0 + 0.08), t1 = Math.min(m.v1, w.s1 - 0.08), r = rooms[w.lo];
    if (t1 - t0 > 0.25) w.holes.push({ t0, t1, y0: m.sill, y1: Math.min(m.head, w.h - 0.12), kind: r && ['bath', 'mbath', 'powder', 'laundry'].includes(r.kind) ? 'frosted' : 'window' });
  }
  const glazed = new Set<number>();
  const back = outer.filter((w) => !front(w) && w.on === 'u').sort((p, q) => len(q) - len(p)), sides = outer.filter((w) => w.on === 'v').sort((p, q) => len(q) - len(p));
  for (const w of [...back, ...sides]) {
    const r = rooms[w.lo >= 0 ? w.lo : w.hi], spec2 = WIN[r.kind];
    if (!spec2) continue;
    const L = len(w);
    if (r.kind === 'family' && w.on === 'u' && L > 3.2 && !glazed.has(-r.id - 1)) { // the slider to the yard
      const t0 = (w.s0 + w.s1) / 2 - 1.2;
      if (fits(w, t0, t0 + 2.4)) { w.holes.push({ t0, t1: t0 + 2.4, y0: 0, y1: 2.05, kind: 'slider' }); glazed.add(r.id); glazed.add(-r.id - 1); continue; }
    }
    if (w.on === 'v' && glazed.has(r.id)) continue; // a side window only for a room with none at the back
    if (L < spec2.w + 0.5) continue;
    const n = w.on === 'u' ? Math.max(1, Math.min(3, Math.floor(L / 3))) : 1;
    for (let i = 0; i < n; i++) {
      const c = w.s0 + (L * (i + 0.5)) / n, t0 = c - spec2.w / 2;
      if (fits(w, t0, t0 + spec2.w)) { w.holes.push({ t0, t1: t0 + spec2.w, y0: spec2.sill, y1: Math.min(spec2.head, w.h - 0.12), kind: spec2.kind }); glazed.add(r.id); }
    }
  }

  // what you walk into: walls and railings, less their doorways
  const solid = Array.from({ length: floors }, () => [] as number[][]);
  for (const w of walls) {
    if (w.kind === 'open') continue;
    const half = (w.lo < 0 || w.hi < 0 ? 0.1 : 0.06) + (w.kind === 'rail' ? 0 : 0);
    const gaps = w.holes.filter((h) => h.kind === 'door' || h.kind === 'arch').sort((a, b) => a.t0 - b.t0);
    let s = w.s0;
    const piece = (a: number, b: number) => { if (b - a > 1e-3) solid[w.floor].push(w.on === 'u' ? [w.at, a, w.at, b, half] : [a, w.at, b, w.at, half]); };
    for (const g of gaps) { piece(s, g.t0); s = g.t1; }
    piece(s, w.s1);
  }
  const plan: Plan = { us, vs, nu, nv, own, ceil, rooms, walls, stair: st?.s ?? null, door: spec.door, solid, items: [], blocks: own.map(() => []), on: {}, shut: own.map(() => []) };
  plan.items = furnish(plan);
  for (const it of plan.items) if (it.solid) { const r = footprint(it); plan.blocks[it.floor].push([r.u0, r.v0, r.u1, r.v1, it.id]); }
  return plan;
}

/* ------------------------------------------------------------------ the houses in the game */
const plans = new Map<number, Plan>();
const near: Bld[] = [];
/** The building a home is, and its outline in the home's frame (metres). */
export function outlineOf(w: World, s: Shop): [number, number][] {
  const b = w.buildings[s.bld], out: [number, number][] = [];
  if (!b) return out;
  for (let i = 0; i < b.pts.length; i += 2) { const r = toRoom(s, b.pts[i], b.pts[i + 1]); out.push([r.x / 10, r.y / 10]); }
  return out;
}
export function planOf(c: City, s: Shop): Plan {
  let p = plans.get(s.id);
  if (!p) { p = planHome(outlineOf(c.world, s), HOMES[Number(s.key.slice(5))]); plans.set(s.id, p); }
  return p;
}
/** The measured houses onto the map (each found once): the frame from the outline's wall nearest the spot. */
export function addHomes(c: City) {
  const w = c.world, [x0, y0, x1, y1] = w.bounds;
  HOMES.forEach((h, i) => {
    const key = `home:${i}`;
    if (c.shops.some((s) => s.key === key)) return;
    const at = toXY(w.frame, h.lat, h.lon);
    if (at.x < x0 || at.x > x1 || at.y < y0 || at.y > y1) return;
    let bld: Bld | null = null, bd = 60;
    for (const b of buildingsNear(w, at.x, at.y, 60, near)) { const d = inPoly(b.pts, at.x, at.y) ? 0 : polyDist(b.pts, at.x, at.y); if (d < bd) { bd = d; bld = b; } }
    if (!bld) return;
    const p = bld.pts, n = p.length / 2;
    let best = { d: Infinity, a: 0, x: at.x, y: at.y };
    for (let e = 0; e < n; e++) {
      const ax = p[e * 2], ay = p[e * 2 + 1], vx = p[((e + 1) % n) * 2] - ax, vy = p[((e + 1) % n) * 2 + 1] - ay, L = Math.hypot(vx, vy) || 1;
      const t = Math.max(0, Math.min(1, ((at.x - ax) * vx + (at.y - ay) * vy) / (L * L))), qx = ax + vx * t, qy = ay + vy * t, d = Math.hypot(at.x - qx, at.y - qy);
      if (d >= best.d) continue;
      let nx = vy / L, ny = -vx / L;
      if (inPoly(p, qx + nx * 3, qy + ny * 3)) { nx = -nx; ny = -ny; }
      best = { d, a: Math.atan2(ny, nx), x: qx, y: qy };
    }
    c.shops.push({ id: c.nextId++, x: best.x, y: best.y, a: best.a, kind: 'home', name: 'the house', robbedT: -1e9, key, bld: bld.id, lo: 10, hi: 10, street: 60 });
  });
}

/* ------------------------------------------------------------------ walking about inside */
const BODY = 0.2;
/** Which cell (u, v) is in, or -1. */
export function cellOf(p: Plan, u: number, v: number) {
  if (u < p.us[0] || u > p.us[p.nu] || v < p.vs[0] || v > p.vs[p.nv]) return -1;
  let i = 0, j = 0;
  while (i < p.nu - 1 && u > p.us[i + 1]) i++;
  while (j < p.nv - 1 && v > p.vs[j + 1]) j++;
  return j * p.nu + i;
}
/** How far up the stairs (u, v) is (0 at the bottom, 1 at the top), or null when not on them. */
export function stairT(p: Plan, u: number, v: number): number | null {
  const s = p.stair;
  if (!s || !inBox(s.box, u, v)) return null;
  const a = s.along === 'u' ? u : v, b0 = s.along === 'u' ? (s.sign > 0 ? s.box.u0 : s.box.u1) : (s.sign > 0 ? s.box.v0 : s.box.v1);
  return Math.max(0, Math.min(1, ((a - b0) * s.sign) / s.run));
}
/** Which floor's walls count at (u, v), for someone whose floor is `up` (m) over the ground floor. */
export function levelAt(p: Plan, u: number, v: number, up: number) {
  const t = stairT(p, u, v);
  return t !== null ? (t > 0.5 ? 1 : 0) : up > FH / 2 ? 1 : 0;
}
/** Room to stand at (u, v) on that floor? */
/** Just inside the house, at the door that leads to its garage: in from there rather than by the front door. */
export function byGarageDoor(c: City, s: Shop): { x: number; y: number; a: number } | null {
  const p = planOf(c, s), garage = (r: number) => r >= 0 && p.rooms[r].kind === 'garage';
  for (const w of p.walls) {
    if (w.floor !== 0 || w.lo < 0 || w.hi < 0 || garage(w.lo) === garage(w.hi)) continue;
    const h = w.holes.find((q) => q.kind === 'door' || q.kind === 'arch');
    if (!h) continue;
    const t = (h.t0 + h.t1) / 2, out = garage(w.lo) ? 1 : -1;
    for (let d = 0.6; d < 1.6; d += 0.2) {
      const u = w.on === 'u' ? w.at + out * d : t, v = w.on === 'u' ? t : w.at + out * d, k = cellOf(p, u, v);
      if (k < 0 || p.own[0][k] < 0 || garage(p.own[0][k]) || !homeClear(p, 0, u, v)) continue;
      return { ...fromRoom(s, u * 10, v * 10), a: s.a + (w.on === 'u' ? (out > 0 ? 0 : Math.PI) : (out * Math.PI) / 2) };
    }
  }
  return null;
}

export function homeClear(p: Plan, f: number, u: number, v: number) {
  const k = cellOf(p, u, v);
  if (k < 0 || !p.own[f] || p.own[f][k] < 0) return false;
  for (const [a, b, c, d, h] of [...p.solid[f], ...p.shut[f]]) {
    const vx = c - a, vy = d - b, L2 = vx * vx + vy * vy || 1, t = Math.max(0, Math.min(1, ((u - a) * vx + (v - b) * vy) / L2));
    if (Math.hypot(u - a - vx * t, v - b - vy * t) < BODY + h) return false;
  }
  const m = BODY * 0.75; // furniture: a little closer (you brush past a chair)
  for (const [a, b, c, d] of p.blocks[f]) if (u > a - m && u < c + m && v > b - m && v < d + m) return false;
  return true;
}
/** Inside a house (the swapped-in player): walk, take the stairs, and out of the front door. */
export function stepHome(c: City, s: Shop, input: Input, dt: number) {
  const pl = c.player, p = planOf(c, s);
  const len = Math.hypot(input.x, input.y);
  if (pl.sit) { // sitting (or lying) down: move the stick to get up, in front of the seat
    if (len < 0.3 || c.status !== 'play') { pl.moving = false; return; }
    const it = p.items.find((x) => x.id === pl.sit![4]), at = toRoom(s, pl.sit[0], pl.sit[1]);
    pl.sit = undefined; pl.hold = pl.lie ? 1 : 0.75; pl.lie = false;
    if (it) { const q = standBy(p, it, [at.x / 10, at.y / 10]), w = fromRoom(s, q[0] * 10, q[1] * 10); pl.x = w.x; pl.y = w.y; }
    return;
  }
  if (len > 0.15 && c.status === 'play') {
    const sp = pl.aiming ? 24 : input.sprint ? 55 : 32, k = Math.min(1, len); // a walk indoors, a jog at most
    const mx = (input.x / len) * k * sp * dt, my = (input.y / len) * k * sp * dt;
    const r = toRoom(s, pl.x, pl.y), cs = Math.cos(s.a), sn = Math.sin(s.a);
    const du = (mx * cs + my * sn) / 10, dv = (-mx * sn + my * cs) / 10;
    let u = r.x / 10, v = r.y / 10;
    const up = (pl.up ?? 0) / 10, ok = (a: number, b: number) => homeClear(p, levelAt(p, a, b, up), a, b);
    if (!ok(u, v) || ok(u + du, v + dv)) { u += du; v += dv; } // (stuck: walk out of it)
    else if (ok(u + du, v)) u += du;
    else if (ok(u, v + dv)) v += dv;
    const t = stairT(p, u, v);
    pl.up = (t !== null ? t * FH : levelAt(p, u, v, up) * FH) * 10;
    const q = fromRoom(s, u * 10, v * 10);
    pl.x = q.x; pl.y = q.y;
    if (!input.fire && !pl.aiming) pl.a = Math.atan2(input.y, input.x);
    pl.anim += sp * k * dt * 0.16;
    pl.moving = true; pl.pace = sp * k;
    const k2 = pl.up < 5 ? cellOf(p, u, v) : -1, own = k2 >= 0 ? p.own[0][k2] : -1, real = own >= 0 && p.rooms[own].kind === 'garage' ? garageOfHome(c, s.key) : null;
    if (real) { goOut(c); pl.x = real.x; pl.y = real.y; pl.a = real.a; return; } // through the door to the garage: the one on the street, with the cars in it
    // into the front door: out you go; out through an open garage door, onto the drive
    if (du > 0 && pl.up < 5 && u > p.door.u - BODY - 0.12 && Math.abs(v - p.door.v) < p.door.w / 2) { pl.up = 0; goOut(c); return; }
    if (pl.up < 5) for (const g of garageDoors(p)) {
      if (!p.on[g.key] || du * g.out <= 0 || (u - g.at) * g.out < -BODY - 0.3 || v < g.t0 + 0.2 || v > g.t1 - 0.2) continue;
      pl.up = 0; goOut(c);
      const o = fromRoom(s, (g.at + g.out * 1.2) * 10, v * 10); pl.x = o.x; pl.y = o.y; pl.a = s.a + (g.out > 0 ? 0 : Math.PI);
      return;
    }
  } else pl.moving = false;
}

/* ------------------------------------------------------------------ using things */
/** Something you can use, where you use it from (u, v; m) and how close you must be. */
interface Target { key: string; floor: number; u: number; v: number; reach: number; it?: Item; act: Act | 'light' | 'door' | 'garage'; room?: number; wall?: number; hole?: number }
const targetsOf = new WeakMap<Plan, Target[]>();
/** Where you stand to use (or get up from) a piece: in front of it. */
function standBy(p: Plan, it: Item, from?: [number, number]): [number, number] {
  const c = Math.cos(it.a), s = Math.sin(it.a);
  if (it.piece === 'bed') { // beside the bed: the side you sat on, or whichever is clear
    const near = from && (from[0] - it.u) * -s + (from[1] - it.v) * c < 0 ? -1 : 1;
    for (const sd of [near, -near]) {
      const u = it.u - s * sd * (it.w / 2 + 0.4), v = it.v + c * sd * (it.w / 2 + 0.4);
      if (homeClear(p, it.floor, u, v)) return [u, v];
    }
    return [it.u + c * (it.d / 2 + 0.4), it.v + s * (it.d / 2 + 0.4)];
  }
  return [it.u + c * (it.d / 2 + 0.38), it.v + s * (it.d / 2 + 0.38)];
}
function garageDoors(p: Plan) {
  const out: { key: string; at: number; t0: number; t1: number; out: number }[] = [];
  p.walls.forEach((w, wi) => w.holes.forEach((h, hi) => { if (h.kind === 'garage' && w.on === 'u') out.push({ key: `garage:${wi}:${hi}`, at: w.at, t0: h.t0, t1: h.t1, out: w.lo >= 0 ? 1 : -1 }); }));
  return out;
}
function targets(p: Plan): Target[] {
  let t = targetsOf.get(p);
  if (t) return t;
  t = [];
  for (const it of p.items) if (it.act) {
    // beds and seats from any side (chairs at a table face it); everything else from in front
    const round = it.act === 'sleep' || it.act === 'sit', [u, v] = round ? [it.u, it.v] : [it.u + Math.cos(it.a) * it.d / 2, it.v + Math.sin(it.a) * it.d / 2];
    t.push({ key: `${it.act}:${it.id}`, floor: it.floor, u, v, reach: round ? Math.max(it.w, it.d) / 2 + (it.act === 'sleep' ? 0.7 : 0.6) : it.act === 'tv' ? 1.8 : 0.95, it, act: it.act });
  }
  const lit = new Set<number>();
  p.walls.forEach((w, wi) => w.holes.forEach((h, hi) => {
    const mid = (h.t0 + h.t1) / 2;
    if (h.kind === 'door' && h.swing) t!.push({ key: `door:${wi}:${hi}`, floor: w.floor, u: w.on === 'u' ? w.at : mid, v: w.on === 'u' ? mid : w.at, reach: 0.9, act: 'door', wall: wi, hole: hi });
    if (h.kind === 'garage') t!.push({ key: `garage:${wi}:${hi}`, floor: w.floor, u: w.on === 'u' ? w.at - 0.6 : mid, v: w.on === 'u' ? mid : w.at - 0.6, reach: 1.6, act: 'garage', wall: wi, hole: hi });
    // a light switch just inside each room's first doorway, on the latch side
    if (h.kind !== 'door' && h.kind !== 'arch' && h.kind !== 'front') return;
    for (const sd of [-1, 1]) {
      const r = sd < 0 ? w.lo : w.hi;
      if (r < 0 || lit.has(r) || p.rooms[r].kind === 'stair' || p.rooms[r].kind === 'hall' && w.floor === 0) continue;
      lit.add(r);
      const s = h.hinge1 ? h.t0 - 0.12 : h.t1 + 0.12, off = w.at + sd * 0.35;
      t!.push({ key: `light:${r}`, floor: w.floor, u: w.on === 'u' ? off : s, v: w.on === 'u' ? s : off, reach: 0.55, act: 'light', room: r });
    }
  }));
  targetsOf.set(p, t);
  return t;
}
/** What the player would use now: the nearest thing in reach that they're more or less facing. */
function aimed(c: City, s: Shop, p: Plan): Target | null {
  const pl = c.player, r = toRoom(s, pl.x, pl.y), u = r.x / 10, v = r.y / 10, f = levelAt(p, u, v, (pl.up ?? 0) / 10), fa = pl.a - s.a;
  if (f === 0 && Math.hypot(u - p.door.u, v - p.door.v) < 1.1) return null; // at the front door, the button always leaves
  let best: Target | null = null, bs = Infinity;
  for (const t of targets(p)) {
    if (t.floor !== f) continue;
    const d = Math.hypot(t.u - u, t.v - v);
    if (d > t.reach) continue;
    const look = d < 0.25 ? 1 : ((t.u - u) * Math.cos(fa) + (t.v - v) * Math.sin(fa)) / d;
    if (look < -0.2 && t.act !== 'light') continue;
    const sc = d - look * 0.4 + (t.act === 'light' ? 0.6 : 0); // a switch only when nothing else is at hand
    if (sc < bs) { bs = sc; best = t; }
  }
  return best;
}
/** Lying on the bed they sat down on: where their feet are (game x, z, and units over the floor), and the way from head to feet. */
export function bedOf(c: City, s: Shop, pl: City['player']): { x: number; y: number; z: number; a: number } | null {
  const it = pl.sit && planOf(c, s).items.find((x) => x.id === pl.sit![4]);
  if (!it || it.piece !== 'bed' || !pl.sit) return null;
  const at = toRoom(s, pl.sit[0], pl.sit[1]), lu = -Math.sin(it.a), lv = Math.cos(it.a), sd = (at.x / 10 - it.u) * lu + (at.y / 10 - it.v) * lv >= 0 ? 1 : -1;
  const feet = -it.d / 2 + 0.46 + 1.7, side = sd * it.w * 0.24, w = fromRoom(s, (it.u + Math.cos(it.a) * feet + lu * side) * 10, (it.v + Math.sin(it.a) * feet + lv * side) * 10);
  return { x: w.x, y: 7.6, z: w.y, a: it.a + s.a };
}
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** The words on the button prompt, or null (then the button leaves). */
export function homeHint(c: City, s: Shop): string | null {
  const p = planOf(c, s), pl = c.player;
  if (pl.sit) return p.items.find((x) => x.id === pl.sit![4])?.piece === 'bed' ? 'move to get up' : 'move to stand up';
  const t = aimed(c, s, p);
  if (!t) return null;
  const on = !!p.on[t.key];
  switch (t.act) {
    case 'sleep': return c.stars > 0 ? 'lie down (no sleeping with the police after you)' : 'sleep till morning';
    case 'sit': return t.it?.piece === 'toilet' ? 'sit' : 'sit down';
    case 'tv': return on ? 'turn the TV off' : 'turn the TV on';
    case 'fridge': return on ? 'close the fridge' : 'open the fridge';
    case 'tap': return on ? 'turn the tap off' : 'turn the tap on';
    case 'shower': return on ? 'turn the shower off' : 'turn the shower on';
    case 'wash': return on ? 'stop the washer' : 'start the washer';
    case 'stash': return c.money > 0 ? `hide ${money(c.money)} in the dresser` : (c.stash ?? 0) > 0 ? `take the ${money(c.stash ?? 0)} you hid` : 'the dresser (nothing hidden)';
    case 'ammo': return 'load up from the tool chest';
    case 'vest': return 'take the vest from the wardrobe';
    case 'light': return p.on[t.key] === false ? 'lights on' : 'lights off';
    case 'door': return on ? 'open the door' : 'close the door';
    case 'garage': return on ? 'close the garage door' : 'open the garage door';
  }
}
/** The button, in a house: use what's in front of you. False when there's nothing (then the button leaves). */
export function homeUse(c: City, s: Shop): boolean {
  const p = planOf(c, s), pl = c.player;
  if (pl.sit) return true;
  const t = aimed(c, s, p);
  if (!t) return false;
  const flip = () => { p.on[t.key] = !p.on[t.key]; };
  if (t.act !== 'sleep' && t.act !== 'sit') { // turn to it and reach
    const at = fromRoom(s, t.u * 10, t.v * 10);
    if (Math.hypot(at.x - pl.x, at.y - pl.y) > 2.5) pl.a = Math.atan2(at.y - pl.y, at.x - pl.x);
    act(c, t.act === 'ammo' ? 'kneel' : t.act === 'stash' || t.act === 'vest' ? 'grab' : 'use', t.act === 'ammo' ? 1.6 : 0.4);
  }
  const sitOn = (it: Item) => {
    if (!it.seat) return;
    const w = fromRoom(s, it.seat[0] * 10, it.seat[1] * 10);
    pl.sit = [w.x, w.y, it.seat[2], it.seat[3] + s.a, it.id];
    pl.x = w.x; pl.y = w.y; pl.a = it.seat[3] + s.a; pl.moving = false; pl.hold = 1; pl.lie = false;
  };
  switch (t.act) {
    case 'sleep': { // sit on the edge of the bed, on your side of it, facing out
      const it = t.it!, lu = -Math.sin(it.a), lv = Math.cos(it.a), r = toRoom(s, pl.x, pl.y);
      const sd = (r.x / 10 - it.u) * lu + (r.y / 10 - it.v) * lv >= 0 ? 1 : -1, off = it.w / 2 - 0.25;
      const w = fromRoom(s, (it.u + lu * sd * off + Math.cos(it.a) * 0.15) * 10, (it.v + lv * sd * off + Math.sin(it.a) * 0.15) * 10), fa = Math.atan2(lv * sd, lu * sd) + s.a;
      pl.sit = [w.x, w.y, 0.55, fa, it.id]; pl.x = w.x; pl.y = w.y; pl.a = fa; pl.moving = false; pl.hold = 1.8; pl.lie = c.stars <= 0;
      if (c.stars > 0) { toast(c, "You can't sleep with the police after you."); break; }
      const h = c.clock >= 19 || c.clock < 5 ? 7 : null;
      c.clock = h ?? (c.clock + 3) % 24;
      pl.health = 100;
      toast(c, h !== null ? 'Slept till 7 in the morning. Fully rested.' : 'Took a nap: three hours later. Fully rested.');
      break;
    }
    case 'sit': sitOn(t.it!); break;
    case 'fridge':
      flip();
      if (p.on[t.key] && pl.health < 100) { pl.health = Math.min(100, pl.health + 30); toast(c, '+ Health (something from the fridge)'); act(c, 'drink', 0.4); }
      break;
    case 'stash':
      if (c.money > 0) { c.stash = (c.stash ?? 0) + c.money; toast(c, `Hid ${money(c.money)} in the dresser. It's safe here.`); c.money = 0; }
      else if ((c.stash ?? 0) > 0) { c.money += c.stash ?? 0; toast(c, `Took the ${money(c.stash ?? 0)} you hid.`); c.stash = 0; }
      else toast(c, 'Nothing hidden in the dresser.');
      break;
    case 'ammo': for (const g of GUNS) c.ammo[g.id] = Math.max(c.ammo[g.id], g.max); toast(c, 'Loaded up: every gun full.'); break;
    case 'vest': pl.armor = 100; toast(c, '+ Armour (a vest from the wardrobe)'); break;
    case 'light': p.on[t.key] = p.on[t.key] === false; break;
    case 'door': {
      flip();
      const w = p.walls[t.wall!], h = w.holes[t.hole!], half = 0.04;
      const seg = w.on === 'u' ? [w.at, h.t0, w.at, h.t1, half] : [h.t0, w.at, h.t1, w.at, half];
      p.shut[w.floor] = p.shut[w.floor].filter((x) => x.join() !== seg.join());
      if (p.on[t.key]) p.shut[w.floor].push(seg);
      break;
    }
    default: flip(); // the TV, taps, the shower, the washer, the garage door
  }
  return true;
}
/** How far toward `to` the camera can go from `from` (u, v; m) on a floor before a wall: 0–1. */
export function homeSight(p: Plan, f: number, fu: number, fv: number, tu: number, tv: number) {
  let best = 1;
  const du = tu - fu, dv = tv - fv;
  for (const w of p.walls) {
    if (w.floor !== f || w.kind === 'open') continue;
    const m = 0.22; // keep off its face
    const box = w.on === 'u' ? { u0: w.at - m, u1: w.at + m, v0: w.s0 - m, v1: w.s1 + m } : { u0: w.s0 - m, u1: w.s1 + m, v0: w.at - m, v1: w.at + m };
    let t0 = 0, t1 = best;
    for (const [o, d, lo, hi] of [[fu, du, box.u0, box.u1], [fv, dv, box.v0, box.v1]]) {
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) { t0 = 2; break; } continue; }
      let a = (lo - o) / d, b = (hi - o) / d;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    if (t0 <= t1 && t0 > 0 && t0 < best) best = t0;
  }
  return best;
}
