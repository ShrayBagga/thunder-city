/**
 * Detailed procedural models for Sunset City.
 *
 * People: ~100 primitives grouped into 15 jointed body segments (each segment is one
 * merged, instanced mesh so a whole crowd costs 15 draw calls). Each vertex carries a
 * "slot" (skin / shirt / pants / hair / shoes / …) and each instance carries its own
 * palette, so every person is dressed differently.
 *
 * Cars: ~75 primitives per car merged by material (paint, glass, trim, chrome, tyres,
 * lights, plates).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODELS, type CarKind } from './sim';

/* ------------------------------------------------------------------ helpers */
export const enum Slot { Skin = 0, Shirt = 1, Pants = 2, Hair = 3, Shoe = 4, White = 5, Dark = 6, Belt = 7, Metal = 8, Lip = 9, Sock = 10 }

class Parts {
  list: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, slot = 0) {
    const n = g.toNonIndexed();
    n.deleteAttribute('uv');
    n.setAttribute('slot', new THREE.Float32BufferAttribute(new Array(n.attributes.position.count).fill(slot), 1));
    this.list.push(n);
    return this;
  }
  get count() { return this.list.length; }
  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list)!;
    g.computeBoundingSphere();
    return g;
  }
}
const T = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  g.scale(sx, sy, sz);
  g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
  return g.translate(x, y, z);
};
const sph = (r: number, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);
const cap = (r: number, len: number, seg = 8) => new THREE.CapsuleGeometry(r, len, 3, seg);
const cyl = (r0: number, r1: number, h: number, seg = 10) => new THREE.CylinderGeometry(r0, r1, h, seg);
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z);
const torus = (r: number, t: number) => new THREE.TorusGeometry(r, t, 5, 14);

/* ------------------------------------------------------------------ people */
/** Joint positions (character faces +x, feet at y = 0, ~1.75 m tall). */
export const J = {
  hip: 9.2, hipZ: 1.05, knee: 4.95, ankle: 0.85,
  waist: 10.6, neck: 15.9, shoulder: 15.25, shoulderZ: 2.25, elbow: 3.0, wrist: 2.65,
};
export type Seg = 'pelvis' | 'torso' | 'head' | 'thighL' | 'thighR' | 'shinL' | 'shinR' | 'footL' | 'footR' | 'upperL' | 'upperR' | 'foreL' | 'foreR' | 'handL' | 'handR';
export const SEGS: Seg[] = ['pelvis', 'torso', 'head', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR', 'upperL', 'upperR', 'foreL', 'foreR', 'handL', 'handR'];

/** Every segment is modelled around its own joint (origin), hanging down -y where relevant. */
export function buildHuman(): { geos: Record<Seg, THREE.BufferGeometry>; shapes: number } {
  const P: Record<Seg, Parts> = Object.fromEntries(SEGS.map((s) => [s, new Parts()])) as Record<Seg, Parts>;
  // Pelvis (origin at hip height): hips, belt, buckle, pockets, fly.
  P.pelvis.add(T(cap(1.55, 1.7, 12), 0, 0.2, 0, Math.PI / 2, 0, 0, 0.82, 1, 1), Slot.Pants);
  P.pelvis.add(T(cyl(1.62, 1.62, 0.45, 16), 0, 1.25, 0, 0, 0, 0, 0.8, 1, 1.32), Slot.Belt);
  P.pelvis.add(T(box(0.18, 0.4, 0.55), 1.32, 1.25, 0), Slot.Metal);
  P.pelvis.add(T(box(0.12, 0.9, 0.9), -1.2, 0.35, -0.75), Slot.Pants);
  P.pelvis.add(T(box(0.12, 0.9, 0.9), -1.2, 0.35, 0.75), Slot.Pants);
  P.pelvis.add(T(box(0.1, 1.0, 0.12), 1.3, 0.35, 0), Slot.Dark);
  // Torso (origin at waist): abdomen, chest, back, shoulder caps, collar, hem, buttons, pocket.
  P.torso.add(T(cap(1.65, 1.6, 14), 0, 1.1, 0, 0, 0, 0, 0.78, 1, 1.18), Slot.Shirt);
  P.torso.add(T(sph(2.2, 16, 10), 0.05, 3.25, 0, 0, 0, 0, 0.62, 0.78, 1.0), Slot.Shirt);
  P.torso.add(T(sph(2.0, 12, 8), -0.35, 3.6, 0, 0, 0, 0, 0.5, 0.75, 1.0), Slot.Shirt);
  P.torso.add(T(sph(0.95, 10, 8), 0, 4.55, -2.0, 0, 0, 0, 1, 0.9, 1), Slot.Shirt);
  P.torso.add(T(sph(0.95, 10, 8), 0, 4.55, 2.0, 0, 0, 0, 1, 0.9, 1), Slot.Shirt);
  P.torso.add(T(torus(0.82, 0.22), 0.1, 5.25, 0, Math.PI / 2, 0, 0, 1, 1, 1), Slot.Shirt);
  P.torso.add(T(cyl(1.42, 1.5, 0.3, 16), 0, -0.25, 0, 0, 0, 0, 0.8, 1, 1.15), Slot.Shirt);
  for (let k = 0; k < 4; k++) P.torso.add(T(cyl(0.12, 0.12, 0.08, 6), 1.33, 0.7 + k * 1.05, 0, 0, 0, Math.PI / 2), Slot.White);
  P.torso.add(T(box(0.1, 0.75, 0.8), 1.24, 3.2, 0.95), Slot.Shirt);
  // Head (origin at neck base): neck, skull, jaw, chin, nose, ears, eyes, irises, brows, lips, hair.
  const H = P.head;
  H.add(T(cyl(0.62, 0.72, 1.3, 10), 0, 0.5, 0), Slot.Skin);
  H.add(T(sph(1.5, 18, 14), 0, 2.25, 0, 0, 0, 0, 0.98, 1.08, 0.9), Slot.Skin);
  H.add(T(sph(1.1, 14, 10), 0.45, 1.55, 0, 0, 0, 0, 1, 0.75, 1.05), Slot.Skin);
  H.add(T(sph(0.45, 10, 8), 1.05, 1.2, 0), Slot.Skin);
  H.add(T(new THREE.ConeGeometry(0.28, 0.75, 8), 1.55, 2.05, 0, 0, 0, -Math.PI / 2 + 0.25), Slot.Skin);
  for (const z of [-1, 1]) {
    H.add(T(sph(0.38, 8, 6), -0.1, 2.15, z * 1.35, 0, 0, 0, 0.5, 1, 0.35), Slot.Skin);
    H.add(T(sph(0.25, 10, 8), 1.22, 2.42, z * 0.5, 0, 0, 0, 0.6, 0.8, 1), Slot.White);
    H.add(T(sph(0.13, 8, 6), 1.36, 2.42, z * 0.5), Slot.Dark);
    H.add(T(box(0.14, 0.12, 0.55), 1.3, 2.78, z * 0.52, z * 0.12, 0, 0), Slot.Hair);
  }
  H.add(T(cap(0.11, 0.45, 6), 1.33, 1.62, 0, Math.PI / 2), Slot.Lip);
  H.add(T(cap(0.1, 0.38, 6), 1.3, 1.48, 0, Math.PI / 2), Slot.Lip);
  H.add(T(new THREE.SphereGeometry(1.6, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), -0.1, 2.38, 0, 0, 0, 0, 0.98, 1.05, 0.93), Slot.Hair);
  H.add(T(sph(0.62, 10, 8), 0.7, 3.55, -0.55), Slot.Hair);
  H.add(T(sph(0.62, 10, 8), 0.75, 3.55, 0.45), Slot.Hair);
  H.add(T(sph(0.75, 10, 8), -0.75, 3.3, 0), Slot.Hair);
  H.add(T(sph(0.6, 10, 8), -1.05, 2.4, -0.7), Slot.Hair);
  H.add(T(sph(0.6, 10, 8), -1.05, 2.4, 0.7), Slot.Hair);
  // Legs (thigh origin at hip, shin at knee, foot at ankle).
  for (const [side, th, sh, ft] of [['L', P.thighL, P.shinL, P.footL], ['R', P.thighR, P.shinR, P.footR]] as const) {
    void side;
    const thigh = J.hip - J.knee, shin = J.knee - J.ankle;
    th.add(T(cap(1.0, thigh - 1.2, 10), 0, -thigh / 2, 0), Slot.Pants);
    th.add(T(box(0.1, 1.6, 0.06), 0, -thigh / 2, 0.98), Slot.Dark); // outer seam
    sh.add(T(sph(0.88, 10, 8), 0.1, 0, 0), Slot.Pants);
    sh.add(T(cap(0.82, shin - 1.4, 10), 0, -shin / 2, 0, 0, 0, 0, 1, 1, 0.92), Slot.Pants);
    sh.add(T(cyl(0.92, 0.95, 0.35, 12), 0, -shin + 0.6, 0), Slot.Pants);
    sh.add(T(cyl(0.55, 0.5, 0.5, 10), 0, -shin + 0.2, 0), Slot.Sock);
    ft.add(T(cap(0.62, 1.7, 10), 0.75, -0.25, 0, 0, 0, Math.PI / 2, 1, 1, 1.05), Slot.Shoe);
    ft.add(T(box(3.2, 0.28, 1.25), 0.7, -0.72, 0), Slot.White);
    ft.add(T(sph(0.62, 10, 6), 2.05, -0.38, 0, 0, 0, 0, 1, 0.75, 1), Slot.White);
    ft.add(T(sph(0.6, 10, 6), -0.55, -0.35, 0, 0, 0, 0, 0.9, 0.9, 1), Slot.Shoe);
    ft.add(T(box(0.8, 0.12, 0.5), 0.65, 0.18, 0, 0, 0, -0.35), Slot.Shoe);
    for (let k = 0; k < 3; k++) ft.add(T(box(0.08, 0.06, 0.7), 0.85 + k * 0.32, 0.12 - k * 0.12, 0), Slot.White);
  }
  // Arms (upper origin at shoulder, forearm at elbow, hand at wrist).
  for (const [up, fo, ha, left] of [[P.upperL, P.foreL, P.handL, true], [P.upperR, P.foreR, P.handR, false]] as const) {
    up.add(T(cap(0.68, J.elbow - 1.1, 10), 0, -J.elbow / 2, 0), Slot.Shirt);
    up.add(T(torus(0.68, 0.14), 0, -J.elbow * 0.55, 0, Math.PI / 2), Slot.Shirt);
    up.add(T(cap(0.58, J.elbow * 0.35, 8), 0, -J.elbow * 0.78, 0), Slot.Skin);
    fo.add(T(sph(0.55, 8, 6), 0, 0, 0), Slot.Skin);
    fo.add(T(cap(0.5, J.wrist - 0.9, 10), 0, -J.wrist / 2, 0, 0, 0, 0, 1, 1, 0.9), Slot.Skin);
    if (left) fo.add(T(cyl(0.48, 0.48, 0.3, 12), 0, -J.wrist + 0.35, 0), Slot.Metal);
    ha.add(T(box(0.55, 1.05, 0.95), 0, -0.55, 0), Slot.Skin);
    const tz = left ? 1 : -1;
    ha.add(T(cap(0.17, 0.35, 6), 0.32, -0.5, tz * 0.48, 0, 0, 0.6), Slot.Skin);
    ha.add(T(cap(0.15, 0.3, 6), 0.55, -0.85, tz * 0.55, 0, 0, 0.3), Slot.Skin);
    for (let f = 0; f < 4; f++) {
      const z = -0.33 + f * 0.22;
      const len = f === 1 || f === 2 ? 0.42 : 0.34;
      ha.add(T(cap(0.11, len, 5), 0, -1.25, z), Slot.Skin);
      ha.add(T(cap(0.1, len * 0.8, 5), 0.06, -1.25 - len - 0.18, z, 0, 0, 0.25), Slot.Skin);
    }
  }
  let shapes = 0;
  const geos = {} as Record<Seg, THREE.BufferGeometry>;
  for (const s of SEGS) { shapes += P[s].count; geos[s] = P[s].build(); }
  return { geos, shapes };
}

/** Per-instance outfit colours, fed to the shader by slot. */
export const OUTFIT_ATTRS = ['iSkin', 'iShirt', 'iPants', 'iHair', 'iShoe'] as const;

/** MeshStandardMaterial that colours vertices by slot from per-instance palettes. */
export function humanMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float slot; attribute vec3 iSkin; attribute vec3 iShirt; attribute vec3 iPants; attribute vec3 iHair; attribute vec3 iShoe;
varying vec3 vSlotCol; varying float vRough;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
float sl = slot + 0.5;
vRough = 0.8;
if (sl < 1.0) { vSlotCol = iSkin; vRough = 0.55; }
else if (sl < 2.0) vSlotCol = iShirt;
else if (sl < 3.0) vSlotCol = iPants;
else if (sl < 4.0) { vSlotCol = iHair; vRough = 0.5; }
else if (sl < 5.0) { vSlotCol = iShoe; vRough = 0.45; }
else if (sl < 6.0) vSlotCol = vec3(0.92);
else if (sl < 7.0) vSlotCol = vec3(0.04);
else if (sl < 8.0) vSlotCol = vec3(0.17, 0.11, 0.07);
else if (sl < 9.0) { vSlotCol = vec3(0.75); vRough = 0.2; }
else if (sl < 10.0) vSlotCol = iSkin * vec3(0.78, 0.52, 0.5);
else vSlotCol = vec3(0.9);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlotCol; varying float vRough;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vSlotCol;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vRough;');
  };
  m.customProgramCacheKey = () => 'human-slots';
  return m;
}

/* ------------------------------------------------------------------ cars */
export interface CarGeos {
  paint: THREE.BufferGeometry; glass: THREE.BufferGeometry; trim: THREE.BufferGeometry; chrome: THREE.BufferGeometry;
  tyre: THREE.BufferGeometry; head: THREE.BufferGeometry; tail: THREE.BufferGeometry; plate: THREE.BufferGeometry;
  amber: THREE.BufferGeometry; extra: THREE.BufferGeometry | null; shapes: number;
}

export function buildCar(kind: CarKind): CarGeos {
  const md = MODELS[kind];
  const L = md.l, Wd = md.w;
  const tall = kind === 'suv' || kind === 'van' ? 1.18 : kind === 'pickup' ? 1.1 : 1;
  const low = kind === 'sports' || kind === 'selva' || kind === 'goblin' ? 0.82 : 1;
  const hx = L / 2, hz = Wd / 2;
  const y0 = 2.8, yb = (kind === 'van' ? 11 : 9) * low * tall;
  const G: Record<string, THREE.BufferGeometry[]> = { paint: [], glass: [], trim: [], chrome: [], tyre: [], head: [], tail: [], plate: [], amber: [], extra: [] };
  const add = (k: string, g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); G[k].push(n); };
  const extrude = (shape: THREE.Shape, depth: number, b = 1.2) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: depth - b * 2, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.8, bevelSegments: 3, curveSegments: 10 });
    return g.translate(0, 0, -(depth - b * 2) / 2);
  };
  // 1 body shell
  const s = new THREE.Shape();
  s.moveTo(-hx + 2, y0); s.lineTo(hx - 3, y0); s.quadraticCurveTo(hx, y0, hx, y0 + 3); s.lineTo(hx, yb - 3.5);
  s.quadraticCurveTo(hx - 0.5, yb - 1.6, hx - 5, yb - 1.2); s.lineTo(hx * 0.35, yb); s.lineTo(-hx + 4, yb);
  s.quadraticCurveTo(-hx, yb, -hx, yb - 3); s.lineTo(-hx, y0 + 2); s.quadraticCurveTo(-hx, y0, -hx + 2, y0);
  add('paint', extrude(s, Wd - 0.4));
  // 2 greenhouse glass, 3 roof skin
  let c0 = -L * 0.3, c1 = L * 0.2, ch = 7.5 * low * tall;
  if (kind === 'pickup') { c0 = -L * 0.05; c1 = L * 0.22; }
  if (kind === 'van') { c0 = -hx + 1.5; c1 = L * 0.3; ch = 9; }
  if (kind === 'hatch') { c0 = -hx + 2.5; c1 = L * 0.16; }
  if (kind === 'suv') c0 = -hx + 3;
  const top = yb + ch, rake = (c1 - c0) * (kind === 'van' ? 0.08 : kind === 'sports' ? 0.4 : 0.28);
  const g = new THREE.Shape();
  g.moveTo(c0, yb - 0.5); g.lineTo(c1 + 1, yb - 0.5); g.quadraticCurveTo(c1 - rake * 0.55, top - ch * 0.35, c1 - rake, top);
  g.lineTo(c0 + rake * 0.35, top); g.quadraticCurveTo(c0 - 0.6, top - ch * 0.25, c0, yb - 0.5);
  add('glass', extrude(g, Wd - 3.6, 1.0));
  const r = new THREE.Shape();
  r.moveTo(c1 - rake - 0.4, top - 1.0); r.lineTo(c1 - rake + 0.6, top - 0.2); r.quadraticCurveTo(c1 - rake, top + 0.9, c1 - rake - 2, top + 0.9);
  r.lineTo(c0 + rake * 0.35 + 1.5, top + 0.9); r.quadraticCurveTo(c0 + rake * 0.35 - 0.6, top + 0.9, c0 + rake * 0.35 - 0.8, top - 1.0);
  add('paint', extrude(r, Wd - 3.2, 0.8));
  const tz = (Wd - 3.6) / 2;
  // 4 hood panel, 5 trunk lid
  add('paint', T(box(hx - c1 - 5, 0.5, Wd - 4), (hx + c1) / 2 - 1.5, yb - 0.6, 0, 0, 0, -0.06));
  add('paint', T(box(Math.max(2, c0 + hx - 3), 0.5, Wd - 4), (c0 - hx) / 2 + 0.5, yb + 0.1, 0));
  // 6-9 wheel-arch flares
  const wx = L * 0.31, wr = kind === 'suv' || kind === 'pickup' || kind === 'van' ? 4.3 : 3.8;
  for (const sx of [-wx, wx]) for (const sz of [-1, 1]) add('trim', T(new THREE.TorusGeometry(wr + 0.9, 0.55, 5, 14, Math.PI), sx, wr, sz * (hz - 0.2)));
  // 10-11 bumpers, 12 grille, 13-17 slats, 18 grille surround, 19 badge
  add('trim', T(box(2.2, 2.6, Wd - 1), hx - 0.4, y0 + 1.4, 0));
  add('trim', T(box(2.2, 2.6, Wd - 1), -hx + 0.4, y0 + 1.4, 0));
  add('trim', T(box(0.5, 2.6, Wd * 0.45), hx + 0.1, yb - 4.4, 0));
  for (let k = 0; k < 5; k++) add('chrome', T(box(0.3, 0.18, Wd * 0.44), hx + 0.35, yb - 5.5 + k * 0.55, 0));
  add('chrome', T(new THREE.TorusGeometry(1, 0.12, 4, 16), hx + 0.35, yb - 4.4, 0, 0, Math.PI / 2, 0, 1.6, 1.6 * 0.7, Wd * 0.25));
  add('chrome', T(cyl(0.55, 0.55, 0.2, 12), hx + 0.5, yb - 3.0, 0, 0, 0, Math.PI / 2));
  // 20-21 headlight housings, 22-23 lenses, 24-25 fog lights, 26-27 tail lenses, 28 third brake light, 29-30 side indicators
  for (const z of [-1, 1]) {
    add('chrome', T(box(1.2, 2.0, 4.0), hx - 0.5, yb - 3.2, z * (hz - 3.4)));
    add('head', T(box(0.6, 1.5, 3.4), hx + 0.15, yb - 3.2, z * (hz - 3.4)));
    add('head', T(cyl(0.55, 0.55, 0.4, 10), hx + 0.15, y0 + 1.6, z * (hz - 2.4), 0, 0, Math.PI / 2));
    add('tail', T(box(0.7, 1.8, 4.2), -hx - 0.2, yb - 2.6, z * (hz - 3.0)));
    add('amber', T(box(1.4, 0.5, 0.3), hx * 0.62, yb - 1.8, z * (hz + 0.05)));
  }
  add('tail', T(box(0.4, 0.4, 3.6), c0 + rake * 0.35 - 0.6, top - 0.6, 0));
  // 31-32 plates, 33-34 plate frames
  add('plate', T(box(0.2, 1.5, 3.4), hx + 0.75, y0 + 2.0, 0));
  add('plate', T(box(0.2, 1.5, 3.4), -hx - 0.75, y0 + 2.0, 0));
  add('trim', T(box(0.12, 1.75, 3.7), hx + 0.68, y0 + 2.0, 0));
  add('trim', T(box(0.12, 1.75, 3.7), -hx - 0.68, y0 + 2.0, 0));
  // 35-38 mirror arms + housings, 39-42 door handles, 43-46 door seams, 47-48 side skirts, 49-50 window trim
  for (const z of [-1, 1]) {
    add('trim', T(box(1.2, 0.5, 1.4), c1 - 1.0, yb + 0.9, z * (hz + 0.3)));
    add('paint', T(sph(1, 10, 8), c1 - 1.4, yb + 1.6, z * (hz + 1.2), 0, 0, 0, 1.1, 0.8, 0.9));
    for (const dx of [c1 - 5, (c0 + c1) / 2 - 3]) add('chrome', T(box(1.6, 0.35, 0.3), dx, yb - 2.2, z * (hz + 0.05)));
    for (const dx of [c1 - 0.5, (c0 + c1) / 2 - 0.5]) add('trim', T(box(0.15, yb - y0 - 2.5, 0.12), dx, (yb + y0) / 2 + 0.3, z * (hz + 0.02)));
    add('trim', T(box(L * 0.55, 1.0, 0.5), 0, y0 + 0.5, z * (hz - 0.1)));
    add('chrome', T(box(c1 - c0, 0.25, 0.2), (c0 + c1) / 2, yb - 0.3, z * (tz + 0.3)));
  }
  // 51-52 wipers, 53 exhaust, 54-55 roof rails / antenna
  for (const z of [-1, 1]) add('trim', T(box(0.2, 0.2, Wd * 0.38), c1 + 0.2, yb + 0.2, z * Wd * 0.2, 0, 0.25 * z, 0));
  add('chrome', T(cyl(0.45, 0.45, 2.2, 10), -hx - 0.4, y0 + 0.4, hz - 4, 0, 0, Math.PI / 2));
  if (kind === 'suv' || kind === 'van') for (const z of [-1, 1]) add('trim', T(box(c1 - c0 - rake, 0.5, 0.6), (c0 + c1) / 2 - rake * 0.3, top + 1.3, z * (tz - 1)));
  else add('trim', T(cyl(0.08, 0.12, 3.5, 5), c0 + rake * 0.35 + 2, top + 2.2, 0, 0, 0, 0.5));
  if (kind === 'pickup') {
    add('paint', T(box(-hx + c0, 4.5, 1.4), (c0 - hx) / 2, yb + 1.5, -hz + 0.9));
    add('paint', T(box(-hx + c0, 4.5, 1.4), (c0 - hx) / 2, yb + 1.5, hz - 0.9));
    add('paint', T(box(1.4, 4.5, Wd - 1), -hx + 1, yb + 1.5, 0));
  }
  // 56-71 wheels: tyre, rim, hub cap, brake disc (×4)
  for (const sx of [-wx, wx]) for (const sz of [-1, 1]) {
    const z = sz * (hz - 1.8);
    add('tyre', T(new THREE.TorusGeometry(wr * 0.78, wr * 0.28, 8, 18), sx, wr, z, 0, 0, 0, 1, 1, 3.4));
    add('chrome', T(cyl(wr * 0.56, wr * 0.56, 0.8, 16), sx, wr, z + sz * 0.9, Math.PI / 2));
    add('chrome', T(cyl(wr * 0.18, wr * 0.22, 0.5, 10), sx, wr, z + sz * 1.4, Math.PI / 2));
    add('trim', T(cyl(wr * 0.45, wr * 0.45, 0.4, 14), sx, wr, z + sz * 0.3, Math.PI / 2));
  }
  // interior seen through the glass: front seats, rear bench, dashboard, steering wheel, wheel lug rings
  const seat = (x: number, z: number, w: number) => {
    add('trim', T(box(2.2, 1.0, w), x, yb + 0.3, z));
    add('trim', T(box(0.8, 3.6, w), x - 1.3, yb + 2.0, z, 0, 0, 0.15));
  };
  seat(c0 + (c1 - c0) * 0.55, -tz * 0.5, tz * 0.8);
  seat(c0 + (c1 - c0) * 0.55, tz * 0.5, tz * 0.8);
  seat(c0 + (c1 - c0) * 0.18, 0, tz * 1.8);
  add('trim', T(box(2.0, 1.4, Wd - 4.4), c1 - 0.8, yb + 0.8, 0));
  add('trim', T(new THREE.TorusGeometry(1.0, 0.16, 5, 14), c1 - 2.2, yb + 1.9, -tz * 0.5, 0, Math.PI / 2, -0.4));
  for (const sx of [-wx, wx]) for (const sz of [-1, 1]) add('chrome', T(new THREE.TorusGeometry(wr * 0.38, 0.12, 4, 12), sx, wr, sz * (hz - 1.8) + sz * 1.3));
  // 72-75 police lightbar / taxi sign / antenna base
  if (kind === 'police') {
    add('extra', T(box(6, 2.2, tz - 1.6), 0, top + 2, -(tz) / 2 - 0.4));
    add('extra', T(box(6, 2.2, tz - 1.6), 0, top + 2, (tz) / 2 + 0.4));
    add('trim', T(box(6.6, 0.8, tz * 2 - 1), 0, top + 1, 0));
    add('trim', T(box(1.2, 4, Wd * 0.62), hx + 1, y0 + 2.6, 0)); // push bar
  } else if (kind === 'taxi') {
    add('extra', T(box(6, 3, 8), 0, top + 2.4, 0));
  }
  const merge = (k: string) => (G[k].length ? mergeGeometries(G[k])! : null);
  let shapes = 0;
  for (const k in G) shapes += G[k].length;
  const out = {
    paint: merge('paint')!, glass: merge('glass')!, trim: merge('trim')!, chrome: merge('chrome')!, tyre: merge('tyre')!,
    head: merge('head')!, tail: merge('tail')!, plate: merge('plate')!, amber: merge('amber')!, extra: merge('extra'), shapes,
  };
  out.paint.computeVertexNormals();
  return out;
}
