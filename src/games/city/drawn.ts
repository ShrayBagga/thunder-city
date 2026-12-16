/**
 * The city drawn from the map itself, without Google's: ground (under real aerial photos), streets, water, rails and
 * buildings. Works on any piece of the map. Everything is built in squares round the player, a little each frame, and
 * thrown away behind them: the whole town at once took over a gigabyte while loading.
 */
import * as THREE from 'three';
import { CITY } from './assets';
import { isLightDevice } from './device';
import { Geo, col, hash } from './parts3d';
import { toLL, toXY } from './place';
import { house, houseGeos, type HouseMats } from './houses';
import { edgePoint, heightAt, inPoly, type Bld, type Edge, type World } from './rocklin';

export type Facade = 'house' | 'apt' | 'shop' | 'civic' | 'ind' | 'tower';
export interface DrawnMats {
  ground: THREE.MeshStandardMaterial; road: THREE.MeshStandardMaterial; walk: THREE.Material; marks: THREE.Material; concrete: THREE.Material;
  water: THREE.Material; rail: THREE.Material; grass: THREE.Texture; paved: THREE.Texture; walls: Record<Facade, THREE.MeshStandardMaterial>; roof: THREE.Material; flat: THREE.Material;
  /** Detailed houses (houses.ts), for the AI city look only. */
  home?: HouseMats;
}
const PHOTO = 9600, STREETS = 4000, HOUSES = PHOTO / 3; // sides of the squares
const P = { x: 0, y: 0, a: 0, h: 0 };

/** Half the width of the widest street at a junction. */
export function nodeR(w: World, n: number) {
  let r = 0;
  for (const ei of w.nodes[n].edges) r = Math.max(r, w.edges[ei].w / 2);
  return r;
}

/** Without internet, the rebuilt blocks (realWalls.ts) stand in the drawn city instead of Google's scan: it makes room for them. */
export class DrawnScan {
  private mats = new Set<THREE.MeshBasicMaterial>();
  private cut = { cutMask: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture }, cutRect: { value: new THREE.Vector4(1e9, 1e9, 1, 1) } };
  constructor(private floor: (x: number, z: number) => number, private shade: (m: THREE.Material, form: boolean) => void) { this.cut.cutMask.value.needsUpdate = true; }
  setCut(tex: THREE.Texture | null, rect?: THREE.Vector4) { if (tex) this.cut.cutMask.value = tex; if (!tex) this.cut.cutRect.value.x = 1e9; else if (rect) this.cut.cutRect.value.copy(rect); }
  adopt(m: THREE.Material, form = false) { this.mats.add(m as THREE.MeshBasicMaterial); this.shade(m, form); }
  floorBelow(x: number, _y: number, z: number) { return this.floor(x, z); }
  /** The photos already hold daylight: darker and warmer with the time of day. */
  light(night: number, gold: number) { const k = 0.2 + 0.8 * (1 - night); for (const m of this.mats) m.color.setRGB(k, k * (1 - gold * 0.12), k * (1 - gold * 0.25) * (1 + night * 0.25)); }
  /** Don't draw this material where a rebuilt block stands. */
  mask<M extends THREE.Material>(m: M): M {
    const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      Object.assign(sh.uniforms, this.cut);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vCutXZ;').replace('#include <project_vertex>', '#include <project_vertex>\nvCutXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vCutXZ; uniform sampler2D cutMask; uniform vec4 cutRect;')
        .replace(/void\s+main\s*\(\s*\)\s*\{/, (v) => `${v}\n{ vec2 q = (vCutXZ - cutRect.xy) / cutRect.zw; if (q.x > 0.0 && q.y > 0.0 && q.x < 1.0 && q.y < 1.0 && texture2D(cutMask, q).r > 0.5) discard; }`);
    };
    m.customProgramCacheKey = () => key() + '|cut';
    m.needsUpdate = true;
    return m;
  }
}

interface Square { x0: number; y0: number; x1: number; y1: number; built: THREE.Mesh[] | null }
interface Streets extends Square { edges: Edge[]; nodes: number[]; rails: number[][] }
interface Houses extends Square { list: Bld[]; i: number; j: number }
interface Land { x: number; y: number; ci: number; cj: number; i: number; j: number; hi: THREE.Mesh | null; lo: THREE.Mesh }
interface Photo { tex: THREE.Texture; ground: THREE.MeshStandardMaterial; roof: THREE.MeshStandardMaterial; used: number }

const away = (q: Square, x: number, y: number) => Math.hypot(Math.max(q.x0 - x, 0, x - q.x1), Math.max(q.y0 - y, 0, y - q.y1));
const grow = (q: Square, x: number, y: number) => { q.x0 = Math.min(q.x0, x); q.y0 = Math.min(q.y0, y); q.x1 = Math.max(q.x1, x); q.y1 = Math.max(q.y1, y); };
/** Once the graphics card has its copy, ours can go. */
function drop(this: THREE.BufferAttribute) { (this as unknown as { array: unknown }).array = null; }

export class DrawnCity {
  readonly group = new THREE.Group();
  private streets: Streets[]; private houses: Houses[]; private land: Land[] = [];
  private photos = new Map<string, Photo>();
  private x0: number; private y0: number;
  private t = 0;
  private dead = false;
  /** Everything in sight has been built. */
  settled = false;

  constructor(private w: World, private mats: DrawnMats, private scan: DrawnScan | null = null) {
    this.x0 = w.frame.home ? w.bounds[0] : w.hx0; this.y0 = w.frame.home ? w.bounds[1] : w.hy0;
    const st = new Map<number, Streets>(), bl = new Map<number, Houses>(), none = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, built: null };
    const cell = (x: number, y: number) => {
      const k = Math.floor(x / STREETS) * 10000 + Math.floor(y / STREETS);
      let c = st.get(k);
      if (!c) st.set(k, (c = { ...none, edges: [], nodes: [], rails: [] }));
      return c;
    };
    for (const e of w.edges) { const c = cell(e.pts[0], e.pts[1]); c.edges.push(e); for (let i = 0; i < e.pts.length; i += 3) grow(c, e.pts[i], e.pts[i + 1]); }
    w.nodes.forEach((n, i) => { if (n.edges.length > 1) { const c = cell(n.x, n.y); c.nodes.push(i); grow(c, n.x, n.y); } });
    for (const r of w.rails) for (let i = 0; i + 3 < r.length; i += 2) { const c = cell(r[i], r[i + 1]); c.rails.push([r[i], r[i + 1], r[i + 2], r[i + 3]]); grow(c, r[i], r[i + 1]); grow(c, r[i + 2], r[i + 3]); }
    for (const b of w.buildings) {
      const i = Math.floor((b.pts[0] - this.x0) / HOUSES), j = Math.floor((b.pts[1] - this.y0) / HOUSES), k = i * 10000 + j;
      let c = bl.get(k);
      if (!c) bl.set(k, (c = { ...none, list: [], i, j }));
      c.list.push(b); grow(c, b.minx, b.miny); grow(c, b.maxx, b.maxy);
    }
    this.streets = [...st.values()]; this.houses = [...bl.values()];
    const C = PHOTO / w.hcell;
    for (let cj = 0; cj < w.hny - 1; cj += C) for (let ci = 0; ci < w.hnx - 1; ci += C) {
      this.land.push({ x: w.hx0 + (ci + C / 2) * w.hcell, y: w.hy0 + (cj + C / 2) * w.hcell, ci, cj, i: ci / C, j: cj / C, hi: null, lo: this.ground(ci, cj, 4) });
    }
    let low = Infinity;
    for (let i = 0; i < w.hgt.length; i += 97) low = Math.min(low, w.hgt[i]);
    const [bx0, by0, bx1, by1] = w.bounds, skirt = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9a9168, roughness: 1 }));
    skirt.position.set((bx0 + bx1) / 2, low - 30, (by0 + by1) / 2);
    this.group.add(skirt);
    this.water();
  }

  /** Every frame it shows. `far`: how far things can be seen; `ms`: how long to build for. */
  update(x: number, y: number, dt: number, far: number, ms: number, cheap: boolean) {
    this.t += dt;
    const t0 = performance.now(), todo: [number, () => void][] = [];
    const tend = <T extends Square>(list: T[], R: number, build: (q: T) => THREE.Mesh[]) => {
      for (const q of list) {
        const d = away(q, x, y);
        if (!q.built && d < R) todo.push([d, () => { q.built = build(q); }]);
        else if (q.built && d > R + 1500) { for (const m of q.built) { this.group.remove(m); m.geometry.dispose(); } q.built = null; }
        else if (q.built && !cheap) for (const m of q.built) m.castShadow = m.userData.cast && d < 2600;
      }
    };
    tend(this.streets, far, (q) => this.paveStreets(q));
    tend(this.houses, far * 0.75, (q) => this.raiseHouses(q));
    for (const l of this.land) {
      const d = Math.hypot(Math.max(0, Math.abs(l.x - x) - PHOTO / 2), Math.max(0, Math.abs(l.y - y) - PHOTO / 2)), close = d < 2500;
      if (close && !l.hi) todo.push([d, () => { l.hi = this.ground(l.ci, l.cj, 1); }]);
      else if (l.hi && d > 4500) { this.group.remove(l.hi); l.hi.geometry.dispose(); l.hi = null; }
      const m = d < far ? this.photo(l.i, l.j).ground : this.mats.ground;
      l.lo.material = m; l.lo.visible = !close || !l.hi; l.lo.updateMatrixWorld();
      if (l.hi) { l.hi.material = m; l.hi.visible = close; }
    }
    this.settled = !todo.length;
    todo.sort((a, b) => a[0] - b[0]);
    for (const [, f] of todo) { f(); if (performance.now() - t0 > ms) break; }
    for (const [k, p] of this.photos) if (this.t - p.used > 8) { this.photos.delete(k); p.tex.dispose(); p.ground.dispose(); p.roof.dispose(); }
  }

  /** Throw everything away: Google's city has taken over, or this piece of the map is behind us. */
  clear() {
    for (const q of [...this.streets, ...this.houses]) if (q.built) { for (const m of q.built) { this.group.remove(m); m.geometry.dispose(); } q.built = null; }
    for (const l of this.land) if (l.hi) { this.group.remove(l.hi); l.hi.geometry.dispose(); l.hi = null; }
    for (const p of this.photos.values()) { p.tex.dispose(); p.ground.dispose(); p.roof.dispose(); }
    this.photos.clear();
  }
  dispose() {
    this.dead = true;
    this.clear(); this.group.removeFromParent();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, cast: boolean) {
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    for (const a of [...Object.values(geo.attributes), geo.index]) (a as THREE.BufferAttribute | null)?.onUpload(drop);
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true; m.castShadow = m.userData.cast = cast; m.matrixAutoUpdate = false;
    this.group.add(m);
    return m;
  }

  private ground(ci: number, cj: number, stride: number) {
    const w = this.w, C = PHOTO / w.hcell, [bx0, by0, bx1, by1] = w.bounds;
    const cols = Math.ceil(Math.min(C, w.hnx - 1 - ci) / stride) + 1, rows = Math.ceil(Math.min(C, w.hny - 1 - cj) / stride) + 1;
    const pos = new Float32Array(cols * rows * 3), uv = new Float32Array(cols * rows * 2);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const gi = Math.min(w.hnx - 1, ci + i * stride), gj = Math.min(w.hny - 1, cj + j * stride), k = j * cols + i;
      const x = w.hx0 + gi * w.hcell, y = w.hy0 + gj * w.hcell;
      pos[k * 3] = x; pos[k * 3 + 1] = w.hgt[gj * w.hnx + gi] - (stride > 1 ? 4 : 1.5); pos[k * 3 + 2] = y;
      uv[k * 2] = (x - bx0) / (bx1 - bx0); uv[k * 2 + 1] = 1 - (y - by0) / (by1 - by0);
    }
    const idx = new Uint16Array((rows - 1) * (cols - 1) * 6);
    let n = 0;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      idx[n++] = a; idx[n++] = c; idx[n++] = b; idx[n++] = b; idx[n++] = c; idx[n++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    return this.mesh(g, this.mats.ground, false);
  }

  private water() {
    for (const r of this.w.water) {
      const pts: THREE.Vector2[] = [];
      let h = Infinity;
      for (let i = 0; i < r.length; i += 2) { pts.push(new THREE.Vector2(r[i], r[i + 1])); h = Math.min(h, heightAt(this.w, r[i], r[i + 1])); }
      if (pts.length < 3) continue;
      const shape = new THREE.Shape(pts);
      for (const q of this.w.islands) if (inPoly(r, q[0], q[1])) { const hole: THREE.Vector2[] = []; for (let i = 0; i < q.length; i += 2) hole.push(new THREE.Vector2(q[i], q[i + 1])); shape.holes.push(new THREE.Path(hole)); }
      const m = this.mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), this.mats.water, false);
      m.position.y = h + 2; m.updateMatrix();
    }
  }

  /** The real aerial photo of one 960 m square (USDA and USGS, public domain): the ground and the roofs share it. */
  private photo(i: number, j: number) {
    const key = `${i}_${j}`;
    let a = this.photos.get(key);
    if (!a) {
      const x0 = this.x0 + i * PHOTO, y0 = this.y0 + j * PHOTO, tex = new THREE.Texture(), ready = { value: 0 };
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
      const show = (img: HTMLImageElement | HTMLCanvasElement) => { if (this.dead || this.photos.get(key) !== a) return; tex.image = img; tex.needsUpdate = true; ready.value = 1; };
      if (this.w.frame.home) {
        const im = new Image();
        im.onload = () => show(im);
        im.src = `${CITY}${isLightDevice() ? 'aerial1k' : 'aerial'}/${key}.webp`;
      } else void this.fromAbove(x0, y0).then(show).catch(() => { /* plain ground */ });
      const inject = (mix: number) => (sh: THREE.WebGLProgramParametersWithUniforms) => {
        Object.assign(sh.uniforms, { aerial: { value: tex }, grass: { value: this.mats.grass }, paved: { value: this.mats.paved }, org: { value: new THREE.Vector2(x0, y0) }, ready });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = (modelMatrix * vec4(position, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D aerial; uniform sampler2D grass; uniform sampler2D paved; uniform vec2 org; uniform float ready; varying vec3 vWp;')
          .replace('#include <map_fragment>', `vec2 auv = (vWp.xz - org) / ${PHOTO.toFixed(1)}; auv.y = 1.0 - auv.y;
vec3 ac = mix(vec3(0.36, 0.34, 0.27), texture2D(aerial, clamp(auv, 0.0005, 0.9995)).rgb, ready);
float lum = dot(ac, vec3(0.2126, 0.7152, 0.0722)), lawn = smoothstep(-0.02, 0.05, ac.g - ac.r), dry = (1.0 - lawn) * smoothstep(0.01, 0.06, ac.r - ac.b);
${this.mats.home ? 'ac = mix(ac, vec3(lum), max(smoothstep(-0.01, 0.03, ac.b - ac.r), smoothstep(-0.01, 0.02, min(ac.r, ac.b) - ac.g))); // shade in the photo is violet, and the AI look would make more of it' : ''}
ac = mix(ac, mix(vec3(lum), ac, 0.6) * 0.85, lawn); // seen from the street, lawns in the photo look neon
ac = mix(ac, lum * vec3(1.19, 0.99, 0.64), dry * 0.85) * mix(1.0, 0.66, smoothstep(0.25, 0.7, lum)); // and dry grass like snow
diffuseColor.rgb *= pow(ac, vec3(1.15)) * 0.6; // photo already contains sunlight
${mix > 0 ? `float top = max(ac.r, max(ac.g, ac.b)), sat = (top - min(ac.r, min(ac.g, ac.b))) / max(top, 0.01); // grey in the photo: pavement; anything else: grass and dirt
vec3 lw = vec3(0.2126, 0.7152, 0.0722);
float g1 = dot(texture2D(grass, vWp.xz / 37.0).rgb, lw) / 0.125, g2 = dot(texture2D(grass, vWp.xz / 210.0).rgb, lw) / 0.125, p1 = dot(texture2D(paved, vWp.xz / 50.0).rgb, lw) / 0.184;
diffuseColor.rgb *= mix(p1, g1 * g2, smoothstep(0.1, 0.28, sat));` : ''}`);
      };
      const ground = new THREE.MeshStandardMaterial({ roughness: 1 }), roof = new THREE.MeshStandardMaterial({ roughness: 0.8 });
      ground.onBeforeCompile = inject(0.22); ground.customProgramCacheKey = () => 'aerial-ground';
      roof.onBeforeCompile = inject(0); roof.customProgramCacheKey = () => 'aerial-roof';
      if (this.scan) { this.scan.mask(ground); this.scan.mask(roof); }
      a = { tex, ground, roof, used: 0 };
      this.photos.set(key, a);
    }
    a.used = this.t;
    return a;
  }

  /** Away from Rocklin: the US Geological Survey's own photo map, pieced together. */
  private async fromAbove(x0: number, y0: number) {
    const N = 2 ** 16, S = 512, f = this.w.frame, cv = document.createElement('canvas'), g = cv.getContext('2d')!;
    cv.width = cv.height = S;
    const tx = (lon: number) => ((lon + 180) / 360) * N, ty = (lat: number) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N; };
    const lonOf = (x: number) => (x / N) * 360 - 180, latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI;
    const a = toLL(f, x0, y0), b = toLL(f, x0 + PHOTO, y0 + PHOTO), jobs: Promise<void>[] = [];
    for (let i = Math.floor(tx(a.lon)); i <= tx(b.lon); i++) for (let j = Math.floor(ty(a.lat)); j <= ty(b.lat); j++) {
      jobs.push(new Promise((res) => {
        const im = new Image(), p = toXY(f, latOf(j), lonOf(i)), q = toXY(f, latOf(j + 1), lonOf(i + 1)), k = S / PHOTO;
        im.crossOrigin = 'anonymous'; im.onerror = () => res();
        im.onload = () => { g.drawImage(im, (p.x - x0) * k, (p.y - y0) * k, (q.x - p.x) * k + 0.6, (q.y - p.y) * k + 0.6); res(); };
        im.src = `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/16/${j}/${i}`;
      }));
    }
    await Promise.all(jobs);
    return cv;
  }

  private paveStreets(cell: Streets) {
    const w = this.w, road = new Geo(), walk = new Geo(), marks = new Geo(), conc = new Geo(), rail = new Geo();
    const white = col('#ffffff'), yellow = col('#d9b43c'), lineW = col('#e9e9e4');
    const up = [0, 1, 0];
    /** Ribbon along an edge between offsets o0..o1 (right of a→b positive). */
    const ribbon = (g: Geo, e: Edge, s0: number, s1: number, o0: number, o1: number, lift: number, color: THREE.Color, uvScale = 128, step = 0) => {
      const ss: number[] = [s0];
      for (let i = 1; i < e.cum.length - 1; i++) if (e.cum[i] > s0 && e.cum[i] < s1) ss.push(e.cum[i]);
      if (step) for (let s = s0 + step; s < s1; s += step) ss.push(s);
      ss.push(s1);
      ss.sort((a, b) => a - b);
      let pL: number[] | null = null, pR: number[] | null = null, pS = 0;
      for (const s of ss) {
        edgePoint(e, s, 0, P);
        const nx = -Math.sin(P.a), ny = Math.cos(P.a);
        const h = P.h + lift;
        const L = [P.x + nx * o0, h, P.y + ny * o0], R = [P.x + nx * o1, h, P.y + ny * o1];
        if (pL && pR && s - pS > 0.01) {
          const v0 = pS / uvScale, v1 = s / uvScale, u0 = o0 / uvScale, u1 = o1 / uvScale;
          g.quad(pL, pR, R, L, color, [u0, v0, u1, v0, u1, v1, u0, v1], up);
        }
        pL = L; pR = R; pS = s;
      }
    };
    const deg = (n: number) => w.nodes[n].edges.length;
    for (const e of cell.edges) {
      const hw = e.w / 2;
      ribbon(road, e, 0, e.len, -hw, hw, 1.2, white);
      const trimA = deg(e.a) >= 3 ? nodeR(w, e.a) + 10 : 0, trimB = deg(e.b) >= 3 ? nodeR(w, e.b) + 10 : 0;
      if (e.len - trimA - trimB > 20 && e.cls !== 6) {
        const m = marks;
        const LW = [37, 36, 35, 34, 33, 30, 27, 35][e.cls];
        const two = e.lf > 0 && e.lb > 0;
        if (two && e.cls <= 4) { ribbon(m, e, trimA, e.len - trimB, -2.6, -1.0, 1.5, yellow, 128, 80); ribbon(m, e, trimA, e.len - trimB, 1.0, 2.6, 1.5, yellow, 128, 80); }
        else if (two && e.cls === 5 && e.len > 300) for (let s = trimA + 20; s < e.len - trimB - 60; s += 120) ribbon(m, e, s, s + 50, -0.8, 0.8, 1.5, yellow);
        const dashes = (base: number, n: number, sign: number) => {
          for (let k = 1; k < n; k++) {
            const o = (base + k * LW) * sign;
            for (let s = trimA + 10; s < e.len - trimB - 30; s += 120) ribbon(m, e, s, s + 30, o - 0.9, o + 0.9, 1.5, lineW);
          }
        };
        if (two) { dashes(0, e.lf, 1); dashes(0, e.lb, -1); }
        else dashes(-(e.lf * LW) / 2, e.lf, 1);
        if (e.cls <= 4 || e.cls === 7) {
          const right = two ? e.lf * LW : (e.lf * LW) / 2, left = two ? -e.lb * LW : -(e.lf * LW) / 2;
          ribbon(m, e, trimA, e.len - trimB, right + 1, right + 2.6, 1.5, lineW, 128, 80);
          ribbon(m, e, trimA, e.len - trimB, left - 2.6, left - 1, 1.5, two ? lineW : yellow, 128, 80);
        }
        for (const [n, s0] of [[e.a, trimA - 34], [e.b, e.len - trimB + 4]] as [number, number][]) {
          if (!w.nodes[n].signal || s0 < 0 || s0 + 30 > e.len) continue;
          for (let o = -hw + 6; o < hw - 6; o += 12) ribbon(m, e, s0, s0 + 30, o, o + 6, 1.5, white);
        }
      }
      if (e.bridge) {
        const cg = conc;
        ribbon(cg, e, 0, e.len, -hw - 3, -hw, 9, white, 128, 60);
        ribbon(cg, e, 0, e.len, hw, hw + 3, 9, white, 128, 60);
        for (const side of [-hw - 3, hw + 3]) {
          for (let s = 0; s < e.len; s += 60) {
            const s2 = Math.min(e.len, s + 60);
            edgePoint(e, s, side, P); const a = [P.x, P.h - 8, P.y], ah = P.h + 9;
            edgePoint(e, s2, side, P); const b = [P.x, P.h - 8, P.y], bh = P.h + 9;
            cg.quad(a, b, [b[0], bh, b[2]], [a[0], ah, a[2]], white);
          }
        }
        ribbon(cg, e, 0, e.len, -hw - 3, hw + 3, -8, white, 128, 60);
        for (let s = 120; s < e.len - 60; s += 260) {
          edgePoint(e, s, 0, P);
          const gh = heightAt(w, P.x, P.y);
          if (P.h - gh < 30) continue;
          cg.box(P.x - 8, gh - 4, P.y - 8, P.x + 8, P.h - 8, P.y + 8, white);
        }
      } else if (e.cls >= 2 && e.cls <= 6) {
        const sg = walk;
        for (const side of [1, -1]) {
          const o0 = side * (hw + 0.5), o1 = side * (hw + 20);
          ribbon(sg, e, trimA, e.len - trimB, Math.min(o0, o1), Math.max(o0, o1), 3, white, 128);
          for (let s = trimA; s < e.len - trimB - 1; s += 60) {
            const s2 = Math.min(e.len - trimB, s + 60);
            edgePoint(e, s, o0, P); const a = [P.x, P.h + 0.8, P.y], ah = P.h + 3;
            edgePoint(e, s2, o0, P); const b = [P.x, P.h + 0.8, P.y], bh = P.h + 3;
            sg.quad(a, b, [b[0], bh, b[2]], [a[0], ah, a[2]], white);
          }
        }
      }
    }
    // Intersection pads.
    for (const i of cell.nodes) {
      const n = w.nodes[i];
      const r = nodeR(w, i) + 6;
      const e = w.edges[n.edges[0]];
      const h = (e.a === i ? e.pts[2] : e.pts[e.pts.length - 1]) + 1.25;
      const g = road;
      const NS = 14;
      for (let k = 0; k < NS; k++) {
        const a0 = (k / NS) * Math.PI * 2, a1 = ((k + 1) / NS) * Math.PI * 2;
        const p0 = [n.x + Math.cos(a0) * r, h, n.y + Math.sin(a0) * r], p1 = [n.x + Math.cos(a1) * r, h, n.y + Math.sin(a1) * r];
        g.p.push(n.x, h, n.y, ...p1, ...p0);
        for (let q = 0; q < 3; q++) { g.n.push(0, 1, 0); g.c.push(1, 1, 1); }
        g.uv.push(n.x / 128, n.y / 128, p1[0] / 128, p1[2] / 128, p0[0] / 128, p0[2] / 128);
      }
    }
    const ballast = col('#8a8279'), steel = col('#5a5550'), tie = col('#4a3b30'), g = rail;
    for (const [x0, y0, x1, y1] of cell.rails) {
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 1) continue;
      const n = Math.max(1, Math.ceil(L / 80)), nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
      for (let k = 0; k < n; k++) {
        const ax = x0 + ((x1 - x0) * k) / n, ay = y0 + ((y1 - y0) * k) / n, bx = x0 + ((x1 - x0) * (k + 1)) / n, by = y0 + ((y1 - y0) * (k + 1)) / n;
        const ha = heightAt(w, ax, ay) + 1.5, hb = heightAt(w, bx, by) + 1.5;
        g.quad([ax + nx * 16, ha, ay + ny * 16], [ax - nx * 16, ha, ay - ny * 16], [bx - nx * 16, hb, by - ny * 16], [bx + nx * 16, hb, by + ny * 16], ballast, undefined, [0, 1, 0]);
        for (let s = 0; s < 1; s += 0.25) {
          const tx = ax + (bx - ax) * s, ty = ay + (by - ay) * s, th = ha + (hb - ha) * s + 0.6;
          const dx = ((x1 - x0) / L) * 1.4, dy = ((y1 - y0) / L) * 1.4;
          g.quad([tx + nx * 12 - dx, th, ty + ny * 12 - dy], [tx - nx * 12 - dx, th, ty - ny * 12 - dy], [tx - nx * 12 + dx, th, ty - ny * 12 + dy], [tx + nx * 12 + dx, th, ty + ny * 12 + dy], tie, undefined, [0, 1, 0]);
        }
        for (const o of [7.2, -7.2]) {
          g.quad([ax + nx * (o + 0.6), ha + 2, ay + ny * (o + 0.6)], [ax + nx * (o - 0.6), ha + 2, ay + ny * (o - 0.6)], [bx + nx * (o - 0.6), hb + 2, by + ny * (o - 0.6)], [bx + nx * (o + 0.6), hb + 2, by + ny * (o + 0.6)], steel, undefined, [0, 1, 0]);
        }
      }
    }
    const out: THREE.Mesh[] = [];
    for (const [q, mat, cast, keep] of [[road, this.mats.road, false, false], [walk, this.mats.walk, false, false], [marks, this.mats.marks, false, true], [conc, this.mats.concrete, true, false], [rail, this.mats.rail, false, true]] as [Geo, THREE.Material, boolean, boolean][]) {
      const geo = q.build();
      if (!geo) continue;
      if (!keep) geo.deleteAttribute('color');
      out.push(this.mesh(geo, mat, cast));
    }
    return out;
  }

  private raiseHouses({ list, i: ci, j: cj }: Houses) {
    const H = this.mats.home, G = houseGeos(), rest = H ? list.filter((b) => !((b.kind === 0 || b.kind === 1) && b.z <= 100 && house(this.w, b, G))) : list;
    const { walls, roof, flat } = raise(rest), a = this.photo(Math.floor(ci / 3), Math.floor(cj / 3)), out: THREE.Mesh[] = [];
    const add = (g: Geo, m: THREE.Material) => { const geo = g.build(); if (geo) out.push(this.mesh(geo, m, true)); };
    for (const k of Object.keys(walls) as Facade[]) add(walls[k], this.mats.walls[k]);
    add(roof, a.roof); add(flat, a.roof);
    if (H) for (const k of Object.keys(G) as (keyof HouseMats)[]) { const geo = G[k].build(); if (geo) out.push(this.mesh(geo, H[k], k !== 'parts' && k !== 'drive')); }
    return out;
  }
}

/** Houses from their outlines: walls (by the kind of front they have), pitched roofs, flat roofs. `baseOf`: where one stands. */
export function raise(list: Bld[], baseOf: (b: Bld) => number = (b) => b.base, flatRoofs = false) {
  const walls: Record<Facade, Geo> = { house: new Geo(), apt: new Geo(), shop: new Geo(), civic: new Geo(), ind: new Geo(), tower: new Geo() };
  const roof = new Geo(), flat = new Geo();
  const HOUSE = ['#e3d8c3', '#d6c8ad', '#e9e3d6', '#cfc4b0', '#dcc9aa', '#d2ccbf', '#efe9dc', '#c4b79f', '#bdb6a8', '#e0cfb5'];
  const TOWER = ['#cfc3ae', '#a98f78', '#8f6a55', '#d9d4c8', '#a7adb0', '#b9a684', '#7f8a92', '#c4b5a0'];
  const PLASTER = ['#e8dcc6', '#d9cdb4', '#efe9dc', '#d8b48c', '#c98f6b', '#bfc9b4', '#a9c1c9', '#e3c9a0', '#c9c2b6', '#e6d3d0', '#b7b0a4', '#dfe3df']; // where houses have flat roofs
  const ROOF = ['#7a6a5c', '#6c625a', '#8a6f5a', '#5f5a55', '#7d5a48', '#8e8073', '#6a5d52'];
  for (const b of list) {
    const p = b.pts, n = p.length / 2;
    const base = baseOf(b), h0 = base - 6;
    const kind: Facade = b.z > 100 && b.kind !== 3 && b.kind !== 4 ? 'tower' : b.kind === 0 || b.kind === 1 ? 'house' : b.kind === 2 ? 'apt' : b.kind === 3 ? 'ind' : b.kind === 4 ? 'civic' : 'shop';
    const r1 = hash(b.seed), r2 = hash(b.seed + 3);
    const wc = col(flatRoofs && (kind === 'house' || kind === 'apt') ? PLASTER[Math.floor(r1 * PLASTER.length)] : kind === 'tower' ? TOWER[Math.floor(r1 * TOWER.length)] : kind === 'house' || kind === 'apt' ? HOUSE[Math.floor(r1 * HOUSE.length)] : kind === 'civic' ? '#ffffff' : kind === 'ind' ? '#cfd0cc' : ['#e6e1d6', '#d4cdc0', '#c9c4ba', '#ece6da'][Math.floor(r1 * 4)]);
    const pitched = (kind === 'house' || kind === 'apt') && !flatRoofs;
    const span = Math.sqrt(Math.max(1, (b.maxx - b.minx) * (b.maxy - b.miny)));
    const roofH = pitched ? Math.min(32, span * 0.22) : 0;
    const top = base + Math.max(b.z - roofH, kind === 'house' ? 27 : kind === 'apt' ? 31 : 0); // (nobody's eaves are lower than a door)
    const wallTop = top + (pitched ? 0 : 5);
    const bayW = kind === 'house' ? 160 : kind === 'shop' ? 180 : 140, floorH = kind === 'shop' ? 40 : kind === 'tower' ? 35 : kind === 'house' ? 30 : 31;
    let u = r2 * 4;
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += p[i * 2]; cy += p[i * 2 + 1]; }
    cx /= n; cy /= n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = p[i * 2], y0 = p[i * 2 + 1], x1 = p[j * 2], y1 = p[j * 2 + 1];
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 0.5) continue;
      let nx = (y1 - y0) / L, ny = -(x1 - x0) / L;
      if (inPoly(p, (x0 + x1) / 2 + nx * 2, (y0 + y1) / 2 + ny * 2)) { nx = -nx; ny = -ny; }
      const u1 = u + L / bayW;
      const v0 = (h0 - base) / floorH, v1 = (wallTop - base) / floorH;
      walls[kind].quad([x0, h0, y0], [x1, h0, y1], [x1, wallTop, y1], [x0, wallTop, y0], wc, [u, v0, u1, v0, u1, v1, u, v1], [nx, 0, ny]);
      u = u1;
    }
    if (pitched) {
      // hipped roof: fan up to a raised centre, eaves pushed out for an overhang
      const rc = col(ROOF[Math.floor(r2 * ROOF.length)]);
      const apex = [cx, top + roofH, cy];
      const ex = (x: number, y: number) => { const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1; return [x + (dx / d) * 4, top - 1.5, y + (dy / d) * 4]; };
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = ex(p[i * 2], p[i * 2 + 1]), bb = ex(p[j * 2], p[j * 2 + 1]);
        const EL = Math.hypot(bb[0] - a[0], bb[2] - a[2]) || 1;
        const tx = (bb[0] - a[0]) / EL, tz = (bb[2] - a[2]) / EL;
        const uvOf = (q: number[]) => {
          const along = (q[0] - a[0]) * tx + (q[2] - a[2]) * tz;
          const across = Math.hypot(q[0] - a[0] - along * tx, q[1] - a[1], q[2] - a[2] - along * tz);
          return [along / 60, across / 50];
        };
        roof.quad(a, bb, apex, apex, rc, [...uvOf(a), ...uvOf(bb), ...uvOf(apex), ...uvOf(apex)], [0, 1, 0]);
      }
    } else {
      const fc = col(kind === 'ind' ? '#b9bcbf' : '#9a9690').multiplyScalar(0.9 + r1 * 0.15);
      const contour: THREE.Vector2[] = [];
      for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(p[i * 2], p[i * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const [a, bb, c] of tris) {
        const A = [p[a * 2], top + 1, p[a * 2 + 1]], B = [p[bb * 2], top + 1, p[bb * 2 + 1]], C = [p[c * 2], top + 1, p[c * 2 + 1]];
        flat.tri(A, B, C, fc, [0, 1, 0]);
        const L = flat.uv.length;
        flat.uv.splice(L - 6, 6, flat.p[flat.p.length - 9] / 200, flat.p[flat.p.length - 7] / 200, flat.p[flat.p.length - 6] / 200, flat.p[flat.p.length - 4] / 200, flat.p[flat.p.length - 3] / 200, flat.p[flat.p.length - 1] / 200);
      }
      const area = ((b.maxx - b.minx) * (b.maxy - b.miny)) / 100;
      const units = area > 600 ? 2 + Math.floor(r2 * 4) : 0;
      for (let i = 0; i < units; i++) {
        const ux = b.minx + (0.25 + hash(b.seed + i * 11) * 0.5) * (b.maxx - b.minx), uy = b.miny + (0.25 + hash(b.seed + i * 17) * 0.5) * (b.maxy - b.miny);
        if (!inPoly(p, ux, uy)) continue;
        flat.box(ux - 12, top, uy - 9, ux + 12, top + 13, uy + 9, col('#b4b8bb'));
      }
    }
  }
  return { walls, roof, flat };
}
