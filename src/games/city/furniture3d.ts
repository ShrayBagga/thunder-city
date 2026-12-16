/**
 * The furniture of a house (furnish.ts) as meshes: free CC0 models from Poly Haven for the chairs, tables, plants,
 * pictures, fans and the garage (public/city/v1/homes, scripts/homes/build_furniture.py), and the rest built here
 * from boxes, cylinders and turned profiles (sofas, beds, the kitchen, the bathrooms, the washer and dryer, lamps,
 * the TV). Every texture is drawn here. Things that move or light up are kept apart to animate: the TV's picture,
 * the fans, the clock's hands, the fridge's doors, running water, the washer's drum, and the lamps' shades.
 *
 * Built in the house's frame (metres; x = u, z = v, y up from its ground floor); home3d.ts scales it into the game.
 * A piece's own frame: x out of its front, y up from its bottom, z across it (to its left seen from in front).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { footprint, type Item } from './furnish';
import { TEXT } from './gameFonts';
import { FH, type Plan } from './homes';

/* ------------------------------------------------------------------ textures, drawn */
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
function can(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function tex(c: HTMLCanvasElement, color = true, rep = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
/** A woven fabric (20 cm a tile): colour and the threads as a bump map. */
function weave(base: string, s = 11): [THREE.Texture, THREE.Texture] {
  seed = s;
  const S = 256, [c, g] = can(S, S), [b, bg] = can(S, S);
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  bg.fillStyle = '#808080'; bg.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) for (let x = 0; x < S; x += 2) {
    const k = rnd() * 0.16 - 0.08, on = ((x >> 1) + (y >> 1)) % 2;
    g.fillStyle = `rgba(${k > 0 ? 255 : 0},${k > 0 ? 255 : 0},${k > 0 ? 255 : 0},${Math.abs(k) * 0.6})`; g.fillRect(x, y, 2, 2);
    bg.fillStyle = on ? '#9a9a9a' : '#666'; bg.fillRect(x, y, 2, 2);
  }
  for (let n = 0; n < 60; n++) { g.fillStyle = `rgba(0,0,0,${0.02 + rnd() * 0.03})`; g.fillRect(0, rnd() * S, S, 1 + rnd() * 2); g.fillRect(rnd() * S, 0, 1 + rnd() * 2, S); }
  return [tex(c), tex(b, false)];
}
/** White quartz with soft grey veins (1 m). */
function quartz() {
  seed = 21;
  const S = 512, [c, g] = can(S, S);
  g.fillStyle = '#f1efeb'; g.fillRect(0, 0, S, S);
  for (let n = 0; n < 900; n++) { g.fillStyle = `rgba(120,115,110,${rnd() * 0.08})`; g.fillRect(rnd() * S, rnd() * S, 1.5, 1.5); }
  for (let v = 0; v < 7; v++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * 6;
    g.strokeStyle = `rgba(150,145,140,${0.12 + rnd() * 0.18})`; g.lineWidth = 0.6 + rnd() * 1.8; g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 60; k++) { a += (rnd() - 0.5) * 0.5; x += Math.cos(a) * 9; y += Math.sin(a) * 9; g.lineTo(x, y); }
    g.stroke();
  }
  return tex(c);
}
/** Walnut (1 m): long grain. */
function walnut(light = false) {
  seed = light ? 33 : 31;
  const S = 512, [c, g] = can(S, S), base = light ? [196, 160, 118] : [104, 70, 46];
  g.fillStyle = `rgb(${base})`; g.fillRect(0, 0, S, S);
  for (let n = 0; n < 220; n++) {
    const y = rnd() * S, dark = rnd() < 0.65, a = 0.05 + rnd() * 0.12, f = 0.006 + rnd() * 0.02, ph = rnd() * 6;
    g.strokeStyle = dark ? `rgba(40,22,12,${a})` : `rgba(255,220,170,${a * 0.5})`; g.lineWidth = 0.6 + rnd() * 2;
    g.beginPath();
    for (let x = 0; x <= S; x += 8) { const yy = y + Math.sin(x * f + ph) * 3; if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy); }
    g.stroke();
  }
  return tex(c);
}
/** Book spines along a shelf (a 1 m stretch). */
function spines() {
  seed = 41;
  const W = 1024, H = 256, [c, g] = can(W, H);
  g.fillStyle = '#2a2520'; g.fillRect(0, 0, W, H);
  const cols = ['#7a2e2e', '#24405e', '#2f5a3d', '#c9b48a', '#3a3a3a', '#8c6a3f', '#e8e2d4', '#5b3a5e', '#9c4a2a', '#1f2f3f'];
  for (let x = 0; x < W;) {
    const w = 14 + rnd() * 26, h = H * (0.72 + rnd() * 0.28), col = cols[Math.floor(rnd() * cols.length)];
    g.fillStyle = col; g.fillRect(x, H - h, w - 1.5, h);
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 2, H - h + 6, w - 6, 3); g.fillRect(x + 2, H - 22, w - 6, 3);
    if (rnd() < 0.6) { g.fillStyle = 'rgba(230,210,160,0.55)'; g.fillRect(x + w * 0.3, H - h * 0.7, w * 0.35, h * 0.35); }
    x += w + (rnd() < 0.08 ? 30 : 0);
  }
  const t = tex(c); t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
/** Rugs: 0 abstract (living), 1 trellis (family), 2 medallion (dining), 3 stripes (den), 4 grey shag, 5 cream with a border. */
function rug(k: number) {
  seed = 51 + k;
  const S = 512, [c, g] = can(S, S);
  const border = (col: string, wdt: number) => { g.strokeStyle = col; g.lineWidth = wdt; g.strokeRect(wdt / 2 + 10, wdt / 2 + 10, S - wdt - 20, S - wdt - 20); };
  if (k === 0) {
    g.fillStyle = '#e9e3d6'; g.fillRect(0, 0, S, S);
    for (let n = 0; n < 14; n++) { g.strokeStyle = ['#3d3d3f', '#b98b4a', '#8a8f94'][n % 3]; g.globalAlpha = 0.55; g.lineWidth = 6 + rnd() * 18; g.beginPath(); g.moveTo(rnd() * S, rnd() * S); g.bezierCurveTo(rnd() * S, rnd() * S, rnd() * S, rnd() * S, rnd() * S, rnd() * S); g.stroke(); }
    g.globalAlpha = 1;
  } else if (k === 1) {
    g.fillStyle = '#d8d3ca'; g.fillRect(0, 0, S, S); g.strokeStyle = '#6f7277'; g.lineWidth = 5;
    for (let i = -8; i <= 8; i++) { g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64 + S, S); g.stroke(); g.beginPath(); g.moveTo(i * 64 + S, 0); g.lineTo(i * 64, S); g.stroke(); }
    border('#6f7277', 14);
  } else if (k === 2) {
    g.fillStyle = '#6e2224'; g.fillRect(0, 0, S, S);
    border('#1f2a44', 40); border('#c9a96b', 8);
    g.fillStyle = '#1f2a44'; g.beginPath(); g.ellipse(S / 2, S / 2, 120, 90, 0, 0, 7); g.fill();
    g.strokeStyle = '#c9a96b'; g.lineWidth = 6; g.beginPath(); g.ellipse(S / 2, S / 2, 100, 72, 0, 0, 7); g.stroke();
    for (let n = 0; n < 400; n++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '201,169,107' : '230,220,200'},${0.25 + rnd() * 0.3})`; g.fillRect(60 + rnd() * (S - 120), 60 + rnd() * (S - 120), 4, 4); }
  } else if (k === 3) {
    for (let y = 0; y < S; y += 32) { g.fillStyle = ['#c7bba6', '#9a8f7c', '#d9d0bf', '#6c6558'][(y / 32) % 4]; g.fillRect(0, y, S, 32); }
  } else {
    g.fillStyle = k === 4 ? '#b9b6b0' : '#e6dfd0'; g.fillRect(0, 0, S, S);
    if (k === 5) border('#a99a7c', 16);
  }
  const img = g.getImageData(0, 0, S, S); // pile
  for (let i = 0; i < img.data.length; i += 4) { const n = (rnd() - 0.5) * (k === 4 ? 46 : 22); img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  g.putImageData(img, 0, 0);
  const t = tex(c, true, false);
  return t;
}
/** A cooktop: black glass with four burner rings. */
function cooktop() {
  const S = 256, [c, g] = can(S, S);
  g.fillStyle = '#0c0c0d'; g.fillRect(0, 0, S, S);
  for (const [x, y, r] of [[70, 70, 44], [186, 70, 34], [70, 186, 34], [186, 186, 44]]) {
    g.strokeStyle = 'rgba(160,160,160,0.5)'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
    g.strokeStyle = 'rgba(160,160,160,0.25)'; g.beginPath(); g.arc(x, y, r * 0.62, 0, 7); g.stroke();
  }
  return tex(c, true, false);
}
/** Pegboard with tools hung on it. */
function pegboard() {
  seed = 61;
  const W = 512, H = 256, [c, g] = can(W, H);
  g.fillStyle = '#a98c66'; g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(40,28,18,0.55)';
  for (let y = 8; y < H; y += 16) for (let x = 8; x < W; x += 16) { g.beginPath(); g.arc(x, y, 2.2, 0, 7); g.fill(); }
  const tool = (x: number, y: number, w: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  for (let n = 0; n < 9; n++) {
    const x = 30 + n * 52, col = ['#c23b22', '#333', '#e0a800', '#555', '#1f5fa8'][n % 5];
    tool(x, 40, 8, 90 + rnd() * 60, '#777'); tool(x - 8, 40, 24, 26, col);
  }
  return tex(c, true, false);
}
/** Small square tiles for the shower (30 cm). */
function mosaic() {
  const S = 256, [c, g] = can(S, S);
  g.fillStyle = '#b9bbbb'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 32) for (let x = 0; x < S; x += 32) { const k = 200 + Math.floor(Math.random() * 25); g.fillStyle = `rgb(${k},${k + 2},${k + 3})`; g.fillRect(x + 1.5, y + 1.5, 29, 29); }
  return tex(c);
}
/** Subway tile for the backsplash (30 cm). */
function subway() {
  const W = 256, H = 256, [c, g] = can(W, H);
  g.fillStyle = '#cfcfca'; g.fillRect(0, 0, W, H);
  for (let r = 0; r < 8; r++) for (let x = -1; x < 3; x++) {
    const k = 238 + Math.floor(Math.random() * 12);
    g.fillStyle = `rgb(${k},${k},${k - 3})`; g.fillRect(x * 128 + (r % 2) * 64 + 2, r * 32 + 2, 124, 28);
  }
  return tex(c);
}
/** A soft dark blot for under furniture: where it meets the floor. */
function blot() {
  const S = 128, [c, g] = can(S, S), img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = Math.max(0, Math.abs(x - S / 2 + 0.5) - S * 0.3) / (S * 0.2), dy = Math.max(0, Math.abs(y - S / 2 + 0.5) - S * 0.3) / (S * 0.2), d = Math.min(1, Math.hypot(dx, dy));
    img.data.set([0, 0, 0, Math.round(255 * (1 - d) * (1 - d))], (y * S + x) * 4);
  }
  g.putImageData(img, 0, 0);
  return tex(c, false, false);
}

/* ------------------------------------------------------------------ materials */
const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
interface FM { [k: string]: THREE.MeshStandardMaterial; blot: THREE.MeshStandardMaterial }
let FMATS: FM | null = null;
export function mats(): FM {
  if (FMATS) return FMATS;
  const [lin, linB] = weave('#cdbfa8', 11), [cha, chaB] = weave('#4a4c50', 12), [grey, greyB] = weave('#8d8f92', 13), [blk, blkB] = weave('#232427', 14);
  const [sheet, sheetB] = weave('#f3f1ec', 15), [blue, blueB] = weave('#4f6f8f', 16), [rust, rustB] = weave('#a4643c', 17);
  const fab = (map: THREE.Texture, bump: THREE.Texture, rough = 0.95) => std({ map, bumpMap: bump, bumpScale: 1.5, roughness: rough });
  const wal = walnut(), oak = walnut(true), qz = quartz();
  FMATS = {
    linen: fab(lin, linB), charcoal: fab(cha, chaB), greyFab: fab(grey, greyB), blackFab: fab(blk, blkB), sheet: fab(sheet, sheetB), duvet: fab(sheet, sheetB),
    throwBlue: fab(blue, blueB), throwRust: fab(rust, rustB), towel: fab(sheet, sheetB, 1),
    walnut: std({ map: wal, roughness: 0.45 }), oak: std({ map: oak, roughness: 0.5 }), darkLeg: std({ color: '#2b2118', roughness: 0.5 }),
    cabinet: std({ color: '#f4f3ef', roughness: 0.42 }), cabinetGrey: std({ color: '#6b7176', roughness: 0.45 }), kick: std({ color: '#2a2a2a', roughness: 0.8 }),
    quartz: new THREE.MeshPhysicalMaterial({ map: qz, roughness: 0.18, clearcoat: 0.6, clearcoatRoughness: 0.1 }),
    nickel: std({ color: '#c9c7c2', metalness: 1, roughness: 0.32 }), chrome: std({ color: '#e8e8e8', metalness: 1, roughness: 0.06 }),
    steel: std({ color: '#c3c6c9', metalness: 1, roughness: 0.48 }), blackGlass: std({ color: '#060708', roughness: 0.06, metalness: 0.2 }),
    blackMetal: std({ color: '#1d1d1f', metalness: 0.6, roughness: 0.45 }), plastic: std({ color: '#141416', roughness: 0.35 }),
    porcelain: new THREE.MeshPhysicalMaterial({ color: '#fbfbf8', roughness: 0.12, clearcoat: 0.8, clearcoatRoughness: 0.05 }),
    enamel: std({ color: '#f5f5f3', roughness: 0.28 }), liner: std({ color: '#f6f8f8', roughness: 0.4, emissive: '#eef4ff', emissiveIntensity: 0 }),
    mirror: std({ color: '#dfe4e8', metalness: 1, roughness: 0.02 }),
    shelfGlass: new THREE.MeshPhysicalMaterial({ color: '#cfe3e6', roughness: 0.15, transparent: true, opacity: 0.55, depthWrite: false }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#dfeeee', metalness: 0, roughness: 0.04, transparent: true, opacity: 0.16, depthWrite: false }),
    shade: std({ color: '#efe6d2', roughness: 0.9, emissive: '#ffd9a0', emissiveIntensity: 0 }), bulb: std({ color: '#fff', emissive: '#fff0d6', emissiveIntensity: 0 }),
    spines: std({ map: spines(), roughness: 0.75 }), cooktop: std({ map: cooktop(), roughness: 0.08 }), pegboard: std({ map: pegboard(), roughness: 0.9 }),
    mosaic: std({ map: mosaic(), roughness: 0.3 }), subway: std({ map: subway(), roughness: 0.2 }),
    screenOff: std({ color: '#050505', roughness: 0.05, metalness: 0.3 }),
    water: new THREE.MeshStandardMaterial({ color: '#cfe6f2', transparent: true, opacity: 0.55, roughness: 0.05, emissive: '#9fc3d8', emissiveIntensity: 0.15, depthWrite: false }),
    drum: std({ color: '#9aa6b5', roughness: 0.6 }), blot: std({ map: blot(), transparent: true, opacity: 0.5, depthWrite: false, color: '#000', roughness: 1, metalness: 0 }),
  };
  const fm = FMATS;
  for (let k = 0; k < 6; k++) fm[`rug${k}`] = std({ map: rug(k), roughness: 1 });
  return fm;
}

/* ------------------------------------------------------------------ putting shapes together */
const Y = new THREE.Vector3(0, 1, 0);
/** World-sized uvs on boxes (texture `s` m a tile), from each face's direction. */
function boxUV(g: THREE.BufferGeometry, s: number) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const [a, b] = ay >= ax && ay >= az ? [p.getX(i), p.getZ(i)] : ax >= az ? [p.getZ(i), p.getY(i)] : [p.getX(i), p.getY(i)];
    uv.setXY(i, a / s, b / s);
  }
}
export class Kit {
  parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  /** How finely round edges are cut. */
  fine = 3;
  /** Work in this piece's frame from now on. */
  at(it: Item) { this.m.compose(new THREE.Vector3(it.u, (it.floor ? FH : 0) + it.y, it.v), this.q.setFromAxisAngle(Y, -it.a), new THREE.Vector3(1, 1, 1)); return this; }
  /** …or at u, v (m), facing a, y up from the floor. */
  put(u: number, v: number, a = 0, y = 0) { this.m.compose(new THREE.Vector3(u, y, v), this.q.setFromAxisAngle(Y, -a), new THREE.Vector3(1, 1, 1)); return this; }
  add(g: THREE.BufferGeometry, mat: THREE.Material, local?: THREE.Matrix4) {
    let geo = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') geo.deleteAttribute(k);
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (local) geo.applyMatrix4(local);
    geo = geo.applyMatrix4(this.m);
    let l = this.parts.get(mat);
    if (!l) { l = []; this.parts.set(mat, l); }
    l.push(geo);
  }
  /** A box from x0 to x1, y0 to y1, z0 to z1, rounded by r; uvs world-sized (s m a tile) unless s is 0 (0–1 a face). */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: THREE.Material, r = 0, s = 1) {
    const sx = Math.abs(x1 - x0), sy = Math.abs(y1 - y0), sz = Math.abs(z1 - z0);
    if (sx < 1e-4 || sy < 1e-4 || sz < 1e-4) return;
    const rr = Math.min(r, sx / 2 - 1e-4, sy / 2 - 1e-4, sz / 2 - 1e-4);
    const g = rr > 0.002 ? new RoundedBoxGeometry(sx, sy, sz, this.fine, rr) : new THREE.BoxGeometry(sx, sy, sz);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (s) boxUV(g, s);
    this.add(g, mat);
  }
  /** An upright cylinder (or cone) at (x, z) from y0 to y1. */
  cyl(x: number, z: number, y0: number, y1: number, r0: number, r1: number, mat: THREE.Material, seg = 16, open = false) {
    const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 1, open);
    g.translate(x, (y0 + y1) / 2, z);
    this.add(g, mat);
  }
  /** A cylinder lying along z (bars, rods) or x. */
  rod(x: number, y: number, z0: number, z1: number, r: number, mat: THREE.Material, along: 'z' | 'x' = 'z', seg = 10) {
    const g = new THREE.CylinderGeometry(r, r, Math.abs(z1 - z0), seg);
    g.rotateX(Math.PI / 2);
    if (along === 'x') { g.rotateY(Math.PI / 2); g.translate((z0 + z1) / 2, y, x); } else g.translate(x, y, (z0 + z1) / 2);
    this.add(g, mat);
  }
  /** A turned shape (r, y pairs) at (x, z), stretched by sx along x and sz along z. */
  lathe(pts: [number, number][], x: number, y: number, z: number, mat: THREE.Material, sx = 1, sz = 1, seg = 24) {
    const g = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg);
    g.scale(sx, 1, sz); g.translate(x, y, z);
    this.add(g, mat);
  }
  meshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [mat, geos] of this.parts) {
      const g = mergeGeometries(geos);
      if (!g) continue;
      const m = new THREE.Mesh(g, mat);
      m.frustumCulled = false;
      out.push(m);
    }
    return out;
  }
}

/* ------------------------------------------------------------------ the models */
const MODELS: Partial<Record<Item['piece'], { file: string; turn?: number; scale?: number; fit?: boolean; top?: boolean }>> = {
  coffee: { file: 'modern_coffee_table_01', turn: 0, fit: true }, lounge: { file: 'mid_century_lounge_chair', fit: true }, armchair: { file: 'modern_arm_chair_01' },
  tvstand: { file: 'modern_wooden_cabinet', fit: true }, plant: { file: 'potted_plant_02' }, plantSmall: { file: 'potted_plant_04', scale: 2.2 },
  picture: { file: 'hanging_picture_frame_01' }, pictureWide: { file: 'hanging_picture_frame_02' }, diningChair: { file: 'dining_chair_02' },
  desk: { file: 'metal_office_desk', fit: true }, sideTable: { file: 'side_table_01' }, nightstand: { file: 'side_table_01' },
  fan: { file: 'ceiling_fan', top: true }, clock: { file: 'wall_clock' }, shelves: { file: 'steel_frame_shelves_01', scale: 0.1 },
  boxes: { file: 'cardboard_box_01' }, toolChest: { file: 'metal_tool_chest' },
};
const loaded = new Map<string, Promise<THREE.Group>>();
let loader: GLTFLoader | null = null;
export function model(file: string) {
  let p = loaded.get(file);
  if (!p) {
    loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    p = loader.loadAsync(`/city/v1/homes/${file}.glb`).then((g) => g.scene);
    loaded.set(file, p);
  }
  return p;
}

/* ------------------------------------------------------------------ what moves */
export interface Dyn {
  tvs: { key: string; screen: THREE.Mesh }[];
  fans: { room: number; blades: THREE.Object3D | null; it: Item }[];
  clocks: { hands: Record<string, THREE.Object3D> }[];
  doors: { key: string; pivot: THREE.Object3D; open: number; t: number }[];
  water: { key: string; mesh: THREE.Object3D; shower: boolean }[];
  drums: { key: string; mesh: THREE.Object3D }[];
  glow: { room: number; mats: THREE.MeshStandardMaterial[] }[];
  liners: { key: string; mat: THREE.MeshStandardMaterial }[];
}

/* ------------------------------------------------------------------ each piece */
type B = (k: Kit, it: Item, M: FM, d: Dyn, g: THREE.Group, p: Plan) => void;
/** A Shaker door (or drawer front, `panel` false) on the face at x, facing +x (dir 1) or -x. */
function shaker(k: Kit, x: number, y0: number, y1: number, z0: number, z1: number, mat: THREE.Material, M: FM, panel = true, dir = 1, pull: 'v' | 'h' | 'none' = 'v', pullAt = 1) {
  const t = 0.02, fx = (a: number) => x + dir * a, rail = Math.min(0.065, (y1 - y0) / 4, (z1 - z0) / 4);
  const g = 0.003; y0 += g; y1 -= g; z0 += g; z1 -= g;
  if (!panel) k.box(fx(0), fx(t), y0, y1, z0, z1, mat, 0.004, 0);
  else {
    k.box(fx(0), fx(t), y0, y1, z0, z0 + rail, mat, 0.003, 0); k.box(fx(0), fx(t), y0, y1, z1 - rail, z1, mat, 0.003, 0);
    k.box(fx(0), fx(t), y0, y0 + rail, z0 + rail, z1 - rail, mat, 0.003, 0); k.box(fx(0), fx(t), y1 - rail, y1, z0 + rail, z1 - rail, mat, 0.003, 0);
    k.box(fx(0), fx(t * 0.55), y0 + rail, y1 - rail, z0 + rail, z1 - rail, mat, 0, 0);
  }
  const px = fx(t + 0.018);
  if (pull === 'v') { const z = pullAt > 0 ? z1 - 0.045 : z0 + 0.045, ym = y1 - Math.min(0.2, (y1 - y0) * 0.3); k.box(px - 0.006, px + 0.006, ym - 0.09, ym + 0.09, z - 0.006, z + 0.006, M.nickel, 0.003, 0); }
  else if (pull === 'h') { const ym = (y0 + y1) / 2, zm = (z0 + z1) / 2, L = Math.min(0.16, (z1 - z0) * 0.5); k.box(px - 0.006, px + 0.006, ym - 0.006, ym + 0.006, zm - L / 2, zm + L / 2, M.nickel, 0.003, 0); }
}
/** Base cabinets: a drawer over a door, side by side, a toe kick, and the counter on top. */
function baseRun(k: Kit, w: number, d: number, M: FM, opts: { counter?: boolean; drawers?: boolean; dir?: number; x0?: number; x1?: number; mat?: THREE.Material; splash?: boolean; top?: number } = {}) {
  const top = opts.top ?? 0.88, dir = opts.dir ?? 1, mat = opts.mat ?? M.cabinet, x0 = opts.x0 ?? -d / 2, x1 = opts.x1 ?? d / 2 - 0.02, face = dir > 0 ? x1 : x0;
  k.box(Math.min(x0, x1) + (dir < 0 ? 0.07 : 0), Math.max(x0, x1) - (dir > 0 ? 0.07 : 0), 0, 0.1, -w / 2 + 0.01, w / 2 - 0.01, M.kick, 0, 0);
  k.box(x0, x1, 0.1, top, -w / 2, w / 2, mat, 0, 0);
  const n = Math.max(1, Math.round(w / 0.55)), uw = w / n;
  for (let i = 0; i < n; i++) {
    const z0 = -w / 2 + i * uw, z1 = z0 + uw;
    if (opts.drawers !== false) { shaker(k, face, top - 0.16, top - 0.01, z0, z1, mat, M, false, dir, 'h'); shaker(k, face, 0.11, top - 0.17, z0, z1, mat, M, true, dir, 'v', i % 2 ? -1 : 1); }
    else shaker(k, face, 0.11, top - 0.01, z0, z1, mat, M, true, dir, 'v', i % 2 ? -1 : 1);
  }
  if (opts.counter !== false) k.box(-d / 2, d / 2 + 0.01, 0.88, 0.92, -w / 2, w / 2, M.quartz, 0.004, 1);
  if (opts.splash) k.box(-d / 2, -d / 2 + 0.012, 0.92, 1.45, -w / 2, w / 2, M.subway, 0, 0.3);
}
/** A chrome faucet at (x, z) on a counter at y, its spout reaching `reach` toward +x; returns the spout's tip. */
function faucet(k: Kit, M: FM, x: number, y: number, z: number, tall = 0.32, reach = 0.2): [number, number, number] {
  k.cyl(x, z, y, y + 0.02, 0.03, 0.028, M.chrome);
  k.cyl(x, z, y + 0.02, y + tall, 0.014, 0.012, M.chrome);
  k.rod(x + reach / 2, y + tall, x, x + reach, 0.012, M.chrome, 'x');
  k.cyl(x + reach, z, y + tall - 0.05, y + tall, 0.013, 0.013, M.chrome);
  k.cyl(x - 0.01, z + 0.06, y + 0.02, y + 0.1, 0.008, 0.008, M.chrome); // the handle
  return [x + reach, y + tall - 0.05, z];
}
/** Water falling from (x, y, z) down to y1: a thin stream. */
function stream(it: Item, d: Dyn, g: THREE.Group, M: FM, key: string, at: [number, number, number], y1: number) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, at[1] - y1, 8, 1, true), M.water);
  const o = local(it, at[0], (at[1] + y1) / 2, at[2]);
  m.position.copy(o); m.visible = false;
  g.add(m); d.water.push({ key, mesh: m, shower: false });
}
/** A point in a piece's frame, in the house's. */
function local(it: Item, x: number, y: number, z: number) {
  const c = Math.cos(it.a), s = Math.sin(it.a);
  return new THREE.Vector3(it.u + x * c - z * s, (it.floor ? FH : 0) + it.y + y, it.v + x * s + z * c);
}
const BUILD: Partial<Record<Item['piece'], B>> = {
  sofa(k, it, M) {
    const D = it.d, W = it.w, b = -D / 2, f = it.k ? M.charcoal : M.linen, n = W > 2 ? 3 : 2, cw = (W - 0.36) / n;
    for (const z of [-W / 2 + 0.07, W / 2 - 0.07]) for (const x of [b + 0.07, D / 2 - 0.07]) k.cyl(x, z, 0, 0.1, 0.018, 0.024, M.darkLeg);
    k.box(b, D / 2, 0.1, 0.38, -W / 2, W / 2, f, 0.03, 0.2);
    for (const s of [-1, 1]) k.box(b, D / 2, 0.1, 0.64, s * W / 2 - (s > 0 ? 0.19 : 0), s * W / 2 + (s < 0 ? 0.19 : 0), f, 0.07, 0.2);
    k.box(b, b + 0.22, 0.36, 0.84, -W / 2 + 0.17, W / 2 - 0.17, f, 0.07, 0.2);
    for (let i = 0; i < n; i++) {
      const z0 = -W / 2 + 0.18 + i * cw, z1 = z0 + cw;
      k.box(b + 0.2, D / 2 - 0.01, 0.37, 0.55, z0 + 0.004, z1 - 0.004, f, 0.06, 0.2);
      k.box(b + 0.17, b + 0.4, 0.52, 0.86, z0 + 0.006, z1 - 0.006, f, 0.09, 0.2);
    }
  },
  bed(k, it, M) {
    const D = it.d, W = it.w, b = -D / 2, up = M.greyFab;
    k.box(b, b + 0.09, 0.22, 1.15, -W / 2 - 0.06, W / 2 + 0.06, up, 0.04, 0.2);
    for (let i = 1; i < 4; i++) k.box(b + 0.088, b + 0.094, 0.3, 1.08, -W / 2 - 0.06 + i * (W + 0.12) / 4 - 0.004, -W / 2 - 0.06 + i * (W + 0.12) / 4 + 0.004, up, 0, 0.2);
    k.box(b + 0.09, D / 2, 0.1, 0.32, -W / 2, W / 2, up, 0.03, 0.2);
    for (const z of [-W / 2 + 0.06, W / 2 - 0.06]) for (const x of [b + 0.15, D / 2 - 0.06]) k.cyl(x, z, 0, 0.1, 0.02, 0.025, M.darkLeg);
    k.box(b + 0.1, D / 2 - 0.02, 0.32, 0.55, -W / 2 + 0.02, W / 2 - 0.02, M.sheet, 0.06, 0.2);
    k.box(b + 0.62, D / 2 + 0.03, 0.5, 0.63, -W / 2 - 0.035, W / 2 + 0.035, M.duvet, 0.05, 0.2); // the duvet, turned down
    for (const s of [-1, 1]) k.box(b + 0.62, D / 2 + 0.03, 0.3, 0.56, s * (W / 2 + 0.035) - 0.02, s * (W / 2 + 0.035) + 0.02, M.duvet, 0.015, 0.2);
    k.box(D / 2 - 0.01, D / 2 + 0.045, 0.3, 0.6, -W / 2 - 0.035, W / 2 + 0.035, M.duvet, 0.015, 0.2);
    k.box(b + 0.56, b + 0.78, 0.55, 0.66, -W / 2 - 0.03, W / 2 + 0.03, M.duvet, 0.05, 0.2);
    k.box(D / 2 - 0.6, D / 2 + 0.05, 0.6, 0.66, -W / 2 - 0.045, W / 2 + 0.045, it.k ? M.throwRust : M.throwBlue, 0.025, 0.2);
    const n = W > 1.8 ? 3 : 2, pw = (W - 0.1) / n;
    for (let i = 0; i < n; i++) k.box(b + 0.12, b + 0.48, 0.55, 0.71, -W / 2 + 0.05 + i * pw + 0.01, -W / 2 + 0.05 + (i + 1) * pw - 0.01, M.sheet, 0.07, 0.2);
  },
  pillows(k, it, M, d, g) {
    if ((it.k ?? 0) >= 2) { // shams on a bed, leaning on the headboard
      const n = it.w > 1.3 ? 3 : 2, pw = it.w / n;
      for (let i = 0; i < n; i++) k.box(-0.08, 0.06, 0.05, 0.52, -it.w / 2 + i * pw + 0.01, -it.w / 2 + (i + 1) * pw - 0.01, it.k === 2 ? M.greyFab : M.linen, 0.06, 0.2);
      return;
    }
    // the model's pair at each end of the sofa
    void model('throw_pillows_01').then((src) => {
      for (const s of [-1, 1]) {
        const o = src.clone(); o.scale.setScalar(0.85);
        const pos = local(it, -0.02, 0, s * (it.w / 2 - 0.5));
        o.position.copy(pos); o.rotation.y = -it.a + Math.PI / 2 + s * 0.12;
        g.add(o);
      }
    });
    void d;
  },
  tv(k, it, M, d, g) {
    k.box(-it.d / 2, it.d / 2 - 0.01, 0, it.h, -it.w / 2, it.w / 2, M.plastic, 0.006, 0);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(it.w - 0.03, it.h - 0.03), M.screenOff);
    scr.position.copy(local(it, it.d / 2 - 0.009, it.h / 2, 0));
    scr.rotation.y = -it.a + Math.PI / 2;
    g.add(scr); d.tvs.push({ key: `tv:${it.id}`, screen: scr });
  },
  diningTable(k, it, M) {
    const D = it.d, W = it.w;
    k.box(-D / 2, D / 2, it.h - 0.04, it.h, -W / 2, W / 2, M.walnut, 0.006, 1);
    for (const x of [-D / 2 + 0.08, D / 2 - 0.08]) for (const z of [-W / 2 + 0.08, W / 2 - 0.08]) k.box(x - 0.035, x + 0.035, 0, it.h - 0.04, z - 0.035, z + 0.035, M.walnut, 0.004, 1);
    k.box(-D / 2 + 0.1, D / 2 - 0.1, it.h - 0.12, it.h - 0.04, -W / 2 + 0.1, W / 2 - 0.1, M.walnut, 0, 1);
  },
  console(k, it, M) {
    const D = it.d, W = it.w;
    k.box(-D / 2, D / 2, it.h - 0.035, it.h, -W / 2, W / 2, M.walnut, 0.005, 1);
    for (const z of [-W / 2 + 0.02, W / 2 - 0.02]) k.box(-D / 2, D / 2, 0, it.h - 0.035, z - 0.02, z + 0.02, M.walnut, 0.004, 1);
    k.box(-D / 2 + 0.02, D / 2 - 0.02, 0.16, 0.185, -W / 2 + 0.04, W / 2 - 0.04, M.walnut, 0, 1);
  },
  bookcase(k, it, M) {
    const D = it.d, W = it.w, H = it.h;
    for (const z of [-W / 2 + 0.01, W / 2 - 0.01]) k.box(-D / 2, D / 2, 0, H, z - 0.01, z + 0.01, M.walnut, 0, 1);
    k.box(-D / 2, -D / 2 + 0.01, 0, H, -W / 2, W / 2, M.walnut, 0, 1);
    for (let y = 0.06; y < H; y += 0.36) {
      k.box(-D / 2, D / 2, y, y + 0.02, -W / 2 + 0.02, W / 2 - 0.02, M.walnut, 0, 1);
      if (y + 0.3 < H) {
        const g = new THREE.BoxGeometry(D - 0.06, 0.27, W - 0.06);
        g.translate(-0.01, y + 0.02 + 0.135, 0);
        // the spines face out: map the +x face across a stretch of the spine picture
        const uv = g.attributes.uv; for (let i = 0; i < 4; i++) uv.setX(i, (uv.getX(i) * (W - 0.06) + y * 1.7) % 1);
        k.add(g, M.spines);
      }
    }
    k.box(-D / 2, D / 2, H - 0.02, H, -W / 2, W / 2, M.walnut, 0, 1);
  },
  dresser(k, it, M) {
    const D = it.d, W = it.w, H = it.h;
    for (const z of [-W / 2 + 0.05, W / 2 - 0.05]) for (const x of [-D / 2 + 0.05, D / 2 - 0.05]) k.cyl(x, z, 0, 0.1, 0.02, 0.025, M.darkLeg);
    k.box(-D / 2, D / 2 - 0.02, 0.1, H - 0.03, -W / 2, W / 2, M.walnut, 0, 1);
    k.box(-D / 2, D / 2 + 0.01, H - 0.03, H, -W / 2 - 0.01, W / 2 + 0.01, M.walnut, 0.005, 1);
    const cols = W > 1.4 ? 2 : 1, rows = 3, cw = W / cols, rh = (H - 0.15) / rows;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) shaker(k, D / 2 - 0.02, 0.11 + r * rh, 0.11 + (r + 1) * rh, -W / 2 + c * cw, -W / 2 + (c + 1) * cw, M.walnut, M, false, 1, 'h');
  },
  wardrobe(k, it, M) {
    const D = it.d, W = it.w, H = it.h;
    k.box(-D / 2, D / 2 - 0.02, 0.06, H - 0.05, -W / 2, W / 2, M.cabinet, 0, 0);
    k.box(-D / 2, D / 2 - 0.04, 0, 0.06, -W / 2 + 0.02, W / 2 - 0.02, M.kick, 0, 0);
    k.box(-D / 2, D / 2 + 0.02, H - 0.05, H, -W / 2 - 0.02, W / 2 + 0.02, M.cabinet, 0.005, 0);
    shaker(k, D / 2 - 0.02, 0.07, H - 0.06, -W / 2, 0, M.cabinet, M, true, 1, 'v', 1);
    shaker(k, D / 2 - 0.02, 0.07, H - 0.06, 0, W / 2, M.cabinet, M, true, 1, 'v', -1);
  },
  bench(k, it, M) {
    const D = it.d, W = it.w;
    for (const z of [-W / 2 + 0.05, W / 2 - 0.05]) for (const x of [-D / 2 + 0.05, D / 2 - 0.05]) k.cyl(x, z, 0, 0.36, 0.018, 0.022, M.darkLeg);
    k.box(-D / 2, D / 2, 0.34, it.h, -W / 2, W / 2, M.greyFab, 0.04, 0.2);
  },
  deskChair(k, _it, M) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2, x = Math.cos(a) * 0.28, z = Math.sin(a) * 0.28;
      const g = new THREE.BoxGeometry(0.3, 0.03, 0.04); g.rotateY(-a); g.translate(x / 2, 0.07, z / 2); k.add(g, M.blackMetal);
      k.cyl(x, z, 0, 0.05, 0.025, 0.025, M.plastic, 8);
    }
    k.cyl(0, 0, 0.07, 0.42, 0.025, 0.02, M.chrome);
    k.box(-0.25, 0.25, 0.42, 0.5, -0.25, 0.25, M.blackFab, 0.04, 0.2);
    k.box(-0.3, -0.22, 0.55, 1.05, -0.22, 0.22, M.blackFab, 0.04, 0.2);
    for (const s of [-1, 1]) k.box(-0.12, 0.15, 0.62, 0.65, s * 0.26 - 0.03, s * 0.26 + 0.03, M.plastic, 0.01, 0);
  },
  lamp(k, _it, M, d) {
    k.lathe([[0, 0], [0.06, 0], [0.08, 0.06], [0.085, 0.16], [0.05, 0.27], [0.012, 0.3], [0, 0.3]], 0, 0, 0, M.porcelain);
    k.cyl(0, 0, 0.3, 0.36, 0.006, 0.006, M.nickel, 8);
    k.cyl(0, 0, 0.3, 0.55, 0.16, 0.115, M.shade, 24, true);
    void d;
  },
  floorLamp(k, _it, M) {
    k.cyl(0, 0, 0, 0.025, 0.16, 0.16, M.blackMetal, 24);
    k.cyl(0, 0, 0.025, 1.35, 0.012, 0.012, M.blackMetal, 8);
    k.cyl(0, 0, 1.3, 1.6, 0.21, 0.19, M.shade, 24, true);
  },
  pendant(k, it, M) {
    const H = it.h;
    k.cyl(0, 0, H - 0.02, H, 0.05, 0.05, M.blackMetal, 16);
    if (it.k) { k.cyl(0, 0, 0.3, H, 0.004, 0.004, M.blackMetal, 6); k.cyl(0, 0, 0.02, 0.3, 0.26, 0.26, M.shade, 32, true); k.cyl(0, 0, 0.1, 0.16, 0.03, 0.03, M.bulb, 12); return; }
    k.cyl(0, 0, 0.2, H, 0.004, 0.004, M.blackMetal, 6);
    k.lathe([[0.02, 0.2], [0.04, 0.19], [0.13, 0.04], [0.14, 0]], 0, 0, 0, M.blackMetal, 1, 1, 24);
    k.cyl(0, 0, 0.04, 0.1, 0.035, 0.035, M.bulb, 12);
  },
  stool(k, _it, M) {
    for (const [x, z] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]]) k.cyl(x, z, 0, 0.73, 0.012, 0.012, M.blackMetal, 8);
    k.box(-0.15, 0.15, 0.27, 0.285, -0.15, 0.15, M.blackMetal, 0, 0);
    k.cyl(0, 0, 0.72, 0.76, 0.19, 0.19, M.oak, 24);
  },
  base(k, it, M, d, g) {
    baseRun(k, it.w, it.d, M, { splash: it.k !== 1 });
    if (it.k === 1) { // the laundry room's: a deep sink in it
      const tip = faucet(k, M, -it.d / 2 + 0.08, 0.92, 0, 0.3, 0.2);
      k.box(-0.22, 0.2, 0.72, 0.925, -0.3, 0.3, M.steel, 0, 0);
      k.box(-0.21, 0.19, 0.74, 0.93, -0.29, 0.29, M.enamel, 0, 0);
      stream(it, d, g, M, `tap:${it.id}`, tip, 0.74);
    }
  },
  sink(k, it, M, d, g) {
    const W = it.w, D = it.d;
    baseRun(k, W, D, M, { counter: false, drawers: false, splash: true });
    const bx0 = -0.2, bx1 = 0.2, bz = 0.31;
    k.box(-D / 2, bx0, 0.88, 0.92, -W / 2, W / 2, M.quartz, 0, 1); k.box(bx1, D / 2 + 0.01, 0.88, 0.92, -W / 2, W / 2, M.quartz, 0, 1);
    k.box(bx0, bx1, 0.88, 0.92, -W / 2, -bz, M.quartz, 0, 1); k.box(bx0, bx1, 0.88, 0.92, bz, W / 2, M.quartz, 0, 1);
    k.box(bx0, bx1, 0.68, 0.7, -bz, bz, M.steel, 0, 0);
    k.box(bx0 - 0.01, bx0, 0.68, 0.92, -bz, bz, M.steel, 0, 0); k.box(bx1, bx1 + 0.01, 0.68, 0.92, -bz, bz, M.steel, 0, 0);
    k.box(bx0, bx1, 0.68, 0.92, -bz - 0.01, -bz, M.steel, 0, 0); k.box(bx0, bx1, 0.68, 0.92, bz, bz + 0.01, M.steel, 0, 0);
    const tip = faucet(k, M, -D / 2 + 0.07, 0.92, 0, 0.38, 0.22);
    stream(it, d, g, M, `tap:${it.id}`, tip, 0.7);
  },
  dishwasher(k, it, M) {
    const W = it.w, D = it.d;
    k.box(-D / 2, D / 2 - 0.05, 0, 0.88, -W / 2 + 0.005, W / 2 - 0.005, M.kick, 0, 0);
    k.box(D / 2 - 0.05, D / 2 - 0.01, 0.1, 0.86, -W / 2 + 0.005, W / 2 - 0.005, M.steel, 0.004, 0);
    k.box(D / 2 - 0.01, D / 2 + 0.002, 0.78, 0.86, -W / 2 + 0.01, W / 2 - 0.01, M.blackGlass, 0, 0);
    k.rod(D / 2 + 0.03, 0.74, -W / 2 + 0.06, W / 2 - 0.06, 0.01, M.steel);
    k.box(-D / 2, D / 2 + 0.01, 0.88, 0.92, -W / 2, W / 2, M.quartz, 0.004, 1);
    k.box(-D / 2, -D / 2 + 0.012, 0.92, 1.45, -W / 2, W / 2, M.subway, 0, 0.3);
  },
  range(k, it, M) {
    const W = it.w, D = it.d;
    k.box(-D / 2, D / 2 - 0.02, 0, 0.9, -W / 2 + 0.005, W / 2 - 0.005, M.steel, 0, 0);
    k.box(D / 2 - 0.02, D / 2 + 0.005, 0.2, 0.74, -W / 2 + 0.01, W / 2 - 0.01, M.steel, 0.004, 0);
    k.box(D / 2 + 0.004, D / 2 + 0.008, 0.32, 0.64, -W / 2 + 0.08, W / 2 - 0.08, M.blackGlass, 0, 0);
    k.rod(D / 2 + 0.05, 0.7, -W / 2 + 0.06, W / 2 - 0.06, 0.012, M.steel);
    k.box(D / 2 - 0.02, D / 2 + 0.005, 0.03, 0.18, -W / 2 + 0.01, W / 2 - 0.01, M.steel, 0.004, 0);
    k.box(D / 2 - 0.02, D / 2 + 0.01, 0.78, 0.88, -W / 2 + 0.01, W / 2 - 0.01, M.blackGlass, 0, 0);
    for (let i = 0; i < 5; i++) k.rod(D / 2 + 0.025, 0.83, -W / 2 + 0.1 + i * (W - 0.2) / 4 - 0.012, -W / 2 + 0.1 + i * (W - 0.2) / 4 + 0.012, 0.018, M.steel, 'x');
    const top = new THREE.BoxGeometry(D, 0.02, W); top.translate(0, 0.91, 0); k.add(top, M.cooktop);
    k.box(-D / 2, -D / 2 + 0.012, 0.92, 1.45, -W / 2, W / 2, M.subway, 0, 0.3);
  },
  hood(k, it, M) {
    const W = it.w, D = it.d;
    k.box(-D / 2, D / 2, 0, it.h, -W / 2, W / 2, M.steel, 0.006, 0);
    k.box(D / 2, D / 2 + 0.004, 0.06, it.h - 0.04, -W / 2 + 0.04, W / 2 - 0.2, M.blackGlass, 0, 0);
    k.box(D / 2, D / 2 + 0.004, 0.06, it.h - 0.04, W / 2 - 0.17, W / 2 - 0.04, M.blackGlass, 0, 0);
  },
  upper(k, it, M) {
    const W = it.w, D = it.d, H = it.h;
    k.box(-D / 2, D / 2 - 0.02, 0, H, -W / 2, W / 2, M.cabinet, 0, 0);
    const n = Math.max(1, Math.round(W / 0.45)), uw = W / n;
    for (let i = 0; i < n; i++) shaker(k, D / 2 - 0.02, 0.005, H - 0.005, -W / 2 + i * uw, -W / 2 + (i + 1) * uw, M.cabinet, M, true, 1, 'v', i % 2 ? -1 : 1);
    k.box(-D / 2, D / 2 + 0.01, H - 0.03, H, -W / 2 - 0.01, W / 2 + 0.01, M.cabinet, 0, 0);
  },
  island(k, it, M) {
    const W = it.w, D = it.d;
    baseRun(k, W, D, M, { counter: false, dir: -1, x0: -D / 2 + 0.02, x1: D / 2 - 0.3, mat: M.cabinetGrey });
    k.box(D / 2 - 0.32, D / 2 - 0.3, 0, 0.88, -W / 2, W / 2, M.cabinetGrey, 0, 0);
    for (const s of [-1, 1]) k.box(-D / 2 + 0.02, D / 2 - 0.3, 0, 0.88, s * W / 2 - 0.01, s * W / 2 + 0.01, M.cabinetGrey, 0, 0);
    k.box(-D / 2, D / 2, 0.88, 0.92, -W / 2 - 0.02, W / 2 + 0.02, M.quartz, 0.004, 1);
    // a bowl of fruit
    k.lathe([[0, 0], [0.08, 0], [0.13, 0.05], [0.14, 0.07]], 0, 0.92, 0, M.oak);
    void it;
  },
  fridge(k, it, M, d, g) {
    const W = it.w, D = it.d, H = it.h;
    k.box(-D / 2, D / 2 - 0.06, 0, H, -W / 2, -W / 2 + 0.025, M.steel, 0, 0); k.box(-D / 2, D / 2 - 0.06, 0, H, W / 2 - 0.025, W / 2, M.steel, 0, 0);
    k.box(-D / 2, D / 2 - 0.06, H - 0.025, H, -W / 2, W / 2, M.steel, 0, 0); k.box(-D / 2, -D / 2 + 0.02, 0, H, -W / 2, W / 2, M.steel, 0, 0);
    const liner = M.liner.clone(); liner.emissiveIntensity = 0;
    // the inside: an open white box (back, sides, top, floor) that lights up when a door opens
    const x0 = -D / 2 + 0.02, x1 = D / 2 - 0.07, z0 = -W / 2 + 0.025, z1 = W / 2 - 0.025, y0 = 0.74, y1 = H - 0.025, tl = 0.012;
    k.box(x0, x0 + tl, y0, y1, z0, z1, liner, 0, 0);
    k.box(x0, x1, y0, y1, z0, z0 + tl, liner, 0, 0); k.box(x0, x1, y0, y1, z1 - tl, z1, liner, 0, 0);
    k.box(x0, x1, y1 - tl, y1, z0, z1, liner, 0, 0); k.box(x0, x1, y0, y0 + tl, z0, z1, liner, 0, 0);
    for (const y of [1.0, 1.28, 1.52]) { k.box(-D / 2 + 0.03, D / 2 - 0.08, y, y + 0.008, -W / 2 + 0.03, W / 2 - 0.03, M.shelfGlass, 0, 0); k.box(D / 2 - 0.1, D / 2 - 0.08, y - 0.02, y + 0.01, -W / 2 + 0.03, W / 2 - 0.03, M.cabinetGrey, 0, 0); }
    // food on the shelves: a few boxes and bottles
    for (const [y, z, w, h, c] of [[0.74, -0.2, 0.12, 0.22, '#c8402c'], [0.74, 0.05, 0.1, 0.3, '#f0f0e8'], [1.008, -0.15, 0.18, 0.12, '#3d7a3a'], [1.008, 0.18, 0.1, 0.18, '#e2b93b'], [1.288, 0, 0.22, 0.1, '#8a5a3a']] as const) {
      k.box(-0.15, -0.15 + 0.12, y, y + h, z - w / 2, z + w / 2, std({ color: c, roughness: 0.5 }), 0.01, 0);
    }
    k.box(D / 2 - 0.07, D / 2, 0.05, 0.72, -W / 2 + 0.005, W / 2 - 0.005, M.steel, 0.006, 0);
    k.rod(D / 2 + 0.04, 0.66, -W / 2 + 0.08, W / 2 - 0.08, 0.012, M.steel);
    k.box(-D / 2 + 0.02, D / 2 - 0.07, 0.72, 0.74, -W / 2 + 0.025, W / 2 - 0.025, M.steel, 0, 0);
    d.liners.push({ key: `fridge:${it.id}`, mat: liner });
    // the French doors, hinged at the outside edges
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group(), dk = new Kit();
      dk.box(-0.06, 0, 0, H - 0.78, 0, -s * (W / 2 - 0.006), M.steel, 0.006, 0);
      dk.box(-0.06, -0.055, 0.05, H - 0.83, -s * 0.03, -s * (W / 2 - 0.04), M.liner, 0, 0);
      dk.box(0.012, 0.03, 0.15, H - 0.95, -s * (W / 2 - 0.06) - 0.008, -s * (W / 2 - 0.06) + 0.008, M.steel, 0.004, 0);
      for (const m of dk.meshes()) pivot.add(m);
      pivot.position.copy(local(it, D / 2, 0.76, s * W / 2));
      pivot.rotation.y = -it.a;
      g.add(pivot);
      d.doors.push({ key: `fridge:${it.id}`, pivot, open: -s * 1.9, t: 0 });
    }
  },
  toilet(k, it, M) {
    const b = -it.d / 2;
    k.box(b, b + 0.19, 0.4, 0.78, -0.2, 0.2, M.porcelain, 0.04, 0);
    k.box(b - 0.005, b + 0.2, 0.77, 0.8, -0.21, 0.21, M.porcelain, 0.015, 0);
    k.cyl(b + 0.15, -0.16, 0.7, 0.72, 0.012, 0.012, M.chrome, 8);
    k.lathe([[0.1, 0], [0.12, 0.06], [0.15, 0.25], [0.175, 0.37], [0.18, 0.39], [0, 0.39]], b + 0.42, 0, 0, M.porcelain, 1.25, 1, 28);
    k.lathe([[0.12, 0.39], [0.185, 0.39], [0.19, 0.405], [0.185, 0.42], [0.0, 0.42]], b + 0.42, 0, 0, M.porcelain, 1.25, 1, 28);
  },
  vanity(k, it, M, d, g) {
    const W = it.w, D = it.d, mat = it.k === 2 ? M.cabinetGrey : M.cabinet;
    baseRun(k, W, D, M, { counter: false, mat, top: 0.82 });
    k.box(-D / 2, D / 2 + 0.01, 0.82, 0.86, -W / 2, W / 2, M.quartz, 0.004, 1);
    const n = it.k === 2 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const z = n === 1 ? 0 : (i ? 1 : -1) * W / 4;
      k.lathe([[0, 0], [0.12, 0.005], [0.17, 0.05], [0.18, 0.12], [0.17, 0.125], [0.12, 0.03], [0, 0.03]], 0.03, 0.86, z, M.porcelain, 0.8, 1, 28);
      const tip = faucet(k, M, -D / 2 + 0.07, 0.86, z, 0.3, 0.16);
      stream(it, d, g, M, `tap:${it.id}`, tip, 0.9);
    }
  },
  mirror(k, it, M) {
    k.box(-it.d / 2, it.d / 2, 0, it.h, -it.w / 2, it.w / 2, M.blackMetal, 0.004, 0);
    k.box(it.d / 2, it.d / 2 + 0.004, 0.015, it.h - 0.015, -it.w / 2 + 0.015, it.w / 2 - 0.015, M.mirror, 0, 0);
  },
  tub(k, it, M, d, g) {
    const W = it.w, D = it.d, H = it.h, b = -D / 2;
    k.box(D / 2 - 0.05, D / 2, 0, H, -W / 2, W / 2, M.porcelain, 0.01, 0);
    k.box(b, D / 2, H - 0.05, H, -W / 2, -W / 2 + 0.07, M.porcelain, 0.01, 0); k.box(b, D / 2, H - 0.05, H, W / 2 - 0.07, W / 2, M.porcelain, 0.01, 0);
    k.box(b, b + 0.07, H - 0.05, H, -W / 2, W / 2, M.porcelain, 0.01, 0);
    k.box(b + 0.07, D / 2 - 0.05, 0.06, 0.08, -W / 2 + 0.07, W / 2 - 0.07, M.porcelain, 0, 0);
    for (const s of [-1, 1]) k.box(b + 0.07, D / 2 - 0.05, 0.06, H - 0.05, s * (W / 2 - 0.07) - 0.01, s * (W / 2 - 0.07) + 0.01, M.porcelain, 0, 0);
    k.box(b + 0.07, b + 0.09, 0.06, H - 0.05, -W / 2 + 0.07, W / 2 - 0.07, M.porcelain, 0, 0);
    k.box(D / 2 - 0.07, D / 2 - 0.05, 0.06, H - 0.05, -W / 2 + 0.07, W / 2 - 0.07, M.porcelain, 0, 0);
    // the tiled walls round it, the spout and a shower head on the end wall (z = -W/2)
    k.box(b, D / 2, H, 2.0, -W / 2, -W / 2 + 0.01, M.mosaic, 0, 0.3); k.box(b, b + 0.01, H, 2.0, -W / 2, W / 2, M.mosaic, 0, 0.3);
    k.box(b, D / 2, H, 2.0, W / 2 - 0.01, W / 2, M.mosaic, 0, 0.3);
    k.rod(0, H + 0.15, -W / 2 + 0.01, -W / 2 + 0.12, 0.014, M.chrome);
    k.rod(0, 1.95, -W / 2 + 0.01, -W / 2 + 0.2, 0.012, M.chrome);
    k.cyl(0, -W / 2 + 0.2, 1.88, 1.92, 0.06, 0.05, M.chrome, 16);
    k.cyl(0, -W / 2 + 0.012, 1.1, 1.12, 0.05, 0.05, M.chrome, 16);
    if (it.k) { // a curtain rod and a curtain, pulled half across
      k.rod(D / 2 - 0.03, 2.0, -W / 2, W / 2, 0.01, M.chrome);
      const cg = new THREE.PlaneGeometry(W * 0.55, 1.55, 40, 1), pos = cg.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 40) * 0.025);
      cg.computeVertexNormals(); cg.rotateY(Math.PI / 2); cg.translate(D / 2 - 0.03, 2.0 - 0.78, W / 2 - W * 0.275);
      k.add(cg, new THREE.MeshStandardMaterial({ color: '#e9eef1', roughness: 0.85, side: THREE.DoubleSide }));
    }
    showerWater(it, d, g, M, `${it.act}:${it.id}`, [0, 1.88, -W / 2 + 0.2], 0.08, 0.3);
  },
  shower(k, it, M, d, g) {
    const W = it.w, D = it.d, b = -D / 2;
    k.box(b, D / 2, 0, 0.06, -W / 2, W / 2, M.mosaic, 0, 0.3);
    k.box(D / 2 - 0.08, D / 2, 0.06, 0.12, -W / 2, W / 2, M.porcelain, 0.01, 0);
    k.box(b, b + 0.01, 0.06, 2.05, -W / 2, W / 2, M.mosaic, 0, 0.3);
    k.box(D / 2 - 0.02, D / 2 - 0.01, 0.12, 2.0, -W / 2 + 0.02, W / 2 - 0.02, M.glass, 0, 0);
    for (const s of [-1, 1]) k.box(b, D / 2, 0.12, 2.0, s * W / 2 - 0.005, s * W / 2 + 0.005, M.glass, 0, 0);
    for (const s of [-1, 1]) k.box(D / 2 - 0.025, D / 2 - 0.005, 0.12, 2.0, s * W / 2 - 0.01, s * W / 2 + 0.01, M.chrome, 0, 0);
    k.box(D / 2 - 0.025, D / 2 - 0.005, 1.98, 2.0, -W / 2, W / 2, M.chrome, 0, 0);
    k.rod(b + 0.15, 2.0, 0, 0.001, 0.01, M.chrome, 'x');
    k.rod(-0.08 + b / 2, 2.0, b + 0.01, -0.08, 0.01, M.chrome, 'x');
    k.cyl(-0.05, 0, 1.97, 1.99, 0.12, 0.12, M.chrome, 24);
    k.cyl(b + 0.012, 0, 1.1, 1.12, 0.05, 0.05, M.chrome, 16);
    showerWater(it, d, g, M, `shower:${it.id}`, [-0.05, 1.96, 0], 0.11, 0.06);
  },
  towel(k, it, M) {
    k.rod(-it.d / 2 + 0.05, it.h - 0.03, -it.w / 2, it.w / 2, 0.009, M.chrome);
    for (const s of [-1, 1]) k.rod(-it.d / 2 + 0.025, it.h - 0.03, s * it.w / 2 - 0.004, s * it.w / 2 + 0.004, 0.012, M.chrome, 'x');
    k.box(-it.d / 2 + 0.03, -it.d / 2 + 0.07, 0.02, it.h - 0.02, -it.w / 2 + 0.08, it.w / 2 - 0.08, M.towel, 0.015, 0.2);
  },
  washer(k, it, M, d, g) { laundryBox(k, it, M, d, g, true); },
  dryer(k, it, M, d, g) { laundryBox(k, it, M, d, g, false); },
  workbench(k, it, M) {
    const W = it.w, D = it.d;
    for (const x of [-D / 2 + 0.04, D / 2 - 0.04]) for (const z of [-W / 2 + 0.04, W / 2 - 0.04]) k.box(x - 0.025, x + 0.025, 0, 0.88, z - 0.025, z + 0.025, M.blackMetal, 0, 0);
    k.box(-D / 2, D / 2, 0.88, 0.92, -W / 2, W / 2, M.oak, 0.004, 1);
    k.box(-D / 2 + 0.03, D / 2 - 0.03, 0.2, 0.22, -W / 2 + 0.03, W / 2 - 0.03, M.oak, 0, 1);
    const pg = new THREE.BoxGeometry(0.012, 0.9, W); pg.translate(-D / 2 + 0.006, 1.45, 0); k.add(pg, M.pegboard);
  },
};
function laundryBox(k: Kit, it: Item, M: FM, d: Dyn, g: THREE.Group, washer: boolean) {
  const W = it.w, D = it.d;
  k.box(-D / 2, D / 2, 0.02, 0.86, -W / 2 + 0.005, W / 2 - 0.005, M.enamel, 0.03, 0);
  k.box(-D / 2, D / 2 - 0.04, 0.86, 0.98, -W / 2 + 0.005, W / 2 - 0.005, M.enamel, 0.02, 0);
  k.box(D / 2 - 0.04, D / 2, 0.88, 0.96, -W / 2 + 0.03, W / 2 - 0.03, M.blackGlass, 0.01, 0);
  k.rod(D / 2 + 0.01, 0.92, W / 2 - 0.12, W / 2 - 0.1, 0.03, M.chrome, 'x', 20);
  const ring = new THREE.TorusGeometry(0.21, 0.03, 12, 40); ring.rotateY(Math.PI / 2); ring.translate(D / 2 + 0.01, 0.46, 0); k.add(ring, M.chrome);
  const glass = new THREE.CircleGeometry(0.2, 40); glass.rotateY(Math.PI / 2); glass.translate(D / 2 + 0.015, 0.46, 0); k.add(glass, M.blackGlass);
  if (washer) { // the drum behind the glass, with clothes in it
    const drum = new THREE.Mesh(new THREE.CircleGeometry(0.19, 24), M.drum);
    drum.geometry.rotateY(Math.PI / 2);
    const pts = drum.geometry.attributes.position;
    for (let i = 1; i < pts.count; i++) pts.setX(i, -0.02 - (i % 3) * 0.02); // a lumpy load
    drum.geometry.computeVertexNormals();
    const at = local(it, D / 2 - 0.01, 0.46, 0); drum.position.copy(at); drum.rotation.y = -it.a;
    const holder = new THREE.Group(); holder.position.copy(at); holder.rotation.y = -it.a; drum.position.set(0, 0, 0); drum.rotation.set(0, 0, 0); holder.add(drum);
    g.add(holder); d.drums.push({ key: `wash:${it.id}`, mesh: drum });
  }
}
/** A shower's water: falling streaks under the head (redrawn each frame while it's on). */
function showerWater(it: Item, d: Dyn, g: THREE.Group, M: FM, key: string, head: [number, number, number], r: number, floor: number) {
  const n = 160, m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.006, 0.18, 0.006), M.water, n);
  m.visible = false; m.frustumCulled = false;
  m.userData = { head: local(it, ...head), r, floor: (it.floor ? FH : 0) + it.y + floor, ph: Array.from({ length: n }, (_, i) => [((i * 0.6180339) % 1), Math.sqrt((i * 0.7548776) % 1) * r, (i * 2.39996) % (Math.PI * 2)]) };
  g.add(m); d.water.push({ key, mesh: m, shower: true });
}

/** The furniture of a house as meshes (in the house's frame), and what moves. */
export function furnitureOf(p: Plan): { group: THREE.Group; dyn: Dyn } {
  const M = mats(), g = new THREE.Group(), stat = new Kit(), dyn: Dyn = { tvs: [], fans: [], clocks: [], doors: [], water: [], drums: [], glow: [], liners: [] };
  const lit = new Map<number, Kit>(); // lampshades and bulbs, per room, to switch with the room's lights
  const blots = new Kit();
  for (const it of p.items) {
    const spec = MODELS[it.piece], build = BUILD[it.piece];
    if (it.piece === 'rug') {
      const q = new THREE.PlaneGeometry(it.d, it.w); q.rotateX(-Math.PI / 2); q.translate(0, 0.008, 0);
      stat.at(it).add(q, M[`rug${it.k ?? 0}`]);
      continue;
    }
    if (it.solid && it.y === 0 && it.piece !== 'shower' && it.piece !== 'tub') { // a soft shadow where it stands
      const r = footprint(it), q = new THREE.PlaneGeometry(r.u1 - r.u0 + 0.16, r.v1 - r.v0 + 0.16); q.rotateX(-Math.PI / 2);
      q.translate((r.u0 + r.u1) / 2, (it.floor ? FH : 0) + 0.004, (r.v0 + r.v1) / 2);
      blots.add(q, M.blot);
    }
    if (build) {
      const glowy = it.piece === 'lamp' || it.piece === 'floorLamp' || it.piece === 'pendant';
      let k = stat;
      if (glowy) { k = lit.get(it.room) ?? new Kit(); lit.set(it.room, k); }
      build(k.at(it), it, M, dyn, g, p);
      continue;
    }
    if (!spec) continue;
    const it2 = it;
    void model(spec.file).then((src) => {
      const o = src.clone(true), holder = new THREE.Group();
      o.traverse((m) => { if ((m as THREE.Mesh).isMesh && /glass/i.test(((m as THREE.Mesh).material as THREE.Material).name)) m.visible = false; }); // (picture glass comes in as opaque metal)
      o.rotation.y = spec.turn ?? Math.PI / 2; // the models face +z; ours face +x
      holder.add(o);
      o.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(o), size = bb.getSize(new THREE.Vector3());
      let s = spec.scale ?? 1;
      if (spec.fit) s = Math.max(0.5, Math.min(2, it2.w / size.z));
      o.scale.multiplyScalar(s);
      o.updateMatrixWorld(true);
      bb.setFromObject(o);
      const ctr = bb.getCenter(new THREE.Vector3());
      o.position.x -= ctr.x; o.position.z -= ctr.z;
      o.position.y -= spec.top ? bb.max.y - it2.h : bb.min.y;
      if (it2.piece === 'picture' || it2.piece === 'pictureWide' || it2.piece === 'clock') o.position.x += -it2.d / 2 - bb.min.x + ctr.x; // flat on the wall
      holder.position.copy(local(it2, 0, 0, 0));
      holder.rotation.y = -it2.a;
      g.add(holder);
      if (it2.piece === 'fan') dyn.fans.push({ room: it2.room, blades: o.getObjectByName('ceiling_fan_blades') ?? null, it: it2 });
      if (it2.piece === 'clock') { const hands: Record<string, THREE.Object3D> = {}; for (const n of ['hours', 'minute', 'second']) { const h = o.getObjectByName(`wall_clock_${n}_hand`); if (h) hands[n] = h; } dyn.clocks.push({ hands }); }
    });
  }
  for (const m of [...stat.meshes(), ...blots.meshes()]) g.add(m);
  for (const [room, k] of lit) {
    const ms: THREE.MeshStandardMaterial[] = [];
    for (const m of k.meshes()) { const mm = (m.material as THREE.MeshStandardMaterial).clone(); m.material = mm; ms.push(mm); g.add(m); }
    dyn.glow.push({ room, mats: ms });
  }
  return { group: g, dyn };
}

/* ------------------------------------------------------------------ the TV's picture: the local news */
let news: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; t: THREE.CanvasTexture; mat: THREE.MeshStandardMaterial; last: number } | null = null;
const HEAD = ['Warm and dry all week across the valley', 'Traffic heavy on the freeway into the city', 'Local team wins in extra time', 'New park opens by the lake this weekend', 'Gas prices dip for a third week'];
function drawNews(t: number, stars: number) {
  if (!news) {
    const [c, g] = can(512, 288), tx = new THREE.CanvasTexture(c);
    tx.colorSpace = THREE.SRGBColorSpace;
    news = { c, g, t: tx, mat: new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff', emissiveMap: tx, emissiveIntensity: 1.1, roughness: 0.4, metalness: 0 }), last: -1 };
  }
  if (t - news.last < 0.12) return news.mat;
  news.last = t;
  const g = news.g, W = 512, H = 288, alert = stars > 0;
  let gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, alert ? '#3a0d12' : '#0c2440'); gr.addColorStop(1, alert ? '#120407' : '#06101e');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  // the studio: a desk, the anchor, and a picture over their shoulder
  g.fillStyle = 'rgba(255,255,255,0.06)'; for (let x = 0; x < W; x += 32) g.fillRect(x, 0, 1, H * 0.7);
  g.fillStyle = '#1b2633'; g.fillRect(250, 50, 230, 130);
  gr = g.createLinearGradient(250, 50, 480, 180); gr.addColorStop(0, alert ? '#d83a3a' : '#3d84c6'); gr.addColorStop(1, alert ? '#5a1010' : '#173452');
  g.fillStyle = gr; g.fillRect(256, 56, 218, 118);
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = '700 22px ' + TEXT; g.fillText(alert ? `${'★'.repeat(stars)}` : 'WEATHER', 270, 100);
  g.font = '600 15px ' + TEXT; g.fillText(alert ? 'POLICE PURSUIT' : '78° SUNNY', 270, 130);
  const bob = Math.sin(t * 2.1) * 2;
  g.fillStyle = '#20252c'; g.beginPath(); g.ellipse(140, 230 + bob, 78, 60, 0, Math.PI, 0); g.fill();
  g.fillStyle = '#c99b7a'; g.beginPath(); g.ellipse(140, 140 + bob, 30, 36, 0, 0, 7); g.fill();
  g.fillStyle = '#2b1d14'; g.beginPath(); g.ellipse(140, 118 + bob, 32, 20, 0, Math.PI, 0); g.fill();
  g.fillStyle = '#e9e9ea'; g.beginPath(); g.moveTo(128, 178 + bob); g.lineTo(152, 178 + bob); g.lineTo(140, 205 + bob); g.fill();
  g.fillStyle = '#0d1520'; g.fillRect(0, 200, W, 30);
  // the strap and the ticker
  g.fillStyle = alert ? '#c62828' : '#1565c0'; g.fillRect(0, 214, W, 34);
  g.fillStyle = '#fff'; g.font = '800 18px ' + TEXT;
  g.fillText(alert ? 'BREAKING: POLICE SEARCH FOR ARMED SUSPECT' : HEAD[Math.floor(t / 8) % HEAD.length].toUpperCase(), 12, 237);
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 248, W, 40);
  g.fillStyle = '#111'; g.font = '600 15px ' + TEXT;
  const tick = 'THUNDER CITY NEWS  •  Markets up slightly  •  Freeway lane closures overnight  •  High school football tonight 7pm  •  ';
  const x = -((t * 60) % g.measureText(tick).width);
  g.fillText(tick + tick + tick, x, 273);
  g.fillStyle = 'rgba(255,255,255,0.8)'; g.font = '700 12px ' + TEXT; g.fillText('LIVE', W - 46, 22);
  g.fillStyle = '#e53935'; g.beginPath(); g.arc(W - 56, 18, 5, 0, 7); g.fill();
  news.t.needsUpdate = true;
  return news.mat;
}

/** Every frame: the TV, the fans, the clock, doors, water, the washer, the lamps. */
export function animateFurniture(d: Dyn, p: Plan, t: number, dt: number, clock: number, stars: number) {
  const on = (k: string) => !!p.on[k], lightOn = (r: number) => p.on[`light:${r}`] !== false;
  for (const tv of d.tvs) tv.screen.material = on(tv.key) ? drawNews(t, stars) : mats().screenOff;
  for (const f of d.fans) if (f.blades && lightOn(f.room)) f.blades.rotation.y -= dt * 5.5;
  for (const c of d.clocks) {
    const h = clock % 12, m = (clock * 60) % 60, s = (clock * 3600) % 60;
    if (c.hands.hours) c.hands.hours.rotation.z = -(h / 12) * Math.PI * 2;
    if (c.hands.minute) c.hands.minute.rotation.z = -(m / 60) * Math.PI * 2;
    if (c.hands.second) c.hands.second.rotation.z = -(s / 60) * Math.PI * 2;
  }
  for (const dr of d.doors) {
    dr.t += ((on(dr.key) ? 1 : 0) - dr.t) * Math.min(1, dt * 6);
    dr.pivot.userData.base ??= dr.pivot.rotation.y;
    dr.pivot.rotation.y = dr.pivot.userData.base + dr.open * dr.t;
  }
  for (const l of d.liners) l.mat.emissiveIntensity = on(l.key) ? 0.45 : 0;
  for (const w of d.water) {
    w.mesh.visible = on(w.key);
    if (!w.mesh.visible) continue;
    if (!w.shower) { w.mesh.scale.x = w.mesh.scale.z = 1 + Math.sin(t * 40) * 0.08; continue; }
    const m = w.mesh as THREE.InstancedMesh, u = m.userData as { head: THREE.Vector3; r: number; floor: number; ph: number[][] }, mt = new THREE.Matrix4();
    const fall = u.head.y - u.floor;
    u.ph.forEach(([o, r, a], i) => {
      const k = (o + t * 2.2) % 1, y = u.head.y - k * fall, spread = r * (0.4 + k * 0.6);
      mt.makeTranslation(u.head.x + Math.cos(a) * spread, y, u.head.z + Math.sin(a) * spread);
      m.setMatrixAt(i, mt);
    });
    m.instanceMatrix.needsUpdate = true;
  }
  for (const dm of d.drums) if (on(dm.key)) dm.mesh.rotation.x += dt * 7;
  for (const gl of d.glow) for (const m of gl.mats) m.emissiveIntensity = lightOn(gl.room) ? (m.emissive.r > 0.99 && m.emissive.g > 0.9 ? 2.5 : 0.9) : 0;
}
