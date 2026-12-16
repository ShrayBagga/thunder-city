/**
 * The rooms of the other places (places.ts), built from their plans: counters, beds, cells, racks, booths, a vault, a
 * dance floor. Everything is made here from simple shapes and drawn pictures (no downloads beyond the houses' furniture
 * models). In metres, in the room's frame; shop3d.ts puts it under the street.
 */
import * as THREE from 'three';
import { windowGlass } from './windowView';
import { Kit, mats, model } from './furniture3d';
import { BIG, HEAD, TEXT } from './gameFonts';
import { gunModel, type Held } from './guns3d';
import { loadRealCars } from './cars';
import { can, concrete, knock, smooth, tex, wood } from './home3d';
import { AGAIN, BRAND, LAYOUT, type Layout, type PlaceKind } from './placeData';
import { vaultOpen } from './places';
import type { Shop } from './shops';
import type { City } from './sim';

export interface PlaceRoom {
  g: THREE.Group;
  /** How bright its own caught light is, and its lamps: u, height, v, strength, colour. */
  glow: number; lamps: [number, number, number, number, string][];
  tick(c: City, s: Shop, t: number, dt: number, day: number): void;
}
type Mat = THREE.MeshStandardMaterial;
type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;

/* ------------------------------------------------------------------ surfaces */
const std = (color: string, roughness = 0.6, metalness = 0, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...more });
/** A drawn picture. `glow`: lit from behind. */
function art(w: number, h: number, draw: Draw, glow = 0, rough = 0.5, rep = false): Mat {
  const [c, g] = can(w, h); draw(g, w, h); const t = tex(c, true, rep);
  return new THREE.MeshStandardMaterial({ map: t, roughness: rough, ...(glow ? { emissive: 0xffffff, emissiveMap: t, emissiveIntensity: glow } : {}) });
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
/** Marble slabs, 80 cm: cloudy, with veins. */
function marble(base: [number, number, number], vein: number, grout = true, soft = false): Mat {
  const S = 1024, [c, g] = can(S, S), im = g.createImageData(S, S), a = smooth(S, S, 5), b = smooth(S, S, 13), d = smooth(S, S, 29);
  for (let i = 0; i < S * S; i++) {
    const f = a[i] * 0.5 + b[i] * 0.3 + d[i] * 0.2, v = Math.max(0, 1 - Math.abs(f - 0.5) * 26) * vein, v2 = Math.max(0, 1 - Math.abs(b[i] - 0.42) * 60) * vein * 0.5, k = 0.93 + a[i] * 0.12 - v * 0.3 - v2 * 0.25;
    im.data.set([base[0] * k, base[1] * k, base[2] * k, 255], i * 4);
  }
  g.putImageData(im, 0, 0);
  if (grout) { g.fillStyle = 'rgba(40,36,32,0.35)'; for (const p of [0, S / 2]) { g.fillRect(p, 0, 3, S); g.fillRect(0, p, S, 3); } }
  return new THREE.MeshPhysicalMaterial({ map: tex(c), ...(soft ? { roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.38 } : { roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.08 }) }); // (soft: no glare from lamps close above)
}
/** Vinyl floor tiles, 45 cm, flecked; two colours make a checkerboard. */
function vinyl(a: string, b: string, rough = 0.32): Mat {
  return new THREE.MeshPhysicalMaterial({ map: art(512, 512, (g, w) => {
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { g.fillStyle = (x + y) % 2 ? b : a; g.fillRect(x * w / 2, y * w / 2, w / 2, w / 2); }
    for (let i = 0; i < 5200; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.09)'; g.fillRect(rnd() * w, rnd() * w, 1 + rnd() * 3, 1 + rnd() * 2); }
    g.fillStyle = 'rgba(0,0,0,0.28)'; for (const p of [0, w / 2]) { g.fillRect(p, 0, 1.5, w); g.fillRect(0, p, w, 1.5); }
  }, 0, 0.5, true).map, roughness: rough, clearcoat: 0.35, clearcoatRoughness: 0.2 });
}
/** A street out of focus, for the light the front windows let in (what you see through them is the real one: windowView.ts). */
const street = () => art(1024, 384, (g, w, h) => {
  const G = g.createLinearGradient(0, 0, 0, h); G.addColorStop(0, '#9cc3e6'); G.addColorStop(0.42, '#e6eef2'); G.addColorStop(0.5, '#d8d2c4'); G.addColorStop(0.62, '#a9a49a'); G.addColorStop(0.7, '#7d7c7a'); G.addColorStop(0.86, '#8a8987'); G.addColorStop(1, '#c9c4b8');
  g.fillStyle = G; g.fillRect(0, 0, w, h); g.filter = 'blur(9px)';
  for (let x = -40; x < w; x += 70 + rnd() * 90) { const H = 50 + rnd() * 90; g.fillStyle = ['#c8b79c', '#b7a68f', '#d9cfbd', '#9aa1a6'][Math.floor(rnd() * 4)]; g.fillRect(x, h * 0.6 - H, 90 + rnd() * 80, H); }
  for (let x = 0; x < w; x += 60 + rnd() * 120) { g.fillStyle = ['#4d6b3c', '#5d7d45', '#3f5a34'][Math.floor(rnd() * 3)]; g.beginPath(); g.ellipse(x, h * 0.47, 26 + rnd() * 30, 30 + rnd() * 26, 0, 0, 7); g.fill(); }
  for (const x of [140, 470, 820]) { g.fillStyle = ['#b3302b', '#e9eaea', '#26466e'][Math.floor(x / 330)]; g.beginPath(); g.roundRect(x, h * 0.6, 120, 34, 14); g.fill(); g.fillStyle = '#20242a'; g.fillRect(x + 22, h * 0.565, 70, 18); }
}, 1, 0.08);

/* ------------------------------------------------------------------ the shell */
/** A picture on a surface facing the way +x does in the kit's frame, `w` wide (across z) and `h` high, its middle at x, y, z. */
const pic = (k: Kit, mat: THREE.Material, x: number, y: number, z: number, w: number, h: number) => k.add(new THREE.PlaneGeometry(w, h).rotateY(Math.PI / 2).translate(x, y, z), mat);
/** …lying flat, face up. */
const flat = (k: Kit, mat: THREE.Material, x: number, y: number, z: number, d: number, w: number) => k.add(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(x, y, z), mat);

/** A light in the ceiling (or a lamp under it): where, and how strong. */
type Src = [u: number, v: number, y: number, p: number];
/**
 * The light on the floor and the walls, worked out once: each lamp's share at each spot, less what stands in its way, and
 * darker in the corners. Laid over them as shade, so counters and people's surroundings sit in soft pools of light.
 */
function shade(k: Kit, L: Layout, src: Src[], dark: number, front: boolean) {
  const W = L.w / 2, D = L.d, H = L.h, boxes = L.solid.filter((q) => q.h > 0.05);
  const lit = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => {
    let e = 0;
    for (const [u, v, h, p] of src) {
      const dx = u - x, dy = h - y, dz = v - z, r2 = dx * dx + dy * dy + dz * dz, r = Math.sqrt(r2), c1 = (dx * nx + dy * ny + dz * nz) / r, c2 = dy / r;
      if (c1 <= 0 || c2 <= 0) continue;
      let t = 1;
      for (const q of boxes) { // does the line to the lamp pass through it?
        const t1 = dy > 1e-3 ? Math.min(1, (q.h - y) / dy) : 1; if (t1 <= 0) continue;
        let a = 0.002, b = t1;
        if (Math.abs(dx) > 1e-4) { const p0 = (q.u0 - x) / dx, p1 = (q.u1 - x) / dx; a = Math.max(a, Math.min(p0, p1)); b = Math.min(b, Math.max(p0, p1)); } else if (x < q.u0 || x > q.u1) continue;
        if (Math.abs(dz) > 1e-4) { const p0 = (q.v0 - z) / dz, p1 = (q.v1 - z) / dz; a = Math.max(a, Math.min(p0, p1)); b = Math.min(b, Math.max(p0, p1)); } else if (z < q.v0 || z > q.v1) continue;
        if (b > a) { t = 0; break; }
      }
      e += (t * p * c1 * c2) / r2;
    }
    return e;
  };
  const near = (x: number, z: number) => { let a = 1; for (const q of boxes) { const d = Math.hypot(Math.max(q.u0 - x, 0, x - q.u1), Math.max(q.v0 - z, 0, z - q.v1)); a *= 1 - 0.5 * Math.exp(-d / 0.16); } return a; };
  const sheet = (n: number, m: number, at: (i: number, j: number) => [number, number, number], nrm: V3, ao: (x: number, y: number, z: number) => number) => {
    const E = new Float32Array(n * m), A = new Float32Array(n * m); let sum = 0;
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const [x, y, z] = at((i + 0.5) / n, (j + 0.5) / m); sum += E[j * n + i] = lit(x, y, z, ...nrm); A[j * n + i] = ao(x, y, z); }
    const ref = (sum / (n * m)) * 1.25, [c, g] = can(n, m), im = g.createImageData(n, m);
    for (let i = 0; i < n * m; i++) im.data[i * 4 + 3] = 255 * Math.min(0.9, 1 - Math.pow(Math.min(1, (1 - dark + dark * Math.min(1, E[i] / ref)) * A[i]), 0.6));
    g.putImageData(im, 0, 0);
    return new THREE.MeshBasicMaterial({ map: tex(c, true, false), transparent: true, depthWrite: false });
  };
  const edge = (d: number, r = 0.3, a = 0.42) => 1 - a * Math.exp(-Math.max(0, d) / r), o = 0.014; k.put(0, 0);
  const floor = sheet(Math.round(D * 8), Math.round(L.w * 8), (i, j) => [-D + i * D, 0.01, -W + j * L.w], [0, 1, 0], (x, _y, z) => edge(x + D) * edge(W - Math.abs(z)) * edge(-x) * near(x, z));
  const fg = new THREE.PlaneGeometry(D, L.w).rotateX(-Math.PI / 2).translate(-D / 2, 0.007, 0); k.add(fg, floor); // (the picture's rows run the way v does)
  const up = (y: number) => edge(y, 0.22, 0.35) * edge(H - y, 0.5, 0.3);
  for (const s of [-1, 1]) {
    const m = sheet(Math.round(D * 5), Math.round(H * 8), (i, j) => [-D + i * D, H - j * H, s * (W - 0.03)], [0, 0, -s], (x, y) => up(y) * edge(x + D) * edge(-x)), g = new THREE.PlaneGeometry(D, H);
    if (s > 0) { g.rotateY(Math.PI); const uv = g.getAttribute('uv'); for (let i = 0; i < 4; i++) uv.setX(i, 1 - uv.getX(i)); }
    k.add(g.translate(-D / 2, H / 2, s * (W - o)), m);
  }
  const back = sheet(Math.round(L.w * 5), Math.round(H * 8), (i, j) => [-D + 0.03, H - j * H, W - i * L.w], [1, 0, 0], (_x, y, z) => up(y) * edge(W - Math.abs(z)));
  k.add(new THREE.PlaneGeometry(L.w, H).rotateY(Math.PI / 2).translate(-D + o, H / 2, 0), back);
  if (front) { const m = sheet(Math.round(L.w * 5), Math.round(H * 8), (i, j) => [-0.03, H - j * H, -W + i * L.w], [-1, 0, 0], (_x, y, z) => up(y) * edge(W - Math.abs(z))); for (const s of [-1, 1]) { const w = W - 1.2, g = new THREE.PlaneGeometry(w, H).rotateY(-Math.PI / 2).translate(-o, H / 2, s * (1.2 + w / 2)), uv = g.getAttribute('uv'), ps = g.getAttribute('position'); for (let i = 0; i < 4; i++) uv.setX(i, (ps.getZ(i) + W) / L.w); k.add(g, m); } }
}
type V3 = [number, number, number];
interface Finish { floor: Mat; tile: number; wall: Mat; /** Metres to a turn of the wall's picture. */ wide?: number; ceil: THREE.Material; /** A band round the walls to this height. */ band?: { mat: Mat; y: number; rail?: Mat }; front: 'glass' | 'wall'; trim: Mat; /** Rows of ceiling lights: how many along u and v (0: none), and their size. */ lights?: [number, number, number, number]; lamp?: Mat; /** …or where they are, when they're not in rows. */ src?: Src[]; /** How dark it gets away from them (0–1). */ dark?: number }
function shell(k: Kit, L: Layout, f: Finish) {
  const W = L.w / 2, D = L.d, H = L.h, T = 0.2; k.put(0, 0);
  k.box(-D, 0.3, -0.1, 0, -W, W, f.floor, 0, f.tile);
  k.box(-D, 0, H, H + 0.1, -W, W, f.ceil, 0, 1.2);
  const wall = (x0: number, x1: number, z0: number, z1: number) => {
    const b = f.band?.y ?? 0;
    k.box(x0, x1, b, H, z0, z1, f.wall, 0, f.wide ?? 1.2);
    if (f.band) { k.box(x0, x1, 0, b, z0, z1, f.band.mat, 0, 1.2); if (f.band.rail) k.box(x0 - 0.02, x1 + 0.02, b - 0.03, b + 0.04, z0 - 0.02, z1 + 0.02, f.band.rail, 0.01); }
    k.box(x0 - 0.012, x1 + 0.012, 0, 0.1, z0 - 0.012, z1 + 0.012, f.trim, 0.004);
  };
  wall(-D - T, -D, -W - T, W + T); wall(-D, 0.2, -W - T, -W); wall(-D, 0.2, W, W + T);
  // the front: windows with frames, and the doors in the middle
  const dk = mats().blackMetal, top = Math.min(H - 0.35, 2.75), N = Math.max(2, Math.round((W - 1.15) / 1.7)), p = (W - 1.15) / N, win = windowGlass(() => street().map);
  k.put(0, 0); k.box(0, T, top, H, -W, W, f.wall, 0, f.wide ?? 1.2); k.box(-0.06, 0.02, top - 0.09, top + 0.03, -W, W, dk);
  for (const s of [-1, 1]) {
    if (f.front === 'wall') { const z = s * (W + 1.15) / 2; k.put(0, 0); k.box(0, T, 0, top, z - (W - 1.15) / 2, z + (W - 1.15) / 2, f.wall, 0, f.wide ?? 1.2); k.box(-0.012, 0, 0, 0.1, z - (W - 1.15) / 2, z + (W - 1.15) / 2, f.trim); continue; }
    for (let i = 0; i < N; i++) { // seen from inside: facing −u
      const z = s * (1.15 + p * (i + 0.5)), g = new THREE.PlaneGeometry(p, top - 0.35).rotateY(-Math.PI / 2).translate(0.04, (top + 0.35) / 2, z), uv = g.getAttribute('uv');
      for (let q = 0; q < 4; q++) uv.setX(q, (z + (uv.getX(q) - 0.5) * p) / (2 * W) + 0.5);
      k.add(g, win); k.box(-0.05, 0.04, 0, top, s * (1.15 + p * i) - 0.035, s * (1.15 + p * i) + 0.035, dk);
    }
    const a = Math.min(s * 1.15, s * W), b = Math.max(s * 1.15, s * W); k.box(0, T, 0, 0.35, a, b, f.band?.mat ?? f.wall, 0, 1.2); k.box(-0.08, 0.03, 0.32, 0.38, a, b, f.trim, 0.01);
  }
  for (const s of [-1, 1]) {
    const z0 = s < 0 ? -1.1 : 0.02, z1 = s < 0 ? -0.02 : 1.1, g = new THREE.PlaneGeometry(1.06, 2.2).rotateY(-Math.PI / 2).translate(0.05, 1.12, (z0 + z1) / 2), uv = g.getAttribute('uv');
    for (let q = 0; q < 4; q++) uv.setX(q, ((z0 + z1) / 2 + (uv.getX(q) - 0.5)) / (2 * W) + 0.5);
    k.add(g, win);
    for (const [a, b, c, d] of [[0, 2.3, z0, z0 + 0.06], [0, 2.3, z1 - 0.06, z1], [0, 0.22, z0, z1], [2.2, 2.3, z0, z1]]) k.box(-0.02, 0.06, a, b, c, d, dk, 0.005);
    k.rod(-0.07, 0.9, s * 0.1 - 0.001, s * 0.1 + 0.001, 0.016, mats().nickel); k.cyl(-0.075, s * 0.12, 0.75, 1.35, 0.014, 0.014, mats().nickel, 10); for (const y of [0.8, 1.3]) k.rod(s * 0.12, y, -0.075, 0, 0.01, mats().nickel, 'x');
  }
  k.box(-0.02, 0.1, 2.3, top, -1.15, 1.15, f.front === 'wall' ? f.wall : dk, 0, f.wide ?? 1.2);
  // a door mat, darker corners
  flat(k, MAT(), -0.95, 0.006, 0, 1.2, 2);
  if (f.lights) {
    const [n, m, a, b] = f.lights, lamp = f.lamp ?? LAMP();
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const x = -D * (i + 0.5) / n, z = -W + (2 * W * (j + 0.5)) / m; k.box(x - a / 2 - 0.03, x + a / 2 + 0.03, H - 0.035, H, z - b / 2 - 0.03, z + b / 2 + 0.03, mats().enamel); k.box(x - a / 2, x + a / 2, H - 0.045, H - 0.03, z - b / 2, z + b / 2, lamp); }
  }
  const src: Src[] = f.src ?? []; if (f.lights) { const [n, m, a, b] = f.lights; for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) src.push([(-D * (i + 0.5)) / n, -W + (2 * W * (j + 0.5)) / m, H - 0.04, a * b]); }
  shade(k, L, src, f.dark ?? 0.62, f.front === 'wall');
}
let LAMPM: Mat | null = null, MATM: Mat | null = null;
const LAMP = () => (LAMPM ??= std('#ffffff', 0.5, 0, { emissive: '#fff7ea', emissiveIntensity: 3.2 }));
const MAT = () => (MATM ??= std('#26282b', 1));

/* ------------------------------------------------------------------ things in more than one */
const plain = (color: string, rough = 0.94): Mat => std(color, rough, 0, { bumpMap: KNOCK(), bumpScale: 0.2 });
let KN: THREE.Texture | null = null; const KNOCK = () => (KN ??= knock());
/** A ceiling: an even glow of its own, as its light comes up from the whole room. */
const over = (color: string) => new THREE.MeshBasicMaterial({ color });
/** White ceiling tiles in their grid, 60 cm. */
const tiles = (color = '#a9a7a1') => new THREE.MeshBasicMaterial({ map: art(256, 256, (g, w) => { g.fillStyle = color; g.fillRect(0, 0, w, w); for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(40,36,32,${0.08 + rnd() * 0.14})`; g.fillRect(rnd() * w, rnd() * w, 1.3, 1.3); } g.fillStyle = 'rgba(255,255,255,0.32)'; for (const p of [0, w / 2]) { g.fillRect(p, 0, 5, w); g.fillRect(0, p, w, 5); } g.fillStyle = 'rgba(0,0,0,0.2)'; for (const p of [5, w / 2 + 5]) { g.fillRect(p, 0, 1.5, w); g.fillRect(0, p, w, 1.5); } }, 0, 0.95, true).map });
/** Tall panels round a wall, 1.2 m to a panel, its full height: their joints, and light washing down (or up) them. */
const panels = (base: string, joint: string, wash: string, up: boolean, glow: number): Mat => {
  const draw = (lit: boolean): Draw => (g, w, h) => {
    g.fillStyle = lit ? '#000' : base; g.fillRect(0, 0, w, h);
    if (!lit) for (let i = 0; i < 4; i++) { const x = (i * w) / 4, G = g.createLinearGradient(x, 0, x + w / 4, 0); G.addColorStop(0, 'rgba(255,255,255,0.12)'); G.addColorStop(0.08, 'rgba(255,255,255,0.02)'); G.addColorStop(0.92, 'rgba(0,0,0,0.04)'); G.addColorStop(1, 'rgba(0,0,0,0.25)'); g.fillStyle = G; g.fillRect(x, 0, w / 4, h); g.fillStyle = joint; g.fillRect(x, 0, w * 0.008, h); }
    else for (let i = 0; i < 4; i++) { const x = ((i + 0.5) * w) / 4, G = g.createRadialGradient(x, up ? h : 0, 4, x, up ? h : 0, h * 0.62); G.addColorStop(0, wash); G.addColorStop(0.35, wash + '66'); G.addColorStop(1, wash + '00'); g.fillStyle = G; g.save(); g.translate(x, 0); g.scale(0.62, 1); g.translate(-x, 0); g.fillRect(x - w, 0, w * 2, h); g.restore(); }
  };
  return new THREE.MeshStandardMaterial({ map: art(512, 512, draw(false), 0, 0.5, true).map, emissive: 0xffffff, emissiveMap: art(256, 256, draw(true), 0, 0.5, true).map, emissiveIntensity: glow, roughness: 0.55 });
};
/** A sign: its place's colours and words. */
function sign(kind: PlaceKind, w = 1536, h = 256, word = BRAND[kind].word, sub = BRAND[kind].sub, glow = 0.55): Mat {
  const b = BRAND[kind];
  return art(w, h, (g) => {
    const G = g.createLinearGradient(0, 0, 0, h); G.addColorStop(0, b.c1); G.addColorStop(1, b.c0); g.fillStyle = G; g.fillRect(0, 0, w, h);
    g.strokeStyle = b.line; g.lineWidth = h * 0.03; g.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h * 0.9);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = b.ink; const size = h * (sub ? 0.46 : 0.56);
    g.font = `400 ${size}px ${kind === 'jewel' || kind === 'clothes' || kind === 'bank' ? HEAD : BIG}`; g.fillText(word, w / 2, h * (sub ? 0.42 : 0.54), w * 0.9);
    if (sub) { g.fillStyle = b.line; g.font = `700 ${h * 0.19}px ${TEXT}`; g.fillText(sub.split('').join(' '), w / 2, h * 0.78, w * 0.8); }
  }, glow);
}
/** A computer screen, its text lines in this tint. */
const screen = (tint: string) => art(256, 160, (g, w, h) => { g.fillStyle = '#0d1520'; g.fillRect(0, 0, w, h); g.fillStyle = tint; g.fillRect(0, 0, w, 18); for (let y = 30; y < h - 10; y += 12) { g.globalAlpha = 0.35 + rnd() * 0.5; g.fillRect(12, y, 40 + rnd() * 170, 5); } g.globalAlpha = 1; }, 0.8, 0.2);
/** A screen on its stand, facing +x. */
function monitor(k: Kit, scr: Mat) { const M = mats(); k.box(-0.02, 0.02, 0.13, 0.48, -0.28, 0.28, M.plastic, 0.01); pic(k, scr, 0.022, 0.305, 0, 0.53, 0.32); k.box(-0.05, -0.02, 0, 0.3, -0.03, 0.03, M.plastic); k.box(-0.11, 0.09, 0, 0.015, -0.12, 0.12, M.plastic, 0.005); }
/** A cash register, its screen toward the clerk (−x). */
function register(k: Kit, scr: Mat) { const M = mats(); k.box(-0.2, 0.2, 0, 0.1, -0.2, 0.2, M.plastic, 0.01); k.box(-0.03, 0.03, 0.1, 0.4, -0.16, 0.16, M.plastic, 0.01); k.add(new THREE.PlaneGeometry(0.28, 0.22).rotateY(-Math.PI / 2).translate(-0.032, 0.27, 0), scr); k.box(0.05, 0.14, 0.1, 0.17, -0.06, 0.06, M.plastic, 0.01); }
/** A seat with a back, on four steel legs, facing +x. */
function chair(k: Kit, seat: Mat, frame: Mat = mats().chrome, w = 0.5) {
  k.box(-0.24, 0.24, 0.41, 0.47, -w / 2, w / 2, seat, 0.025); k.box(-0.27, -0.22, 0.52, 0.88, -w / 2, w / 2, seat, 0.02);
  for (const z of [-w / 2 + 0.04, w / 2 - 0.04]) { k.cyl(0.2, z, 0, 0.41, 0.012, 0.012, frame, 8); k.cyl(-0.24, z, 0, 0.86, 0.012, 0.012, frame, 8); k.rod(z, 0.4, -0.24, 0.2, 0.012, frame, 'x', 8); }
}
/** A furniture model (the houses' own), its middle at u, v. */
function prop(g: THREE.Group, file: string, u: number, v: number, a = 0, o: { y?: number; s?: number; turn?: number } = {}) {
  void model(file).then((src) => {
    const m = src.clone(true), h = new THREE.Group(); m.rotation.y = o.turn ?? Math.PI / 2; m.scale.multiplyScalar(o.s ?? 1); h.add(m); m.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(m), c = b.getCenter(new THREE.Vector3()); m.position.x -= c.x; m.position.z -= c.z; m.position.y -= b.min.y;
    h.position.set(u, o.y ?? 0, v); h.rotation.y = -a; g.add(h);
  }).catch(() => { /* (without it the room is only barer) */ });
}
/** A gun on display: its side toward the way `a` points. */
function onShow(g: THREE.Group, gun: Held, u: number, y: number, v: number, a: number, tilt = 0, scale = 1) {
  const m = gunModel(gun), h = new THREE.Group(); m.scale.setScalar(0.01 * scale); m.rotation.set(0, Math.PI / 2, 0); const t = new THREE.Group(); t.rotation.x = tilt; t.add(m); h.add(t);
  h.position.set(u, y, v); h.rotation.y = -a; g.add(h);
}
/** A poster on a wall, facing a. */
const poster = (k: Kit, mat: Mat, u: number, y: number, v: number, a: number, w: number, h: number, frame?: Mat) => { k.put(u, v, a); if (frame) k.box(-0.005, 0.014, y - h / 2 - 0.025, y + h / 2 + 0.025, -w / 2 - 0.025, w / 2 + 0.025, frame, 0.004); pic(k, mat, 0.018, y, 0, w, h); };
const bill = (bg: string, ink: string, big: string, small: string, pict?: Draw) => art(360, 500, (g, w, h) => { g.fillStyle = bg; g.fillRect(0, 0, w, h); pict?.(g, w, h); g.fillStyle = ink; g.textAlign = 'center'; g.font = `400 62px ${BIG}`; g.fillText(big, w / 2, 88, w - 40); g.font = `600 30px ${TEXT}`; small.split('|').forEach((t, i, a) => g.fillText(t, w / 2, h - 36 * (a.length - i), w - 50)); }, 0, 0.6);
const still = { tick() { /* nothing moves */ } };

/* ------------------------------------------------------------------ the rooms */
type Build = (k: Kit, g: THREE.Group, L: Layout) => Omit<PlaceRoom, 'g'>;
const BUILD: Record<PlaceKind, Build> = {
  police(k, g, L) {
    const M = mats(), navy = plain('#22375c', 0.7), cream = plain('#dcd8cc'), steel = std('#8d9399', 0.45, 0.75), oak = M.walnut, scr = screen('#5b8cff'), green = std('#3c4a44', 0.6);
    shell(k, L, { floor: vinyl('#b9b6ab', '#aeaba0'), tile: 0.9, wall: cream, ceil: tiles(), band: { mat: navy, y: 1.15, rail: std('#cfcabc', 0.5) }, front: 'glass', trim: std('#20242b', 0.6), lights: [4, 4, 1.15, 0.28] });
    // the front desk, a glass screen along it
    k.put(0, 0); k.box(-6.42, -5.68, 0, 1.02, -3.55, 3.55, oak, 0.01, 1.4); k.box(-6.5, -5.6, 1.02, 1.08, -3.6, 3.6, marble([70, 72, 78], 0.5, false), 0.012, 1);
    k.box(-5.67, -5.655, 0.18, 0.86, -3.4, 3.4, navy); pic(k, sign('police', 1536, 220, 'POLICE', '', 0), -5.645, 0.52, 0, 4.1, 0.58);
    for (const v of [-2.9, -1.45, 0, 1.45, 2.9]) k.box(-6.03, -5.99, 1.08, 2.05, v - 0.02, v + 0.02, M.nickel);
    for (const v of [-2.17, -0.72, 0.72, 2.17]) k.box(-6.015, -6.005, 1.3, 2.05, v - 0.7, v + 0.7, M.glass);
    for (const v of [-2.2, 1.9]) { k.put(-6.25, v, Math.PI, 1.08); monitor(k, scr); }
    k.put(-5.85, 0.9, 0, 1.08); k.box(-0.1, 0.1, 0, 0.02, -0.15, 0.15, M.sheet); k.put(-5.85, -1, 0, 1.08); k.cyl(0, 0, 0, 0.03, 0.05, 0.05, M.nickel, 16); k.lathe([[0.045, 0.03], [0.04, 0.06], [0.015, 0.075], [0, 0.085]], 0, 0, 0, M.nickel);
    // behind it: the force's sign on its own wall
    k.put(0, 0); k.box(-8.7, -8.4, 0, 3.3, -3.6, 3.6, plain('#1b2c4c', 0.8), 0, 1.2);
    pic(k, art(1536, 512, (c, w, h) => {
      c.fillStyle = '#1b2c4c'; c.fillRect(0, 0, w, h); c.textAlign = 'center'; c.fillStyle = '#e8c55a';
      c.save(); c.translate(250, 250); c.beginPath(); for (let i = 0; i < 14; i++) { const r = i % 2 ? 120 : 190, a = (i / 14) * Math.PI * 2 - Math.PI / 2; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); c.fillStyle = '#1b2c4c'; c.beginPath(); c.arc(0, 0, 92, 0, 7); c.fill(); c.fillStyle = '#e8c55a'; c.beginPath(); c.arc(0, 0, 80, 0, 7); c.fill();
      c.fillStyle = '#1b2c4c'; c.beginPath(); for (const [a, b] of [[14, -62], [-40, 10], [-6, 10], [-18, 62], [40, -14], [6, -14]]) c.lineTo(a, b); c.closePath(); c.fill(); c.restore();
      c.fillStyle = '#f4f1e6'; c.textAlign = 'left'; c.font = `400 122px ${HEAD}`; c.fillText('THUNDER CITY', 500, 240, 960); c.fillStyle = '#e8c55a'; c.font = `600 74px ${TEXT}`; c.fillText('P O L I C E   D E P A R T M E N T', 506, 350, 940);
    }, 0.12, 0.5), -8.39, 2.15, 0, 5.4, 1.8);
    poster(k, art(1024, 640, (c, w, h) => { c.fillStyle = '#e8e4d6'; c.fillRect(0, 0, w, h); c.fillStyle = '#b9d3a8'; for (const [x, y, q, z] of [[90, 80, 190, 130], [610, 360, 240, 170], [760, 60, 150, 110]]) c.fillRect(x, y, q, z); c.strokeStyle = '#9cc4dc'; c.lineWidth = 26; c.beginPath(); c.moveTo(-10, 470); c.bezierCurveTo(260, 380, 420, 590, 700, 480); c.bezierCurveTo(860, 420, 930, 300, 1040, 330); c.stroke(); c.strokeStyle = '#ffffff'; for (let i = 0; i < 15; i++) { c.lineWidth = i % 4 ? 4 : 10; c.beginPath(); c.moveTo(i * 74, 0); c.lineTo(i * 74 + (i % 3) * 22, h); c.stroke(); c.beginPath(); c.moveTo(0, i * 48); c.lineTo(w, i * 48 + (i % 4) * 16); c.stroke(); } c.strokeStyle = '#e0a040'; c.lineWidth = 12; c.beginPath(); c.moveTo(0, 260); c.bezierCurveTo(300, 200, 640, 360, w, 210); c.stroke(); for (let i = 0; i < 16; i++) { c.fillStyle = i % 3 ? '#c62828' : '#1b4fbf'; c.beginPath(); c.arc(60 + rnd() * 900, 50 + rnd() * 540, 9, 0, 7); c.fill(); } c.strokeStyle = '#c62828'; c.lineWidth = 2; c.beginPath(); for (let i = 0; i < 6; i++) c.lineTo(160 + rnd() * 700, 100 + rnd() * 430); c.stroke(); }, 0, 0.6), -8.71, 1.85, 1.45, Math.PI, 2.5, 1.56, M.blackMetal);
    poster(k, art(900, 560, (c, w, h) => { c.fillStyle = '#f5f6f5'; c.fillRect(0, 0, w, h); c.fillStyle = '#1b2c4c'; c.font = `700 46px ${TEXT}`; c.fillText('OPEN CASES', 34, 62); c.font = `500 34px ${TEXT}`; ['Marts: till robberies, masked', 'Hypercars missing from garages', 'Bank: who opened the vault?', 'Street races on the boulevard', 'Who keeps stealing the plane'].forEach((t, i) => { c.fillStyle = i % 2 ? '#b3261e' : '#22406e'; c.fillText(`${i + 1}.  ${t}`, 40, 130 + i * 62); }); c.strokeStyle = '#b3261e'; c.lineWidth = 5; c.beginPath(); c.ellipse(330, 246, 310, 32, 0, 0, 7); c.stroke(); }, 0, 0.25), -8.71, 1.85, -1.75, Math.PI, 2.2, 1.37, std('#b9bec2', 0.3, 0.9));
    // the cells: bars, a bunk, a basin
    const bars = (u0: number, v0: number, u1: number, v1: number, gap?: [number, number]) => { const n = Math.round(Math.hypot(u1 - u0, v1 - v0) / 0.125); for (let i = 0; i <= n; i++) { const t = i / n, u = u0 + (u1 - u0) * t, v = v0 + (v1 - v0) * t; if (gap && t > gap[0] && t < gap[1]) continue; k.put(u, v); k.cyl(0, 0, 0, 3.3, 0.014, 0.014, steel, 8); } k.put(0, 0); for (const y of [0.12, 1.25, 2.3]) k.box(Math.min(u0, u1) - 0.02, Math.max(u0, u1) + 0.02, y - 0.03, y + 0.03, Math.min(v0, v1) - 0.02, Math.max(v0, v1) + 0.02, steel); };
    bars(-9.1, 4, -9.1, 8); bars(-13, 4, -9.1, 4);
    k.put(0, 0); k.box(-9.17, -9.03, 0.9, 1.15, 5.3, 5.5, steel, 0.01); k.box(-12.9, -10.9, 0.38, 0.46, 7.2, 7.95, steel, 0.01); k.box(-12.85, -10.95, 0.46, 0.58, 7.24, 7.92, M.greyFab, 0.04); k.lathe([[0.05, 0], [0.16, 0.02], [0.2, 0.36], [0.22, 0.4], [0.19, 0.41], [0.1, 0.3], [0, 0.26]], -12.6, 0, 4.6, M.steel, 1.15, 1);
    k.box(-13, -9.1, 0, 3.3, 7.985, 8, plain('#9fa39f')); k.put(0, 0); k.box(-12.995, -12.98, 0, 3.3, 4, 8, plain('#9fa39f'));
    poster(k, art(400, 120, (c, w, h) => { c.fillStyle = '#e9e6dc'; c.fillRect(0, 0, w, h); c.fillStyle = '#b3261e'; c.textAlign = 'center'; c.font = `700 70px ${TEXT}`; c.fillText('HOLDING', w / 2, 86); }), -9.06, 2.75, 6, 0, 1.2, 0.36);
    // desks behind, with the paperwork
    for (const v of [-1.8, 1.4]) { prop(g, 'metal_office_desk', -11.5, v, 0); k.put(-11.6, v - 0.2, 0, 0.78); monitor(k, scr); k.put(-11.35, v + 0.35, 0.2, 0.78); k.box(-0.1, 0.1, 0, 0.05, -0.15, 0.15, M.sheet); k.put(-12.45, v, 0); chair(k, M.charcoal, M.blackMetal); }
    for (const v of [-3.4, 2.9]) { k.put(-12.75, v); k.box(-0.2, 0.25, 0, 1.32, -0.45, 0.45, green, 0.01); for (const y of [0.05, 0.48, 0.9]) { k.box(0.25, 0.262, y, y + 0.38, -0.42, 0.42, green, 0.004); k.box(0.262, 0.28, y + 0.24, y + 0.27, -0.08, 0.08, M.nickel); } }
    // the weapons locker, its doors open
    k.put(-12.65, -6); k.box(-0.35, -0.3, 0, 2.2, -1.65, 1.65, steel); k.box(-0.35, 0.3, 2.15, 2.2, -1.65, 1.65, steel); k.box(-0.35, 0.3, 0, 0.08, -1.65, 1.65, steel); for (const v of [-1.65, 0, 1.62]) k.box(-0.35, 0.3, 0, 2.2, v, v + 0.03, steel); k.box(-0.3, 0.28, 0.62, 0.65, -1.62, 1.62, steel);
    for (const [v, a] of [[-1.65, -1.9], [1.65, 1.9]]) { k.put(-12.35, -6 + v, a); k.box(0, 0.8, 0.06, 2.16, -0.015, 0.015, steel); }
    onShow(g, 'rifle', -12.6, 1.65, -6.9, 0); onShow(g, 'rifle', -12.6, 1.35, -6.9, 0); onShow(g, 'shotgun', -12.6, 1.02, -6.9, 0); onShow(g, 'smg', -12.6, 1.6, -5.2, 0); onShow(g, 'smg', -12.6, 1.25, -5.2, 0); onShow(g, 'pistol', -12.6, 0.92, -5.45, 0); onShow(g, 'pistol', -12.6, 0.92, -4.95, 0);
    const vest = std('#171a20', 0.9); for (const v of [-7.2, -6.6, -5.6, -5]) { k.put(-12.6, v); k.box(-0.12, 0.14, 0.12, 0.56, -0.21, 0.21, vest, 0.06); }
    poster(k, art(700, 110, (c, w, h) => { c.fillStyle = '#b3261e'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `700 66px ${TEXT}`; c.fillText('OFFICERS ONLY', w / 2, 80); }, 0.2), -12.98, 2.55, -6, 0, 1.9, 0.3);
    // the lobby: benches, the notice board, a drinks machine, flags
    for (const s of [-1, 1]) { k.put(-3.5, s * 7.62, -s * Math.PI / 2); k.box(-0.24, 0.24, 0.4, 0.46, -1.85, 1.85, oak, 0.01, 1.4); k.box(-0.3, -0.25, 0.5, 0.86, -1.85, 1.85, oak, 0.01, 1.4); for (const z of [-1.6, 0, 1.6]) { k.box(-0.2, 0.2, 0, 0.4, z - 0.03, z + 0.03, M.blackMetal); k.box(-0.29, -0.24, 0.3, 0.86, z - 0.03, z + 0.03, M.blackMetal); } }
    poster(k, art(900, 520, (c, w, h) => { c.fillStyle = '#b98d57'; c.fillRect(0, 0, w, h); for (let i = 0; i < 3000; i++) { c.fillStyle = `rgba(70,40,15,${rnd() * 0.25})`; c.fillRect(rnd() * w, rnd() * h, 2, 2); } const P = ['WANTED', 'WANTED', 'WANTED', 'LOST CAT', 'NOTICE', 'WANTED']; P.forEach((t, i) => { c.save(); c.translate(60 + (i % 3) * 285, 30 + Math.floor(i / 3) * 245); c.rotate((rnd() - 0.5) * 0.06); c.fillStyle = '#f3efe2'; c.fillRect(0, 0, 210, 225); c.fillStyle = t === 'WANTED' ? '#8c1c13' : '#1b2c4c'; c.textAlign = 'center'; c.font = `400 34px ${BIG}`; c.fillText(t, 105, 42, 190); c.fillStyle = 'rgba(30,25,20,0.7)'; c.beginPath(); c.ellipse(105, 100, 26, 34, 0, 0, 7); c.fill(); c.beginPath(); c.ellipse(105, 170, 56, 38, 0, Math.PI, 0); c.fill(); c.font = `600 20px ${TEXT}`; c.fillText(t === 'WANTED' ? `$${(i + 2) * 2500} REWARD` : 'CALL 555-0142', 105, 205); c.fillStyle = '#c62828'; c.beginPath(); c.arc(105, 6, 6, 0, 7); c.fill(); c.restore(); }); }), -4, 1.75, -7.99, Math.PI / 2, 2.3, 1.33, M.walnut);
    poster(k, bill('#16386f', '#fff', 'JOIN US', 'Thunder City Police|now hiring', (c, w, h) => { c.fillStyle = '#e8c55a'; c.beginPath(); c.arc(w / 2, h * 0.5, 96, 0, 7); c.fill(); c.fillStyle = '#16386f'; c.beginPath(); for (const [a, b] of [[14, -62], [-40, 10], [-6, 10], [-18, 62], [40, -14], [6, -14]]) c.lineTo(w / 2 + a * 1.2, h * 0.5 + b * 1.2); c.fill(); }), -3.2, 1.8, 7.99, -Math.PI / 2, 0.8, 1.1, M.blackMetal);
    k.put(-8.25, -7.5, Math.PI / 2); k.box(-0.35, 0.4, 0, 1.85, -0.35, 0.35, std('#1d2a4a', 0.4, 0.3), 0.02); pic(k, art(300, 600, (c, w, h) => { const G = c.createLinearGradient(0, 0, 0, h); G.addColorStop(0, '#2a62c9'); G.addColorStop(1, '#0c1f4a'); c.fillStyle = G; c.fillRect(0, 0, w, h); c.fillStyle = '#0b1020'; c.fillRect(24, 110, 190, 400); for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) { c.fillStyle = ['#e5383b', '#f2b134', '#3fa34d', '#eef0f2', '#8e44ad'][(x + y * 2) % 5]; c.beginPath(); c.roundRect(32 + x * 36, 122 + y * 78, 26, 56, 7); c.fill(); } c.fillStyle = '#fff'; c.font = `400 50px ${BIG}`; c.textAlign = 'center'; c.fillText('COLD', w / 2, 70); c.fillStyle = '#05070d'; c.fillRect(230, 130, 50, 120); c.fillRect(40, 525, 160, 46); }, 0.75, 0.2), 0.402, 0.95, 0, 0.68, 1.75);
    for (const v of [-4.15, 4.15]) { k.put(-8.2, v, 0); k.cyl(0, 0, 0, 0.06, 0.18, 0.16, M.nickel, 20); k.cyl(0, 0, 0.06, 2.5, 0.015, 0.015, M.nickel, 10); k.lathe([[0.001, 2.62], [0.03, 2.56], [0.001, 2.5]], 0, 0, 0, M.nickel); const c = new THREE.PlaneGeometry(0.55, 1.3, 14, 10), p = c.getAttribute('position'); for (let i = 0; i < p.count; i++) { const x = p.getX(i) + 0.275, y = p.getY(i); p.setZ(i, Math.sin(x * 24) * 0.045 * (0.4 + x)); p.setX(i, x * (0.62 + 0.2 * (y + 0.65))); } c.computeVertexNormals(); k.add(c.rotateY(-0.7).translate(0.01, 1.75, 0), std(v < 0 ? '#1b3a78' : '#b88a2a', 0.8, 0, { side: THREE.DoubleSide })); }
    prop(g, 'potted_plant_02', -0.8, 7.2); prop(g, 'wall_clock', -8.36, 0, 0, { y: 2.9 });
    return { glow: 1.25, lamps: [[-3, 2.75, 3.5, 11, '#fff6e6'], [-3, 2.75, -3.5, 11, '#fff6e6'], [-7.4, 2.8, 0, 8, '#fff6e6'], [-11, 2.75, -5.2, 11, '#fff6e6'], [-11, 2.75, 1, 10, '#fff6e6'], [-11, 2.75, 6, 8, '#e6f0ff']], ...still };
  },

  hospital(k, g, L) {
    const M = mats(), white = plain('#eef0ee'), teal = plain('#2c8ea3', 0.7), wood1 = M.oak, blueSeat = std('#2d6f9e', 0.7), rail = std('#d8dcdd', 0.3, 0.3), sheetM = std('#f4f7f8', 0.95), curtain = std('#9fd0cf', 0.95, 0, { side: THREE.DoubleSide }), scr = screen('#38c6b4');
    const floor = vinyl('#d9dedc', '#d3d9d7', 0.22);
    shell(k, L, { floor, tile: 0.9, wall: white, ceil: tiles('#b9bcba'), band: { mat: teal, y: 0.95, rail }, front: 'glass', trim: std('#cfd6d6', 0.6), lights: [4, 4, 1.2, 0.58] });
    flat(k.put(0, 0), std('#ff5a5f', 0.4), -5.6, 0.009, 1.1, 11, 0.14); flat(k, std('#2c8ea3', 0.4), -5.6, 0.009, 1.35, 11, 0.14);
    // reception
    k.put(-5.95, 4.6); k.box(-0.35, 0.4, 0, 0.74, -2.1, 2.1, white, 0.03); k.box(0.4, 0.46, 0.08, 1.02, -2.15, 2.15, wood1, 0.02, 1.4); k.box(-0.5, 0.45, 0.74, 0.78, -2.15, 2.15, M.quartz, 0.01); k.box(0.2, 0.6, 1.02, 1.07, -2.2, 2.2, M.quartz, 0.015); k.box(0.462, 0.47, 0.48, 0.52, -2.1, 2.1, std('#ffffff', 0.5, 0, { emissive: '#9ff0ff', emissiveIntensity: 1.6 }));
    pic(k, art(900, 150, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = '#b98a54'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.font = `400 92px ${HEAD}`; c.fillText('RECEPTION', w / 2, 108); }), 0.473, 0.78, 0, 1.9, 0.32);
    for (const v of [-1.1, 0.9]) { k.put(-6.1, 4.6 + v, Math.PI, 0.78); monitor(k, scr); }
    k.put(-5.62, 6.1, 0, 1.07); k.cyl(0, 0, 0, 0.16, 0.035, 0.035, std('#e8f6f8', 0.2), 14); k.cyl(0, 0, 0.16, 0.2, 0.012, 0.012, M.plastic, 8);
    poster(k, sign('hospital', 1536, 256, 'THUNDER GENERAL', 'HOSPITAL', 0.35), -6.4, 2.45, 7.985, -Math.PI / 2, 3.6, 0.6, rail);
    // the waiting room: a row of seats each side, magazines, a health poster
    for (let i = 0; i < 7; i++) { k.put(-1.75 - i * 0.65, -7.5, Math.PI / 2); chair(k, blueSeat, M.chrome, 0.56); }
    for (let i = 0; i < 5; i++) { k.put(-1.7 - i * 0.65, 7.5, -Math.PI / 2); chair(k, blueSeat, M.chrome, 0.56); }
    const heart: Draw = (c, w, h) => { c.fillStyle = '#ff5a5f'; c.save(); c.translate(w / 2, h * 0.46); c.scale(1.5, 1.5); c.beginPath(); c.moveTo(0, 62); c.bezierCurveTo(-96, -6, -50, -70, 0, -26); c.bezierCurveTo(50, -70, 96, -6, 0, 62); c.fill(); c.restore(); c.strokeStyle = '#fff'; c.lineWidth = 9; c.beginPath(); [[60, 0], [130, 0], [150, -50], [180, 60], [205, -20], [222, 0], [300, 0]].forEach(([x, y], i) => (i ? c.lineTo(x, h * 0.47 + y) : c.moveTo(x, h * 0.47 + y))); c.stroke(); };
    poster(k, bill('#f3f7f7', '#0a5a78', 'YOUR HEART', 'Walk more. Drive slower.|Dodge less.', heart), -3, 1.75, -7.985, Math.PI / 2, 0.85, 1.18, rail); poster(k, bill('#0a5a78', '#fff', 'WASH HANDS', 'twenty seconds|every time', (c, w, h) => { c.fillStyle = 'rgba(255,255,255,0.85)'; for (const [x, y, r] of [[120, 250, 52], [190, 215, 34], [235, 270, 46], [160, 305, 26]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); } void w; void h; }), -5, 1.75, -7.985, Math.PI / 2, 0.85, 1.18, rail);
    // four bays along the back: a bed, its monitor, a drip, curtains between
    const ecg = art(320, 220, (c, w, h) => { c.fillStyle = '#04100d'; c.fillRect(0, 0, w, h); for (const [y, t, n] of [[50, '#4dff88', '72'], [112, '#46c8ff', '98'], [174, '#ffd84a', '16']] as const) { c.strokeStyle = t; c.lineWidth = 4; c.beginPath(); for (let x = 0; x < 240; x += 4) { const q = (x % 60) / 60, v = y === 50 ? (q > 0.4 && q < 0.46 ? -34 : q > 0.46 && q < 0.5 ? 16 : 0) : Math.sin(x / (y === 112 ? 9 : 22)) * 11; if (x) c.lineTo(x, y + v); else c.moveTo(x, y + v); } c.stroke(); c.fillStyle = t; c.font = `700 44px ${TEXT}`; c.fillText(n, 252, y + 16); } }, 1, 0.2);
    [-6, -2.2, 1.6, 5.4].forEach((v, i) => {
      k.put(-13.7, v); for (const x of [-0.95, 0.95]) for (const z of [-0.4, 0.4]) k.cyl(x, z, 0, 0.36, 0.03, 0.02, M.chrome, 10);
      k.box(-1.08, 1.08, 0.34, 0.42, -0.45, 0.45, M.enamel, 0.02); k.box(-1.05, 1.05, 0.42, 0.6, -0.43, 0.43, sheetM, 0.07); k.box(-0.98, -0.55, 0.6, 0.71, -0.3, 0.3, sheetM, 0.05); if (i !== 0) k.box(-0.35, 1.06, 0.585, 0.63, -0.46, 0.46, std(i % 2 ? '#a9d4dd' : '#c7dfe6', 0.95), 0.025);
      for (const x of [-1.1, 1.1]) k.box(x - 0.02, x + 0.02, 0.35, 0.95, -0.46, 0.46, M.enamel, 0.02);
      for (const z of [-0.5, 0.5]) { k.rod(z, 0.86, -0.6, 0.5, 0.014, M.chrome, 'x'); for (const x of [-0.6, -0.05, 0.5]) k.cyl(x, z, 0.4, 0.86, 0.01, 0.01, M.chrome, 8); }
      k.put(-14.85, v + 0.95, 0.35); k.box(-0.04, 0.06, 1.45, 1.85, -0.28, 0.28, M.enamel, 0.02); pic(k, ecg, 0.063, 1.65, 0, 0.5, 0.35); k.box(-0.1, -0.04, 1.55, 1.75, -0.05, 0.05, M.chrome);
      k.put(-14.5, v - 0.85); k.cyl(0, 0, 0.05, 1.95, 0.012, 0.012, M.chrome, 8); for (let a = 0; a < 5; a++) { const q = a * 1.2566; k.put(-14.5, v - 0.85, q); k.box(0, 0.28, 0.05, 0.08, -0.015, 0.015, M.chrome); } k.put(-14.5, v - 0.85); k.rod(0, 1.95, -0.14, 0.14, 0.008, M.chrome); k.box(-0.02, 0.02, 1.62, 1.86, -0.16, -0.04, std('#e6f1ef', 0.2, 0, { transparent: true, opacity: 0.7 }), 0.02);
      k.put(-14.98, v); k.box(0, 0.05, 0.95, 1.25, -0.9, 0.9, rail, 0.01); for (const z of [-0.6, -0.2, 0.3]) k.cyl(0.07, z, 1.03, 1.14, 0.035, 0.035, M.chrome, 12);
    });
    for (const v of [-4.1, -0.3, 3.5]) { // curtains on a track
      const c = new THREE.PlaneGeometry(3, 2.05, 90, 1), p = c.getAttribute('position'); for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 26) * 0.045); c.computeVertexNormals(); k.put(0, 0); k.add(c.translate(-13.4, 1.32, v), curtain); k.box(-14.95, -11.85, 2.36, 2.4, v - 0.02, v + 0.02, M.chrome); for (const x of [-14.8, -11.95]) k.cyl(x, v, 2.4, 3, 0.01, 0.01, M.chrome, 6);
    }
    // the first-aid cabinet, double doors to surgery
    poster(k, art(420, 520, (c, w, h) => { c.fillStyle = '#f4f6f6'; c.fillRect(0, 0, w, h); c.fillStyle = '#1aa36f'; c.fillRect(w / 2 - 44, 100, 88, 250); c.fillRect(w / 2 - 125, 181, 250, 88); c.textAlign = 'center'; c.font = `700 58px ${TEXT}`; c.fillText('FIRST AID', w / 2, 450); }, 0.25), -11.6, 1.5, 7.9, -Math.PI / 2, 0.7, 0.86, M.enamel); k.put(-11.6, 7.95, -Math.PI / 2); k.box(-0.05, 0.06, 1.05, 1.95, -0.37, 0.37, M.enamel, 0.01);
    k.put(-9.6, -7.97, Math.PI / 2); k.box(-0.05, 0.02, 0, 2.2, -0.95, 0.95, rail); for (const s of [-1, 1]) { k.box(0.02, 0.05, 0.02, 2.12, s * 0.46 - 0.44, s * 0.46 + 0.44, std('#e4ebea', 0.5), 0.005); k.box(0.05, 0.055, 1.3, 1.85, s * 0.46 - 0.16, s * 0.46 + 0.16, M.blackGlass); k.box(0.05, 0.056, 0.85, 1.1, s * 0.46 - 0.42, s * 0.46 + 0.42, M.steel); }
    poster(k, art(600, 110, (c, w, h) => { c.fillStyle = '#b3261e'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `700 70px ${TEXT}`; c.fillText('SURGERY', w / 2, 80); }, 0.8), -9.6, 2.42, -7.985, Math.PI / 2, 1.5, 0.28);
    prop(g, 'potted_plant_02', -0.8, -6.9); prop(g, 'wall_clock', -6.4, 7.96, -Math.PI / 2, { y: 1.75 }); prop(g, 'potted_plant_04', -6.95, 2.75, 0, { s: 1.8, y: 0 });
    return { glow: 1.1, lamps: [[-3.5, 2.6, 3, 9, '#f4fbff'], [-3.5, 2.6, -4, 9, '#f4fbff'], [-8.5, 2.6, -3.5, 9, '#f4fbff'], [-8.5, 2.6, 4, 9, '#f4fbff'], [-12.6, 2.6, -4.2, 9, '#f4fbff'], [-12.6, 2.6, 3.5, 9, '#f4fbff']], ...still };
  },

  guns(k, g, L) {
    const M = mats(), [w, wb] = wood(), floor = new THREE.MeshPhysicalMaterial({ map: w, bumpMap: wb, bumpScale: 0.5, color: '#ffd9b0', roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3 }), dark = plain('#8c8f7c', 0.9);
    const slat = art(64, 256, (c, W, h) => { c.fillStyle = '#c9a878'; c.fillRect(0, 0, W, h); for (let y = 0; y < h; y += 32) { c.fillStyle = 'rgba(255,245,220,0.35)'; c.fillRect(0, y + 6, W, 2); c.fillStyle = '#4a3820'; c.fillRect(0, y, W, 6); } for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(30,18,8,${rnd() * 0.15})`; c.fillRect(rnd() * W, rnd() * h, 10 + rnd() * 30, 1); } }, 0, 0.7, true);
    const spot = std('#fff', 0.5, 0, { emissive: '#ffe2b8', emissiveIntensity: 4 }), felt = std('#23301f', 1), price = (t: string) => art(200, 90, (c, W, h) => { c.fillStyle = '#f5e9c8'; c.fillRect(0, 0, W, h); c.fillStyle = '#8c1c13'; c.textAlign = 'center'; c.font = `400 56px ${BIG}`; c.fillText(t, W / 2, 66); }, 0.15);
    shell(k, L, { floor, tile: 2, wall: dark, ceil: over('#3b3a33'), band: { mat: std('#7a5f42', 0.7), y: 0.9, rail: std('#3c2e20', 0.5) }, front: 'glass', trim: std('#1d1812', 0.6), dark: 0.7, src: [-9.4, -5.2, -2.2].flatMap((u) => [-5, -3, -1, 1, 3, 5].map((v): Src => [u, v, 2.8, 1])) });
    // slatted walls: behind the counter, and a bay each side
    k.put(0, 0); k.box(-10.99, -10.93, 0.9, 2.75, -5.4, 5.4, slat, 0, 0.8); for (const s of [-1, 1]) k.box(-6.7, -2.3, 0.9, 2.75, s * 6.46 - 0.03, s * 6.46 + 0.03, slat, 0, 0.8);
    poster(k, sign('guns', 1536, 220, 'THUNDER ARMS', '', 0.7), -10.9, 2.42, 0, 0, 3.6, 0.52);
    const rows: [Held, number, number][] = [];
    for (const v of [-4.65, -3.55, -2.45, 2.45, 3.55, 4.65]) for (const [i, y] of [2.5, 2.22, 1.94, 1.66, 1.38, 1.1].entries()) rows.push([(['rifle', 'shotgun', 'rifle', 'smg', 'shotgun', 'rifle'] as Held[])[(i + Math.round(v * 2 + 20)) % 6], y, v]);
    for (const y of [1.95, 1.68, 1.41, 1.14]) for (const v of [-1.4, -0.95, -0.5, 0, 0.5, 0.95, 1.4]) rows.push([y < 1.5 && Math.abs(v) < 0.6 ? 'smg' : 'pistol', y, v]);
    for (const [n, y, v] of rows) onShow(g, n, -10.86, y, v, 0, 0, 1.1);
    for (const y of [2.5, 2.22, 1.94, 1.66, 1.38]) for (const u of [-6, -5, -4, -3]) onShow(g, 'shotgun', u, y, 6.36, -Math.PI / 2, 0, 1.08);
    for (const y of [2.5, 2.22, 1.94, 1.66, 1.38]) for (const u of [-6, -5, -4, -3]) onShow(g, 'rifle', u, y, -6.36, Math.PI / 2, 0, 1.08);
    for (const [s, t] of [[1, '$60'], [-1, '$140']] as const) { k.put(-4.5, s * 6.2); k.box(-2.05, 2.05, 0, 0.86, -0.28, 0.28, std('#4a3a28', 0.6), 0.01); k.box(-2.1, 2.1, 0.86, 0.9, -0.3, 0.3, M.walnut, 0.01, 1.4); for (let i = 0; i < 12; i++) { const x = -1.9 + i * 0.33; k.box(x, x + 0.26, 0.9, 1.02, -0.2, 0.12, std(['#7a3b1c', '#2f4a2a', '#20242a', '#8a6a20'][i % 4], 0.8), 0.005); } poster(k, price(t), -4.5, 2.72, s * 6.4, -s * Math.PI / 2, 0.5, 0.22); }
    // the glass counter, pistols and submachine guns on felt inside
    k.put(-8, 0); k.box(-0.38, 0.38, 0, 0.5, -4.55, 4.55, M.walnut, 0.01, 1.4); k.box(-0.36, 0.36, 0.5, 0.52, -4.5, 4.5, felt); for (const z of [-4.53, -2.27, 0, 2.27, 4.5]) k.box(-0.38, 0.38, 0.5, 1.0, z, z + 0.03, M.blackMetal); k.box(-0.4, 0.4, 0.99, 1.03, -4.58, 4.58, M.blackMetal, 0.005); k.box(-0.34, 0.34, 1.028, 1.034, -4.5, 4.5, M.glass); k.box(0.365, 0.375, 0.5, 1, -4.5, 4.5, M.glass); k.box(0.3, 0.34, 0.94, 0.97, -4.4, 4.4, spot);
    for (let i = 0; i < 8; i++) onShow(g, 'pistol', -7.95, 0.62, -4.1 + i * 0.5, 0, -1.1, 0.95); for (let i = 0; i < 5; i++) onShow(g, 'smg', -7.95, 0.64, 0.6 + i * 0.8, 0, -1.1, 0.9);
    k.put(-8.05, -0.9, 0, 1.03); register(k, screen('#d0a23c')); for (const [v, t] of [[-2.8, '$40'], [2.8, '$90']] as const) { k.put(-7.75, v, 0, 1.03); k.box(-0.02, 0.0, 0, 0.12, -0.14, 0.14, M.plastic); pic(k, price(t), 0.004, 0.062, 0, 0.26, 0.115); }
    // an island of boxed rounds, a vest on a stand, targets
    k.put(-4, 0); k.box(-0.85, 0.85, 0, 0.12, -0.75, 0.75, M.walnut, 0.01); k.box(-0.8, 0.8, 0.12, 0.95, -0.03, 0.03, M.walnut); for (const s of [-1, 1]) for (const y of [0.14, 0.42, 0.7]) { k.box(-0.8, 0.8, y - 0.02, y, s < 0 ? -0.7 : 0.03, s < 0 ? -0.03 : 0.7, M.walnut, 0.004); for (let i = 0; i < 7; i++) { const x = -0.76 + i * 0.22; k.box(x, x + 0.19, y, y + 0.12 + (i % 3) * 0.03, s < 0 ? -0.66 : 0.3, s < 0 ? -0.3 : 0.66, std(['#b5442a', '#33502e', '#24262b', '#c8a13a', '#3c5a80'][(i + Math.round(y * 10)) % 5], 0.75), 0.006); } }
    k.put(-1.3, 4.6, Math.PI); k.cyl(0, 0, 0, 0.04, 0.26, 0.26, M.blackMetal, 24); k.cyl(0, 0, 0.04, 1.0, 0.02, 0.02, M.blackMetal, 10); k.lathe([[0.001, 0.98], [0.13, 1], [0.15, 1.15], [0.17, 1.42], [0.13, 1.52], [0.05, 1.56], [0.05, 1.64], [0.001, 1.65]], 0, 0, 0, std('#2c2d30', 0.6), 0.72, 1.1); k.box(-0.15, 0.17, 1.0, 1.46, -0.21, 0.21, std('#3a4231', 0.95), 0.06); for (const z of [-0.13, 0, 0.13]) k.box(0.15, 0.21, 1.05, 1.2, z - 0.05, z + 0.05, std('#2f3628', 0.95), 0.015); poster(k, price('$200'), -1.5, 1.86, 4.6, Math.PI, 0.3, 0.14);
    const target: Draw = (c, W, h) => { c.fillStyle = '#e9e2cc'; c.fillRect(0, 0, W, h); c.fillStyle = '#17181a'; c.beginPath(); c.ellipse(W / 2, 150, 54, 66, 0, 0, 7); c.fill(); c.beginPath(); c.roundRect(W / 2 - 110, 205, 220, 270, 60); c.fill(); c.strokeStyle = '#e9e2cc'; c.lineWidth = 4; for (const r of [30, 62, 94]) { c.beginPath(); c.ellipse(W / 2, 320, r, r * 1.15, 0, 0, 7); c.stroke(); } c.fillStyle = '#b3261e'; for (let i = 0; i < 9; i++) { c.beginPath(); c.arc(W / 2 + (rnd() - 0.5) * 90, 320 + (rnd() - 0.5) * 110, 6, 0, 7); c.fill(); } };
    for (const u of [-8.2, -9.6]) for (const s of [-1, 1]) poster(k, art(360, 500, target, 0, 0.8), u, 1.8, s * 6.485, -s * Math.PI / 2, 0.62, 0.86);
    // track lights over the goods
    k.put(0, 0); for (const u of [-9.4, -5.2, -2.2]) { k.box(u - 0.02, u + 0.02, 3.0, 3.04, -5.6, 5.6, M.blackMetal); for (let v = -5; v <= 5; v += 2) { k.put(u, v); k.cyl(0, 0, 2.82, 3, 0.05, 0.05, M.blackMetal, 12); k.cyl(0, 0, 2.812, 2.822, 0.043, 0.043, spot, 12); } k.put(0, 0); }
    return { glow: 1.35, lamps: [[-9.4, 2.5, -3.4, 13, '#ffe0b8'], [-9.4, 2.5, 0, 11, '#ffe0b8'], [-9.4, 2.5, 3.4, 13, '#ffe0b8'], [-4.6, 2.5, 4.4, 16, '#ffe0b8'], [-4.6, 2.5, -4.4, 16, '#ffe0b8'], [-2.6, 2.5, 0, 14, '#ffe9d0']], ...still };
  },

  body(k, g, L) {
    const M = mats(), conc = std('#ffffff', 0.42, 0, { map: concrete() }), wall = plain('#c9c8c2'), stripe = std('#ff8a1e', 0.55), dark = std('#2b2f36', 0.6), yellow = std('#e8b021', 0.45, 0.2), rubber = std('#17181a', 0.92), red = std('#b3261e', 0.4, 0.3);
    shell(k, L, { floor: conc, tile: 2, wall, ceil: over('#5b5d5e'), band: { mat: std('#3d434c', 0.6), y: 1.3, rail: stripe }, front: 'glass', trim: std('#1b1d21', 0.7), src: [-3, -7, -11].flatMap((u) => [-4.4, 0, 4.4].map((v): Src => [u + 0.7, v, 3.7, 1])) });
    // strip lights on chains, girders
    for (const u of [-3, -7, -11]) { k.put(0, 0); k.box(u - 0.09, u + 0.09, 4.3, 4.6, -7, 7, std('#70767c', 0.6, 0.5)); for (const v of [-4.4, 0, 4.4]) { k.box(u + 0.6, u + 0.82, 3.72, 3.8, v - 0.75, v + 0.75, M.enamel, 0.01); k.box(u + 0.63, u + 0.79, 3.7, 3.725, v - 0.72, v + 0.72, LAMP()); for (const z of [-0.6, 0.6]) k.cyl(u + 0.71, v + z, 3.8, 4.6, 0.006, 0.006, M.blackMetal, 6); } }
    // the lift: two posts, arms, and a car up on it
    for (const v of [-4.1, -0.1]) { k.put(-9.7, v); k.box(-0.2, 0.2, 0, 3.3, -0.2, 0.2, yellow, 0.02); k.box(-0.35, 0.35, 0, 0.03, -0.35, 0.35, M.steel); k.box(-0.22, 0.22, 1.5, 2, -0.22, 0.22, dark, 0.02); const s = v < -2 ? 1 : -1; for (const x of [-1.25, 1.25]) { k.put(-9.7, v, Math.atan2(s * 0.9, x)); k.box(0.1, Math.hypot(0.9, x), 1.6, 1.7, -0.06, 0.06, yellow, 0.01); } } k.put(0, 0); k.box(-9.82, -9.58, 3.3, 3.45, -4.3, 0.1, yellow, 0.02);
    // walls of tools, tyres, paint
    for (const v of [-5.7, -3.9, -2.1, -0.3]) { k.put(-13.5, v); k.box(-0.3, 0.3, 0.12, 1.0, -0.62, 0.62, red, 0.015); k.box(-0.32, 0.32, 1.0, 1.03, -0.64, 0.64, M.blackMetal, 0.005); for (let i = 0; i < 5; i++) { const y = 0.15 + i * 0.17; k.box(0.3, 0.312, y, y + 0.155, -0.6, 0.6, red, 0.004); k.box(0.312, 0.335, y + 0.11, y + 0.135, -0.5, 0.5, M.chrome, 0.004); } for (const x of [-0.22, 0.22]) for (const z of [-0.52, 0.52]) k.rod(x, 0.06, z - 0.02, z + 0.02, 0.06, M.plastic); prop(g, 'metal_tool_chest', -13.5, v, 0, { y: 1.03 }); } k.put(-13.97, -2.6); k.box(0, 0.03, 1.4, 2.6, -4, 4, M.pegboard, 0, 1); for (let i = 0; i < 22; i++) { const z = -3.7 + i * 0.35, l = 0.18 + ((i * 7) % 5) * 0.06; k.box(0.04, 0.06, 2.35 - l, 2.35, z - 0.015, z + 0.015, i % 3 ? M.chrome : red, 0.004); k.box(0.035, 0.065, 2.35 - l - 0.05, 2.35 - l + 0.01, z - 0.035, z + 0.035, M.chrome, 0.01); }
    k.put(-9.7, -6.6, Math.PI / 2); k.box(-0.38, 0.38, 0.84, 0.92, -2.65, 2.65, M.oak, 0.01, 1.4); for (const z of [-2.5, 0, 2.5]) for (const x of [-0.3, 0.3]) k.box(x - 0.035, x + 0.035, 0, 0.84, z - 0.035, z + 0.035, M.steel); k.box(-0.34, 0.34, 0.3, 0.33, -2.6, 2.6, M.steel); for (let i = 0; i < 9; i++) { k.cyl(-0.15 + (i % 2) * 0.3, -2.2 + i * 0.5, 0.92, 1.14, 0.09, 0.09, std(['#c50f1f', '#0c57c9', '#d8a400', '#0a7a53', '#e8500c', '#f1f1ef'][i % 6], 0.35, 0.4), 18); k.cyl(-0.15 + (i % 2) * 0.3, -2.2 + i * 0.5, 1.14, 1.15, 0.085, 0.085, M.steel, 18); }
    for (let r = 0; r < 2; r++) for (let i = 0; i < 4; i++) { const tyre = new THREE.TorusGeometry(0.25, 0.1, 12, 28); k.put(-11.3 - i * 0.32, 6.1, 0, 0.36 + r * 0.82); k.add(tyre.rotateY(Math.PI / 2), rubber); k.add(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 20).rotateZ(Math.PI / 2), M.steel); } k.put(-11.8, 6.1); for (const y of [0.02, 0.84, 1.66]) for (const z of [-0.3, 0.3]) k.rod(z, y, -0.9, 0.9, 0.02, dark, 'x'); for (const x of [-0.9, 0.9]) for (const z of [-0.3, 0.3]) k.cyl(x, z, 0, 2.3, 0.02, 0.02, dark, 8);
    // swatches: every paint they mix
    poster(k, art(900, 620, (c, W, h) => { c.fillStyle = '#17191d'; c.fillRect(0, 0, W, h); c.fillStyle = '#ff8a1e'; c.font = `400 64px ${BIG}`; c.fillText('PICK A COLOUR', 46, 88); const P = ['#e9eaea', '#8d9399', '#16181b', '#7a0f18', '#c50f1f', '#e8500c', '#d8a400', '#c9d400', '#0a7a53', '#12b3c7', '#0c57c9', '#1a2a55', '#3a0f6b', '#8a2b6a', '#6b4a2f', '#c8bda6', '#5d6a3c', '#f1c9d6']; P.forEach((q, i) => { const x = 46 + (i % 6) * 138, y = 130 + Math.floor(i / 6) * 156; const G = c.createLinearGradient(x, y, x + 120, y + 130); G.addColorStop(0, q); G.addColorStop(0.45, '#ffffff55'); G.addColorStop(0.5, q); c.fillStyle = q; c.fillRect(x, y, 120, 130); c.fillStyle = G; c.fillRect(x, y, 120, 130); }); }, 0.12, 0.3), -4.6, 2.55, 6.985, -Math.PI / 2, 2.5, 1.72, M.blackMetal);
    // the counter
    k.put(-3.95, 4.6); k.box(-0.4, 0.4, 0, 0.98, -1.75, 1.75, dark, 0.01); k.box(0.4, 0.412, 0.1, 0.34, -1.75, 1.75, stripe); k.box(-0.45, 0.48, 0.98, 1.03, -1.8, 1.8, M.steel, 0.01); pic(k, sign('body', 900, 160, 'BODY & PAINT', '', 0.1), 0.415, 0.66, 0, 2.4, 0.43); k.put(-4.1, 3.9, 0, 1.03); register(k, screen('#ff8a1e')); k.put(-3.8, 5.5, 0, 1.03); k.cyl(0, 0, 0, 0.22, 0.06, 0.06, std('#c50f1f', 0.3, 0.4), 16);
    poster(k, bill('#ff8a1e', '#17191d', 'RESPRAY', 'new colour, new start|no questions'), -0.9, 1.9, 6.985, -Math.PI / 2, 0.8, 1.1, M.blackMetal);
    // a roller door in the side wall, the bay's warning stripes and oil stains on the floor
    k.put(-4.6, -6.98, Math.PI / 2); k.box(0, 0.04, 0, 3.3, -1.9, 1.9, art(64, 256, (c, W, h) => { for (let y = 0; y < h; y += 32) { const G = c.createLinearGradient(0, y, 0, y + 32); G.addColorStop(0, '#6a6f74'); G.addColorStop(0.3, '#c3c7c9'); G.addColorStop(0.8, '#a5aaad'); G.addColorStop(1, '#5c6165'); c.fillStyle = G; c.fillRect(0, y, W, 32); } }, 0, 0.45, true), 0, 1); for (const z of [-2, 2]) k.box(0, 0.12, 0, 3.4, z - 0.1, z + 0.1, yellow); k.box(0, 0.3, 3.3, 3.7, -2.1, 2.1, dark);
    const hazard = art(512, 64, (c, W, h) => { c.fillStyle = '#e8b021'; c.fillRect(0, 0, W, h); c.fillStyle = '#17181a'; for (let x = -64; x < W; x += 64) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + 32, h); c.lineTo(x + 64, 0); c.lineTo(x + 32, 0); c.fill(); } }, 0, 0.6, true); for (const v of [-4.75, 0.55]) { const s = new THREE.PlaneGeometry(5.6, 0.16).rotateX(-Math.PI / 2).translate(-9.7, 0.014, v); k.put(0, 0); const uv = s.getAttribute('uv'); for (let i = 0; i < 4; i++) uv.setX(i, uv.getX(i) * 4); k.add(s, hazard); }
    const oil = (() => { const [c, q] = can(128, 128); for (let i = 0; i < 26; i++) { const a = rnd() * 6.28, d = rnd() * 34, x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d, R = 8 + rnd() * 20, G = q.createRadialGradient(x, y, 0, x, y, R); G.addColorStop(0, 'rgba(14,11,8,0.3)'); G.addColorStop(1, 'rgba(14,11,8,0)'); q.fillStyle = G; q.fillRect(0, 0, 128, 128); } return new THREE.MeshStandardMaterial({ map: tex(c, true, false), transparent: true, roughness: 0.25, depthWrite: false }); })();
    for (const [u, v, r] of [[-9.4, -2.3, 1.3], [-5.6, -3.6, 0.7], [-3.4, -1.4, 0.9], [-7, 2.6, 0.5]]) { k.put(0, 0); k.add(new THREE.PlaneGeometry(r * 2, r * 1.7).rotateX(-Math.PI / 2).rotateY(u).translate(u, 0.01, v), oil); }
    void loadRealCars(['selva']).then((m) => { // on the lift
      const car = m.get('selva'); if (!car) return; const h = new THREE.Group(); h.scale.setScalar(0.1); h.position.set(-9.7, 1.7, -2.1); h.rotation.y = 0;
      for (const q of car.near) { const mat = q.name.startsWith('paint') ? Object.assign((q.mat as THREE.MeshStandardMaterial).clone(), { color: new THREE.Color('#e8500c') }) : q.mat; h.add(new THREE.Mesh(q.geo, mat)); }
      g.add(h);
    });
    prop(g, 'cardboard_box_01', -12.6, 3.9, 0.4); prop(g, 'steel_frame_shelves_01', -13.4, 3.2, 0, { s: 0.1 });
    return { glow: 1.3, lamps: [[-3, 3.4, 3, 20, '#fff8ea'], [-3, 3.4, -3.5, 18, '#fff8ea'], [-7, 3.4, 1.6, 20, '#fff8ea'], [-7, 3.4, -4.6, 18, '#fff8ea'], [-12, 3.4, 3.5, 18, '#fff8ea'], [-12.2, 3.4, -3, 18, '#fff8ea']], ...still };
  },

  bank(k, g, L) {
    const M = mats(), floor = marble([226, 219, 205], 0.9), stone = marble([205, 198, 184], 0.6, false), green = marble([40, 74, 62], 0.9, false), brass = std('#c9a04a', 0.25, 1), cream = plain('#ece4d3'), steel = std('#a9afb4', 0.28, 0.95), scr = screen('#5fd39a');
    shell(k, L, { floor, tile: 1.6, wall: cream, ceil: over('#b5ad9b'), band: { mat: green, y: 1.2, rail: brass }, front: 'glass', trim: green, lights: [3, 3, 1.5, 1.5] });
    k.put(0, 0); for (const u of [-5.33, -10.66]) k.box(u - 0.14, u + 0.14, 4.0, 4.3, -8, 8, cream, 0.01); for (const v of [-2.66, 2.66]) k.box(-16, 0, 4.0, 4.3, v - 0.14, v + 0.14, cream, 0.01);
    // columns
    for (const v of [-4.5, 4.5]) { k.put(-5, v); k.box(-0.42, 0.42, 0, 0.16, -0.42, 0.42, green, 0.01); k.lathe([[0.36, 0.16], [0.37, 0.22], [0.31, 0.28], [0.3, 0.34], [0.27, 3.6], [0.28, 3.66], [0.35, 3.74], [0.36, 3.84]], 0, 0, 0, stone, 1, 1, 36); k.box(-0.42, 0.42, 3.84, 4.0, -0.42, 0.42, stone, 0.01); k.lathe([[0.31, 0.3], [0.325, 0.32], [0.31, 0.34]], 0, 0, 0, brass); }
    // the tellers: a long counter, brass and glass over it, a lamp at each window
    k.put(0, 0); k.box(-9.25, -8.5, 0, 1.02, -8, 2.45, M.walnut, 0.01, 1.4); k.box(-8.5, -8.47, 0.12, 0.9, -7.8, 2.35, green); k.box(-9.3, -8.36, 1.02, 1.08, -8, 2.5, stone, 0.015); k.box(-8.9, -8.86, 2.2, 2.32, -8, 2.5, brass, 0.01);
    for (const v of [-7.95, -6.7, -5.4 + 1.3, -2.6 + 1.5, 0.6 + 1.85]) k.box(-8.92, -8.84, 1.08, 2.25, v - 0.04, v + 0.04, brass, 0.01);
    for (const [a, b] of [[-6.7, -4.1], [-4.1, -1.1], [-1.1, 2.45]]) k.box(-8.885, -8.875, 1.32, 2.2, a + 0.05, b - 0.05, M.glass);
    for (const [v, n] of [[-5.4, 1], [-2.6, 2], [0.6, 3]]) { k.put(-9.0, v + 0.75, Math.PI, 1.08); monitor(k, scr); poster(k, art(120, 120, (c, w) => { c.fillStyle = '#0a3326'; c.fillRect(0, 0, w, w); c.fillStyle = '#d9b65c'; c.textAlign = 'center'; c.font = `400 86px ${HEAD}`; c.fillText(String(n), w / 2, 92); }, 0.4), -8.82, 2.5, v, 0, 0.3, 0.3); k.put(-8.6, v - 0.6, 0, 1.08); k.cyl(0, 0, 0, 0.015, 0.07, 0.07, brass, 18); k.cyl(0, 0, 0.015, 0.3, 0.008, 0.008, brass, 8); k.lathe([[0.02, 0.36], [0.09, 0.33], [0.1, 0.28]], 0, 0, 0, std('#1f6b4c', 0.3, 0, { emissive: '#2f9a6c', emissiveIntensity: 0.5, side: THREE.DoubleSide }), 1, 1.5); }
    poster(k, sign('bank', 1800, 240, 'THUNDER BANK', '', 0.5), -15.98, 3.15, -2.6, 0, 6, 0.8, brass);
    poster(k, art(700, 260, (c, w, h) => { c.fillStyle = '#0a1a14'; c.fillRect(0, 0, w, h); c.fillStyle = '#5fd39a'; c.font = `600 34px ${TEXT}`; [['SAVINGS', '2.10%'], ['HOME LOAN', '5.85%'], ['CAR LOAN', '6.40%'], ['GETAWAY CAR', 'ASK US']].forEach(([a, b], i) => { c.textAlign = 'left'; c.fillText(a, 34, 56 + i * 56); c.textAlign = 'right'; c.fillText(b, w - 34, 56 + i * 56); }); }, 0.7), -15.98, 1.95, -2.6, 0, 1.9, 0.7, M.blackMetal);
    // ropes for the queue, a writing table, seats
    const post = (u: number, v: number) => { k.put(u, v); k.cyl(0, 0, 0, 0.03, 0.17, 0.16, brass, 22); k.cyl(0, 0, 0.03, 0.95, 0.022, 0.022, brass, 12); k.lathe([[0.001, 1.02], [0.035, 0.99], [0.03, 0.95]], 0, 0, 0, brass); };
    const rope = std('#8c1c2a', 0.8); for (const [a, b] of [[-5.2, -3.2], [-3.2, -1.2]]) { post(-6.95, a); post(-6.95, b); const c = new THREE.CatmullRomCurve3([0, 0.25, 0.5, 0.75, 1].map((t) => new THREE.Vector3(-6.95, 0.9 - Math.sin(t * Math.PI) * 0.24, a + (b - a) * t))); k.put(0, 0); k.add(new THREE.TubeGeometry(c, 20, 0.022, 8), rope); }
    k.put(-2.6, -6.7); k.box(-0.8, 0.8, 0.98, 1.04, -0.45, 0.45, green, 0.01); for (const x of [-0.6, 0.6]) k.cyl(x, 0, 0, 0.98, 0.05, 0.05, brass, 14); prop(g, 'modern_arm_chair_01', -2.2, 7, -Math.PI / 2); prop(g, 'potted_plant_02', -0.9, 7.2); prop(g, 'potted_plant_02', -0.9, -7.2); prop(g, 'wall_clock', -8.88, -7.3, 0, { y: 2.6 });
    // the vault: a thick wall with a round door, boxes and cash inside
    k.put(0, 0); k.box(-11.5, -10.95, 0, 4.3, 3.4, 4.62, stone, 0, 1.6); k.box(-11.5, -10.95, 0, 4.3, 6.78, 8, stone, 0, 1.6); k.box(-11.5, -10.95, 2.42, 4.3, 4.6, 6.8, stone, 0, 1.6); k.box(-16, -11.4, 0, 4.3, 3.4, 3.62, stone, 0, 1.6);
    const ring = new THREE.RingGeometry(1.08, 1.7, 56).rotateY(Math.PI / 2).translate(-10.93, 1.22, 5.7); k.add(ring, steel); k.box(-11.5, -10.94, 0, 0.14, 4.6, 6.8, steel);
    const boxes = art(512, 512, (c, w) => { c.translate(w, 0); c.scale(-1, 1); /* (these walls show it from behind) */ c.fillStyle = '#6d747a'; c.fillRect(0, 0, w, w); for (let y = 0; y < 8; y++) for (let x = 0; x < 5; x++) { const X = x * 102.4, Y = y * 64, G = c.createLinearGradient(X, Y, X + 100, Y + 60); G.addColorStop(0, '#c9a65a'); G.addColorStop(0.5, '#e6cf92'); G.addColorStop(1, '#a98644'); c.fillStyle = G; c.fillRect(X + 4, Y + 4, 94, 56); c.fillStyle = '#4a3a1c'; c.beginPath(); c.arc(X + 24, Y + 32, 6, 0, 7); c.arc(X + 42, Y + 32, 6, 0, 7); c.fill(); c.font = `600 18px ${TEXT}`; c.fillText(String(101 + y * 5 + x), X + 56, Y + 38); } }, 0, 0.35, true); boxes.metalness = 0.6;
    k.box(-15.99, -15.96, 0.0, 2.9, 3.62, 8, boxes, 0, 1.3); k.box(-15.9, -11.5, 0, 2.9, 7.95, 7.99, boxes, 0, 1.3); k.box(-15.9, -11.5, 2.95, 3.0, 3.6, 8, steel); k.box(-14.2, -13.2, 2.9, 2.95, 5.4, 6.2, LAMP());
    k.put(-15.5, 5.85); k.box(-0.4, 0.4, 0.8, 0.86, -2.15, 2.15, steel, 0.01); for (const x of [-0.34, 0.34]) for (const z of [-2.05, 0, 2.05]) k.box(x - 0.03, x + 0.03, 0, 0.8, z - 0.03, z + 0.03, steel); k.box(-0.36, 0.36, 0.35, 0.38, -2.1, 2.1, steel); k.put(-13, 7.55); k.box(-0.38, 0.38, 0.8, 0.86, -0.35, 0.35, steel, 0.01); for (const x of [-0.32, 0.32]) for (const z of [-0.3, 0.3]) k.box(x - 0.03, x + 0.03, 0, 0.8, z - 0.03, z + 0.03, steel);
    // stacks of notes: gone once taken
    const note = art(128, 64, (c, w, h) => { c.fillStyle = '#9db58c'; c.fillRect(0, 0, w, h); c.strokeStyle = '#4c6b45'; c.lineWidth = 3; c.strokeRect(5, 5, w - 10, h - 10); c.fillStyle = '#4c6b45'; c.beginPath(); c.arc(w / 2, h / 2, 17, 0, 7); c.fill(); c.fillStyle = '#e9e1c4'; c.fillRect(w * 0.36, 0, w * 0.28, h); }, 0, 0.85), edge = std('#c4cbb0', 0.95), stacks: THREE.Group[] = [];
    [[-15.5, 4.4], [-15.5, 5.5], [-15.5, 6.6], [-13, 7.55]].forEach(([u, v]) => { const q = new Kit(); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { const n = 3 + ((i * 5 + j * 3) % 5); for (let y = 0; y < n; y++) { const x = (j - 1) * 0.19 + (rnd() - 0.5) * 0.015, z = (i - 1.5) * 0.2 + (rnd() - 0.5) * 0.015, Y = 0.86 + y * 0.022; q.put(u + x, v + z, (rnd() - 0.5) * 0.12); q.box(-0.08, 0.08, Y, Y + 0.02, -0.035 - 0.05, 0.085, edge); if (y === n - 1) flat(q, note, 0, Y + 0.0205, 0, 0.16, 0.17); } } const o = new THREE.Group(); o.add(...q.meshes()); g.add(o); stacks.push(o); });
    // its door: a steel drum with a wheel, swinging out on its left
    const dq = new Kit(); dq.put(0, 0); dq.add(new THREE.CylinderGeometry(1.1, 1.16, 0.4, 56).rotateZ(Math.PI / 2).translate(0, 0, 1.1), steel); dq.add(new THREE.CylinderGeometry(0.86, 0.86, 0.06, 48).rotateZ(Math.PI / 2).translate(0.22, 0, 1.1), M.nickel); dq.add(new THREE.TorusGeometry(0.34, 0.028, 10, 36).rotateY(Math.PI / 2).translate(0.42, 0, 1.1), M.chrome); dq.add(new THREE.CylinderGeometry(0.07, 0.09, 0.2, 20).rotateZ(Math.PI / 2).translate(0.34, 0, 1.1), M.chrome); for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; dq.add(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 8).translate(0, 0.17, 0).rotateX(a).translate(0.42, 0, 1.1), M.chrome); } for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; dq.add(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12).rotateZ(Math.PI / 2).translate(0.22, Math.sin(a) * 0.98, 1.1 + Math.cos(a) * 0.98), brass); }
    const door = new THREE.Group(); door.add(...dq.meshes()); door.position.set(-11.0, 1.22, 4.6); g.add(door); let open = 0;
    return { glow: 1, lamps: [[-3, 3.6, 3, 18, '#fff0d8'], [-3, 3.6, -3.5, 18, '#fff0d8'], [-7.6, 3.6, -4, 18, '#fff0d8'], [-8.6, 3.6, 4.5, 17, '#fff0d8'], [-12.5, 3.6, -3.5, 18, '#fff0d8'], [-13.7, 2.5, 5.9, 8, '#f2f6ff']],
      tick(c, s, _t, dt) { open += ((vaultOpen(c, s) ? 1 : 0) - open) * Math.min(1, dt * 1.6); door.rotation.y = open * 1.75; stacks.forEach((o, i) => { o.visible = c.t - (s.took?.[`cash:${i}`] ?? -1e9) > AGAIN; }); } };
  },

  jewel(k, g, L) {
    const M = mats(), floor = marble([112, 104, 110], 1.1, true, true), wall = panels('#57404f', '#d9ad55', '#ffd9a0', false, 0.75), gold = std('#e0b552', 0.16, 1), silver = std('#dfe3e8', 0.12, 1), lacquer = new THREE.MeshPhysicalMaterial({ color: '#241f28', roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 }), velvet = std('#2b1030', 1), bust = std('#e8e2d6', 0.9), strip = std('#fff', 0.5, 0, { emissive: '#fff2d6', emissiveIntensity: 4 });
    const gems = ['#e8f6ff', '#c8102e', '#0f52ba', '#0c9a5b', '#f0c419'].map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.02, metalness: 0.1, clearcoat: 1, envMapIntensity: 2.6, flatShading: true }));
    shell(k, L, { floor, tile: 1.8, wall, wide: 3.1, ceil: over('#3a313b'), front: 'glass', trim: gold, dark: 0.75, src: [[-5, 0, 2.5, 2.4], [-2, -3.6, 3.05, 1], [-2, 3.6, 3.05, 1], [-7.4, -3.6, 3.05, 1], [-7.4, 3.6, 3.05, 1], [-2, 0, 3.05, 1], [-7.4, 0, 3.05, 1]] });
    k.put(0, 0); for (const [x0, x1, z0, z1] of [[-9.98, -9.9, -5.98, 5.98], [-9.98, -0.1, -5.98, -5.9], [-9.98, -0.1, 5.9, 5.98]]) k.box(x0, x1, 3.0, 3.03, z0, z1, strip);
    const D: { whole: THREE.Group; broken: THREE.Group }[] = [];
    /** A case at u, v facing a: `w` long, 80 cm deep. */
    const showcase = (u: number, v: number, a: number, w: number, d: number) => {
      k.put(u, v, a); k.box(-d / 2, d / 2, 0.06, 0.62, -w / 2, w / 2, lacquer, 0.008); k.box(-d / 2 + 0.05, d / 2 - 0.05, 0, 0.06, -w / 2 + 0.05, w / 2 - 0.05, gold); k.box(-d / 2 + 0.02, d / 2 - 0.02, 0.62, 0.64, -w / 2 + 0.02, w / 2 - 0.02, velvet);
      for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(x * (d / 2 - 0.012) - 0.012, x * (d / 2 - 0.012) + 0.012, 0.62, 1.06, z * (w / 2 - 0.012) - 0.012, z * (w / 2 - 0.012) + 0.012, gold);
      for (const x of [-1, 1]) k.box(x * (d / 2 - 0.012) - 0.012, x * (d / 2 - 0.012) + 0.012, 1.04, 1.065, -w / 2, w / 2, gold); for (const z of [-1, 1]) k.box(-d / 2, d / 2, 1.04, 1.065, z * (w / 2 - 0.012) - 0.012, z * (w / 2 - 0.012) + 0.012, gold); k.box(-d / 2 + 0.03, -d / 2 + 0.05, 1.015, 1.035, -w / 2 + 0.05, w / 2 - 0.05, strip);
      const q = new Kit(), b = new Kit(); q.put(u, v, a); b.put(u, v, a);
      q.box(d / 2 - 0.01, d / 2 - 0.004, 0.64, 1.04, -w / 2 + 0.02, w / 2 - 0.02, M.glass); q.box(-d / 2 + 0.02, d / 2 - 0.02, 1.052, 1.058, -w / 2 + 0.02, w / 2 - 0.02, M.glass);
      const n = Math.floor(w / 0.34);
      for (let i = 0; i < n; i++) {
        const z = -w / 2 + (w * (i + 0.5)) / n, m = i % 2 ? gold : silver, gem = gems[(i + Math.round(u * 3)) % 5 < 0 ? 0 : (i + Math.abs(Math.round(u * 3))) % 5];
        if (i % 3 === 0) { // a necklace on a bust
          q.lathe([[0.001, 0.64], [0.1, 0.64], [0.105, 0.7], [0.075, 0.82], [0.035, 0.87], [0.032, 0.93], [0.001, 0.935]], -0.06, 0, z, bust, 0.7, 1);
          const t = new THREE.TorusGeometry(0.078, 0.005, 6, 40); t.rotateX(-1.05).rotateY(Math.PI / 2); q.add(t.translate(-0.015, 0.815, z), m); for (let j = -3; j <= 3; j++) q.add(new THREE.IcosahedronGeometry(j ? 0.008 : 0.017, 0).translate(0.045 - Math.abs(j) * 0.008, 0.775 + j * j * 0.004, z + j * 0.018), j ? gems[0] : gem);
        } else if (i % 3 === 1) { // rings in a tray
          q.box(-0.12, 0.16, 0.64, 0.67, z - 0.13, z + 0.13, bust, 0.01); for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) { const X = -0.06 + x * 0.08, Z = z - 0.08 + y * 0.08; q.add(new THREE.TorusGeometry(0.014, 0.0035, 6, 18).rotateY(0.5).translate(X, 0.684, Z), (x + y) % 2 ? gold : silver); q.add(new THREE.OctahedronGeometry(0.0085).translate(X, 0.704, Z), gems[(x + y * 2 + i) % 5]); }
        } else { // a watch on its cushion
          q.box(-0.05, 0.07, 0.64, 0.72, z - 0.06, z + 0.06, velvet, 0.03); q.add(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 24).rotateZ(-0.6).translate(0.045, 0.725, z), m); q.add(new THREE.CylinderGeometry(0.021, 0.021, 0.013, 24).rotateZ(-0.6).translate(0.0465, 0.727, z), std('#0d1a2e', 0.15)); q.box(-0.05, 0.1, 0.715, 0.722, z - 0.012, z + 0.012, m, 0.003);
        }
      }
      for (let i = 0; i < 46; i++) { const t = new THREE.CircleGeometry(0.015 + rnd() * 0.04, 3), out = rnd() < 0.45; b.add(t.rotateX(-Math.PI / 2 + (rnd() - 0.5) * 0.5).rotateY(rnd() * 6).translate(out ? d / 2 + rnd() * 0.4 : -d / 2 + 0.05 + rnd() * (d - 0.1), out ? 0.012 : 0.652, (rnd() - 0.5) * (w - 0.1)), M.shelfGlass); }
      const whole = new THREE.Group(), broken = new THREE.Group(); whole.add(...q.meshes()); broken.add(...b.meshes()); broken.visible = false; g.add(whole, broken); D.push({ whole, broken });
    };
    showcase(-5, -2.3, 0, 2.4, 1); showcase(-5, 2.3, 0, 2.4, 1); showcase(-6.5, 5.55, -Math.PI / 2, 2.8, 0.85); showcase(-3.6, 5.55, -Math.PI / 2, 2.8, 0.85); showcase(-6.5, -5.55, Math.PI / 2, 2.8, 0.85); showcase(-3.6, -5.55, Math.PI / 2, 2.8, 0.85);
    k.put(-8.1, 0); k.box(-0.36, 0.36, 0, 0.98, -2.55, 2.55, lacquer, 0.01); k.box(0.36, 0.366, 0.46, 0.5, -2.5, 2.5, gold); k.box(-0.4, 0.4, 0.98, 1.02, -2.6, 2.6, marble([235, 230, 222], 0.8, false), 0.01); k.put(-8.15, 1, 0, 1.02); register(k, screen('#e3c27a')); k.put(-7.95, -1, 0, 1.02); k.box(-0.18, 0.18, 0, 0.02, -0.24, 0.24, velvet, 0.008);
    // the name in gold on the back wall, lit niches either side, a chandelier
    k.put(-9.98, 0); k.box(0, 0.05, 0.1, 3.1, -3, 3, lacquer, 0.005); poster(k, art(1536, 320, (c, w, h) => { c.fillStyle = '#121116'; c.fillRect(0, 0, w, h); const G = c.createLinearGradient(0, 60, 0, 240); G.addColorStop(0, '#fbe7b2'); G.addColorStop(0.5, '#d8a94a'); G.addColorStop(1, '#f7dd9b'); c.fillStyle = G; c.textAlign = 'center'; c.font = `400 150px ${HEAD}`; c.fillText('Thunder Jewels', w / 2, 190); c.fillRect(w / 2 - 260, 236, 520, 4); c.font = `500 44px ${TEXT}`; c.fillText('F I N E   T H I N G S', w / 2, 290); }, 0.5, 0.3), -9.92, 2.1, 0, 0, 4.6, 0.96);
    for (const v of [-4.5, 4.5]) { k.put(-9.97, v); k.box(0, 0.16, 0.9, 2.5, -0.72, 0.72, lacquer, 0.01); k.box(0.16, 0.165, 1, 2.4, -0.62, 0.62, velvet); k.box(0.12, 0.2, 2.36, 2.4, -0.6, 0.6, strip); for (const [y, n] of [[1.3, 3], [1.85, 3]]) { k.box(0.16, 0.36, y - 0.015, y, -0.6, 0.6, M.shelfGlass); for (let i = 0; i < n; i++) { k.put(-9.7, v - 0.38 + i * 0.38); k.lathe([[0.001, y], [0.07, y], [0.075, y + 0.05], [0.05, y + 0.15], [0.022, y + 0.2], [0.001, y + 0.2]], 0, 0, 0, bust, 0.7, 1); k.add(new THREE.TorusGeometry(0.055, 0.006, 6, 30).rotateX(-1.05).rotateY(Math.PI / 2).translate(0.02, y + 0.145, 0), i % 2 ? gold : silver); k.put(-9.97, v); } } }
    k.put(-5, 0); k.cyl(0, 0, 2.75, 3.1, 0.012, 0.012, gold, 8); for (const [r, y, n] of [[0.62, 2.6, 30], [0.42, 2.42, 22], [0.22, 2.26, 12]]) { k.add(new THREE.TorusGeometry(r, 0.014, 8, 60).rotateX(Math.PI / 2).translate(0, y, 0), gold); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; k.add(new THREE.OctahedronGeometry(0.026).scale(0.7, 1.6, 0.7).translate(Math.cos(a) * r, y - 0.06, Math.sin(a) * r), gems[0]); } } k.add(new THREE.SphereGeometry(0.1, 18, 12).translate(0, 2.5, 0), strip);
    k.put(0, 0); for (const [u, v] of [[-2, -3.6], [-2, 3.6], [-7.4, -3.6], [-7.4, 3.6], [-2, 0], [-7.4, 0]]) { k.put(u, v); k.cyl(0, 0, 3.07, 3.1, 0.09, 0.09, gold, 20); k.cyl(0, 0, 3.062, 3.07, 0.07, 0.07, strip, 20); }
    return { glow: 1.25, lamps: [[-5, 2.2, 0, 16, '#ffe9c4'], [-5, 2.6, 4.3, 17, '#ffe9c4'], [-5, 2.6, -4.3, 17, '#ffe9c4'], [-8.7, 2.6, 0, 14, '#ffe9c4'], [-1.8, 2.6, 0, 13, '#ffe9c4']],
      tick(c, s) { D.forEach((q, i) => { const gone = c.t - (s.took?.[`case:${i}`] ?? -1e9) < AGAIN; q.whole.visible = !gone; q.broken.visible = gone; }); } };
  },

  food(k, _g, L) {
    const M = mats(), red = new THREE.MeshPhysicalMaterial({ color: '#b3201d', roughness: 0.32, clearcoat: 0.5, clearcoatRoughness: 0.2 }), cream = plain('#f3e9d2'), tileM = std('#ffffff', 0.25, 0, { map: M.subway.map }), neon = (c: string) => std(c, 0.4, 0, { emissive: c, emissiveIntensity: 2.4 }), bun = std('#c98a45', 0.6), patty = std('#4a2a1a', 0.85), leaf = std('#6fa23c', 0.7), cheese = std('#f2b32c', 0.5);
    shell(k, L, { floor: vinyl('#f1ece0', '#b3201d', 0.2), tile: 0.9, wall: cream, ceil: tiles(), band: { mat: std('#b3201d', 0.4), y: 1.0, rail: M.chrome }, front: 'glass', trim: std('#3b1412', 0.5), lights: [3, 3, 1.15, 0.3] });
    // the counter: steel and red panels, trays, a till, the burger case
    k.put(-8, 0); k.box(-0.36, 0.3, 0, 0.98, -5.15, 5.15, red, 0.02); for (let z = -5; z <= 5; z += 0.5) k.box(0.3, 0.315, 0.08, 0.94, z - 0.012, z + 0.012, M.chrome); k.box(-0.42, 0.42, 0.98, 1.03, -5.2, 5.2, M.steel, 0.012); k.box(0.42, 0.43, 0.985, 1.025, -5.2, 5.2, M.chrome);
    for (const v of [-2.5, 1.5]) { k.put(-8.1, v, 0, 1.03); register(k, screen('#ffcf40')); }
    const burger = (q: Kit) => { q.lathe([[0.001, 0.012], [0.052, 0.012], [0.056, 0.022], [0.052, 0.034], [0.001, 0.034]], 0, 0, 0, bun); q.cyl(0, 0, 0.034, 0.05, 0.058, 0.058, patty, 20); q.cyl(0, 0, 0.05, 0.054, 0.062, 0.06, cheese, 8); q.cyl(0, 0, 0.054, 0.062, 0.062, 0.06, leaf, 11); q.lathe([[0.056, 0.062], [0.058, 0.072], [0.046, 0.094], [0.022, 0.106], [0.001, 0.108]], 0, 0, 0, bun); };
    const fries = (q: Kit) => { q.box(-0.03, 0.03, 0, 0.09, -0.045, 0.045, std('#c8322e', 0.6), 0.004); for (let i = 0; i < 16; i++) q.box(-0.022 + (i % 4) * 0.013, -0.015 + (i % 4) * 0.013, 0.05, 0.12 + ((i * 7) % 5) * 0.008, -0.038 + Math.floor(i / 4) * 0.021, -0.03 + Math.floor(i / 4) * 0.021, std('#f0c04a', 0.7)); };
    const cup = (q: Kit, c: string) => { q.cyl(0, 0, 0, 0.16, 0.032, 0.043, std(c, 0.5), 18); q.cyl(0, 0, 0.16, 0.168, 0.046, 0.044, M.enamel, 18); q.cyl(0.01, 0, 0.16, 0.25, 0.004, 0.004, std('#ff4d4d', 0.5), 6); };
    const tray = (u: number, v: number, y: number, a = 0) => { k.put(u, v, a, y); k.box(-0.16, 0.16, 0, 0.015, -0.23, 0.23, std('#5c3a24', 0.6), 0.006); k.box(-0.14, 0.14, 0.015, 0.017, -0.2, 0.2, M.sheet); const at = (x: number, z: number) => k.put(u + Math.cos(a) * x - Math.sin(a) * z, v + Math.sin(a) * x + Math.cos(a) * z, a, y + 0.015); at(0.02, -0.08); burger(k); at(-0.05, 0.06); fries(k); at(0.06, 0.14); cup(k, '#f6f2e8'); };
    tray(-7.8, -0.7, 1.03); tray(-7.8, 3.2, 1.03); tray(-7.8, -4.2, 1.03, 0.2);
    k.put(-8.1, 4.5, 0, 1.03); k.box(-0.25, 0.25, 0, 0.04, -0.45, 0.45, M.steel); k.box(-0.25, 0.25, 0.5, 0.54, -0.45, 0.45, M.steel); k.box(0.24, 0.25, 0.04, 0.5, -0.45, 0.45, M.glass); k.box(-0.2, 0.2, 0.48, 0.5, -0.4, 0.4, neon('#ff9a3c')); for (let i = 0; i < 6; i++) { k.put(-8.2 + (i % 2) * 0.2, 4.2 + Math.floor(i / 2) * 0.28, 0, 1.07); burger(k); }
    // the menu boards over it
    const dish = (c: CanvasRenderingContext2D, x: number, y: number, s: number) => { c.fillStyle = '#d99a4e'; c.beginPath(); c.ellipse(x, y, 62 * s, 40 * s, 0, Math.PI, 0); c.fill(); c.fillStyle = '#7fb53f'; c.beginPath(); for (let i = 0; i <= 12; i++) c.lineTo(x - 68 * s + i * 11.4 * s, y + (i % 2 ? 11 : 3) * s); c.lineTo(x + 68 * s, y - 2 * s); c.lineTo(x - 68 * s, y - 2 * s); c.fill(); c.fillStyle = '#f2b32c'; c.fillRect(x - 64 * s, y + 8 * s, 128 * s, 7 * s); c.fillStyle = '#4a2a1a'; c.beginPath(); c.roundRect(x - 65 * s, y + 14 * s, 130 * s, 18 * s, 8 * s); c.fill(); c.fillStyle = '#d99a4e'; c.beginPath(); c.roundRect(x - 62 * s, y + 34 * s, 124 * s, 20 * s, 9 * s); c.fill(); c.fillStyle = '#f6e2b8'; for (const [a, b] of [[-30, -22], [-8, -30], [16, -26], [34, -16], [4, -14]]) { c.beginPath(); c.ellipse(x + a * s, y + b * s, 4 * s, 2.4 * s, 0.5, 0, 7); c.fill(); } };
    const menu = (title: string, rows: [string, string][]) => art(760, 480, (c, w, h) => { c.fillStyle = '#1c1210'; c.fillRect(0, 0, w, h); c.fillStyle = '#b3201d'; c.fillRect(0, 0, w, 84); c.fillStyle = '#ffcf40'; c.font = `400 52px ${BIG}`; c.fillText(title, 30, 62); dish(c, 600, 210, 1.7); c.font = `600 36px ${TEXT}`; rows.forEach(([a, b], i) => { c.fillStyle = '#fff4dc'; c.fillText(a, 34, 142 + i * 62); c.fillStyle = '#ffcf40'; c.fillText(b, 370, 142 + i * 62); }); }, 0.9, 0.4);
    [menu('BURGERS', [['Thunder Burger', '$12'], ['Double Bolt', '$15'], ['Storm Chicken', '$12'], ['Garden Clap', '$11'], ['Lightning Hot', '$13']]), menu('SIDES', [['Fries', '$4'], ['Onion rings', '$5'], ['Corn', '$4'], ['Slaw', '$3'], ['Nuggets', '$6']]), menu('SHAKES', [['Vanilla', '$5'], ['Chocolate', '$5'], ['Strawberry', '$5'], ['Banana', '$5'], ['Soda', '$3']])].forEach((m, i) => { poster(k, m, -8.6, 2.45, 2.9 - i * 2.9, 0, 2.5, 1.0, M.blackMetal); k.put(-8.62, 2.9 - i * 2.9); for (const z of [-1, 1]) k.cyl(0, z, 2.95, 3.1, 0.01, 0.01, M.blackMetal, 6); });
    // the kitchen: tiled wall, hood, grill, fryer, fridge, shelves
    k.put(0, 0); k.box(-11.99, -11.95, 0, 3.1, -7.5, 7.5, tileM, 0, 1.2); k.box(-11.95, -11.2, 0, 0.9, -5, 5, M.steel, 0.01); k.box(-11.95, -11.15, 0.9, 0.94, -5, 5, M.chrome, 0.005); k.box(-11.9, -11.25, 0.94, 0.97, -2.6, -0.2, M.blackMetal, 0.01); for (let i = 0; i < 8; i++) { k.put(-11.7 + (i % 2) * 0.28, -2.4 + Math.floor(i / 2) * 0.55, 0, 0.97); k.cyl(0, 0, 0, 0.015, 0.07, 0.07, patty, 18); }
    k.put(0, 0); k.box(-11.95, -11, 2.0, 2.5, -3, 3, M.steel, 0.02); for (const z of [0.8, 1.7]) { k.box(-11.8, -11.3, 0.94, 1.0, z - 0.3, z + 0.3, M.blackMetal); k.rod(z, 1.08, -11.3, -10.95, 0.012, M.chrome, 'x'); } k.box(-11.95, -11.1, 0, 2.05, 5.4, 6.9, M.steel, 0.02); k.box(-11.08, -11.06, 0.5, 1.4, 5.55, 5.6, M.chrome);
    k.put(-8.75, 2.9, 0, 0); k.box(-0.25, 0.1, 0.0, 0.9, -0.5, 0.5, M.steel, 0.01); k.box(-0.25, 0.1, 0.9, 1.6, -0.45, 0.45, red, 0.03); for (let i = 0; i < 5; i++) { k.box(0.1, 0.16, 1.2, 1.3, -0.36 + i * 0.16, -0.28 + i * 0.16, M.chrome, 0.01); }
    // booths down both sides, stools and a round table in the middle
    const booth = (u: number, s: number, full: boolean) => {
      for (const x of [-0.95, 0.95]) { const q = -Math.sign(x); k.put(u + x, s * 6.55, q > 0 ? 0 : Math.PI); k.box(-0.2, 0.3, 0.1, 0.46, -0.92, 0.92, red, 0.07); k.box(-0.24, -0.1, 0.1, 1.12, -0.92, 0.92, red, 0.06); for (let z = -0.75; z <= 0.76; z += 0.25) k.box(-0.105, -0.085, 0.5, 1.06, z - 0.006, z + 0.006, std('#6f1311', 0.5)); k.box(-0.24, -0.08, 1.1, 1.135, -0.93, 0.93, M.chrome, 0.01); k.box(-0.22, 0.28, 0, 0.1, -0.9, 0.9, M.blackMetal); }
      k.put(u, s * 6.6); k.box(-0.36, 0.36, 0.73, 0.77, -0.85, 0.85, M.cabinet, 0.02); k.box(-0.365, 0.365, 0.735, 0.765, -0.856, 0.856, M.chrome, 0.015); k.cyl(0, 0, 0, 0.73, 0.04, 0.04, M.chrome, 14); k.cyl(0, 0, 0, 0.02, 0.24, 0.22, M.chrome, 24); k.put(u, s * 7.25, 0, 0.77); k.cyl(0.05, 0, 0, 0.15, 0.025, 0.022, std('#c8322e', 0.4), 14); k.cyl(-0.05, 0, 0, 0.15, 0.025, 0.022, std('#f0c419', 0.4), 14); k.box(-0.04, 0.04, 0, 0.1, 0.1, 0.16, M.chrome, 0.005);
      if (full) { tray(u + 0.13, s * 6.45, 0.77, 0.1); tray(u - 0.14, s * 6.2, 0.77, 3); }
      k.put(u, s * 6.6); k.cyl(0, 0, 2.2, 3.1, 0.006, 0.006, M.blackMetal, 6); k.lathe([[0.03, 2.2], [0.09, 2.16], [0.2, 1.98]], 0, 0, 0, std('#b3201d', 0.35, 0.2, { side: THREE.DoubleSide })); k.add(new THREE.SphereGeometry(0.055, 14, 10).translate(0, 2.03, 0), neon('#ffd9a0'));
    };
    for (const u of [-2, -4.5, -7]) for (const s of [-1, 1]) booth(u, s, u === -2 || (s < 0 && u > -6));
    k.put(-4, 0); k.cyl(0, 0, 0.73, 0.77, 0.56, 0.56, M.cabinet, 40); k.cyl(0, 0, 0.735, 0.765, 0.565, 0.565, M.chrome, 40); k.cyl(0, 0, 0, 0.73, 0.04, 0.04, M.chrome, 14); k.cyl(0, 0, 0, 0.02, 0.3, 0.28, M.chrome, 24); tray(-4.1, 0.1, 0.77, 0.6); for (let i = 0; i < 4; i++) { const a = (i / 4) * 6.283 + 0.7; k.put(-4 + Math.cos(a) * 0.95, Math.sin(a) * 0.95); k.cyl(0, 0, 0, 0.02, 0.17, 0.16, M.chrome, 20); k.cyl(0, 0, 0.02, 0.45, 0.025, 0.025, M.chrome, 10); k.cyl(0, 0, 0.45, 0.52, 0.18, 0.18, red, 24); k.cyl(0, 0, 0.46, 0.49, 0.185, 0.185, M.chrome, 24); }
    // neon on the walls
    const neonArt = (draw: Draw) => { const m = art(700, 420, (c, w, h) => { c.fillStyle = '#2a0f10'; c.fillRect(0, 0, w, h); draw(c, w, h); }, 1.5, 0.4); return m; };
    poster(k, neonArt((c, w) => { c.lineWidth = 9; c.lineJoin = 'round'; c.shadowBlur = 26; c.shadowColor = '#ff4fa0'; c.strokeStyle = '#ffd1e6'; c.textAlign = 'center'; c.font = `400 104px ${HEAD}`; c.lineWidth = 5; c.strokeText('Eat here', w / 2, 170); c.shadowColor = '#38e8ff'; c.strokeStyle = '#d6fbff'; c.beginPath(); c.moveTo(120, 230); c.lineTo(580, 230); c.stroke(); c.font = `400 74px ${HEAD}`; c.strokeText('day & night', w / 2, 330); }), -3.3, 2.1, 7.485, -Math.PI / 2, 1.75, 1.05, M.chrome);
    poster(k, neonArt((c, w, h) => { c.lineJoin = 'round'; c.lineWidth = 9; c.shadowBlur = 26; c.shadowColor = '#ffcf40'; c.strokeStyle = '#fff3c4'; c.beginPath(); for (const [a, b] of [[0.58, 0.08], [0.3, 0.55], [0.48, 0.55], [0.4, 0.92], [0.7, 0.42], [0.53, 0.42]]) c.lineTo(a * w, b * h); c.closePath(); c.stroke(); }), -3.3, 2.1, -7.485, Math.PI / 2, 1.75, 1.05, M.chrome);
    return { glow: 1.1, lamps: [[-2.5, 2.6, 0, 11, '#fff0d4'], [-4.5, 2.6, 4.6, 10, '#fff0d4'], [-4.5, 2.6, -4.6, 10, '#fff0d4'], [-6.6, 2.6, 0, 9, '#fff0d4'], [-10, 2.6, 2.6, 9, '#fff4e2'], [-10, 2.6, -2.6, 9, '#fff4e2']], ...still };
  },

  clothes(k, g, L) {
    const M = mats(), [w, wb] = wood(), floor = new THREE.MeshPhysicalMaterial({ map: w, bumpMap: wb, bumpScale: 0.35, color: '#f0dcc0', roughness: 0.45, clearcoat: 0.4, clearcoatRoughness: 0.25 }), white = plain('#f4f1ea'), pink = plain('#d8487e', 0.8), black = M.blackMetal;
    const CL = ['#1f2a44', '#b8443c', '#e9e4d6', '#3d5a45', '#d9a441', '#5a3b5d', '#7d9bb0', '#191919', '#c98b73', '#f0f0ee'].map((c) => std(c, 0.95, 0, { side: THREE.DoubleSide }));
    shell(k, L, { floor, tile: 2, wall: white, ceil: over('#b9b5ab'), front: 'glass', trim: std('#1d1b1a', 0.5), src: [[-2, 0, 2.4, 1], [-6, -1.6, 2.4, 1], [-6, 1.6, 2.4, 1], [-9.5, 0, 2.4, 1], ...[-10, -8.4, -6.8, -5.2, -3.6, -2].flatMap((u): Src[] => [[u, -5, 2.9, 0.8], [u, 5, 2.9, 0.8]])] });
    k.put(0, 0); k.box(-11.99, -11.95, 0, 3.2, -7, 7, pink, 0, 1.2); poster(k, art(1536, 300, (c, W, h) => { c.fillStyle = '#d8487e'; c.fillRect(0, 0, W, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `400 170px ${HEAD}`; c.fillText('Thunder Threads', W / 2, 205); }, 0.25), -11.94, 2.55, -0.5, 0, 4.6, 0.9);
    k.fine = 1;
    /** A shirt or a coat on its hanger, side on to the rail (its flat faces ±x). */
    const shirt = (long: boolean) => { const s = new THREE.Shape(), b = long ? -1.0 : -0.68; s.moveTo(-0.06, 0); s.lineTo(-0.2, -0.05); s.lineTo(-0.3, -0.42); s.lineTo(-0.22, -0.45); s.lineTo(-0.19, -0.25); s.lineTo(-0.2, b); s.lineTo(0.2, b); s.lineTo(0.19, -0.25); s.lineTo(0.22, -0.45); s.lineTo(0.3, -0.42); s.lineTo(0.2, -0.05); s.lineTo(0.06, 0); s.quadraticCurveTo(0, -0.05, -0.06, 0); return new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false, curveSegments: 2 }).translate(0, 0, -0.02).rotateY(Math.PI / 2); };
    const rail = (u: number, v: number, len: number, off: number, long = false) => { k.put(u, v); for (const x of [-len / 2, len / 2]) { k.cyl(x, 0, 0, 1.55, 0.016, 0.016, black, 10); k.box(x - 0.02, x + 0.02, 0, 0.03, -0.3, 0.3, black); } k.rod(0, 1.55, -len / 2, len / 2, 0.016, black, 'x'); const n = Math.floor(len / 0.085); for (let i = 1; i < n; i++) { const x = -len / 2 + (i * len) / n, t = new THREE.Matrix4().makeRotationY((rnd() - 0.5) * 0.25).setPosition(x, 1.47 - rnd() * 0.01, 0); k.add(shirt(long || (i + off) % 5 === 0), CL[(Math.floor(i / 4) * 3 + off) % CL.length], t); k.cyl(x, 0, 1.46, 1.55, 0.003, 0.003, M.chrome, 5); } };
    rail(-4, -3.05, 2.3, 0); rail(-4, 3.05, 2.3, 3); rail(-7.55, -3.05, 2.2, 5, true); rail(-7.55, 3.05, 2.2, 7);
    // along the side walls: shelves of folded jumpers, shoes, hanging coats
    const folded = (x: number, y: number, z: number, n: number, o: number) => { for (let i = 0; i < n; i++) k.box(x - 0.15, x + 0.15, y + i * 0.045, y + i * 0.045 + 0.042, z - 0.14, z + 0.14, CL[(o + i * 3) % CL.length], 0.016); };
    k.put(-5.6, -6.75, Math.PI / 2); k.box(-0.2, -0.17, 0, 2.5, -2.4, 2.4, M.oak, 0, 1.4); for (const y of [0.35, 0.85, 1.35, 1.85]) { k.box(-0.2, 0.22, y - 0.03, y, -2.4, 2.4, M.oak, 0.004, 1.4); for (let z = -2.1; z <= 2.2; z += 0.42) folded(0, y, z, 3 + Math.floor(rnd() * 5), Math.floor(rnd() * 10)); }
    const shoe = (x: number, y: number, z: number, m: Mat) => { for (const d of [-0.06, 0.06]) { k.box(x - 0.13, x + 0.14, y, y + 0.03, z + d - 0.045, z + d + 0.045, M.enamel, 0.012); k.box(x - 0.12, x + 0.12, y + 0.03, y + 0.085, z + d - 0.042, z + d + 0.042, m, 0.03); k.box(x - 0.12, x - 0.01, y + 0.06, y + 0.14, z + d - 0.04, z + d + 0.04, m, 0.03); } };
    k.put(-3.4, 6.78, -Math.PI / 2); for (const y of [0.4, 0.8, 1.2, 1.6, 2.0]) { k.box(-0.2, 0.15, y - 0.025, y, -1.9, 1.9, M.shelfGlass); k.box(-0.21, -0.19, y - 0.06, y, -1.9, 1.9, black); for (let z = -1.65; z <= 1.7; z += 0.47) shoe(-0.02, y, z, CL[Math.floor(rnd() * 10)]); }
    k.fine = 1; // a table of T-shirts, the counter
    k.put(-4.8, 0); k.box(-0.8, 0.8, 0.8, 0.85, -0.6, 0.6, M.oak, 0.008, 1.4); for (const x of [-0.72, 0.72]) for (const z of [-0.52, 0.52]) k.box(x - 0.03, x + 0.03, 0, 0.8, z - 0.03, z + 0.03, black); for (let i = 0; i < 4; i++) for (const z of [-0.3, 0.3]) folded(-0.57 + i * 0.38, 0.85, z, 5 + ((i * 3) % 4), i * 2 + (z > 0 ? 5 : 0));
    k.put(-10.2, -4.5); k.box(-0.36, 0.36, 0, 0.98, -1.65, 1.65, white, 0.01); k.box(0.36, 0.375, 0.1, 0.98, -1.6, 1.6, M.oak, 0, 1.4); k.box(-0.42, 0.42, 0.98, 1.02, -1.7, 1.7, M.quartz, 0.01); k.put(-10.25, -4.1, 0, 1.02); register(k, screen('#d8487e')); k.put(-10.1, -5.4, 0, 1.02); k.box(-0.09, 0.09, 0, 0.3, -0.15, 0.15, pink, 0.005);
    k.fine = 3; // the mirror, and changing rooms along the back
    k.put(-8.6, 6.95, -Math.PI / 2); k.box(-0.04, 0.02, 0.1, 2.4, -1.15, 1.15, black, 0.01); k.box(0.02, 0.026, 0.16, 2.34, -1.09, 1.09, M.mirror); for (const z of [-1.05, 1.05]) k.box(0.026, 0.05, 0.2, 2.3, z - 0.02, z + 0.02, std('#fff', 0.5, 0, { emissive: '#fff4e0', emissiveIntensity: 2.6 }));
    for (const v of [1.5, 3.1]) { const c = new THREE.PlaneGeometry(1.25, 2.1, 60, 1), p = c.getAttribute('position'); for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 30) * 0.04); c.computeVertexNormals(); k.put(-11.45, v); k.add(c.rotateY(Math.PI / 2).translate(0, 1.13, 0), CL[7]); k.box(-0.02, 0.02, 2.2, 2.24, -0.75, 0.75, black); } k.put(0, 0); for (const v of [0.72, 2.3, 3.9]) k.box(-11.95, -11.42, 0, 2.4, v - 0.03, v + 0.03, white);
    // mannequins in the window
    const skin = std('#e9e6e0', 0.35); for (const [v, t, l] of [[3.9, 4, 0], [-3.9, 1, 7]]) { k.put(-1.1, v, v > 0 ? -0.3 : 0.3); k.cyl(0, 0, 0, 0.02, 0.28, 0.28, M.chrome, 28); for (const z of [-0.09, 0.09]) k.lathe([[0.035, 0.02], [0.045, 0.1], [0.06, 0.35], [0.055, 0.5], [0.085, 0.75], [0.095, 0.92]], 0, 0, z, CL[l], 1, 1); k.lathe([[0.15, 0.88], [0.15, 1.0], [0.125, 1.12], [0.15, 1.3], [0.17, 1.42], [0.11, 1.5], [0.05, 1.53]], 0, 0, 0, CL[t], 0.68, 1.12); k.lathe([[0.045, 1.5], [0.045, 1.58], [0.07, 1.62], [0.088, 1.72], [0.075, 1.82], [0.001, 1.86]], 0, 0, 0, skin, 1.08, 0.88); for (const s of [-1, 1]) { const arm = new THREE.CapsuleGeometry(0.04, 0.5, 6, 12); arm.rotateX(s * 0.16); k.add(arm.translate(0.02, 1.17, s * 0.235), CL[t]); k.add(new THREE.SphereGeometry(0.042, 12, 8).translate(0.02, 0.87, s * 0.28), skin); } }
    // round lamps
    for (const [u, v] of [[-2, 0], [-6, -1.6], [-6, 1.6], [-9.5, 0]]) { k.put(u, v); k.cyl(0, 0, 2.6, 3.2, 0.006, 0.006, black, 6); k.add(new THREE.SphereGeometry(0.17, 24, 16).translate(0, 2.45, 0), std('#fff', 0.4, 0, { emissive: '#fff0d8', emissiveIntensity: 2.2 })); }
    k.put(0, 0); for (const v of [-5, 5]) { k.box(-11, -1, 3.1, 3.13, v - 0.02, v + 0.02, black); for (let u = -10; u < -1; u += 1.6) { k.put(u, v); k.cyl(0, 0, 2.95, 3.1, 0.04, 0.04, black, 10); k.cyl(0, 0, 2.94, 2.95, 0.035, 0.035, LAMP(), 10); k.put(0, 0); } }
    prop(g, 'potted_plant_02', -11.2, 5.4); prop(g, 'modern_arm_chair_01', -10.2, 1.5, 0);
    return { glow: 1.05, lamps: [[-2.2, 2.4, 0, 12, '#fff3e0'], [-4.6, 2.5, -4.6, 11, '#fff3e0'], [-4.6, 2.5, 4.6, 11, '#fff3e0'], [-6.4, 2.4, 0, 11, '#fff3e0'], [-9.6, 2.5, 3.6, 11, '#fff3e0'], [-9.6, 2.5, -3.6, 11, '#fff3e0']], ...still };
  },

  club(k, g, L) {
    const M = mats(), dark = panels('#4a3a63', '#0b0810', '#a43cff', true, 1.1), floor = new THREE.MeshPhysicalMaterial({ color: '#3a3247', roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.12 }), neon = (c: string, e = 3) => std(c, 0.4, 0, { emissive: c, emissiveIntensity: e }), purple = std('#3d1d5c', 0.85), cyan = neon('#38e8ff'), pink = neon('#ff3fc0'), amber = neon('#ffb347', 2.2);
    shell(k, L, { floor, tile: 2, wall: dark, wide: 4.8, ceil: over('#140f1d'), front: 'wall', trim: std('#08070b', 0.6), dark: 0.5, src: [[-9.5, 0, 4, 4], [-8.3, 6, 3.4, 1.4], [-8, -7, 3.4, 1.4], [-2.4, 0, 4, 1.6], [-15, 0, 4, 1.4]] });
    k.put(0, 0); for (const y of [0.16, 4.5]) for (const s of [-1, 1]) k.box(-18, 0, y, y + 0.035, s * 8.97 - 0.02, s * 8.97 + 0.02, y < 1 ? cyan : pink); k.box(-17.98, -17.95, 4.5, 4.535, -9, 9, pink);
    // the floor you dance on: lit squares that change with the beat
    const [fc, fg] = can(70, 80), ft = tex(fc, true, false); ft.magFilter = ft.minFilter = THREE.NearestFilter; ft.generateMipmaps = false;
    const lit = new THREE.MeshStandardMaterial({ color: '#0a0a0c', emissive: 0xffffff, emissiveMap: ft, emissiveIntensity: 1.35, roughness: 0.18 });
    k.box(-13.15, -5.85, 0, 0.05, -4.15, 4.15, M.blackMetal, 0.01); const dance = new THREE.Mesh(new THREE.PlaneGeometry(8, 7).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).translate(-9.5, 0.056, 0), lit); g.add(dance); for (let i = 0; i <= 8; i++) k.box(-13, -6, 0.052, 0.06, -4 + i - 0.02, -4 + i + 0.02, M.blackMetal); for (let i = 0; i <= 7; i++) k.box(-13 + i - 0.02, -13 + i + 0.02, 0.052, 0.06, -4, 4, M.blackMetal);
    // the decks on their stage, a wall of light behind, speakers
    const [wc, wg] = can(256, 96), wt = tex(wc, true, false), wallLight = new THREE.MeshStandardMaterial({ color: '#000', emissive: 0xffffff, emissiveMap: wt, emissiveIntensity: 1.3, roughness: 0.5 });
    k.put(0, 0); k.box(-17.9, -14.7, 0, 0.35, -5.4, 5.4, M.blackMetal, 0.01); k.box(-14.71, -14.68, 0.28, 0.32, -5.4, 5.4, pink); pic(k, wallLight, -17.93, 2.55, 0, 9.6, 3.6);
    k.put(-16, 0, 0, 0.35); k.box(-0.5, 0.5, 0, 1, -1.85, 1.85, M.blackMetal, 0.02); pic(k, art(900, 220, (c, w, h) => { c.fillStyle = '#0b0613'; c.fillRect(0, 0, w, h); c.textAlign = 'center'; c.font = `400 120px ${HEAD}`; c.shadowBlur = 34; c.shadowColor = '#ff3fc0'; c.fillStyle = '#ffe3f5'; c.fillText('CLUB THUNDER', w / 2, 148, w - 60); }, 1.6, 0.4), 0.505, 0.52, 0, 3.4, 0.83); for (const z of [-0.95, 0.95]) { k.box(-0.35, 0.3, 1, 1.07, z - 0.4, z + 0.4, M.plastic, 0.01); k.cyl(-0.02, z, 1.07, 1.085, 0.25, 0.25, std('#0c0c0e', 0.3), 36); k.cyl(-0.02, z, 1.085, 1.088, 0.08, 0.08, amber, 20); } k.box(-0.35, 0.3, 1, 1.1, -0.42, 0.42, M.plastic, 0.01); for (let i = 0; i < 18; i++) k.box(-0.25 + (i % 3) * 0.16, -0.22 + (i % 3) * 0.16, 1.1, 1.115, -0.34 + Math.floor(i / 3) * 0.13, -0.28 + Math.floor(i / 3) * 0.13, i % 4 ? cyan : pink);
    for (const s of [-1, 1]) { k.put(-15.9, s * 4.2, 0, 0.35); for (const y of [0, 1.15]) { k.box(-0.5, 0.5, y, y + 1.12, -0.62, 0.62, std('#101013', 0.85), 0.02); k.add(new THREE.CylinderGeometry(0.42, 0.42, 0.02, 36).rotateZ(Math.PI / 2).translate(0.505, y + 0.5, 0), std('#26262b', 0.5)); k.lathe([[0.02, 0], [0.2, 0.06], [0.36, 0.1], [0.4, 0.08]], 0, 0, 0, M.plastic); k.add(new THREE.ConeGeometry(0.36, 0.12, 36, 1, true).rotateZ(Math.PI / 2).translate(0.5, y + 0.5, 0), std('#0a0a0c', 0.7, 0, { side: THREE.DoubleSide })); } k.box(-0.5, 0.5, 2.3, 2.75, -0.62, 0.62, std('#101013', 0.85), 0.02); k.box(0.5, 0.51, 2.36, 2.69, -0.52, 0.52, std('#2a2a30', 0.4, 0.6)); }
    // the bar: bottles lit from behind, stools
    k.put(-8.3, 7, -Math.PI / 2); k.box(-0.36, 0.34, 0, 1.05, -4.05, 4.05, std('#1e1428', 0.4), 0.01); k.box(0.345, 0.36, 0.2, 0.24, -4, 4, cyan); k.box(0.345, 0.36, 0.86, 0.9, -4, 4, pink); k.box(-0.42, 0.44, 1.05, 1.1, -4.1, 4.1, M.quartz, 0.012); k.box(-1.98, -1.93, 0.9, 2.9, -3.8, 3.8, neon('#7a2cff', 0.9));
    const GLASS = ['#2f8f5b', '#c2702a', '#d9e8ee', '#a11d33', '#2b62b5', '#e2b33c'].map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.08, transparent: true, opacity: 0.82, emissive: c, emissiveIntensity: 0.18 })); for (const y of [1.2, 1.7, 2.2]) { k.box(-1.94, -1.66, y - 0.03, y, -3.7, 3.7, M.shelfGlass); for (let i = 0; i < 36; i++) { const z = -3.6 + i * 0.205, r = 0.034 + rnd() * 0.012, t = 0.2 + rnd() * 0.08; k.lathe([[0.001, 0], [r, 0], [r, t * 0.7], [0.013, t * 0.9], [0.013, t + 0.08], [0.001, t + 0.08]], -1.8, y, z, GLASS[Math.floor(rnd() * 6)], 1, 1, 12); } } k.box(-1.95, -1.4, 0, 0.9, -3.9, 3.9, std('#1e1428', 0.5), 0.01);
    for (let i = 0; i < 6; i++) { k.put(-11.6 + i * 1.3, 6.15); k.cyl(0, 0, 0, 0.02, 0.2, 0.19, M.chrome, 22); k.cyl(0, 0, 0.02, 0.72, 0.026, 0.026, M.chrome, 12); k.cyl(0, 0, 0.72, 0.8, 0.19, 0.19, purple, 24); k.add(new THREE.TorusGeometry(0.15, 0.012, 8, 28).rotateX(Math.PI / 2).translate(0, 0.32, 0), M.chrome); }
    for (const x of [-10.5, -8.6, -6.2]) { k.put(x, 6.85, 0, 1.1); k.cyl(0, 0, 0, 0.12, 0.032, 0.036, M.glass, 16); k.cyl(0, 0, 0.005, 0.09, 0.03, 0.033, amber, 16); }
    // sofas and low tables along the other side
    k.put(-8, -8.4, Math.PI / 2); k.box(-0.5, 0.45, 0.08, 0.44, -5, 5, purple, 0.08); k.box(-0.55, -0.28, 0.1, 0.95, -5, 5, purple, 0.08); for (let z = -4.5; z < 5; z += 1) k.box(-0.27, 0.46, 0.43, 0.445, z - 0.008, z + 0.008, std('#1d0d2e', 0.9)); for (const x of [-11, -8, -5]) { k.put(x, -7.15); k.cyl(0, 0, 0.42, 0.45, 0.34, 0.34, M.blackGlass, 36); k.cyl(0, 0, 0, 0.42, 0.04, 0.04, M.chrome, 12); k.cyl(0, 0, 0.45, 0.5, 0.05, 0.05, pink, 16); }
    poster(k, art(1100, 520, (c, w, h) => { c.fillStyle = '#120c1a'; c.fillRect(0, 0, w, h); c.lineJoin = 'round'; c.textAlign = 'center'; c.shadowBlur = 40; c.shadowColor = '#ff3fc0'; c.strokeStyle = '#ffd6f2'; c.lineWidth = 7; c.font = `400 190px ${HEAD}`; c.strokeText('Thunder', w / 2, 230); c.shadowColor = '#38e8ff'; c.strokeStyle = '#d9fcff'; c.beginPath(); for (const [a, b] of [[0.56, 0.52], [0.43, 0.76], [0.5, 0.76], [0.46, 0.96], [0.6, 0.7], [0.53, 0.7]]) c.lineTo(a * w, b * h); c.closePath(); c.stroke(); }, 1.7, 0.5), -6.2, 2.7, -8.97, Math.PI / 2, 4.2, 2);
    // a truss with moving lights, a mirror ball
    k.put(0, 0); for (const v of [-3.6, 3.6]) { for (const [y, z] of [[4.35, 0], [4.6, -0.12], [4.6, 0.12]]) k.rod(v + z, y, -14, -5, 0.02, M.steel, 'x'); for (let u = -14; u < -5; u += 0.5) k.box(u, u + 0.02, 4.35, 4.6, v - 0.1, v + 0.1, M.steel); } k.cyl(-9.5, 0, 4.15, 4.8, 0.008, 0.008, M.steel, 6);
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 5), new THREE.MeshStandardMaterial({ color: '#e8ecf4', metalness: 1, roughness: 0.08, flatShading: true, envMapIntensity: 2.5 })); ball.position.set(-9.5, 3.75, 0); g.add(ball);
    const beamTex = (() => { const [c, q] = can(8, 128), G = q.createLinearGradient(0, 0, 0, 128); G.addColorStop(0, 'rgba(255,255,255,0.85)'); G.addColorStop(0.5, 'rgba(255,255,255,0.22)'); G.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = G; q.fillRect(0, 0, 8, 128); return tex(c); })();
    const beams = Array.from({ length: 8 }, (_, i) => { const m = new THREE.Mesh(new THREE.ConeGeometry(0.62, 4.6, 24, 1, true).translate(0, -2.3, 0), new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, color: ['#ff3fc0', '#38e8ff', '#8a4dff', '#ffd23c'][i % 4] })); m.position.set(-13 + Math.floor(i / 2) * 2.4, 4.35, i % 2 ? 3.6 : -3.6); g.add(m); k.put(m.position.x, m.position.z); k.cyl(0, 0, 4.2, 4.4, 0.12, 0.09, M.blackMetal, 16); return m; });
    const HUE = [312, 188, 265, 46]; let beat = -1;
    return { glow: 1.5, lamps: [[-9.5, 3.3, 0, 34, '#ff7ad8'], [-13.4, 3, 3.4, 30, '#4fd0ff'], [-6, 3, -4, 26, '#a56cff'], [-8.3, 2.6, 5.7, 18, '#ffb884'], [-2.6, 3, 0, 24, '#c7a6ff'], [-15, 3, -3.4, 22, '#ff8fe0'], [-11, 2.4, -7, 12, '#ff9ad8']],
      tick(_c, _s, t, dt) {
        ball.rotation.y += dt * 0.5;
        beams.forEach((b, i) => { const a = t * 0.9 + i * 1.7; b.rotation.set(Math.sin(a) * 0.55 + (i % 2 ? 0.35 : -0.35), 0, Math.cos(a * 0.8) * 0.5); (b.material as THREE.MeshBasicMaterial).opacity = 0.16 + 0.16 * Math.max(0, Math.sin(t * Math.PI * 2.07 + i)); });
        const n = Math.floor(t * 2.07); // (124 beats a minute)
        if (n !== beat) {
          beat = n; const mode = Math.floor(n / 8) % 3;
          for (let y = 0; y < 8; y++) for (let x = 0; x < 7; x++) { const q = mode === 0 ? (x + y + n) % 4 : mode === 1 ? Math.floor(Math.hypot(x - 3, y - 3.5) + 8 - (n % 8)) % 4 : Math.floor(Math.abs(Math.sin(x * 12.9 + y * 78.2 + n * 3.7) * 43758) % 4), on = mode === 2 ? Math.abs(Math.sin(x * 3.1 + y * 5.3 + n)) > 0.35 : true; fg.fillStyle = on ? `hsl(${HUE[q]},95%,${q === 3 ? 52 : 56}%)` : '#120a1c'; fg.fillRect(x * 10, y * 10, 10, 10); }
          ft.needsUpdate = true;
        }
        wg.fillStyle = '#07040c'; wg.fillRect(0, 0, 256, 96); for (let i = 0; i < 32; i++) { const h = 10 + 74 * Math.abs(Math.sin(i * 0.7 + t * 3.1) * Math.sin(i * 1.9 - t * 4.3)) * (0.55 + 0.45 * Math.abs(Math.sin(t * Math.PI * 2.07))); for (let y = 0; y < h; y += 6) { wg.fillStyle = `hsl(${300 - y * 1.6},95%,58%)`; wg.fillRect(i * 8 + 1, 94 - y, 6, 4); } } wt.needsUpdate = true;
      } };
  },
};

/** The room of a place, ready to go under the street. */
export function buildPlace(kind: PlaceKind): PlaceRoom {
  seed = 7 + kind.length * 31;
  const g = new THREE.Group(), k = new Kit(), r = BUILD[kind](k, g, LAYOUT[kind]);
  for (const m of k.meshes()) g.add(m);
  return { g, ...r, tick(c, s, t, dt, day) { windowGlass().uniforms.day.value = 0.05 + 0.95 * day; r.tick(c, s, t, dt, day); } };
}
