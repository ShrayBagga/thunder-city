/**
 * Turns map tiles into a piece of the game's world, anywhere on Earth: the same road graph, ground, buildings and land
 * cover scripts/rocklin/build.py and landcover.py make for Rocklin, from Overture Maps (OpenStreetMap, Microsoft and
 * others) and the AWS terrain tiles. Pure data in, pure data out: usaWorker.ts does the downloading.
 */
import { VectorTile, classifyRings, type VectorTileFeature } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { tileLat, tileLon, toXY, type Frame } from './place';
import type { RawWorld } from './rocklin';

const EXT = 4096;
const CLS: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, residential: 5, unclassified: 5, living_street: 5, service: 6 };
const LANE_W = [37, 36, 35, 34, 33, 30, 27, 35];
const SHOULDER = [30, 20, 6, 6, 6, 16, 2, 14]; // each side (residential: the strip cars park on)
// the map has no lane counts: what's usual for the kind of street, one way / both ways together
const ONE_WAY = [3, 2, 2, 2, 2, 1, 1, 1], TWO_WAY = [4, 4, 4, 2, 2, 2, 2, 2];

type XY = [number, number];
interface Flag { from: number; to: number; kind: 'bridge' | 'tunnel' }
interface Seg { id: string; cls: number; one: number; name: string; flags: Flag[]; conns: [string, number][]; runs: XY[][] }
interface Area { kind: string; id: string; pts: XY[] }
/** What we use of one map tile, in pixels of the whole z14 map (4096 to a tile). */
export interface Tile {
  segs: Seg[]; conns: Map<string, XY>;
  walks: XY[][]; rails: { pts: XY[]; up: boolean }[];
  buildings: { id: string; kind: number; h: number; pts: XY[]; whole: boolean }[];
}

const J = <T,>(v: unknown, or: T): T => { if (typeof v !== 'string') return or; try { return JSON.parse(v) as T; } catch { return or; } };
const hashId = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) | 0; return h >>> 1; };

/** The parts of a line inside its own tile: tiles overlap a little, and each piece must be drawn once. */
function clip(line: { x: number; y: number }[], ox: number, oy: number): XY[][] {
  const out: XY[][] = []; let run: XY[] = [];
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], dx = b.x - a.x, dy = b.y - a.y;
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, a.x], [dx, EXT - a.x], [-dy, a.y], [dy, EXT - a.y]]) {
      if (p === 0) { if (q < 0) t1 = -1; } else { const t = q / p; if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); }
    }
    if (t0 > t1 || (t0 === t1 && t0 > 0)) { if (run.length > 1) out.push(run); run = []; continue; }
    if (!run.length) run.push([ox + a.x + dx * t0, oy + a.y + dy * t0]);
    run.push([ox + a.x + dx * t1, oy + a.y + dy * t1]);
    if (t1 < 1) { if (run.length > 1) out.push(run); run = []; }
  }
  if (run.length > 1) out.push(run);
  return out;
}

const layersOf = (buf: ArrayBuffer) => new VectorTile(new Pbf(new Uint8Array(buf))).layers;
const each = (l: { length: number; feature(i: number): VectorTileFeature } | undefined, f: (q: VectorTileFeature, p: Record<string, unknown>) => void) => {
  if (l) for (let i = 0; i < l.length; i++) { const q = l.feature(i); f(q, q.properties as Record<string, unknown>); }
};
type Rule = { value?: string; values?: string[]; between?: [number, number] };

/**
 * A few of the free height tiles have broken spots, kilometres deep (Hong Kong's harbour): those and what they bled into
 * take the height around them. Nothing on land is lower than the Dead Sea or higher than Everest.
 */
export function mend(h: Float32Array, n = 256): Float32Array {
  const bad = new Uint8Array(h.length);
  let some = false;
  for (let k = 0; k < h.length; k++) if (!(h[k] > -450 && h[k] < 8900)) {
    some = true;
    const i = k % n, j = (k / n) | 0;
    for (let b = Math.max(0, j - 4); b <= Math.min(n - 1, j + 4); b++) for (let a = Math.max(0, i - 4); a <= Math.min(n - 1, i + 4); a++) bad[b * n + a] = 1;
  }
  if (!some) return h;
  for (let pass = 0; pass < n; pass++) {
    const set: [number, number][] = [];
    for (let k = 0; k < h.length; k++) {
      if (!bad[k]) continue;
      const i = k % n, j = (k / n) | 0; let s = 0, c = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(n - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(n - 1, i + 1); a++) if (!bad[b * n + a]) { s += h[b * n + a]; c++; }
      if (c) set.push([k, s / c]);
    }
    if (!set.length) break;
    for (const [k, v] of set) { h[k] = v; bad[k] = 0; }
  }
  for (let k = 0; k < h.length; k++) if (bad[k]) h[k] = 0; // (the whole tile)
  return h;
}

/** Roads, sidewalks, rails and buildings of one z14 tile. */
export function readTile(tx: number, ty: number, roads: ArrayBuffer | null, houses: ArrayBuffer | null): Tile {
  const ox = tx * EXT, oy = ty * EXT, T: Tile = { segs: [], conns: new Map(), walks: [], rails: [], buildings: [] };
  if (roads) {
    const L = layersOf(roads);
    each(L.connector, (q, p) => { const g = q.loadGeometry()[0][0]; T.conns.set(String(p.id), [ox + g.x, oy + g.y]); });
    each(L.segment, (q, p) => {
      const c = String(p.class ?? '');
      const runs = () => q.loadGeometry().flatMap((l) => clip(l, ox, oy));
      if (p.subtype === 'rail') {
        const fl = J<Rule[]>(p.rail_flags, []), has = (v: string) => fl.some((r) => r.values?.includes(v));
        if (!has('is_tunnel') && (c !== 'subway' || has('is_bridge'))) for (const r of runs()) T.rails.push({ pts: r, up: has('is_bridge') });
        return;
      }
      if (p.subtype !== 'road') return;
      const flags = J<Rule[]>(p.road_flags, []), has = (v: string) => flags.some((r) => r.values?.includes(v));
      if (c === 'footway' || c === 'pedestrian' || c === 'path' || c === 'cycleway') { if (!has('is_tunnel') && !has('is_indoor') && !has('is_bridge')) T.walks.push(...runs()); return; }
      if (!(c in CLS) || has('is_under_construction') || has('is_indoor')) return;
      const acc = J<{ access_type: string; when?: { heading?: string; mode?: string[] } }[]>(p.access_restrictions, []);
      if (c === 'service') { // streets behind shops and alleys, not driveways, parking aisles or gated roads
        if (p.subclass && p.subclass !== 'alley') return;
        if (acc.some((r) => r.access_type === 'denied' && !r.when)) return;
      }
      const shut = (h: string) => acc.some((r) => r.access_type === 'denied' && r.when?.heading === h && (!r.when.mode || r.when.mode.some((m) => m === 'vehicle' || m === 'motor_vehicle' || m === 'car')));
      const geo = runs();
      if (!geo.length) return;
      T.segs.push({
        id: String(p.id), cls: has('is_link') || p.subclass === 'link' ? 7 : CLS[c], one: shut('backward') ? 1 : shut('forward') ? -1 : 0,
        name: String(p['@name'] ?? J<{ primary?: string }>(p.names, {}).primary ?? ''),
        flags: flags.flatMap((r) => (['bridge', 'tunnel'] as const).filter((k) => r.values?.includes('is_' + k)).map((kind) => ({ kind, from: r.between?.[0] ?? 0, to: r.between?.[1] ?? 1 }))),
        conns: J<{ connector_id: string; at: number }[]>(p.connectors, []).map((k) => [k.connector_id, k.at]), runs: geo,
      });
    });
  }
  if (houses) each(layersOf(houses).building, (q, p) => {
    if (p.is_underground || q.type !== 3) return;
    const sub = String(p.subtype ?? ''), c = String(p.class ?? '');
    if (c === 'roof' || c === 'carport') return;
    for (const ring of classifyRings(q.loadGeometry())) {
      const pts = ring[0].slice(0, -1).map((g): XY => [ox + g.x, oy + g.y]);
      if (pts.length < 3) continue;
      const whole = !ring[0].some((g) => g.x <= -60 || g.y <= -60 || g.x >= EXT + 60 || g.y >= EXT + 60);
      const floors = Number(p.num_floors) || 0, h = Number(p.height) || (floors ? floors * 3.3 + 1 : 0);
      const kind = c === 'garage' || c === 'garages' || c === 'shed' ? 1 : c === 'apartments' || c === 'dormitory' || c === 'terrace' ? 2 : sub === 'industrial' || c === 'warehouse' ? 3
        : ['education', 'civic', 'medical', 'religious', 'military'].includes(sub) ? 4 : sub === 'residential' ? 0 : sub ? 5 : -1;
      T.buildings.push({ id: String(p.id), kind, h, pts, whole });
    }
  });
  return T;
}

/** Where people drive on the left (their two-letter codes, with the territories that do). */
const LEFT = new Set('AG AI AU BB BD BM BN BS BT BW CC CK CX CY DM FJ FK GB GD GG GY HK ID IE IM IN JE JM JP KE KI KN KY LC LK LS MO MS MT MU MV MW MY MZ NA NF NP NR NU NZ PG PK PN SB SC SG SH SR SZ TC TH TK TL TO TT TV TZ UG VC VG VI WS ZA ZM ZW'.split(' '));
export const keepsLeft = (country: string) => LEFT.has(country);
/** The country a spot is in, from its tile of the world's borders (x, y: the spot in the tile, 0 to 1). */
export function readCountry(buf: ArrayBuffer, x: number, y: number): string {
  let out = '', sea = '';
  each(layersOf(buf).division_area, (q, p) => {
    if (!p.country || !['country', 'dependency'].includes(String(p.subtype))) return;
    const X = x * q.extent, Y = y * q.extent;
    let hit = false;
    for (const ring of q.loadGeometry()) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i].y > Y) !== (ring[j].y > Y) && X < ((ring[j].x - ring[i].x) * (Y - ring[i].y)) / (ring[j].y - ring[i].y) + ring[i].x) hit = !hit;
    if (hit) { if (p.class === 'maritime') sea = String(p.country); else if (!out || p.subtype === 'dependency') out = String(p.country); }
  });
  return out || sea;
}

/** Single trees and lines of trees on the map, and its woods ('wood': mapped one by one; 'cover': seen from space, coarser). */
export interface Greens { trees: XY[]; rows: XY[][]; woods: { kind: 'wood' | 'cover'; rings: XY[][] }[] }
export function readGreens(bx: number, by: number, buf: ArrayBuffer): Greens {
  const L = layersOf(buf), k = 2, ox = bx * EXT * k, oy = by * EXT * k, out: Greens = { trees: [], rows: [], woods: [] };
  const P = (g: { x: number; y: number }): XY => [ox + g.x * k, oy + g.y * k], inTile = (g: { x: number; y: number }) => g.x >= 0 && g.y >= 0 && g.x < EXT && g.y < EXT;
  each(L.land, (q, p) => {
    const c = String(p.class);
    if (q.type === 1 && c === 'tree') { for (const l of q.loadGeometry()) for (const g of l) if (inTile(g)) out.trees.push(P(g)); }
    else if (q.type === 2 && c === 'tree_row') out.rows.push(...q.loadGeometry().map((l) => l.map(P)));
    else if (q.type === 3 && p.subtype === 'forest') for (const r of classifyRings(q.loadGeometry())) out.woods.push({ kind: 'wood', rings: r.map((ring) => ring.map(P)) });
  });
  each(L.land_cover, (q, p) => { if (q.type === 3 && (p.subtype === 'forest' || p.subtype === 'mangrove')) for (const r of classifyRings(q.loadGeometry())) out.woods.push({ kind: 'cover', rings: r.map((ring) => ring.map(P)) }); });
  return out;
}
/**
 * The trees of one tile where there are no infrared photos to find them in: the mapped ones, and woods filled in, kept
 * off streets, houses and water. lat, lon, kind × 1000 + crown radius, height, as findTrees gives them.
 */
export function plantTrees(tx: number, ty: number, t: Tile, base: Area[], G: Greens): number[] {
  const N = 1024, K = EXT / N, ox = tx * EXT, oy = ty * EXT, m = ((20 * Math.cos((tileLat(ty + 0.5) * Math.PI) / 180) * 20037508.342789244) / 2 ** 14) / N; // game units per cell
  const no = new Uint8Array(N * N), noise = (i: number) => { let h = Math.imul(i ^ 61, 0x27d4eb2d); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
  const fill = (rings: XY[][], v: number, A: Uint8Array) => {
    const p = rings.map((r) => r.map(([x, y]) => [(x - ox) / K, (y - oy) / K]));
    let y0 = Infinity, y1 = -Infinity; for (const q of p[0] ?? []) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    for (let y = Math.max(0, Math.ceil(y0)); y <= Math.min(N - 1, y1); y++) {
      const xs: number[] = [];
      for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y)) xs.push(r[j][0] + ((y - r[j][1]) / (r[i][1] - r[j][1])) * (r[i][0] - r[j][0]));
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i])); x <= Math.min(N - 1, xs[i + 1]); x++) A[y * N + x] = v;
    }
  };
  for (const b of t.buildings) fill([b.pts], 1, no);
  for (const a of base) if (a.kind === 'water' || a.kind === 'pitch') fill([a.pts], 1, no);
  const line = (l: XY[], r: number) => { for (let i = 1; i < l.length; i++) {
    const x0 = (l[i - 1][0] - ox) / K, y0 = (l[i - 1][1] - oy) / K, x1 = (l[i][0] - ox) / K, y1 = (l[i][1] - oy) / K, n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) || 1;
    for (let q = 0; q <= n; q++) { const cx = x0 + ((x1 - x0) * q) / n, cy = y0 + ((y1 - y0) * q) / n; for (let b = Math.max(0, Math.ceil(cy - r)); b <= Math.min(N - 1, cy + r); b++) for (let a = Math.max(0, Math.ceil(cx - r)); a <= Math.min(N - 1, cx + r); a++) no[b * N + a] = 1; }
  } };
  for (const s of t.segs) for (const l of s.runs) line(l, Math.max(1, (s.cls <= 3 ? 90 : 55) / m));
  for (const r of t.rails) line(r.pts, 40 / m);
  const out: number[] = [];
  const plant = (gx: number, gy: number, wood: boolean) => { // (in the open, wider crowns)
    const i = Math.floor((gy - oy) / K) * N + Math.floor((gx - ox) / K);
    if (gx < ox || gy < oy || gx >= ox + EXT || gy >= oy + EXT || no[i]) return;
    const h = noise(i), rad = Math.round(wood ? 26 + h * 18 : 22 + h * 26);
    out.push(tileLat(gy / EXT), tileLon(gx / EXT), rad, Math.round(rad * (wood ? 3.1 : 2.4) * (0.85 + noise(i + 7) * 0.4)));
    const c = (rad * 0.8) / m; for (let b = Math.max(0, Math.ceil((i / N | 0) - c)); b <= Math.min(N - 1, (i / N | 0) + c); b++) for (let a = Math.max(0, Math.ceil((i % N) - c)); a <= Math.min(N - 1, (i % N) + c); a++) no[b * N + a] = 1;
  };
  for (const [x, y] of G.trees) plant(x, y, false);
  for (const l of G.rows) for (let i = 1; i < l.length; i++) { const L = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]), step = (80 / m) * K; for (let s = 0; s < L; s += step) plant(l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * s) / L, l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * s) / L, false); }
  const wood = new Uint8Array(N * N);
  for (const k of ['cover', 'wood'] as const) for (const w of G.woods) if (w.kind === k) fill(w.rings, k === 'wood' ? 2 : 1, wood);
  const step = Math.max(2, Math.round(62 / m));
  for (let y = 0; y < N; y += step) for (let x = 0; x < N; x += step) {
    const i = y * N + x, v = wood[i];
    if (v && out.length < 4 * 9000 && noise(i + 3) < (v === 2 ? 0.85 : 0.45)) plant(ox + (x + noise(i + 11) * step) * K, oy + (y + noise(i + 13) * step) * K, true);
  }
  return out;
}
/** Ground outlines (parking, lawns, pitches, water…) of one tile of the base map, which stops at z13. */
export function readBase(bx: number, by: number, buf: ArrayBuffer): Area[] {
  const L = layersOf(buf), k = 2, ox = bx * EXT * k, oy = by * EXT * k, out: Area[] = [];
  const add = (q: VectorTileFeature, id: unknown, kind: string) => {
    if (q.type !== 3) return;
    for (const r of classifyRings(q.loadGeometry())) r.slice(0, kind === 'water' ? r.length : 1).forEach((ring, i) => // water keeps its islands
      out.push({ kind: i ? 'island' : kind, id: String(id), pts: ring.slice(0, -1).map((g): XY => [ox + g.x * k, oy + g.y * k]) }));
  };
  each(L.land_use, (q, p) => {
    const s = String(p.subtype), c = String(p.class);
    if (['pitch', 'track', 'playground'].includes(c)) add(q, p.id, 'pitch');
    else if (s === 'residential') add(q, p.id, 'yard');
    else if (s === 'developed') add(q, p.id, 'commercial');
    else if (['managed', 'park', 'horticulture', 'golf', 'agriculture'].includes(s) || c === 'recreation_ground') add(q, p.id, 'grass');
  });
  each(L.land, (q, p) => { if (['forest', 'grass', 'shrub'].includes(String(p.subtype))) add(q, p.id, 'grass'); });
  each(L.water, (q, p) => { const t = J<Record<string, string>>(p.source_tags, {}); if (!p.is_intermittent && t.location !== 'roof') add(q, p.id, 'water'); });
  each(L.infrastructure, (q, p) => {
    if (['pier', 'quay', 'breakwater', 'dam', 'weir', 'groyne'].includes(String(p.class))) add(q, p.id, 'island');
    if (p.class !== 'parking') return;
    const how = J<Record<string, string>>(p.source_tags, {}).parking;
    if (!how || how === 'surface') add(q, p.id, 'parking');
  });
  return out;
}

export interface Dem { at(lat: number, lon: number): number } // metres above sea level
export interface Place {
  raw: RawWorld; heights: Float32Array;
  lots: { id: number; pts: number[] }[]; pitches: number[][]; areas: { kind: string; pts: number[] }[];
  walks: number[][]; railBridges: number[][];
}

/** The world round one tile: `roads` tiles for streets, the nearer `near` ones (`tx-ty`) for buildings. */
export function build(frame: Frame, tiles: Map<string, Tile>, near: Set<string>, base: Area[], dem: Dem, bounds: [number, number, number, number]): Place {
  const P = ([gx, gy]: XY): XY => { const q = toXY(frame, tileLat(gy / EXT), tileLon(gx / EXT)); return [q.x, q.y]; };
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const [X0, Y0, X1, Y1] = bounds;

  /* ---------------------------------------------------------------- ground */
  const CELL = 100, NX = Math.ceil((X1 - X0) / CELL) + 1, NY = Math.ceil((Y1 - Y0) / CELL) + 1, ground = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) ground[j * NX + i] = dem.at(frame.lat - (Y0 + j * CELL) / frame.ky, frame.lon + (X0 + i * CELL) / frame.kx) * 10;
  const hAt = (x: number, y: number) => {
    const fx = Math.max(0, Math.min(NX - 1.001, (x - X0) / CELL)), fy = Math.max(0, Math.min(NY - 1.001, (y - Y0) / CELL));
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, k = j * NX + i;
    return (ground[k] * (1 - tx) + ground[k + 1] * tx) * (1 - ty) + (ground[k + NX] * (1 - tx) + ground[k + NX + 1] * tx) * ty;
  };

  /* ---------------------------------------------------------------- roads */
  const conn = new Map<string, XY>(), segs = new Map<string, Seg>();
  for (const t of tiles.values()) {
    for (const [k, v] of t.conns) conn.set(k, v);
    for (const s of t.segs) { const have = segs.get(s.id); if (have) have.runs = [...have.runs, ...s.runs]; else segs.set(s.id, { ...s }); }
  }
  // a street junction is a connector where three or more road ends meet
  const arms = new Map<string, number>();
  for (const s of segs.values()) s.conns.forEach(([id, at]) => arms.set(id, (arms.get(id) ?? 0) + (at === 0 || at === 1 ? 1 : 2)));
  const nodes: number[] = [], nodeOf = new Map<string, number>(), names = [''], nameOf = new Map([['', 0]]);
  const node = (key: string, x: number, y: number) => { let n = nodeOf.get(key); if (n === undefined) { nodeOf.set(key, (n = nodes.length / 2)); nodes.push(r1(x), r1(y)); } return n; };
  interface E { a: number; b: number; cls: number; lf: number; lb: number; w: number; br: boolean; name: number; pts: XY[]; hs: number[]; cum: number[] }
  const edges: E[] = [];
  for (const s of segs.values()) {
    // join the tiles' pieces back into one line (or more, where it leaves the area and comes back)
    const runs = s.runs.map((r) => r.slice()), lines: XY[][] = [];
    while (runs.length) {
      const l = runs.shift()!;
      for (let found = true; found;) {
        found = false;
        for (let i = 0; i < runs.length; i++) {
          const r = runs[i], end = l[l.length - 1], near2 = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 4 && Math.abs(a[1] - b[1]) < 4;
          if (near2(end, r[0])) l.push(...r.slice(1)); else if (near2(r[r.length - 1], l[0])) l.unshift(...r.slice(0, -1)); else continue;
          runs.splice(i, 1); found = true; break;
        }
      }
      lines.push(l);
    }
    for (const line of lines) {
      const cum = [0];
      for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
      const L = cum[cum.length - 1];
      if (L < 2) continue;
      const at = (d: number): XY => {
        let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
        const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
        return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t];
      };
      // where its connectors sit along it, in order
      const spots: { id: string; at: number; d: number }[] = [];
      let from = 0;
      for (const [id, frac] of s.conns) {
        const c = conn.get(id);
        if (!c) continue;
        let best = 5, d = -1;
        if (frac === 1 && Math.hypot(c[0] - line[line.length - 1][0], c[1] - line[line.length - 1][1]) < 4) d = L;
        else for (let i = 1; i < line.length; i++) {
          if (cum[i] < from - 1) continue;
          const [ax, ay] = line[i - 1], vx = line[i][0] - ax, vy = line[i][1] - ay, l2 = vx * vx + vy * vy || 1;
          const t = Math.max(0, Math.min(1, ((c[0] - ax) * vx + (c[1] - ay) * vy) / l2)), e = Math.hypot(c[0] - ax - vx * t, c[1] - ay - vy * t);
          if (e < best - 0.3) { best = e; d = cum[i - 1] + Math.sqrt(l2) * t; }
        }
        if (d >= 0) { spots.push({ id, at: frac, d }); from = d; }
      }
      const cuts: { d: number; key: string }[] = [{ d: 0, key: `${s.id}<${Math.round(line[0][0])},${Math.round(line[0][1])}` }, { d: L, key: `${s.id}>${Math.round(line[line.length - 1][0])},${Math.round(line[line.length - 1][1])}` }];
      for (const p of spots) {
        if (p.d < 3) cuts[0].key = p.id; else if (p.d > L - 3) cuts[1].key = p.id;
        else if ((arms.get(p.id) ?? 0) > 2) cuts.push({ d: p.d, key: p.id });
      }
      // bridges and tunnels are given as shares of the whole street's length
      const a = spots[0], b = spots[spots.length - 1];
      const toD = (f: number) => (a && b && b.at > a.at ? a.d + ((f - a.at) / (b.at - a.at)) * (b.d - a.d) : f * L);
      const flags = s.flags.map((f) => ({ kind: f.kind, from: f.from === 0 ? -1 : toD(f.from), to: f.to === 1 ? L + 1 : toD(f.to) })).filter((f) => f.to > 0 && f.from < L);
      for (const f of flags) for (const d of [f.from, f.to]) if (d > 6 && d < L - 6 && !cuts.some((c) => Math.abs(c.d - d) < 6)) cuts.push({ d, key: `${s.id}@${Math.round(d)}` });
      cuts.sort((p, q) => p.d - q.d);
      let nm = nameOf.get(s.name); if (nm === undefined) { nameOf.set(s.name, (nm = names.length)); names.push(s.name); }
      const lanes = s.one ? ONE_WAY[s.cls] : TWO_WAY[s.cls], wd = lanes * LANE_W[s.cls] + SHOULDER[s.cls] * 2;
      for (let i = 0; i + 1 < cuts.length; i++) {
        const d0 = cuts[i].d, d1 = cuts[i + 1].d, mid = (d0 + d1) / 2;
        if (d1 - d0 < 1.5 || flags.some((f) => f.kind === 'tunnel' && f.from < mid && f.to > mid)) continue;
        const br = flags.some((f) => f.kind === 'bridge' && f.from < mid && f.to > mid);
        const part = (u: number, v: number, ka: string, kb: string) => {
          const gp: XY[] = [at(u)]; line.forEach((q, n) => { if (cum[n] > u + 0.5 && cum[n] < v - 0.5) gp.push(q); }); gp.push(at(v));
          let pts = gp.map(P);
          const A = node(ka, ...pts[0]), B = node(kb, ...pts[pts.length - 1]);
          pts[0] = [nodes[A * 2], nodes[A * 2 + 1]]; pts[pts.length - 1] = [nodes[B * 2], nodes[B * 2 + 1]];
          let [na, nb] = [A, B];
          if (s.one < 0) { pts = pts.reverse(); [na, nb] = [B, A]; }
          const dense: XY[] = [pts[0]]; // a point every ~12 m, so the height follows the ground
          for (let k = 1; k < pts.length; k++) {
            const [x0, y0] = pts[k - 1], [x1, y1] = pts[k], n = Math.max(1, Math.floor(Math.hypot(x1 - x0, y1 - y0) / 120));
            for (let m = 1; m <= n; m++) dense.push([x0 + ((x1 - x0) * m) / n, y0 + ((y1 - y0) * m) / n]);
          }
          const c = [0]; for (let k = 1; k < dense.length; k++) c.push(c[k - 1] + Math.hypot(dense[k][0] - dense[k - 1][0], dense[k][1] - dense[k - 1][1]));
          edges.push({ a: na, b: nb, cls: s.cls, lf: s.one ? lanes : lanes / 2, lb: s.one ? 0 : lanes / 2, w: wd, br, name: nm!, pts: dense, hs: [], cum: c });
        };
        if (cuts[i].key === cuts[i + 1].key) { const k = `${s.id}~${i}`; part(d0, mid, cuts[i].key, k); part(mid, d1, k, cuts[i + 1].key); } // a loop street
        else part(d0, d1, cuts[i].key, cuts[i + 1].key);
      }
    }
  }
  // heights: on the ground; bridges run between the places where their road meets it, with up to 7 m of rise
  const NN = nodes.length / 2, up = new Float32Array(NN).fill(Infinity), hN = new Float32Array(NN);
  for (const e of edges) if (!e.br) { up[e.a] = 0; up[e.b] = 0; }
  const decks = edges.filter((e) => e.br);
  for (let it = 0, moved = true; moved && it < 60; it++) { // how far along the bridge the ground is
    moved = false;
    for (const e of decks) { const l = e.cum[e.cum.length - 1]; if (up[e.a] + l < up[e.b] - 1) { up[e.b] = up[e.a] + l; moved = true; } if (up[e.b] + l < up[e.a] - 1) { up[e.a] = up[e.b] + l; moved = true; } }
  }
  for (let n = 0; n < NN; n++) hN[n] = hAt(nodes[n * 2], nodes[n * 2 + 1]);
  for (let it = 0; it < 40; it++) { // junctions up in the air: an even slope between the ground at either end
    const sum = new Float32Array(NN), wt = new Float32Array(NN);
    for (const e of decks) { const k = 1 / (e.cum[e.cum.length - 1] + 1); sum[e.a] += hN[e.b] * k; wt[e.a] += k; sum[e.b] += hN[e.a] * k; wt[e.b] += k; }
    for (let n = 0; n < NN; n++) if (up[n] > 0 && wt[n]) hN[n] = sum[n] / wt[n];
  }
  const rise = (d: number) => Math.min(70, d * 0.045);
  for (const e of edges) {
    const l = e.cum[e.cum.length - 1] || 1, ha = hN[e.a], hb = hN[e.b];
    if (e.br) { const ua = Math.min(up[e.a], 1e5), ub = Math.min(up[e.b], 1e5); e.hs = e.cum.map((c) => ha + ((hb - ha) * c) / l + rise(Math.min(ua + c, ub + l - c))); continue; }
    const raw = e.pts.map(([x, y]) => hAt(x, y));
    e.hs = raw.map((_, i) => { let s = 0, n = 0; for (let k = Math.max(0, i - 2); k <= Math.min(raw.length - 1, i + 2); k++) { s += raw[k]; n++; } return s / n; });
    e.hs[0] = ha; e.hs[e.hs.length - 1] = hb;
  }
  // the ground is flat across each road, and eases back to its own shape over 14 m
  const dist = new Float32Array(NX * NY).fill(1e9), roadH = new Float32Array(NX * NY);
  for (const e of edges) {
    if (e.br) continue;
    const core = e.w / 2 + 50;
    for (let k = 1; k < e.pts.length; k++) {
      const [px, py] = e.pts[k - 1], [qx, qy] = e.pts[k], vx = qx - px, vy = qy - py, l2 = vx * vx + vy * vy || 1e-9, m = core + 140;
      const i0 = Math.max(0, Math.ceil((Math.min(px, qx) - m - X0) / CELL)), i1 = Math.min(NX - 1, Math.floor((Math.max(px, qx) + m - X0) / CELL));
      const j0 = Math.max(0, Math.ceil((Math.min(py, qy) - m - Y0) / CELL)), j1 = Math.min(NY - 1, Math.floor((Math.max(py, qy) + m - Y0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = X0 + i * CELL, cy = Y0 + j * CELL, t = Math.max(0, Math.min(1, ((cx - px) * vx + (cy - py) * vy) / l2));
        const d = Math.hypot(cx - px - vx * t, cy - py - vy * t) - core, q = j * NX + i;
        if (d < dist[q]) { dist[q] = d; roadH[q] = e.hs[k - 1] + (e.hs[k] - e.hs[k - 1]) * t; }
      }
    }
  }
  const heights = new Float32Array(NX * NY);
  for (let q = 0; q < heights.length; q++) {
    const k = dist[q] > 1e8 ? 1 : Math.max(0, Math.min(1, dist[q] / 140));
    heights[q] = roadH[q] * (1 - k) + ground[q] * k;
  }

  /* ---------------------------------------------------------------- buildings */
  const houses = new Map<string, Tile['buildings']>();
  for (const [k, t] of tiles) if (near.has(k)) for (const b of t.buildings) {
    const l = houses.get(b.id);
    if (!l) houses.set(b.id, [b]); else if (!l[0].whole) { if (b.whole) houses.set(b.id, [b]); else l.push(b); } // one shape if any tile has all of it
  }
  const buildings: RawWorld['buildings'] = [];
  for (const l of houses.values()) for (const b of l) {
    let pts = b.pts.map(P), area = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) area += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    if (area < 0) pts = pts.reverse();
    const m2 = Math.abs(area) / 200;
    if (m2 < 12) continue;
    const kind = b.kind >= 0 ? b.kind : m2 < 60 ? 1 : m2 < 420 ? 0 : 5;
    buildings.push([kind, Math.round((b.h || [5.5, 3, 9, 8, 9, 6.5][kind]) * 10), pts.flatMap(([x, y]) => [Math.round(x), Math.round(y)])]);
  }

  /* ---------------------------------------------------------------- what the ground is */
  const flat = (pts: XY[]) => pts.flatMap((q) => { const [x, y] = P(q); return [Math.round(x), Math.round(y)]; });
  const areas = base.map((a) => ({ kind: a.kind, id: a.id, pts: flat(a.pts) }));
  const inside = (p: number[]) => { for (let i = 0; i < p.length; i += 2) if (p[i] > X0 && p[i] < X1 && p[i + 1] > Y0 && p[i + 1] < Y1) return true; return false; };
  const all = [...tiles.values()];
  return {
    raw: {
      attribution: 'Map data © OpenStreetMap contributors, Overture Maps Foundation. Elevation: AWS Terrain Tiles.',
      bounds, h: { nx: NX, ny: NY, x0: X0, y0: Y0, cell: CELL }, names, nodes,
      edges: edges.map((e) => [e.a, e.b, e.cls, e.lf, e.lb, e.w, e.br ? 1 : 0, e.name, e.pts.flatMap(([x, y], i) => [r1(x), r1(y), r1(e.hs[i])])]),
      buildings, water: areas.filter((a) => a.kind === 'water' && inside(a.pts)).map((a) => a.pts), islands: areas.filter((a) => a.kind === 'island' && inside(a.pts)).map((a) => a.pts),
      rails: all.flatMap((t) => t.rails.filter((r) => !r.up).map((r) => flat(r.pts))), trees: [],
    },
    heights, areas,
    lots: areas.filter((a) => a.kind === 'parking' && inside(a.pts)).map((a) => ({ id: hashId(a.id), pts: a.pts })),
    pitches: areas.filter((a) => a.kind === 'pitch' && inside(a.pts)).map((a) => a.pts),
    walks: all.flatMap((t) => t.walks.map(flat)),
    railBridges: all.flatMap((t) => t.rails.filter((r) => r.up).map((r) => flat(r.pts))),
  };
}
