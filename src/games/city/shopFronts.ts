/**
 * The outside of the Thunder Marts (shops.ts): a glazed, lit shop front with its sign, set on whatever wall is there
 * (measured like the garages' doors, garageFronts.ts), a sign on a pole by the street, and the whole building where the
 * mart has its own (marts.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BIG, HEAD, TEXT } from './gameFonts';
import type { Pad, Probe } from './garageFronts';
import { cuttable } from './holes';
import { BRAND, isPlace, type PlaceKind } from './placeData';
import type { World } from './rocklin';
import { isShop, type Shop } from './shops';

const FAR = 3600, HIGH = 26, HALF = 46; // how far off they're drawn; the glass's height; half the widest front
type V3 = [number, number, number];
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };
const texture = (c: HTMLCanvasElement, wrap = false) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (wrap) t.wrapS = THREE.RepeatWrapping; return t; };

function bolt(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.beginPath(); for (const [a, b] of [[0.62, 0], [0.12, 0.56], [0.46, 0.56], [0.34, 1], [0.88, 0.4], [0.54, 0.4]]) g.lineTo(x + a * s, y + b * s); g.closePath();
}
function brand(g: CanvasRenderingContext2D, w: number, h: number) {
  const G = g.createLinearGradient(0, 0, w, 0); G.addColorStop(0, '#3a1173'); G.addColorStop(0.55, '#5a1a9a'); G.addColorStop(1, '#2a0d58'); g.fillStyle = G; g.fillRect(0, 0, w, h);
}
/** The long sign over the windows. */
function signMap(kind: Shop['kind']) {
  const W = 1344, H = 160, [c, g] = canvas(W, H);
  brand(g, W, H); g.fillStyle = '#ffcf40'; g.fillRect(0, H - 20, W, 9); g.fillStyle = '#ff5fa8'; g.fillRect(0, H - 9, W, 9);
  const word = 'THUNDER MART', sub = kind === 'gas' ? 'GAS' : kind === 'liquor' ? 'LIQUOR' : '24 HRS';
  g.textBaseline = 'middle'; g.font = `400 112px ${BIG}`;
  const tw = g.measureText(word).width; g.font = `800 52px ${TEXT}`; const sw = g.measureText(sub).width, x = (W - (tw + 120 + sw + 40)) / 2;
  g.fillStyle = '#ffcf40'; g.shadowColor = 'rgba(255,207,64,0.8)'; g.shadowBlur = 18; bolt(g, x, 14, 108); g.fill();
  g.shadowBlur = 0; g.fillStyle = '#ffffff'; g.font = `400 112px ${BIG}`; g.fillText(word, x + 112, 74);
  g.font = `800 52px ${TEXT}`; g.fillStyle = '#ffcf40'; g.fillText(sub, x + 112 + tw + 36, 80);
  return texture(c);
}
/** The one on the pole. */
function poleMap() {
  const [c, g] = canvas(512, 320);
  brand(g, 512, 320); g.strokeStyle = '#ffcf40'; g.lineWidth = 10; g.strokeRect(8, 8, 496, 304);
  g.fillStyle = '#ffcf40'; bolt(g, 18, 46, 150); g.fill(); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.font = `400 76px ${BIG}`;
  g.fillText('THUNDER', 150, 88, 345); g.fillText('MART', 190, 166); g.fillStyle = '#ff5fa8'; g.fillRect(24, 226, 464, 66); g.fillStyle = '#fff'; g.font = `800 44px ${TEXT}`; g.textAlign = 'center'; g.fillText('OPEN 24 HOURS', 256, 261);
  return texture(c);
}
/** What you see through the glass: strip lights, shelves of things, the odd poster. Three panes of 17 units, or the two doors. */
function glassMap(doors: boolean) {
  const W = doors ? 384 : 816, H = 416, [c, g] = canvas(W, H), panes = doors ? 2 : 3, pw = W / panes;
  let s = doors ? 77 : 31; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const G = g.createLinearGradient(0, 0, 0, H); G.addColorStop(0, '#f6f1de'); G.addColorStop(0.3, '#dcd6c2'); G.addColorStop(0.62, '#8f8a7c'); G.addColorStop(1, '#6d675b'); g.fillStyle = G; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffffff'; for (let i = 0; i < 5; i++) { const y = 18 + i * 17, k = 1 - i * 0.16; g.fillRect(W / 2 - W * 0.5 * k, y, W * k, 5 - i * 0.6); }
  const GOODS = ['#c8322e', '#e8a31c', '#2c6fb3', '#3b8c46', '#eeeae0', '#7c3a8f', '#d96a1d', '#1f2f4a'];
  for (const [y0, y1, x0, x1] of doors ? [[150, 300, 0, 120], [150, 300, 264, 384]] : [[140, 318, 0, W]]) for (let y = y0; y < y1; y += 36) { // shelves
    for (let x = x0; x < x1;) { const w = 7 + r() * 12, h = 15 + r() * 15; g.fillStyle = GOODS[Math.floor(r() * GOODS.length)]; g.fillRect(x, y + 33 - h, w - 1.5, h); g.fillStyle = 'rgba(255,255,255,0.28)'; g.fillRect(x, y + 33 - h, 2, h); x += w; }
    g.fillStyle = '#e9e6dc'; g.fillRect(x0, y + 33, x1 - x0, 4);
  }
  g.filter = 'blur(1.2px)'; g.drawImage(c, 0, 0); g.filter = 'none';
  const F = g.createLinearGradient(0, 318, 0, H); F.addColorStop(0, 'rgba(60,54,46,0.2)'); F.addColorStop(1, 'rgba(225,220,205,0.65)'); g.fillStyle = F; g.fillRect(0, 318, W, H - 318); // the shiny floor
  if (!doors) {
    const poster = (x: number, y: number, w: number, h: number, bg: string, l1: string, l2: string) => { g.fillStyle = bg; g.fillRect(x, y, w, h); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `900 ${Math.round(w * 0.24)}px ${TEXT}`; g.fillText(l1, x + w / 2, y + h * 0.42, w * 0.9); g.font = `800 ${Math.round(w * 0.15)}px ${TEXT}`; g.fillText(l2, x + w / 2, y + h * 0.74, w * 0.9); };
    poster(44, 196, 150, 190, '#c8322e', 'HOT DOGS', '2 for $3'); poster(pw + 70, 214, 130, 168, '#2c6fb3', 'ICE', 'cold drinks'); poster(2 * pw + 50, 190, 160, 196, '#e8a31c', 'COFFEE', 'fresh all day');
  } else { g.fillStyle = '#c8322e'; g.fillRect(40, 92, 108, 42); g.fillStyle = '#fff'; g.font = `900 34px ${TEXT}`; g.textAlign = 'center'; g.fillText('OPEN', 94, 125); }
  const S = g.createLinearGradient(0, 0, W, H); S.addColorStop(0.1, 'rgba(190,215,235,0)'); S.addColorStop(0.3, 'rgba(190,215,235,0.3)'); S.addColorStop(0.42, 'rgba(190,215,235,0.05)'); S.addColorStop(0.7, 'rgba(190,215,235,0.22)'); S.addColorStop(1, 'rgba(190,215,235,0)'); g.fillStyle = S; g.fillRect(0, 0, W, H);
  g.fillStyle = '#2b2d31'; for (let i = 0; i <= panes; i++) g.fillRect(i * pw - 5, 0, 10, H); g.fillRect(0, 0, W, 9); g.fillRect(0, H - 22, W, 22); g.fillRect(0, 62, W, 8);
  if (doors) { g.fillStyle = '#c9ccd0'; g.fillRect(pw - 26, 190, 8, 110); g.fillRect(pw + 18, 190, 8, 110); g.fillStyle = '#2b2d31'; g.fillRect(0, 0, 14, H); g.fillRect(W - 14, 0, 14, H); }
  return texture(c, !doors);
}
/** The other places' signs (places.ts): the long one, and the one on the pole. */
const font = (k: PlaceKind) => (k === 'jewel' || k === 'clothes' || k === 'bank' || k === 'police' ? HEAD : BIG);
function badge(g: CanvasRenderingContext2D, k: PlaceKind, x: number, y: number, s: number) {
  if (k === 'hospital') { g.fillRect(x + s * 0.35, y, s * 0.3, s); g.fillRect(x, y + s * 0.35, s, s * 0.3); return; }
  if (k === 'police') { g.beginPath(); for (let i = 0; i < 14; i++) { const r = (i % 2 ? 0.34 : 0.52) * s, a = (i / 14) * Math.PI * 2 - Math.PI / 2; g.lineTo(x + s / 2 + Math.cos(a) * r, y + s / 2 + Math.sin(a) * r); } g.closePath(); g.fill(); return; }
  bolt(g, x, y, s); g.fill();
}
function placeSign(k: PlaceKind) {
  const b = BRAND[k], W = 1344, H = 160, [c, g] = canvas(W, H), G = g.createLinearGradient(0, 0, W, 0); G.addColorStop(0, b.c0); G.addColorStop(0.5, b.c1); G.addColorStop(1, b.c0); g.fillStyle = G; g.fillRect(0, 0, W, H);
  g.fillStyle = b.line; g.fillRect(0, H - 13, W, 13); g.fillRect(0, 0, W, 5); g.textBaseline = 'middle';
  g.font = `400 104px ${font(k)}`; const tw = Math.min(900, g.measureText(b.word).width); g.font = `700 46px ${TEXT}`; const sub = k === 'hospital' ? '24 HOURS' : b.sub, sw = sub ? g.measureText(sub).width + 44 : 0, x = (W - (tw + 122 + sw)) / 2;
  g.fillStyle = b.line; g.shadowColor = b.line; g.shadowBlur = 14; badge(g, k, x, 22, 102); g.shadowBlur = k === 'club' ? 26 : 0; g.shadowColor = b.ink;
  g.fillStyle = b.ink; g.font = `400 104px ${font(k)}`; g.fillText(b.word, x + 122, 78, 900); g.shadowBlur = 0; g.font = `700 46px ${TEXT}`; g.fillStyle = b.line; if (sub) g.fillText(sub, x + 122 + tw + 40, 80);
  return texture(c);
}
function placePole(k: PlaceKind) {
  const b = BRAND[k], [c, g] = canvas(512, 320), G = g.createLinearGradient(0, 0, 0, 320); G.addColorStop(0, b.c1); G.addColorStop(1, b.c0); g.fillStyle = G; g.fillRect(0, 0, 512, 320);
  g.strokeStyle = b.line; g.lineWidth = 10; g.strokeRect(8, 8, 496, 304); g.fillStyle = b.line; badge(g, k, 196, 28, 120);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = b.ink; const w = b.word.split(' '), two = w.length > 1 && b.word.length > 9; g.font = `400 ${two ? 70 : 92}px ${font(k)}`;
  if (two) { const cut = w.length > 2 ? 2 : 1; g.fillText(w.slice(0, cut).join(' '), 256, 196, 460); g.fillText(w.slice(cut).join(' '), 256, 264, 460); } else g.fillText(b.word, 256, 228, 460);
  return texture(c);
}
/** The club has no windows: black panels edged with light, its name in neon beside the doors; and its doors, shut. */
function clubMap(doors: boolean) {
  const W = doors ? 384 : 1472, H = 416, [c, g] = canvas(W, H); g.fillStyle = '#0c0a11'; g.fillRect(0, 0, W, H);
  const neon = (col: string, f: () => void) => { g.shadowColor = col; g.shadowBlur = 22; g.strokeStyle = col; g.lineWidth = 6; f(); f(); g.shadowBlur = 0; g.strokeStyle = '#ffffffcc'; g.lineWidth = 2; f(); };
  if (doors) {
    for (const x of [0, 192]) { const G = g.createLinearGradient(x, 0, x + 192, 0); G.addColorStop(0, '#17131f'); G.addColorStop(0.5, '#2b2438'); G.addColorStop(1, '#15111c'); g.fillStyle = G; g.fillRect(x + 8, 10, 176, 400); g.fillStyle = '#05040a'; g.beginPath(); g.arc(x + 96, 120, 44, 0, 7); g.fill(); g.strokeStyle = '#b9bcc4'; g.lineWidth = 7; g.stroke(); const L = g.createRadialGradient(x + 96, 130, 4, x + 96, 120, 42); L.addColorStop(0, '#ff4fd0'); L.addColorStop(1, '#3a0f5a00'); g.fillStyle = L; g.beginPath(); g.arc(x + 96, 120, 40, 0, 7); g.fill(); }
    g.fillStyle = '#c9ccd0'; g.fillRect(168, 180, 9, 120); g.fillRect(207, 180, 9, 120);
    return texture(c);
  }
  for (let x = 0; x < W; x += 92) { const G = g.createLinearGradient(x, 0, x + 92, 0); G.addColorStop(0, '#08070c'); G.addColorStop(0.1, '#1d1827'); G.addColorStop(1, '#120f19'); g.fillStyle = G; g.fillRect(x, 0, 90, H); }
  for (const x0 of [40, W - 520]) { neon('#ff3fc0', () => g.strokeRect(x0, 60, 480, 250)); g.textAlign = 'center'; g.font = `400 100px ${HEAD}`; neon('#38e8ff', () => g.strokeText(x0 < 100 ? 'Dance' : 'All night', x0 + 240, 170)); g.font = `600 44px ${TEXT}`; g.fillStyle = '#ffb3ea'; g.fillText(x0 < 100 ? 'LIVE SETS EVERY DAY' : 'OPEN UNTIL SUNRISE', x0 + 240, 262); }
  return texture(c);
}
/** A painted wall, a little weathered, darker at its foot. */
function wallMap(c0 = '#5a1a9a', c1 = '#ffcf40') {
  const [c, g] = canvas(256, 256); g.fillStyle = '#efeae0'; g.fillRect(0, 0, 256, 256);
  let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 4200; i++) { const v = 205 + r() * 50; g.fillStyle = `rgba(${v},${v - 4},${v - 12},0.4)`; g.fillRect(r() * 256, r() * 256, 1.6, 1.6); }
  g.fillStyle = c0; g.fillRect(0, 38, 256, 13); g.fillStyle = c1; g.fillRect(0, 53, 256, 4); // a stripe under the roof
  const G = g.createLinearGradient(0, 200, 0, 256); G.addColorStop(0, 'rgba(80,70,60,0)'); G.addColorStop(1, 'rgba(80,70,60,0.4)'); g.fillStyle = G; g.fillRect(0, 200, 256, 56);
  return texture(c, true);
}

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
/** A face looking out to the street, from z0 to z1 (its left to right as you look at it runs from z1 down to z0). */
function pane(x: number, y0: number, y1: number, z0: number, z1: number, u0 = 0, u1 = 1) {
  const g = new THREE.BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(([[x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1]] as V3[]).flat(), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([u0, 0, u1, 0, u1, 1, u0, 1], 2));
  return g;
}

/** How far out the scan's wall stands where the front goes: at most of its bulges (its walkway clears the rest away). */
function wallAt(P: Probe, at: (u: number, v: number) => { x: number; y: number }, ux: number, uy: number, v0: number, v1: number, y: number): number {
  const hit: number[] = [];
  for (const k of [0.04, 0.27, 0.5, 0.73, 0.96]) for (const h of [7, 15, 23]) { const p = at(70, v0 + (v1 - v0) * k), d = P.wall(p.x, y + h, p.y, -ux, -uy, 100); if (d !== null && d > 25) hit.push(70 - d); }
  if (hit.length < 5) return 2;
  hit.sort((a, b) => a - b); return Math.max(-18, Math.min(40, hit[Math.floor(hit.length * 0.7)] + 1));
}
const WALK = 14, FAR_WALK = 44; // the walkway in front of it, and how far it goes where the scan has a lump of something (a car, a bush) before the windows
/** How long the walkway must be to clear the view of the windows. The frame `at` starts `off` in from the front. */
function walkTo(P: Probe, at: (u: number, v: number) => { x: number; y: number }, ux: number, uy: number, v0: number, v1: number, y: number, street: number): number {
  const end = street < WALK ? FAR_WALK : Math.min(FAR_WALK, street - 4); let len = WALK; // (a lane right at the door says nothing of what lies beyond it)
  if (end > WALK + 4) for (const k of [0.1, 0.26, 0.42, 0.58, 0.74, 0.9]) {
    const p = at(end, v0 + (v1 - v0) * k), g = Math.max(y, P.bare(p.x, p.y));
    for (const h of [7, 13]) { const d = P.wall(p.x, g + h, p.y, -ux, -uy, end - WALK + 2); if (d !== null) len = Math.max(len, Math.min(end, end - d + 8)); }
  }
  return len;
}

/** `sure`: measured this often from close by, always the same. */
interface Front { s: Shop; root: THREE.Group; y: number; street: number; own: boolean; pad: Pad; sure: number; geos: THREE.BufferGeometry[] }
interface Look { glass: THREE.MeshStandardMaterial; door: THREE.MeshStandardMaterial; pole: THREE.MeshStandardMaterial; sign: THREE.MeshStandardMaterial; wall: THREE.MeshStandardMaterial; whole: boolean }
export class ShopFronts {
  readonly group = new THREE.Group();
  private all = new Map<number, Front>();
  private tried = new Map<number, number>();
  private out = new WeakSet<Shop>(); // moved out from our own wall already
  private world: World | null = null; private mode = ''; private now = 0;
  private lit(map: THREE.Texture, rough = 0.3) { return new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: rough }); }
  private M = {
    glass: this.lit(glassMap(false), 0.12), door: this.lit(glassMap(true), 0.12), pole: this.lit(poleMap(), 0.5),
    sign: { store: this.lit(signMap('store')), gas: this.lit(signMap('gas')), liquor: this.lit(signMap('liquor')), home: null as never },
    dark: new THREE.MeshStandardMaterial({ color: 0x2c2e33, roughness: 0.7 }), wall: new THREE.MeshStandardMaterial({ map: wallMap(), color: 0xa8a8a8, roughness: 0.95 }), roof: new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 1 }),
    strip: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
  };
  /** The other places' own signs, walls and windows, made when first needed. The windows show a picture of the real room (public/city/v1/shops, from place3d.ts). */
  private looks = new Map<PlaceKind, Look>();
  private look(kind: Shop['kind']): Look {
    const M = this.M; if (!isPlace(kind)) return { glass: M.glass, door: M.door, pole: M.pole, sign: M.sign[kind], wall: M.wall, whole: false };
    let l = this.looks.get(kind);
    if (!l) {
      const b = BRAND[kind], wall = new THREE.MeshStandardMaterial({ map: wallMap(kind === 'clothes' ? b.line : b.c1, b.line), color: kind === 'club' ? 0x3a3542 : 0xa8a8a8, roughness: 0.95 }); cuttable(wall);
      let glass: THREE.MeshStandardMaterial, door: THREE.MeshStandardMaterial;
      if (kind === 'club') { glass = this.lit(clubMap(false), 0.4); door = this.lit(clubMap(true), 0.4); }
      else { const t = new THREE.TextureLoader().load(`/city/v1/shops/front-${kind}.jpg`); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; glass = door = this.lit(t, 0.1); }
      this.looks.set(kind, (l = { glass, door, pole: this.lit(placePole(kind), 0.5), sign: this.lit(placeSign(kind)), wall, whole: true }));
    }
    return l;
  }
  /** Grows by one whenever a forecourt comes or goes. */
  version = 0;

  constructor() { this.group.name = 'shop fronts'; cuttable(this.M.wall); cuttable(this.M.dark); cuttable(this.M.roof); }

  /** This shop's own front, and how high its door stands. */
  front(id: number) { const f = this.all.get(id); return f ? { root: f.root, y: f.y } : null; }
  /** The height of the floor in a mart's own building, once it stands. */
  floorOf(bld: number) { for (const f of this.all.values()) if (f.own && f.s.bld === bld) return { y: f.y, street: f.street }; return null; }
  has(s: Shop) { return this.all.has(s.id); }
  get pads(): Pad[] { return [...this.all.values()].map((f) => f.pad); }

  /** `busy`: someone's inside that shop: leave it where it is, and only clear more of what lies before its windows. */
  update(w: World, shops: Shop[], P: Probe, x: number, y: number, dt: number, night: number, mode: string, busy: (s: Shop) => boolean) {
    this.now += dt;
    if (w !== this.world || mode !== this.mode) { this.world = w; this.mode = mode; for (const f of [...this.all.values()]) this.drop(f); this.tried.clear(); }
    const on = 0.28 + 0.75 * night;
    for (const m of [this.M.glass, this.M.door, this.M.pole, this.M.sign.store, this.M.sign.gas, this.M.sign.liquor]) m.emissiveIntensity = on;
    for (const l of this.looks.values()) for (const m of [l.glass, l.door, l.pole, l.sign]) m.emissiveIntensity = on;
    this.M.strip.color.setScalar(0.35 + night * 1.1);
    for (const f of this.all.values()) if (!shops.includes(f.s) || Math.hypot(f.s.x - x, f.s.y - y) > FAR + 500) this.drop(f);
    let best: Shop | null = null, bd = FAR;
    for (const s of shops) {
      const d = Math.hypot(s.x - x, s.y - y), f = this.all.get(s.id), again = !f ? 1 : d > 700 ? 1e9 : f.sure < 3 ? 1.2 : 10;
      if (d >= bd || !isShop(s) || w.rebuilt?.(s.x, s.y) || (busy(s) && (!f || f.own)) || this.now - (this.tried.get(s.id) ?? -9) < again) continue;
      bd = d; best = s;
    }
    if (best) { this.tried.set(best.id, this.now); this.place(w, best, P, bd < 700, busy(best)); }
  }

  private place(w: World, s: Shop, P: Probe, close: boolean, busy: boolean) {
    const b = w.buildings[s.bld], how = P.ready({ spec: { own: { bld: s.bld } } } as never);
    if (how === 'wait') return;
    const ux = Math.cos(s.a), uy = Math.sin(s.a), at = (u: number, v: number) => ({ x: s.x + ux * u - uy * v, y: s.y + uy * u + ux * v });
    const lo = Math.min(HALF, s.lo - 2), hi = Math.min(HALF, s.hi - 2), own = !!b?.mart;
    const foot = (u: number, v: number) => { const p = at(u, v), h = P.bare(p.x, p.y), f = own ? h : P.floor(p.x, p.y); return f < h ? Math.max(f, h - 8) : Math.min(f, h + 3); };
    const out = own ? 7 : 12, ys = [foot(out, -lo * 0.8), foot(out, 0), foot(out, hi * 0.8)].sort((p, q) => p - q), y = own ? ys[2] + 0.5 : ys[0] + 0.3, // (on a slope the lowest: its walkway cuts in, rather than standing out)
       street = Math.max(foot(s.street + 13, -30), foot(s.street + 13, 0), foot(s.street + 13, 30)) + 0.2;
    const was = this.all.get(s.id), off = busy ? 0.4 : how === 'scan' && !own ? wallAt(P, at, ux, uy, -lo, hi, y)  : own || this.out.has(s) ? 0.4 : 1.2;
    const len = how === 'scan' && !own ? walkTo(P, (u, v) => at(u + off - 0.4, v), ux, uy, -lo, hi, y, s.street) : WALK;
    if (busy && !(was && len >= was.pad.len + 6)) return;
    if (was && Math.abs(was.y - y) < 0.6 && Math.abs(off - 0.4) < 1.5 && (own || Math.abs(was.pad.len - len) < 6)) { if (close) was.sure++; return; } // as it was
    if (was) this.drop(was);
    this.out.add(s);
    if (!own) { s.x += ux * (off - 0.4); s.y += uy * (off - 0.4); }
    const root = new THREE.Group(), geos: THREE.BufferGeometry[] = []; root.position.set(s.x, y, s.y); root.rotation.y = -s.a;
    const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => { const o = new THREE.Mesh(g, m); o.castShadow = shadow; o.receiveShadow = true; geos.push(g); root.add(o); };
    const D = 11, back = -12; // half the doors' width; how far into the wall it goes
    const L = this.look(s.kind), pu = (z: number) => (HALF - z) / (2 * HALF); // (one picture right across the front)
    if (L.whole && L.door === L.glass) add(pane(0, 0, HIGH, -lo, hi, pu(hi), pu(-lo)), L.glass);
    else {
      add(pane(0, 0, HIGH, -D, D), L.door);
      const side = [pane(0, 0, HIGH, -lo, -D, L.whole ? pu(-D) : 0, L.whole ? pu(-lo) : (lo - D) / 51), pane(0, 0, HIGH, D, hi, L.whole ? pu(hi) : 0, L.whole ? pu(D) : (hi - D) / 51)].filter((_, i) => (i ? hi : lo) > D + 4);
      if (side.length) add(mergeGeometries(side)!, L.glass);
    }
    if (L.whole && L.door === L.glass) { // window and door frames
      const bars = [box(0, 0.9, 0, 1.2, -lo, hi), box(0, 0.9, HIGH - 0.9, HIGH, -lo, hi), box(0, 0.8, 21.6, 22.3, -lo, hi)];
      for (const [a, b2] of [[-lo, -D], [D, hi]]) if (b2 - a > 4) { const n = Math.max(1, Math.round((b2 - a) / 17)); for (let i = 0; i <= n; i++) { const z = a + ((b2 - a) * i) / n; bars.push(box(0, 0.9, 0, HIGH, z - 0.35, z + 0.35)); } bars.push(box(0, 0.8, 1.2, 3.4, a, b2)); }
      for (const z of [-0.4, 0.4, -D + 0.5, D - 0.5]) bars.push(box(0, 0.8, 0, 22, z - 0.35, z + 0.35)); for (const z of [-1.6, 1.6]) bars.push(box(0.8, 1.4, 7, 14, z - 0.2, z + 0.2));
      add(mergeGeometries(bars)!, this.M.dark);
    }
    const top = HIGH + 12;
    add(mergeGeometries([box(back, -0.05, -12, top, -lo, hi), box(back, 1, -12, top, -lo - 1.6, -lo), box(back, 1, -12, top, hi, hi + 1.6), box(back, 1, HIGH, top, -lo, hi), box(0, 12, HIGH - 0.4, HIGH + 1, -lo - 1.6, hi + 1.6), box(-0.1, 0.5, -12, 0, -lo, hi)])!, this.M.dark, true);
    add(mergeGeometries([box(2, 2.8, HIGH - 0.8, HIGH - 0.4, -lo + 3, hi - 3), box(8, 8.8, HIGH - 0.8, HIGH - 0.4, -lo + 3, hi - 3)])!, this.M.strip);
    const w2 = Math.min(lo + hi, 86), h2 = w2 / 8.4, mid = (hi - lo) / 2; add(pane(1.1, HIGH + 1 + (11 - h2) / 2, HIGH + 1 + (11 + h2) / 2, mid - w2 / 2, mid + w2 / 2), L.sign);
    const ends = own ? [0, 1, 2, 3].map((i) => (b.pts[i * 2 + 1] - s.y) * ux - (b.pts[i * 2] - s.x) * uy) : [-lo, hi], e0 = Math.min(...ends), e1 = Math.max(...ends);
    if (s.street > 42) { // by the street, at the end away from the bay
      const u = Math.min(s.street - 10, 75), z = (-e0 < e1 ? e0 : e1) * 0.96, p = at(u, z), g = (own ? y + (street - y) * (u / s.street) : P.bare(p.x, p.y)) - y;
      add(mergeGeometries([box(u - 0.9, u + 0.9, g - 12, g + 56, z - 0.9, z + 0.9), box(u - 15.4, u + 15.4, g + 50, g + 69.6, z - 1.4, z + 1.4)])!, this.M.dark, true);
      const face = (s1: number) => new THREE.PlaneGeometry(30, 18.8).rotateY(s1 > 0 ? 0 : Math.PI).translate(u, g + 59.8, z + s1 * 1.5);
      add(mergeGeometries([face(1), face(-1)])!, L.pole);
    }
    let pad: Pad = { x: s.x, y: s.y, ux, uy, v0: -lo - 2, v1: hi + 2, len, h: y, street: Math.max(y - 2.5 - (len - WALK) * 0.08, Math.min(y + 1 + (len - WALK) * 0.08, foot(len + 2 - off, 0))), top: y + top, tone: 0.18, from: -2 };
    if (own) {
      const loc = (i: number) => { const dx = b.pts[i * 2] - s.x, dy = b.pts[i * 2 + 1] - s.y; return [dx * ux + dy * uy, dy * ux - dx * uy]; }, q = [0, 1, 2, 3].map(loc);
      const v0 = Math.min(...q.map((p) => p[1])), v1 = Math.max(...q.map((p) => p[1])), u0 = Math.min(...q.map((p) => p[0])), u1 = Math.max(...q.map((p) => p[0])), H = b.z;
      const wall = (g: THREE.BufferGeometry, len: number) => { const uv = g.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 55)); return g; };
      const turn = (g: THREE.BufferGeometry, a: number, px: number, pz: number) => g.rotateY(a).translate(px, 0, pz), W = v1 - v0, T = u1 - u0;
      add(mergeGeometries([wall(pane(0, -12, H, v0, v1), W).translate(u1, 0, 0), wall(turn(pane(0, -12, H, -W / 2, W / 2), Math.PI, u0, (v0 + v1) / 2), W), wall(turn(pane(0, -12, H, -T / 2, T / 2), -Math.PI / 2, (u0 + u1) / 2, v1), T), wall(turn(pane(0, -12, H, -T / 2, T / 2), Math.PI / 2, (u0 + u1) / 2, v0), T)])!, L.wall, true);
      add(mergeGeometries([box(u0, u1, H - 5, H - 4, v0, v1), box(u0 - 1, u1 + 1, H - 1, H + 1.5, v0 - 1, v0 + 2), box(u0 - 1, u1 + 1, H - 1, H + 1.5, v1 - 2, v1 + 1), box(u0 - 1, u0 + 2, H - 1, H + 1.5, v0, v1), box(u1 - 2, u1 + 1, H - 1, H + 1.5, v0, v1), box(u0 + 25, u0 + 50, H - 5, H + 8, v0 + 30, v0 + 56)])!, this.M.roof, true);
      pad = { x: s.x, y: s.y, ux, uy, v0: v0 + 1, v1: v1 - 1, len: s.street + 12, h: y, street, top: y + H + 6, tone: 0.2, from: -2 };
    }
    root.updateMatrixWorld(true); this.group.add(root);
    this.all.set(s.id, { s, root, y, street, own, pad, sure: 0, geos }); this.version++;
  }
  private drop(f: Front) { this.group.remove(f.root); f.geos.forEach((g) => g.dispose()); this.all.delete(f.s.id); this.version++; }
  dispose() { for (const f of [...this.all.values()]) this.drop(f); for (const m of [this.M.glass, this.M.door, this.M.pole, this.M.sign.store, this.M.sign.gas, this.M.sign.liquor, this.M.dark, this.M.wall, this.M.roof, ...[...this.looks.values()].flatMap((l) => [l.glass, l.door, l.pole, l.sign, l.wall])]) { m.map?.dispose(); m.dispose(); } }
}
