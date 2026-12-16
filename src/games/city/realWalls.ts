/**
 * Rebuilt blocks: real houses, streets and yards from 360° street photos (Mapillary contributors, CC-BY-SA), in place
 * of the photo scan's melted ones. An area (scripts/rocklin/walls_export.py) holds each photographed wall, plain solids
 * closing the houses behind them (their own colour), their roofs as measured, the ground as texture tiles on the measured
 * heights, the parked cars the photos show, and the zone where all of it replaces the scan.
 *
 * The list is INDEX: [{ url, centre: [x, z], radius }]. In dev it comes from scripts/rocklin/raw/walls/game/;
 * live from public/city/v1/walls/ (cached for a year: new file names when an area changes) and /walls/index.json.
 */
import * as THREE from 'three';
import { CITY } from './assets';
import type { Dresser } from './garage3d';
import { cuttable } from './holes';
import type { PhotoReal } from './photoreal';

/** What stands round the rebuilt blocks: Google's scan, or the drawn city (DrawnScan). */
type Round = Pick<PhotoReal, 'setCut' | 'adopt' | 'floorBelow'>;

const BASE = `${CITY}walls/`;
const INDEX = '/walls/index.json';
const LOAD = 2000, DROP = 2600; // load an area within 200 m of its edge, drop it past 260 m
const FULL = 300, LESS = 1200;  // the two nearest, within 30 m: full-size pictures; half-size again past 120 m
const CELL = 2.5, MASK = 4096;  // where the scan is hidden: 25 cm cells, 1 km across, round the player
const ROOF_CELL = 5;            // the roof grids' step, 50 cm
const GROUND_UP = 0.2;          // its ground sits 2 cm over the measured heights
const RIM = 70, RIM_MAX = 9;    // where a street runs on into the scan, our ground meets the scan's height over 7 m; more than 90 cm off isn't road
const STAND = 10;               // things up to this many zone cells (2.5 m) past its edge still stand on it

type Cars = [number, number, number, string][]; // x, z, heading, colour
interface AreaRef { url: string; centre: [number, number]; radius: number }
interface Zone { x0: number; z0: number; cell: number; nx: number; nz: number; runs: number[] }
interface AreaData {
  name: string; pages: string[]; lite: string[]; cars: Cars;
  walls: { p: number; a: [number, number]; c: [number, number]; y0: number; y1: number; uv: [number, number, number, number] }[];
  solids: number[][]; // r, g, b, then 3 or 4 corners
  fences?: number[][]; // height, r, g, b, then a post every 2.4 m: x, ground, z
  /** Measured roofs: grids of heights (cm over y, -1 for none) in each house's own axes, coloured from one aerial picture. */
  roofs: { map: string; rect: [number, number, number, number]; tiles: { o: [number, number]; u: [number, number]; n: [number, number]; y: number; h: number[]; skip: number[] }[] } | null;
  ground: { order: number; size: number; tiles: [number, number][]; plain?: number[]; zone: Zone }; // plain: tiles with only the aerial photo's colours
}
interface Area {
  ref: AreaRef; group: THREE.Group; zone: Zone; hide: Uint8Array; stand: Uint8Array; mats: THREE.MeshBasicMaterial[]; full: boolean;
  tiles: THREE.BufferGeometry[]; rim: [number, number][]; // rim: street edges still to measure
  order: number; soil: THREE.MeshBasicMaterial[]; // the ground's
}

/** Don't draw this material inside these rooms (pairs: centre x, z and heading; half sizes, lowest and highest). */
function carve(m: THREE.Material, rooms: THREE.Vector4[]) {
  if (!rooms.length) return;
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m), n = rooms.length / 2;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.carve = { value: rooms };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarve;').replace('#include <project_vertex>', '#include <project_vertex>\nvCarve = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCarve; uniform vec4 carve[${rooms.length}];`)
      .replace(/void\s+main\s*\(\s*\)\s*\{/, (v) => `${v}\nfor (int i = 0; i < ${n}; i++) { vec4 at = carve[2 * i], half4 = carve[2 * i + 1]; vec2 d = vCarve.xz - at.xy;
  if (abs(dot(d, at.zw)) < half4.x && abs(d.y * at.z - d.x * at.w) < half4.y && vCarve.y > half4.z && vCarve.y < half4.w) discard; }`);
  };
  m.customProgramCacheKey = () => `${key()}|carve${n}`;
}

export class RealWalls {
  /** The garages that open: their doors come out of the walls, their rooms out of everything else. Set before the first update. */
  dress: Dresser | null = null;
  readonly group = new THREE.Group();
  /** Told each area's parked cars as it loads. */
  onCars: (name: string, cars: Cars) => void = () => {};
  private areas = new Map<string, Area>();
  private pending = new Set<string>();
  /** Street edges measured: x, z, how far the scan is above us. One list for all areas: where two meet, their ground must be at the same height. */
  private met: [number, number, number][] = [];
  private cut: THREE.DataTexture;
  private cutAt = new THREE.Vector4(1e9, 1e9, MASK * CELL, MASK * CELL);
  private dirty = false;
  private loader = new THREE.TextureLoader();

  private constructor(private gl: THREE.WebGLRenderer, private light: boolean, private heightAt: (x: number, z: number) => number, private road: (x: number, z: number) => boolean, private list: AreaRef[]) { this.group.name = 'real-walls';
    const n = MASK / this.step;
    this.cut = new THREE.DataTexture(new Uint8Array(n * n), n, n, THREE.RedFormat);
  }
  private get step() { return this.light ? 2 : 1; }
  /** Blocks on their way that aren't here in any form yet. */
  get coming() { return [...this.pending].some((u) => !this.areas.has(u)); }

  static async create(gl: THREE.WebGLRenderer, light: boolean, heightAt: (x: number, z: number) => number, road: (x: number, z: number) => boolean): Promise<RealWalls | null> {
    const res = await fetch(INDEX).catch(() => null);
    const list = res?.ok ? await res.json().catch(() => null) : null;
    return Array.isArray(list) && list.length ? new RealWalls(gl, light, heightAt, road, list) : null;
  }

  /** Per frame: load and drop areas near (x, z), and hide the scan where they stand. */
  update(x: number, z: number, photo: Round) {
    const near = this.list.map((ref) => ({ ref, d: Math.hypot(x - ref.centre[0], z - ref.centre[1]) - ref.radius })).sort((a, b) => a.d - b.d);
    near.forEach(({ ref, d }, i) => {
      const have = this.areas.get(ref.url);
      if (have && d > DROP) return this.drop(have);
      if (d > LOAD || this.pending.has(ref.url)) return;
      const full = !this.light && i < 2 && d < (have?.full ? LESS : FULL);
      if (!have || full !== have.full) void this.load(ref, photo, full);
    });
    this.meet(x, z, photo);
    const c = this.cutAt, half = (MASK * CELL) / 2;
    if (!this.dirty && Math.hypot(x - c.x - half, z - c.y - half) < 1000) return;
    if (!this.areas.size && !this.dirty) return;
    this.dirty = false;
    c.x = Math.round(x / 10) * 10 - half; c.y = Math.round(z / 10) * 10 - half; // zones start on whole metres
    const out = this.cut.image.data as Uint8Array, s = this.step, n = MASK / s;
    out.fill(0);
    for (const { zone: Z, hide, group } of this.areas.values()) {
      const i0 = Math.round((Z.x0 - c.x) / CELL), j0 = Math.round((Z.z0 - c.y) / CELL);
      group.visible = i0 >= 0 && j0 >= 0 && i0 + Z.nx <= MASK && j0 + Z.nz <= MASK; // the scan can be hidden under all of it
      if (group.visible) for (let j = (s - (j0 % s)) % s; j < Z.nz; j += s) for (let i = (s - (i0 % s)) % s; i < Z.nx; i += s) if (hide[j * Z.nx + i]) out[((j0 + j) / s) * n + (i0 + i) / s] = 255;
    }
    this.cut.needsUpdate = true;
    photo.setCut(this.cut, c);
  }

  /** Measure the scan's road where ours ends, a few places a frame, and bend our ground to it there. */
  private meet(x: number, z: number, photo: Round) {
    let left = 4;
    for (const a of this.areas.values()) {
      if (!a.group.visible || !a.rim.length) continue;
      const k = a.rim.findIndex(([px, pz]) => Math.hypot(px - x, pz - z) < 900); // near enough for the scan's sharp tiles
      if (k < 0) continue;
      const fresh: [number, number, number][] = [];
      for (let i = k; i < a.rim.length && left > 0; i++) {
        const [px, pz] = a.rim[i];
        if (Math.hypot(px - x, pz - z) >= 900) continue;
        a.rim.splice(i--, 1);
        if (this.inZone(px, pz) || this.met.some(([mx, mz]) => Math.hypot(mx - px, mz - pz) < 5)) continue; // the next rebuilt block, not the scan; or measured before
        const y = this.heightAt(px, pz) + GROUND_UP, f = photo.floorBelow(px, y + 12, pz, 30); left--;
        if (f !== null && Math.abs(f - y) < RIM_MAX) fresh.push([px, pz, f - y]);
      }
      this.met.push(...fresh);
      this.relay(fresh);
    }
  }
  /** Lay the ground again round these places. */
  private relay(at: [number, number, number][]) {
    if (at.length) for (const a of this.areas.values()) for (const g of a.tiles) {
      const s = g.boundingSphere!;
      if (at.some(([px, pz]) => Math.hypot(px - s.center.x, pz - s.center.z) < s.radius + RIM)) this.lay(g);
    }
  }
  /** Is (x, z) in a block that stands here now? */
  inZone(x: number, z: number) {
    for (const { zone: Z, hide } of this.areas.values()) {
      const i = Math.floor((x - Z.x0) / Z.cell), j = Math.floor((z - Z.z0) / Z.cell);
      if (i >= 0 && j >= 0 && i < Z.nx && j < Z.nz && hide[j * Z.nx + i]) return true;
    }
    return false;
  }
  /** How far the ground at (x, z) is bent to meet the scan's road. */
  private bend(x: number, z: number): number {
    let w = 0, s = 0, near = RIM;
    for (const [px, pz, d] of this.met) {
      const r = Math.hypot(px - x, pz - z);
      if (r >= RIM) continue;
      const k = (1 - r / RIM) ** 4; w += k; s += k * d; near = Math.min(near, r);
    }
    if (!w) return 0;
    const t = Math.min(1, (1 - near / RIM) * 1.2);
    return (s / w + 0.2) * t * t * (3 - 2 * t); // 2 cm over it, so the faded edge shows
  }
  private lay(g: THREE.BufferGeometry) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, this.heightAt(p.getX(i), p.getZ(i)) + GROUND_UP + this.bend(p.getX(i), p.getZ(i)));
    p.needsUpdate = true; g.computeBoundingSphere();
  }

  private async load(ref: AreaRef, photo: Round, full: boolean) {
    this.pending.add(ref.url);
    try {
      const D = (await (await fetch(BASE + ref.url)).json()) as AreaData, g = D.ground, at = BASE + ref.url.replace(/[^/]*$/, ''); // each release has its own folder: the files are cached for a year
      const tex = async (f: string) => {
        const t = await this.loader.loadAsync(at + f);
        t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(this.light ? 4 : 16, this.gl.capabilities.getMaxAnisotropy());
        return t;
      };
      const grain = async (f: string) => { // surface detail as brightness: half grey leaves the colour alone
        const t = await tex(f); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.channel = 1; t.needsUpdate = true;
        return { lightMap: t, lightMapIntensity: 2 * Math.PI };
      };
      const [stucco, tile, soil, grit, roofMap] = await Promise.all([grain('grain_stucco.webp'), grain('grain_tile.webp'), g.plain?.length ? grain('grain_soil.webp') : {}, grain('grain_grit.webp'), D.roofs ? tex(D.roofs.map) : null]);
      const [pages, tiles] = await Promise.all([
        Promise.all((full ? D.pages : D.lite).map(tex)),
        Promise.all(g.tiles.map((_, k) => tex(`${D.name}${full ? '' : '_lite'}_g${k}.webp`))),
      ]);
      const group = new THREE.Group(), mats: THREE.MeshBasicMaterial[] = [];
      const rooms = this.dress?.rooms(D.name, D.walls, (x, z) => this.heightAt(x, z) + GROUND_UP) ?? [];
      const paint = (p: THREE.MeshBasicMaterialParameters, solid: boolean, cut = true) => {
        const m = new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, ...p });
        photo.adopt(m, solid); // time-of-day tint and the sun's shadows, like the scan
        if (cut) { carve(m, rooms); cuttable(m); }
        mats.push(m); return m;
      };
      const add = (geo: THREE.BufferGeometry, p: THREE.MeshBasicMaterialParameters, solid = true) => {
        const mesh = new THREE.Mesh(geo, paint(p, solid)); mesh.castShadow = solid; group.add(mesh); return mesh;
      };
      pages.forEach((map, p) => {
        const pos: number[] = [], uv: number[] = [], idx: number[] = [];
        const opens: number[] = [];
        D.walls.forEach((w, wi) => {
          if (w.p !== p) return;
          const cuts = this.dress?.cuts(D.name, wi) ?? null, L = Math.hypot(w.c[0] - w.a[0], w.c[1] - w.a[1]), H = w.y1 - w.y0, [u0, v0, u1, v1] = w.uv;
          if (cuts) opens.push(wi);
          // one piece; or, with doors to leave out, a grid along their edges (so the pieces meet without cracks)
          const xs = [0, ...(cuts ?? []).flatMap((d) => [d.v0 / L, d.v1 / L]), 1], ys = [0, ...new Set((cuts ?? []).map((d) => d.top / H).sort((a, b) => a - b)), 1];
          const b = pos.length / 3, n = xs.length;
          for (const t of ys) for (const s of xs) { pos.push(w.a[0] + (w.c[0] - w.a[0]) * s, w.y0 + H * t, w.a[1] + (w.c[1] - w.a[1]) * s); uv.push(u0 + (u1 - u0) * s, v0 + (v1 - v0) * t); }
          for (let j = 0; j + 1 < ys.length; j++) for (let i = 0; i + 1 < n; i++) {
            if (cuts?.some((d) => d.v0 / L < xs[i + 1] - 1e-6 && d.v1 / L > xs[i] + 1e-6 && d.top / H > ys[j] + 1e-6)) continue;
            const q = b + j * n + i; idx.push(q, q + 1, q + n + 1, q, q + n + 1, q + n);
          }
        });
        const geo = new THREE.BufferGeometry().setIndex(idx);
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        add(geo, { map, alphaTest: 0.5 });
        if (!opens.length) return;
        const doors = paint({ map, alphaTest: 0.5 }, true, false); // (a door rolls up into the room)
        for (const wi of opens) { const o = this.dress!.hang(D.name, wi, doors, D.walls[wi].uv); if (o) group.add(o); }
      });
      const photos = new Map<number, THREE.Material>();
      const photo1 = (p: number) => { let m = photos.get(p); if (!m) photos.set(p, (m = paint({ map: pages[p], alphaTest: 0.5 }, true, false))); return m; };
      {
        const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [], c = new THREE.Color();
        for (const s of D.solids) {
          const b = pos.length / 3, n = (s.length - 3) / 3;
          c.setRGB(s[0] / 255, s[1] / 255, s[2] / 255, THREE.SRGBColorSpace);
          const dx = s[6] - s[3], dz = s[8] - s[5], l = Math.hypot(dx, dz) || 1; // along the wall, for the stucco (4 m)
          for (let k = 0; k < n; k++) { uv.push((s[3 + k * 3] * dx + s[5 + k * 3] * dz) / l / 40, s[4 + k * 3] / 40); pos.push(s[3 + k * 3], s[4 + k * 3], s[5 + k * 3]); col.push(c.r, c.g, c.b); if (k > 1) idx.push(b, b + k - 1, b + k); }
        }
        const geo = new THREE.BufferGeometry().setIndex(idx);
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv, 2));
        add(geo, { vertexColors: true, ...stucco });
      }
      if (D.fences?.length) { // two faces 5 cm apart and a top
        const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [], c = new THREE.Color();
        for (const [h, cr, cg, cb, ...q] of D.fences) for (let k = 0; k + 5 < q.length; k += 3) {
          const [x0, y0, z0, x1, y1, z1] = q.slice(k, k + 6);
          if (this.dress?.onDrive((x0 + x1) / 2, (z0 + z1) / 2)) continue; // a garage's drive stays clear
          const l = Math.hypot(x1 - x0, z1 - z0) || 1, nx = (z1 - z0) / l / 4, nz = (x0 - x1) / l / 4;
          const quad = (shade: number, ...p: number[][]) => {
            const b = pos.length / 3; c.setRGB(cr * shade / 255, cg * shade / 255, cb * shade / 255, THREE.SRGBColorSpace);
            for (const [x, y, z, u, v] of p) { pos.push(x, y, z); uv.push(u * l / 24 + k / 3, v); col.push(c.r, c.g, c.b); }
            idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
          };
          for (const s of [1, -1]) quad(0.94 + 0.1 * s * Math.sign(nz || 1), [x0 + nx * s, y0 - 2, z0 + nz * s, 0, 0], [x1 + nx * s, y1 - 2, z1 + nz * s, 1, 0], [x1 + nx * s, y1 + h, z1 + nz * s, 1, 0.995], [x0 + nx * s, y0 + h, z0 + nz * s, 0, 0.995]);
          quad(1.1, [x0 + nx, y0 + h, z0 + nz, 0, 0.9], [x1 + nx, y1 + h, z1 + nz, 1, 0.9], [x1 - nx, y1 + h, z1 - nz, 1, 0.91], [x0 - nx, y0 + h, z0 - nz, 0, 0.91]);
        }
        const geo = new THREE.BufferGeometry().setIndex(idx);
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv, 2));
        add(geo, { vertexColors: true, ...(await grain('grain_fence.webp')) });
      }
      if (D.roofs && roofMap) {
        const pos: number[] = [], uv: number[] = [], uv1: number[] = [], idx: number[] = [], [rx, rz, rw, rh] = D.roofs.rect, S = ROOF_CELL;
        for (const t of D.roofs.tiles) {
          const [nx, nz] = t.n, [ux, uz] = t.u, skip = new Set(t.skip);
          for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
            const q = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i].map((k) => t.h[k]);
            if (Math.min(...q) < 0 || skip.has(j * (nx - 1) + i)) continue;
            const b = pos.length / 3, gi = (q[1] + q[2] - q[0] - q[3]) / (20 * S), gj = (q[2] + q[3] - q[0] - q[1]) / (20 * S);
            [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].forEach(([a, c], k) => {
              const x = t.o[0] + (ux * a - uz * c) * S, z = t.o[1] + (uz * a + ux * c) * S;
              pos.push(x, t.y + q[k] / 10, z); uv.push((x - rx) / rw, 1 - (z - rz) / rh);
              const up = Math.abs(gi) > Math.abs(gj); // tile rows run level, their lips downhill
              uv1.push((up ? c : a) * S / 12, (up ? a * Math.sign(gi) * Math.hypot(1, gi) : c * (Math.sign(gj) || 1) * Math.hypot(1, gj)) * S / 13.6);
            });
            if (Math.abs(q[0] - q[2]) > Math.abs(q[1] - q[3])) idx.push(b, b + 2, b + 1, b, b + 3, b + 2); else idx.push(b, b + 3, b + 1, b + 1, b + 3, b + 2);
          }
        }
        const geo = new THREE.BufferGeometry().setIndex(idx);
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
        add(geo, { map: roofMap, ...tile });
      }
      const old = this.areas.get(ref.url), area: Area = { ref, group, zone: g.zone, hide: new Uint8Array(0), stand: new Uint8Array(0), mats, full, tiles: [], rim: [], order: g.order, soil: [] };
      g.tiles.forEach(([x0, z0], k) => {
        const geo = new THREE.PlaneGeometry(g.size, g.size, 24, 24).rotateX(-Math.PI / 2).translate(x0 + g.size / 2, 0, z0 + g.size / 2), p = geo.getAttribute('position');
        // every block's ground on the very same points: where two overlap, which is in front must not depend on rounding
        for (let i = 0, s = g.size / 24; i < p.count; i++) p.setXYZ(i, Math.round(p.getX(i) / s) * s, 0, Math.round(p.getZ(i) / s) * s);
        this.lay(geo); area.tiles.push(geo);
        const plain = g.plain?.includes(k), fine = plain ? 40 : 20; // the aerial photo's colours need grass, the street photos' only grit
        geo.setAttribute('uv1', new THREE.Float32BufferAttribute(Float32Array.from({ length: p.count * 2 }, (_, i) => (i % 2 ? p.getZ(i >> 1) - z0 : p.getX(i >> 1) - x0) / fine), 2));
        const mesh = add(geo, { ...(plain ? soil : grit), map: tiles[k], transparent: true, alphaTest: 0.02, polygonOffset: true, polygonOffsetFactor: -1 }, false);
        area.soil.push(mesh.material as THREE.MeshBasicMaterial);
        mesh.renderOrder = -5 - g.order / 100; // its edges fade over the scan's streets and the next blocks' ground: before anything else see-through
      });
      const z = g.zone, n = z.nx * z.nz, hide = new Uint8Array(n), stand = new Uint8Array(n), row = new Uint8Array(n);
      for (let k = 0, at = 0; k < z.runs.length; at += z.runs[k++]) if (k % 2) hide.fill(255, at, at + z.runs[k]);
      // the zone grown by STAND cells, along the rows, then down the columns
      for (let j = 0; j < z.nz; j++) for (let i = 0, left = 0; i < z.nx + STAND; i++) { if (i < z.nx && hide[j * z.nx + i]) left = 2 * STAND + 1; if (left-- > 0 && i >= STAND) row[j * z.nx + i - STAND] = 1; }
      for (let i = 0; i < z.nx; i++) for (let j = 0, left = 0; j < z.nz + STAND; j++) { if (j < z.nz && row[j * z.nx + i]) left = 2 * STAND + 1; if (left-- > 0 && j >= STAND) stand[(j - STAND) * z.nx + i] = 1; }
      if (old) area.rim = old.rim;
      else for (let j = 2; j < z.nz - 2; j += 2) for (let i = 2; i < z.nx - 2; i += 2) { // where a street leaves the zone, every 1.5 m
        const q = j * z.nx + i, d = hide[q] && [[2, 0], [-2, 0], [0, 2], [0, -2]].find(([dx, dz]) => !hide[q + dx + dz * z.nx]);
        if (!d) continue;
        const px = z.x0 + (i + d[0] + 0.5) * z.cell, pz = z.z0 + (j + d[1] + 0.5) * z.cell;
        if (this.road(px, pz) && !area.rim.some(([a, b]) => Math.hypot(a - px, b - pz) < 15)) area.rim.push([px, pz]);
      }
      if (old) this.drop(old);
      group.visible = !!old?.group.visible; // a new one shows once the scan is hidden there (update)
      this.group.add(group);
      this.dirty = true;
      area.hide = hide; area.stand = stand;
      this.areas.set(ref.url, area);
      // where two areas' ground overlaps, the lower order fades out over the other: drawn later, and clearly in front (rounding is worth a few units)
      [...this.areas.values()].sort((a, b) => b.order - a.order).forEach((a, i) => a.soil.forEach((m) => { m.polygonOffsetUnits = -40 - 20 * i; }));
      const gone = this.met.filter(([x, z]) => this.inZone(x, z)); // the scan was measured there before this area replaced it
      if (gone.length) { this.met = this.met.filter((m) => !gone.includes(m)); this.relay(gone); }
      this.dress?.stands(D.name, { walls: D.walls, photo: photo1, ground: (x, z) => this.heightAt(x, z) + GROUND_UP });
      this.onCars(D.name, D.cars);
    } catch (err) {
      console.warn('Rebuilt block unavailable', ref.url, err);
    } finally {
      this.pending.delete(ref.url);
    }
  }

  private drop(a: Area) {
    this.group.remove(a.group);
    a.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of a.mats) { m.map?.dispose(); m.lightMap?.dispose(); m.dispose(); }
    this.areas.delete(a.ref.url);
    this.dirty = true;
  }

  /** The rebuilt ground's height at (x, z), up to 2.5 m past its edge; null beyond, where the scan's ground shows. */
  groundAt(x: number, z: number): number | null {
    for (const a of this.areas.values()) {
      const i = Math.floor((x - a.zone.x0) / a.zone.cell), j = Math.floor((z - a.zone.z0) / a.zone.cell);
      if (a.group.visible && i >= 0 && j >= 0 && i < a.zone.nx && j < a.zone.nz && a.stand[j * a.zone.nx + i]) return this.heightAt(x, z) + GROUND_UP + (this.met.length ? this.bend(x, z) : 0);
    }
    return null;
  }
}
