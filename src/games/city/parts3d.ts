/** Shared three.js building blocks for Sunset City: geometry builder, textures, car models. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS, type CarKind } from './sim';
export function nightness(h: number): number {
  if (h >= 19.6 && h < 21) return (h - 19.6) / 1.4;
  if (h >= 21 || h < 5) return 1;
  if (h >= 5 && h < 6.6) return 1 - (h - 5) / 1.6;
  return 0;
}
export function golden(h: number): number {
  return Math.max(0, 1 - Math.abs(h - 18.6) / 2) + Math.max(0, 1 - Math.abs(h - 6.4) / 1.2) * 0.7;
}
export function hash(n: number): number {
  n = (n ^ 61) ^ (n >>> 16);
  n = Math.imul(n, 0x27d4eb2d);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}
export const col = (s: string) => new THREE.Color(s);

/* ------------------------------------------------------------------ geometry builder */
export class Geo {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = [];
  quad(a: number[], b: number[], cc: number[], d: number[], color: THREE.Color, uv: number[] = [0, 0, 1, 0, 1, 1, 0, 1], nrm?: number[]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let pts = [a, b, cc, d], uvs = uv;
    if (nrm && nx * nrm[0] + ny * nrm[1] + nz * nrm[2] < 0) {
      pts = [a, d, cc, b];
      uvs = [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]];
      nx = -nx; ny = -ny; nz = -nz;
    }
    for (const k of [0, 1, 2, 0, 2, 3]) {
      this.p.push(pts[k][0], pts[k][1], pts[k][2]);
      this.n.push(nx, ny, nz);
      this.uv.push(uvs[k * 2], uvs[k * 2 + 1]);
      this.c.push(color.r, color.g, color.b);
    }
  }
  tri(a: number[], b: number[], cc: number[], color: THREE.Color, nrm: number[]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let pts = [a, b, cc];
    if (nx * nrm[0] + ny * nrm[1] + nz * nrm[2] < 0) { pts = [a, cc, b]; nx = -nx; ny = -ny; nz = -nz; }
    for (const q of pts) { this.p.push(q[0], q[1], q[2]); this.n.push(nx, ny, nz); this.uv.push(0, 0); this.c.push(color.r, color.g, color.b); }
  }
  /** Flat rectangle on the ground at height y, world-space UVs (scale s). */
  rect(x0: number, z0: number, x1: number, z1: number, y: number, color: THREE.Color, s = 1 / 64) {
    this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], color, [x0 * s, z0 * s, x1 * s, z0 * s, x1 * s, z1 * s, x0 * s, z1 * s], [0, 1, 0]);
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: THREE.Color, top?: THREE.Color) {
    this.rect(x0, z0, x1, z1, y1, top ?? color);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], color, undefined, [0, 0, -1]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, undefined, [0, 0, 1]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, undefined, [-1, 0, 0]);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], color, undefined, [1, 0, 0]);
  }
  /** Four walls with UVs measured in window cells; uOff varies the lit pattern per building. */
  walls(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, color: THREE.Color, cw: number, ch: number, uOff: number, vOff: number) {
    const sides: [number[], number[], number[]][] = [
      [[x0, z0], [x1, z0], [0, 0, -1]], [[x1, z0], [x1, z1], [1, 0, 0]], [[x1, z1], [x0, z1], [0, 0, 1]], [[x0, z1], [x0, z0], [-1, 0, 0]],
    ];
    let u = uOff;
    for (const [a, b, nrm] of sides) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u1 = u + Math.max(1, Math.round(L / cw)) / 8;
      const va = vOff + y0 / ch / 8, vb = vOff + Math.max(1, Math.round((y1 - y0) / ch)) / 8 + y0 / ch / 8;
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], color, [u, va, u1, va, u1, vb, u, vb], nrm);
      u = u1;
    }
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

/* ------------------------------------------------------------------ textures */
/** A smaller copy of a picture, for machines with little memory: the big one never reaches the graphics card. */
export function shrink<T extends THREE.Texture | null>(t: T, px: number): T {
  const im = t?.image as ImageBitmap | HTMLImageElement | undefined;
  if (!t || !im || Math.max(im.width, im.height) <= px) return t;
  const k = px / Math.max(im.width, im.height), cv = document.createElement('canvas');
  cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
  cv.getContext('2d')!.drawImage(im, 0, 0, cv.width, cv.height);
  t.image = cv; t.needsUpdate = true;
  (im as ImageBitmap).close?.();
  return t;
}
export function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = true): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export function glowTex() {
  return canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  }, false);
}

/* ------------------------------------------------------------------ instanced helpers */
export function inst(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, cast = false): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, n);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.castShadow = cast;
  m.receiveShadow = false;
  m.frustumCulled = false;
  m.count = 0;
  return m;
}

/** Car body shapes, built along +x (front), centred, wheels on y=0. */
export function carGeos(kind: CarKind) {
  const md = MODELS[kind];
  const L = md.l, Wd = md.w;
  const tall = kind === 'suv' || kind === 'van' ? 1.18 : kind === 'pickup' ? 1.1 : 1;
  const low = kind === 'sports' || kind === 'selva' || kind === 'goblin' ? 0.8 : 1;
  const hx = L / 2, hz = Wd / 2;
  const y0 = 2.8, yb = (kind === 'van' ? 11 : 9) * low * tall;
  const bev = 1.2;
  const extrude = (shape: THREE.Shape, depth: number, b = bev) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: depth - b * 2, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.8, bevelSegments: 3, curveSegments: 8 });
    g.translate(0, 0, -(depth - b * 2) / 2);
    return g.toNonIndexed();
  };
  // Lower body: side profile with a rounded nose, sloping hood and a tucked tail.
  const s = new THREE.Shape();
  s.moveTo(-hx + 2, y0);
  s.lineTo(hx - 3, y0);
  s.quadraticCurveTo(hx, y0, hx, y0 + 3);
  s.lineTo(hx, yb - 3.5);
  s.quadraticCurveTo(hx - 0.5, yb - 1.6, hx - 5, yb - 1.2);
  s.lineTo(hx * 0.35, yb);
  s.lineTo(-hx + 4, yb);
  s.quadraticCurveTo(-hx, yb, -hx, yb - 3);
  s.lineTo(-hx, y0 + 2);
  s.quadraticCurveTo(-hx, y0, -hx + 2, y0);
  const parts: THREE.BufferGeometry[] = [extrude(s, Wd - 0.4)];
  // Greenhouse.
  let c0 = -L * 0.3, c1 = L * 0.2, ch = 7.5 * low * tall;
  if (kind === 'pickup') { c0 = -L * 0.05; c1 = L * 0.22; }
  if (kind === 'van') { c0 = -hx + 1.5; c1 = L * 0.3; ch = 9; }
  if (kind === 'hatch') { c0 = -hx + 2.5; c1 = L * 0.16; }
  if (kind === 'suv') c0 = -hx + 3;
  const top = yb + ch, rake = (c1 - c0) * (kind === 'van' ? 0.08 : kind === 'sports' ? 0.4 : 0.28);
  const g = new THREE.Shape();
  g.moveTo(c0, yb - 0.5);
  g.lineTo(c1 + 1, yb - 0.5);
  g.quadraticCurveTo(c1 - rake * 0.55, top - ch * 0.35, c1 - rake, top);
  g.lineTo(c0 + rake * 0.35, top);
  g.quadraticCurveTo(c0 - 0.6, top - ch * 0.25, c0, yb - 0.5);
  const glass = extrude(g, Wd - 3.6, 1.0);
  // Body-coloured roof skin.
  const r = new THREE.Shape();
  r.moveTo(c1 - rake - 0.4, top - 1.0);
  r.lineTo(c1 - rake + 0.6, top - 0.2);
  r.quadraticCurveTo(c1 - rake, top + 0.9, c1 - rake - 2, top + 0.9);
  r.lineTo(c0 + rake * 0.35 + 1.5, top + 0.9);
  r.quadraticCurveTo(c0 + rake * 0.35 - 0.6, top + 0.9, c0 + rake * 0.35 - 0.8, top - 1.0);
  parts.push(extrude(r, Wd - 3.2, 0.8));
  if (kind === 'pickup') {
    const bed = new Geo(), w = col('#ffffff');
    bed.box(-hx + 1, yb - 1, -hz + 0.2, c0 - 0.5, yb + 3.5, -hz + 1.6, w);
    bed.box(-hx + 1, yb - 1, hz - 1.6, c0 - 0.5, yb + 3.5, hz - 0.2, w);
    bed.box(-hx + 0.2, yb - 1, -hz + 0.2, -hx + 1.6, yb + 3.5, hz - 0.2, w);
    const bg = bed.build()!; bg.deleteAttribute('color'); parts.push(bg);
  }
  // Wing mirrors.
  const mir = new Geo(), wc = col('#ffffff');
  mir.box(c1 - 2.5, yb + 0.5, -hz - 1.6, c1 - 0.5, yb + 2.4, -hz + 0.5, wc);
  mir.box(c1 - 2.5, yb + 0.5, hz - 0.5, c1 - 0.5, yb + 2.4, hz + 1.6, wc);
  const mg = mir.build()!; mg.deleteAttribute('color'); parts.push(mg);
  const body = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }))!;
  body.computeVertexNormals();
  glass.deleteAttribute('uv');

  // Wheels: round tyres plus silver rims.
  const wr = kind === 'suv' || kind === 'pickup' || kind === 'van' ? 4.3 : 3.8, wx = L * 0.31, ww = 3.2;
  const tyres: THREE.BufferGeometry[] = [], rims: THREE.BufferGeometry[] = [];
  for (const sx of [-wx, wx]) for (const sz of [-hz + ww / 2 - 0.2, hz - ww / 2 + 0.2]) {
    tyres.push(new THREE.CylinderGeometry(wr, wr, ww, 16).rotateX(Math.PI / 2).translate(sx, wr, sz));
    const out = sz > 0 ? 1 : -1;
    rims.push(new THREE.CylinderGeometry(wr * 0.5, wr * 0.5, 0.4, 12).rotateX(Math.PI / 2).translate(sx, wr, sz + out * (ww / 2)));
  }
  const tidy = (a: THREE.BufferGeometry[]) => mergeGeometries(a.map((x) => { const n = x.toNonIndexed(); n.deleteAttribute('uv'); return n; }))!;

  const head = new Geo(), tail = new Geo(), white = col('#ffffff');
  head.box(hx - 1.2, yb - 4.2, -hz + 1.8, hx + 0.2, yb - 2.4, -hz + 5.2, white);
  head.box(hx - 1.2, yb - 4.2, hz - 5.2, hx + 0.2, yb - 2.4, hz - 1.8, white);
  tail.box(-hx - 0.3, yb - 3.6, -hz + 1.2, -hx + 0.5, yb - 1.6, -hz + 5.5, white);
  tail.box(-hx - 0.3, yb - 3.6, hz - 5.5, -hx + 0.5, yb - 1.6, hz - 1.2, white);
  const extra = new Geo();
  const tz = (Wd - 3.6) / 2;
  if (kind === 'police') {
    extra.box(-3, top + 0.9, -tz + 1, 3, top + 3, -0.6, white);
    extra.box(-3, top + 0.9, 0.6, 3, top + 3, tz - 1, white);
  } else if (kind === 'taxi') extra.box(-3, top + 0.9, -4, 3, top + 3.6, 4, white);
  return { body, glass, wheel: tidy(tyres), rim: tidy(rims), head: head.build()!, tail: tail.build()!, extra: extra.build(), top };
}

export const KINDS: CarKind[] = ['sedan', 'hatch', 'suv', 'sports', 'pickup', 'van', 'taxi', 'police', 'selva', 'goblin'];

export interface CarSet { body: THREE.InstancedMesh; glass: THREE.InstancedMesh; wheel: THREE.InstancedMesh; rim: THREE.InstancedMesh; head: THREE.InstancedMesh; tail: THREE.InstancedMesh; extra: THREE.InstancedMesh | null }
