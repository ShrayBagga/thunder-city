/**
 * The inside of a house (homes.ts), built from its plan: walls with their doorways and windows, wood, tile and carpet
 * floors, ceilings, baseboards and door casings, the stairs and their railing, open doors, shuttered windows bright
 * with daylight. Like the shops, drawn far under the street at the house, so nothing outside shows through. Every
 * texture is drawn here (no downloads); the light is the house's own, caught from inside it.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { heightAt, type World } from './rocklin';
import { CEIL0, FH, cellOf, levelAt, planOf, type Hole, type Plan, type RoomKind, type Wall } from './homes';
import { fromRoom, toRoom, type Shop } from './shops';
import type { City } from './sim';
import { animateFurniture, furnitureOf, type Dyn } from './furniture3d';

/** How far under the street (game units) the insides are drawn: the shops' depth. */
const DEPTH = 1500;

/* ------------------------------------------------------------------ textures, drawn */
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
export function can(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
export function tex(c: HTMLCanvasElement, color = true, rep = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
/** Smooth noise (0–1) on a w × h canvas, tiling, `cells` blobs across. */
export function smooth(w: number, h: number, cells: number) {
  const g = Array.from({ length: cells * cells }, rnd), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = (x / w) * cells, fy = (y / h) * cells, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const at = (a: number, b: number) => g[((b % cells) * cells) + (a % cells)];
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    out[y * w + x] = (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy;
  }
  return out;
}
/** Oak planks, 12.5 cm wide, running along u: 2 m of floor. Colour and a bump map of the seams. */
export function wood(): [THREE.Texture, THREE.Texture] {
  seed = 11;
  const S = 1024, [c, g] = can(S, S), [b, bg] = can(S, S), P = 64;
  bg.fillStyle = '#fff'; bg.fillRect(0, 0, S, S);
  for (let r = 0; r < S / P; r++) {
    let x = -rnd() * 700;
    while (x < S) {
      const L = 380 + rnd() * 700, k = 0.9 + rnd() * 0.16, hue = rnd() * 8 - 4;
      for (const ox of [0, S, -S]) {
        const x0 = x + ox;
        if (x0 > S || x0 + L < 0) continue;
        g.fillStyle = `rgb(${Math.round((168 + hue) * k)},${Math.round((118 + hue * 0.6) * k)},${Math.round(78 * k)})`;
        g.fillRect(x0, r * P, L, P);
        for (let n = 0; n < 34; n++) { // grain: long wavy lines
          const y = r * P + rnd() * P, a = 0.04 + rnd() * 0.09, dark = rnd() < 0.7, f = 0.004 + rnd() * 0.01, ph = rnd() * 6;
          g.strokeStyle = dark ? `rgba(60,34,16,${a})` : `rgba(255,226,180,${a * 0.6})`; g.lineWidth = 0.6 + rnd() * 1.6;
          g.beginPath();
          for (let s = 0; s <= L; s += 16) { const yy = y + Math.sin(s * f + ph) * 2.2; if (s === 0) g.moveTo(x0 + s, yy); else g.lineTo(x0 + s, yy); }
          g.stroke();
        }
        if (rnd() < 0.12) { const kx = x0 + rnd() * L, ky = r * P + 10 + rnd() * (P - 20); g.fillStyle = 'rgba(70,40,20,0.35)'; g.beginPath(); g.ellipse(kx, ky, 7 + rnd() * 6, 3 + rnd() * 2, 0, 0, 7); g.fill(); }
        g.fillStyle = 'rgba(40,22,10,0.55)'; g.fillRect(x0, r * P, 2, P); // butt joint
        bg.fillStyle = '#555'; bg.fillRect(x0, r * P, 2, P);
      }
      x += L;
    }
    g.fillStyle = 'rgba(40,22,10,0.5)'; g.fillRect(0, r * P, S, 1.5); // the long seams
    bg.fillStyle = '#666'; bg.fillRect(0, r * P, S, 1.5);
  }
  return [tex(c), tex(b, false)];
}
/** A short beige carpet: 1 m. */
export function carpet(): [THREE.Texture, THREE.Texture] {
  seed = 23;
  const S = 512, [c, g] = can(S, S), [b, bg] = can(S, S), img = g.createImageData(S, S), bimg = bg.createImageData(S, S), lo = smooth(S, S, 8);
  for (let i = 0; i < S * S; i++) {
    const n = rnd() - 0.5, k = 1 + n * 0.16 + (lo[i] - 0.5) * 0.06;
    img.data.set([206 * k, 196 * k, 178 * k, 255], i * 4);
    const bb = 128 + n * 120; bimg.data.set([bb, bb, bb, 255], i * 4);
  }
  g.putImageData(img, 0, 0); bg.putImageData(bimg, 0, 0);
  return [tex(c), tex(b, false)];
}
/** 45 cm travertine-look tiles with grout: 90 cm. */
export function tile(): [THREE.Texture, THREE.Texture] {
  seed = 37;
  const S = 1024, T = S / 2, [c, g] = can(S, S), [b, bg] = can(S, S), img = g.createImageData(S, S), lo = smooth(S, S, 12), vein = smooth(S, S, 31);
  const tint = [0, 1, 2, 3].map(() => 0.93 + rnd() * 0.1);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, k = tint[(y >= T ? 2 : 0) + (x >= T ? 1 : 0)] * (1 + (lo[i] - 0.5) * 0.12 - Math.max(0, Math.abs(vein[i] - 0.5) < 0.012 ? 0.06 : 0)), n = (rnd() - 0.5) * 0.03;
    img.data.set([226 * (k + n), 211 * (k + n), 184 * (k + n), 255], i * 4);
  }
  g.putImageData(img, 0, 0);
  bg.fillStyle = '#fff'; bg.fillRect(0, 0, S, S);
  for (const p of [0, T]) {
    g.fillStyle = '#ada290'; g.fillRect(p - 3, 0, 6, S); g.fillRect(0, p - 3, S, 6);
    bg.fillStyle = '#444'; bg.fillRect(p - 3, 0, 6, S); bg.fillRect(0, p - 3, S, 6);
  }
  g.fillRect(S - 3, 0, 3, S); g.fillRect(0, S - 3, S, 3); bg.fillRect(S - 3, 0, 3, S); bg.fillRect(0, S - 3, S, 3);
  return [tex(c), tex(b, false)];
}
/** The knock-down texture on California drywall, as a bump map: 1.2 m. */
export function knock() {
  seed = 51;
  const S = 512, [c, g] = can(S, S);
  g.fillStyle = '#808080'; g.fillRect(0, 0, S, S);
  for (let n = 0; n < 900; n++) {
    const x = rnd() * S, y = rnd() * S, r = 3 + rnd() * 12, v = 140 + rnd() * 40;
    for (const ox of [0, S, -S]) for (const oy of [0, S, -S]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgb(${v},${v},${v})`); gr.addColorStop(0.7, `rgba(${v},${v},${v},0.8)`); gr.addColorStop(1, 'rgba(128,128,128,0)');
      g.fillStyle = gr; g.beginPath(); g.ellipse(x + ox, y + oy, r, r * (0.6 + rnd() * 0.4), rnd() * 3, 0, 7); g.fill();
    }
  }
  return tex(c, false);
}
/** Garage concrete: 2 m. */
export function concrete() {
  seed = 63;
  const S = 512, [c, g] = can(S, S), img = g.createImageData(S, S), lo = smooth(S, S, 6), mid = smooth(S, S, 19);
  for (let i = 0; i < S * S; i++) { const k = 0.9 + (lo[i] - 0.5) * 0.14 + (mid[i] - 0.5) * 0.08 + (rnd() - 0.5) * 0.07; img.data.set([158 * k, 155 * k, 149 * k, 255], i * 4); }
  g.putImageData(img, 0, 0);
  return tex(c);
}
/** White plantation shutters, daylight between the louvers: 8 louvers, 64 cm. Colour and glow. */
function shutters(): [THREE.Texture, THREE.Texture] {
  const W = 128, H = 128, [c, g] = can(W, H), [e, eg] = can(W, H), P = H / 8;
  eg.fillStyle = '#000'; eg.fillRect(0, 0, W, H);
  for (let i = 0; i < 8; i++) {
    const y = i * P, gr = g.createLinearGradient(0, y, 0, y + P);
    gr.addColorStop(0, '#fbfaf6'); gr.addColorStop(0.55, '#eeebe4'); gr.addColorStop(0.85, '#d9d5cc'); gr.addColorStop(1, '#fff');
    g.fillStyle = gr; g.fillRect(0, y, W, P);
    eg.fillStyle = '#ffffff'; eg.fillRect(0, y + P - 3, W, 3); // light through the gap
    eg.fillStyle = '#2a2a2a'; eg.fillRect(0, y, W, P - 3); // and a little through the louvers
  }
  g.fillStyle = '#e4e0d8'; g.fillRect(W / 2 - 2, 0, 4, H); eg.fillStyle = '#000'; eg.fillRect(W / 2 - 2, 0, 4, H); // the tilt rod
  const ct = tex(c), et = tex(e, true);
  ct.wrapS = et.wrapS = THREE.ClampToEdgeWrapping;
  return [ct, et];
}
/** The back yard through the slider, soft: sky, a wooden fence, shrubs, the lawn. */
function yard() {
  seed = 77;
  const W = 512, H = 256, [c, g] = can(W, H);
  let gr = g.createLinearGradient(0, 0, 0, H * 0.45);
  gr.addColorStop(0, '#cfe2f1'); gr.addColorStop(1, '#eef2ee'); g.fillStyle = gr; g.fillRect(0, 0, W, H * 0.45);
  g.fillStyle = '#ab9070'; g.fillRect(0, H * 0.36, W, H * 0.24);
  for (let x = 0; x < W; x += 9) { g.fillStyle = `rgba(80,60,40,${0.1 + rnd() * 0.15})`; g.fillRect(x, H * 0.36, 1.5, H * 0.24); }
  for (let n = 0; n < 40; n++) { g.fillStyle = `rgba(${50 + rnd() * 30},${80 + rnd() * 40},${40 + rnd() * 20},0.85)`; g.beginPath(); g.ellipse(rnd() * W, H * (0.52 + rnd() * 0.08), 14 + rnd() * 26, 10 + rnd() * 16, 0, 0, 7); g.fill(); }
  gr = g.createLinearGradient(0, H * 0.6, 0, H); gr.addColorStop(0, '#7e9a54'); gr.addColorStop(1, '#5f7c3d'); g.fillStyle = gr; g.fillRect(0, H * 0.6, W, H * 0.4);
  g.filter = 'blur(3px)'; g.drawImage(c, 0, 0); g.filter = 'none';
  const t = tex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
/** A six-panel door, the whole leaf. */
function sixPanel(base: string, dark: string) {
  const W = 256, H = 512, [c, g] = can(W, H);
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  const panel = (x: number, y: number, w: number, h: number) => {
    g.strokeStyle = dark; g.lineWidth = 3; g.strokeRect(x, y, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 2; g.strokeRect(x + 5, y + 5, w - 10, h - 10);
  };
  for (const [y, h] of [[28, 110], [168, 170], [368, 120]]) { panel(28, y, 88, h); panel(140, y, 88, h); }
  return tex(c, true, false);
}
/** A sectional garage door from inside: one section, one panel (75 × 53 cm), repeated. */
function garagePanel() {
  const W = 192, H = 128, [c, g] = can(W, H);
  g.fillStyle = '#ecebe6'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#c9c7c0'; g.fillRect(0, H - 4, W, 4);
  g.strokeStyle = '#d2d0c9'; g.lineWidth = 3; g.strokeRect(14, 16, W - 28, H - 36);
  return tex(c);
}

/* ------------------------------------------------------------------ building the meshes */
/** While set, upright faces darken toward this floor and ceiling (metres): the soft shadow in a room's corners. */
let AO: [number, number] | null = null;
const FOOT = 0.4, HEAD = 0.35;
const aoAt = (y: number) => (AO ? Math.min(1, 0.66 + (0.34 * (y - AO[0])) / FOOT) * Math.min(1, 0.8 + (0.2 * (AO[1] - y)) / HEAD) : 1);

class Mesher {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  /** A quad a, b, c, d (counter-clockwise seen from the front), its normal, its uvs and how lit each corner is. */
  quad(a: number[], b: number[], c: number[], d: number[], n: number[], uv: number[][], sh = [1, 1, 1, 1]) {
    const i = this.pos.length / 3;
    for (const p of [a, b, c, d]) this.pos.push(p[0], p[1], p[2]);
    for (let k = 0; k < 4; k++) { this.nor.push(n[0], n[1], n[2]); this.col.push(sh[k], sh[k], sh[k]); }
    for (const t of uv) this.uv.push(t[0], t[1]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  /** An upright quad from (u0, v0) to (u1, v1), y0 to y1, facing `n` (horizontal); uvs in metres / `s`. */
  wall(u0: number, v0: number, u1: number, v1: number, y0: number, y1: number, n: [number, number], s = 1) {
    if (AO) { // cut where the corner shading bends, so it is exact
      const cuts = [AO[0] + FOOT, AO[1] - HEAD].filter((y) => y > y0 + 1e-3 && y < y1 - 1e-3);
      if (cuts.length) { let a = y0; for (const y of [...cuts, y1]) { this.wall1(u0, v0, u1, v1, a, y, n, s); a = y; } return; }
    }
    this.wall1(u0, v0, u1, v1, y0, y1, n, s);
  }
  private wall1(u0: number, v0: number, u1: number, v1: number, y0: number, y1: number, n: [number, number], s: number) {
    const ru = n[1], rv = -n[0], s0 = aoAt(y0), s1 = aoAt(y1); // to the right, seen from in front
    const ta = (u0 * ru + v0 * rv) / s, tb = (u1 * ru + v1 * rv) / s, N = [n[0], 0, n[1]];
    const a = [u0, y0, v0], b = [u1, y0, v1], c = [u1, y1, v1], d = [u0, y1, v0];
    // corners counter-clockwise from the bottom left, as seen from in front
    if (tb >= ta) this.quad(a, b, c, d, N, [[ta, y0 / s], [tb, y0 / s], [tb, y1 / s], [ta, y1 / s]], [s0, s0, s1, s1]);
    else this.quad(b, a, d, c, N, [[tb, y0 / s], [ta, y0 / s], [ta, y1 / s], [tb, y1 / s]], [s0, s0, s1, s1]);
  }
  /** A flat quad at height y over [u0, u1] × [v0, v1], facing up (or down); uvs (u, v) / s; `sh` how lit its corners
   *  (u0 v0, u1 v0, u1 v1, u0 v1) are. */
  flat(u0: number, u1: number, v0: number, v1: number, y: number, up: boolean, s = 1, sh = [1, 1, 1, 1]) {
    const uv = [[u0 / s, v0 / s], [u1 / s, v0 / s], [u1 / s, v1 / s], [u0 / s, v1 / s]];
    if (up) this.quad([u0, y, v0], [u0, y, v1], [u1, y, v1], [u1, y, v0], [0, 1, 0], [uv[0], uv[3], uv[2], uv[1]], [sh[0], sh[3], sh[2], sh[1]]);
    else this.quad([u0, y, v0], [u1, y, v0], [u1, y, v1], [u0, y, v1], [0, -1, 0], uv, sh);
  }
  /** A box [u0, u1] × [y0, y1] × [v0, v1]; `skip` faces by name. */
  box(u0: number, u1: number, y0: number, y1: number, v0: number, v1: number, s = 1, skip = '') {
    if (!skip.includes('u-')) this.wall(u0, v0, u0, v1, y0, y1, [-1, 0], s);
    if (!skip.includes('u+')) this.wall(u1, v0, u1, v1, y0, y1, [1, 0], s);
    if (!skip.includes('v-')) this.wall(u0, v0, u1, v0, y0, y1, [0, -1], s);
    if (!skip.includes('v+')) this.wall(u0, v1, u1, v1, y0, y1, [0, 1], s);
    if (!skip.includes('y+')) this.flat(u0, u1, v0, v1, y1, true, s);
    if (!skip.includes('y-')) this.flat(u0, u1, v0, v1, y0, false, s);
  }
  mesh(m: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    return o;
  }
}

const FLOOR: Record<RoomKind, 'wood' | 'tile' | 'carpet' | 'concrete'> = {
  foyer: 'tile', den: 'wood', living: 'wood', dining: 'wood', family: 'wood', kitchen: 'tile', laundry: 'tile', powder: 'tile',
  garage: 'concrete', stair: 'carpet', hall: 'carpet', master: 'carpet', bed: 'carpet', bath: 'tile', mbath: 'tile', closet: 'carpet',
};
const SCALE = { wood: 2, tile: 0.9, carpet: 1, concrete: 2 };

interface Mats {
  paint: THREE.MeshStandardMaterial; ceiling: THREE.MeshStandardMaterial; trim: THREE.MeshStandardMaterial; garageWall: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial; tile: THREE.MeshStandardMaterial; carpet: THREE.MeshStandardMaterial; concrete: THREE.MeshStandardMaterial;
  rail: THREE.MeshStandardMaterial; door: THREE.MeshStandardMaterial; front: THREE.MeshStandardMaterial; garageDoor: THREE.MeshStandardMaterial;
  shutter: THREE.MeshStandardMaterial; frosted: THREE.MeshStandardMaterial; yard: THREE.MeshStandardMaterial; frame: THREE.MeshStandardMaterial; can: THREE.MeshStandardMaterial;
}
function materials(): Mats {
  const [w, wb] = wood(), [cp, cb] = carpet(), [t, tb] = tile(), kn = knock(), [sh, she] = shutters();
  const day = new THREE.Color('#fff8ee');
  const all: Mats = {
    paint: new THREE.MeshStandardMaterial({ color: '#ebe5da', roughness: 0.93, bumpMap: kn, bumpScale: 0.35 }),
    ceiling: new THREE.MeshStandardMaterial({ color: '#f5f3ee', roughness: 0.96, bumpMap: kn, bumpScale: 0.25, emissive: '#fff6ea', emissiveIntensity: 0.06 }),
    garageWall: new THREE.MeshStandardMaterial({ color: '#dcd9d1', roughness: 0.95, bumpMap: kn, bumpScale: 0.15 }),
    trim: new THREE.MeshStandardMaterial({ color: '#f8f7f3', roughness: 0.4 }),
    wood: new THREE.MeshPhysicalMaterial({ map: w, bumpMap: wb, bumpScale: 0.6, roughness: 0.5, clearcoat: 0.45, clearcoatRoughness: 0.28 }),
    tile: new THREE.MeshPhysicalMaterial({ map: t, bumpMap: tb, bumpScale: 0.8, roughness: 0.38, clearcoat: 0.3, clearcoatRoughness: 0.2 }),
    carpet: new THREE.MeshStandardMaterial({ map: cp, bumpMap: cb, bumpScale: 1.2, roughness: 1 }),
    concrete: new THREE.MeshStandardMaterial({ map: concrete(), roughness: 0.82 }),
    rail: new THREE.MeshStandardMaterial({ color: '#5e3f28', roughness: 0.45 }),
    door: new THREE.MeshStandardMaterial({ map: sixPanel('#f2f0ea', 'rgba(150,145,135,0.6)'), roughness: 0.45 }),
    front: new THREE.MeshStandardMaterial({ map: sixPanel('#5c3d29', 'rgba(25,15,8,0.7)'), roughness: 0.5 }),
    garageDoor: new THREE.MeshStandardMaterial({ map: garagePanel(), roughness: 0.5 }),
    shutter: new THREE.MeshStandardMaterial({ map: sh, emissiveMap: she, emissive: day, emissiveIntensity: 1, roughness: 0.55 }),
    frosted: new THREE.MeshStandardMaterial({ color: '#dfe4e6', emissive: day, emissiveIntensity: 1, roughness: 0.3 }),
    yard: new THREE.MeshStandardMaterial({ map: yard(), emissiveMap: yard(), emissive: '#ffffff', emissiveIntensity: 1, roughness: 0.1 }),
    frame: new THREE.MeshStandardMaterial({ color: '#efeee9', roughness: 0.35, metalness: 0.1 }),
    can: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff1dc', emissiveIntensity: 4 }),
  };
  for (const m of Object.values(all)) m.vertexColors = true;
  return all;
}

/** Everything of one house, in its frame (metres: x = u, z = v, y up from the ground floor). */
function build(p: Plan, M: Mats): THREE.Group {
  const G = new THREE.Group(), by = new Map<THREE.Material, Mesher>();
  const m = (mat: THREE.Material) => { let b = by.get(mat); if (!b) { b = new Mesher(); by.set(mat, b); } return b; };
  const { us, vs, nu } = p, N = nu * p.nv;
  const cell = (k: number) => ({ u0: us[k % nu], u1: us[(k % nu) + 1], v0: vs[Math.floor(k / nu)], v1: vs[Math.floor(k / nu) + 1] });
  const kind = (f: number, k: number) => (p.own[f][k] >= 0 ? p.rooms[p.own[f][k]].kind : null);

  // which grid points stand on a wall (not in a doorway): the floor and ceiling darken there
  const onWall = p.own.map(() => new Uint8Array((nu + 1) * (p.nv + 1)));
  for (const w of p.walls) {
    if (w.kind !== 'wall') continue;
    const line = w.on === 'u' ? us : vs, across = w.on === 'u' ? vs : us, at = line.findIndex((x) => Math.abs(x - w.at) < 1e-3);
    if (at < 0) continue;
    for (let q = 0; q < across.length; q++) {
      const t = across[q];
      if (t < w.s0 - 1e-3 || t > w.s1 + 1e-3 || w.holes.some((h) => h.y0 < 0.05 && t > h.t0 + 0.05 && t < h.t1 - 0.05)) continue;
      onWall[w.floor][w.on === 'u' ? q * (nu + 1) + at : at * (nu + 1) + q] = 1;
    }
  }
  const corners = (f: number, k: number, dark: number) => {
    const i = k % nu, j = Math.floor(k / nu), W = nu + 1, o = onWall[f];
    return [o[j * W + i], o[j * W + i + 1], o[(j + 1) * W + i + 1], o[(j + 1) * W + i]].map((x) => (x ? dark : 1));
  };

  // floors and ceilings, cell by cell; steps where the ceiling height changes; the edge of the floor round the stairwell
  for (let f = 0; f < p.own.length; f++) for (let k = 0; k < N; k++) {
    const kd = kind(f, k);
    if (!kd) continue;
    const c = cell(k), y = f ? FH : 0, fl = FLOOR[kd];
    if (kd !== 'stair') m(M[fl]).flat(c.u0, c.u1, c.v0, c.v1, y + 0.001, true, SCALE[fl], corners(f, k, 0.6));
    if (!(f === 0 && kd === 'stair')) m(M.ceiling).flat(c.u0, c.u1, c.v0, c.v1, y + p.ceil[f][k], false, 1.2, corners(f, k, 0.8));
    const i = k % nu, j = Math.floor(k / nu);
    for (const [n, du, dv] of [[i < nu - 1 ? k + 1 : -1, 1, 0], [j < p.nv - 1 ? k + nu : -1, 0, 1]] as const) {
      if (n < 0 || !kind(f, n)) continue;
      const a = p.ceil[f][k], b = p.ceil[f][n], ka = kd === 'stair', kb = kind(f, n) === 'stair';
      const [u0, v0, u1, v1] = du ? [c.u1, c.v0, c.u1, c.v1] : [c.u0, c.v1, c.u1, c.v1];
      if (f === 0 && ka !== kb) { // the stairwell's edge, between the ceiling below and the floor above
        const nn: [number, number] = ka ? [-du, -dv] : [du, dv];
        m(M.paint).wall(u0, v0, u1, v1, CEIL0, FH, nn, 1.2);
      } else if (Math.abs(a - b) > 0.01 && !ka && !kb) {
        const nn: [number, number] = a > b ? [-du, -dv] : [du, dv]; // facing the taller room
        m(M.ceiling).wall(u0, v0, u1, v1, y + Math.min(a, b), y + Math.max(a, b), nn, 1.2);
      }
    }
  }

  // walls, with their doorways and windows
  for (const w of p.walls) {
    if (w.kind === 'open') continue;
    const y0 = w.floor ? FH : 0, out = w.lo < 0 || w.hi < 0, t = w.kind === 'rail' ? 0.05 : out ? 0.2 : 0.12, ext = t / 2;
    const garage = (w.lo >= 0 && p.rooms[w.lo].kind === 'garage') || (w.hi >= 0 && p.rooms[w.hi].kind === 'garage');
    if (w.kind === 'rail') { rail(m, M, w, y0); continue; }
    const mat = garage ? M.garageWall : M.paint;
    const piece = (s0: number, s1: number, ya: number, yb: number) => {
      if (s1 - s0 < 1e-3 || yb - ya < 1e-3) return;
      AO = [y0, y0 + w.h];
      if (w.on === 'u') m(mat).box(w.at - t / 2, w.at + t / 2, y0 + ya, y0 + yb, s0, s1, 1.2);
      else m(mat).box(s0, s1, y0 + ya, y0 + yb, w.at - t / 2, w.at + t / 2, 1.2);
      AO = null;
    };
    const holes = [...w.holes].sort((a, b) => a.t0 - b.t0);
    let s = w.s0 - ext;
    for (const h of holes) {
      piece(s, h.t0, 0, w.h);
      piece(h.t0, h.t1, 0, h.y0);
      piece(h.t0, h.t1, h.y1, w.h);
      s = h.t1;
    }
    piece(s, w.s1 + ext, 0, w.h);
    // trim on each side that faces a room
    for (const side of [-1, 1]) {
      const rid = side < 0 ? w.lo : w.hi;
      if (rid < 0) continue;
      const rk = p.rooms[rid].kind, face = w.at + (side * t) / 2;
      if (rk !== 'garage' && rk !== 'stair') baseboards(m(M.trim), w, holes, face, side, y0);
      for (const h of holes) trimHole(m, M, w, h, face, side, y0, rk);
    }
    for (const h of holes) fill(m, M, w, h, y0, t);
  }

  // the stairs: carpeted treads, painted risers
  const st = p.stair;
  if (st) {
    const n = 16, rise = FH / n, tread = st.run / (n - 1);
    for (let i = 0; i < n - 1; i++) {
      const a0 = i * tread, a1 = (i + 1) * tread, top = (i + 1) * rise;
      const along = (a: number) => (st.along === 'u' ? (st.sign > 0 ? st.box.u0 + a : st.box.u1 - a) : (st.sign > 0 ? st.box.v0 + a : st.box.v1 - a));
      const p0 = along(a0), p1 = along(a1), lo = Math.min(p0, p1), hi = Math.max(p0, p1);
      const [u0, u1, v0, v1] = st.along === 'u' ? [lo, hi, st.box.v0, st.box.v1] : [st.box.u0, st.box.u1, lo, hi];
      m(M.carpet).flat(u0, u1, v0, v1, top, true, 1);
      const nose: [number, number] = st.along === 'u' ? [-st.sign, 0] : [0, -st.sign];
      if (st.along === 'u') m(M.trim).wall(p0, v0, p0, v1, top - rise, top, nose);
      else m(M.trim).wall(u0, p0, u1, p0, top - rise, top, nose);
    }
  }

  // recessed lights: a few in every room, none in the stairwell
  p.rooms.forEach((r, ri) => {
    if (r.kind === 'stair' || !r.cells.length) return;
    const cm = M.can.clone(); cm.userData.room = ri;
    const cans = m(cm);
    const n = r.kind === 'garage' ? 2 : Math.max(1, Math.round(r.area / 7)), cols = Math.max(1, Math.round(Math.sqrt(n)));
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const k of r.cells) { const c = cell(k); u0 = Math.min(u0, c.u0); u1 = Math.max(u1, c.u1); v0 = Math.min(v0, c.v0); v1 = Math.max(v1, c.v1); }
    const rows = Math.ceil(n / cols);
    for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++) {
      const u = u0 + ((a + 0.5) / rows) * (u1 - u0), v = v0 + ((b + 0.5) / cols) * (v1 - v0);
      const k = r.cells.find((q) => { const c = cell(q); return u >= c.u0 && u <= c.u1 && v >= c.v0 && v <= c.v1; });
      if (k === undefined) continue;
      const y = (r.floor ? FH : 0) + p.ceil[r.floor][k] - 0.004;
      for (let s = 0; s < 8; s++) { // a small disc, as eight slivers
        const a1 = (s / 8) * Math.PI * 2, a2 = ((s + 1) / 8) * Math.PI * 2, R = 0.075;
        cans.quad([u, y, v], [u, y, v], [u + Math.cos(a2) * R, y, v + Math.sin(a2) * R], [u + Math.cos(a1) * R, y, v + Math.sin(a1) * R], [0, -1, 0], [[0, 0], [0, 0], [1, 1], [1, 1]]);
      }
    }
  });
  for (const [mat, b] of by) if (b.idx.length) G.add(b.mesh(mat));
  return G;
}

/** The face of a wall, from s0 to s1 along it, at `face`: four corners of an upright quad. */
function along(w: Wall, face: number, s0: number, s1: number): [number, number, number, number] {
  return w.on === 'u' ? [face, s0, face, s1] : [s0, face, s1, face];
}
/** A thin box stuck on a wall's face: from s0 to s1 along it, y0 to y1 up, standing `d` proud on `side`. */
function proud(b: Mesher, w: Wall, face: number, side: number, s0: number, s1: number, y0: number, y1: number, d: number) {
  const a = Math.min(face, face + side * d), c = Math.max(face, face + side * d);
  if (w.on === 'u') b.box(a, c, y0, y1, s0, s1, 1); else b.box(s0, s1, y0, y1, a, c, 1);
}
function baseboards(b: Mesher, w: Wall, holes: Hole[], face: number, side: number, y0: number) {
  let s = w.s0;
  const gaps = holes.filter((h) => h.y0 < 0.05).sort((a, c) => a.t0 - c.t0);
  for (const h of gaps) { if (h.t0 - 0.07 > s) proud(b, w, face, side, s, h.t0 - 0.07, y0, y0 + 0.095, 0.014); s = h.t1 + 0.07; }
  if (w.s1 > s) proud(b, w, face, side, s, w.s1, y0, y0 + 0.095, 0.014);
}
/** Casings round doorways and windows, and a sill under windows, on one side. */
function trimHole(m: (x: THREE.Material) => Mesher, M: Mats, w: Wall, h: Hole, face: number, side: number, y0: number, rk: RoomKind) {
  const b = m(M.trim), C = 0.07, D = 0.016;
  if (h.kind === 'garage') return;
  if (h.kind === 'door' || h.kind === 'arch' || h.kind === 'front' || h.kind === 'slider') {
    if (rk === 'garage' && h.kind !== 'door') return;
    proud(b, w, face, side, h.t0 - C, h.t0, y0, y0 + h.y1 + C, D);
    proud(b, w, face, side, h.t1, h.t1 + C, y0, y0 + h.y1 + C, D);
    proud(b, w, face, side, h.t0 - C, h.t1 + C, y0 + h.y1, y0 + h.y1 + C, D);
    return;
  }
  proud(b, w, face, side, h.t0 - C, h.t0, y0 + h.y0 - 0.04, y0 + h.y1 + C, D);
  proud(b, w, face, side, h.t1, h.t1 + C, y0 + h.y0 - 0.04, y0 + h.y1 + C, D);
  proud(b, w, face, side, h.t0 - C, h.t1 + C, y0 + h.y1, y0 + h.y1 + C, D);
  proud(b, w, face, side, h.t0 - C - 0.02, h.t1 + C + 0.02, y0 + h.y0 - 0.035, y0 + h.y0, 0.06); // the sill
  proud(b, w, face, side, h.t0 - C, h.t1 + C, y0 + h.y0 - 0.12, y0 + h.y0 - 0.035, D); // and the apron under it
}
/** What's in a hole: a pane of daylight, a closed door, an open door, the garage doors. */
function fill(m: (x: THREE.Material) => Mesher, M: Mats, w: Wall, h: Hole, y0: number, t: number) {
  const ya = y0 + h.y0, yb = y0 + h.y1;
  const n = (s: number): [number, number] => (w.on === 'u' ? [s, 0] : [0, s]);
  const inside = w.lo >= 0 ? -1 : 1; // which side the house is on (for outer walls)
  if (h.kind === 'window' || h.kind === 'frosted' || h.kind === 'slider') {
    const mat = h.kind === 'window' ? M.shutter : h.kind === 'frosted' ? M.frosted : M.yard;
    for (const s of w.lo >= 0 && w.hi >= 0 ? [-1, 1] : [inside]) {
      const q = m(mat), off = w.at + s * 0.01, [c0, d0, c1, d1] = along(w, off, h.t0, h.t1);
      const H = yb - ya, i = q.pos.length / 3;
      q.wall(c0, d0, c1, d1, ya, yb, n(s), 1);
      // uvs across the window 0–1 (bottom left, bottom right, top right, top left), and up in louvers (64 cm a tile) or 0–1 for the yard
      const us = [0, 1, 1, 0];
      for (let k = 0; k < 4; k++) { q.uv[(i + k) * 2] = us[k]; q.uv[(i + k) * 2 + 1] = h.kind === 'slider' ? (k < 2 ? 0 : 1) : ((k < 2 ? 0 : H) / 0.64); }
      if (h.kind === 'slider') { // the frame down the middle
        const mid = (h.t0 + h.t1) / 2;
        proud(m(M.frame), w, off, s, mid - 0.03, mid + 0.03, ya, yb, 0.03);
      }
    }
    return;
  }
  if (h.kind === 'garage') { // (the door itself moves: see movers) daylight on the drive outside it
    const q = m(M.yard), i = q.pos.length / 3, off = w.at - inside * (t / 2 + 0.02), [c0, d0, c1, d1] = along(w, off, h.t0 - 0.05, h.t1 + 0.05);
    q.wall(c0, d0, c1, d1, ya - 0.05, yb + 0.05, n(inside), 1);
    const us = [0, 1, 1, 0];
    for (let k = 0; k < 4; k++) { q.uv[(i + k) * 2] = us[k]; q.uv[(i + k) * 2 + 1] = k < 2 ? 0 : 1; }
    return;
  }
  if (h.kind === 'front') {
    const mat = M.front, th = 0.045;
    const q = m(mat), i = q.pos.length / 3;
    if (w.on === 'u') q.box(w.at - th / 2 + inside * (t / 2 - th / 2 - 0.01), w.at + th / 2 + inside * (t / 2 - th / 2 - 0.01), ya, yb, h.t0, h.t1, 1);
    else q.box(h.t0, h.t1, ya, yb, w.at - th / 2 + inside * (t / 2 - th / 2 - 0.01), w.at + th / 2 + inside * (t / 2 - th / 2 - 0.01), 1);
    for (let k = i; k < q.pos.length / 3; k++) { // the panels across the leaf, 0–1
      const py = q.pos[k * 3 + 1], s = w.on === 'u' ? q.pos[k * 3 + 2] : q.pos[k * 3];
      q.uv[k * 2] = (s - h.t0) / (h.t1 - h.t0); q.uv[k * 2 + 1] = (py - ya) / (yb - ya);
    }
    return;
  }
}
/** The doors that move: room doors on their hinges, and the garage doors on their tracks. */
interface Movers {
  doors: { key: string; pivot: THREE.Object3D; open: number; t: number }[];
  garages: { key: string; root: THREE.Object3D; secs: THREE.Mesh[]; H: number; sh: number; ya: number; yb: number; t: number }[];
}
function white(g: THREE.BufferGeometry) { g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); return g; }
function movers(p: Plan, M: Mats, G: THREE.Group): Movers {
  const out: Movers = { doors: [], garages: [] };
  p.walls.forEach((w, wi) => w.holes.forEach((h, hi) => {
    const y0 = w.floor ? FH : 0, t = 0.12;
    if (h.kind === 'door' && h.swing) {
      const dir = h.hinge1 ? -1 : 1, hinge = h.hinge1 ? h.t1 - 0.02 : h.t0 + 0.02, W = h.t1 - h.t0 - 0.04, th = 0.035, face = w.at + h.swing * (t / 2);
      // closed, in the frame: from the hinge along the wall (z on a 'u' wall, x on a 'v' wall), on the swing side of it
      const onU = w.on === 'u', g = onU ? new THREE.BoxGeometry(th, 2.03, W) : new THREE.BoxGeometry(W, 2.03, th), pos = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, ((onU ? pos.getZ(i) : pos.getX(i)) + W / 2) / W, (pos.getY(i) + 1.015) / 2.03);
      if (onU) g.translate(-h.swing * th / 2, 1.015, dir * W / 2); else g.translate(dir * W / 2, 1.015, -h.swing * th / 2);
      const mesh = new THREE.Mesh(white(g), M.door), pivot = new THREE.Group();
      pivot.add(mesh);
      if (w.on === 'u') pivot.position.set(face, y0, hinge); else pivot.position.set(hinge, y0, face);
      G.add(pivot);
      out.doors.push({ key: `door:${wi}:${hi}`, pivot, open: (w.on === 'u' ? 1 : -1) * h.swing * dir * Math.PI / 2, t: 1 });
    }
    if (h.kind === 'garage') {
      const inward = w.lo >= 0 ? -1 : 1, H = h.y1 - h.y0, n = Math.max(3, Math.round(H / 0.535)), sh = H / n, W = h.t1 - h.t0, th = 0.045;
      const root = new THREE.Group(), secs: THREE.Mesh[] = [];
      for (let i = 0; i < n; i++) {
        const g = new THREE.BoxGeometry(th, sh + 0.004, W), pos = g.attributes.position, uv = g.attributes.uv;
        for (let k = 0; k < pos.count; k++) uv.setXY(k, (pos.getZ(k) + W / 2) / 0.75, (pos.getY(k) + sh / 2) / sh);
        const s = new THREE.Mesh(white(g), M.garageDoor); root.add(s); secs.push(s);
      }
      // root: x into the garage, y up, z along the wall
      const mid = (h.t0 + h.t1) / 2, face = w.at + inward * (t / 2 + 0.01);
      if (w.on === 'u') { root.position.set(face, y0, mid); root.rotation.y = inward > 0 ? 0 : Math.PI; } else { root.position.set(mid, y0, face); root.rotation.y = inward > 0 ? -Math.PI / 2 : Math.PI / 2; }
      G.add(root);
      out.garages.push({ key: `garage:${wi}:${hi}`, root, secs, H, sh, ya: h.y0, yb: h.y1, t: 0 });
    }
  }));
  return out;
}
/** Where a garage door's track is, `tau` along it: up the opening, round a bend, then in under the ceiling. */
function track(g: Movers['garages'][number], tau: number): [number, number] {
  const r = 0.3;
  if (tau <= g.H) return [0, g.ya + tau];
  const phi = (tau - g.H) / r;
  if (phi <= Math.PI / 2) return [r - r * Math.cos(phi), g.yb + r * Math.sin(phi)];
  return [r + (tau - g.H - (Math.PI / 2) * r), g.yb + r];
}
function moveDoors(mv: Movers, p: Plan, dt: number) {
  for (const d of mv.doors) { // on = shut
    d.t += ((p.on[d.key] ? 0 : 1) - d.t) * Math.min(1, dt * 7);
    d.pivot.rotation.y = d.open * d.t;
  }
  for (const g of mv.garages) {
    g.t += Math.max(-dt * 0.45, Math.min(dt * 0.45, (p.on[g.key] ? 1 : 0) - g.t));
    const shift = g.t * (g.H + 0.15);
    g.secs.forEach((s, i) => {
      const [x0, y0] = track(g, i * g.sh + shift), [x1, y1] = track(g, (i + 1) * g.sh + shift), a = Math.atan2(-(x1 - x0), y1 - y0);
      s.position.set((x0 + x1) / 2 + Math.cos(a) * 0.0225, (y0 + y1) / 2 + Math.sin(a) * 0.0225, 0);
      s.rotation.z = a;
    });
  }
}

/** A railing: a wooden handrail on white balusters, and posts at its ends. */
function rail(m: (x: THREE.Material) => Mesher, M: Mats, w: Wall, y0: number) {
  const b = m(M.trim), r = m(M.rail), box = (bb: Mesher, s0: number, s1: number, ya: number, yb: number, half: number) => {
    if (w.on === 'u') bb.box(w.at - half, w.at + half, ya, yb, s0, s1, 1); else bb.box(s0, s1, ya, yb, w.at - half, w.at + half, 1);
  };
  box(r, w.s0, w.s1, y0 + 0.86, y0 + 0.92, 0.035);
  box(b, w.s0, w.s1, y0, y0 + 0.07, 0.03);
  for (let s = w.s0 + 0.1; s < w.s1 - 0.05; s += 0.11) box(b, s - 0.015, s + 0.015, y0 + 0.07, y0 + 0.86, 0.015);
  for (const s of [w.s0, w.s1]) box(r, s - 0.045, s + 0.045, y0, y0 + 1.02, 0.045);
}

/* ------------------------------------------------------------------ in the game */
export class HomeRooms {
  readonly group = new THREE.Group();
  private mats: Mats | null = null;
  private built = new Map<number, { g: THREE.Group; env: (THREE.WebGLRenderTarget | null)[]; dyn: Dyn; mv: Movers; cans: THREE.MeshStandardMaterial[] }>();
  private last = performance.now();
  private pm: THREE.PMREMGenerator;
  private base: THREE.Texture | null = null;
  /** The ceiling lights of the rooms on the floor you're on (a fixed set, so the shaders don't change from room to room). */
  private lamps = Array.from({ length: 10 }, () => new THREE.PointLight('#fff1de', 0, 0, 2));
  private lampsOn = new THREE.Group();

  constructor(private gl: THREE.WebGLRenderer) {
    this.pm = new THREE.PMREMGenerator(gl);
    this.lampsOn.add(...this.lamps);
    this.lampsOn.visible = false;
    this.group.add(this.lampsOn);
  }

  plan(c: City, s: Shop): Plan { return planOf(c, s); }

  /** The ground floor of a house's inside (three.js y). */
  floor(w: World, s: Shop) { return heightAt(w, s.x, s.y) - DEPTH; }

  /** The house's own light, caught from inside it, downstairs or up: the windows, the lights, its walls. */
  env(c: City, s: Shop, level: number): THREE.Texture {
    const b = this.built.get(s.id);
    this.base ??= this.pm.fromScene(new RoomEnvironment(), 0.04).texture;
    if (!b) return this.base;
    if (!b.env[level]) {
      const p = planOf(c, s), sc = new THREE.Scene(), rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType }), cube = new THREE.CubeCamera(0.05, 60, rt);
      const copy = b.g.clone(); copy.position.set(0, 0, 0); copy.rotation.set(0, 0, 0); copy.scale.setScalar(1);
      sc.add(copy, cube); sc.background = new THREE.Color(0); sc.environmentIntensity = 0.6;
      const r = level ? p.rooms.find((q) => q.kind === 'hall') : p.rooms.find((q) => q.kind === 'family') ?? p.rooms.find((q) => q.kind === 'foyer');
      cube.position.set(r ? r.mid[0] : -3, (level ? FH : 0) + 1.5, r ? r.mid[1] : 0);
      let env = this.base, last: THREE.WebGLRenderTarget | null = null;
      for (let pass = 0; pass < 2; pass++) {
        sc.environment = env;
        cube.update(this.gl, sc);
        const next = this.pm.fromCubemap(rt.texture);
        last?.dispose(); last = next; env = next.texture;
      }
      rt.dispose();
      b.env[level] = last;
    }
    return b.env[level]!.texture;
  }

  /** How much of the house's caught light reaches you: all of it, unless your room's lights are off (then the daylight, if any). */
  envScale(c: City, s: Shop, day: number) {
    const p = planOf(c, s), r = toRoom(s, c.player.x, c.player.y), u = r.x / 10, v = r.y / 10, k = cellOf(p, u, v);
    const ri = k >= 0 ? p.own[levelAt(p, u, v, (c.player.up ?? 0) / 10)][k] : -1;
    return ri >= 0 && p.on[`light:${ri}`] === false ? Math.max(0.1, day) : 1;
  }

  /** Every frame: the inside of each house someone is in (or is at the door of), placed under it. */
  update(c: City, day: number) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const want = new Map<number, Shop>();
    for (const q of c.seats) {
      const pl = q.player;
      for (const s of c.shops) {
        if (s.kind !== 'home') continue;
        if (pl.shop === s.id || (pl.shop === undefined && Math.abs(s.x - pl.x) < 250 && Math.abs(s.y - pl.y) < 250)) want.set(s.id, s);
      }
    }
    for (const [id, b] of this.built) if (!want.has(id)) { this.group.remove(b.g); b.g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); b.env.forEach((e) => e?.dispose()); this.built.delete(id); }
    for (const [id, s] of want) {
      let b = this.built.get(id);
      if (!b) {
        this.mats ??= materials();
        const p = planOf(c, s), g = build(p, this.mats), f = furnitureOf(p), mv = movers(p, this.mats, g), cans: THREE.MeshStandardMaterial[] = [];
        g.add(f.group);
        g.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (mm?.userData?.room !== undefined) cans.push(mm); });
        b = { g, env: [null, null], dyn: f.dyn, mv, cans };
        this.built.set(id, b); this.group.add(b.g);
      }
      const p = planOf(c, s);
      animateFurniture(b.dyn, p, now / 1000, dt, c.clock, c.stars);
      moveDoors(b.mv, p, dt);
      for (const cm of b.cans) cm.emissiveIntensity = p.on[`light:${cm.userData.room}`] === false ? 0 : 4;
      b.g.position.set(s.x, this.floor(c.world, s), s.y);
      b.g.rotation.set(0, -s.a, 0);
      b.g.scale.setScalar(10);
    }
    // the ceiling lights: in the rooms of the first player inside a house, on the floor they're on
    const inside = c.seats.map((q) => q.player).find((pl) => pl.shop !== undefined && want.get(pl.shop));
    this.lampsOn.visible = !!inside;
    if (inside) {
      const s = want.get(inside.shop!)!, p = planOf(c, s), lvl = (inside.up ?? 0) > FH * 5 ? 1 : 0;
      const rooms = p.rooms.filter((r) => r.floor === lvl && r.kind !== 'stair' && r.cells.length).sort((a, b) => b.area - a.area);
      const base = this.floor(c.world, s);
      this.lamps.forEach((L, i) => {
        const r = rooms[i];
        L.visible = !!r;
        if (!r) return;
        const k = r.cells.reduce((b, q) => (Math.hypot(r.mid[0] - (p.us[q % p.nu] + p.us[(q % p.nu) + 1]) / 2, r.mid[1] - (p.vs[Math.floor(q / p.nu)] + p.vs[Math.floor(q / p.nu) + 1]) / 2) < Math.hypot(r.mid[0] - (p.us[b % p.nu] + p.us[(b % p.nu) + 1]) / 2, r.mid[1] - (p.vs[Math.floor(b / p.nu)] + p.vs[Math.floor(b / p.nu) + 1]) / 2) ? q : b), r.cells[0]);
        const u = (p.us[k % p.nu] + p.us[(k % p.nu) + 1]) / 2, v = (p.vs[Math.floor(k / p.nu)] + p.vs[Math.floor(k / p.nu) + 1]) / 2; // the cell nearest the room's middle (an L-shaped room's middle may be outside it)
        const y = (lvl ? FH : 0) + p.ceil[lvl][k] - 1.05, reach = Math.sqrt(r.area) * 1.6 + 2;
        const at = fromRoom(s, u * 10, v * 10);
        L.position.set(at.x, base + y * 10, at.y);
        L.intensity = p.on[`light:${p.rooms.indexOf(r)}`] === false ? 0 : (r.kind === 'garage' ? 190 : 250) + r.area * 8.5;
        L.distance = reach * 10;
      });
    }
    if (this.mats) {
      const k = 0.15 + 1.25 * day;
      this.mats.shutter.emissiveIntensity = k; this.mats.frosted.emissiveIntensity = k * 0.9; this.mats.yard.emissiveIntensity = 0.05 + 1.05 * day;
    }
  }

  dispose() {
    for (const b of this.built.values()) b.env.forEach((e) => e?.dispose());
    this.pm.dispose(); this.base?.dispose();
  }
}
