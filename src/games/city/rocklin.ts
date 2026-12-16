import { CITY } from './assets';
import { isLite, isOffline } from './device';
import { ROCKLIN, type Frame } from './place';
import type { ScanTrees } from './scanTrees';
import type { Trunks } from './trunks';
/**
 * Rocklin, CA world for Sunset City — built from OpenStreetMap + USGS elevation
 * by scripts/rocklin/build.py. 10 units = 1 m, +x east, +y south.
 *
 * Holds the road graph (for traffic, police and pedestrians), building footprints
 * (for collisions), the terrain heightmap and fast spatial lookups.
 */

export type RoadClass = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7; // motorway trunk primary secondary tertiary residential service link
export const CLASS_SPEED = [310, 260, 200, 185, 160, 115, 75, 200]; // units/s (≈ ×0.36 km/h)

export interface Edge {
  id: number;
  a: number; b: number;
  cls: RoadClass;
  lf: number; lb: number; // lanes forward (a→b) / backward
  w: number; // total width
  bridge: boolean;
  /** Measured paved half-widths, + offset side (hl) and − side (hr); default w/2. */
  hl?: number; hr?: number;
  name: number;
  pts: Float32Array; // x, y, h triples
  cum: Float32Array; // cumulative length at each point
  len: number;
}
export interface RNode { x: number; y: number; edges: number[]; signal: boolean; phase: number }
export type BKind = 0 | 1 | 2 | 3 | 4 | 5; // house garage apartments industrial civic commercial
export interface Bld {
  id: number; kind: BKind; z: number; pts: Float32Array;
  minx: number; miny: number; maxx: number; maxy: number; base: number; seed: number;
  /** A Thunder Mart the game put by the road itself (shops.ts); shopFront.ts draws it. */
  mart?: boolean;
}

export interface World {
  /** Where this plane is on the real map. */
  frame: Frame;
  bounds: [number, number, number, number];
  names: string[];
  nodes: RNode[];
  edges: Edge[];
  buildings: Bld[];
  water: Float32Array[];
  /** Dry land inside them: islands and piers. */
  islands: Float32Array[];
  rails: Float32Array[];
  trees: Int32Array; // x, y, kind triples
  attribution: string;
  hgt: Int16Array | Float32Array; hnx: number; hny: number; hx0: number; hy0: number; hcell: number;
  bgrid: Map<number, number[]>;
  egrid: Map<number, number[]>; // packed (edge << 12 | segment)
  spawn: { x: number; y: number; a: number; e: number; s: number };
  /** Nodes on a decent road, spread across town: job boards, pickups, respawn points. */
  landmarks: number[];
  /** Terrain flattening: heights are base + (h - base) × flatK (objects keep their height above ground). */
  flatK: number; flatBase: number;
  /** School campuses (schools.json): centre, radius, name. */
  schools: { x: number; y: number; r: number; name: string }[];
  /** 2D land-cover analysis (scripts/rocklin/landcover.py): one class per 4 m pixel; see LANDCOVER. */
  landcover: { data: Uint8Array; x0: number; y0: number; px: number; w: number; h: number } | null;
  /** OSM parking lots (polygon x,y pairs), where our own parked cars go. */
  lots: { id: number; pts: number[] }[];
  /** OSM bleachers (polygon x,y pairs): seating the 3D clean-up keeps as scanned. */
  stands: number[][];
  /** OSM sports fields, tracks, courts and playgrounds (polygon x,y pairs): each is built flat. */
  pitches: number[][];
  /** Lidar ground patches (finedem.py, USGS 3DEP at ~2 m) under school campuses, in the photo tiles' frame. */
  fine: { x0: number; y0: number; cx: number; cy: number; nx: number; ny: number; h: Int16Array }[];
  /** Areas surveyed in detail (surface.py lidar + detailmap.py map), fused for the 3D clean-up. */
  surveys: Survey[];
  /** Measured tree height (game units) per tree triple; 0 where only the aerial photo saw it. */
  treeH: Float32Array;
  /** Trees found in Google's city while playing (scanTrees.ts), and which of ours got their height from it. */
  scanTrees?: ScanTrees; treeSeen?: Uint8Array;
  /** The trunks of the trees drawn round you: solid (trunks.ts). */
  trunks?: Trunks;
  /** Parking stalls from the detailed map, per lot id (x, y, heading). */
  lotStalls: Map<number, [number, number, number][]>;
  /** parked cars of the rebuilt blocks, as the street photos show them: area → [x, y, heading, colour] (realWalls.ts) */
  spotCars?: Map<string, [number, number, number, string][]>;
  /** Garages that open (garages.ts): they stand in for their house's outline where you can drive in. */
  garages?: Garages;
  /** Is this spot in one of the blocks rebuilt from photos (realWalls.ts)? */
  rebuilt?: (x: number, y: number) => boolean;
  /** Raised railways (x, y pairs): the 3D clean-up leaves them standing. */
  railBridges: number[][];
  /** Where buildings are known: the 3D clean-up leaves the scan outside this as it is. */
  known: [number, number, number, number];
  /** Two-letter country code ('' where the map doesn't say). */
  country: string;
  /** Cars keep left here. */
  left: boolean;
  /** Where the ground was learned from Google's city, by how big a piece of it (photoreal.ts; 0: not yet). */
  hq?: Float32Array;
  /** Where Google's city has only tree tops over a street (photoreal.ts): the painted street shows there (on the height grid). */
  bare?: Uint8Array;
  /** How far the whole ground was moved to meet Google's city (photoreal.ts). */
  lifted?: number;
  /** How well Google's city has each building, from its finest piece so far: how big that is, how high the building stands in it and with how many points. */
  seen3D?: Map<number, { size: number; top: number; n: number; up?: boolean }>;
  /** Nothing round here is in 3D: buildings not judged yet are flat too. */
  allFlat?: boolean;
}

/**
 * A detailed survey, 1 m cells: lidar top surface and bare ground (game units, photo-tile frame), what the
 * laser saw on top (0 none, 1 ground, 2 low veg, 3 tree, 4 building, 5 vehicle, 6 pole/structure, 7 water,
 * 8 other), and land cover drawn from the map's real outlines (LANDCOVER indices; 0 = not mapped here).
 */
export interface Survey { name: string; x0: number; y0: number; cell: number; nx: number; ny: number; top: Int16Array; ground: Int16Array; cls: Uint8Array; cover: Uint8Array; features: Feature[]; detail: SurveyDetail | null }
/** Small things found in the lidar (scripts/rocklin/lidar_detail.py), game units, heights in decimetres:
 *  fences [x0, y0, x1, y1, h, wall?], shrubs flat [x, y, h]…, lights [x, y, h, type (0 arm, 1 lot box, 2 field mast), angle],
 *  cars parked off the lots [x, y, heading, truck?]. */
export interface SurveyDetail { fences: number[][]; shrubs: number[]; lights: number[][]; cars: number[][] }
/** One feature of a detailed map (detailmap.py): kind, geometry type, x,y pairs, kept tags. */
export interface Feature { k: string; g: string; c: number[]; t: Record<string, number | string> }

const GC = 400;
const gkey = (gx: number, gy: number) => (gy + 1024) * 4096 + (gx + 1024);

export interface RawWorld {
  attribution: string;
  bounds: [number, number, number, number];
  h: { nx: number; ny: number; x0: number; y0: number; cell: number };
  names: string[];
  nodes: number[];
  edges: [number, number, number, number, number, number, number, number, number[]][];
  buildings: [number, number, number[]][];
  water: number[][];
  islands?: number[][];
  rails: number[][];
  trees: number[];
  start?: [number, number];
}

function hash(n: number): number {
  n = (n ^ 61) ^ (n >>> 16);
  n = Math.imul(n, 0x27d4eb2d);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

/** Terrain squash factor. 1 = real heights (the owner wanted bumps smoothed, not hills squashed; see photoreal.clean). */
export const FLAT_K = 1;

export const LANDCOVER = ['none', 'road', 'sidewalk', 'parking', 'grass', 'pitch', 'water', 'rail', 'yard', 'commercial', 'tree'] as const;
export type Cover = (typeof LANDCOVER)[number];

/** Land-cover class at a world point (from the 2D map analysis), or 'none'. */
export function coverAt(w: World, x: number, y: number): Cover {
  for (const S of w.surveys) { // the detailed map's real outlines (1 m) where we have them
    const i = Math.floor((x - S.x0) / S.cell), j = Math.floor((y - S.y0) / S.cell);
    if (i < 0 || j < 0 || i >= S.nx || j >= S.ny) continue;
    const c = S.cover[j * S.nx + i];
    if (c) return LANDCOVER[c] ?? 'none';
    break;
  }
  const L = w.landcover;
  if (!L) return 'none';
  const i = Math.floor((x - L.x0) / L.px), j = Math.floor((y - L.y0) / L.px);
  if (i < 0 || j < 0 || i >= L.w || j >= L.h) return 'none';
  return LANDCOVER[L.data[j * L.w + i]] ?? 'none';
}

export function buildWorld(raw: RawWorld, heights: Int16Array | Float32Array, frame = ROCKLIN): World {
  const steps = buildSteps(raw, heights, frame);
  for (;;) { const s = steps.next(); if (s.done) return s.value; }
}
/** The same in slices of a few milliseconds, so the game keeps running meanwhile. */
export async function buildWorldGently(raw: RawWorld, heights: Int16Array | Float32Array, frame: Frame): Promise<World> {
  const steps = buildSteps(raw, heights, frame);
  for (let t = performance.now(); ;) {
    const s = steps.next();
    if (s.done) return s.value;
    if (performance.now() - t > 5) { await new Promise((r) => setTimeout(r, 12)); t = performance.now(); }
  }
}
function* buildSteps(raw: RawWorld, heights: Int16Array | Float32Array, frame: Frame): Generator<void, World> {
  const w: World = {
    frame, country: 'US', left: false, railBridges: [], bounds: raw.bounds, known: raw.bounds, names: raw.names, nodes: [], edges: [], buildings: [], water: [], islands: [], rails: [], trees: Int32Array.from(raw.trees),
    attribution: raw.attribution, hgt: heights, hnx: raw.h.nx, hny: raw.h.ny, hx0: raw.h.x0, hy0: raw.h.y0, hcell: raw.h.cell,
    bgrid: new Map(), egrid: new Map(), spawn: { x: 0, y: 0, a: 0, e: 0, s: 0 }, landmarks: [], flatK: FLAT_K, flatBase: 0, schools: [], landcover: null, lots: [], stands: [], pitches: [], fine: [], surveys: [], treeH: new Float32Array(0), lotStalls: new Map(),
  };
  // Optional hill squash toward the start's elevation (FLAT_K < 1), keeping heights above ground.
  const rawW = { ...w, hgt: heights };
  w.flatBase = raw.start ? heightAt(rawW, raw.start[0], raw.start[1]) : 0;
  if (FLAT_K < 1) w.hgt = heights.map((h: number) => Math.round(w.flatBase + (h - w.flatBase) * FLAT_K)) as Int16Array;
  const lower = (x: number, y: number) => (1 - FLAT_K) * (heightAt(rawW, x, y) - w.flatBase);
  for (let i = 0; i < raw.nodes.length; i += 2) w.nodes.push({ x: raw.nodes[i], y: raw.nodes[i + 1], edges: [], signal: false, phase: 0 });
  for (const [id, [a, b, c, lf, lb, wd, br, n, p]] of raw.edges.entries()) {
    if (id % 50 === 0) yield;
    const pts = Float32Array.from(p);
    const np = pts.length / 3;
    for (let i = 0; i < np; i++) pts[i * 3 + 2] -= lower(pts[i * 3], pts[i * 3 + 1]);
    const cum = new Float32Array(np);
    for (let i = 1; i < np; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2]);
    const e: Edge = { id, a, b, cls: c as RoadClass, lf, lb, w: wd, bridge: !!br, name: n, pts, cum, len: cum[np - 1] || 1 };
    w.edges.push(e);
    w.nodes[a].edges.push(id);
    w.nodes[b].edges.push(id);
    for (let i = 0; i < np - 1; i++) {
      const x0 = pts[i * 3], y0 = pts[i * 3 + 1], x1 = pts[i * 3 + 3], y1 = pts[i * 3 + 4];
      const r = wd / 2 + 4;
      for (let gx = Math.floor((Math.min(x0, x1) - r) / GC); gx <= Math.floor((Math.max(x0, x1) + r) / GC); gx++) {
        for (let gy = Math.floor((Math.min(y0, y1) - r) / GC); gy <= Math.floor((Math.max(y0, y1) + r) / GC); gy++) {
          const k = gkey(gx, gy);
          let l = w.egrid.get(k);
          if (!l) w.egrid.set(k, (l = []));
          l.push(id * 4096 + i);
        }
      }
    }
  }
  yield;
  // Signals where two proper streets cross.
  w.nodes.forEach((n, i) => {
    const big = n.edges.filter((e) => { const c = w.edges[e].cls; return c >= 2 && c <= 4; }).length;
    const all = n.edges.filter((e) => w.edges[e].cls !== 0 && w.edges[e].cls !== 7).length;
    n.signal = all >= 3 && big >= 2;
    n.phase = Math.floor(hash(i) * 20);
  });
  for (const [id, [k, z, p]] of raw.buildings.entries()) {
    if (id % 100 === 0) yield;
    const pts = Float32Array.from(p);
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      minx = Math.min(minx, pts[i]); maxx = Math.max(maxx, pts[i]);
      miny = Math.min(miny, pts[i + 1]); maxy = Math.max(maxy, pts[i + 1]);
    }
    let base = Infinity;
    for (let i = 0; i < pts.length; i += 2) base = Math.min(base, heightAt(w, pts[i], pts[i + 1]));
    const b: Bld = { id, kind: k as BKind, z, pts, minx, miny, maxx, maxy, base, seed: Math.floor(hash(id + 7) * 1e9) };
    w.buildings.push(b);
    for (let gx = Math.floor(minx / GC); gx <= Math.floor(maxx / GC); gx++) {
      for (let gy = Math.floor(miny / GC); gy <= Math.floor(maxy / GC); gy++) {
        const key = gkey(gx, gy);
        let l = w.bgrid.get(key);
        if (!l) w.bgrid.set(key, (l = []));
        l.push(id);
      }
    }
  }
  w.water = raw.water.map((r) => Float32Array.from(r));
  w.islands = (raw.islands ?? []).map((r) => Float32Array.from(r));
  w.rails = raw.rails.map((r) => Float32Array.from(r));

  // Start at Rocklin High School: nearest node on the school's frontage street.
  if (raw.start) {
    const [sx, sy] = raw.start;
    let bd = Infinity, best = -1;
    w.nodes.forEach((n, i) => {
      if (!n.edges.some((e) => { const c = w.edges[e].cls; return c >= 2 && c <= 5 && w.edges[e].len > 200; })) return;
      const d = Math.hypot(n.x - sx, n.y - sy);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) {
      const sn = w.nodes[best];
      const e0 = w.edges[sn.edges.reduce((a, e) => (w.edges[e].len > w.edges[a].len && w.edges[e].cls <= 5 ? e : a), sn.edges[0])];
      const sAlong = e0.a === best ? Math.min(120, e0.len / 2) : Math.max(e0.len - 120, e0.len / 2);
      const pt = { x: 0, y: 0, a: 0, h: 0 };
      edgePoint(e0, sAlong, e0.w / 2 + 11, pt);
      w.spawn = { x: pt.x, y: pt.y, a: pt.a, e: e0.id, s: sAlong };
      startOn(w, 3376, -15737);
    }
  }
  return finishWorld(w);
}

function finishWorld(w: World): World {
  // Landmarks: well-spread nodes on proper streets.
  const seen = new Set<number>();
  w.nodes.forEach((n, i) => {
    if (!n.edges.some((e) => { const c = w.edges[e].cls; return c >= 2 && c <= 5; })) return;
    const k = Math.floor(n.x / 2200) * 1000 + Math.floor(n.y / 2200);
    if (seen.has(k)) return;
    seen.add(k);
    w.landmarks.push(i);
  });
  return w;
}

/* ------------------------------------------------------------------ terrain */
export function heightAt(w: World, x: number, y: number): number {
  const fx = Math.max(0, Math.min(w.hnx - 1.001, (x - w.hx0) / w.hcell));
  const fy = Math.max(0, Math.min(w.hny - 1.001, (y - w.hy0) / w.hcell));
  const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const H = w.hgt, n = w.hnx;
  const a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/**
 * The best ground height we know: the lidar patch where there is one (eased into the town terrain over its
 * outer 40 m), else heightAt. Used to judge and flatten the photo scan; game physics still rides the scan.
 */
export function fineHeightAt(w: World, x: number, y: number): number {
  for (const S of w.surveys) { // lidar bare ground, 1 m
    const fx = (x - S.x0) / S.cell - 0.5, fy = (y - S.y0) / S.cell - 0.5;
    if (fx < 0 || fy < 0 || fx > S.nx - 1.001 || fy > S.ny - 1.001) continue;
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, G = S.ground, n = S.nx;
    const v = (G[j * n + i] * (1 - tx) + G[j * n + i + 1] * tx) * (1 - ty) + (G[(j + 1) * n + i] * (1 - tx) + G[(j + 1) * n + i + 1] * tx) * ty;
    const edge = Math.min(fx, fy, S.nx - 1 - fx, S.ny - 1 - fy) * S.cell;
    if (edge >= 200) return v;
    const t = edge / 200, k = t * t * (3 - 2 * t);
    return finePatchAt(w, x, y) * (1 - k) + v * k;
  }
  return finePatchAt(w, x, y);
}
/** What the lidar saw at (x, y): class, top surface, bare ground (game units), and whether it's a structure
 *  (building, pole, walkway); null outside the surveys. */
export function surveyAt(w: World, x: number, y: number): { k: number; top: number; ground: number; struct: boolean } | null {
  for (const S of w.surveys) {
    const i = Math.floor((x - S.x0) / S.cell), j = Math.floor((y - S.y0) / S.cell);
    if (i < 1 || j < 1 || i >= S.nx - 1 || j >= S.ny - 1) continue;
    const q = j * S.nx + i, c = S.cls[q];
    // only the metre the laser saw it in: mapped buildings are protected by their outlines anyway, and a margin
    // round every lamp post and sign kept a 3 × 3 m patch of raw scan (car lumps and all) in parking lots
    return { k: c, top: S.top[q], ground: S.ground[q], struct: c === 4 || c === 6 };
  }
  return null;
}
/** The measured roof at (x, y): median lidar top of the building cells in the 3 × 3 m around it (AC units,
 *  skylights and scan errors smoothed away); NaN outside the surveys or off a roof. */
export function surveyRoof(w: World, x: number, y: number): number {
  for (const S of w.surveys) {
    const i = Math.floor((x - S.x0) / S.cell), j = Math.floor((y - S.y0) / S.cell);
    if (i < 1 || j < 1 || i >= S.nx - 1 || j >= S.ny - 1) continue;
    const v: number[] = [];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const q = (j + dj) * S.nx + i + di; if (S.cls[q] === 4) v.push(S.top[q]); }
    if (v.length < 4) return NaN;
    v.sort((a, b) => a - b);
    return v[v.length >> 1];
  }
  return NaN;
}
function finePatchAt(w: World, x: number, y: number): number {
  for (const p of w.fine) {
    const fx = (x - p.x0) / p.cx - 0.5, fy = (y - p.y0) / p.cy - 0.5;
    if (fx < 0 || fy < 0 || fx > p.nx - 1.001 || fy > p.ny - 1.001) continue;
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, H = p.h, n = p.nx;
    const v = (H[j * n + i] * (1 - tx) + H[j * n + i + 1] * tx) * (1 - ty) + (H[(j + 1) * n + i] * (1 - tx) + H[(j + 1) * n + i + 1] * tx) * ty;
    const edge = Math.min(fx * p.cx, fy * p.cy, (p.nx - 1 - fx) * p.cx, (p.ny - 1 - fy) * p.cy);
    if (edge >= 400) return v;
    const t = edge / 400, k = t * t * (3 - 2 * t);
    return heightAt(w, x, y) * (1 - k) + v * k;
  }
  return heightAt(w, x, y);
}
/** True where a lidar patch (not its eased border) covers (x, y). */
export function hasFine(w: World, x: number, y: number): boolean {
  for (const p of w.fine) {
    const fx = (x - p.x0) / p.cx - 0.5, fy = (y - p.y0) / p.cy - 0.5;
    if (Math.min(fx * p.cx, fy * p.cy, (p.nx - 1 - fx) * p.cx, (p.ny - 1 - fy) * p.cy) >= 400) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ roads */
export interface RoadHit { edge: Edge; seg: number; t: number; dist: number; side: number; h: number; s: number }
const hit: RoadHit = { edge: null as unknown as Edge, seg: 0, t: 0, dist: 0, side: 0, h: 0, s: 0 };

/** Nearest road surface under (x, y). layer: 1 = prefer bridges, 0 = prefer ground, -1 = any. */
/** The road pieces round a place (edge · 4096 + piece). */
export const segmentsNear = (w: World, x: number, y: number): readonly number[] => w.egrid.get(gkey(Math.floor(x / GC), Math.floor(y / GC))) ?? [];
export function roadAt(w: World, x: number, y: number, layer = -1, slack = 0): RoadHit | null {
  const l = w.egrid.get(gkey(Math.floor(x / GC), Math.floor(y / GC)));
  if (!l) return null;
  let best = Infinity, bestScore = Infinity;
  let found = false;
  for (const packed of l) {
    const e = w.edges[Math.floor(packed / 4096)], i = packed % 4096;
    const p = e.pts;
    const x0 = p[i * 3], y0 = p[i * 3 + 1], x1 = p[i * 3 + 3], y1 = p[i * 3 + 4];
    const vx = x1 - x0, vy = y1 - y0, L2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((x - x0) * vx + (y - y0) * vy) / L2));
    const dx = x - (x0 + vx * t), dy = y - (y0 + vy * t);
    const d = Math.hypot(dx, dy);
    if (d > e.w / 2 + slack) continue;
    const wrong = layer >= 0 && (e.bridge ? 1 : 0) !== layer ? 1e5 : 0;
    const score = d + wrong;
    if (score < bestScore) {
      bestScore = score; best = d; found = true;
      hit.edge = e; hit.seg = i; hit.t = t; hit.dist = d;
      hit.side = vx * dy - vy * dx > 0 ? 1 : -1;
      hit.h = p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * t;
      hit.s = e.cum[i] + (e.cum[i + 1] - e.cum[i]) * t;
    }
  }
  void best;
  return found ? hit : null;
}
export const onRoad = (w: World, x: number, y: number) => roadAt(w, x, y) !== null;

/** Height of whatever you're standing / driving on. */
export function surfaceAt(w: World, x: number, y: number, layer: number): number {
  if (layer === 1) {
    const r = roadAt(w, x, y, 1, 4);
    if (r && r.edge.bridge) return r.h;
  }
  return heightAt(w, x, y);
}

/**
 * Where a game starts: on the pavement of a street whose houses are rebuilt from photos (walls-from-photos), 150 m from
 * Rocklin High. Until 2026-12-13 it was the road outside the school, beside a building only the aerial scan knows: the
 * first thing anyone saw was a blurred block.
 */
function startOn(w: World, x: number, y: number) {
  const pt = { x: 0, y: 0, a: 0, h: 0 };
  let best = 60, at: World['spawn'] | null = null;
  for (const e of w.edges) {
    if (e.cls < 2 || e.cls > 6 || e.len < 100) continue;
    for (let s = 10; s < e.len - 10; s += 10) {
      edgePoint(e, s, 0, pt);
      const d = Math.hypot(pt.x - x, pt.y - y);
      if (d < best) { best = d; edgePoint(e, s, e.w / 2 + 11, pt); at = { x: pt.x, y: pt.y, a: pt.a, e: e.id, s }; }
    }
  }
  if (at) w.spawn = at;
}

/** Point along an edge, `s` from end `a`, offset sideways (right of travel a→b when off > 0). */
export function edgePoint(e: Edge, s: number, off: number, out: { x: number; y: number; a: number; h: number }) {
  const p = e.pts, c = e.cum;
  s = Math.max(0, Math.min(e.len, s));
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const segL = c[hi] - c[lo] || 1, t = (s - c[lo]) / segL;
  const x0 = p[lo * 3], y0 = p[lo * 3 + 1], x1 = p[hi * 3], y1 = p[hi * 3 + 1];
  const dx = (x1 - x0) / segL, dy = (y1 - y0) / segL;
  out.x = x0 + (x1 - x0) * t - dy * off;
  out.y = y0 + (y1 - y0) * t + dx * off;
  out.a = Math.atan2(dy, dx);
  out.h = p[lo * 3 + 2] + (p[hi * 3 + 2] - p[lo * 3 + 2]) * t;
  return out;
}

/** Does a car going a→b (dir 1) or b→a (dir -1) have lanes? */
export const canDrive = (e: Edge, dir: 1 | -1) => (dir === 1 ? e.lf : e.lb) > 0;

/** 'g' | 'y' | 'r' for traffic approaching node n along a heading (radians). */
export function signalState(w: World, n: number, heading: number, t: number): 'g' | 'y' | 'r' {
  const node = w.nodes[n];
  if (!node.signal) return 'g';
  const ns = Math.abs(Math.sin(heading)) > Math.abs(Math.cos(heading));
  const ph = (t + node.phase) % 20;
  if (ns) return ph < 8 ? 'g' : ph < 10 ? 'y' : 'r';
  return ph >= 10 && ph < 18 ? 'g' : ph >= 18 ? 'y' : 'r';
}

/* ------------------------------------------------------------------ buildings */
/** Pieces of Google's city smaller than this show a building as well as it ever will. */
export const FINE = 1700;
/** Does Google's city have this building only as a picture on the ground (or a lump of a few points)? Then we draw it (infill.ts). Measured: 18–250 points per 100 m² where it has the town in 3D, 0 or 1 where not. */
export function isFlat(w: World, b: Bld): boolean {
  if (b.mart) return false; // (drawn by shopFronts.ts)
  const k = w.seen3D?.get(b.id), m2 = Math.max(30, ((b.maxx - b.minx) * (b.maxy - b.miny)) / 100);
  return k?.up ? false : k && k.size < FINE ? (k.n / m2) * 100 < 4 : w.allFlat === true;
}
export type Garages = { on: boolean; bld: number; covers(x: number, y: number): boolean; push(p: { x: number; y: number }, rad: number): { nx: number; ny: number; depth: number } | null | undefined }[];
export function buildingsNear(w: World, x: number, y: number, r: number, out: Bld[] = []): Bld[] {
  out.length = 0;
  const seen = new Set<number>();
  for (let gx = Math.floor((x - r) / GC); gx <= Math.floor((x + r) / GC); gx++) {
    for (let gy = Math.floor((y - r) / GC); gy <= Math.floor((y + r) / GC); gy++) {
      const l = w.bgrid.get(gkey(gx, gy));
      if (!l) continue;
      for (const id of l) {
        if (seen.has(id)) continue;
        seen.add(id);
        const b = w.buildings[id];
        if (x + r < b.minx || x - r > b.maxx || y + r < b.miny || y - r > b.maxy) continue;
        out.push(b);
      }
    }
  }
  return out;
}

/** A building the game puts there itself: a Thunder Mart (marts.ts). */
export function addBuilding(w: World, pts: number[], z: number): Bld {
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1), id = w.buildings.length;
  const b: Bld = { id, kind: 5, z, pts: new Float32Array(pts), minx: Math.min(...xs), miny: Math.min(...ys), maxx: Math.max(...xs), maxy: Math.max(...ys), base: Math.min(...xs.map((x, i) => heightAt(w, x, ys[i]))), seed: id, mart: true };
  w.buildings.push(b);
  for (let gx = Math.floor(b.minx / GC); gx <= Math.floor(b.maxx / GC); gx++) for (let gy = Math.floor(b.miny / GC); gy <= Math.floor(b.maxy / GC); gy++) { const k = gkey(gx, gy), l = w.bgrid.get(k); if (l) l.push(id); else w.bgrid.set(k, [id]); }
  return b;
}

export function inPoly(p: ArrayLike<number>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const tmp: Bld[] = [];
export function insideAnyBuilding(w: World, x: number, y: number): Bld | null {
  for (const b of buildingsNear(w, x, y, 1, tmp)) if (inPoly(b.pts, x, y)) return w.garages?.some((g) => g.on && g.bld === b.id && g.covers(x, y)) ? null : b;
  return null;
}

/** A push out of a building: which way, how far, and where on which wall (not for a garage's front). */
export interface Push { nx: number; ny: number; depth: number; at?: { pts: ArrayLike<number>; i: number; x: number; y: number } }
/** Pushes a circle out of buildings. Returns the deepest contact. */
export function resolveCircle(w: World, p: { x: number; y: number }, rad: number): Push | null {
  let res: Push | null = null, skip = -1;
  if (w.garages) for (const g of w.garages) {
    const hit = g.on ? g.push(p, rad) : undefined;
    if (hit !== undefined) { res = hit; skip = g.bld; break; }
  }
  for (const b of buildingsNear(w, p.x, p.y, rad + 2, tmp)) {
    if (b.id === skip) continue;
    const pts = b.pts;
    const inside = inPoly(pts, p.x, p.y);
    let bd = Infinity, bx = 0, by = 0, bi = 0;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const x0 = pts[j], y0 = pts[j + 1], x1 = pts[i], y1 = pts[i + 1];
      const vx = x1 - x0, vy = y1 - y0, L2 = vx * vx + vy * vy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - x0) * vx + (p.y - y0) * vy) / L2));
      const cx = x0 + vx * t, cy = y0 + vy * t;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < bd) { bd = d; bx = cx; by = cy; bi = i; }
    }
    if (!inside && bd >= rad) continue;
    let nx = p.x - bx, ny = p.y - by;
    const L = Math.hypot(nx, ny) || 1;
    nx /= L; ny /= L;
    if (inside) { nx = -nx; ny = -ny; }
    const depth = inside ? bd + rad : rad - bd;
    p.x += nx * depth; p.y += ny * depth;
    if (!res || depth > res.depth) res = { nx, ny, depth, at: { pts, i: bi, x: bx, y: by } };
  }
  return res;
}

export function lineClear(w: World, x1: number, y1: number, x2: number, y2: number): boolean {
  const L = Math.hypot(x2 - x1, y2 - y1);
  const n = Math.ceil(L / 25);
  for (let i = 1; i < n; i++) {
    if (insideAnyBuilding(w, x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n)) return false;
  }
  return true;
}

/** Shortest path (node list) by Dijkstra-lite (A*), limited in size. Respects one-way streets. */
export function route(w: World, from: number, to: number, limit = 4000): number[] | null {
  const tx = w.nodes[to].x, ty = w.nodes[to].y;
  const g = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, number>();
  const open: [number, number][] = [[Math.hypot(w.nodes[from].x - tx, w.nodes[from].y - ty), from]];
  let n = 0;
  while (open.length && n++ < limit) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [, u] = open.splice(bi, 1)[0];
    if (u === to) {
      const path = [u];
      let k = u;
      while (prev.has(k)) { k = prev.get(k)!; path.push(k); }
      return path.reverse();
    }
    const gu = g.get(u)!;
    for (const ei of w.nodes[u].edges) {
      const e = w.edges[ei];
      const dir = e.a === u ? 1 : -1;
      if (!canDrive(e, dir as 1 | -1)) continue;
      const v = dir === 1 ? e.b : e.a;
      const gv = gu + e.len / (e.cls <= 1 ? 1.6 : e.cls >= 5 ? 0.8 : 1.2);
      if (gv < (g.get(v) ?? Infinity)) {
        g.set(v, gv);
        prev.set(v, u);
        open.push([gv + Math.hypot(w.nodes[v].x - tx, w.nodes[v].y - ty) / 1.6, v]);
      }
    }
  }
  return null;
}

export function nearestNode(w: World, x: number, y: number, carOnly = true): number {
  let best = -1, bd = Infinity;
  for (let r = 400; r <= 6400 && best < 0; r *= 2) {
    for (let gx = Math.floor((x - r) / GC); gx <= Math.floor((x + r) / GC); gx++) {
      for (let gy = Math.floor((y - r) / GC); gy <= Math.floor((y + r) / GC); gy++) {
        const l = w.egrid.get(gkey(gx, gy));
        if (!l) continue;
        for (const packed of l) {
          const e = w.edges[Math.floor(packed / 4096)];
          if (carOnly && e.cls === 6) continue;
          for (const n of [e.a, e.b]) {
            const d = Math.hypot(w.nodes[n].x - x, w.nodes[n].y - y);
            if (d < bd) { bd = d; best = n; }
          }
        }
      }
    }
  }
  return best < 0 ? 0 : best;
}

/** The lidar's own ground, in patches; none if it won't load. */
export async function loadFine(base: string): Promise<World['fine']> {
  try {
    const [meta, buf] = await Promise.all([fetch(base + 'finedem2.json').then((r) => r.json() as Promise<{ patches: { x0: number; y0: number; cx: number; cy: number; nx: number; ny: number; at: number }[] }>), fetch(base + 'finedem2.bin').then((r) => r.arrayBuffer())]);
    const all = new Int16Array(buf);
    return meta.patches.map((p) => ({ x0: p.x0, y0: p.y0, cx: p.cx, cy: p.cy, nx: p.nx, ny: p.ny, h: all.subarray(p.at, p.at + p.nx * p.ny) }));
  } catch { return []; }
}

export async function loadRocklin(base = CITY): Promise<World> {
  const [raw, hb, schools] = await Promise.all([
    fetch(base + 'rocklin.json').then((r) => r.json() as Promise<RawWorld>),
    fetch(base + 'rocklin-h.bin').then((r) => r.arrayBuffer()),
    fetch(base + 'schools.json').then((r) => (r.ok ? r.json() : [])).catch(() => []),
  ]);
  const w = buildWorld(raw, new Int16Array(hb));
  w.schools = schools as World['schools'];
  if (isOffline()) { // everything else below only helps Google's city look right
    w.lots = await fetch(base + 'lots.json').then((r) => (r.ok ? r.json() : [])).catch(() => []) as World['lots'];
    w.treeH = new Float32Array(w.trees.length / 3);
    treesOffRoads(w);
    // start among the rebuilt houses: Camelot Drive, three streets from Rocklin High
    const street = w.edges.filter((e) => w.names[e.name] === 'Camelot Drive' && e.len > 500).sort((p, q) => Math.hypot(p.pts[0] - 4176, p.pts[1] + 15842) - Math.hypot(q.pts[0] - 4176, q.pts[1] + 15842))[0];
    if (street) { const at = { x: 0, y: 0, a: 0, h: 0 }, s = street.len / 2; edgePoint(street, s, street.w / 2 + 6, at); w.spawn = { x: at.x, y: at.y, a: at.a, e: street.id, s }; }
    return w;
  }
  // 2D map analysis: land cover and parking lots (optional; the game works without them)
  await Promise.all([
    fetch(base + 'lots.json').then((r) => (r.ok ? r.json() : [])).then((l) => { w.lots = l as World['lots']; }).catch(() => {}),
    fetch(base + 'stands.json').then((r) => (r.ok ? r.json() : [])).then((l) => { w.stands = l as World['stands']; }).catch(() => {}),
    fetch(base + 'pitches.json').then((r) => (r.ok ? r.json() : [])).then((l) => { w.pitches = l as World['pitches']; }).catch(() => {}),
    // ~2 m lidar ground under campuses (terraced fields, courts and banks the 16 m terrain smears out) and under
    // newer neighbourhoods where the 16 m terrain is metres off the regraded streets (scripts/rocklin/finedem.py)
    loadFine(base).then((f) => { w.fine = f; }),
    // real paved half-widths measured from the aerial photos (roadwidth.py): where the kerb actually is
    fetch(base + 'roadwidth.json').then((r) => (r.ok ? r.json() : null)).then((rw: [number, number][] | null) => {
      if (rw && rw.length === w.edges.length) w.edges.forEach((e, i) => { e.hl = rw[i][0]; e.hr = rw[i][1]; });
    }).catch(() => {}),
    (async () => {
      const meta = await fetch(base + 'landcover2.json').then((r) => r.json()) as { x0: number; y0: number; px: number; w: number; h: number };
      const bmp = await createImageBitmap(await fetch(base + 'landcover2.png').then((r) => r.blob()), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); // class ids must survive exactly
      const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const rgba = g.getImageData(0, 0, bmp.width, bmp.height).data, data = new Uint8Array(bmp.width * bmp.height);
      for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
      w.landcover = { data, x0: meta.x0, y0: meta.y0, px: meta.px, w: bmp.width, h: bmp.height };
    })().catch((err) => console.warn('landcover unavailable', err)),
  ]);
  if (!isLite()) await Promise.all(SURVEYS.map((name) => loadSurvey(w, base, name).catch((err) => console.warn('survey unavailable', name, err))));
  if (w.treeH.length !== w.trees.length / 3) w.treeH = new Float32Array(w.trees.length / 3);
  treesOffRoads(w);
  return w;
}

/** Where a tree grows whose crown's middle is over a street: beside it. Null between two carriageways, or in a crossing. */
export function offRoad(w: World, x: number, y: number): [number, number] | null {
  const r = roadAt(w, x, y); if (!r) return [x, y];
  const p = r.edge.pts, k = r.seg * 3, vx = p[k + 3] - p[k], vy = p[k + 4] - p[k + 1], L = Math.hypot(vx, vy) || 1, out = r.edge.w / 2 + 14 - r.dist;
  x = Math.round(x - (vy / L) * r.side * out); y = Math.round(y + (vx / L) * r.side * out);
  return roadAt(w, x, y) ? null : [x, y];
}

/** The lidar and the aerial photo see a tree's crown, not its trunk: one whose middle is over a street grows beside it. */
export function treesOffRoads(w: World) {
  const keep: number[] = [], hs: number[] = [];
  for (let i = 0; i < w.trees.length; i += 3) {
    const at = offRoad(w, w.trees[i], w.trees[i + 1]); if (!at) continue;
    keep.push(at[0], at[1], w.trees[i + 2]); hs.push(w.treeH[i / 3] ?? 0);
  }
  w.trees = Int32Array.from(keep); w.treeH = Float32Array.from(hs);
}

/** Detailed surveys to fuse (scripts/rocklin/surface.py + detailmap.py). */
const SURVEYS = ['rhs'];

async function loadSurvey(w: World, base: string, name: string) {
  const bin = async (f: string) => { // gzipped on the server; some servers already unpack .gz, so check the magic bytes
    const r = await fetch(base + f + '.gz');
    if (!r.ok) throw new Error(f + ' ' + r.status);
    const buf = await r.arrayBuffer(), b = new Uint8Array(buf, 0, 2);
    if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
    return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  };
  const [meta, top, ground, cls, det, small] = await Promise.all([
    fetch(base + `surface/${name}.json`).then((r) => r.json()),
    bin(`surface/${name}-top.bin`), bin(`surface/${name}-ground.bin`), bin(`surface/${name}-class.bin`),
    fetch(base + `detail/${name}.json`).then((r) => r.json()),
    fetch(base + `surface/${name}-detail2.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]) as [{ x0: number; y0: number; cell: number; nx: number; ny: number; trees: { x: number; y: number; h: number; r: number }[] }, ArrayBuffer, ArrayBuffer, ArrayBuffer, { features: Feature[] }, SurveyDetail | null];
  const S: Survey = { name, x0: meta.x0, y0: meta.y0, cell: meta.cell, nx: meta.nx, ny: meta.ny, top: new Int16Array(top), ground: new Int16Array(ground), cls: new Uint8Array(cls), cover: new Uint8Array(meta.nx * meta.ny), features: det.features, detail: small };
  // land cover from the map's real outlines, one class per pass (canvas edges blend; threshold each mask at half)
  const cv = new OffscreenCanvas(S.nx, S.ny), g = cv.getContext('2d')!;
  const P = (x: number, y: number): [number, number] => [(x - S.x0) / S.cell, (y - S.y0) / S.cell];
  const shifted = (c: number[], shift: number) => {
    const out: [number, number][] = [], n = c.length / 2;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = c[b * 2] - c[a * 2], dy = c[b * 2 + 1] - c[a * 2 + 1], L = Math.hypot(dx, dy) || 1;
      out.push(P(c[i * 2] - (dy / L) * shift, c[i * 2 + 1] + (dx / L) * shift));
    }
    return out;
  };
  const C = (n: Cover) => LANDCOVER.indexOf(n);
  const pass = (cover: number, draw: () => void) => {
    g.clearRect(0, 0, S.nx, S.ny); g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round';
    draw();
    const px = g.getImageData(0, 0, S.nx, S.ny).data;
    for (let q = 0; q < S.cover.length; q++) if (px[q * 4 + 3] >= 128) S.cover[q] = cover;
  };
  const F = det.features;
  const polys = (kinds: string[]) => () => { for (const f of F) if (kinds.includes(f.k) && f.g === 'poly' && f.c.length >= 6) { g.beginPath(); for (let i = 0; i < f.c.length; i += 2) { const [x, y] = P(f.c[i], f.c[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); g.fill(); } };
  const lines = (kinds: string[], width: (f: { t: Record<string, number | string> }) => number, shift?: (f: { t: Record<string, number | string> }) => number) => () => {
    for (const f of F) {
      if (!kinds.includes(f.k) || f.c.length < 4) continue;
      const pts = shifted(f.c, shift ? shift(f) : 0);
      g.lineWidth = Math.max(1, width(f) / S.cell); g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke();
    }
  };
  pass(C('grass'), polys(['grass', 'planter', 'scrub', 'shrub', 'wood']));
  pass(C('parking'), polys(['parking', 'paved']));
  pass(C('pitch'), polys(['track', 'pitch', 'playground']));
  pass(C('water'), polys(['pool', 'pool_photo']));
  pass(C('road'), lines(['road_paved'], (f) => +f.t.hl + +f.t.hr, (f) => (+f.t.hl - +f.t.hr) / 2));
  pass(C('sidewalk'), () => {
    lines(['sidewalk', 'footway', 'sidewalk_photo'], (f) => (+(f.t.width ?? 0) || 2.2) * 10)();
    lines(['crossing'], () => 30)();
  });
  w.surveys.push(S);
  // trees: inside the survey the lidar's trees (real positions, heights, crowns) replace the aerial-photo ones
  const x1 = S.x0 + S.nx * S.cell, y1 = S.y0 + S.ny * S.cell, keep: number[] = [], hs: number[] = [];
  const oldH = w.treeH.length === w.trees.length / 3 ? w.treeH : null;
  for (let i = 0; i < w.trees.length; i += 3) {
    const x = w.trees[i], y = w.trees[i + 1];
    if (x >= S.x0 && x < x1 && y >= S.y0 && y < y1) continue;
    keep.push(x, y, w.trees[i + 2]); hs.push(oldH ? oldH[i / 3] : 0);
  }
  for (const t of meta.trees) {
    if (t.h < 3) continue;
    const kind = t.h > 14 && t.h / Math.max(1, t.r) > 4 ? 1 : 0; // tall and narrow: conifer
    keep.push(t.x, t.y, kind * 1000 + Math.min(999, Math.round(t.r * 10))); hs.push(t.h * 10);
  }
  w.trees = Int32Array.from(keep); w.treeH = Float32Array.from(hs);
  // parking stalls from the map, per lot
  for (const f of F) {
    if (f.k !== 'stall') continue;
    let cx = 0, cy = 0; for (let i = 0; i < 8; i += 2) { cx += f.c[i] / 4; cy += f.c[i + 1] / 4; }
    const lot = w.lots.find((L) => inPoly(L.pts, cx, cy));
    if (!lot) continue;
    let l = w.lotStalls.get(lot.id); if (!l) w.lotStalls.set(lot.id, (l = []));
    l.push([cx, cy, +f.t.a]);
  }
}
