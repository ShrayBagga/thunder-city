/**
 * Thunder City — the rebuilt near city. Inside a surveyed area (lidar + detailed map) Google's photo scan is
 * hidden and the game draws its own clean world instead: the lidar ground with crisp surfaces (roads, sidewalks,
 * lots, fields, courts, track, planters, real driveways from the aerial photo), painted markings and curbs,
 * every mapped building on its real outline with a roof fitted to the lidar (flat, hipped, gabled or stepped),
 * fences, lamps and bleachers. The photo scan still draws everything beyond it.
 *
 * 10 units = 1 m; sim (x, y) → three (x, z).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CITY } from './assets';
import { col, hash } from './parts3d';
import { fineHeightAt, inPoly, type Bld, type Feature, type Survey, type World } from './rocklin';

const G = 30; // ground mesh step (3 m; paint, curbs and buildings follow the mesh exactly)
const SP = 5; // surface map pixel (0.5 m)
const INSET = 40; // the rebuilt zone stops 4 m inside the survey
/** Buildings as the lidar map's half-metre columns (true) or as straight walls under the scanned roof with doors and windows (false, the owner's pick). */
const VOXEL_BUILDINGS = false;

/** Surface classes (later passes paint over earlier ones). */
const enum C { grass, road, lot, walk, drive, tartan, sand, mulch, field, court, water }

export interface NearImages {
  asphalt: HTMLImageElement; concrete: HTMLImageElement; grass: HTMLImageElement;
  plaster: HTMLImageElement; plasterN: HTMLImageElement; rough: HTMLImageElement;
}

/* ------------------------------------------------------------------ small geometry helpers */
function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
function polyArea(p: ArrayLike<number>) {
  let a = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
  return a / 2;
}
/** Polygon x,y pairs without a repeated closing point. */
function openRing(p: ArrayLike<number>): number[] {
  const a = Array.from(p);
  while (a.length >= 4 && a[0] === a[a.length - 2] && a[1] === a[a.length - 1]) a.length -= 2;
  return a;
}
/** Offset a polygon outward by d (negative = inward), mitred, mitres capped at 2.5 d. */
function offsetPoly(p: number[], d: number): number[] {
  const n = p.length / 2, ori = polyArea(p) > 0 ? 1 : -1, out: number[] = [];
  const nrm = (i: number) => {
    const j = (i + 1) % n, dx = p[j * 2] - p[i * 2], dy = p[j * 2 + 1] - p[i * 2 + 1], L = Math.hypot(dx, dy) || 1;
    return [(ori * dy) / L, (-ori * dx) / L];
  };
  for (let i = 0; i < n; i++) {
    const a = nrm((i + n - 1) % n), b = nrm(i);
    let mx = a[0] + b[0], my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = b[0]; my = b[1]; } else { mx /= ml; my /= ml; }
    const k = Math.min(2.5, 1 / Math.max(0.4, mx * b[0] + my * b[1]));
    out.push(p[i * 2] + mx * d * k, p[i * 2 + 1] + my * d * k);
  }
  return out;
}
/** Sutherland–Hodgman: polygon (x,y pairs) clipped to one side of an axis line. */
function clipSide(p: number[], axis: 0 | 1, val: number, sign: 1 | -1): number[] {
  const out: number[] = [], n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[j * 2], by = p[j * 2 + 1];
    const da = ((axis ? ay : ax) - val) * sign, db = ((axis ? by : bx) - val) * sign;
    if (da >= 0) out.push(ax, ay);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push(ax + (bx - ax) * t, ay + (by - ay) * t); }
  }
  return out;
}
function clipRect(p: number[], u0: number, u1: number, v0: number, v1: number) {
  let q = clipSide(p, 0, u0, 1);
  if (q.length >= 6) q = clipSide(q, 0, u1, -1);
  if (q.length >= 6) q = clipSide(q, 1, v0, 1);
  if (q.length >= 6) q = clipSide(q, 1, v1, -1);
  return q.length >= 6 ? q : null;
}
function triangulate(p: number[]): number[][] {
  const n = p.length / 2;
  if (n === 3) return [[0, 1, 2]];
  let pos = 0, neg = 0;
  for (let i = 0; i < n; i++) {
    const a = i, b = (i + 1) % n, c = (i + 2) % n;
    const cr = (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[b * 2 + 1]) - (p[b * 2 + 1] - p[a * 2 + 1]) * (p[c * 2] - p[b * 2]);
    if (cr > 1e-9) pos++; else if (cr < -1e-9) neg++;
  }
  if (!pos || !neg) { const t: number[][] = []; for (let i = 1; i < n - 1; i++) t.push([0, i, i + 1]); return t; } // convex: fan
  const v: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) v.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
  return THREE.ShapeUtils.triangulateShape(v, []);
}
const pct = (a: number[], q: number) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]; };

/** Plain triangle soup with per-vertex colour and uv; normals per face. */
class Soup {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = [];
  tri(a: number[], b: number[], cc: number[], ua: number[], ub: number[], uc: number[], color: THREE.Color, up = 0, sh: number[] = [1, 1, 1]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    if (up && ny * up < 0) { [b, cc] = [cc, b]; [ub, uc] = [uc, ub]; sh = [sh[0], sh[2], sh[1]]; nx = -nx; ny = -ny; nz = -nz; }
    const vs: [number[], number[], number][] = [[a, ua, sh[0]], [b, ub, sh[1]], [cc, uc, sh[2]]];
    for (const [q, u, k] of vs) { this.p.push(q[0], q[1], q[2]); this.n.push(nx, ny, nz); this.uv.push(u[0], u[1]); this.c.push(color.r * k, color.g * k, color.b * k); }
  }
  /** A triangle with its own colour at each corner (scanned roofs take the photo's colour per vertex). */
  triC(a: number[], b: number[], cc: number[], ua: number[], ub: number[], uc: number[], cols: THREE.Color[], up = 0) {
    const n0 = this.c.length;
    this.tri(a, b, cc, ua, ub, uc, cols[0], up);
    if (this.c.length === n0) return;
    // tri() may have swapped b and c to face up: the normal tells which order it stored
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = cc[0] - a[0], vz = cc[2] - a[2];
    const ny = uz * vx - ux * vz;
    const order = up && ny * up < 0 ? [cols[0], cols[2], cols[1]] : cols;
    for (let k = 0; k < 3; k++) { this.c[n0 + k * 3] = order[k].r; this.c[n0 + k * 3 + 1] = order[k].g; this.c[n0 + k * 3 + 2] = order[k].b; }
  }
  /** Quad a,b,c,d (counter-clockwise seen from the side `face` points to). */
  quad(a: number[], b: number[], cc: number[], d: number[], uv: number[], color: THREE.Color, face?: number[], sh: number[] = [1, 1, 1, 1]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (face && nx * face[0] + ny * face[1] + nz * face[2] < 0) {
      this.quad(a, d, cc, b, [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]], color, undefined, [sh[0], sh[3], sh[2], sh[1]]);
      return;
    }
    this.tri(a, b, cc, [uv[0], uv[1]], [uv[2], uv[3]], [uv[4], uv[5]], color, 0, [sh[0], sh[1], sh[2]]);
    this.tri(a, cc, d, [uv[0], uv[1]], [uv[4], uv[5]], [uv[6], uv[7]], color, 0, [sh[0], sh[2], sh[3]]);
  }
  build(): THREE.BufferGeometry | null {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function canvas(w: number, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c: HTMLCanvasElement | HTMLImageElement, srgb = true, wrapS: THREE.Wrapping = THREE.RepeatWrapping) {
  const t = new THREE.Texture(c);
  t.needsUpdate = true;
  t.wrapS = wrapS; t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------------ facade atlases */
type Style = 'house' | 'school' | 'shop' | 'ind';
const STYLE = {
  house: { bay: 32, floor: 30 },
  school: { bay: 36, floor: 38 },
  shop: { bay: 40, floor: 42 },
  ind: { bay: 50, floor: 60 },
} as const;
/** Atlas columns: one bay × one storey each. */
const enum Col { window, window2, plain, door, garage }
const NCOL = 5;
/**
 * One storey × five columns: [window, window (variant), plain wall, door, garage door]. Walls pick a column per
 * bay and storey, so windows are never cut by a corner. Three images: colour (plaster near white, tinted per
 * building by vertex colour), night lights, and surface (roughness in G, metalness in B: glass is smooth and
 * reflective, so windows mirror the real sky like glass does).
 */
interface HouseSoups { trim: Soup; glass: Soup; door: Soup; lamp: Soup }
type WallRole = 'garage' | 'front' | 'back' | 'side';
const TRIMS = ['#eeebe3', '#f2efe8', '#e6dfd0', '#ded6c6', '#5f5247', '#efece6'];
const DOORS = ['#6b4a35', '#3e4a55', '#7a2f2a', '#2f3a33', '#8a6a4a', '#4a3a30', '#e9e5dc'];
/**
 * A tract house's wall the way they're really laid out, as geometry (depth and shadow are what make it read):
 * the garage wall gets the sectional door where the driveway meets it (+ coach lights), the front the entry door
 * on a step with a porch light, the back a sliding glass door, the sides mostly blank (a small window, a
 * downspout); windows sit in a trim surround with a sill, glass set back and reflecting the sky, blinds inside;
 * two storeys get a trim band at the floor line. Wall frame: t along (dx, dy), z up, o out along (nx, ny).
 */
function houseOpenings(S: HouseSoups, w: { ax: number; ay: number; dx: number; dy: number; nx: number; ny: number; L: number }, role: WallRole,
  base: number, topAt: (t: number) => number, seed: number, drive: number, doorHere: boolean, wallC: THREE.Color) {
  // storeys are 3 m; a wall can be two storeys over part of its length (the scan's roof says where)
  const fh = 30;
  let topMax = -Infinity; for (let t = 0; t <= w.L; t += 4) topMax = Math.max(topMax, topAt(t));
  const floors = Math.max(1, Math.min(3, Math.floor((topMax - base + 4) / fh)));
  const clear = (t0: number, t1: number, z: number) => { for (let t = t0; t <= t1 + 0.01; t += Math.max(1, (t1 - t0) / 4)) if (topAt(Math.max(0, Math.min(w.L, t))) < z) return false; return true; };
  const P = (t: number, z: number, o: number) => [w.ax + w.dx * t + w.nx * o, z, w.ay + w.dy * t + w.ny * o];
  const out = [w.nx, 0, w.ny], up = [0, 1, 0], down = [0, -1, 0], left = [-w.dx, 0, -w.dy], right = [w.dx, 0, w.dy];
  const uv1 = [0, 0, 1, 0, 1, 1, 0, 1];
  const hsh = (k: number) => hash(seed + k * 7919);
  const trimC = col(TRIMS[Math.floor(hash(seed >>> 3) * TRIMS.length)]);
  const box = (s: Soup, t0: number, t1: number, z0: number, z1: number, o0: number, o1: number, c: THREE.Color) => {
    s.quad(P(t0, z0, o1), P(t1, z0, o1), P(t1, z1, o1), P(t0, z1, o1), uv1, c, out);
    s.quad(P(t0, z1, o0), P(t1, z1, o0), P(t1, z1, o1), P(t0, z1, o1), uv1, c, up);
    s.quad(P(t0, z0, o0), P(t1, z0, o0), P(t1, z0, o1), P(t0, z0, o1), uv1, c, down);
    s.quad(P(t0, z0, o0), P(t0, z1, o0), P(t0, z1, o1), P(t0, z0, o1), uv1, c, left);
    s.quad(P(t1, z0, o0), P(t1, z1, o0), P(t1, z1, o1), P(t1, z0, o1), uv1, c, right);
  };
  const frame = (t0: number, t1: number, z0: number, z1: number, fw: number, depth: number, sill: boolean) => {
    box(S.trim, t0 - fw, t1 + fw, z1, z1 + fw, 0, depth, trimC);
    box(S.trim, t0 - fw, t0, z0, z1, 0, depth, trimC);
    box(S.trim, t1, t1 + fw, z0, z1, 0, depth, trimC);
    if (sill) box(S.trim, t0 - fw - 0.8, t1 + fw + 0.8, z0 - fw - 0.4, z0, 0, depth + 0.8, trimC);
    else box(S.trim, t0 - fw, t1 + fw, z0 - fw, z0, 0, depth, trimC);
  };
  /** Glass pane: u picks one of the four interiors (blinds, half blinds, curtains, open). */
  const pane = (t0: number, t1: number, z0: number, z1: number, k: number) => {
    const v = Math.floor(hsh(k) * 4), u0 = v / 4 + 0.004, u1 = (v + 1) / 4 - 0.004;
    S.glass.quad(P(t0, z0, 0.3), P(t1, z0, 0.3), P(t1, z1, 0.3), P(t0, z1, 0.3), [u0, 0, u1, 0, u1, 1, u0, 1], WHITE3, out);
  };
  const windowAt = (tc: number, wd: number, z0: number, ht: number, k: number) => {
    const t0 = tc - wd / 2, t1 = tc + wd / 2;
    pane(t0, t1, z0, z0 + ht, k);
    frame(t0, t1, z0, z0 + ht, 1.1, 1.1, true);
    box(S.trim, tc - 0.35, tc + 0.35, z0, z0 + ht, 0.2, 0.75, trimC); // the slider's meeting rail
  };
  const doorAt = (t0: number, t1: number, z0: number, ht: number, garage: boolean, k: number) => {
    const uA = garage ? 0.004 : 0.504, uB = garage ? 0.496 : 0.996;
    const c = garage ? (hsh(k + 5) < 0.4 ? wallC.clone().lerp(WHITE3, 0.35) : trimC) : col(DOORS[Math.floor(hsh(k + 6) * DOORS.length)]);
    S.door.quad(P(t0, z0, 0.25), P(t1, z0, 0.25), P(t1, z0 + ht, 0.25), P(t0, z0 + ht, 0.25), [uA, 0, uB, 0, uB, 1, uA, 1], c, out);
    frame(t0, t1, z0, z0 + ht, garage ? 1.0 : 1.2, garage ? 0.9 : 1.2, false);
  };
  const lamp = (t: number, z: number) => {
    box(S.trim, t - 0.6, t + 0.6, z - 0.2, z + 1.8, 0, 0.6, col('#2b2b2b'));
    box(S.lamp, t - 0.45, t + 0.45, z, z + 1.5, 0.6, 1.4, WHITE3);
  };
  const fl = (f: number) => base + f * fh; // floor f's level
  // the openings, floor by floor, kept apart from each other and the corners
  const taken: [number, number, number][] = []; // [t0, t1, floor]
  const free = (t0: number, t1: number, f: number, zTop = base + f * fh + 22) => t0 >= 6 && t1 <= w.L - 6 && clear(t0 - 2, t1 + 2, zTop + 3) && taken.every(([a, b, ff]) => ff !== f || t1 < a - 5 || t0 > b + 5);
  const place = (wd: number, f: number, n: number, k: number, z0: number, ht: number) => {
    if (n <= 0) return;
    for (let q = 0; q < n; q++) {
      const want = (w.L * (q + 0.5)) / n + (hsh(k + q) - 0.5) * 4;
      let tc = NaN; // the nearest open spot to where it would go
      for (let d = 0; d <= w.L / 2 && Number.isNaN(tc); d += 2) for (const c of [want - d, want + d]) if (Number.isNaN(tc) && free(c - wd / 2, c + wd / 2, f)) tc = c;
      if (Number.isNaN(tc)) continue;
      taken.push([tc - wd / 2, tc + wd / 2, f]);
      windowAt(tc, wd, z0, ht, k + q);
    }
  };
  if (role === 'garage') {
    const gw = w.L >= 70 ? 49 : w.L >= 36 ? 27 : 0;
    if (gw) {
      const t0 = Number.isNaN(drive) ? (hsh(14) < 0.5 ? 6 : w.L - 6 - gw) : Math.max(6, Math.min(w.L - 6 - gw, drive - gw / 2));
      doorAt(t0, t0 + gw, base, 21, true, 1);
      taken.push([t0 - 4, t0 + gw + 4, 0]);
      lamp(t0 - 4, base + 15); lamp(t0 + gw + 4, base + 15);
      if (doorHere) { // the entry door shares this wall: beside the garage, on the wider side
        const room = [t0 - 6, w.L - 6 - (t0 + gw)];
        const tc = room[1] >= room[0] ? t0 + gw + Math.min(18, room[1] / 2) + 4 : t0 - Math.min(18, room[0] / 2) - 4;
        if (Math.max(...room) >= 16) {
          doorAt(tc - 4.5, tc + 4.5, base, 21, false, 2);
          box(S.trim, tc - 8, tc + 8, base - 2, base + 1.2, 0, 9, col('#b9b5ab')); // concrete step
          lamp(tc + 7, base + 15);
          taken.push([tc - 7, tc + 9, 0]);
        }
      }
    }
    place(15, 0, Math.floor((w.L - gw) / 45), 10, fl(0) + 9, 12);
  } else if (role === 'front') {
    const tc = w.L * (0.3 + hsh(3) * 0.4);
    if (w.L >= 20) {
      doorAt(tc - 4.5, tc + 4.5, base, 21, false, 2);
      box(S.trim, tc - 8, tc + 8, base - 2, base + 1.2, 0, 9, col('#b9b5ab'));
      lamp(tc + 7, base + 15);
      taken.push([tc - 7, tc + 9, 0]);
    }
    place(hsh(4) < 0.5 ? 18 : 24, 0, Math.max(1, Math.floor(w.L / 40)), 20, fl(0) + 7, 14);
  } else if (role === 'back') {
    if (w.L >= 40) { // sliding glass door onto the yard
      const tc = w.L * (0.35 + hsh(5) * 0.3), t0 = tc - 12, t1 = tc + 12;
      pane(t0, tc, base + 0.5, base + 21, 30); pane(tc, t1, base + 0.5, base + 21, 31);
      frame(t0, t1, base + 0.5, base + 21, 1.0, 1.0, false);
      box(S.trim, tc - 0.4, tc + 0.4, base + 0.5, base + 21, 0.2, 0.8, trimC);
      taken.push([t0, t1, 0]);
    }
    place(15, 0, Math.floor(w.L / 45), 40, fl(0) + 9, 12);
  } else if (w.L >= 25 && hsh(8) < 0.35) {
    place(9, 0, 1, 50, fl(0) + 13, 9); // a small bathroom / laundry window
  }
  for (let f = 1; f < floors; f++) { // upper floors: bedrooms over the front and back, a small window or none on the sides
    if (role === 'side') { if (w.L >= 25 && hsh(9 + f) < 0.55) place(hsh(11) < 0.5 ? 9 : 15, f, 1, 60 + f * 10, fl(f) + 10, 11); }
    else place(15, f, Math.max(1, Math.floor(w.L / 38)), 70 + f * 10, fl(f) + 9, 12);
    // the trim band at the floor line, wherever the wall reaches that high
    let r0 = -1;
    for (let t = 0; t <= w.L + 2; t += 2) {
      const ok = t <= w.L && topAt(t) > fl(f) + 3;
      if (ok && r0 < 0) r0 = t;
      if (!ok && r0 >= 0) { box(S.trim, r0 === 0 ? -0.9 : r0, t >= w.L ? w.L + 0.9 : t - 2, fl(f) - 1.2, fl(f) + 1.3, 0, 0.9, trimC); r0 = -1; }
    }
  }
  if (role === 'side' && hsh(12) < 0.7) { // a downspout near one corner
    const t = hsh(13) < 0.5 ? 2.5 : w.L - 2.5;
    box(S.trim, t - 0.35, t + 0.35, base - 1, topAt(t), 0.2, 0.9, trimC);
  }
}
const WHITE3 = new THREE.Color(1, 1, 1);
/** Window glass: four interiors (blinds down, blinds half, curtains, open) behind a reflection of sky and street. */
function houseGlass() {
  const W = 512, H = 128, map = canvas(W, H), lit = canvas(W, H);
  const g = map.getContext('2d')!, l = lit.getContext('2d')!;
  l.fillStyle = '#000'; l.fillRect(0, 0, W, H);
  for (let v = 0; v < 4; v++) {
    const X = v * 128;
    const gr = g.createLinearGradient(0, 0, 0, H); // what it reflects: sky above, the street's trees and houses below
    gr.addColorStop(0, '#8ea2b4'); gr.addColorStop(0.45, '#6d7f8d'); gr.addColorStop(0.62, '#3b4740'); gr.addColorStop(1, '#2b3034');
    g.fillStyle = gr; g.fillRect(X, 0, 128, H);
    g.fillStyle = 'rgba(40,52,38,0.55)';
    for (let k = 0; k < 6; k++) { g.beginPath(); g.ellipse(X + 10 + k * 22, 60 + (k % 2) * 6, 16, 12, 0, 0, 6.283); g.fill(); }
    if (v === 0 || v === 1) { // blinds: pale slats, down to a different height
      const to = v === 0 ? H : H * 0.55;
      for (let y = 0; y < to; y += 5) { g.fillStyle = 'rgba(226,220,206,0.72)'; g.fillRect(X, y, 128, 3.2); }
      l.fillStyle = '#7a6040'; l.fillRect(X, 0, 128, to);
    } else if (v === 2) { // curtains drawn to the sides
      g.fillStyle = 'rgba(214,200,172,0.85)'; g.fillRect(X, 0, 30, H); g.fillRect(X + 98, 0, 30, H);
      l.fillStyle = '#ffcf8a'; l.fillRect(X + 30, 0, 68, H); l.fillStyle = '#8a6a40'; l.fillRect(X, 0, 30, H); l.fillRect(X + 98, 0, 30, H);
    } else { l.fillStyle = '#ffd59a'; l.fillRect(X, 0, 128, H); }
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.beginPath(); g.moveTo(X + 20, 0); g.lineTo(X + 60, 0); g.lineTo(X + 20, H); g.lineTo(X - 20, H); g.fill(); // a streak of reflected light
  }
  return { map, lit };
}
/** Doors: a sectional garage door (left half) and a six-panel entry door (right half), white to take a tint. */
function houseDoors(): HTMLCanvasElement {
  const c = canvas(512, 256), g = c.getContext('2d')!;
  g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, 512, 256);
  const panel = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(x, y, w, 2); g.fillRect(x, y, 2, h);
    g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(x, y + h - 2, w, 2); g.fillRect(x + w - 2, y, 2, h);
    g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(x + 6, y + 6, w - 12, h - 12);
  };
  for (let r = 0; r < 4; r++) { // garage: four sections, eight raised panels each
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, r * 64, 256, 3);
    for (let k = 0; k < 8; k++) panel(4 + k * 31.5, r * 64 + 10, 26, 46);
  }
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 252, 256, 4);
  const X = 256; // entry door: six panels and a brass handle
  for (let r = 0; r < 3; r++) for (let k = 0; k < 2; k++) panel(X + 40 + k * 92, 18 + r * 78, 84, r === 0 ? 50 : 66);
  g.fillStyle = '#c9a85a'; g.fillRect(X + 222, 132, 10, 16);
  g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(X, 0, 4, 256); g.fillRect(X + 252, 0, 4, 256);
  return c;
}

function facadeAtlas(style: Style, plaster: HTMLImageElement) {
  const Q = 256, W = Q * NCOL, H = 256;
  const map = canvas(W, H), lit = canvas(W, H), rm = canvas(W, H);
  const g = map.getContext('2d')!, l = lit.getContext('2d')!, m = rm.getContext('2d')!;
  for (let x = 0; x < W; x += Q) g.drawImage(plaster, 0, 0, plaster.width, plaster.width, x, 0, Q, Q);
  g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 0, W, H); // light base: the vertex colour sets the paint
  l.fillStyle = '#000'; l.fillRect(0, 0, W, H);
  m.fillStyle = 'rgb(0,235,0)'; m.fillRect(0, 0, W, H); // plaster: rough, not metal
  let r = style.length * 131;
  const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  /** A painted rectangle on all three images. */
  const rect = (x: number, y: number, w: number, h: number, color: string, rough: number, metal = 0) => {
    g.fillStyle = color; g.fillRect(x, y, w, h);
    m.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`; m.fillRect(x, y, w, h);
  };
  const glass = (x: number, y: number, w: number, h: number, frame: string, mull: number, sill = true) => {
    if (sill) { rect(x - 10, y + h + 6, w + 20, 7, '#e9e6df', 0.6); g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x - 8, y + h + 13, w + 16, 4); }
    rect(x - 7, y - 7, w + 14, h + 14, frame, 0.45);
    const gr = g.createLinearGradient(x, y, x, y + h);
    gr.addColorStop(0, '#56677a'); gr.addColorStop(1, '#25303b');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    m.fillStyle = 'rgb(0,18,150)'; m.fillRect(x, y, w, h); // glass: mirror-smooth, partly metallic
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, y, w, 5); g.fillRect(x, y, 4, h); // the frame's shadow on the glass
    for (let k = 1; k < mull; k++) rect(x + (w * k) / mull - 2.5, y, 5, h, frame, 0.45);
    if (rnd() < 0.55) { l.fillStyle = rnd() < 0.6 ? '#ffd9a0' : '#fff4dc'; l.fillRect(x + 4, y + 4, w - 8, h - 8); }
  };
  const ftop = (fr: number) => H - H * fr; // canvas y of a height fraction of the storey
  for (let col = 0; col < NCOL; col++) {
    const X = col * Q;
    if (col === Col.plain) continue;
    if (col === Col.garage) { // sectional garage door (houses); others reuse it as a service / roll-up door
      const dw = style === 'house' ? Q * 0.84 : Q * 0.7, x = X + (Q - dw) / 2, dh = H * 0.76;
      rect(x - 6, ftop(0.78), dw + 12, H * 0.78, '#e2dfd7', 0.5);
      rect(x, ftop(0.76), dw, dh, style === 'house' ? '#efece5' : '#9aa0a6', 0.55, style === 'house' ? 0 : 0.4);
      for (let k = 1; k < 4; k++) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, ftop(0.76) + (dh * k) / 4 - 2, dw, 4); }
      if (style === 'house') for (let k = 1; k < 4; k++) { g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x + (dw * k) / 4 - 1, ftop(0.76), 2, dh); }
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, ftop(0.76), dw, 6);
      continue;
    }
    if (style === 'house') {
      if (col === Col.door) { // front door with a small porch light
        l.fillStyle = '#ffd9a0'; l.fillRect(X + Q / 2 + 52, ftop(0.8), 12, 14);
        rect(X + Q / 2 - 44, ftop(0.76), 88, H * 0.76, '#efece6', 0.5);
        rect(X + Q / 2 - 34, ftop(0.72), 68, H * 0.72, ['#6b4a35', '#3e4a55', '#7a2f2a', '#2f3a33'][Math.floor(rnd() * 4)], 0.4);
        rect(X + Q / 2 + 18, ftop(0.4), 7, 7, '#c9b27a', 0.3, 0.9);
        rect(X + Q / 2 + 54, ftop(0.8), 10, 16, '#2a2a2a', 0.5, 0.5);
        continue;
      }
      const w = col === Col.window ? Q * 0.5 : Q * 0.32;
      glass(X + (Q - w) / 2, ftop(0.75), w, H * 0.43, '#f3f1ec', 2);
    } else if (style === 'school') {
      if (col === Col.door) {
        rect(X + 40, ftop(0.82), Q - 80, H * 0.82, '#5d636a', 0.4, 0.5);
        glass(X + 54, ftop(0.74), Q / 2 - 62, H * 0.34, '#5d636a', 1, false); glass(X + Q / 2 + 8, ftop(0.74), Q / 2 - 62, H * 0.34, '#5d636a', 1, false);
        continue;
      }
      glass(X + 20, ftop(col === Col.window ? 0.78 : 0.82), Q - 40, H * (col === Col.window ? 0.42 : 0.3), '#d8d6cf', col === Col.window ? 3 : 4);
    } else if (style === 'shop') {
      if (col === Col.door) { glass(X + 30, ftop(0.86), Q - 60, H * 0.84, '#30343a', 2, false); continue; }
      glass(X + 14, ftop(col === Col.window ? 0.86 : 0.8), Q - 28, H * (col === Col.window ? 0.7 : 0.4), '#30343a', col === Col.window ? 2 : 3, false);
    } else { // industrial: ribbed panels, small high windows, roll-up door
      for (let x = X; x < X + Q; x += 16) { g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(x, 0, 5, H); }
      if (col === Col.door) {
        rect(X + 24, ftop(0.7), Q - 48, H * 0.7, '#8b9096', 0.5, 0.5);
        for (let y = ftop(0.7); y < H; y += 14) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(X + 24, y, Q - 48, 3); }
        continue;
      }
      if (col === Col.window) glass(X + 40, ftop(0.86), Q - 80, H * 0.16, '#6d737a', 3, false);
    }
  }
  return { map, lit, rm };
}
function shingles(): HTMLCanvasElement {
  const c = canvas(256), g = c.getContext('2d')!;
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, 256, 256);
  let r = 99; const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < 256; y += 16) {
    const off = (y / 16) % 2 ? 11 : 0;
    for (let x = -22; x < 256; x += 22) {
      const v = 170 + Math.floor(rnd() * 70);
      g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x + off, y, 21, 15);
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + off, y + 13, 22, 3);
    }
  }
  return c;
}
function chainLink(): HTMLCanvasElement {
  const c = canvas(64), g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(190,195,200,0.9)'; g.lineWidth = 2.2;
  for (let k = -64; k <= 64; k += 16) {
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 64, 64); g.stroke();
    g.beginPath(); g.moveTo(k + 64, 0); g.lineTo(k, 64); g.stroke();
  }
  return c;
}

/* ------------------------------------------------------------------ the near city */
export class NearCity {
  readonly group = new THREE.Group();
  /** OSM building ids drawn here (the photo scan's copies are hidden). */
  readonly ids = new Set<number>();
  /** Shared by the photo tiles' shader (hide) and our ground (show): 1 = rebuilt. */
  readonly maskTex: THREE.DataTexture;
  /** Mask extent in world units: x0, y0 (sim y), width, height. */
  readonly rect: THREE.Vector4;
  /** Meshes the camera should not pass through. */
  readonly solids: THREE.Object3D[] = [];
  readonly stats = { flat: 0, pitched: 0, gable: 0, stepped: 0, guess: 0, curbs: 0, marks: 0, drive: 0, props: 0, fences: 0, lights: 0, shrubs: 0, scanned: 0, vegPts: 0, trunks: 0, garages: 0, houses: 0, voxTris: 0 };
  /** Trees and hedges are drawn from the lidar's own points here (the renderer leaves its stand-in trees out). */
  vegOn = false;
  /** The scanned roof surface, 0.5 m cells (game units, photo frame; 0 = no roof). */
  private roofG: Int16Array | null = null;
  private vegPts: THREE.Points[] = [];
  private vegMat: THREE.PointsMaterial | null = null;
  private vegU = { vegNaip: { value: null as THREE.Texture | null }, vegRect: { value: new THREE.Vector4() }, vegLight: { value: 1 } };
  /** The lidar's shrubs inside the area, flat [x, y, height]… (game units); the renderer plants them with the trees. */
  shrubs: number[] = [];
  /** Street lights (x, y, ground, arm direction), for their pools of light at night. */
  readonly lamps: { x: number; y: number; h: number; a: number }[] = [];
  /** Its lamp posts and masts, as thick as they're drawn. */
  readonly poles: { x: number; y: number; r: number; h: number }[] = [];
  private mask: Uint8Array;
  private msum: Int32Array;
  private mnx: number; private mny: number;
  private gh: Float32Array; private gnx: number; private gny: number;
  private wallMats: THREE.MeshStandardMaterial[] = [];
  private x0: number; private y0: number; private x1: number; private y1: number;

  private constructor(private w: World, private S: Survey) {
    this.x0 = S.x0; this.y0 = S.y0; this.x1 = S.x0 + S.nx * S.cell; this.y1 = S.y0 + S.ny * S.cell;
    this.rect = new THREE.Vector4(this.x0, this.y0, this.x1 - this.x0, this.y1 - this.y0);
    this.mnx = S.nx; this.mny = S.ny;
    this.mask = new Uint8Array(S.nx * S.ny);
    this.msum = new Int32Array((S.nx + 1) * (S.ny + 1));
    this.maskTex = new THREE.DataTexture(this.mask, S.nx, S.ny, THREE.RedFormat, THREE.UnsignedByteType);
    this.gnx = Math.floor((this.x1 - this.x0) / G) + 1; this.gny = Math.floor((this.y1 - this.y0) / G) + 1;
    this.gh = new Float32Array(this.gnx * this.gny);
    this.group.name = 'near-city';
  }

  /** Build the rebuilt area for the first survey (null if there is none). */
  static async create(w: World, img: NearImages): Promise<NearCity | null> {
    const S = w.surveys[0];
    if (!S || !S.features?.length) return null;
    const nc = new NearCity(w, S);
    await nc.build(img);
    return nc;
  }

  /* ---------------------------------------------------------------- queries */
  /** Inside the rebuilt area (our ground and buildings show here, the scan doesn't). */
  inside(x: number, y: number): boolean {
    const i = Math.floor((x - this.x0) / this.S.cell), j = Math.floor((y - this.y0) / this.S.cell);
    if (i < 0 || j < 0 || i >= this.mnx || j >= this.mny) return false;
    return this.mask[j * this.mnx + i] > 127;
  }
  /** True when the whole box is rebuilt (a photo tile there can be skipped entirely). */
  covers(x0: number, x1: number, y0: number, y1: number): boolean {
    const c = this.S.cell;
    const i0 = Math.floor((x0 - this.x0) / c), i1 = Math.floor((x1 - this.x0) / c), j0 = Math.floor((y0 - this.y0) / c), j1 = Math.floor((y1 - this.y0) / c);
    if (i0 < 0 || j0 < 0 || i1 >= this.mnx || j1 >= this.mny) return false;
    const W = this.mnx + 1, s = this.msum;
    const n = s[(j1 + 1) * W + i1 + 1] - s[j0 * W + i1 + 1] - s[(j1 + 1) * W + i0] + s[j0 * W + i0];
    return n === (i1 - i0 + 1) * (j1 - j0 + 1);
  }
  /** Height of our ground mesh (exactly what's drawn), game units. */
  groundAt(x: number, y: number): number {
    const fx = Math.max(0, Math.min(this.gnx - 1.0001, (x - this.x0) / G)), fy = Math.max(0, Math.min(this.gny - 1.0001, (y - this.y0) / G));
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j, n = this.gnx, H = this.gh;
    const a = H[j * n + i], b = H[j * n + i + 1], c = H[(j + 1) * n + i], d = H[(j + 1) * n + i + 1];
    return tx + ty <= 1 ? a + (b - a) * tx + (c - a) * ty : d + (c - d) * (1 - tx) + (b - d) * (1 - ty);
  }
  /** Night: lit windows (0..1). */
  /** Low quality (slow devices): half the leaf points, each a little bigger. */
  setLowQuality(low: boolean) {
    for (const p of this.vegPts) p.geometry.setDrawRange(0, low ? Math.ceil(p.geometry.attributes.position.count / 2) : Infinity);
    if (this.vegMat) this.vegMat.size = low ? 13 : 10;
  }
  setNight(e: number) { for (const m of this.wallMats) m.emissiveIntensity = e * 0.8; this.vegU.vegLight.value = 1 - 0.82 * e; }

  dispose() {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => { for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose(); x.dispose(); });
    });
    this.maskTex.dispose();
  }

  /* ---------------------------------------------------------------- build */
  private async build(img: NearImages) {
    const { w, S } = this;
    const F = S.features;
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    // 1. which buildings we draw, and the mask
    const zx0 = this.x0 + INSET, zx1 = this.x1 - INSET, zy0 = this.y0 + INSET, zy1 = this.y1 - INSET;
    const ours: Bld[] = [], theirs: Bld[] = [];
    for (const b of w.buildings) {
      if (b.maxx < zx0 || b.minx > zx1 || b.maxy < zy0 || b.miny > zy1) continue;
      if (b.minx > this.x0 + 20 && b.maxx < this.x1 - 20 && b.miny > this.y0 + 20 && b.maxy < this.y1 - 20) { ours.push(b); this.ids.add(b.id); }
      else theirs.push(b);
    }
    {
      const cv = new OffscreenCanvas(S.nx, S.ny), g = cv.getContext('2d', { willReadFrequently: true })!;
      const P = (x: number, y: number): [number, number] => [(x - this.x0) / S.cell, (y - this.y0) / S.cell];
      const path = (p: ArrayLike<number>) => { g.beginPath(); for (let i = 0; i < p.length; i += 2) { const [x, y] = P(p[i], p[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); };
      g.fillStyle = '#fff';
      g.fillRect((zx0 - this.x0) / S.cell, (zy0 - this.y0) / S.cell, (zx1 - zx0) / S.cell, (zy1 - zy0) / S.cell);
      g.lineWidth = 3; g.lineJoin = 'round';
      g.fillStyle = g.strokeStyle = '#fff';
      for (const b of ours) { path(b.pts); g.fill(); g.stroke(); }
      g.fillStyle = g.strokeStyle = '#000';
      for (const b of theirs) { path(b.pts); g.fill(); g.stroke(); }
      const d = g.getImageData(0, 0, S.nx, S.ny).data;
      for (let q = 0; q < this.mask.length; q++) this.mask[q] = d[q * 4] >= 128 && d[q * 4 + 3] >= 128 ? 255 : 0;
      const W = S.nx + 1;
      for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
        this.msum[(j + 1) * W + i + 1] = (this.mask[j * S.nx + i] ? 1 : 0) + this.msum[j * W + i + 1] + this.msum[(j + 1) * W + i] - this.msum[j * W + i];
      }
      this.maskTex.magFilter = THREE.LinearFilter; this.maskTex.minFilter = THREE.LinearFilter; this.maskTex.unpackAlignment = 1; // odd row width
      this.maskTex.needsUpdate = true;
    }
    // 2. ground heights (lidar, the same function the photo clean-up flattens the scan's ground to)
    for (let j = 0; j < this.gny; j++) for (let i = 0; i < this.gnx; i++) this.gh[j * this.gnx + i] = fineHeightAt(w, this.x0 + i * G, this.y0 + j * G);
    await tick();
    // 3. aerial photo (NAIP, public domain) under the area, 1 m: grass tint, driveways, roof colours
    const scanP = this.loadScan().catch((err) => { console.warn('near city: scan unavailable', err); return null; });
    const naip = await this.loadAerial().catch((err) => { console.warn('near city: aerial unavailable', err); return null; });
    const scan = await scanP;
    this.roofG = scan?.roof ?? null;
    await tick();
    // 4. surface classes at 0.5 m from the map's outlines
    const surf = this.surfaces(F, naip);
    await tick();
    this.buildGround(img, surf, naip, ours);
    await tick();
    this.buildMarkings(F, surf);
    await tick();
    this.buildBuildings(ours, img, naip, surf);
    await tick();
    if (VOXEL_BUILDINGS) this.buildVoxels(img, naip);
    await tick();
    this.buildExtras(F);
    if (scan?.veg && naip) { this.buildVeg(scan.veg, naip.canvas); await tick(); }
    this.buildDetail(F);
    await tick();
    await this.buildProps(F, surf).catch((err) => console.warn('near city: props unavailable', err));
  }

  /** Real scanned props (Poly Haven, CC0): hydrants along the streets, picnic tables and bins where the map has them. */
  private async buildProps(F: Feature[], surf: { cls: Uint8Array; SW: number; SH: number }) {
    const spots: Record<string, [number, number, number][]> = { hydrant: [], picnic: [], trashcan: [] };
    // hydrants: every ~110 m along streets, just behind the curb, alternating sides, never on a driveway or path
    for (const f of F) {
      if (f.k !== 'road_paved' || f.c.length < 4 || +f.t.cls === 6) continue;
      let side = hash(f.c[0] * 7 + f.c[1]) < 0.5 ? 1 : -1;
      const pts = along(f.c, 1100, 400);
      for (let i = 0; i < pts.length / 4; i++) {
        const off = side > 0 ? +f.t.hl + 6 : -(+f.t.hr + 6);
        const x = pts[i * 4] + pts[i * 4 + 2] * off, y = pts[i * 4 + 1] + pts[i * 4 + 3] * off;
        side = -side;
        const k = this.classAt(surf, x, y);
        if (!this.inside(x, y) || k === C.road || k === C.lot || k === C.drive || k === C.water) continue;
        if (spots.hydrant.some(([hx, hy]) => (hx - x) ** 2 + (hy - y) ** 2 < 150 * 150)) continue; // roads meet: one hydrant
        spots.hydrant.push([x, y, hash(i * 13 + f.c[0]) * 6.283]);
      }
    }
    for (const f of F) {
      if (f.g !== 'pt' || !this.inside(f.c[0], f.c[1])) continue;
      if (f.k === 'picnic') { spots.picnic.push([f.c[0], f.c[1], hash(f.c[0]) * 6.283]); spots.trashcan.push([f.c[0] + 25, f.c[1] + 10, 0]); }
      if (f.k === 'bin') spots.trashcan.push([f.c[0], f.c[1], hash(f.c[1]) * 6.283]);
    }
    const loader = new GLTFLoader();
    await Promise.all(Object.entries(spots).map(async ([name, list]) => {
      if (!list.length) return;
      const g = await loader.loadAsync(`${CITY}props/${name}.glb`);
      g.scene.updateMatrixWorld(true);
      const parts: THREE.Mesh[] = [];
      g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(10, 10, 10), up = new THREE.Vector3(0, 1, 0);
      for (const part of parts) {
        const geo = part.geometry.clone().applyMatrix4(part.matrixWorld);
        const im = new THREE.InstancedMesh(geo, part.material, list.length);
        list.forEach(([x, y, a], i) => im.setMatrixAt(i, m4.compose(new THREE.Vector3(x, this.groundAt(x, y), y), q.setFromAxisAngle(up, a), sc)));
        im.castShadow = true; im.receiveShadow = true;
        this.group.add(im);
      }
    }));
    this.stats.props = spots.hydrant.length + spots.picnic.length + spots.trashcan.length;
  }

  /** The lidar's own shapes (scripts/rocklin/lidar_scan.py): the scanned roof surface and the vegetation's points. */
  private async loadScan(): Promise<{ roof: Int16Array | null; veg: ArrayBuffer | null }> {
    const gz = async (f: string) => { // gzipped on the server; some servers already unpack .gz, so check the magic bytes
      const r = await fetch(`${CITY}surface/${f}.gz`);
      if (!r.ok) throw new Error(f + ' ' + r.status);
      const buf = await r.arrayBuffer(), b = new Uint8Array(buf, 0, 2);
      if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
      return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    };
    const S = this.S, [r, v] = await Promise.all([gz(`${S.name}-roof2.bin`).catch(() => null), gz(`${S.name}-veg.bin`).catch(() => null)]);
    let roof: Int16Array | null = null;
    const W = S.nx * 2, H = S.ny * 2;
    if (r && r.byteLength === W * H * 2) {
      roof = new Int16Array(r);
      for (let j = 0; j < H; j++) { let acc = 0; for (let i = 0; i < W; i++) { acc += roof[j * W + i]; roof[j * W + i] = acc; } } // rows are delta-coded
    }
    return { roof, veg: v };
  }

  /** Scanned roof height at a point (game units), NaN where the scan has no roof within ~1.5 m. */
  private scanAt(x: number, y: number): number {
    const G2 = this.roofG;
    if (!G2) return NaN;
    const W = this.S.nx * 2, H = this.S.ny * 2, rs = this.S.cell / 2;
    const fx = (x - this.x0) / rs - 0.5, fy = (y - this.y0) / rs - 0.5, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    let s = 0, w = 0;
    for (let k = 0; k < 4; k++) {
      const ii = i + (k & 1), jj = j + (k >> 1);
      if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
      const v = G2[jj * W + ii], wt = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty);
      if (v > 0) { s += v * wt; w += wt; }
    }
    if (w > 0.3) return s / w;
    const ci = Math.round(fx), cj = Math.round(fy);
    for (let rr = 1; rr <= 3; rr++) { // the nearest roof cells in growing rings
      let s2 = 0, n2 = 0;
      for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== rr) continue;
        const ii = ci + di, jj = cj + dj;
        if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue;
        const v = G2[jj * W + ii];
        if (v > 0) { s2 += v; n2++; }
      }
      if (n2) return s2 / n2;
    }
    return NaN;
  }

  /**
   * Trees, hedges and shrubs as the lidar saw them: every leafy return (thinned to one per 25 cm) is a small
   * sprite of leaves, coloured by the aerial photo above it and darker deeper in the crown; trunks stand under
   * the measured tree tops. Real crown shapes, gaps and all.
   */
  private buildVeg(buf: ArrayBuffer, naipCanvas: HTMLCanvasElement) {
    const S = this.S, n = new Uint32Array(buf, 0, 1)[0];
    if (!n || buf.byteLength < 4 + n * 8) return;
    const X = new Int16Array(buf, 4, n), Y = new Int16Array(buf, 4 + n * 2, n), Z = new Int16Array(buf, 4 + n * 4, n);
    const DEP = new Uint8Array(buf, 4 + n * 6, n), KIND = new Uint8Array(buf, 4 + n * 7, n);
    // 128 m chunks, so the ones behind the camera are skipped
    const CHK = 1280, cnx = Math.ceil((S.nx * S.cell) / CHK);
    const buckets = new Map<number, number[]>();
    for (let k = 0; k < n; k++) {
      const x = X[k] + S.x0, y = Y[k] + S.y0;
      if (!this.inside(x, y)) continue;
      const key = Math.floor(Y[k] / CHK) * cnx + Math.floor(X[k] / CHK);
      let b = buckets.get(key); if (!b) buckets.set(key, (b = [])); b.push(k);
    }
    const leaf = canvas(64), g = leaf.getContext('2d')!;
    let r = 11; const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let k = 0; k < 30; k++) { // a clump of leaves filling most of the sprite; red channel = light on each leaf
      const a = rnd() * 6.283, d = Math.sqrt(rnd()) * 22, x = 32 + Math.cos(a) * d, y = 32 + Math.sin(a) * d, sh = 120 + Math.floor(rnd() * 135);
      g.fillStyle = `rgb(${sh},${sh},${sh})`; g.beginPath(); g.ellipse(x, y, 6 + rnd() * 5, 3 + rnd() * 3, rnd() * 3.14, 0, 6.283); g.fill();
    }
    const leafT = tex(leaf, false, THREE.ClampToEdgeWrapping); leafT.wrapT = THREE.ClampToEdgeWrapping;
    leafT.generateMipmaps = false; leafT.minFilter = THREE.LinearFilter; // mipmaps would average the cut-out away at a distance
    const naipT = tex(naipCanvas, true, THREE.ClampToEdgeWrapping);
    naipT.wrapT = THREE.ClampToEdgeWrapping; naipT.flipY = false; naipT.minFilter = THREE.LinearFilter; naipT.generateMipmaps = false;
    this.vegU.vegNaip.value = naipT;
    this.vegU.vegRect.value.set(S.x0, S.y0, S.nx * S.cell, S.ny * S.cell);
    const mat = new THREE.PointsMaterial({ size: 10, sizeAttenuation: true, map: leafT, alphaTest: 0.5, color: 0xffffff });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.vegU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aDK;
uniform sampler2D vegNaip; uniform vec4 vegRect; uniform float vegLight;
varying vec3 vVeg; varying float vRot;`)
        .replace('#include <color_vertex>', `#include <color_vertex>
float vKind = step(1.5, aDK), vDep = aDK - vKind * 2.0;
vec3 ph = texture2D(vegNaip, (position.xz - vegRect.xy) / vegRect.zw).rgb;
vec3 leafC = vKind > 0.5 ? vec3(0.085, 0.15, 0.05) : vec3(0.065, 0.12, 0.04);
float pl = dot(ph, vec3(0.3, 0.59, 0.11));
vec3 hue = mix(vec3(1.0), clamp(ph / max(pl, 0.01), vec3(0.7), vec3(1.4)), 0.35);
vec3 vc = leafC * hue * clamp(pl / 0.07, 0.65, 1.5); // leaf green, a little of the photo's hue and light (a road under thin crowns can't bleach it)
vVeg = vc * (0.5 + 0.85 * vDep) * vegLight; // inner and lower leaves sit in the crown's own shade
vRot = fract(sin(dot(position.xz, vec2(12.9898, 78.233)) + position.y * 0.37) * 43758.5453) * 6.2831;`)
        .replace('gl_PointSize = size;', 'gl_PointSize = size * (step(1.5, aDK) > 0.5 ? 0.7 : 1.0);')
        .replace('#include <logdepthbuf_vertex>', 'gl_PointSize = min(gl_PointSize, 180.0);\n#include <logdepthbuf_vertex>');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vVeg; varying float vRot;')
        .replace('#include <map_particle_fragment>', `vec2 pc = gl_PointCoord - 0.5;
float cr = cos(vRot), sr = sin(vRot);
pc = vec2(cr * pc.x - sr * pc.y, sr * pc.x + cr * pc.y) + 0.5;
vec4 lt = texture2D(map, pc);
diffuseColor.rgb *= vVeg * (0.55 + 0.9 * lt.r);
diffuseColor.a *= lt.a;`);
    };
    mat.customProgramCacheKey = () => 'near-veg';
    this.vegMat = mat;
    for (const ks of buckets.values()) {
      for (let q = ks.length - 1; q > 0; q--) { const t = Math.floor(rnd() * (q + 1)); [ks[q], ks[t]] = [ks[t], ks[q]]; } // shuffled: any prefix is an even thinning
      const pos = new Float32Array(ks.length * 3), dk = new Float32Array(ks.length);
      ks.forEach((k, q) => { pos[q * 3] = X[k] + S.x0; pos[q * 3 + 1] = Z[k]; pos[q * 3 + 2] = Y[k] + S.y0; dk[q] = DEP[k] / 255 + KIND[k] * 2; });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aDK', new THREE.BufferAttribute(dk, 1));
      geo.computeBoundingSphere();
      const pts = new THREE.Points(geo, mat);
      pts.matrixAutoUpdate = false;
      this.group.add(pts);
      this.vegPts.push(pts);
      this.stats.vegPts += ks.length;
    }
    // trunks under the lidar's tree tops, up into the crown
    const bark = new Soup(), barkC = col('#5a4a3c');
    const T = this.w.trees;
    for (let i = 0; i < T.length; i += 3) {
      const x = T[i], y = T[i + 1], H = this.w.treeH[i / 3] ?? 0;
      if (H < 30 || !this.inside(x, y)) continue;
      const g0 = this.groundAt(x, y), h = Math.max(18, H * 0.5), r0 = 1 + H * 0.011, r1 = r0 * 0.55, m = 6;
      for (let k = 0; k < m; k++) {
        const a0 = (k / m) * 6.283, a1 = ((k + 1) / m) * 6.283;
        bark.quad([x + Math.cos(a0) * r0, g0 - 2, y + Math.sin(a0) * r0], [x + Math.cos(a1) * r0, g0 - 2, y + Math.sin(a1) * r0], [x + Math.cos(a1) * r1, g0 + h, y + Math.sin(a1) * r1], [x + Math.cos(a0) * r1, g0 + h, y + Math.sin(a0) * r1],
          [k / m, 0, (k + 1) / m, 0, (k + 1) / m, h / 20, k / m, h / 20], barkC, [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)]);
      }
      this.stats.trunks++;
    }
    const bg = bark.build();
    if (bg) {
      const o = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
      o.castShadow = true; o.receiveShadow = true; o.matrixAutoUpdate = false;
      this.group.add(o);
    }
    this.vegOn = this.stats.vegPts > 0;
  }

  private async loadAerial(): Promise<{ data: Uint8ClampedArray; canvas: HTMLCanvasElement } | null> {
    const idx = await fetch(`${CITY}aerial/index.json`).then((r) => r.json()) as { chunk: number; px: number; x0: number; y0: number };
    const S = this.S, cv = canvas(S.nx, S.ny), g = cv.getContext('2d', { willReadFrequently: true })!;
    const i0 = Math.floor((this.x0 - idx.x0) / idx.chunk), i1 = Math.floor((this.x1 - idx.x0) / idx.chunk);
    const j0 = Math.floor((this.y0 - idx.y0) / idx.chunk), j1 = Math.floor((this.y1 - idx.y0) / idx.chunk);
    const jobs: Promise<void>[] = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      jobs.push(new Promise<void>((res) => {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => {
          const k = idx.chunk / idx.px / S.cell; // output px per image px
          g.drawImage(im, (idx.x0 + i * idx.chunk - this.x0) / S.cell, (idx.y0 + j * idx.chunk - this.y0) / S.cell, im.width * k, im.height * k);
          res();
        };
        im.onerror = () => res();
        im.src = `${CITY}aerial/${i}_${j}.webp`;
      }));
    }
    await Promise.all(jobs);
    return { data: g.getImageData(0, 0, S.nx, S.ny).data, canvas: cv };
  }

  /** Class per 0.5 m pixel. */
  private surfaces(F: Feature[], naip: { data: Uint8ClampedArray } | null) {
    const S = this.S, SW = Math.ceil((this.x1 - this.x0) / SP), SH = Math.ceil((this.y1 - this.y0) / SP);
    const cls = new Uint8Array(SW * SH);
    const cv = new OffscreenCanvas(SW, SH), g = cv.getContext('2d', { willReadFrequently: true })!;
    const P = (x: number, y: number): [number, number] => [(x - this.x0) / SP, (y - this.y0) / SP];
    const pass = (code: C, draw: () => void) => {
      g.clearRect(0, 0, SW, SH); g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round';
      draw();
      const px = g.getImageData(0, 0, SW, SH).data;
      for (let q = 0; q < cls.length; q++) if (px[q * 4 + 3] >= 128) cls[q] = code;
    };
    const polys = (test: (f: Feature) => boolean) => () => {
      for (const f of F) {
        if (f.g !== 'poly' || f.c.length < 6 || !test(f)) continue;
        g.beginPath();
        for (let i = 0; i < f.c.length; i += 2) { const [x, y] = P(f.c[i], f.c[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.fill();
      }
    };
    const lines = (test: (f: Feature) => boolean, width: (f: Feature) => number, shift: (f: Feature) => number = () => 0) => () => {
      for (const f of F) {
        if (f.g !== 'line' || f.c.length < 4 || !test(f)) continue;
        const pts = offsetLine(f.c, shift(f));
        g.lineWidth = Math.max(1, width(f) / SP); g.beginPath();
        for (let i = 0; i < pts.length; i += 2) { const [x, y] = P(pts[i], pts[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.stroke();
      }
    };
    const sport = (f: Feature) => String(f.t.sport ?? ''), surface = (f: Feature) => String(f.t.surface ?? '');
    pass(C.sand, polys((f) => f.k === 'sand' || f.k === 'bare_rock' || (f.k === 'pitch' && /sand|dirt|clay/.test(surface(f)))));
    pass(C.mulch, polys((f) => f.k === 'planter' || f.k === 'playground'));
    pass(C.walk, polys((f) => f.k === 'paved'));
    pass(C.lot, polys((f) => f.k === 'parking'));
    pass(C.field, polys((f) => f.k === 'pitch' && !/sand|dirt|clay/.test(surface(f)) && !/tennis|basketball/.test(sport(f))));
    pass(C.court, polys((f) => f.k === 'pitch' && /tennis|basketball/.test(sport(f))));
    // running tracks: a big closed way is the track's line (draw it as a ~9.5 m band), a small one is an area
    pass(C.tartan, () => {
      polys((f) => f.k === 'track' && !isRing(f))();
      for (const f of F) {
        if (f.k !== 'track' || !isRing(f)) continue;
        g.lineWidth = 95 / SP; g.beginPath();
        for (let i = 0; i < f.c.length; i += 2) { const [x, y] = P(f.c[i], f.c[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.stroke();
      }
    });
    pass(C.road, lines((f) => f.k === 'road_paved', (f) => +f.t.hl + +f.t.hr, (f) => (+f.t.hl - +f.t.hr) / 2));
    pass(C.walk, lines((f) => f.k === 'sidewalk' || f.k === 'footway' || f.k === 'sidewalk_photo' || f.k === 'steps', (f) => (+(f.t.width ?? 0) || 2) * 10));
    pass(C.walk, () => { // a sidewalk mapped as a closed loop goes round a block: it's a line, not the block
      for (const f of F) {
        if (f.g !== 'poly' || (f.k !== 'sidewalk' && f.k !== 'footway')) continue;
        g.lineWidth = ((+(f.t.width ?? 0) || 2) * 10) / SP; g.beginPath();
        for (let i = 0; i < f.c.length; i += 2) { const [x, y] = P(f.c[i], f.c[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.stroke();
      }
    });
    // pools: the map's, and the aerial photo's where they're a sensible size and not on a field, stand or roof
    const notPool = F.filter((f) => f.g === 'poly' && ['bleachers', 'pitch', 'track', 'parking', 'building'].includes(f.k)).map((f) => f.c);
    for (const st of this.w.stands) notPool.push(st);
    const isPool = (f: Feature) => {
      if (f.k === 'pool') return true;
      if (f.k !== 'pool_photo' || Math.abs(polyArea(f.c)) < 1500) return false;
      let cx = 0, cy = 0; for (let i = 0; i < f.c.length; i += 2) { cx += f.c[i]; cy += f.c[i + 1]; }
      cx /= f.c.length / 2; cy /= f.c.length / 2;
      return !notPool.some((p) => inPoly(p, cx, cy));
    };
    pass(C.walk, () => { // concrete coping round each pool
      for (const f of F) {
        if (f.g !== 'poly' || !isPool(f)) continue;
        g.lineWidth = 16 / SP; g.beginPath();
        for (let i = 0; i < f.c.length; i += 2) { const [x, y] = P(f.c[i], f.c[i + 1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
        g.closePath(); g.fill(); g.stroke();
      }
    });
    pass(C.water, polys((f) => {
      if (f.k === 'pool') return true;
      if (f.k !== 'pool_photo' || Math.abs(polyArea(f.c)) < 1500) return false;
      let cx = 0, cy = 0; for (let i = 0; i < f.c.length; i += 2) { cx += f.c[i]; cy += f.c[i + 1]; }
      cx /= f.c.length / 2; cy /= f.c.length / 2;
      return !notPool.some((p) => inPoly(p, cx, cy));
    }));
    // driveways and other paving the map doesn't have: bright grey in the photo, plain ground on the map, not a
    // roof / tree / car in the lidar, and joined to the street network within 30 m (dry grass is bright too)
    if (naip) {
      const n = S.nx * S.ny, raw = new Uint8Array(n);
      const px = (i: number, j: number) => cls[Math.min(SH - 1, j * 2) * SW + Math.min(SW - 1, i * 2)];
      for (let j = 0; j < S.ny; j++) for (let i = 0; i < S.nx; i++) {
        const q = j * S.nx + i;
        const r = naip.data[q * 4], gg = naip.data[q * 4 + 1], b = naip.data[q * 4 + 2];
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), lum = (0.3 * r + 0.59 * gg + 0.11 * b) / 255;
        const k = S.cls[q];
        raw[q] = lum > 0.55 && mx > 0 && (mx - mn) / mx < 0.13 && k !== 3 && k !== 4 && k !== 5 && px(i, j) === C.grass ? 1 : 0;
      }
      const morph = (a: Uint8Array, grow: boolean) => {
        const o = new Uint8Array(n);
        for (let j = 1; j < S.ny - 1; j++) for (let i = 1; i < S.nx - 1; i++) {
          const q = j * S.nx + i;
          let v = grow ? 0 : 1;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const s2 = a[q + dj * S.nx + di]; if (grow ? s2 : !s2) v = grow ? 1 : 0; }
          o[q] = v;
        }
        return o;
      };
      const drv = morph(morph(morph(morph(raw, false), true), true), false); // open, then close (cars parked on them)
      const dist = new Int16Array(n).fill(-1), queue: number[] = [];
      const paved = (i: number, j: number) => { const c = px(i, j); return c === C.road || c === C.lot || c === C.walk; };
      for (let j = 1; j < S.ny - 1; j++) for (let i = 1; i < S.nx - 1; i++) {
        const q = j * S.nx + i;
        if (drv[q] && (paved(i + 1, j) || paved(i - 1, j) || paved(i, j + 1) || paved(i, j - 1))) { dist[q] = 0; queue.push(q); }
      }
      for (let h = 0; h < queue.length; h++) {
        const q = queue[h];
        if (dist[q] >= 30) continue;
        for (const nq of [q + 1, q - 1, q + S.nx, q - S.nx]) if (nq >= 0 && nq < n && drv[nq] && dist[nq] < 0) { dist[nq] = dist[q] + 1; queue.push(nq); }
      }
      for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
        const q = Math.min(S.ny - 1, (j * SP / S.cell) | 0) * S.nx + Math.min(S.nx - 1, (i * SP / S.cell) | 0);
        if (dist[q] >= 0 && cls[j * SW + i] === C.grass) { cls[j * SW + i] = C.drive; this.stats.drive++; }
      }
    }
    return { cls, SW, SH };
  }

  private classAt(surf: { cls: Uint8Array; SW: number; SH: number }, x: number, y: number): number {
    const i = Math.floor((x - this.x0) / SP), j = Math.floor((y - this.y0) / SP);
    if (i < 0 || j < 0 || i >= surf.SW || j >= surf.SH) return -1;
    return surf.cls[j * surf.SW + i];
  }

  /* ---------------------------------------------------------------- ground */
  private buildGround(img: NearImages, surf: { cls: Uint8Array; SW: number; SH: number }, naip: { canvas: HTMLCanvasElement } | null, blds: Bld[]) {
    const { SW, SH, cls } = surf;
    // baked shade, 0.5 m: contact shadow along every wall (footprints blurred ~1.5 m) and the soft shade under
    // each tree crown (the lidar's tree cells, blurred ~2 m)
    const occ = new Uint8Array(SW * SH * 2);
    {
      const S = this.S, cv = new OffscreenCanvas(SW, SH), g = cv.getContext('2d', { willReadFrequently: true })!;
      g.fillStyle = '#fff';
      for (const b of blds) { g.beginPath(); for (let i = 0; i < b.pts.length; i += 2) { const x = (b.pts[i] - this.x0) / SP, y = (b.pts[i + 1] - this.y0) / SP; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.closePath(); g.fill(); }
      const px = g.getImageData(0, 0, SW, SH).data;
      const bm = new Float32Array(SW * SH), tm = new Float32Array(SW * SH);
      for (let q = 0; q < bm.length; q++) bm[q] = px[q * 4 + 3] / 255;
      for (let j = 0; j < SH; j++) for (let i = 0; i < SW; i++) {
        const si = Math.min(S.nx - 1, (i * SP / S.cell) | 0), sj = Math.min(S.ny - 1, (j * SP / S.cell) | 0);
        tm[j * SW + i] = S.cls[sj * S.nx + si] === 3 ? 1 : 0;
      }
      const a = boxBlur(boxBlur(bm, SW, SH, 2), SW, SH, 2), t = boxBlur(boxBlur(tm, SW, SH, 3), SW, SH, 2);
      for (let q = 0; q < bm.length; q++) {
        occ[q * 2] = Math.round(255 * (bm[q] > 0.5 ? 1 : 1 - 0.6 * Math.min(1, a[q] * 1.6)));
        occ[q * 2 + 1] = Math.round(255 * (1 - 0.42 * t[q]));
      }
    }
    const occT = new THREE.DataTexture(occ, SW, SH, THREE.RGFormat, THREE.UnsignedByteType);
    occT.magFilter = THREE.LinearFilter; occT.minFilter = THREE.LinearMipmapLinearFilter; occT.generateMipmaps = true; occT.unpackAlignment = 2; occT.needsUpdate = true;
    // weights for 8 surfaces in two RGBA maps (grass = whatever is left); linear filtering blends edges over 0.5 m
    const A = new Uint8Array(SW * SH * 4), B = new Uint8Array(SW * SH * 4);
    const slot: Record<number, [Uint8Array, number]> = {
      [C.road]: [A, 0], [C.lot]: [A, 0], [C.walk]: [A, 1], [C.drive]: [A, 1], [C.tartan]: [A, 2], [C.sand]: [A, 3],
      [C.mulch]: [B, 0], [C.field]: [B, 1], [C.court]: [B, 2], [C.water]: [B, 3],
    };
    for (let q = 0; q < cls.length; q++) { const s = slot[cls[q]]; if (s) s[0][q * 4 + s[1]] = 255; }
    const dt = (d: Uint8Array) => { const t = new THREE.DataTexture(d, SW, SH, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
    const naipTex = naip ? tex(naip.canvas, true, THREE.ClampToEdgeWrapping) : null;
    if (naipTex) { naipTex.wrapT = THREE.ClampToEdgeWrapping; naipTex.flipY = false; naipTex.minFilter = THREE.LinearMipmapLinearFilter; } // canvas row 0 = north edge = v 0
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
    const U = {
      surfA: { value: dt(A) }, surfB: { value: dt(B) }, naip: { value: naipTex }, hasNaip: { value: naipTex ? 1 : 0 },
      nearMask: { value: this.maskTex }, nearRect: { value: this.rect }, occT: { value: occT },
      tAsph: { value: tex(img.asphalt) }, tConc: { value: tex(img.concrete) }, tGrass: { value: tex(img.grass) },
      cTartan: { value: new THREE.Color('#b0503a') }, cSand: { value: new THREE.Color('#b99a70') }, cMulch: { value: new THREE.Color('#6a4b34') },
      cLawn: { value: new THREE.Color('#4e6a2f') }, cField: { value: new THREE.Color('#4d7a2e') }, cCourt: { value: new THREE.Color('#3d6c5c') }, cWater: { value: new THREE.Color('#1f7fa3') },
    };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vWp;
uniform sampler2D surfA, surfB, naip, nearMask, tAsph, tConc, tGrass, occT;
uniform vec4 nearRect; uniform float hasNaip;
uniform vec3 cTartan, cSand, cMulch, cLawn, cField, cCourt, cWater;
float wetness = 0.0;`)
        .replace('#include <map_fragment>', `vec2 ruv = (vWp.xz - nearRect.xy) / nearRect.zw;
if (texture2D(nearMask, ruv).r < 0.5) discard;
vec4 A = texture2D(surfA, ruv), B = texture2D(surfB, ruv);
vec3 ph = hasNaip > 0.5 ? texture2D(naip, ruv).rgb : vec3(0.18, 0.2, 0.12);
float phl = dot(ph, vec3(0.3, 0.59, 0.11));
vec3 asph = texture2D(tAsph, vWp.xz / 45.0).rgb * 0.82;
vec3 conc = texture2D(tConc, vWp.xz / 32.0).rgb * 1.05;
vec3 gt = texture2D(tGrass, vWp.xz / 70.0).rgb, gt2 = texture2D(tGrass, vWp.xz / 410.0).rgb;
vec3 gt3 = texture2D(tGrass, vWp.xz / 13.0).rgb;
vec3 grassDetail = (gt * 0.5 + gt2 * 0.3 + gt3 * 0.2) / max(0.05, dot(gt * 0.5 + gt2 * 0.3 + gt3 * 0.2, vec3(0.333)));
// lawns: one healthy green, the photo only varies it (brightness and a little hue), clamped so roofs and
// shadows baked into the photo can't paint glowing or black patches
vec3 hue = clamp(ph / max(phl, 0.03), vec3(0.6), vec3(1.45));
vec3 grass = cLawn * clamp(phl / 0.11, 0.72, 1.18) * mix(vec3(1.0), hue, 0.3) * mix(vec3(1.0), grassDetail, 0.75);
float dry = smoothstep(0.55, 0.85, texture2D(tGrass, vWp.xz / 260.0 + 0.37).g * 1.6 - 0.2); // sun-dried patches
grass = mix(grass, grass * vec3(1.35, 1.12, 0.62), dry * 0.45);
vec3 field = cField * mix(vec3(1.0), grassDetail, 0.35) * (0.94 + 0.08 * step(0.5, fract(dot(vWp.xz, vec2(0.7071, 0.7071)) / 100.0)));
float wg = clamp(1.0 - (A.r + A.g + A.b + A.a + B.r + B.g + B.b + B.a), 0.0, 1.0);
vec3 sc = asph * A.r + conc * A.g + cTartan * A.b + cSand * mix(vec3(1.0), grassDetail, 0.25) * A.a
  + cMulch * mix(vec3(1.0), grassDetail, 0.5) * B.r + field * B.g + cCourt * B.b + cWater * B.a + grass * wg;
sc *= mix(1.0, clamp(phl / 0.14, 0.82, 1.15), (A.r + A.g) * 0.35); // stains, patches and wear from the photo
vec2 O = texture2D(occT, ruv).rg;
sc *= O.r * O.g; // walls' contact shadow, tree shade
wetness = B.a;
diffuseColor.rgb *= sc;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.08, wetness);');
    };
    mat.customProgramCacheKey = () => 'near-ground';
    // mesh in chunks of 96 × 96 cells (192 m), only where rebuilt
    const CH = 96, n = this.gnx;
    const near = (ci: number, cj: number) => { // any rebuilt 1 m cell in or next to this 2 m cell
      const k = G / this.S.cell;
      for (let j = cj * k - 1; j <= cj * k + k; j++) for (let i = ci * k - 1; i <= ci * k + k; i++) {
        if (i < 0 || j < 0 || i >= this.mnx || j >= this.mny) continue;
        if (this.mask[j * this.mnx + i]) return true;
      }
      return false;
    };
    for (let cj0 = 0; cj0 < this.gny - 1; cj0 += CH) for (let ci0 = 0; ci0 < this.gnx - 1; ci0 += CH) {
      const map = new Map<number, number>(), pos: number[] = [], nrm: number[] = [], idx: number[] = [];
      const vert = (i: number, j: number) => {
        const key = j * n + i;
        let v = map.get(key);
        if (v === undefined) {
          v = pos.length / 3; map.set(key, v);
          pos.push(this.x0 + i * G, this.gh[key], this.y0 + j * G);
          const hl = this.gh[j * n + Math.max(0, i - 1)], hr = this.gh[j * n + Math.min(n - 1, i + 1)];
          const hu = this.gh[Math.max(0, j - 1) * n + i], hd = this.gh[Math.min(this.gny - 1, j + 1) * n + i];
          const nx = -(hr - hl) / (2 * G), nz = -(hd - hu) / (2 * G), l = Math.hypot(nx, 1, nz);
          nrm.push(nx / l, 1 / l, nz / l);
        }
        return v;
      };
      for (let cj = cj0; cj < Math.min(this.gny - 1, cj0 + CH); cj++) for (let ci = ci0; ci < Math.min(this.gnx - 1, ci0 + CH); ci++) {
        if (!near(ci, cj)) continue;
        const a = vert(ci, cj), b = vert(ci + 1, cj), c = vert(ci, cj + 1), d = vert(ci + 1, cj + 1);
        idx.push(a, c, b, b, c, d);
      }
      if (!idx.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, mat);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      this.group.add(m);
    }
  }

  /* ---------------------------------------------------------------- markings and curbs */
  private buildMarkings(F: Feature[], surf: { cls: Uint8Array; SW: number; SH: number }) {
    const paint = new Soup(), curb = new Soup();
    const white = col('#e8e8e2'), yellow = col('#d6ad2e'), curbC = col('#8e8a82');
    const H = (x: number, y: number) => this.groundAt(x, y);
    const inZone = (x: number, y: number) => this.inside(x, y);
    const LIFT = 0.5;
    /** Flat painted rectangle centred on (x, y): `along` (dx, dy) unit, half-length hl, half-width hw. */
    const patch = (x: number, y: number, dx: number, dy: number, hl: number, hw: number, color: THREE.Color) => {
      if (!inZone(x, y)) return;
      const nx = -dy, ny = dx;
      const c = [[x - dx * hl - nx * hw, y - dy * hl - ny * hw], [x + dx * hl - nx * hw, y + dy * hl - ny * hw], [x + dx * hl + nx * hw, y + dy * hl + ny * hw], [x - dx * hl + nx * hw, y - dy * hl + ny * hw]];
      const v = c.map(([px, py]) => [px, H(px, py) + LIFT, py]);
      paint.quad(v[0], v[1], v[2], v[3], [0, 0, 1, 0, 1, 1, 0, 1], color, [0, 1, 0]);
      this.stats.marks++;
    };
    /** Painted line along a polyline between offsets o0..o1 (left normal), skipping where `keep` says no. */
    const line = (c: number[], o0: number, o1: number, color: THREE.Color, keep: (x: number, y: number) => boolean = () => true, dash = 0, gap = 0) => {
      const pts = resample(c, 20);
      let run = 0;
      for (let i = 0; i + 1 < pts.length / 4; i++) {
        const ax = pts[i * 4], ay = pts[i * 4 + 1], bx = pts[i * 4 + 4], by = pts[i * 4 + 5];
        const L = Math.hypot(bx - ax, by - ay);
        const s0 = run; run += L;
        if (dash && (s0 % (dash + gap)) > dash) continue;
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (!inZone(mx, my) || !keep(mx, my)) continue;
        const na = [pts[i * 4 + 2], pts[i * 4 + 3]], nb = [pts[i * 4 + 6], pts[i * 4 + 7]];
        const q = [[ax + na[0] * o0, ay + na[1] * o0], [bx + nb[0] * o0, by + nb[1] * o0], [bx + nb[0] * o1, by + nb[1] * o1], [ax + na[0] * o1, ay + na[1] * o1]];
        const v = q.map(([px, py]) => [px, H(px, py) + LIFT, py]);
        paint.quad(v[0], v[1], v[2], v[3], [0, 0, 1, 0, 1, 1, 0, 1], color, [0, 1, 0]);
        this.stats.marks++;
      }
    };
    // junctions: no centre lines or curbs through them
    const junctions: [number, number][] = [];
    for (const nd of this.w.nodes) if (nd.edges.length >= 3 && nd.x > this.x0 && nd.x < this.x1 && nd.y > this.y0 && nd.y < this.y1) junctions.push([nd.x, nd.y]);
    const offJunction = (r: number) => (x: number, y: number) => { for (const [jx, jy] of junctions) if ((x - jx) ** 2 + (y - jy) ** 2 < r * r) return false; return true; };
    const roads = F.filter((f) => f.k === 'road_paved' && f.c.length >= 4);
    for (const f of roads) {
      const hl = +f.t.hl, hr = +f.t.hr, cls = +f.t.cls;
      if (cls === 3 || cls === 4) {
        line(f.c, 0.6, 1.6, yellow, offJunction(130)); line(f.c, -1.6, -0.6, yellow, offJunction(130));
        if (hl >= 55) line(f.c, hl - 16, hl - 15, white, offJunction(130));
        if (hr >= 55) line(f.c, -(hr - 15), -(hr - 16), white, offJunction(130));
      }
      // curbs on both edges, except where the pavement carries on (junctions, driveways, lot entrances)
      for (const side of [1, -1]) {
        const off = side > 0 ? hl : -hr;
        const pts = resample(offsetLine(f.c, off), 20);
        const ok: boolean[] = [];
        for (let i = 0; i < pts.length / 4; i++) {
          const x = pts[i * 4], y = pts[i * 4 + 1], nx = pts[i * 4 + 2] * side, ny = pts[i * 4 + 3] * side;
          const k = this.classAt(surf, x + nx * 7, y + ny * 7);
          ok.push(inZone(x, y) && k !== C.road && k !== C.lot && k !== C.drive && k !== -1);
        }
        // no stubs: a curb run shorter than ~4 m between two openings is left out
        for (let i = 0; i < ok.length; ) {
          if (!ok[i]) { i++; continue; }
          let j = i; while (j < ok.length && ok[j]) j++;
          if (j - i < 3) for (let q = i; q < j; q++) ok[q] = false;
          i = j;
        }
        for (let i = 0; i + 1 < ok.length; i++) {
          if (!ok[i] || !ok[i + 1]) continue;
          const a = [pts[i * 4], pts[i * 4 + 1]], b = [pts[i * 4 + 4], pts[i * 4 + 5]];
          const na = [pts[i * 4 + 2] * side, pts[i * 4 + 3] * side], nb = [pts[i * 4 + 6] * side, pts[i * 4 + 7] * side];
          const ha = H(a[0], a[1]), hb = H(b[0], b[1]);
          const T = 1.5, Wd = 1.6;
          const a1 = [a[0] + na[0] * Wd, a[1] + na[1] * Wd], b1 = [b[0] + nb[0] * Wd, b[1] + nb[1] * Wd];
          const ha1 = H(a1[0], a1[1]), hb1 = H(b1[0], b1[1]);
          const face = [-(na[0] + nb[0]) / 2, 0, -(na[1] + nb[1]) / 2];
          curb.quad([a[0], ha - 0.6, a[1]], [b[0], hb - 0.6, b[1]], [b[0], hb + T, b[1]], [a[0], ha + T, a[1]], [0, 0, 1, 0, 1, 1, 0, 1], curbC, face);
          curb.quad([a[0], ha + T, a[1]], [b[0], hb + T, b[1]], [b1[0], Math.max(hb1, hb) + T, b1[1]], [a1[0], Math.max(ha1, ha) + T, a1[1]], [0, 0, 1, 0, 1, 1, 0, 1], curbC, [0, 1, 0]);
          curb.quad([a1[0], ha1 - 0.6, a1[1]], [b1[0], hb1 - 0.6, b1[1]], [b1[0], Math.max(hb1, hb) + T, b1[1]], [a1[0], Math.max(ha1, ha) + T, a1[1]], [0, 0, 1, 0, 1, 1, 0, 1], curbC, [-face[0], 0, -face[2]]);
          this.stats.curbs++;
        }
      }
    }
    // stop bars across the approach lane
    for (const f of F) {
      if (f.k !== 'stop' || f.g !== 'pt') continue;
      const [sx, sy] = f.c;
      let best: { d: number; x: number; y: number; dx: number; dy: number; side: number; f: Feature } | null = null;
      for (const r of roads) for (let i = 0; i + 3 < r.c.length; i += 2) {
        const ax = r.c[i], ay = r.c[i + 1], bx = r.c[i + 2], by = r.c[i + 3], L = Math.hypot(bx - ax, by - ay);
        if (L < 1) continue;
        const dx = (bx - ax) / L, dy = (by - ay) / L, t = Math.max(0, Math.min(L, (sx - ax) * dx + (sy - ay) * dy));
        const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(sx - px, sy - py);
        if (d < 150 && (!best || d < best.d)) best = { d, x: px, y: py, dx, dy, side: (sx - px) * -dy + (sy - py) * dx > 0 ? 1 : -1, f: r };
      }
      if (!best) continue;
      const half = best.side > 0 ? +best.f.t.hl : +best.f.t.hr;
      const ox = -best.dy * best.side, oy = best.dx * best.side;
      patch(best.x + ox * half * 0.5, best.y + oy * half * 0.5, ox, oy, half * 0.5 - 2, 2.2, white);
    }
    // crosswalks: continental stripes where a marked crossing runs over a road
    for (const f of F) {
      if (f.k !== 'crossing' || f.g !== 'line' || !/marked|traffic_signals|uncontrolled|zebra/.test(String(f.t.crossing ?? ''))) continue;
      const pts = resample(f.c, 12);
      for (let i = 0; i < pts.length / 4; i++) {
        const x = pts[i * 4], y = pts[i * 4 + 1];
        if (this.classAt(surf, x, y) !== C.road) continue;
        const nx = pts[i * 4 + 2], ny = pts[i * 4 + 3]; // left normal of the crossing = along the road
        patch(x, y, nx, ny, 15, 3, white);
      }
    }
    // running track lanes: 1.22 m apart across the band
    for (const f of F) {
      if (f.k !== 'track' || !isRing(f)) continue;
      const ring = openRing(f.c);
      for (let k = -4; k <= 4; k++) {
        const o = offsetPoly(ring, k * 11.9);
        line([...o, o[0], o[1]], -0.35, 0.35, white);
      }
    }
    // parking stalls: the two long sides of each
    for (const f of F) {
      if (f.k !== 'stall' || f.c.length < 8) continue;
      const c = f.c;
      const l01 = Math.hypot(c[2] - c[0], c[3] - c[1]), l12 = Math.hypot(c[4] - c[2], c[5] - c[3]);
      const sides = l01 > l12 ? [[0, 1], [3, 2]] : [[1, 2], [0, 3]];
      for (const [a, b] of sides) {
        const ax = c[a * 2], ay = c[a * 2 + 1], bx = c[b * 2], by = c[b * 2 + 1], L = Math.hypot(bx - ax, by - ay);
        if (L < 10) continue;
        patch((ax + bx) / 2, (ay + by) / 2, (bx - ax) / L, (by - ay) / L, L / 2, 0.55, white);
      }
    }
    // field and court lines on the pitch's own rectangle
    for (const f of F) {
      if (f.k !== 'pitch' || f.g !== 'poly' || f.c.length < 8) continue;
      const sp = String(f.t.sport ?? '');
      if (!/american_football|soccer|tennis|basketball/.test(sp)) continue;
      const p = openRing(f.c), th = mainAxis(p), cs = Math.cos(th), sn = Math.sin(th);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { const u = p[i] * cs + p[i + 1] * sn, v = -p[i] * sn + p[i + 1] * cs; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      if (u1 - u0 < v1 - v0) continue; // keep it simple: axis is the long side
      const inset = /tennis|basketball/.test(sp) ? 6 : 12;
      u0 += inset; u1 -= inset; v0 += inset; v1 -= inset;
      const W = (u: number, v: number) => [u * cs - v * sn, u * sn + v * cs];
      const seg = (ua: number, va: number, ub: number, vb: number, wdt: number) => {
        const [ax, ay] = W(ua, va), [bx, by] = W(ub, vb), L = Math.hypot(bx - ax, by - ay);
        if (L < 1) return;
        patch((ax + bx) / 2, (ay + by) / 2, (bx - ax) / L, (by - ay) / L, L / 2, wdt, white);
      };
      const lw = 0.6;
      seg(u0, v0, u1, v0, lw); seg(u0, v1, u1, v1, lw); seg(u0, v0, u0, v1, lw); seg(u1, v0, u1, v1, lw);
      seg((u0 + u1) / 2, v0, (u0 + u1) / 2, v1, lw);
      if (/american_football/.test(sp)) for (let k = 1; k < 24; k++) { if (k === 12) continue; const u = u0 + ((u1 - u0) * k) / 24; seg(u, v0, u, v1, k === 2 || k === 22 ? 1 : 0.5); }
    }
    const pm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
    const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    for (const [s, m] of [[paint, pm], [curb, cm]] as const) {
      const g = s.build();
      if (!g) continue;
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
  }

  /* ---------------------------------------------------------------- buildings */
  private buildBuildings(list: Bld[], img: NearImages, naip: { data: Uint8ClampedArray } | null, surf: { cls: Uint8Array; SW: number; SH: number }) {
    const S = this.S;
    const styles: Style[] = ['house', 'school', 'shop', 'ind'];
    const walls = Object.fromEntries(styles.map((s) => [s, new Soup()])) as Record<Style, Soup>;
    const roofP = new Soup(), roofF = new Soup(), trim = new Soup();
    const hs: HouseSoups = { trim: new Soup(), glass: new Soup(), door: new Soup(), lamp: new Soup() };
    // tract-house stucco around Rocklin: mostly tans and beiges, with greige, sage, taupe, grey-blue, clay and warm white
    const HOUSE = ['#e2d5bd', '#d4c4a6', '#e8e1d2', '#cbbfa8', '#d9c6a4', '#cfc8b9', '#ece4d3', '#c2b59b', '#b9b2a2', '#dccbb0', '#c9c2ae', '#b7ae9c',
      '#c7c1b0', '#b8b49b', '#a9a48f', '#d8d6cf', '#efe9dc', '#a9b0b3', '#c9a98a', '#bfa588', '#9c9586', '#d6c3a0', '#b3ab95', '#c4b8a6'];
    const SCHOOL = ['#d9cfbd', '#cfc5b3', '#e3dccd', '#c8c2b6'];
    const trimC = col('#f2efe8'), capC = col('#bdb8ae');
    for (const b of list) {
      const p = openRing(b.pts), n = p.length / 2;
      if (n < 3) continue;
      const ori = polyArea(p) > 0 ? 1 : -1;
      const style: Style = b.kind === 0 || b.kind === 1 || b.kind === 2 ? 'house' : b.kind === 4 ? 'school' : b.kind === 3 ? 'ind' : 'shop';
      const r1 = hash(b.seed);
      const wallC = col(style === 'house' ? HOUSE[Math.floor(r1 * HOUSE.length)] : style === 'school' ? SCHOOL[Math.floor(r1 * SCHOOL.length)] : style === 'ind' ? '#cfd0cc' : ['#e6e1d6', '#d4cdc0', '#c9c4ba', '#ece6da'][Math.floor(r1 * 4)]);
      // ground and lidar
      const gv: number[] = [];
      for (let i = 0; i < n; i++) gv.push(this.groundAt(p[i * 2], p[i * 2 + 1]));
      const base = pct(gv, 0.5);
      const edges: { ax: number; ay: number; bx: number; by: number; L: number; nx: number; ny: number; gable: boolean }[] = [];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = p[i * 2], ay = p[i * 2 + 1], bx = p[j * 2], by = p[j * 2 + 1], L = Math.hypot(bx - ax, by - ay);
        edges.push({ ax, ay, bx, by, L, nx: L ? (ori * (by - ay)) / L : 0, ny: L ? (-ori * (bx - ax)) / L : 0, gable: false });
      }
      const distB = (x: number, y: number) => { let d = Infinity; for (const e of edges) d = Math.min(d, segDist(x, y, e.ax, e.ay, e.bx, e.by)); return d; };
      const sx: number[] = [], sy: number[] = [], sh: number[] = [], sd: number[] = [];
      const i0 = Math.max(0, Math.floor((b.minx - this.x0) / S.cell)), i1 = Math.min(S.nx - 1, Math.floor((b.maxx - this.x0) / S.cell));
      const j0 = Math.max(0, Math.floor((b.miny - this.y0) / S.cell)), j1 = Math.min(S.ny - 1, Math.floor((b.maxy - this.y0) / S.cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = this.x0 + (i + 0.5) * S.cell, y = this.y0 + (j + 0.5) * S.cell;
        if (!inPoly(p, x, y)) continue;
        const d = distB(x, y);
        if (d < 6) continue;
        const q = j * S.nx + i, top = S.top[q];
        if (S.cls[q] !== 4 && top - S.ground[q] < 20) continue;
        sx.push(x); sy.push(y); sh.push(top - base); sd.push(d);
      }
      // fit: flat / pitched (hip + gable ends) / stepped flat levels
      let kind: 'flat' | 'pitched' | 'stepped' = 'flat';
      let H = 0, E = 0, R = 0, s = 0.5;
      let levels: number[] = [];
      const area = Math.abs(polyArea(p));
      if (sh.length < 4) {
        this.stats.guess++;
        if (style === 'house') { kind = 'pitched'; E = 27; R = 27 + Math.min(35, Math.sqrt(area) * 0.2); s = 0.45; }
        else H = Math.max(35, Math.min(80, b.z || 40));
      } else {
        const med = pct(sh, 0.5);
        const near = sh.filter((_, k) => sd[k] < 22);
        E = pct(near.length >= 3 ? near : sh, 0.15); R = pct(sh, 0.95);
        const rmsFlat = Math.sqrt(sh.reduce((a, h) => a + (h - med) ** 2, 0) / sh.length);
        H = med;
        if (R - E >= 10 && rmsFlat >= 4.5) {
          // gable ends: the roof is high right inside the wall's middle
          for (const e of edges) {
            if (e.L < 30) continue;
            let sum = 0, cnt = 0;
            for (let k = 0; k < sh.length; k++) {
              const dx = e.bx - e.ax, dy = e.by - e.ay, t = ((sx[k] - e.ax) * dx + (sy[k] - e.ay) * dy) / (e.L * e.L);
              if (t < 0.3 || t > 0.7 || segDist(sx[k], sy[k], e.ax, e.ay, e.bx, e.by) > 16) continue;
              sum += sh[k]; cnt++;
            }
            if (cnt >= 2 && sum / cnt > E + 0.5 * (R - E)) e.gable = true;
          }
          if (edges.every((e) => e.gable || e.L < 30)) for (const e of edges) e.gable = false;
          const dP = (x: number, y: number) => this.eaveDist(x, y, p, edges);
          const ratios: number[] = [];
          const dk: number[] = sx.map((x, k) => dP(x, sy[k]));
          for (let k = 0; k < sh.length; k++) if (dk[k] > 8 && sh[k] < R - 3) ratios.push((sh[k] - E) / dk[k]);
          s = Math.max(0.12, Math.min(1.2, ratios.length >= 3 ? pct(ratios, 0.5) : (R - E) / Math.max(20, pct(dk, 0.9))));
          const rmsP = Math.sqrt(sh.reduce((a, h, k) => a + (h - Math.min(R, E + s * dk[k])) ** 2, 0) / sh.length);
          // stepped: 2–3 flat levels
          let rmsL = Infinity;
          if (area > 15000 && style !== 'house') {
            for (const kk of [2, 3]) {
              let lv = kk === 2 ? [pct(sh, 0.2), pct(sh, 0.85)] : [pct(sh, 0.1), pct(sh, 0.5), pct(sh, 0.92)];
              for (let it = 0; it < 12; it++) {
                const acc = lv.map(() => [0, 0]);
                for (const h of sh) { let bi = 0; for (let q = 1; q < lv.length; q++) if (Math.abs(h - lv[q]) < Math.abs(h - lv[bi])) bi = q; acc[bi][0] += h; acc[bi][1]++; }
                lv = lv.map((v, q) => (acc[q][1] ? acc[q][0] / acc[q][1] : v));
              }
              const cnt = lv.map(() => 0);
              let se = 0;
              for (const h of sh) { let bi = 0; for (let q = 1; q < lv.length; q++) if (Math.abs(h - lv[q]) < Math.abs(h - lv[bi])) bi = q; cnt[bi]++; se += (h - lv[bi]) ** 2; }
              const sorted = [...lv].sort((a, c) => a - c);
              const valid = cnt.every((c) => c >= sh.length * 0.15) && sorted.every((v, q) => !q || v - sorted[q - 1] >= 20);
              const rm = Math.sqrt(se / sh.length);
              if (valid && rm < rmsL * (kk === 3 ? 0.75 : 1)) { rmsL = rm; levels = lv; }
            }
          }
          if (style === 'house') kind = 'pitched';
          else if (rmsP < 0.65 * rmsFlat && (area < 300000 || rmsP < rmsL)) kind = 'pitched';
          else if (levels.length && rmsL < 0.5 * rmsFlat) kind = 'stepped';
          else if (rmsP < 0.85 * rmsFlat) kind = 'pitched';
        }
      }
      if (kind === 'pitched' && edges.some((e) => e.gable)) this.stats.gable++;
      this.stats[kind]++;
      // the scanned roof itself, wherever the lidar covers this building (the fit above is only the fallback)
      let scanned = false;
      if (this.roofG && sx.length >= 3) {
        let nv = 0;
        for (let k = 0; k < sx.length; k++) if (!Number.isNaN(this.scanAt(sx[k], sy[k]))) nv++;
        scanned = nv >= sx.length * 0.6;
        if (scanned) this.stats.scanned++;
      }
      if (scanned && VOXEL_BUILDINGS) continue; // drawn by buildVoxels, exactly as scanned
      // local frame along the building
      const th = mainAxis(p), cs = Math.cos(th), sn = Math.sin(th);
      const toL = (x: number, y: number) => [x * cs + y * sn, -x * sn + y * cs];
      const toW = (u: number, v: number) => [u * cs - v * sn, u * sn + v * cs];
      // roof colour from the aerial photo, shadows and leaves left out
      let roofC = col(kind === 'pitched' ? '#6e655c' : '#a9a7a2'), roofLum = 0.5;
      if (naip) {
        let rr = 0, gg = 0, bb = 0, c = 0;
        for (let k = 0; k < sx.length; k++) {
          const q = (Math.floor((sy[k] - this.y0) / S.cell) * S.nx + Math.floor((sx[k] - this.x0) / S.cell)) * 4;
          const r = naip.data[q], g = naip.data[q + 1], bl = naip.data[q + 2];
          if (r + g + bl < 90 || (g > r + 12 && g > bl + 12)) continue;
          rr += r; gg += g; bb += bl; c++;
        }
        if (c >= 3) {
          roofLum = (0.3 * rr + 0.59 * gg + 0.11 * bb) / c / 255;
          roofC = new THREE.Color().setRGB(rr / c / 255, gg / c / 255, bb / c / 255, THREE.SRGBColorSpace);
          if (kind === 'pitched') {
            // The summer photo bleaches tile and shingle, and sky glare / overhanging leaves tint it blue or green.
            // Real roofs here are terracotta, brown or grey: warm hues keep their colour, anything else goes neutral.
            const hsl = { h: 0, s: 0, l: 0 }; roofC.getHSL(hsl);
            const warm = hsl.h < 0.12 && hsl.s > 0.1;
            const l = Math.max(0.2, Math.min(0.46, hsl.l * 0.74));
            if (warm) roofC.setHSL(hsl.h, Math.min(0.42, hsl.s * 1.25), l);
            else roofC.setHSL(0.08, 0.04 + hash(b.seed + 3) * 0.05, l);
          }
        }
      }
      // roof height at a point (absolute)
      const levelGrid = kind === 'stepped' ? this.levelGrid(p, toL, toW, sx, sy, sh, levels, base) : null;
      const roofAt = (x: number, y: number): number => {
        if (scanned) { const v = this.scanAt(x, y); if (!Number.isNaN(v)) return Math.max(base + 18, v); }
        if (kind === 'pitched') return base + Math.min(R, E + s * this.eaveDist(x, y, p, edges));
        if (levelGrid) return base + levelGrid.at(x, y);
        return base + H;
      };
      const parapet = !scanned && kind !== 'pitched' && style !== 'house' ? 4 : 0; // a scanned roof has its own parapets
      // walls
      const st = STYLE[style];
      const W = walls[style];
      // houses: a garage door where the driveway meets the wall, the front door on the side facing the street
      let garageE = -1, frontE = -1;
      if (style === 'house') {
        const isDrive = (x: number, y: number) => { const k = this.classAt(surf, x, y); return k === C.drive || k === C.lot; };
        let best = 0;
        edges.forEach((e, i) => {
          if (e.L < 25) return;
          let n = 0;
          for (const t of [0.25, 0.5, 0.75]) if (isDrive(e.ax + (e.bx - e.ax) * t + e.nx * 25, e.ay + (e.by - e.ay) * t + e.ny * 25)) n++;
          if (n >= 2 && n * 1000 + e.L > best) { best = n * 1000 + e.L; garageE = i; }
        });
        let bestD = Infinity;
        edges.forEach((e, i) => {
          if (e.L < 25 || i === garageE) return;
          const mx = (e.ax + e.bx) / 2, my = (e.ay + e.by) / 2;
          for (let d = 20; d <= 250 && d < bestD; d += 10) if (this.classAt(surf, mx + e.nx * d, my + e.ny * d) === C.road) { bestD = d; frontE = i; break; }
        });
      }
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        if (e.L < 1) continue;
        const face = [e.nx, 0, e.ny];
        const dx = (e.bx - e.ax) / e.L, dy = (e.by - e.ay) / e.L;
        // top profile sampled along the wall (just inside it)
        const prof = (t: number) => {
          const x = e.ax + dx * t, y = e.ay + dy * t;
          if (scanned) return roofAt(x - e.nx * 4, y - e.ny * 4); // the scanned roof's edge, just inside the wall
          if (kind === 'pitched') return e.gable ? roofAt(x - e.nx * 0.5, y - e.ny * 0.5) : base + E;
          return roofAt(x - e.nx * 6, y - e.ny * 6) + parapet;
        };
        const steps = !scanned && (kind === 'flat' || (kind === 'pitched' && !e.gable)) ? 1 : Math.max(1, Math.ceil(e.L / 5));
        const ts: number[] = []; for (let k = 0; k <= steps; k++) ts.push((e.L * k) / steps);
        let eave = Infinity; for (const t of ts) eave = Math.min(eave, prof(t));
        if (kind !== 'pitched') eave -= parapet;
        const wallH = eave - base;
        const floors = Math.max(1, Math.round(wallH / st.floor)), fh = wallH / floors;
        const windows = wallH >= 18 && b.kind !== 1;
        const nb = windows ? Math.max(ei === garageE ? 1 : 0, Math.floor(e.L / st.bay)) : 0;
        const P0 = (t: number, h: number) => [e.ax + dx * t, h, e.ay + dy * t];
        const gAt = (t: number) => this.groundAt(e.ax + dx * t, e.ay + dy * t) - 3;
        const colU = (c: number) => [c / NCOL + 0.003, (c + 1) / NCOL - 0.003];
        const under = kind === 'pitched' ? 0.88 : 1; // the eaves' shade on the top of the wall
        const BASE = 0.66; // walls darker where they meet the ground
        if (nb >= 1) {
          const bl = e.L / nb;
          for (let k = 0; k < nb; k++) {
            const t0 = k * bl, t1 = (k + 1) * bl;
            for (let f = 0; f < floors; f++) {
              const hsh = hash(b.seed * 31 + ei * 977 + k * 13 + f * 7);
              let c: number = style === 'house' ? Col.plain : style === 'school' ? (hsh < 0.55 ? Col.window : hsh < 0.8 ? Col.window2 : Col.plain) : style === 'shop' ? (f === 0 ? (hsh < 0.75 ? Col.window : Col.door) : hsh < 0.5 ? Col.window2 : Col.plain) : (hsh < 0.3 ? Col.window : Col.plain);
              if (f === 0 && (style === 'school' || style === 'ind') && hash(b.seed * 7 + ei * 3 + k) < (style === 'ind' ? 0.12 : 0.1)) c = style === 'ind' ? Col.garage : Col.door;
              const [u0, u1] = colU(c);
              const y0 = base + f * fh, y1 = base + (f + 1) * fh;
              const b0 = f === 0 ? gAt(t0) : y0, b1 = f === 0 ? gAt(t1) : y0;
              const v0a = (b0 - y0) / fh, v0b = (b1 - y0) / fh;
              const lo = f === 0 ? BASE : 1, hi = f === floors - 1 ? under : 1;
              W.quad(P0(t0, b0), P0(t1, b1), P0(t1, y1), P0(t0, y1), [u0, v0a, u1, v0b, u1, 1, u0, 1], wallC, face, [lo, lo, hi, hi]);
            }
          }
        } else {
          const [u0, u1] = colU(Col.plain);
          W.quad(P0(0, gAt(0)), P0(e.L, gAt(e.L)), P0(e.L, eave), P0(0, eave), [u0, 0, u1, 0, u1, 1, u0, 1], wallC, face, [BASE, BASE, under, under]);
        }
        if (style === 'house' && wallH >= 18 && b.kind !== 1) {
          // tract houses here put the garage on the street side: the driveway's wall if the photo shows one, else the front
          const gWall = garageE >= 0 ? garageE : frontE;
          const F = edges[frontE >= 0 ? frontE : gWall];
          const role = ei === gWall ? 'garage' : ei === frontE ? 'front' : F && e.nx * F.nx + e.ny * F.ny < -0.7 ? 'back' : F ? 'side' : e.L > 60 ? 'back' : 'side';
          let drive = NaN;
          if (role === 'garage') { // the garage door sits where the driveway meets the wall (else at one end)
            const ts2: number[] = [];
            for (let t = 8; t < e.L - 8; t += 4) for (const o of [25, 45]) { const k2 = this.classAt(surf, e.ax + dx * t + e.nx * o, e.ay + dy * t + e.ny * o); if (k2 === C.drive || k2 === C.lot) { ts2.push(t); break; } }
            if (ts2.length) drive = ts2[Math.floor(ts2.length / 2)];
          }
          if (role === 'garage') this.stats.garages++;
          if (ei === 0) this.stats.houses++;
          houseOpenings(hs, { ax: e.ax, ay: e.ay, dx, dy, nx: e.nx, ny: e.ny, L: e.L }, role, base, prof, b.seed * 31 + ei * 977, drive, role === 'garage' && (frontE < 0 || frontE === gWall), wallC);
        }
        // above the eave line: gable ends, parapets, steps
        const [u0, u1] = colU(Col.plain);
        for (let k = 0; k < steps; k++) {
          const ta = ts[k], tb = ts[k + 1], ha = prof(ta), hb = prof(tb);
          if (ha - eave < 0.2 && hb - eave < 0.2) continue;
          W.quad(P0(ta, eave), P0(tb, eave), P0(tb, hb), P0(ta, ha), [u0, 0, u1, 0, u1, 1, u0, 1], wallC, face);
        }
        // parapet cap
        if (parapet && kind === 'flat') {
          const tA = [e.ax, base + H + parapet, e.ay], tB = [e.bx, base + H + parapet, e.by];
          const iA = [e.ax - e.nx * 2.5, base + H + parapet, e.ay - e.ny * 2.5], iB = [e.bx - e.nx * 2.5, base + H + parapet, e.by - e.ny * 2.5];
          trim.quad(tA, tB, iB, iA, [0, 0, 1, 0, 1, 1, 0, 1], capC, [0, 1, 0]);
          trim.quad([iA[0], base + H, iA[2]], [iB[0], base + H, iB[2]], iB, iA, [0, 0, 1, 0, 1, 1, 0, 1], wallC, [-e.nx, 0, -e.ny]);
        }
      }
      // scanned roofs: the roof's own colour, lighter or darker where the photo is (patches, panels, wear)
      const rc = (x: number, y: number): THREE.Color => {
        if (!naip) return roofC;
        const i = Math.max(0, Math.min(S.nx - 1, Math.floor((x - this.x0) / S.cell))), j = Math.max(0, Math.min(S.ny - 1, Math.floor((y - this.y0) / S.cell))), q = (j * S.nx + i) * 4;
        const l = (0.3 * naip.data[q] + 0.59 * naip.data[q + 1] + 0.11 * naip.data[q + 2]) / 255;
        return roofC.clone().multiplyScalar(Math.max(0.84, Math.min(1.12, l / Math.max(0.05, roofLum))));
      };
      // roof
      if (kind === 'flat' && !scanned) {
        const tris = triangulate(p);
        const y = base + H;
        for (const [a, bb, c] of tris) {
          const A = [p[a * 2], y, p[a * 2 + 1]], B = [p[bb * 2], y, p[bb * 2 + 1]], Cc = [p[c * 2], y, p[c * 2 + 1]];
          roofF.tri(A, B, Cc, [A[0] / 60, A[2] / 60], [B[0] / 60, B[2] / 60], [Cc[0] / 60, Cc[2] / 60], roofC, 1);
        }
      } else {
        const over = scanned ? (style === 'house' ? 4 : 0) : kind === 'pitched' ? (style === 'house' ? 5 : 3) : 0;
        const poly = over ? offsetPoly(p, over) : p;
        const lp: number[] = [];
        for (let i = 0; i < poly.length; i += 2) lp.push(...toL(poly[i], poly[i + 1]));
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (let i = 0; i < lp.length; i += 2) { u0 = Math.min(u0, lp[i]); u1 = Math.max(u1, lp[i]); v0 = Math.min(v0, lp[i + 1]); v1 = Math.max(v1, lp[i + 1]); }
        const g = scanned && area < 50000 ? 7.5 : 10, uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
        const ku0 = Math.floor((u0 - uc) / g), ku1 = Math.ceil((u1 - uc) / g), kv0 = Math.floor((v0 - vc) / g), kv1 = Math.ceil((v1 - vc) / g);
        const sloped = scanned ? style === 'house' : kind === 'pitched';
        const target = sloped ? roofP : roofF, us = sloped ? 1 / 30 : 1 / 60;
        const rtri = (A: number[], B: number[], Cc: number[], ua: number[], ub: number[], uc2: number[]) =>
          scanned ? target.triC(A, B, Cc, ua, ub, uc2, [rc(A[0], A[2]), rc(B[0], B[2]), rc(Cc[0], Cc[2])], 1) : target.tri(A, B, Cc, ua, ub, uc2, roofC, 1);
        const hAt = (u: number, v: number, cellU?: number, cellV?: number) => {
          if (kind === 'stepped' && cellU !== undefined && cellV !== undefined) { const [x, y] = toW(cellU, cellV); return roofAt(x, y); }
          const [x, y] = toW(u, v); return roofAt(x, y);
        };
        const vtx = (u: number, v: number, cu?: number, cv?: number) => { const [x, y] = toW(u, v); return [x, hAt(u, v, cu, cv), y]; };
        for (let ku = ku0; ku < ku1; ku++) for (let kv = kv0; kv < kv1; kv++) {
          const a0 = uc + ku * g, a1 = a0 + g, b0 = vc + kv * g, b1 = b0 + g;
          const cu = (a0 + a1) / 2, cv = (b0 + b1) / 2;
          const inside4 = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]].every(([u, v]) => inPoly(lp, u, v));
          let vertsInside = false;
          if (inside4) for (let i = 0; i < lp.length; i += 2) if (lp[i] > a0 && lp[i] < a1 && lp[i + 1] > b0 && lp[i + 1] < b1) { vertsInside = true; break; }
          if (inside4 && !vertsInside) {
            const A = vtx(a0, b0, cu, cv), B = vtx(a1, b0, cu, cv), Cc = vtx(a1, b1, cu, cv), D = vtx(a0, b1, cu, cv);
            const mid = hAt(cu, cv, cu, cv);
            const uvA = [a0 * us, b0 * us], uvB = [a1 * us, b0 * us], uvC = [a1 * us, b1 * us], uvD = [a0 * us, b1 * us];
            if (Math.abs((A[1] + Cc[1]) / 2 - mid) <= Math.abs((B[1] + D[1]) / 2 - mid)) { rtri(A, B, Cc, uvA, uvB, uvC); rtri(A, Cc, D, uvA, uvC, uvD); }
            else { rtri(A, B, D, uvA, uvB, uvD); rtri(B, Cc, D, uvB, uvC, uvD); }
            continue;
          }
          const q = clipRect(lp, a0, a1, b0, b1);
          if (!q) continue;
          for (const [a, bb, c] of triangulate(q)) {
            const A = vtx(q[a * 2], q[a * 2 + 1], cu, cv), B = vtx(q[bb * 2], q[bb * 2 + 1], cu, cv), Cc = vtx(q[c * 2], q[c * 2 + 1], cu, cv);
            rtri(A, B, Cc, [q[a * 2] * us, q[a * 2 + 1] * us], [q[bb * 2] * us, q[bb * 2 + 1] * us], [q[c * 2] * us, q[c * 2 + 1] * us]);
          }
        }
        // steps between roof levels
        if (levelGrid) for (const st2 of levelGrid.steps) trim.quad(st2[0], st2[1], st2[2], st2[3], [0, 0, 1, 0, 1, 1, 0, 1], wallC, st2[4]);
        // fascia board along the overhang
        if (over) {
          const m = poly.length / 2;
          for (let i = 0; i < m; i++) {
            const j = (i + 1) % m, ax = poly[i * 2], ay = poly[i * 2 + 1], bx = poly[j * 2], by = poly[j * 2 + 1];
            const L = Math.hypot(bx - ax, by - ay);
            if (L < 1) continue;
            const k = Math.max(1, Math.ceil(L / 10));
            const fn = [(ori * (by - ay)) / L, 0, (-ori * (bx - ax)) / L];
            for (let q = 0; q < k; q++) {
              const xa = ax + ((bx - ax) * q) / k, ya = ay + ((by - ay) * q) / k, xb = ax + ((bx - ax) * (q + 1)) / k, yb = ay + ((by - ay) * (q + 1)) / k;
              const ha = roofAt(xa, ya), hb = roofAt(xb, yb);
              trim.quad([xa, ha - 2, ya], [xb, hb - 2, yb], [xb, hb + 0.3, yb], [xa, ha + 0.3, ya], [0, 0, 1, 0, 1, 1, 0, 1], trimC, fn);
            }
          }
        }
      }
    }
    // materials
    const plasterN = tex(img.plasterN, false);
    const mk = (s: Style) => {
      const at = facadeAtlas(s, img.plaster);
      const m = new THREE.MeshStandardMaterial({
        map: tex(at.map, true, THREE.ClampToEdgeWrapping),
        emissiveMap: tex(at.lit, true, THREE.ClampToEdgeWrapping), emissive: 0xffffff, emissiveIntensity: 0,
        roughnessMap: tex(at.rm, false, THREE.ClampToEdgeWrapping), metalnessMap: tex(at.rm, false, THREE.ClampToEdgeWrapping), roughness: 1, metalness: 1,
        normalMap: plasterN, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true,
      });
      this.wallMats.push(m);
      return m;
    };
    const roofPM = new THREE.MeshStandardMaterial({ map: tex(shingles()), vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const roofFM = new THREE.MeshStandardMaterial({ map: tex(img.rough), vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
    const trimM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    const add = (s: Soup, m: THREE.Material) => {
      const g = s.build();
      if (!g) return;
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      this.group.add(mesh); this.solids.push(mesh);
    };
    for (const s of styles) add(walls[s], mk(s));
    add(roofP, roofPM); add(roofF, roofFM); add(trim, trimM);
    // houses' doors, windows and trim
    const gl = houseGlass();
    const glassM = new THREE.MeshStandardMaterial({ map: tex(gl.map, true, THREE.ClampToEdgeWrapping), emissiveMap: tex(gl.lit, true, THREE.ClampToEdgeWrapping), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.06, metalness: 0.55, envMapIntensity: 1.3 });
    const doorM = new THREE.MeshStandardMaterial({ map: tex(houseDoors(), true, THREE.ClampToEdgeWrapping), vertexColors: true, roughness: 0.55 });
    const lampM = new THREE.MeshStandardMaterial({ color: 0xf4efe2, emissive: 0xffd49a, emissiveIntensity: 0, roughness: 0.4 });
    this.wallMats.push(glassM, lampM);
    add(hs.trim, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })); add(hs.glass, glassM); add(hs.door, doorM); add(hs.lamp, lampM);
  }

  /**
   * Buildings exactly like the lidar map: every half-metre of scanned roof is a column straight down. Tops at the
   * scan's height (in 25 cm steps, so a sloped roof is a staircase, as in the map), sides where a neighbour is
   * lower; the outer sides go down into the ground as walls. Neighbouring equal cells merge into one face.
   * Tops take the roof's colour from the aerial photo, walls are stucco.
   */
  private buildVoxels(img: NearImages, naip: { data: Uint8ClampedArray } | null) {
    const G2 = this.roofG;
    if (!G2) return;
    const S = this.S, W = S.nx * 2, H = S.ny * 2, rs = S.cell / 2, Q = 2.5, n = W * H;
    const hq = new Int32Array(n);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const q = j * W + i, v = G2[q];
      if (v > 0 && this.inside(this.x0 + (i + 0.5) * rs, this.y0 + (j + 0.5) * rs)) hq[q] = Math.max(1, Math.round(v / Q));
    }
    // one roof = one connected patch: its own colours and its own floor level
    const comp = new Int32Array(n).fill(-1);
    const info: { base: number; top: THREE.Color; wall: THREE.Color; flat: boolean }[] = [];
    const HOUSE = ['#e2d5bd', '#d4c4a6', '#e8e1d2', '#cbbfa8', '#d9c6a4', '#cfc8b9', '#ece4d3', '#c2b59b', '#b9b2a2', '#dccbb0', '#c7c1b0', '#b8b49b', '#d8d6cf', '#efe9dc', '#c9a98a', '#bfa588'];
    const stack: number[] = [];
    for (let q0 = 0; q0 < n; q0++) {
      if (!hq[q0] || comp[q0] >= 0) continue;
      const id = info.length, cells: number[] = [];
      comp[q0] = id; stack.push(q0);
      while (stack.length) {
        const q = stack.pop()!; cells.push(q);
        const i = q % W, j = (q - i) / W;
        for (const [nq, ok] of [[q + 1, i + 1 < W], [q - 1, i > 0], [q + W, j + 1 < H], [q - W, j > 0]] as [number, boolean][]) if (ok && hq[nq] && comp[nq] < 0) { comp[nq] = id; stack.push(nq); }
      }
      let base = Infinity, rr = 0, gg = 0, bb = 0, c = 0, lo = Infinity, hi = -Infinity;
      for (const q of cells) {
        const i = q % W, j = (q - i) / W, x = this.x0 + (i + 0.5) * rs, y = this.y0 + (j + 0.5) * rs;
        base = Math.min(base, this.groundAt(x, y));
        lo = Math.min(lo, hq[q]); hi = Math.max(hi, hq[q]);
        if (naip) {
          const k = ((j >> 1) * S.nx + (i >> 1)) * 4, r = naip.data[k], g = naip.data[k + 1], b = naip.data[k + 2];
          if (r + g + b > 90 && !(g > r + 12 && g > b + 12)) { rr += r; gg += g; bb += b; c++; }
        }
      }
      let top = col('#7a716a');
      if (c >= 3) { // the photo's roof colour; summer sun bleaches it and glare / leaves tint it, so only warm hues keep theirs
        top = new THREE.Color().setRGB(rr / c / 255, gg / c / 255, bb / c / 255, THREE.SRGBColorSpace);
        const hsl = { h: 0, s: 0, l: 0 }; top.getHSL(hsl);
        const l = Math.max(0.2, Math.min(0.55, hsl.l * 0.8));
        if (hsl.h < 0.12 && hsl.s > 0.1) top.setHSL(hsl.h, Math.min(0.42, hsl.s * 1.2), l); else top.setHSL(0.08, 0.05, l);
      }
      const flat = cells.length > 1800 || (hi - lo) * Q < 12; // big or level: a flat commercial / school roof
      info.push({ base: base - 3, top, wall: col(HOUSE[Math.floor(hash(id * 7 + 3) * HOUSE.length)]), flat });
    }
    // 128 m chunks per material, so what's off screen isn't drawn
    const chunks = new Map<string, Soup>();
    const sp = (kind: 0 | 1 | 2, x: number, y: number) => {
      const k = kind + ':' + Math.floor((x - this.x0) / 1280) + ':' + Math.floor((y - this.y0) / 1280);
      let c = chunks.get(k); if (!c) chunks.set(k, (c = new Soup())); return c;
    };
    const X = (i: number) => this.x0 + i * rs, Y = (j: number) => this.y0 + j * rs;
    // tops: greedy rectangles of equal height
    const done = new Uint8Array(n);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const q = j * W + i;
      if (!hq[q] || done[q]) continue;
      const h = hq[q], cid = comp[q];
      let w = 1;
      while (i + w < W && hq[q + w] === h && !done[q + w] && comp[q + w] === cid) w++;
      let d = 1;
      grow: while (j + d < H) {
        for (let k = 0; k < w; k++) { const qq = (j + d) * W + i + k; if (hq[qq] !== h || done[qq] || comp[qq] !== cid) break grow; }
        d++;
      }
      for (let jj = 0; jj < d; jj++) for (let k = 0; k < w; k++) done[(j + jj) * W + i + k] = 1;
      const z = h * Q, x0 = X(i), x1 = X(i + w), y0 = Y(j), y1 = Y(j + d), I = info[cid];
      sp(I.flat ? 1 : 0, x0, y0).quad([x0, z, y0], [x1, z, y0], [x1, z, y1], [x0, z, y1], [x0 / 30, y0 / 30, x1 / 30, y0 / 30, x1 / 30, y1 / 30, x0 / 30, y1 / 30], I.top, [0, 1, 0]);
    }
    // sides: wherever the next cell is lower (a step of the roof) or not roof at all (an outside wall, into the ground)
    const side = (dir: 0 | 1 | 2 | 3) => { // 0 +x, 1 -x, 2 +y, 3 -y
      const alongY = dir < 2, di = dir === 0 ? 1 : dir === 1 ? -1 : 0, dj = dir === 2 ? 1 : dir === 3 ? -1 : 0;
      const outer = alongY ? W : H, inner = alongY ? H : W;
      for (let a = 0; a < outer; a++) {
        type Run = { s: number; e: number; top: number; bot: number; wall: boolean; cid: number };
        let run: Run | null = null;
        const flush = () => {
          if (!run) return;
          const I = info[run.cid], zt = run.top * Q, zb = run.wall ? I.base : run.bot * Q;
          const fx = alongY ? X(a + (dir === 0 ? 1 : 0)) : 0, fy = alongY ? 0 : Y(a + (dir === 2 ? 1 : 0));
          const P0 = alongY ? [fx, Y(run.s)] : [X(run.s), fy], P1 = alongY ? [fx, Y(run.e)] : [X(run.e), fy];
          const face = [di, 0, dj], L = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]), u0 = (alongY ? P0[1] : P0[0]) / 30;
          const s2 = sp(run.wall ? 2 : I.flat ? 1 : 0, P0[0], P0[1]);
          const c = run.wall ? I.wall : I.top;
          const sh = run.wall ? [0.7, 0.7, 0.95, 0.95] : [0.8, 0.8, 0.8, 0.8];
          s2.quad([P0[0], zb, P0[1]], [P1[0], zb, P1[1]], [P1[0], zt, P1[1]], [P0[0], zt, P0[1]], [u0, zb / 30, u0 + L / 30, zb / 30, u0 + L / 30, zt / 30, u0, zt / 30], c, face, sh);
          run = null;
        };
        for (let b = 0; b < inner; b++) {
          const i = alongY ? a : b, j = alongY ? b : a, q = j * W + i, h = hq[q];
          let cur: Run | null = null;
          if (h) {
            const ni = i + di, nj = j + dj, inside = ni >= 0 && nj >= 0 && ni < W && nj < H, nh = inside ? hq[nj * W + ni] : 0;
            if (!nh) cur = { s: b, e: b + 1, top: h, bot: 0, wall: true, cid: comp[q] };
            else if (nh < h) cur = { s: b, e: b + 1, top: h, bot: nh, wall: false, cid: comp[q] };
          }
          if (run && cur && run.top === cur.top && run.bot === cur.bot && run.wall === cur.wall && run.cid === cur.cid && run.e === b) { run.e = b + 1; continue; }
          flush(); run = cur;
        }
        flush();
      }
    };
    side(0); side(1); side(2); side(3);
    const plaster = tex(img.plaster), plasterN = tex(img.plasterN, false);
    const wallM = new THREE.MeshStandardMaterial({ map: plaster, normalMap: plasterN, normalScale: new THREE.Vector2(0.8, 0.8), vertexColors: true, roughness: 0.95 });
    const topM = new THREE.MeshStandardMaterial({ map: tex(shingles()), vertexColors: true, roughness: 0.85 });
    const flatM = new THREE.MeshStandardMaterial({ map: tex(img.rough), vertexColors: true, roughness: 0.95 });
    for (const [key, soup] of chunks) {
      const m = key[0] === '0' ? topM : key[0] === '1' ? flatM : wallM;
      const g = soup.build();
      if (!g) continue;
      this.stats.voxTris += g.attributes.position.count / 3;
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      this.group.add(mesh); this.solids.push(mesh);
    }
  }

  /** Distance from the nearest eave (non-gable) wall, negative outside past an eave; past a gable end the roof carries on (rake). */
  private eaveDist(x: number, y: number, p: number[], edges: { ax: number; ay: number; bx: number; by: number; gable: boolean }[]) {
    let de = Infinity, dAll = Infinity, nearestGable = false;
    for (const e of edges) {
      const d = segDist(x, y, e.ax, e.ay, e.bx, e.by);
      if (!e.gable && d < de) de = d;
      if (d < dAll) { dAll = d; nearestGable = e.gable; }
    }
    if (inPoly(p, x, y) || nearestGable) return de;
    return -de;
  }

  /** Stepped roofs: a 1 m grid along the building with a level per cell (lidar, smoothed), and the step walls. */
  private levelGrid(p: number[], toL: (x: number, y: number) => number[], toW: (u: number, v: number) => number[], sx: number[], sy: number[], sh: number[], levels: number[], base: number) {
    const lp: number[] = [];
    for (let i = 0; i < p.length; i += 2) lp.push(...toL(p[i], p[i + 1]));
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let i = 0; i < lp.length; i += 2) { u0 = Math.min(u0, lp[i]); u1 = Math.max(u1, lp[i]); v0 = Math.min(v0, lp[i + 1]); v1 = Math.max(v1, lp[i + 1]); }
    const g = 10, uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
    const ku0 = Math.floor((u0 - uc) / g), kv0 = Math.floor((v0 - vc) / g);
    const nu = Math.ceil((u1 - uc) / g) - ku0, nv = Math.ceil((v1 - vc) / g) - kv0;
    const lev = new Int8Array(nu * nv).fill(-1);
    const near = (h: number) => { let bi = 0; for (let q = 1; q < levels.length; q++) if (Math.abs(h - levels[q]) < Math.abs(h - levels[bi])) bi = q; return bi; };
    for (let k = 0; k < sh.length; k++) {
      const [u, v] = toL(sx[k], sy[k]);
      const i = Math.floor((u - uc) / g) - ku0, j = Math.floor((v - vc) / g) - kv0;
      if (i >= 0 && j >= 0 && i < nu && j < nv) lev[j * nu + i] = near(sh[k]);
    }
    // fill gaps and smooth: majority of the 3×3 neighbourhood, a few rounds
    let cnt = new Array(levels.length).fill(0);
    for (const v of lev) if (v >= 0) cnt[v]++;
    const common = cnt.indexOf(Math.max(...cnt));
    for (let round = 0; round < 3; round++) {
      const next = new Int8Array(lev);
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        cnt = new Array(levels.length).fill(0);
        let any = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= nu || b >= nv) continue;
          const v = lev[b * nu + a]; if (v >= 0) { cnt[v]++; any++; }
        }
        if (!any) { if (round === 2 && next[j * nu + i] < 0) next[j * nu + i] = common; continue; }
        const best = cnt.indexOf(Math.max(...cnt));
        if (lev[j * nu + i] < 0 || cnt[best] >= 6) next[j * nu + i] = best;
      }
      lev.set(next);
    }
    for (let q = 0; q < lev.length; q++) if (lev[q] < 0) lev[q] = common;
    const cellOf = (x: number, y: number) => {
      const [u, v] = toL(x, y);
      const i = Math.max(0, Math.min(nu - 1, Math.floor((u - uc) / g) - ku0)), j = Math.max(0, Math.min(nv - 1, Math.floor((v - vc) / g) - kv0));
      return lev[j * nu + i];
    };
    // step walls on cell edges between different levels (both cells inside the outline)
    const steps: [number[], number[], number[], number[], number[]][] = [];
    const ins = (i: number, j: number) => inPoly(lp, uc + (ku0 + i + 0.5) * g, vc + (kv0 + j + 0.5) * g);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      if (!ins(i, j)) continue;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        const a = i + di, b = j + dj;
        if (a >= nu || b >= nv || !ins(a, b)) continue;
        const la = lev[j * nu + i], lb = lev[b * nu + a];
        if (la === lb) continue;
        const lo = Math.min(levels[la], levels[lb]), hi = Math.max(levels[la], levels[lb]);
        const ue = uc + (ku0 + i + 1) * g, ve = vc + (kv0 + j + 1) * g;
        const [p0u, p0v, p1u, p1v] = di ? [ue, ve - g, ue, ve] : [ue - g, ve, ue, ve];
        const [ax, ay] = toW(p0u, p0v), [bx, by] = toW(p1u, p1v);
        const toward = levels[la] < levels[lb] ? -1 : 1; // the wall faces the lower cell
        const [fx, fy] = toW(di * toward, dj * toward);
        steps.push([[ax, 0, ay], [bx, 0, by], [bx, 0, by], [ax, 0, ay], [fx, 0, fy]]);
        const last = steps[steps.length - 1];
        last[0][1] = base + lo; last[1][1] = base + lo; last[2][1] = base + hi; last[3][1] = base + hi;
      }
    }
    return { at: (x: number, y: number) => levels[cellOf(x, y)], steps };
  }

  /* ---------------------------------------------------------------- fences, lamps, bleachers */
  /** From the lidar (lidar_detail.py): backyard fences and walls, street / lot / field lights; shrubs are handed to the renderer. */
  private buildDetail(F: Feature[]) {
    const D = this.S.detail;
    if (!D) return;
    const H = (x: number, y: number) => this.groundAt(x, y);
    const wood = new Soup(), metal = new Soup(), lens = new Soup();
    const uvq = [0, 0, 1, 0, 1, 1, 0, 1];
    /** A box along (ax,ay)→(bx,by), half-width w, from z0 to z1 at each end (follows the ground). */
    const beam = (s: Soup, ax: number, ay: number, bx: number, by: number, w: number, za0: number, za1: number, zb0: number, zb1: number, c: THREE.Color, uL = 1, glow?: Soup) => {
      const L = Math.hypot(bx - ax, by - ay) || 1, nx = (-(by - ay) / L) * w, ny = ((bx - ax) / L) * w, ex = ((bx - ax) / L) * w, ey = ((by - ay) / L) * w;
      const A = [ax - ex, ay - ey], B = [bx + ex, by + ey];
      const sides: [number, number, number][] = [[nx, ny, 1], [-nx, -ny, -1]];
      for (const [ox, oy] of sides) s.quad([A[0] + ox, za0, A[1] + oy], [B[0] + ox, zb0, B[1] + oy], [B[0] + ox, zb1, B[1] + oy], [A[0] + ox, za1, A[1] + oy], [0, 0, uL, 0, uL, 1, 0, 1], c, [ox, 0, oy]);
      s.quad([A[0] + nx, za1, A[1] + ny], [B[0] + nx, zb1, B[1] + ny], [B[0] - nx, zb1, B[1] - ny], [A[0] - nx, za1, A[1] - ny], uvq, c, [0, 1, 0]);
      (glow ?? s).quad([A[0] + nx, za0, A[1] + ny], [B[0] + nx, zb0, B[1] + ny], [B[0] - nx, zb0, B[1] - ny], [A[0] - nx, za0, A[1] - ny], uvq, glow ? WHITE : c, [0, -1, 0]);
      for (const [px, py, sx] of [[A[0], A[1], -1], [B[0], B[1], 1]] as const) {
        const z0 = sx < 0 ? za0 : zb0, z1 = sx < 0 ? za1 : zb1;
        s.quad([px + nx, z0, py + ny], [px - nx, z0, py - ny], [px - nx, z1, py - ny], [px + nx, z1, py + ny], uvq, c, [sx * ex, 0, sx * ey]);
      }
    };
    const WHITE = new THREE.Color(1, 1, 1);
    // ---- fences: boards both faces, two rails and a post every bay on the back, a cap on top
    const woodC = [col('#9a8068'), col('#a58a6c'), col('#8d8276'), col('#b09474'), col('#7f7468')], railC = col('#7a6a58'), blockC = col('#c9b99d'), capC = col('#b5a68c');
    for (const [x0, y0, x1, y1, h, wall] of D.fences) {
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 10) continue;
      const ux = (x1 - x0) / L, uy = (y1 - y0) / L, nx = -uy, ny = ux;
      const tint = woodC[Math.floor(hash(Math.round(x0 * 3 + y1)) * woodC.length)];
      const bays = Math.max(1, Math.ceil(L / 24));
      let built = 0;
      for (let k = 0; k < bays; k++) {
        const t0 = (L * k) / bays, t1 = (L * (k + 1)) / bays;
        const ax = x0 + ux * t0, ay = y0 + uy * t0, bx = x0 + ux * t1, by = y0 + uy * t1;
        if (!this.inside(ax, ay) || !this.inside(bx, by)) continue;
        const ga = H(ax, ay), gb = H(bx, by);
        if (wall) {
          beam(metal, ax, ay, bx, by, 1.0, ga - 3, ga + h, gb - 3, gb + h, blockC);
          beam(metal, ax, ay, bx, by, 1.4, ga + h, ga + h + 0.8, gb + h, gb + h + 0.8, capC);
          built++; continue;
        }
        for (const sd of [1, -1]) {
          const ox = nx * 0.15 * sd, oy = ny * 0.15 * sd;
          wood.quad([ax + ox, ga - 3, ay + oy], [bx + ox, gb - 3, by + oy], [bx + ox, gb + h, by + oy], [ax + ox, ga + h, ay + oy], [t0 / 8.4, 0, t1 / 8.4, 0, t1 / 8.4, 1, t0 / 8.4, 1], tint, [sd * nx, 0, sd * ny]);
        }
        wood.quad([ax + nx * 0.3, ga + h, ay + ny * 0.3], [bx + nx * 0.3, gb + h, by + ny * 0.3], [bx - nx * 0.3, gb + h, by - ny * 0.3], [ax - nx * 0.3, ga + h, ay - ny * 0.3], [0, 0, 0.1, 0, 0.1, 0.1, 0, 0.1], tint, [0, 1, 0]);
        for (const rz of [3, h - 4]) beam(wood, ax - nx * 0.55, ay - ny * 0.55, bx - nx * 0.55, by - ny * 0.55, 0.2, ga + rz, ga + rz + 0.9, gb + rz, gb + rz + 0.9, railC, (t1 - t0) / 8.4);
        beam(wood, ax - nx * 0.75, ay - ny * 0.75, ax - nx * 0.75 + ux * 0.01, ay - ny * 0.75 + uy * 0.01, 0.45, ga - 2, ga + h + 0.4, ga - 2, ga + h + 0.4, railC);
        built++;
      }
      if (built) this.stats.fences++;
    }
    // ---- lights: cobra-head on an arm over the street, twin shoebox heads in the lots, floodlight banks on masts
    const pole = col('#8c9094'), head = col('#5b6066'), mastC = col('#77797c');
    const fields = F.filter((f) => (f.k === 'pitch' || f.k === 'track') && f.g === 'poly').map((f) => { let cx = 0, cy = 0; const n = f.c.length / 2; for (let i = 0; i < n; i++) { cx += f.c[i * 2] / n; cy += f.c[i * 2 + 1] / n; } return [cx, cy]; });
    const cyl = (x: number, y: number, r0: number, r1: number, z0: number, z1: number, c: THREE.Color) => {
      const n = 8;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * 6.283, a1 = ((i + 1) / n) * 6.283;
        metal.quad([x + Math.cos(a0) * r0, z0, y + Math.sin(a0) * r0], [x + Math.cos(a1) * r0, z0, y + Math.sin(a1) * r0], [x + Math.cos(a1) * r1, z1, y + Math.sin(a1) * r1], [x + Math.cos(a0) * r1, z1, y + Math.sin(a0) * r1], uvq, c, [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)]);
      }
    };
    for (const [x, y, h, type, ang] of D.lights) {
      if (!this.inside(x, y)) continue;
      const g = H(x, y), top = g + h; this.poles.push({ x, y, r: type === 2 ? 3.1 : type === 1 ? 1.55 : 1.35, h });
      if (type === 2) {
        let a = 0, best = Infinity;
        for (const [fx, fy] of fields) { const d = Math.hypot(fx - x, fy - y); if (d < best) { best = d; a = Math.atan2(fy - y, fx - x); } }
        cyl(x, y, 3.2, 2.0, g - 2, top - 6, mastC);
        const cx = x + Math.cos(a) * 3, cy = y + Math.sin(a) * 3, px = -Math.sin(a), py = Math.cos(a);
        beam(metal, cx - px * 12, cy - py * 12, cx + px * 12, cy + py * 12, 0.6, top - 7, top - 6, top - 7, top - 6, mastC);
        for (let row = 0; row < 3; row++) for (let k = -2; k <= 2; k++) {
          const hx = cx + px * k * 5 + Math.cos(a) * 1.5, hy = cy + py * k * 5 + Math.sin(a) * 1.5, z = top - 6 + row * 3.4;
          beam(metal, hx - Math.cos(a) * 1.2, hy - Math.sin(a) * 1.2, hx + Math.cos(a) * 1.2, hy + Math.sin(a) * 1.2, 1.5, z, z + 2.8, z, z + 2.8, head, 1, lens);
        }
        this.lamps.push({ x: x + Math.cos(a) * 60, y: y + Math.sin(a) * 60, h: g, a });
      } else if (type === 1) {
        cyl(x, y, 1.6, 1.1, g - 2, top - 1, pole);
        for (const sd of [1, -1]) {
          const hx = x + sd * 3.2, hy = y;
          beam(metal, hx - 3, hy, hx + 3, hy, 2.6, top - 1.6, top, top - 1.6, top, head, 1, lens);
        }
        this.lamps.push({ x, y, h: g, a: 0 });
      } else {
        cyl(x, y, 1.4, 0.8, g - 2, top, pole);
        const ex = x + Math.cos(ang) * 17, ey = y + Math.sin(ang) * 17;
        beam(metal, x, y, ex, ey, 0.45, top - 1.2, top - 0.3, top + 1.2, top + 2.1, pole);
        const hx = ex + Math.cos(ang) * 3, hy = ey + Math.sin(ang) * 3;
        beam(metal, ex - Math.cos(ang) * 1, ey - Math.sin(ang) * 1, hx, hy, 1.6, top + 0.6, top + 2.4, top + 0.8, top + 2.2, head, 1, lens);
        this.lamps.push({ x: ex, y: ey, h: g, a: ang });
      }
      this.stats.lights++;
    }
    // ---- shrubs: the renderer plants these with the trees (same impostor system)
    if (!this.vegOn) for (let i = 0; i < D.shrubs.length; i += 3) if (this.inside(D.shrubs[i], D.shrubs[i + 1])) this.shrubs.push(D.shrubs[i], D.shrubs[i + 1], D.shrubs[i + 2]);
    this.stats.shrubs = this.shrubs.length / 3;
    const woodM = new THREE.MeshStandardMaterial({ map: tex(fenceBoards()), vertexColors: true, roughness: 0.92, metalness: 0 });
    const metalM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 });
    const lensM = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, emissive: 0xffe6b0, emissiveIntensity: 0, roughness: 0.3 });
    this.wallMats.push(lensM);
    for (const [s, m] of [[wood, woodM], [metal, metalM], [lens, lensM]] as const) {
      const g = s.build();
      if (!g) continue;
      const o = new THREE.Mesh(g, m);
      o.castShadow = m !== lensM; o.receiveShadow = true; o.matrixAutoUpdate = false;
      this.group.add(o);
    }
  }

  private buildExtras(F: Feature[]) {
    const solid = new Soup(), mesh = new Soup();
    const post = col('#8f949a'), lampC = col('#4d5258'), alu = col('#b8bcc0'), dark = col('#6f7378');
    const H = (x: number, y: number) => this.groundAt(x, y);
    const box = (x: number, y: number, hw: number, h0: number, h1: number, c: THREE.Color) => {
      const a = [[x - hw, y - hw], [x + hw, y - hw], [x + hw, y + hw], [x - hw, y + hw]];
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = a[i], [bx, by] = a[(i + 1) % 4];
        solid.quad([ax, h0, ay], [bx, h0, by], [bx, h1, by], [ax, h1, ay], [0, 0, 1, 0, 1, 1, 0, 1], c, [(ax + bx) / 2 - x, 0, (ay + by) / 2 - y]);
      }
      solid.quad([a[0][0], h1, a[0][1]], [a[1][0], h1, a[1][1]], [a[2][0], h1, a[2][1]], [a[3][0], h1, a[3][1]], [0, 0, 1, 0, 1, 1, 0, 1], c, [0, 1, 0]);
    };
    // chain-link fences: mesh panels, posts every ≤ 3 m, a top rail
    for (const f of F) {
      if (f.k !== 'fence' || f.c.length < 4) continue;
      const c = f.g === 'poly' ? [...openRing(f.c), f.c[0], f.c[1]] : f.c;
      const pts = resample(c, 30);
      for (let i = 0; i < pts.length / 4; i++) {
        const x = pts[i * 4], y = pts[i * 4 + 1];
        if (!this.inside(x, y)) continue;
        const h = H(x, y);
        box(x, y, 0.35, h - 1, h + 19, post);
        if (i + 1 < pts.length / 4) {
          const bx = pts[i * 4 + 4], by = pts[i * 4 + 5], hb = H(bx, by), L = Math.hypot(bx - x, by - y);
          if (!this.inside(bx, by) || L < 0.5) continue;
          mesh.quad([x, h, y], [bx, hb, by], [bx, hb + 18, by], [x, h + 18, y], [0, 0, L / 1.6, 0, L / 1.6, 18 / 1.6, 0, 18 / 1.6], post);
          const nx = -(by - y) / L * 0.25, ny = (bx - x) / L * 0.25;
          solid.quad([x - nx, h + 18, y - ny], [bx - nx, hb + 18, by - ny], [bx + nx, hb + 18.5, by + ny], [x + nx, h + 18.5, y + ny], [0, 0, 1, 0, 1, 1, 0, 1], post, [0, 1, 0]);
        }
      }
    }
    // lamps from the map
    for (const f of F) {
      if (f.k !== 'lamp' || f.g !== 'pt') continue;
      const [x, y] = f.c;
      if (!this.inside(x, y)) continue;
      const h = H(x, y);
      box(x, y, 0.9, h - 1, h + 2, dark);
      box(x, y, 0.6, h, h + 75, lampC);
      solid.quad([x - 4, h + 74, y - 1.6], [x + 4, h + 74, y - 1.6], [x + 4, h + 74, y + 1.6], [x - 4, h + 74, y + 1.6], [0, 0, 1, 0, 1, 1, 0, 1], col('#f4f1e6'), [0, -1, 0]);
      box(x, y, 2.2, h + 74, h + 76, lampC);
    }
    // bleachers: rows stepping up from the low (front) side to the lidar height
    const S = this.S;
    for (const st of this.w.stands) {
      const p = openRing(st);
      if (p.length < 6) continue;
      let cx = 0, cy = 0; for (let i = 0; i < p.length; i += 2) { cx += p[i]; cy += p[i + 1]; } cx /= p.length / 2; cy /= p.length / 2;
      if (!this.inside(cx, cy)) continue;
      const th = mainAxis(p), cs = Math.cos(th), sn = Math.sin(th);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (let i = 0; i < p.length; i += 2) { const u = p[i] * cs + p[i + 1] * sn, v = -p[i] * sn + p[i + 1] * cs; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const W = (u: number, v: number) => [u * cs - v * sn, u * sn + v * cs];
      // which long side is higher in the lidar
      let hiA = 0, nA = 0, hiB = 0, nB = 0;
      const top: number[] = [];
      for (let u = u0; u <= u1; u += 10) for (let v = v0; v <= v1; v += 10) {
        const [x, y] = W(u, v);
        const i = Math.floor((x - this.x0) / S.cell), j = Math.floor((y - this.y0) / S.cell);
        if (i < 0 || j < 0 || i >= S.nx || j >= S.ny || !inPoly(p, x, y)) continue;
        const rel = S.top[j * S.nx + i] - S.ground[j * S.nx + i];
        top.push(rel);
        if (v < (v0 + v1) / 2) { hiA += rel; nA++; } else { hiB += rel; nB++; }
      }
      if (top.length < 4) continue;
      const Ht = Math.max(8, Math.min(90, pct(top, 0.92)));
      const frontLow = (nA ? hiA / nA : 0) < (nB ? hiB / nB : 0); // true: v0 side is the front
      const depth = v1 - v0, rows = Math.max(2, Math.round(depth / 8));
      const g0 = Math.min(...[W(u0, v0), W(u1, v1), W(u0, v1), W(u1, v0)].map(([x, y]) => H(x, y)));
      for (let k = 0; k < rows; k++) {
        const va = frontLow ? v0 + (depth * k) / rows : v1 - (depth * (k + 1)) / rows, vb = va + depth / rows;
        const h = g0 + (Ht * (k + 1)) / rows;
        const c = [W(u0, va), W(u1, va), W(u1, vb), W(u0, vb)];
        solid.quad([c[0][0], h, c[0][1]], [c[1][0], h, c[1][1]], [c[2][0], h, c[2][1]], [c[3][0], h, c[3][1]], [0, 0, 1, 0, 1, 1, 0, 1], k % 2 ? alu : col('#c8ccd0'), [0, 1, 0]);
        // riser on the front of this row
        const fv = frontLow ? va : vb, [ax, ay] = W(u0, fv), [bx, by] = W(u1, fv);
        const [fx, fy] = W(0, frontLow ? -1 : 1);
        solid.quad([ax, h - Ht / rows, ay], [bx, h - Ht / rows, by], [bx, h, by], [ax, h, ay], [0, 0, 1, 0, 1, 1, 0, 1], dark, [fx, 0, fy]);
      }
      // back and side panels
      const bv = frontLow ? v1 : v0, [ax, ay] = W(u0, bv), [bx, by] = W(u1, bv), [fx, fy] = W(0, frontLow ? 1 : -1);
      solid.quad([ax, g0, ay], [bx, g0, by], [bx, g0 + Ht, by], [ax, g0 + Ht, ay], [0, 0, 1, 0, 1, 1, 0, 1], dark, [fx, 0, fy]);
      for (const u of [u0, u1]) {
        const [a1, a2] = W(u, frontLow ? v0 : v1), [b1, b2] = W(u, frontLow ? v1 : v0), [sx2, sy2] = W(u === u0 ? -1 : 1, 0);
        solid.quad([a1, g0, a2], [b1, g0, b2], [b1, g0 + Ht, b2], [a1, g0 + Ht / rows, a2], [0, 0, 1, 0, 1, 1, 0, 1], dark, [sx2, 0, sy2]);
      }
    }
    const sm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
    const fm = new THREE.MeshStandardMaterial({ map: tex(chainLink()), color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 });
    for (const [s, m, isSolid] of [[solid, sm, true], [mesh, fm, false]] as const) {
      const g = s.build();
      if (!g) continue;
      const o = new THREE.Mesh(g, m);
      o.castShadow = isSolid; o.receiveShadow = isSolid; o.matrixAutoUpdate = false;
      this.group.add(o);
    }
  }
}

/** Weathered wood fence boards: a strip of vertical pickets (u runs along the fence, v up it). */
function fenceBoards(): HTMLCanvasElement {
  const c = canvas(256, 128), g = c.getContext('2d')!;
  let r = 97; const rnd = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const BW = 256 / 6;
  for (let i = 0; i < 6; i++) {
    const x = i * BW, k = 0.86 + rnd() * 0.26;
    g.fillStyle = `rgb(${Math.round(176 * k)},${Math.round(150 * k)},${Math.round(122 * k)})`; g.fillRect(x, 0, BW, 128);
    for (let s = 0; s < 14; s++) { // grain
      g.strokeStyle = `rgba(${rnd() < 0.5 ? '70,50,35' : '230,215,195'},${0.06 + rnd() * 0.1})`; g.lineWidth = 0.6 + rnd() * 1.4;
      const gx = x + 3 + rnd() * (BW - 6); g.beginPath(); g.moveTo(gx, 0); g.bezierCurveTo(gx + rnd() * 3 - 1.5, 40, gx + rnd() * 3 - 1.5, 90, gx + rnd() * 2 - 1, 128); g.stroke();
    }
    if (rnd() < 0.5) { g.fillStyle = 'rgba(60,40,25,0.45)'; g.beginPath(); g.ellipse(x + 8 + rnd() * (BW - 16), 15 + rnd() * 98, 2 + rnd() * 2, 3 + rnd() * 3, 0, 0, 6.283); g.fill(); }
    g.fillStyle = 'rgba(25,18,12,0.75)'; g.fillRect(x, 0, 2, 128); // the gap between boards
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 2, 0, 2, 128);
  }
  const gr = g.createLinearGradient(0, 128, 0, 96); // splashed dirt at the foot, sun-bleached top
  gr.addColorStop(0, 'rgba(45,35,25,0.55)'); gr.addColorStop(1, 'rgba(45,35,25,0)');
  g.fillStyle = gr; g.fillRect(0, 96, 256, 32);
  g.fillStyle = 'rgba(255,250,240,0.10)'; g.fillRect(0, 0, 256, 10);
  return c;
}

/** Separable box blur (radius r pixels). */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), k = 1 / (2 * r + 1);
  for (let j = 0; j < h; j++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += src[j * w + Math.min(w - 1, Math.max(0, i))];
    for (let i = 0; i < w; i++) {
      tmp[j * w + i] = acc * k;
      acc += src[j * w + Math.min(w - 1, i + r + 1)] - src[j * w + Math.max(0, i - r)];
    }
  }
  for (let i = 0; i < w; i++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) acc += tmp[Math.min(h - 1, Math.max(0, j)) * w + i];
    for (let j = 0; j < h; j++) {
      out[j * w + i] = acc * k;
      acc += tmp[Math.min(h - 1, j + r + 1) * w + i] - tmp[Math.max(0, j - r) * w + i];
    }
  }
  return out;
}
/** A track mapped as a closed line around a field (not a small area such as a sprint strip). */
function isRing(f: Feature) {
  if (f.g !== 'poly') return false;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < f.c.length; i += 2) { x0 = Math.min(x0, f.c[i]); x1 = Math.max(x1, f.c[i]); y0 = Math.min(y0, f.c[i + 1]); y1 = Math.max(y1, f.c[i + 1]); }
  return Math.min(x1 - x0, y1 - y0) > 300;
}
/** Dominant direction of a polygon's edges (length-weighted, mod 90°). */
function mainAxis(p: number[]): number {
  let sx = 0, sy = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, dx = p[j * 2] - p[i * 2], dy = p[j * 2 + 1] - p[i * 2 + 1], L = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    sx += L * Math.cos(4 * a); sy += L * Math.sin(4 * a);
  }
  let th = Math.atan2(sy, sx) / 4;
  // pick the axis (th or th + 90°) along which the polygon is longer
  const cs = Math.cos(th), sn = Math.sin(th);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { const u = p[i] * cs + p[i + 1] * sn, v = -p[i] * sn + p[i + 1] * cs; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  if (v1 - v0 > u1 - u0) th += Math.PI / 2;
  return th;
}
/** A polyline offset sideways by `o` along its left normal (−dy, dx), mitred. */
function offsetLine(c: number[], o: number): number[] {
  if (!o) return c;
  const n = c.length / 2, out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    let nx = 0, ny = 0;
    for (const [s, e] of [[a, i], [i, b]]) {
      if (s === e) continue;
      const dx = c[e * 2] - c[s * 2], dy = c[e * 2 + 1] - c[s * 2 + 1], L = Math.hypot(dx, dy) || 1;
      nx += -dy / L; ny += dx / L;
    }
    const L = Math.hypot(nx, ny) || 1;
    nx /= L; ny /= L;
    // mitre: divide by cos of the half-angle against one segment's normal
    let k = 1;
    if (i > 0 && i < n - 1) {
      const dx = c[b * 2] - c[i * 2], dy = c[b * 2 + 1] - c[i * 2 + 1], l2 = Math.hypot(dx, dy) || 1;
      k = Math.min(2, 1 / Math.max(0.5, nx * (-dy / l2) + ny * (dx / l2)));
    }
    out.push(c[i * 2] + nx * o * k, c[i * 2 + 1] + ny * o * k);
  }
  return out;
}
/** Points every `step` of distance along a polyline (the first `start` in), with left unit normals: x, y, nx, ny. */
function along(c: number[], step: number, start: number): number[] {
  const out: number[] = [];
  let next = start, run = 0;
  for (let i = 0; i + 3 < c.length; i += 2) {
    const ax = c[i], ay = c[i + 1], bx = c[i + 2], by = c[i + 3], L = Math.hypot(bx - ax, by - ay);
    if (L < 1e-6) continue;
    while (next <= run + L) { const t = (next - run) / L; out.push(ax + (bx - ax) * t, ay + (by - ay) * t, -(by - ay) / L, (bx - ax) / L); next += step; }
    run += L;
  }
  return out;
}
/** Points every ≤ `step` along a polyline, each with its left unit normal: x, y, nx, ny. */
function resample(c: number[], step: number): number[] {
  const out: number[] = [];
  const n = c.length / 2;
  for (let i = 0; i + 1 < n; i++) {
    const ax = c[i * 2], ay = c[i * 2 + 1], bx = c[i * 2 + 2], by = c[i * 2 + 3], L = Math.hypot(bx - ax, by - ay);
    if (L < 1e-6) continue;
    const nx = -(by - ay) / L, ny = (bx - ax) / L, k = Math.max(1, Math.ceil(L / step));
    for (let q = 0; q < k; q++) out.push(ax + ((bx - ax) * q) / k, ay + ((by - ay) * q) / k, nx, ny);
    if (i + 2 === n) out.push(bx, by, nx, ny);
  }
  return out;
}
