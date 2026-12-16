/**
 * The drawn city's houses, from their outlines on the map: stucco walls with trimmed windows, a front door and a garage on
 * the side of the street, gable and hip roofs of tile or shingle over each wing, a drive, and a few shrubs. Everything
 * follows from the outline and the building's seed, so a house always looks the same.
 */
import * as THREE from 'three';
import { Geo, col, hash } from './parts3d';
import { DOORS, garageSpot, streetWall, wallsOf } from './garageSpots';
import { heightAt, inPoly, type Bld, type World } from './rocklin';

export interface HouseMats { stucco: THREE.MeshStandardMaterial; tile: THREE.MeshStandardMaterial; shingle: THREE.MeshStandardMaterial; parts: THREE.MeshStandardMaterial; drive: THREE.MeshStandardMaterial; shrub: THREE.MeshStandardMaterial }
export type HouseGeos = Record<keyof HouseMats, Geo>;
export const houseGeos = (): HouseGeos => ({ stucco: new Geo(), tile: new Geo(), shingle: new Geo(), parts: new Geo(), drive: new Geo(), shrub: new Geo() });

const STUCCO = ['#e9dfcb', '#d9c9ab', '#efe9dd', '#cdb894', '#c9bca6', '#e2cfae', '#b9a88c', '#d8d2c6', '#c4ab86', '#a99b86', '#dcd6cb', '#b6b5a4', '#c7b7a4', '#9c9a92', '#e6d6bd', '#cfae8c'];
const TRIM = ['#f6f3ec', '#f2ecdf', '#ffffff', '#e8dfcd', '#f6f3ec', '#5a4a3d'];
const TILE = ['#9a6a50', '#8a6049', '#a5765a', '#7d6654', '#8c7a69', '#6f6259', '#93705a', '#77695d', '#a0826a', '#6b625c'], SHINGLE = ['#6a655f', '#57534f', '#7a6f63', '#635b54', '#857a6c', '#4e4c4b'];
const DOOR = ['#6b3f25', '#4b2c1c', '#7d1f1c', '#26384a', '#2a2a2b', '#8a5a33', '#39503f', '#f0ece2'], GARAGE = ['#f4f1ea', '#ece5d6', '#f6f6f4', '#d9cdb8', '#b9a88e', '#7c6a58'];
const LEAF = ['#4d6b34', '#5f7a3c', '#3f5a30', '#6f7f45', '#57703f', '#7d8650'];

/** Where each picture is on the one sheet windows, doors and trim share (of 1024): x, y, w, h. */
const CELL = { wide: [8, 8, 300, 220], tall: [324, 8, 190, 300], small: [530, 8, 170, 130], slider: [716, 8, 300, 320], door: [8, 340, 200, 400], two: [224, 340, 500, 220], one: [224, 580, 260, 224], plain: [760, 400, 120, 120], lamp: [900, 400, 60, 90] } as const;
type Cell = keyof typeof CELL;
const uvs = (c: Cell): number[] => { const [x, y, w, h] = CELL[c], u0 = (x + 1.5) / 1024, u1 = (x + w - 1.5) / 1024, v0 = 1 - (y + h - 1.5) / 1024, v1 = 1 - (y + 1.5) / 1024; return [u0, v0, u1, v0, u1, v1, u0, v1]; };

function sheet(lit: boolean) {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d')!;
  g.fillStyle = lit ? '#000' : '#fff'; g.fillRect(0, 0, 1024, 1024);
  const rect = (x: number, y: number, w: number, h: number, f: string | CanvasGradient) => { g.fillStyle = f; g.fillRect(x, y, w, h); };
  /** Panes in a white frame; the trim round them is painted too. */
  const win = (k: Cell, cols: number, rows: number, blind: number, warm: string | null) => {
    const [x, y, w, h] = CELL[k], t = k === 'slider' ? 12 : 22, X = x + t, Y = y + t, W = w - t * 2, H = h - t * 2 - (k === 'slider' ? -8 : 4);
    if (lit) { if (warm) rect(X + 6, Y + 6, W - 12, H - 12, warm); return; }
    rect(x - 6, y - 6, w + 12, h + 12, '#f4f2ee'); rect(x, y + h - 10, w, 10, '#cfcbc3'); // trim and sill
    rect(X - 3, Y - 3, W + 6, H + 6, '#8d8981'); rect(X, Y, W, H, '#f2f1ee');
    const pw = (W - 12 * (cols + 1)) / cols, ph = (H - 12 * (rows + 1)) / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const a = X + 12 + i * (pw + 12), b = Y + 12 + j * (ph + 12), G = g.createLinearGradient(a, b, a + pw * 0.7, b + ph);
      G.addColorStop(0, '#6d7f8c'); G.addColorStop(0.35, '#3a4955'); G.addColorStop(1, '#161d24'); rect(a, b, pw, ph, G);
      if (blind && j === 0) { const bh = ph * blind; for (let q = 0; q < bh; q += 7) { rect(a, b + q, pw, 5, 'rgba(226,222,212,0.82)'); rect(a, b + q + 5, pw, 2, 'rgba(90,86,78,0.7)'); } }
      rect(a, b, pw, 7, 'rgba(0,0,0,0.5)'); rect(a, b, 5, ph, 'rgba(0,0,0,0.35)'); // the frame's shadow on the glass
      g.save(); g.beginPath(); g.rect(a, b, pw, ph); g.clip(); g.fillStyle = 'rgba(205,222,235,0.16)'; g.beginPath(); g.moveTo(a, b + ph * 0.8); g.lineTo(a + pw * 0.7, b); g.lineTo(a + pw, b); g.lineTo(a, b + ph * 1.25); g.fill(); g.restore();
    }
  };
  win('wide', 2, 1, 0.45, '#ffd79a'); win('tall', 1, 2, 0.7, null); win('small', 1, 1, 0, '#fff0cf'); win('slider', 2, 1, 0, '#ffcf8c');
  const panel = (x: number, y: number, w: number, h: number) => { rect(x, y, w, 4, 'rgba(0,0,0,0.42)'); rect(x, y, 4, h, 'rgba(0,0,0,0.3)'); rect(x, y + h - 4, w, 4, 'rgba(255,255,255,0.5)'); rect(x + w - 4, y, 4, h, 'rgba(255,255,255,0.35)'); rect(x + 14, y + 14, w - 28, 3, 'rgba(255,255,255,0.4)'); rect(x + 14, y + h - 17, w - 28, 3, 'rgba(0,0,0,0.25)'); };
  { const [x, y, w, h] = CELL.door; // the leaf only: greys, to take a paint
    if (!lit) { rect(x, y, w, h, '#e9e9e9'); for (const [a, b, p, q] of [[24, 150, 66, 100], [110, 150, 66, 100], [24, 270, 66, 105], [110, 270, 66, 105]]) panel(x + a, y + b, p, q); const G = g.createLinearGradient(x, y + 24, x + 90, y + 125); G.addColorStop(0, '#9fb0bb'); G.addColorStop(1, '#2b353d'); rect(x + 24, y + 24, 152, 100, G); rect(x + 97, y + 24, 6, 100, '#ddd'); rect(x + 176, y + 205, 12, 34, '#3a3428'); } }
  for (const k of ['two', 'one'] as const) { const [x, y, w, h] = CELL[k], n = k === 'two' ? 8 : 4; if (lit) continue;
    rect(x, y, w, h, '#f2f2f2'); for (let r = 0; r < 4; r++) { for (let i = 0; i < n; i++) panel(x + (i * w) / n + 7, y + (r * h) / 4 + 9, w / n - 14, h / 4 - 18); rect(x, y + (r * h) / 4 - 2, w, 3, 'rgba(0,0,0,0.5)'); } const G = g.createLinearGradient(0, y, 0, y + 34); G.addColorStop(0, 'rgba(0,0,0,0.6)'); G.addColorStop(1, 'rgba(0,0,0,0)'); rect(x, y, w, 34, G); rect(x, y + h - 6, w, 6, '#333'); }
  { const [x, y, w, h] = CELL.lamp; rect(x, y, w, h, lit ? '#ffe0a6' : '#2a2724'); if (!lit) rect(x + 12, y + 18, w - 24, h - 36, '#efe2c0'); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/** Roofing that repeats: 16 × 16 pieces, as a picture and as a relief. */
function roofing(tile: boolean) {
  const S = 1024, N = 16, q = S / N, hgt = new Float32Array(S * S), tone = new Float32Array(S * S); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const T = Array.from({ length: N * N * 2 }, () => r());
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const row = Math.floor(y / q), fy = (y % q) / q, X = tile ? x : (x + (row % 2 ? q / 2 : 0) + T[row + 300] * 20) % S, i = Math.floor(X / q), fx = (X % q) / q, k = T[(row * N + i) % (N * N)];
    const h = tile ? Math.sin(fx * Math.PI) * 0.8 + fy * 0.7 : fy * 0.35 + k * 0.12; // (y runs down the roof: each course lies on the one below)
    hgt[y * S + x] = h; const gap = tile ? Math.min(1, Math.min(fx, 1 - fx) * 9 + 0.25) : Math.min(1, Math.min(fx, 1 - fx) * 22 + 0.55);
    tone[y * S + x] = (tile ? 0.68 + k * 0.3 : 0.62 + k * 0.34) * (0.93 + r() * 0.12) * gap * Math.min(1, 0.4 + (1 - fy) * 5) * (fy < 0.1 ? 0.55 : 1) * (tile ? 0.82 + 0.28 * Math.sin(fx * Math.PI) : 1);
  }
  const mk = (f: (x: number, y: number) => [number, number, number]) => { const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!, d = g.createImageData(S, S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const [a, b, e] = f(x, y), o = (y * S + x) * 4; d.data[o] = a; d.data[o + 1] = b; d.data[o + 2] = e; d.data[o + 3] = 255; } g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
  const map = mk((x, y) => { const v = Math.min(255, tone[y * S + x] * 255); return [v, v, v]; }); map.colorSpace = THREE.SRGBColorSpace;
  const H = (x: number, y: number) => hgt[((y + S) % S) * S + ((x + S) % S)], normalMap = mk((x, y) => { const dx = (H(x - 1, y) - H(x + 1, y)) * 9, dy = (H(x, y + 1) - H(x, y - 1)) * 9, c = (v: number) => Math.max(-1, Math.min(1, v)), a = c(dx), b = c(dy), l = Math.hypot(a, b, 1); return [127 + (127 * a) / l, 127 + (127 * b) / l, 127 + 127 / l]; });
  return { map, normalMap };
}
function leaves() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; g.fillStyle = '#4a4a4a'; g.fillRect(0, 0, 256, 256); let s = 5; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2600; i++) { const v = 70 + (i / 2600) * 175 * (0.6 + r() * 0.4), x = r() * 256, y = r() * 256, a = r() * 6.3; g.fillStyle = `rgb(${v},${v},${v * 0.9})`; for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) { if (Math.abs(x + ox - 128) > 140 || Math.abs(y + oy - 128) > 140) continue; g.beginPath(); g.ellipse(x + ox, y + oy, 5.5, 2.4, a, 0, 6.3); g.fill(); } }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
export function houseMats(plaster: THREE.Texture, plasterN: THREE.Texture | null, concrete: THREE.Texture): HouseMats {
  const m = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o }), n = new THREE.Vector2(1, 1);
  return {
    stucco: m({ map: plaster, roughness: 0.92, ...(plasterN ? { normalMap: plasterN, normalScale: new THREE.Vector2(0.5, 0.5) } : {}) }),
    tile: m({ ...roofing(true), side: THREE.DoubleSide, normalScale: n, roughness: 0.85 }), shingle: m({ ...roofing(false), side: THREE.DoubleSide, normalScale: n, roughness: 0.95 }),
    parts: m({ map: sheet(false), emissiveMap: sheet(true), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.55 }), drive: m({ map: concrete, roughness: 0.95 }), shrub: m({ map: leaves(), roughness: 1 }),
  };
}

interface Rect { u0: number; u1: number; v0: number; v1: number }
/** The wings of a house: few rectangles that cover its outline (in its own axes, turned by `a`). Null: it isn't made of right angles. */
export function wings(pts: ArrayLike<number>): { a: number; list: Rect[] } | null {
  const n = pts.length / 2; let cx = 0, sx = 0, all = 0;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n, dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1], L = Math.hypot(dx, dy), t = Math.atan2(dy, dx) * 4; cx += Math.cos(t) * L; sx += Math.sin(t) * L; all += L; }
  if (Math.hypot(cx, sx) < all * 0.8) return null;
  const a = Math.atan2(sx, cx) / 4, c = Math.cos(a), s = Math.sin(a), q: number[] = [];
  for (let i = 0; i < n; i++) q.push(pts[i * 2] * c + pts[i * 2 + 1] * s, -pts[i * 2] * s + pts[i * 2 + 1] * c);
  const lines = (o: number) => { const v = Array.from({ length: n }, (_, i) => q[i * 2 + o]).sort((x, y) => x - y), out: number[] = [v[0]]; for (const x of v) if (x - out[out.length - 1] > 7) out.push(x); out[out.length - 1] = v[v.length - 1]; return out; };
  const U = lines(0), V = lines(1), w = U.length - 1, h = V.length - 1; if (w < 1 || h < 1 || w * h > 400) return null;
  const P = new Float32Array(q), inn: boolean[] = [], done: boolean[] = []; let area = 0, got = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = inPoly(P, (U[i] + U[i + 1]) / 2, (V[j] + V[j + 1]) / 2); inn.push(k); done.push(false); if (k) area += (U[i + 1] - U[i]) * (V[j + 1] - V[j]); }
  const list: Rect[] = [];
  while (list.length < 5 && got < area * 0.97) {
    let best: Rect | null = null, bs = 0, cells: [number, number, number, number] = [0, 0, 0, 0];
    for (let i0 = 0; i0 < w; i0++) for (let j0 = 0; j0 < h; j0++) for (let i1 = i0; i1 < w; i1++) for (let j1 = j0; j1 < h; j1++) {
      const A = U[i1 + 1] - U[i0], B = V[j1 + 1] - V[j0]; let ok = true, fresh = 0;
      for (let j = j0; j <= j1 && ok; j++) for (let i = i0; i <= i1; i++) { if (!inn[j * w + i]) { ok = false; break; } if (!done[j * w + i]) fresh += (U[i + 1] - U[i]) * (V[j + 1] - V[j]); }
      if (!ok) break; if (Math.min(A, B) < 24 || fresh < area * 0.03) continue;
      const sc = fresh + A * B * 0.2; if (sc > bs) { bs = sc; best = { u0: U[i0], u1: U[i1 + 1], v0: V[j0], v1: V[j1 + 1] }; cells = [i0, i1, j0, j1]; }
    }
    if (!best) break;
    list.push(best); for (let j = cells[2]; j <= cells[3]; j++) for (let i = cells[0]; i <= cells[1]; i++) if (!done[j * w + i]) { done[j * w + i] = true; got += (U[i + 1] - U[i]) * (V[j + 1] - V[j]); }
  }
  return got > area * 0.85 ? { a, list } : null;
}

const EAVE = 4.5, LIP = 2.2;
/** One house into the geometries. False: not one this can build (raise() does it the old way). */
export function house(w: World, b: Bld, G: HouseGeos): boolean {
  const W = wings(b.pts); if (!W) return false;
  const R = (k: number) => hash(b.seed * 7 + k * 131 + 5), pick = (a: string[], k: number) => col(a[Math.floor(R(k) * a.length)]);
  const white = col('#ffffff'), wall = pick(STUCCO, 1).multiplyScalar(1.3), trim = pick(TRIM, 2), tiled = R(3) < 0.72, roof = pick(tiled ? TILE : SHINGLE, 4), RG = tiled ? G.tile : G.shingle;
  const pitch = tiled ? 0.34 + R(5) * 0.07 : 0.36 + R(5) * 0.12, half = Math.max(...W.list.map((r) => Math.min(r.u1 - r.u0, r.v1 - r.v0) / 2)), slope = Math.min(pitch, 38 / half);
  const base = b.base, top = base + Math.max(b.z - half * slope, 27), tall = top - base > 47, up = (top - base) / (tall ? 2 : 1);
  const ca = Math.cos(W.a), sa = Math.sin(W.a), at = (u: number, v: number, y: number) => [u * ca - v * sa, y, u * sa + v * ca], dir = (u: number, v: number, y: number) => [u * ca - v * sa, y, u * sa + v * ca];
  const street = streetWall(w, b), spot = garageSpot(w, b), would = spot ?? garageSpot(w, b, true), live = !!spot;

  // the roof: every wing has its own, and they run into each other
  const steep = Math.hypot(1, slope), S1 = tiled ? 1 / 48 : 1 / 58, S2 = tiled ? 1 / 56 : 1 / 34, cell = uvs('plain');
  for (const r of W.list) {
    const along = r.u1 - r.u0 >= r.v1 - r.v0, L0 = along ? r.u0 : r.v0, L1 = along ? r.u1 : r.v1, C0 = along ? r.v0 : r.u0, C1 = along ? r.v1 : r.u1, hw = (C1 - C0) / 2, mid = (C0 + C1) / 2, peak = top + hw * slope, low = top - EAVE * slope;
    const p = (l: number, c: number, y: number) => (along ? at(l, c, y) : at(c, l, y)), d = (l: number, c: number, y = 0) => (along ? dir(l, c, y) : dir(c, l, y));
    const faces = (l: number, c: number) => { const n = d(l, c); return !!street && n[0] * street.nx + n[2] * street.ny > 0.8; };
    const gable = [0, 1].map((e) => { const end = e ? L1 : L0, out = d(e ? 1 : -1, 0), q = p(end, mid, 0); const inner = inPoly(b.pts, q[0] + out[0] * 6, q[2] + out[2] * 6); return inner || (tiled ? faces(e ? 1 : -1, 0) && R(6) < 0.7 : true) ? 1 : 0; });
    const E0 = L0 - EAVE, E1 = L1 + EAVE, K0 = gable[0] ? E0 : L0 + hw, K1 = gable[1] ? E1 : L1 - hw, k0 = Math.min(K0, (L0 + L1) / 2), k1 = Math.max(K1, (L0 + L1) / 2);
    for (const s of [-1, 1]) {
      const c = s < 0 ? C0 - EAVE : C1 + EAVE, v = (y: number) => ((peak - y) / slope) * steep * -S2;
      RG.quad(p(E0, c, low), p(E1, c, low), p(k1, mid, peak), p(k0, mid, peak), roof, [E0 * S1, v(low), E1 * S1, v(low), k1 * S1, v(peak), k0 * S1, v(peak)], d(0, s, 1));
      G.parts.quad(p(E0, c, low - LIP), p(E1, c, low - LIP), p(E1, c, low + 0.3), p(E0, c, low + 0.3), trim, cell, d(0, s)); // fascia
      G.parts.quad(p(E0, c, low - LIP), p(E1, c, low - LIP), p(E1, s < 0 ? C0 : C1, low - LIP), p(E0, s < 0 ? C0 : C1, low - LIP), trim, cell, [0, -1, 0]); // soffit
    }
    for (const e of [0, 1]) {
      const E = e ? E1 : E0, end = e ? L1 : L0, k = e ? k1 : k0, o = e ? 1 : -1;
      if (gable[e]) {
        const u = (c: number) => c / 40, A = p(end, C0, top - 3), B = p(end, C1, top - 3), T = p(end, mid, peak - 0.6);
        G.stucco.quad(A, B, T, T, wall, [u(C0), 0, u(C1), 0, u(mid), hw * slope / 40, u(mid), hw * slope / 40], d(o, 0));
        for (const s of [-1, 1]) { const c = s < 0 ? C0 - EAVE : C1 + EAVE; G.parts.quad(p(E, c, low - LIP), p(E, mid, peak - LIP), p(E, mid, peak + 0.3), p(E, c, low + 0.3), trim, cell, d(o, 0)); G.parts.quad(p(E, c, low - LIP), p(E, mid, peak - LIP), p(end, mid, peak - LIP), p(end, c, low - LIP), trim, cell, [0, -1, 0]); }
        if (hw * slope > 13) { const y = top + hw * slope * 0.42, z = end + o * 0.5; G.parts.quad(p(z, mid - 3.5, y - 2.5), p(z, mid + 3.5, y - 2.5), p(z, mid + 3.5, y + 2.5), p(z, mid - 3.5, y + 2.5), wall.clone().multiplyScalar(0.55), cell, d(o, 0)); } // a vent
      } else {
        const v = (y: number) => ((peak - y) / slope) * steep * -S2;
        RG.quad(p(E, C0 - EAVE, low), p(E, C1 + EAVE, low), p(k, mid, peak), p(k, mid, peak), roof, [(C0 - EAVE) * S1, v(low), (C1 + EAVE) * S1, v(low), mid * S1, v(peak), mid * S1, v(peak)], d(o, 0, 1));
        G.parts.quad(p(E, C0 - EAVE, low - LIP), p(E, C1 + EAVE, low - LIP), p(E, C1 + EAVE, low + 0.3), p(E, C0 - EAVE, low + 0.3), trim, cell, d(o, 0));
        G.parts.quad(p(E, C0 - EAVE, low - LIP), p(E, C1 + EAVE, low - LIP), p(end, C1 + EAVE, low - LIP), p(end, C0 - EAVE, low - LIP), trim, cell, [0, -1, 0]);
      }
    }
    for (const s of [-1, 1]) RG.quad(p(k0, mid + s * 1.8, peak - 0.1), p(k1, mid + s * 1.8, peak - 0.1), p(k1, mid, peak + 1), p(k0, mid, peak + 1), roof.clone().multiplyScalar(0.85), [k0 * S1, 0.02, k1 * S1, 0.02, k1 * S1, 0.05, k0 * S1, 0.05], d(0, s, 1)); // the ridge
  }
  // whatever the wings leave open
  const ring: THREE.Vector2[] = []; for (let i = 0; i < b.pts.length; i += 2) ring.push(new THREE.Vector2(b.pts[i], b.pts[i + 1]));
  for (const t of THREE.ShapeUtils.triangulateShape(ring, [])) RG.tri([ring[t[0]].x, top - 0.4, ring[t[0]].y], [ring[t[1]].x, top - 0.4, ring[t[1]].y], [ring[t[2]].x, top - 0.4, ring[t[2]].y], roof, [0, 1, 0]);
  if (R(8) < 0.3) { const r = W.list[0], u = r.u0 + (r.u1 - r.u0) * 0.3, v = (r.v0 + r.v1) / 2 + (R(9) < 0.5 ? -7 : 7), h = top + half * slope + 5, c = [at(u - 5, v - 4, 0), at(u + 5, v - 4, 0), at(u + 5, v + 4, 0), at(u - 5, v + 4, 0)], m = at(u, v, 0); for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; G.stucco.quad([p[0], top, p[2]], [q[0], top, q[2]], [q[0], h, q[2]], [p[0], h, p[2]], wall, [0, 0, 0.25, 0, 0.25, 0.8, 0, 0.8], [(p[0] + q[0]) / 2 - m[0], 0, (p[2] + q[2]) / 2 - m[2]]); } G.parts.quad([c[0][0], h, c[0][2]], [c[1][0], h, c[1][2]], [c[2][0], h, c[2][2]], [c[3][0], h, c[3][2]], col('#55504a'), cell, [0, 1, 0]); }

  // the walls, and what's in them
  const floor = base - 6, WT = top + 1; let run = 0, door = false;
  const walls = wallsOf(b), isStreet = (q: { nx: number; ny: number }) => !!street && q.nx * street.nx + q.ny * street.ny > 0.9;
  const order = walls.map((q, i) => ({ q, i, f: isStreet(q) })).sort((a, c) => Number(c.f) - Number(a.f) || c.q.L - a.q.L);
  for (const { q, i, f } of order) {
    const { a, c, L, nx, ny } = q, vx = (c[0] - a[0]) / L, vy = (c[1] - a[1]) / L, n = [nx, 0, ny];
    const P = (s: number, y: number, o = 0) => [a[0] + vx * s + nx * o, y, a[1] + vy * s + ny * o];
    G.stucco.quad(P(0, floor), P(L, floor), P(L, WT), P(0, WT), wall, [run / 40, 0, (run + L) / 40, 0, (run + L) / 40, (WT - floor) / 40, run / 40, (WT - floor) / 40], n); run += L;
    /** A picture on the wall, standing out from it. */
    const put = (s: number, y: number, pw: number, ph: number, k: Cell, o: number, color: THREE.Color) => {
      const s0 = s - pw / 2, s1 = s + pw / 2, y1 = y + ph, e = uvs('plain'); G.parts.quad(P(s0, y, o), P(s1, y, o), P(s1, y1, o), P(s0, y1, o), color, flip(uvs(k), nx * vy - ny * vx), n);
      if (o < 0.4) return; const z = k === 'door' ? white : color;
      G.parts.quad(P(s0, y1, 0), P(s1, y1, 0), P(s1, y1, o), P(s0, y1, o), z, e, [0, 1, 0]); G.parts.quad(P(s0, y, 0), P(s0, y, o), P(s0, y1, o), P(s0, y1, 0), z, e, [-vx, 0, -vy]); G.parts.quad(P(s1, y, 0), P(s1, y, o), P(s1, y1, o), P(s1, y1, 0), z, e, [vx, 0, vy]);
    };
    const board = (s0: number, s1: number, y0: number, y1: number, o: number, color = trim) => { G.parts.quad(P(s0, y0, o), P(s1, y0, o), P(s1, y1, o), P(s0, y1, o), color, cell, n); G.parts.quad(P(s0, y1, 0), P(s1, y1, 0), P(s1, y1, o), P(s0, y1, o), color, cell, [0, 1, 0]); G.parts.quad(P(s0, y0, 0), P(s0, y0, o), P(s0, y1, o), P(s0, y1, 0), color, cell, [-vx, 0, -vy]); G.parts.quad(P(s1, y0, 0), P(s1, y0, o), P(s1, y1, o), P(s1, y1, 0), color, cell, [vx, 0, vy]); };
    const taken: [number, number][] = [], free = (s0: number, s1: number) => s0 > 2.5 && s1 < L - 2.5 && taken.every(([x, y]) => s1 < x || s0 > y);
    if (would && L > 34) { // is the garage in this one?
      const g0 = (would.a[0] - a[0]) * nx + (would.a[1] - a[1]) * ny, along = (would.a[0] - a[0]) * vx + (would.a[1] - a[1]) * vy, gx = (would.c[0] - would.a[0]) * vx + (would.c[1] - would.a[1]) * vy;
      if (Math.abs(g0) < 2 && Math.abs(Math.abs(gx) - L) < 3) for (const D of would.doors) {
        const s = (k: number) => along + Math.sign(gx) * k * 10, lo = Math.min(s(D.v0), s(D.v1)), hi = Math.max(s(D.v0), s(D.v1)); taken.push([lo - 4, hi + 4]);
        if (live || would.own!.work) continue; // (those that open are drawn by garageFronts.ts)
        const m = (lo + hi) / 2, two = D.v1 - D.v0 > 3, gh = DOORS.two.h * 10; put(m, base - 1, hi - lo, gh + 1, two ? 'two' : 'one', 0.15, pick(GARAGE, 10));
        board(lo - 2, lo, base - 2, base + gh + 2.4, 0.9); board(hi, hi + 2, base - 2, base + gh + 2.4, 0.9); board(lo - 2, hi + 2, base + gh, base + gh + 2.6, 1);
        const far = Math.min(would.own!.street, 200), N = Math.max(2, Math.ceil(far / 14)); // its drive
        for (let t = 0; t < N; t++) { const o0 = (far * t) / N, o1 = (far * (t + 1)) / N, H = (k: number, o: number) => { const p = P(k, 0, o); return heightAt(w, p[0], p[2]) + 2.4; }, e0 = lo - 2, e1 = hi + 2; G.drive.quad(P(e0, H(e0, o0), o0), P(e1, H(e1, o0), o0), P(e1, H(e1, o1), o1), P(e0, H(e0, o1), o1), col('#d4d0c6'), [0, o0 / 60, (e1 - e0) / 60, o0 / 60, (e1 - e0) / 60, o1 / 60, 0, o1 / 60], [0, 1, 0]); }
      }
    }
    if (f && !door && L > 17) { // the front door
      for (const t of [0.5, 0.28, 0.72, 0.15, 0.85]) { const s = L * t; if (!free(s - 7.5, s + 7.5)) continue;
        door = true; taken.push([s - 9, s + 9]); const y = base + 0.6; put(s, y, 9.4, 20.6, 'door', 0.5, pick(DOOR, 11)); board(s - 6.6, s - 4.7, y - 1, y + 22.4, 1); board(s + 4.7, s + 6.6, y - 1, y + 22.4, 1); board(s - 6.6, s + 6.6, y + 20.6, y + 22.6, 1.1);
        if (free(s + 9, s + 12)) G.parts.quad(P(s + 9.2, y + 15, 1), P(s + 11, y + 15, 1), P(s + 11, y + 18, 1), P(s + 9.2, y + 18, 1), white, uvs('lamp'), n);
        const st = (o: number, yy: number) => [P(s - 9, yy, 0), P(s + 9, yy, 0), P(s + 9, yy, o), P(s - 9, yy, o)], Q = st(13, base + 0.7); G.drive.quad(Q[0], Q[1], Q[2], Q[3], col('#cfcac0'), [0, 0, 0.3, 0, 0.3, 0.2, 0, 0.2], [0, 1, 0]); G.drive.quad(P(s - 9, floor, 13), P(s + 9, floor, 13), P(s + 9, base + 0.7, 13), P(s - 9, base + 0.7, 13), col('#b9b4aa'), [0, 0, 0.3, 0, 0.3, 0.1, 0, 0.1], n);
        break; }
    }
    const win = R(20 + i), every = f ? 34 + R(12) * 12 : win < 0.5 ? 44 : 60;
    for (let fl = 0; fl < (tall ? 2 : 1); fl++) {
      const y = base + fl * up, N = Math.floor((L - 8) / every) || (L > 17 ? 1 : 0);
      for (let t = 0; t < N; t++) {
        const s = (L * (t + 0.5)) / N, r = R(40 + i * 16 + t * 3 + fl * 7); if (!f && r < 0.18) continue;
        const room = L / N, k: Cell = !f && !fl && r > 0.86 && room > 24 ? 'slider' : r < 0.3 || room < 24 ? (r < 0.1 && !f ? 'small' : 'tall') : 'wide', [pw, ph, sill] = k === 'wide' ? [19, 14, 8.5] : k === 'tall' ? [10, 15.8, 7] : k === 'small' ? [8, 6.2, 15] : [20, 21, 0.4];
        const ok = fl ? s - pw / 2 > 2.5 && s + pw / 2 < L - 2.5 : free(s - pw / 2 - 1, s + pw / 2 + 1); if (!ok || y + sill + ph > top - 1) continue;
        put(s, y + sill, pw, ph, k, 0.8, white); if (!fl && k === 'slider') taken.push([s - 11, s + 11]);
      }
    }
    if (tall && up > 27 && (f || R(13) < 0.4)) board(0, L, base + up - 1.6, base + up + 0.4, 0.6);
    if (f) for (let s = 6 + R(60 + i) * 14, k = 0; s < L - 4 && k < 6; s += 11 + R(70 + i * 9 + k) * 22, k++) { if (!free(s - 5, s + 5)) continue; const o = 6 + R(90 + i + k) * 5, p = P(s, 0, o); shrub(G.shrub, p[0], heightAt(w, p[0], p[2]), p[2], 3.2 + R(80 + i * 5 + k) * 3.4, 4.5 + R(81 + i * 3 + k) * 6, col(LEAF[Math.floor(R(82 + k + i) * LEAF.length)])); }
  }
  return true;
}
/** Pictures read left to right from outside, whichever way the outline runs. */
const flip = (u: number[], s: number) => (s > 0 ? u : [u[2], u[1], u[0], u[3], u[6], u[5], u[4], u[7]]);
function shrub(g: Geo, x: number, y: number, z: number, r: number, h: number, c: THREE.Color) {
  const N = 7, ring = [[0.9, 0], [1.08, 0.5], [0.66, 0.88], [0.05, 1]], dark = c.clone().multiplyScalar(0.55), J = (i: number, k: number) => 0.85 + 0.3 * hash(Math.floor(x * 3 + z) + i * 17 + k * 5);
  const pt = (i: number, k: number) => { const t = ((i % N) / N) * 6.2832, q = ring[k][0] * r * J(i % N, k); return [x + Math.cos(t) * q, y - 1 + ring[k][1] * (h + 1) * (k ? J(i % N, k + 9) : 1), z + Math.sin(t) * q]; };
  for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) { const t = ((i + 0.5) / N) * 6.2832; g.quad(pt(i, k), pt(i + 1, k), pt(i + 1, k + 1), pt(i, k + 1), k ? c : dark, [i / 2, k / 2, (i + 1) / 2, k / 2, (i + 1) / 2, (k + 1) / 2, i / 2, (k + 1) / 2], [Math.cos(t), k * 0.5, Math.sin(t)]);
    for (let q = g.p.length - 18; q < g.p.length; q += 3) { const a = (g.p[q] - x) / r, e = (g.p[q + 1] - y - h * 0.3) / h, d = (g.p[q + 2] - z) / r, l = Math.hypot(a, e, d) || 1; g.n[q] = a / l; g.n[q + 1] = e / l; g.n[q + 2] = d / l; } } // round, not faceted
}
