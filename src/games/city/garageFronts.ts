/**
 * The fronts of the garages found on the map (garageSpots.ts): a sectional door in its frame, set on whatever wall is
 * really there. Google's city has walls up to a metre or two off the map's outline, and lumpy: each front is measured
 * against it once (a few rays), and stands just clear of it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FRONTS, type Garage } from './garages';
import { DOORS } from './garageSpots';
import { drives } from './holes';

type Kind = keyof typeof DOORS;
const KINDS = Object.keys(DOORS) as Kind[];
export const RECESS = 0.8, JAMB = 2.2;
const HEAD = 2.6, MAX = 260;
const PAINTS = ['#f1efe9', '#ece6d8', '#f4f4f2', '#d9cfbd', '#cbbfa9', '#e6e3dc', '#8d8577', '#5b5f63', '#3d3833'], WOOD = ['#7b4a2a', '#5d3a24', '#8a5a35', '#4a3122'], STEEL = ['#c3c7c9', '#a9b4ba', '#8fa3ad', '#d5d3cc', '#7d8a78'];
const TRIM = ['#f2f0ea', '#e7e0d0', '#f5f5f3', '#d8d0c0', '#6f675c', '#3f3a35'];

/** What a garage's doors look like. */
export function looks(g: Garage, i: number) {
  const s = g.spec.own!.style, w = (g.doors[i].v1 - g.doors[i].v0) / 10, kind = KINDS.find((k) => Math.abs(DOORS[k].w - w) < 0.1) ?? 'one';
  const look = kind === 'shop' ? 'roller' : s < 0.5 ? 'panel' : s < 0.8 ? 'glass' : 'wood', P = look === 'roller' ? STEEL : look === 'wood' ? WOOD : PAINTS;
  const t = (s * 97) % 1;
  return { kind, look, color: P[Math.floor(t * P.length)], trim: look === 'roller' ? '#6b7075' : TRIM[Math.floor(((s * 31) % 1) * TRIM.length)] } as const;
}
export type Look = ReturnType<typeof looks>['look'];

/** A door's picture, whole: its sections, panels and shadows, in greys to take a paint. */
function doorMap(kind: Kind, look: Look) {
  const { w, h } = DOORS[kind], S = 200, W = Math.round(w * S), H = Math.round(h * S), c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, W, H);
  const shade = (x: number, y: number, a: number, b: number, v: number, o = 1) => { g.fillStyle = `rgba(${v},${v},${v},${o})`; g.fillRect(x, y, a, b); };
  if (look === 'roller') for (let y = 0; y < H; y += 15) { const G = g.createLinearGradient(0, y, 0, y + 15); G.addColorStop(0, '#8d8d8d'); G.addColorStop(0.25, '#f2f2f2'); G.addColorStop(0.7, '#dcdcdc'); G.addColorStop(1, '#6f6f6f'); g.fillStyle = G; g.fillRect(0, y, W, 15); }
  else for (let r = 0; r < 4; r++) {
    const y = (r * H) / 4, sh = H / 4;
    if (look === 'wood') {
      for (let x = 0; x < W; x += 24) { const v = 205 + ((x * 7919 + r * 131) % 50); shade(x, y, 24, sh, v); shade(x, y, 2, sh, 90, 0.6); for (let k = 0; k < 5; k++) shade(x + 3 + ((k * 37 + x) % 18), y, 1, sh, 120, 0.18); }
    } else {
      const n = Math.round(w / 0.62), pw = W / n;
      for (let i = 0; i < n; i++) {
        const x = i * pw + 14, yy = y + 16, a = pw - 28, b = sh - 32;
        if (look === 'glass' && r === 0) { // a row of windows
          const G = g.createLinearGradient(x, yy, x + a, yy + b); G.addColorStop(0, '#39434c'); G.addColorStop(0.5, '#5d6c78'); G.addColorStop(0.52, '#2b333a'); G.addColorStop(1, '#171c20'); g.fillStyle = G; g.fillRect(x, yy, a, b);
          shade(x - 3, yy - 3, a + 6, 3, 160); shade(x - 3, yy + b, a + 6, 3, 255);
          continue;
        }
        shade(x, yy, a, 4, 150); shade(x, yy, 4, b, 175); shade(x, yy + b - 4, a, 4, 255); shade(x + a - 4, yy, 4, b, 252); // pressed in, its face raised again
        shade(x + 12, yy + 12, a - 24, b - 24, 250); shade(x + 12, yy + b - 14, a - 24, 3, 165); shade(x + a - 15, yy + 12, 3, b - 24, 185);
      }
    }
    if (r) { shade(0, y - 3, W, 3, 120); shade(0, y, W, 3, 60, 0.8); shade(0, y + 3, W, 4, 170, 0.6); }
  }
  shade(0, H - 8, W, 8, 45); // the rubber along its foot
  const G = g.createLinearGradient(0, 0, 0, 40); G.addColorStop(0, 'rgba(0,0,0,0.45)'); G.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = G; g.fillRect(0, 0, W, 40); // under the frame
  if (look !== 'roller') { shade(W / 2 - 22, H * 0.79, 44, 7, 70); shade(W / 2 - 22, H * 0.79 - 2, 44, 2, 255, 0.7); } // a handle
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

const maps = new Map<string, THREE.Texture>(), paints = new Map<string, THREE.MeshStandardMaterial>();
const mapOf = (kind: Kind, look: Look) => { const k = kind + look; let t = maps.get(k); if (!t) maps.set(k, (t = doorMap(kind, look))); return t; };
/** One door's own material (for the moving one: the standing ones are drawn together). */
export function doorPaint(kind: Kind, look: Look, color: string) {
  const k = kind + look + color;
  let m = paints.get(k);
  if (!m) paints.set(k, (m = new THREE.MeshStandardMaterial({ map: mapOf(kind, look), color, roughness: look === 'wood' ? 0.7 : 0.5, metalness: look === 'roller' ? 0.35 : 0 })));
  return m;
}

/** The frame round a door: two posts and a head, deep enough to meet a wall that isn't quite straight. */
function frameGeo(kind: Kind) {
  const w = DOORS[kind].w * 10, h = DOORS[kind].h * 10, box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return mergeGeometries([box(-14, 0.5, -12, h, w / 2, w / 2 + JAMB), box(-14, 0.5, -12, h, -w / 2 - JAMB, -w / 2), box(-14, 0.7, h, h + HEAD, -w / 2 - JAMB - 0.3, w / 2 + JAMB + 0.3), box(-14, 1.1, h + HEAD, h + HEAD + 0.5, -w / 2 - JAMB - 0.6, w / 2 + JAMB + 0.6)])!;
}
function doorGeo(kind: Kind) {
  const w = DOORS[kind].w * 10, h = DOORS[kind].h * 10, g = new THREE.BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('position', new THREE.Float32BufferAttribute([-RECESS, -1.5, w / 2, -RECESS, -1.5, -w / 2, -RECESS, h, -w / 2, -RECESS, h, w / 2], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([1, 0, 0, 0, 0, 1, 1, 1], 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
  return g;
}

/** Where a front is measured: the renderer's rays. `wall`: how far out of the map's wall something stands at (v along it, h up), up to `reach` out; `floor`: the ground you'd walk on. */
export interface Probe {
  /** Can this one be measured yet? 'flat': the wall is our own, right on the outline. */
  ready(g: Garage): 'wait' | 'flat' | 'scan';
  floor(x: number, y: number): number;
  /** Its smooth height there, whatever stands on it. */
  bare(x: number, y: number): number;
  /** A mart's own building: its floor and its street, once it stands (shopFronts.ts). */
  mart?(bld: number): { y: number; street: number } | null;
  wall(x: number, h: number, y: number, nx: number, ny: number, reach: number): number | null;
}

/** A stretch of concrete from a front to the street; the scan is left out there, near the front only up to `top`. `h`, `street`: its height at either end; `from`: where it starts. */
export interface Pad { x: number; y: number; ux: number; uy: number; v0: number; v1: number; len: number; h: number; street: number; top: number; tone: number; from: number }
/** How far out of the map's wall (the frame `at`, `base` out from it already) the wall that's really there stands, clear of its lumps; null: there isn't one. */
export function wallOff(P: Probe, at: (u: number, v: number) => { x: number; y: number }, ux: number, uy: number, v0: number, v1: number, y: number, base: number): number | null {
  const R = 55 - base, hit: number[] = []; let shut = 0, n = 0;
  for (const k of [-0.04, 0.2, 0.5, 0.8, 1.04]) for (const h of [7, 15, 22]) {
    const p = at(R, v0 + (v1 - v0) * k), d = P.wall(p.x, y + h, p.y, -ux, -uy, R + 30); n++;
    if (d === null) continue;
    const u = 55 - d;
    if (u > 26) shut++; else hit.push(u);
  }
  if (shut > 2 || hit.length < n * 0.5) return null;
  hit.sort((a, b) => b - a); return Math.max(-18, Math.min(24, hit[1] + RECESS));
}

/** How long its drive is: to the street, or as much of one as a yard would have. */
const drive = (g: Garage, off: number) => Math.max(4, Math.min(g.spec.own!.work ? 90 : 160, g.spec.own!.street - off));
/** A stretch of concrete's height, u out from where it starts. */
const slope = (q: Pad, u: number) => q.h + (q.street - q.h) * Math.max(0, Math.min(1, u / q.len));
const EDGE = JAMB + 0.6; // how far the drive reaches past the doors

/** A garage's drive. */
function padOf(g: Garage): Pad {
  const f = g.fit!, s = g.spec.own!.style;
  return { x: g.spec.a[0], y: g.spec.a[1], ux: g.ux, uy: g.uy, v0: g.doors[0].v0 - EDGE, v1: g.doors[g.doors.length - 1].v1 + EDGE, len: drive(g, f.off), h: f.y - 0.1, street: f.street + 0.15, top: f.y + Math.max(...g.doors.map((d) => d.top)) + HEAD, tone: 0.19 + ((s * 53) % 1) * 0.1, from: -1.5 };
}

/** Measure a garage's front. False: there's no wall there for it. */
export function measure(g: Garage, P: Probe, how: 'flat' | 'scan'): boolean {
  const base = g.fit?.off ?? 0, d0 = g.doors[0], d1 = g.doors[g.doors.length - 1], m = (d0.v0 + d1.v1) / 2;
  const foot = (u: number, v: number) => { const p = g.at(u, v), b = P.bare(p.x, p.y), f = P.floor(p.x, p.y); return Math.abs(f - b) < 8 ? f : b; }; // (a car or a bush there isn't ground)
  const own = g.mart ? P.mart?.(g.spec.own!.bld) : null;
  if (g.mart && !own) return true; // its shop first
  const y = own ? own.y : [foot(5, d0.v0 + 2), foot(5, d1.v1 - 2), foot(9, m)].sort((a, b) => a - b)[1] + 0.3, out = drive(g, base), end = own ? own.street : [foot(out + 2, m), foot(out + 2, d0.v0), foot(out + 2, d1.v1)].sort((a, b) => a - b)[0] + 0.3; // (a kerb's height, no step)
  if (Math.abs(end - y) > out * 0.35 + 3) return false; // too steep to drive in
  let off = RECESS + 0.6; // clear of our own walls, which are right on the outline
  if (own) off = 0.6 + RECESS;
  else if (how === 'scan') { const o = wallOff(P, (u, v) => g.at(u, v), g.ux, g.uy, d0.v0, d1.v1, y, base); if (o === null) return false; off = o; }
  if (g.fit && Math.abs(g.fit.y - y) < 0.6 && Math.abs(g.fit.off - off) < 0.8 && Math.abs(g.fit.street - end) < 0.8) return true; // as it was
  g.moveTo(off); g.fit = { y, off, street: end };
  return true;
}

/** Concrete, 4 m of it, with a joint. */
function concrete() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
  g.fillStyle = '#e2e0da'; g.fillRect(0, 0, 256, 256);
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 60; i++) { const x = r() * 256, y = r() * 256, q = 14 + r() * 50, v = r() < 0.5 ? 200 : 244, G = g.createRadialGradient(x, y, 0, x, y, q); G.addColorStop(0, `rgba(${v},${v - 2},${v - 8},0.3)`); G.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = G; for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) { g.save(); g.translate(dx, dy); g.fillRect(x - q, y - q, 2 * q, 2 * q); g.restore(); } }
  for (let i = 0; i < 5000; i++) { const v = 190 + r() * 60; g.fillStyle = `rgba(${v},${v},${v - 6},0.5)`; g.fillRect(r() * 256, r() * 256, 1.3, 1.3); }
  g.fillStyle = 'rgba(70,66,60,0.75)'; g.fillRect(0, 0, 256, 2); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, 2, 256, 2);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const SIZE = 1024, CELL = 4; // the map of drives round the player: 410 m across

export class GarageFronts {
  readonly group = new THREE.Group();
  private slabs: THREE.Mesh;
  private tops = new Float32Array(SIZE * SIZE); private whose = new Uint16Array(SIZE * SIZE); private shown: Pad[] = [];
  private tex = new THREE.DataTexture(this.tops, SIZE, SIZE, THREE.RedFormat, THREE.FloatType);
  private at = new THREE.Vector2(1e9, 1e9);
  private doors = new Map<string, THREE.InstancedMesh>();
  private frames = new Map<Kind, THREE.InstancedMesh>();
  private lamps: THREE.InstancedMesh;
  private glow = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  private t = new WeakMap<Garage, { at: number; fails: number }>();
  private now = 0; private key = ''; private mode = ''; private extraV = -1;
  constructor() {
    this.group.name = 'garage fronts';
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.InstancedMesh(g, m, MAX); o.count = 0; o.frustumCulled = false; o.receiveShadow = true; this.group.add(o); return o; };
    for (const k of KINDS) {
      const g = doorGeo(k);
      for (const l of (k === 'shop' ? ['roller'] : ['panel', 'glass', 'wood']) as Look[]) this.doors.set(k + l, add(g, new THREE.MeshStandardMaterial({ map: mapOf(k, l), roughness: l === 'wood' ? 0.7 : 0.5, metalness: l === 'roller' ? 0.35 : 0 })));
      const f = add(frameGeo(k), new THREE.MeshStandardMaterial({ roughness: 0.85, color: 0xb0b0b0 })); f.castShadow = true; this.frames.set(k, f);
    }
    this.slabs = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: concrete(), vertexColors: true, roughness: 0.95 }));
    this.slabs.receiveShadow = true; this.slabs.frustumCulled = false; this.group.add(this.slabs);
    this.lamps = add(new THREE.BoxGeometry(1, 0.7, 7).translate(1.1, 0, 0), this.glow);
  }

  /** Each frame: measure a front or two (the nearest first), and put every measured one where it goes. `open`: those whose own moving doors are drawn instead. */
  update(list: Garage[], P: Probe, x: number, y: number, dt: number, night: number, open: (g: Garage) => boolean, mode: string, extra: { pads: Pad[]; v: number }) {
    if (mode !== this.mode) { this.mode = mode; this.t = new WeakMap(); for (const g of list) if (!g.lost && !g.doors.some((d) => d.open > 0)) { g.moveTo(0); g.fit = null; } }
    this.now += dt;
    this.glow.color.setRGB(0.25 + 1.3 * night, 0.25 + 1.1 * night, 0.24 + 0.75 * night);
    let best: Garage | null = null, bs = 0;
    for (const g of list) {
      const d = Math.hypot(g.spec.a[0] - x, g.spec.a[1] - y), s = this.t.get(g);
      if (d > FRONTS || g.lost) continue;
      const wait = s ? (g.fit ? (d < 500 ? 4 : 1e9) : 1.5) : 0; // close by: again now and then, as the city round it sharpens
      if (s && this.now - s.at < wait) continue;
      if (g.fit && g.doors.some((q) => q.open > 0)) continue;
      const k = (g.fit ? 0.3 : 1) / (d + 100);
      if (k > bs) { bs = k; best = g; }
    }
    if (best) {
      const s = this.t.get(best) ?? { at: 0, fails: 0 }, how = P.ready(best); s.at = this.now; this.t.set(best, s);
      if (how !== 'wait' && !measure(best, P, how) && ++s.fails > 2) best.lost = true; // nothing there to put it on
      else if (how !== 'wait' && best.fit) s.fails = 0;
    }
    const key = list.map((g) => (g.fit && !g.lost ? `${g.id}:${g.fit.y.toFixed(1)}:${g.fit.off.toFixed(1)}:${open(g) ? 1 : 0}` : '')).join();
    const moved = Math.hypot(x - this.at.x, y - this.at.y) > 500 || extra.v !== this.extraV;
    if (key === this.key && !moved) return;
    this.extraV = extra.v; this.lay([...extra.pads, ...list.filter((g) => g.fit && !g.lost && !g.mart).map(padOf)], x, y, P.bare);
    if (key === this.key) return;
    this.key = key;
    const all = [...this.doors.values(), ...this.frames.values(), this.lamps];
    for (const o of all) o.count = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), c = new THREE.Color();
    const put = (o: THREE.InstancedMesh, color: string) => { if (o.count >= MAX) return; o.setMatrixAt(o.count, m); o.setColorAt(o.count++, c.set(color)); };
    for (const g of list) {
      if (!g.fit || g.lost) continue;
      q.setFromAxisAngle(up, -g.a);
      g.doors.forEach((_, i) => {
        const L = looks(g, i), at = g.at(0, g.mid(i)); m.compose(p.set(at.x, g.fit!.y, at.y), q, one);
        if (!open(g)) put(this.doors.get(L.kind + L.look)!, L.color);
        put(this.frames.get(L.kind)!, L.trim);
        m.compose(p.set(at.x, g.fit!.y + DOORS[L.kind].h * 10 + HEAD * 0.55, at.y), q, one); put(this.lamps, '#fff2d8');
      });
    }
    for (const o of all) { o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true; }
  }
  /** The drives: concrete from each door (and mart) to the street, and the scan left out where they are. */
  private lay(pads: Pad[], x: number, y: number, bare: (x: number, y: number) => number) {
    const R = drives.driveRect.value, x0 = Math.round(x / CELL) * CELL - (SIZE * CELL) / 2, z0 = Math.round(y / CELL) * CELL - (SIZE * CELL) / 2;
    this.at.set(x, y); this.shown = pads; this.tops.fill(-1e9); this.whose.fill(0); R.set(x0, z0, SIZE * CELL, SIZE * CELL);
    const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color();
    pads.forEach((q, n) => {
      const at = (u: number, v: number): [number, number] => [q.x + q.ux * u - q.uy * v, q.y + q.uy * u + q.ux * v];
      for (let u = -2; u <= q.len - 1; u += 2.5) for (let v = q.v0 + 3.4; v <= q.v1 - 3.4; v += 2.4) {
        const [X, Y] = at(u, v), i = Math.floor((X - x0) / CELL), j = Math.floor((Y - z0) / CELL);
        if (i < 0 || j < 0 || i >= SIZE || j >= SIZE) continue;
        const k = j * SIZE + i; this.tops[k] = Math.max(this.tops[k], u < 13 ? q.top : 1e8); this.whose[k] = n + 1;
      }
      c.setRGB(q.tone, q.tone * 0.95, q.tone * 0.87);
      const rows = Math.max(1, Math.round(q.len / 10)), b = pos.length / 3;
      const put = (u: number, v: number, dy: number, edge = false) => { const [X, Y] = at(u, v), s = slope(q, u), g = edge ? bare(X, Y) + 0.2 : 0; pos.push(X, (edge && g > s && g < s + 2.5 ? g : s) + dy, Y); uv.push(v / 40, u / 40); col.push(c.r, c.g, c.b); };
      for (let i = 0; i <= rows; i++) { const u = q.from + ((q.len + 1.5 - q.from) * i) / rows; put(u, q.v0, -10); put(u, q.v0, 0, true); put(u, q.v0 + 4, 0); put(u, q.v1 - 4, 0); put(u, q.v1, 0, true); put(u, q.v1, -10); }
      for (let i = 0; i < rows; i++) for (let k = 0; k < 5; k++) { const a = b + i * 6 + k; idx.push(a, a + 1, a + 6, a + 1, a + 7, a + 6); }
      const e = b + rows * 6; idx.push(e, e + 1, e + 5, e + 1, e + 4, e + 5);
    });
    const geo = new THREE.BufferGeometry().setIndex(idx);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.computeVertexNormals();
    this.slabs.geometry.dispose(); this.slabs.geometry = geo;
    this.tex.needsUpdate = true; drives.driveTop.value = this.tex;
  }
  /** The height of the drive at (x, y), if there's one. */
  driveAt(x: number, y: number): number | null {
    const R = drives.driveRect.value, i = Math.floor((x - R.x) / CELL), j = Math.floor((y - R.y) / CELL);
    const n = i < 0 || j < 0 || i >= SIZE || j >= SIZE ? 0 : this.whose[j * SIZE + i], q = n ? this.shown[n - 1] : null;
    if (!q) return null;
    const u = (x - q.x) * q.ux + (y - q.y) * q.uy;
    return u < -1 || u > q.len + 1.5 ? null : slope(q, u);
  }

  dispose() { this.tex.dispose(); drives.driveRect.value.set(1e9, 1e9, 1, 1); this.slabs.geometry.dispose(); this.group.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); } }); }
}
