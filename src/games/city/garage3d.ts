/**
 * The garages that open (garages.ts), drawn. The door is the one in the street photo, cut out of its wall and hung on
 * tracks in sections; behind it a room: hexagon lights, cabinets along the back, a polished floor that mirrors it all.
 * The room's light is worked out once, corner by corner, from its lamps and its doorways (the daylight only counts as
 * far as the doors are open).
 *
 * Drawn in each garage's own frame: x out to the street, y up from its floor, z along the wall.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { garagesOf, photosOf, type Garage } from './garages';
import { RECESS, doorPaint, looks } from './garageFronts';
import { HOLES, behind as beyond, holes } from './holes';
import type { World } from './rocklin';
import type { City } from './sim';

/** What realWalls.ts asks about a block's walls. */
export interface Dresser {
  /** The doors to leave out of this wall (units along it, and up from its foot). */
  cuts(block: string, wall: number): { v0: number; v1: number; top: number }[] | null;
  /** Is (x, z) on a drive that has to stay clear? */
  onDrive(x: number, z: number): boolean;
  /** Asked first. The rooms its other surfaces must keep out of: centre x, z and heading; half sizes and heights. */
  rooms(block: string, walls: { a: [number, number]; y0: number; y1: number }[], ground: (x: number, z: number) => number): THREE.Vector4[];
  /** Those doors, in the wall's own picture. */
  hang(block: string, wall: number, mat: THREE.Material, uv: [number, number, number, number]): THREE.Object3D | null;
  /** The block stands. */
  stands(block: string, b: Block): void;
}
/** A standing block: its walls, their photos, and the ground it's on. */
export interface Block { walls: { p: number; a: [number, number]; y0: number; y1: number; uv: [number, number, number, number] }[]; photo: (page: number) => THREE.Material; ground: (x: number, z: number) => number }

const LIT = 3; // how many garages at once light what's in them
const SECTIONS = 4, BEND = 3, WALL = 2;
type V3 = [number, number, number];

/** The ground in front of a door, coloured by how much of the doorway's light reaches it (`h`: the doorway's height; `low`: the ground's, from the floor). */
function spill(d: { v0: number; v1: number }, h: number, low: (u: number, v: number) => number) {
  const us = [0.2, 2, 4, 7, 11, 16, 22, 30, 40, 52, 66, 82], vs: number[] = [], pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let v = d.v0 - 60; v < d.v1 + 60; v += 5) vs.push(v);
  us.forEach((u, i) => vs.forEach((v, j) => {
    const wide = (Math.atan((d.v1 - v) / u) - Math.atan((d.v0 - v) / u)) / Math.PI, k = Math.min(1, 1.8 * wide * (1 - u / Math.hypot(u, h)) * Math.min(1, (82 - u) / 30));
    pos.push(u, low(u, v) + 0.25, v); col.push(k * 0.92, k * 0.97, k);
    if (i && j) { const q = i * vs.length + j, p = q - vs.length; idx.push(p - 1, p, q, p - 1, q, q - 1); }
  }));
  const geo = new THREE.BufferGeometry().setIndex(idx);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Flat-coloured faces, each lit by the lamps and by the doorways. */
class Faces {
  pos: number[] = []; col: number[] = []; day: number[] = []; uv: number[] = []; idx: number[] = [];
  constructor(private lamps: V3[], readonly ways: { z0: number; z1: number; h: number }[], private back: number) {}
  private lit(p: V3, n: V3): [number, number] {
    let s = 0, d = 0;
    for (const L of this.lamps) {
      const x = L[0] - p[0], y = L[1] - p[1], z = L[2] - p[2], r2 = x * x + y * y + z * z + 6, r = Math.sqrt(r2);
      s += (Math.max(0, (n[0] * x + n[1] * y + n[2] * z) / r) * (0.25 + 0.75 * Math.max(0, y / r))) / r2;
    }
    for (const w of this.ways) for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { // the sky and the drive, through each doorway
      const x = -p[0], y = ((j + 0.5) / 3) * w.h - p[1], z = w.z0 + ((i + 0.5) / 4) * (w.z1 - w.z0) - p[2], r2 = x * x + y * y + z * z + 8, r = Math.sqrt(r2);
      d += (Math.max(0, (n[0] * x + n[1] * y + n[2] * z) / r) * Math.max(0, x / r) * ((w.h * (w.z1 - w.z0)) / 12)) / (Math.PI * r2);
    }
    return [(s * 1050) / Math.max(1, this.lamps.length), d];
  }
  /** A face from corner p along a and b (its front on the a × b side), cut finely enough to show the light fall off. */
  face(p: V3, a: V3, b: V3, rgb: number, glow = 0, fine = 8) {
    const c = new THREE.Color(rgb), la = Math.hypot(...a), lb = Math.hypot(...b), na = Math.max(1, Math.round(la / fine)), nb = Math.max(1, Math.round(lb / fine)), base = this.pos.length / 3;
    const n: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], ln = Math.hypot(...n); n.forEach((v, i) => { n[i] = v / ln; });
    for (let j = 0; j <= nb; j++) for (let i = 0; i <= na; i++) {
      const s = i / na, t = j / nb, q: V3 = [p[0] + a[0] * s + b[0] * t, p[1] + a[1] * s + b[1] * t, p[2] + a[2] * s + b[2] * t], [l, d] = this.lit(q, n), k = 0.16 + l + glow;
      this.pos.push(...q); this.col.push(c.r * k, c.g * k, c.b * k); this.day.push(c.r * d, c.g * d, c.b * d); this.uv.push(q[0] / 40, (q[2] + q[1]) / 40);
      if (i < na && j < nb) { const k0 = base + j * (na + 1) + i; this.idx.push(k0, k0 + 1, k0 + na + 2, k0, k0 + na + 2, k0 + na + 1); }
    }
  }
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, rgb: number, glow = 0, bottom = false) {
    const X = x1 - x0, Y = y1 - y0, Z = z1 - z0, f = 12;
    this.face([x1, y0, z1], [0, 0, -Z], [0, Y, 0], rgb, glow, f); if (x0 > this.back + 1) this.face([x0, y0, z0], [0, 0, Z], [0, Y, 0], rgb, glow, f); // (not against the back wall: a camera behind it looks through)
    this.face([x0, y0, z1], [X, 0, 0], [0, Y, 0], rgb, glow, f); this.face([x1, y0, z0], [-X, 0, 0], [0, Y, 0], rgb, glow, f);
    this.face([x0, y1, z1], [X, 0, 0], [0, 0, -Z], rgb, glow, f); if (bottom) this.face([x0, y0, z0], [X, 0, 0], [0, 0, Z], rgb, glow, f);
  }
  /** An upright cylinder, or one lying along z. */
  drum(x: number, y: number, z: number, r: number, h: number, rgb: number, lying = false, inner = 0) {
    const N = 18;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * 2 * Math.PI, b = ((i + 1) / N) * 2 * Math.PI, P = (t: number, q: number, k: number): V3 => (lying ? [x + Math.cos(t) * q, y + Math.sin(t) * q, z + k] : [x + Math.sin(t) * q, y + k, z + Math.cos(t) * q]);
      const quad = (p0: V3, p1: V3, p3: V3) => this.face(p0, [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]], rgb, 0, 99);
      quad(P(a, r, 0), P(b, r, 0), P(a, r, h));
      const m = this.pos.length / 3; // the end: a ring
      for (const [t, q] of [[a, inner], [a, r], [b, r], [b, inner]] as const) { const pt = P(t, q, h), [l, d] = this.lit(pt, lying ? [0, 0, 1] : [0, 1, 0]), c = new THREE.Color(rgb), k = 0.16 + l; this.pos.push(...pt); this.col.push(c.r * k, c.g * k, c.b * k); this.day.push(c.r * d, c.g * d, c.b * d); this.uv.push(0, 0); }
      this.idx.push(m, m + 1, m + 2, m, m + 2, m + 3);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry().setIndex(this.idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('day', new THREE.Float32BufferAttribute(this.day, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

/** Paint in the light worked out for it; `gloss`: see-through enough to show the mirrored room under the floor. */
function litMaterial(day: { value: number }, gloss = false, map: THREE.Texture | null = null) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false, map, transparent: gloss });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDay = day;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 day; uniform float uDay; varying vec3 vFloorW;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb += day * uDay;').replace('#include <project_vertex>', '#include <project_vertex>\nvFloorW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    if (gloss) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vFloorW;')
      .replace('#include <opaque_fragment>', `float graze = 1.0 - clamp(normalize(cameraPosition - vFloorW).y, 0.0, 1.0);
diffuseColor.a = 1.0 - (0.1 + 0.5 * graze * graze * graze);\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `garage-${gloss ? 'floor' : 'room'}`;
  return m;
}

function tinted(g: THREE.BufferGeometry, rgb: number) {
  const c = new THREE.Color(rgb), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  return g.setAttribute('color', new THREE.BufferAttribute(a, 3));
}

let flakes: THREE.Texture | null = null;
/** An epoxy floor: grey, with flakes in it. */
function flakeMap() {
  if (flakes) return flakes;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d2d2d2'; g.fillRect(0, 0, 256, 256);
  let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) { const v = 130 + Math.floor(r() * 125); g.fillStyle = `rgb(${v},${v},${Math.min(255, v + 6)})`; g.fillRect(r() * 256, r() * 256, 1 + r() * 1.6, 1 + r() * 1.6); }
  flakes = new THREE.CanvasTexture(c); flakes.wrapS = flakes.wrapT = THREE.RepeatWrapping; flakes.colorSpace = THREE.SRGBColorSpace; flakes.anisotropy = 8;
  return flakes;
}

interface Floor { y: number; ceil: number; /** The photo's foot and top. */ y0: number; y1: number; /** The drive, as each door's light falls on it. */ spill: THREE.BufferGeometry[] }
interface Hung { i: number; secs: THREE.Group[]; H: number }
/** `behind`: what only shows once a door is up. */
interface Doors { /** (found on the map) as it was measured. */ fit?: Garage['fit']; root: THREE.Object3D; hung: Hung[]; behind: THREE.Object3D[]; /** The light on the drive, per door. */ shine: THREE.MeshBasicMaterial[] }
interface Room { g: Garage; root: THREE.Group; mirror: THREE.Group | null; led: THREE.MeshBasicMaterial; day: { value: number }; geos: THREE.BufferGeometry[]; mats: THREE.Material[] }

export class Garages3D implements Dresser {
  readonly group = new THREE.Group();
  /** The room's own light, for the cars in it (in a garage's frame: turn it by `spin`). */
  env: THREE.Texture | null = null;
  /** The garage the player is at: its floor mirrors the cars (renderer). */
  at: Garage | null = null;
  private world: World | null = null;
  private floors = new Map<number, Floor>();
  private doors = new Map<number, Doors>();
  private built = new Map<number, Room>();
  private steel = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  private rt: THREE.WebGLRenderTarget | null = null;

  /** `plain`: light mode, no mirrors. */
  constructor(private gl: THREE.WebGLRenderer, private w: () => World, private plain: boolean) { this.group.name = 'garages'; this.group.add(this.mirrored); }

  private list() { const w = this.w(); garagesOf(w); return (w.garages as unknown as Garage[] | undefined) ?? []; }
  private of(block: string, wall: number) { return this.list().find((g) => g.spec.block === block && g.spec.wall === wall && !g.found) ?? null; }

  onDrive(x: number, z: number) { const on = (g: Garage) => Math.abs(g.spec.a[0] - x) < 300 && Math.abs(g.spec.a[1] - z) < 300 && g.onDrive(x, z, 130); return this.list().some(on) || photosOf(this.w()).some(on); }
  cuts(block: string, wall: number) { const g = this.of(block, wall); return g && this.floors.has(g.id) ? g.doors.map((d) => ({ v0: d.v0, v1: d.v1, top: d.top })) : null; }

  rooms(block: string, walls: { a: [number, number]; y0: number; y1: number }[], ground: (x: number, z: number) => number) {
    const out: THREE.Vector4[] = [];
    for (const g of this.list()) {
      if (g.spec.block !== block || g.found) continue;
      const wall = walls[g.spec.wall!];
      if (!wall || Math.hypot(wall.a[0] - g.spec.a[0], wall.a[1] - g.spec.a[1]) > 2) { console.warn('Garage not on its wall', block, g.spec.wall); this.floors.delete(g.id); g.lost = true; continue; } // the block was made again
      const { y0, y1 } = wall, at = g.doors.map((_, i) => { const p = g.at(1, g.mid(i)); return ground(p.x, p.y); }), y = Math.max(...at) + 0.2;
      const need = Math.max(...g.doors.map((d) => y0 + d.top - y)) + BEND + 1; // room for the doors under the ceiling
      const ceil = Math.max(need, Math.min(27, y1 - y - 0.5));
      this.floors.set(g.id, { y, ceil, y0, y1, spill: g.doors.map((d) => spill(d, y0 + d.top - y, (u, v) => { const p = g.at(u, v); return ground(p.x, p.y) - y; })) });
      const mid = g.at(-(g.deep + 1.4) / 2, (g.left + g.right) / 2);
      out.push(new THREE.Vector4(mid.x, mid.y, g.ux, g.uy), new THREE.Vector4((g.deep + 0.6) / 2, (g.right - g.left) / 2, y - 60, y + ceil + 0.5));
      if (g.spec.droop) { // and the eaves hanging in front of its doors
        const d0 = g.doors[0].v0, d1 = g.doors[g.doors.length - 1].v1, m = g.at(0.5 + g.spec.droop * 5, (d0 + d1) / 2);
        out.push(new THREE.Vector4(m.x, m.y, g.ux, g.uy), new THREE.Vector4(g.spec.droop * 5, (d1 - d0) / 2 + 1, y + 4, y0 + Math.max(...g.doors.map((d) => d.top)) + 0.6));
      }
    }
    return out;
  }

  hang(block: string, wall: number, mat: THREE.Material, uv: [number, number, number, number]) {
    const g = this.of(block, wall), f = g && this.floors.get(g.id);
    return g && f ? this.hangPhoto(g, f, mat, uv).root : null;
  }

  /** The blocks standing: their walls, and the photo each is on, for the garages that are only in the game near you. */
  private blocks = new Map<string, Block>();
  stands(block: string, b: Block) {
    this.blocks.set(block, b);
    for (const g of this.list()) { const D = g.spec.photo && g.spec.block === block ? this.doors.get(g.id) : null; if (D) this.forget(g.id, D); } // (its photos were loaded again)
  }
  private hangNear(g: Garage) {
    const b = this.blocks.get(g.spec.block!), wall = b?.walls[g.spec.wall!];
    if (!b || !wall) return;
    if (Math.hypot(wall.a[0] - g.spec.a[0], wall.a[1] - g.spec.a[1]) > 2) { g.lost = true; return; } // the block was made again
    const { y0, y1 } = wall, low = (u: number, v: number) => { const p = g.at(u, v); return b.ground(p.x, p.y); }, y = Math.max(...g.doors.map((_, i) => low(1, g.mid(i)))) + 0.2;
    const f = { y, ceil: Math.max(Math.max(...g.doors.map((d) => y0 + d.top - y)) + BEND + 1, Math.min(27, y1 - y - 0.5)), y0, y1, spill: g.doors.map((d) => spill(d, y0 + d.top - y, (u, v) => low(u, v) - y)) };
    this.floors.set(g.id, f);
    const D = this.hangPhoto(g, f, b.photo(wall.p), wall.uv);
    D.fit = { y, off: 0, street: low(60, g.mid(0)) }; D.root.visible = false; this.group.add(D.root);
  }

  /** Doors cut out of a wall's photo, in sections. */
  private hangPhoto(g: Garage, f: Floor, mat: THREE.Material, uv: [number, number, number, number]): Doors {
    const { y0, y1 } = f;
    const L = Math.hypot(g.spec.c[0] - g.spec.a[0], g.spec.c[1] - g.spec.a[1]), root = this.frame(new THREE.Group(), g, f.y), hung: Hung[] = [], behind: THREE.Object3D[] = [];
    const U = (v: number) => uv[0] + ((uv[2] - uv[0]) * v) / L, V = (y: number) => uv[1] + ((uv[3] - uv[1]) * (y + f.y - y0)) / (y1 - y0);
    const quad = (p: V3[], t: [number, number][]) => {
      const geo = new THREE.BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(t.flat(), 2));
      return new THREE.Mesh(geo, mat);
    };
    g.doors.forEach((d, i) => {
      const H = y0 + d.top - f.y, sh = H / SECTIONS, W = d.v1 - d.v0, secs: THREE.Group[] = [];
      for (let k = 0; k < SECTIONS; k++) {
        const s = new THREE.Group(), a = k * sh - (k ? 0 : 1.5), b = (k + 1) * sh; // (the bottom one reaches down to the drive)
        s.add(quad([[0, a - k * sh, W / 2], [0, a - k * sh, -W / 2], [0, sh, -W / 2], [0, sh, W / 2]], [[U(d.v1), V(a)], [U(d.v0), V(a)], [U(d.v0), V(b)], [U(d.v1), V(b)]]));
        const parts = [tinted(new THREE.BoxGeometry(0.35, sh + 0.05, W).translate(-0.25, sh / 2, 0), 0x84878b)]; // its back: a steel panel and its ribs
        for (let q = 0; q <= 4; q++) parts.push(tinted(new THREE.BoxGeometry(0.35, sh - 0.3, 0.5).translate(-0.5, sh / 2, (q / 4 - 0.5) * (W - 0.6)), 0x63666a));
        const inner = new THREE.Mesh(mergeGeometries(parts)!, this.steel); inner.castShadow = true; s.add(inner); behind.push(inner);
        root.add(s); secs.push(s);
      }
      hung.push({ i, secs, H });
      // the sides and the top of the doorway, in the colours of the frame beside it
      const e0 = U(d.v0 - 2.2), e1 = U(d.v0 - 0.4), h0 = U(d.v1 + 0.4), h1 = U(d.v1 + 2.2), lo = V(0), hi = V(H), t0 = V(H + 0.3), t1 = V(H + 2);
      const sides = [quad([[0, 0, d.v0], [-WALL, 0, d.v0], [-WALL, H, d.v0], [0, H, d.v0]], [[e1, lo], [e0, lo], [e0, hi], [e1, hi]]),
        quad([[-WALL, 0, d.v1], [0, 0, d.v1], [0, H, d.v1], [-WALL, H, d.v1]], [[h1, lo], [h0, lo], [h0, hi], [h1, hi]]),
        quad([[-WALL, H, d.v0], [-WALL, H, d.v1], [0, H, d.v1], [0, H, d.v0]], [[U(d.v0), t1], [U(d.v1), t1], [U(d.v1), t0], [U(d.v0), t0]])];
      root.add(...sides); behind.push(...sides);
    });
    const shine = f.spill.map((geo) => {
      // the ground under it, brightened: what's there × (1 + this)
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
      const o = new THREE.Mesh(geo, m); o.name = 'shine'; root.add(o); behind.push(o); return m;
    });
    const D: Doors = { root, hung, behind, shine };
    for (const o of behind) o.visible = false;
    this.doors.set(g.id, D);
    this.move(g, D);
    return D;
  }

  /** One found on the map, once its front is measured (garageFronts.ts): the same doors as stand there shut, in sections. */
  private hangOwn(g: Garage) {
    const { y } = g.fit!, root = this.frame(new THREE.Group(), g, y), hung: Hung[] = [], behind: THREE.Object3D[] = [];
    const low = (u: number, v: number) => { const p = g.at(u, v); return this.floor(p.x, p.y) - y; };
    const spills = g.doors.map((d) => spill(d, d.top, low));
    this.floors.set(g.id, { y, ceil: Math.max(...g.doors.map((d) => d.top)) + BEND + 1.4, y0: y, y1: y + 30, spill: spills });
    g.doors.forEach((d, i) => {
      const H = d.top, sh = H / SECTIONS, W = d.v1 - d.v0, L = looks(g, i), mat = doorPaint(L.kind, L.look, L.color), secs: THREE.Group[] = [];
      for (let k = 0; k < SECTIONS; k++) {
        const s = new THREE.Group(), a = k ? 0 : -1.5, geo = new THREE.BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
        geo.setAttribute('position', new THREE.Float32BufferAttribute([0, a, W / 2, 0, a, -W / 2, 0, sh, -W / 2, 0, sh, W / 2], 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute([1, k / SECTIONS, 0, k / SECTIONS, 0, (k + 1) / SECTIONS, 1, (k + 1) / SECTIONS], 2));
        const face = new THREE.Mesh(geo, mat); face.receiveShadow = true; s.add(face);
        const parts = [tinted(new THREE.BoxGeometry(0.35, sh + 0.05, W).translate(-0.25, sh / 2, 0), 0x84878b)];
        for (let q = 0; q <= 4; q++) parts.push(tinted(new THREE.BoxGeometry(0.35, sh - 0.3, 0.5).translate(-0.5, sh / 2, (q / 4 - 0.5) * (W - 0.6)), 0x63666a));
        s.add(new THREE.Mesh(mergeGeometries(parts)!, this.steel)); root.add(s); secs.push(s);
      }
      hung.push({ i, secs, H });
    });
    const shine = spills.map((geo) => {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
      const o = new THREE.Mesh(geo, m); o.name = 'shine'; root.add(o); behind.push(o); return m;
    });
    root.visible = false; this.group.add(root);
    const D = { root, hung, behind, shine, fit: g.fit! };
    this.doors.set(g.id, D); this.move(g, D);
    return D;
  }
  /** The ground you'd walk on (renderer). */
  floor: (x: number, y: number) => number = () => 0;
  /** Are this garage's own moving doors the ones to see? */
  moving(g: Garage) { return this.doors.get(g.id)?.root.visible === true; }

  private frame<T extends THREE.Object3D>(o: T, g: Garage, y: number) { o.position.set(g.spec.a[0], y, g.spec.a[1]); o.rotation.y = -g.a; return o; }

  /** Each section along its track: up the doorway, round the bend, in under the ceiling. */
  private move(g: Garage, D: Doors) {
    for (const h of D.hung) {
      const t = g.doors[h.i].open, k = t * t * (3 - 2 * t), sh = h.H / SECTIONS, shift = k * (h.H + 1.2);
      const track = (s: number): [number, number] => {
        if (s <= h.H) return [0, s];
        const phi = (s - h.H) / BEND;
        return phi <= Math.PI / 2 ? [BEND - BEND * Math.cos(phi), h.H + BEND * Math.sin(phi)] : [BEND + s - h.H - (Math.PI / 2) * BEND, h.H + BEND];
      };
      h.secs.forEach((s, i) => {
        const [x0, y0] = track(i * sh + shift), [x1, y1] = track((i + 1) * sh + shift);
        s.position.set(-RECESS - x0, y0, g.mid(h.i)); s.rotation.z = Math.atan2(x1 - x0, y1 - y0);
      });
    }
  }

  private build(g: Garage): Room {
    const { y, ceil } = this.floors.get(g.id)!, root = this.frame(new THREE.Group(), g, y), X = -g.deep, z0 = g.left, z1 = g.right, Z = z1 - z0, day = { value: 0 };
    // the lamps: a honeycomb over the cars, clear of the rolled-up doors
    const many = g.spec.own ?? g.spec.photo, plain = !!many && !many.fancy, work = !!g.spec.own?.work; // an everyday garage, or a workshop: two tube lights, bare walls, shelves
    const S = 6.4, edges = new Map<string, [V3, V3]>(), lamps: V3[] = [], cells: [number, number][] = [], x1 = -24, rows = Math.floor((x1 - X - 2) / (S * Math.sqrt(3))), cols = Math.floor((Z - 4 - S * 0.5) / (S * 1.5));
    const ox = (X + x1) / 2 - ((rows - 1) * S * Math.sqrt(3)) / 2, oz = (z0 + z1) / 2 - ((cols - 1) * S * 1.5) / 2, hy = ceil - 1.2;
    if (plain) for (const [k, z] of (Z > 45 ? [0.28, 0.72] : [0.5]).map((q, k) => [k, z0 + Z * q])) for (const x of [X * 0.72, X * 0.4]) { edges.set(`${k},${x}`, [[x - 6, hy, z], [x + 6, hy, z]]); lamps.push([x - 4, hy, z], [x, hy, z], [x + 4, hy, z]); }
    else for (let i = 0; i < cols; i++) for (let j = 0; j < rows - (i % 2); j++) {
      const cx = ox + (j + (i % 2) / 2) * S * Math.sqrt(3), cz = oz + i * S * 1.5; cells.push([cx, cz]);
      const at = (k: number): V3 => [cx + S * Math.sin((k * Math.PI) / 3), hy, cz + S * Math.cos((k * Math.PI) / 3)];
      for (let k = 0; k < 6; k++) {
        const p = at(k), q = at(k + 1), key = `${Math.round(p[0] + q[0])},${Math.round(p[2] + q[2])}`;
        if (!edges.has(key)) { edges.set(key, [p, q]); lamps.push([(p[0] + q[0]) / 2, hy, (p[2] + q[2]) / 2]); }
      }
    }
    const F = new Faces(lamps, g.doors.map((d, i) => ({ z0: d.v0, z1: d.v1, h: this.doors.get(g.id)?.hung[i]?.H ?? d.top })), X);
    const PALE = plain ? (work ? 0x9fa39f : 0xc9c4b8) : 0xb9bdc2, DARK = 0x25282c, LINE = 0xd8480f, BLACK = 0x15171a;
    const side = (z: number, s: number) => { // side walls: dark to knee height, a line, pale above
      const strip = (a: number, b: number, c: number, glow = 0) => (s > 0 ? F.face([X, a, z], [g.deep - WALL, 0, 0], [0, b - a, 0], c, glow) : F.face([-WALL, a, z], [WALL - g.deep, 0, 0], [0, b - a, 0], c, glow));
      if (plain) { strip(0, ceil, PALE); return; }
      strip(0, 8.5, DARK); strip(8.5, 9.1, LINE, 0.25); strip(9.1, ceil, PALE);
    };
    side(z0, 1); side(z1, -1);
    if (plain) this.clutter(F, g, X, z0, z1, ceil, PALE);
    else {
    // the back: slatted panels, cabinets under a worktop, two more on the wall
    F.face([X, 0, z1], [0, 0, -Z], [0, ceil, 0], 0x33373c);
    for (let h = 11; h < ceil - 2; h += 1.8) F.face([X + 0.08, h, z1], [0, 0, -Z], [0, 0.35, 0], 0x0d0e10);
    const from = z0 + (g.spec.home ? 15 : 8), n = Math.max(2, Math.floor((z1 - 9 - from) / 9)), w = 9;
    for (let i = 0; i < n; i++) {
      const a = from + i * w, red = i === 1;
      F.box(X + 0.1, X + 5.6, 1, 8.6, a + 0.12, a + w - 0.12, red ? 0xa3161b : 0x3a3e44);
      for (const h of red ? [2.6, 4.2, 5.8, 7.4] : [7.6]) F.box(X + 5.6, X + 5.9, h, h + 0.3, a + 1.2, a + w - 1.2, 0xc3c7cb);
      if (!red) F.box(X + 5.58, X + 5.64, 1.2, 8.4, a + w / 2 - 0.06, a + w / 2 + 0.06, 0x0c0d0e);
    }
    F.box(X + 0.1, X + 6, 8.6, 9.2, from, from + n * w, 0x8a6238);
    F.box(X + 0.1, X + 3.6, 14.5, 20.5, from + 1, from + 10, 0x3a3e44, 0, true); F.box(X + 0.1, X + 3.6, 14.5, 20.5, from + n * w - 10, from + n * w - 1, 0x3a3e44, 0, true);
    F.box(X + 0.6, X + 3, 14.2, 14.5, from + 1.5, from + 9.5, 0xffffff, 1.2, true); F.box(X + 0.6, X + 3, 14.2, 14.5, from + n * w - 9.5, from + n * w - 1.5, 0xffffff, 1.2, true);
    [[0x1f5fae, 1.1, 2.6], [0xd0a01c, 0.9, 2.2], [0x222427, 1.2, 1.8], [0xb9bcc0, 0.8, 3]].forEach(([c, r, h], i) => F.drum(X + 2.6, 9.2, from + 3 + i * 2.6, r, h, c)); // bottles and tins
    F.box(X + 1.4, X + 4, 9.2, 11.2, from + n * w - 8, from + n * w - 3.5, 0xa3161b); // a toolbox
    for (let i = 0; i < 4; i++) F.drum(X + 5, 0.2 + i * 2.5, z1 - 4.6, 3.3, 2.4, 0x1a1b1d, false, 1.9); // a stack of tyres
    }
    if (g.spec.home) { // the way into the house
      F.box(X + 7, X + 16.4, 0, 20.9, z0 - 0.6, z0 + 0.25, 0xe4e4e0); F.box(X + 7.7, X + 15.7, 0, 20.2, z0, z0 + 0.4, 0xf3f2ee);
      for (const [a, b] of [[2, 8.5], [10.5, 18.5]]) for (const q of [8.6, 12.2]) F.face([X + q, a, z0 + 0.42], [2.6, 0, 0], [0, b - a, 0], 0xd9d8d2);
      F.box(X + 14.7, X + 15.2, 9.6, 10.1, z0 + 0.4, z0 + 1.1, 0xc9a24a);
    }
    // the front wall's inside, round the doorways
    let s = z0;
    const front = (a: number, b: number, lo: number) => F.face([-WALL, lo, a], [0, 0, b - a], [0, ceil - lo, 0], PALE);
    g.doors.forEach((d, i) => { const H = F.ways[i].h; if (d.v0 > s) front(s, d.v0, 0); front(d.v0, d.v1, H); s = d.v1; }); if (z1 > s) front(s, z1, 0);
    F.face([X, ceil, z0], [g.deep - WALL, 0, 0], [0, 0, Z], plain ? 0xb5b1a6 : BLACK, plain ? 0 : 0.12);
    const room = F.geometry();
    // the floor, out to the photo's wall, with an edge down to the drive
    const G = new Faces(lamps, F.ways, X);
    G.face([X, 0, z1], [g.deep, 0, 0], [0, 0, -Z], plain ? 0x7c7970 : 0x55595f, 0, 5);
    g.doors.forEach((d) => G.face([0, -3, d.v1], [0, 0, d.v0 - d.v1], [0, 3, 0], 0x8c8a86));
    const floorG = G.geometry();
    // the tubes, and the haze of light round each
    const led = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    const pos: number[] = [], idx: number[] = [], glow: number[] = [], gi: number[] = [], gc: number[] = [];
    for (const [p, q] of edges.values()) {
      const dx = q[0] - p[0], dz = q[2] - p[2], l = Math.hypot(dx, dz), nx = -dz / l, nz = dx / l, r = 0.22;
      const b = pos.length / 3;
      for (const [e, u, v] of [[p, r, r], [p, -r, r], [p, -r, -r], [p, r, -r], [q, r, r], [q, -r, r], [q, -r, -r], [q, r, -r]] as [V3, number, number][]) pos.push(e[0] + nx * u, e[1] + v, e[2] + nz * u);
      for (const [a0, b0, c0, d0] of [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) idx.push(b + a0, b + c0, b + b0, b + a0, b + d0, b + c0, b + a0, b + b0, b + c0, b + a0, b + c0, b + d0);
    }
    for (const [cx, cz] of cells) for (const [k0, k1, g0, g1] of [[1, 0.86, 0.5, 0.16], [0.86, 0.5, 0.16, 0]]) for (let i = 0; i < 6; i++) { // on the ceiling, strongest along the tubes
      const c = glow.length / 3;
      for (const [k, q, l] of [[i, k0, g0], [i + 1, k0, g0], [i + 1, k1, g1], [i, k1, g1]]) { glow.push(cx + q * S * Math.sin((k * Math.PI) / 3), ceil - 0.15, cz + q * S * Math.cos((k * Math.PI) / 3)); gc.push(l, l, l * 1.05); }
      gi.push(c, c + 1, c + 2, c, c + 2, c + 3);
    }
    const tubes = new THREE.BufferGeometry().setIndex(idx); tubes.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const haze = new THREE.BufferGeometry().setIndex(gi); haze.setAttribute('position', new THREE.Float32BufferAttribute(glow, 3)); haze.setAttribute('color', new THREE.Float32BufferAttribute(gc, 3));
    const hazeM = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const D0 = g.doors[0], D1 = g.doors[g.doors.length - 1], way = new THREE.Vector4(g.spec.a[0], g.spec.a[1], g.ux, g.uy), mouth = new THREE.Vector4(D0.v0 - 0.6, D1.v1 + 0.6, y + Math.max(...g.doors.map((d) => d.top)) + 0.6, y);
    const seen = <T extends THREE.Material>(m: T) => (g.found ? beyond(m, way, mouth) : m), steel = g.found ? seen(this.steel.clone()) : this.steel;
    const roomM = litMaterial(day), floorM = litMaterial(day, !this.plain && !plain, flakeMap());
    for (const m of [roomM, floorM, led, hazeM]) seen(m);
    const floor = new THREE.Mesh(floorG, floorM); floor.renderOrder = -2;
    const add = (to: THREE.Object3D, order: number) => { const a = new THREE.Mesh(room, roomM), b = new THREE.Mesh(tubes, led), c = new THREE.Mesh(haze, hazeM); c.renderOrder = order; to.add(a, b, c); };
    add(root, -1); root.add(floor);
    const rails = mergeGeometries(g.doors.flatMap((d, i) => [d.v0 + 0.3, d.v1 - 0.3].map((z) => tinted(new THREE.BoxGeometry(24, 0.4, 0.4).translate(-RECESS - BEND - 12.4, (this.doors.get(g.id)?.hung[i]?.H ?? 20) + BEND - 0.7, z), 0x55585b))))!;
    root.add(new THREE.Mesh(rails, steel));
    let mirror: THREE.Group | null = null;
    if (!this.plain && !plain) { mirror = new THREE.Group(); mirror.scale.y = -1; add(mirror, -3); root.add(mirror); }
    this.group.add(root);
    return { g, root, mirror, led, day, geos: [room, floorG, tubes, haze, rails], mats: g.found ? [roomM, floorM, led, hazeM, steel] : [roomM, floorM, led, hazeM] };
  }

  /** An everyday garage's back wall: shelves of boxes and tins, a water heater, tyres, whatever people keep. */
  private clutter(F: Faces, g: Garage, X: number, z0: number, z1: number, ceil: number, wall: number) {
    let s = Math.floor((g.spec.own ?? g.spec.photo)!.style * 2147483646) || 1; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    F.face([X, 0, z1], [0, 0, z0 - z1], [0, ceil, 0], wall);
    const heater = r() < 0.5 && !g.spec.own?.work, a = z0 + (heater ? 9 : 2.5), b = z1 - (r() < 0.6 ? 8.5 : 2.5), BOX = [0xa9824f, 0xb48c58, 0x9a7442, 0x3c5f86, 0x7a3b34, 0xd5d2c8, 0x4d6b4a];
    if (heater) { F.drum(X + 4, 1.5, z0 + 4.5, 2.8, 14, 0xd9d8d2); F.drum(X + 4, 15.5, z0 + 4.5, 0.6, ceil - 15.5, 0x9aa0a3); }
    if (b < z1 - 5) for (let i = 0; i < 2 + Math.floor(r() * 3); i++) F.drum(X + 4, 0.2 + i * 2.2, z1 - 4.5, 3.2, 2.1, 0x1d1e20, false, 1.9);
    for (const h of [1.5, 7, 12.5, 18]) if (h < ceil - 2) { // steel shelving, and what's on it
      F.box(X + 0.1, X + 4.6, h - 0.35, h, a, b, 0x777b7d, 0, true);
      for (let z = a + 0.6; z < b - 2.5;) {
        const w = 1.6 + r() * 3.6, t = Math.min(4.8, 1.6 + r() * 3.4);
        if (z + w > b - 0.4) break;
        if (r() < 0.22) F.drum(X + 2.3, h, z + 1, 0.8, 1.9, [0xb9bcc0, 0x2f5f9a, 0xb03a2e][Math.floor(r() * 3)]); else if (r() < 0.86) F.box(X + 0.6, X + 1.6 + r() * 2.8, h, h + t, z, z + w, BOX[Math.floor(r() * BOX.length)]);
        z += w + 0.5 + r() * 1.2;
      }
    }
    for (const z of [a, b]) F.box(X + 4.2, X + 4.6, 0, Math.min(ceil - 1, 20), z - 0.2, z + 0.2, 0x5d6163);
    const side = r() < 0.5 ? z0 + 0.1 : z1 - 2.1; // things leaning and standing along one wall
    if (z1 - z0 > 40) { F.box(X + 12, X + 19, 0, 5 + r() * 3, side, side + 2, 0x8a6238); F.box(X + 21, X + 26, 0, 4, side, side + 2, 0x2f5f9a); for (let i = 0; i < 3; i++) F.box(X + 30 + i * 2.2, X + 30.4 + i * 2.2, 0, 14.5, side + 0.6, side + 1, [0x9a7442, 0x3f6b3a, 0x8c8f92][i]); }
  }

  /** The light in a garage, caught once from where a car stands. */
  private capture(r: Room) {
    const sc = new THREE.Scene(), cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false }), cam = new THREE.CubeCamera(1, 300, cube), pm = new THREE.PMREMGenerator(this.gl);
    const copy = r.root.clone(); copy.position.set(0, 0, 0); copy.rotation.set(0, 0, 0); copy.visible = true;
    sc.background = new THREE.Color(0x0a0b0c); sc.add(copy, cam);
    r.g.doors.forEach((d) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(d.v1 - d.v0, d.top), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.35, 1.45), toneMapped: false, side: THREE.DoubleSide })); p.position.set(0.5, d.top / 2, (d.v0 + d.v1) / 2); p.rotation.y = Math.PI / 2; sc.add(p); });
    const was = r.day.value; r.day.value = 0.6; r.led.color.setScalar(16);
    cam.position.set(-33, 9, (r.g.left + r.g.right) / 2); cam.update(this.gl, sc);
    r.led.color.setScalar(1); r.day.value = was;
    this.rt?.dispose(); this.rt = pm.fromCubemap(cube.texture); this.env = this.u.garEnv.value = this.rt.texture;
    cube.dispose(); pm.dispose();
  }

  /* ---- the cars and people in a garage: in its light, and mirrored in its floor */
  private static NONE = (() => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t.needsUpdate = true; return t; })();
  private u = {
    garEnv: { value: Garages3D.NONE as THREE.Texture }, garGain: { value: 1 },
    garAt: { value: Array.from({ length: LIT }, () => new THREE.Vector4(0, 0, 1, 0)) }, garIn: { value: Array.from({ length: LIT }, () => new THREE.Vector4()) },
  };
  /** Make a car's or a person's material take a garage's light while it's in one, instead of the street's. */
  light(mat: THREE.Material) {
    const m = mat as THREE.Material & { isMeshStandardMaterial?: boolean; tcGar?: boolean };
    if (!m.isMeshStandardMaterial || m.tcGar) return;
    m.tcGar = true;
    const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m), U = this.u;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vGar; uniform vec4 garAt[${LIT}]; uniform vec4 garIn[${LIT}];`)
        .replace('#include <project_vertex>', `#include <project_vertex>
{ vec4 q = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    q = instanceMatrix * q;
  #endif
  q = modelMatrix * q; vGar = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < ${LIT}; i++) { vec4 at = garAt[i], g = garIn[i]; vec2 d = q.xz - at.xy; float u = dot(d, at.zw), v = d.y * at.z - d.x * at.w;
    if (g.w > 0.0 && v > g.y && v < g.z && u > -g.x - 3.0 && u < 60.0) vGar = vec3(smoothstep(4.0, -14.0, u), at.zw); } }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGar; uniform sampler2D garEnv; uniform float garGain;')
        .replace('#include <envmap_physical_pars_fragment>', `#if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_CUBE_UV)
vec4 tcEnv(vec3 dir, float rough) {
  vec4 c = textureCubeUV(envMap, envMapRotation * dir, rough);
  if (vGar.x > 0.001) c = mix(c, textureCubeUV(garEnv, vec3(dir.x * vGar.y + dir.z * vGar.z, dir.y, dir.z * vGar.y - dir.x * vGar.z), rough) * garGain, vGar.x);
  return c;
}
#endif
${THREE.ShaderChunk.envmap_physical_pars_fragment.replace(/textureCubeUV\( envMap, envMapRotation \* (\w+), ([\w.]+) \)/g, 'tcEnv( $1, $2 )')}`);
    };
    m.customProgramCacheKey = () => `${key()}|gar`;
    m.needsUpdate = true;
  }
  private mirrors = new Map<string, THREE.InstancedMesh[]>();
  private mirrored = new THREE.Group();
  /** This set has gone, or has a new shape. */
  forgetMirror(key: string) { for (const m of this.mirrors.get(key) ?? []) this.mirrored.remove(m); this.mirrors.delete(key); }
  /** The cars standing in the garage the player is at, upside down under its floor: `counts` of each set's first instances. */
  reflect(sets: Map<string, Record<string, THREE.InstancedMesh>>, counts: Map<string, number>) {
    for (const l of this.mirrors.values()) for (const m of l) m.visible = false;
    const f = this.at && this.floors.get(this.at.id);
    if (!f || !this.built.get(this.at!.id)?.mirror) return;
    this.mirrored.position.y = 2 * f.y; this.mirrored.scale.y = -1;
    for (const [key, n] of counts) {
      let l = this.mirrors.get(key);
      if (!l) {
        l = Object.values(sets.get(key)!).map((src) => {
          const m = new THREE.InstancedMesh(src.geometry, src.material, 0);
          m.instanceMatrix = src.instanceMatrix; m.frustumCulled = false; m.renderOrder = -3;
          this.mirrored.add(m); return m;
        });
        this.mirrors.set(key, l);
      }
      Object.values(sets.get(key)!).forEach((src, i) => { const m = l![i]; m.visible = true; m.count = n; m.instanceColor = src.instanceColor; });
    }
  }

  /** The floor you stand on in a garage; null elsewhere. */
  floorAt(x: number, y: number): number | null {
    for (const g of this.list()) if (g.on && Math.abs(g.spec.a[0] - x) < 250 && Math.abs(g.spec.a[1] - y) < 250 && g.inside(x, y)) return this.floors.get(g.id)?.y ?? null;
    return null;
  }
  /** How high a camera can go in front of it: no higher than its doors, or it's in the eaves. */
  eaves(g: Garage) { const h = this.doors.get(g.id)?.hung; return h?.length ? this.floors.get(g.id)!.y + Math.min(...h.map((d) => d.H)) - 1.5 : Infinity; }
  /** How high a camera can go in this garage: under the ceiling, and under doors that are up. */
  headroom(g: Garage) { return Math.min((this.floors.get(g.id)?.ceil ?? 22) - 4, ...(this.doors.get(g.id)?.hung ?? []).filter((h) => g.doors[h.i].open > 0.1).map((h) => h.H + 0.5)); }
  /** Per frame: doors where the sim has them; the room behind one while a door is up or someone's in it. `gain`: how strongly the scene shows its surroundings' light now. */
  update(c: City, day: number, gain: number, blocks = true) {
    const w = this.w();
    if (w !== this.world) { this.world = w; for (const id of [...this.built.keys()]) this.drop(id); for (const [id, D] of this.doors) if (D.fit) this.forget(id, D); }
    const who = c.seats.map((q) => q.player), all = this.list(), here = new Set(all.map((g) => g.id));
    for (const [id, D] of this.doors) if (D.fit && !here.has(id)) this.forget(id, D);
    for (const g of all) if (g.spec.own && g.fit) { // found on the map, and measured (again)
      const D = this.doors.get(g.id);
      if (D && D.fit !== g.fit && !g.doors.some((d) => d.open > 0)) this.forget(g.id, D);
      if (!this.doors.has(g.id)) this.hangOwn(g);
    }
    if (blocks) for (const g of all) if (g.spec.photo && g.on && !this.doors.has(g.id)) this.hangNear(g);
    for (const D of this.doors.values()) if (D.fit) D.root.visible = false;
    for (const R of holes.holeRoom.value) R.x = 0;
    let cut = 0;
    const on = all.filter((g) => g.on && this.doors.has(g.id) && (g.spec.own || blocks));
    let best = Infinity, lit = 0; this.at = null; this.u.garGain.value = 1 / Math.max(0.05, gain);
    for (const g of on) {
      const near = Math.min(...who.map((p) => Math.hypot(p.x - g.spec.a[0], p.y - g.spec.a[1])));
      if (near > 1500) { if (this.built.has(g.id)) this.drop(g.id); continue; }
      this.move(g, this.doors.get(g.id)!);
      const inside = who.some((p) => p.shop === undefined && g.inside(p.x, p.y)), show = inside || g.doors.some((d) => d.open > 0);
      const D = this.doors.get(g.id)!, night = Math.max(0, 1 - day * 1.4);
      if (D.fit) D.root.visible = show;
      for (const o of D.behind) o.visible = show && (o.name !== 'shine' || night > 0);
      D.shine.forEach((m, i) => m.color.setScalar(night * g.doors[i].open));
      let r = this.built.get(g.id);
      if (!r && (show || near < 400)) this.built.set(g.id, (r = this.build(g)));
      if (!r) continue;
      r.root.visible = show;
      r.day.value = 1.5 * day * (g.doors.reduce((s, d) => s + d.open, 0) / g.doors.length);
      if (!this.env && near < 400) this.capture(r);
      if (!show) continue;
      if (near < best) { best = near; this.at = g; }
      if (D.fit && cut < HOLES) { // through the wall that stands there
        const f = this.floors.get(g.id)!, d0 = g.doors[0], d1 = g.doors[g.doors.length - 1];
        holes.holeAt.value[cut].set(g.spec.a[0], g.spec.a[1], g.ux, g.uy); holes.holeRoom.value[cut].set(g.deep + 0.5, g.left - 0.5, g.right + 0.5, f.y + f.ceil + 0.5); holes.holeMouth.value[cut++].set(d0.v0 - 1, d1.v1 + 1, g.spec.photo ? f.y0 + Math.max(...g.doors.map((d) => d.top)) : f.y + Math.max(...g.doors.map((d) => d.top)) + 1, g.spec.photo ? f.y - 0.6 : f.y);
      }
      if (this.env && lit < LIT) { this.u.garAt.value[lit].set(g.spec.a[0], g.spec.a[1], g.ux, g.uy); this.u.garIn.value[lit++].set(g.deep, g.left, g.right, 1); }
    }
    while (lit < LIT) this.u.garIn.value[lit++].w = 0;
  }
  private forget(id: number, D: Doors) {
    this.drop(id); this.group.remove(D.root); this.doors.delete(id); this.floors.delete(id);
    D.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); for (const m of D.shine) m.dispose();
  }
  private drop(id: number) {
    const r = this.built.get(id);
    if (!r) return;
    this.group.remove(r.root); r.geos.forEach((g) => g.dispose()); r.mats.forEach((m) => m.dispose());
    this.built.delete(id);
  }
  dispose() { for (const id of [...this.built.keys()]) this.drop(id); this.rt?.dispose(); }
}
