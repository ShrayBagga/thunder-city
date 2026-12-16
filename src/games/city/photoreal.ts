/**
 * Photorealistic Rocklin: Google Photorealistic 3D Tiles streamed through Cesium ion (free Community plan,
 * non-commercial, 1,000 sessions a month), rendered with NASA-AMMOS 3d-tiles-renderer.
 *
 * The tiles are earth-centred; the ReorientationPlugin puts a lat/lon at the origin with +Y up, +Z north,
 * +X west. Our world is 10 units per metre with +X east and +Z south, so the holder is turned 180° and
 * scaled ×10, and re-centred under the player now and then (our map is a flat projection, the tiles are
 * on the ellipsoid). Heights: the holder offset absorbs the geoid / DEM difference, and a grid of
 * downward ray samples gives the real road height near the player, so cars and people sit on the photo
 * ground. Google's terms: stream only (no caching), show attribution, visualisation use only.
 */
import type { Sunlight } from './sunlight';
import { isLite } from './device';
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { CesiumIonAuthPlugin, GLTFExtensionsPlugin, ReorientationPlugin, TileCompressionPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { geoidAt, toLL } from './place';
import { inherit, learnGround, noCurtains, spikes, welded } from './learned';
import { flatTops, measureTrees, ScanTrees, smoothed, underTrees } from './scanTrees';
import { cuttable } from './holes';
import { buildingsNear, isFlat, coverAt, offRoad, fineHeightAt, hasFine, inPoly, surveyAt, surveyRoof, type Bld, type Edge, type World, FINE } from './rocklin';

const GOOGLE_3D_TILES = '2275207'; // Cesium ion asset id for Google Photorealistic 3D Tiles
const ROCKLIN_Y = 307; // lifts the tiles onto Rocklin's ground heights (to about 1 m, checked at Rocklin High); elsewhere geoidAt says
const CELL = 80; // ground-fix grid cell, game units (8 m): the cleaned scan is smooth, coarser = steadier cars
const DEG = Math.PI / 180;

/** Raycasts also return hidden tiles (coarser copies the renderer keeps loaded): use the first one actually shown. */
function firstShown(hits: THREE.Intersection[]) {
  for (const h of hits) {
    let o: THREE.Object3D | null = h.object, shown = true;
    while (o) { if (!o.visible) { shown = false; break; } o = o.parent; }
    if (shown) return h;
  }
  return undefined;
}

/** How green against red, how green against blue, how bright. */
const tone = (r: number, g: number, b: number) => { const s = r + g + b + 1; return [(g - r) / s, (g - b) / s, Math.log(s)]; };
/** Where a corner's colour is in its picture (which starts at the top, as glTF has it: not upside down). */
const pixelAt = (pix: { w: number; h: number }, uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, k: number) => pixel(pix, uv.getX(k), uv.getY(k));
const pixel = (pix: { w: number; h: number }, u: number, v: number) => {
  return (Math.min(pix.h - 1, Math.floor((v === 1 ? 1 : v - Math.floor(v)) * pix.h)) * pix.w + Math.min(pix.w - 1, Math.floor((u === 1 ? 1 : u - Math.floor(u)) * pix.w))) * 4;
};

/** Other triangles in place of those, plain coloured: a mesh of their own, on the piece they're of (which takes it along when it goes). `pos`: in the piece's own axes. */
function patch(m: THREE.Mesh, at: number[], pos: Float32Array, col: number[]) {
  const g = m.geometry, ix = g.index, out = new Set(at), n = ix ? ix.count : g.getAttribute('position').count, keep: number[] = [], c = new Float32Array(col.length), lin = new THREE.Color();
  for (let t = 0; t + 2 < n; t += 3) if (!out.has(t)) for (let q = 0; q < 3; q++) keep.push(ix ? ix.getX(t + q) : t + q);
  for (let o = 0; o < col.length; o += 3) { lin.setRGB(col[o] / 255, col[o + 1] / 255, col[o + 2] / 255, THREE.SRGBColorSpace); c[o] = lin.r; c[o + 1] = lin.g; c[o + 2] = lin.b; }
  g.setIndex(keep);
  if (!pos.length) return;
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); geo.computeVertexNormals();
  const of = m.material as THREE.MeshBasicMaterial, p = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color: of.color?.clone() }));
  p.name = 'under-trees'; p.userData.cleanSize = m.userData.cleanSize; m.add(p); p.updateMatrixWorld(true);
}

/** Dev-only switches (localStorage key = '1') for before/after checks; always false in production builds. */
function devFlag(key: string) {
  if (!import.meta.env.DEV) return false;
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

/** Scan vertices of one tile bucketed by 20 m cells, so per-building passes only touch what's near them. */
class VGrid {
  private cells = new Map<number, number[]>();
  constructor(worldPos: Float32Array[], private cell = 200) {
    worldPos.forEach((wp, mi) => {
      for (let i = 0; i < wp.length; i += 3) {
        const k = Math.floor(wp[i] / cell) * 100003 + Math.floor(wp[i + 2] / cell);
        let l = this.cells.get(k); if (!l) this.cells.set(k, (l = [])); l.push(mi * 1048576 + i);
      }
    });
  }
  /** Calls cb(mesh index, offset of x in that mesh's world positions) for vertices in the box. */
  each(x0: number, x1: number, z0: number, z1: number, cb: (mi: number, i: number) => void, only = -1) {
    const c = this.cell;
    for (let a = Math.floor(x0 / c); a <= Math.floor(x1 / c); a++) for (let b = Math.floor(z0 / c); b <= Math.floor(z1 / c); b++) {
      const l = this.cells.get(a * 100003 + b); if (!l) continue;
      for (const v of l) { const mi = Math.floor(v / 1048576); if (only < 0 || mi === only) cb(mi, v - mi * 1048576); }
    }
  }
}

/** A building reshaped from the scan: registered outline (+ inward edge normals), roof grid (1 m), levels. */
interface BPrep {
  pts: Float32Array; inN: Float32Array; dx: number; dz: number;
  minx: number; maxx: number; miny: number; maxy: number;
  gw: number; gh: number; roof: Float32Array; typical: number; hi: number; stepped: boolean; final: boolean;
  /** Share of raised scan points 2.5–6 m outside the outline: high = the map doesn't match the scan here. */
  mismatch: number;
  /** Per outline edge: outer face offset from the outline (+ out; a wall ≈ 0, a covered walkway ≈ +3 m), its top
   *  height, and whether that came from a fine tile (then shared by every tile). */
  faceOff: Float32Array; faceTop: Float32Array; faceFinal: Uint8Array;
  /** Eave height per outline edge (the roof just inside that wall). */
  eave: Float32Array;
  /** Wall and roof colours sampled from the photos (linear 0–1), and how many fine samples they came from. */
  wallCol: [number, number, number]; roofCol: [number, number, number]; colN: number;
  /** Whether our clean replacement walls exist (they live in a batched area mesh), and what they were built from. */
  proxy: boolean; proxyKey: string; id: number;
}

/** Signed distance to an outline (negative inside), the nearest outline point and that edge's index. */
function signedDist(P: ArrayLike<number>, _inN: ArrayLike<number>, x: number, z: number) {
  const np = P.length / 2;
  let best = Infinity, qx = 0, qz = 0, e = 0, inside = false;
  for (let i = 0, j = np - 1; i < np; j = i++) {
    const ax = P[j * 2], az = P[j * 2 + 1], ex = P[i * 2] - ax, ez = P[i * 2 + 1] - az, L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)), px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
    if (d < best) { best = d; qx = px; qz = pz; e = i; }
    if ((az > z) !== (P[i * 2 + 1] > z) && x < (ex * (z - az)) / (ez || 1e-9) + ax) inside = !inside;
  }
  return { d: inside ? -best : best, qx, qz, e };
}

/** Canvases whose pixels we read back: kept off the graphics chip, or every read waits for all it has still to draw. */
const READ = { willReadFrequently: true };

/** A mask that hides nothing. */
const NO_MASK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
NO_MASK.needsUpdate = true;

/** The rebuilt area (nearcity.ts): where the scan is hidden and our own city shows instead. */
export interface NearArea {
  ids: Set<number>; maskTex: THREE.Texture; rect: THREE.Vector4; solids: THREE.Object3D[];
  inside(x: number, y: number): boolean; covers(x0: number, x1: number, y0: number, y1: number): boolean; groundAt(x: number, y: number): number;
}

/** Keep the scan's own walls (Google's photos of each house), straightened onto the map's wall lines, instead of
 *  cutting them out for our stand-in walls. The owner's pick (2026-11-22): the side walls are what matter. */
const SCAN_WALLS = true;

export class PhotoReal {
  readonly holder = new THREE.Group();
  private near: NearArea | null = null;
  /** Shared by every tile material: the scan is discarded where the mask says rebuilt. */
  private nearU = { nearMask: { value: new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1) as THREE.Texture }, nearRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    // the same for the rebuilt blocks (realWalls.ts)
    cutMask: { value: NO_MASK as THREE.Texture }, cutRect: { value: new THREE.Vector4(0, 0, 1, 1) } };
  /** Our own geometry in game coordinates (clean walls for reshaped buildings); the renderer adds it to the scene. */
  readonly extras = new THREE.Group();
  readonly tiles: TilesRenderer;
  private reo: ReorientationPlugin;
  private cx = NaN; private cz = NaN;
  private mats = new Set<THREE.Material & { color?: THREE.Color }>();
  private fix = new Map<number, { d: number; t: number }>();
  private ray = new THREE.Raycaster();
  private loadedNear = 0;
  private since: number | null = null;
  private ring: [number, number][] = [];
  private ringI = 0;
  /** How the time of day colours the photos now. */
  readonly tint = new THREE.Color(1, 1, 1);
  error: string | null = null;
  /** True once tiles around the player have loaded and the height offset is calibrated. */
  ready = false;

  private street: number[] | null = null; // the colour of the streets here, as the scan has them
  private bridges: Edge[] = [];
  private treeGrid = new Map<number, number[]>();
  private treesNear(x: number, z: number, r: number) {
    const out: number[] = [], G = 1000;
    for (let i = Math.floor((x - r) / G); i <= Math.floor((x + r) / G); i++) for (let j = Math.floor((z - r) / G); j <= Math.floor((z + r) / G); j++) {
      const l = this.treeGrid.get(i * 100003 + j); if (l) out.push(...l);
    }
    return out;
  }
  /** Tiles flattened so far (scanned cars / trees / junk pushed to the ground). */
  cleaned = 0;
  skipped = 0;

  constructor(token: string, cam: THREE.PerspectiveCamera, gl: THREE.WebGLRenderer, private groundAt: (x: number, z: number) => number, private world: World, private deckAt: (x: number, z: number) => number = groundAt, private sunlight: Sunlight | null = null) {
    const tiles = (this.tiles = new TilesRenderer());
    tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: token, assetId: GOOGLE_3D_TILES, autoRefreshToken: true, useRecommendedSettings: false }));
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath('/city/draco/') }));
    tiles.registerPlugin(new TileCompressionPlugin());
    if (isLite()) Object.assign(tiles.lruCache, { minBytesSize: 1.2e8, maxBytesSize: 2e8, minSize: 500, maxSize: 1100 }); // what is out of sight goes soon
    else tiles.registerPlugin(new TilesFadePlugin());
    this.reo = new ReorientationPlugin({ lat: world.frame.lat * DEG, lon: world.frame.lon * DEG, height: 0, recenter: true });
    tiles.registerPlugin(this.reo);
    tiles.setCamera(cam);
    tiles.setResolutionFromRenderer(cam, gl);
    tiles.errorTarget = 6; // street level needs the detailed tiles (Google's default of 20 is for globe views)
    this.holder.add(tiles.group);
    this.holder.scale.setScalar(10);
    this.holder.rotation.y = Math.PI; // +X west/+Z north → +X east/+Z south
    this.setWorld(world, 0, 0);
    tiles.addEventListener('load-model', (e: { scene: THREE.Object3D }) => {
      // dev: 'tc-rawtiles' shows the unedited scan
      if (!devFlag('tc-rawtiles')) try { this.clean(e.scene); } catch (err) { console.warn('tile clean-up failed', err); }
      e.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) { m.toneMapped = false; this.mats.add(m as THREE.Material & { color?: THREE.Color }); this.maskMaterial(m); this.sunlight?.shade(m, false, true); } // photos already look right: no film curve
      });
      this.loadedNear++;
    });
    tiles.addEventListener('dispose-model', (e: { scene: THREE.Object3D }) => {
      e.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) this.mats.delete(m as THREE.Material & { color?: THREE.Color }); if (o.name === 'under-trees') { (o as THREE.Mesh).geometry.dispose(); m?.dispose(); } });
    });
    tiles.addEventListener('load-error', (e: { error?: Error; url?: string }) => {
      const msg = String(e.error?.message ?? e.error ?? 'load error');
      if (!this.ready && /401|403|429|quota|token|auth/i.test(msg)) this.error = msg;
      console.warn('3D tiles:', msg, e.url);
    });
    // ground-sampling order: spiral of cells out to ~45 m
    for (let r = 0; r <= 11; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) this.ring.push([i, j]);
  }

  /** Another piece of the map (usa.ts), with the player at (x, z) on it: the same tiles, judged by its streets and buildings. */
  setWorld(w: World, x: number, z: number) {
    if (w !== this.world) inherit(this.world, w); // the tiles already here were judged for the last piece, and won't be again
    this.world = w;
    this.bridges = w.edges.filter((e) => e.bridge);
    this.treesChanged();
    this.bprep.clear(); this.bpool.clear();
    this.pitchGrid = null; this.pitchArea = []; this.pitchPlane.clear(); this.campusPlanes.clear();
    for (const a of this.areas.values()) if (a.mesh) { this.extras.remove(a.mesh); a.mesh.geometry.dispose(); }
    this.areas.clear();
    this.recenter(x, z);
    this.holder.updateMatrixWorld(true);
  }
  treesChanged() {
    const T = this.world.trees;
    this.treeGrid.clear();
    for (let t = 0; t < T.length; t += 3) {
      const k = Math.floor(T[t] / 1000) * 100003 + Math.floor(T[t + 1] / 1000);
      let l = this.treeGrid.get(k); if (!l) this.treeGrid.set(k, (l = [])); l.push(t);
    }
    this.world.scanTrees?.drop((s) => this.treesNear(s.x, s.y, s.r + 60).some((i) => Math.hypot(T[i] - s.x, T[i + 1] - s.y) < Math.max(s.r, T[i + 2] % 1000) * 0.9));
  }
  /** Everything in view has loaded. */
  get settled() { return this.ready && this.tiles.loadProgress >= 1; }
  /** Pieces downloading or being put together. */
  get waiting() { const s = (this.tiles as unknown as { stats: { downloading: number; parsing: number } }).stats; return s.downloading + s.parsing; }

  private low = false; private high = 1;
  private target() { this.tiles.errorTarget = (isLite() ? 7 : this.low ? 9 : 6) * Math.min(2.2, 1 + (this.high - 1) * 0.3); }
  setQuality(low: boolean) { this.low = low; this.target(); }
  /** `view`: 1 on the ground, more from a plane, where so much more is in sight that each piece must be simpler. */
  setHeight(view: number) { this.high = view; this.target(); }

  /** Hand over the rebuilt area: its mask hides the scan there, its buildings are no longer reshaped. */
  setNear(n: NearArea) {
    this.near = n;
    this.nearU.nearMask.value = n.maskTex;
    this.nearU.nearRect.value = n.rect;
  }

  /** Hide the scan inside real-street scenes (Gaussian splats): circles [x, z, radius] in game units. Uses the rebuilt
   *  area's mask (that area is off), 2 m cells. */
  setHoles(circles: [number, number, number][]) {
    if (this.near) return;
    if (!circles.length) { this.nearU.nearMask.value = NO_MASK; return; }
    const CELLH = 20;
    const x0 = Math.min(...circles.map((c) => c[0] - c[2])), z0 = Math.min(...circles.map((c) => c[1] - c[2]));
    const x1 = Math.max(...circles.map((c) => c[0] + c[2])), z1 = Math.max(...circles.map((c) => c[1] + c[2]));
    const nx = Math.ceil((x1 - x0) / CELLH), nz = Math.ceil((z1 - z0) / CELLH);
    const data = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * CELLH, z = z0 + (j + 0.5) * CELLH;
      if (circles.some((c) => Math.hypot(x - c[0], z - c[1]) < c[2])) data[(j * nx + i) * 4] = 255;
    }
    const tex = new THREE.DataTexture(data, nx, nz);
    tex.needsUpdate = true;
    this.nearU.nearMask.value = tex;
    this.nearU.nearRect.value.set(x0, z0, nx * CELLH, nz * CELLH);
  }

  /** Hide the scan where a rebuilt block (realWalls.ts) stands: `tex` is set there, over `rect` [x0, z0, width, depth]; null clears it. */
  setCut(tex: THREE.Texture | null, rect?: THREE.Vector4) {
    this.nearU.cutMask.value = tex ?? NO_MASK;
    if (rect) this.nearU.cutRect.value.copy(rect);
  }

  /** Our own photo-coloured material: darkened and warmed with the time of day like the scan, and under the same sun. */
  adopt(m: THREE.Material & { color?: THREE.Color }, form = false) { this.mats.add(m); this.sunlight?.shade(m, form); }

  /** Discard the scan's fragments inside the rebuilt area (chained with the fade plugin's own shader edits). */
  private maskMaterial(m: THREE.Material) {
    const mm = m as THREE.Material & { tcNear?: boolean };
    if (mm.tcNear) return;
    mm.tcNear = true;
    const prev = m.onBeforeCompile, U = this.nearU;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.nearMask = U.nearMask; sh.uniforms.nearRect = U.nearRect;
      sh.uniforms.cutMask = U.cutMask; sh.uniforms.cutRect = U.cutRect;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvNearXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vNearXZ; uniform sampler2D nearMask; uniform vec4 nearRect; uniform sampler2D cutMask; uniform vec4 cutRect;')
        .replace(/void\s+main\s*\(\s*\)\s*\{/, (v) => `${v}\n{ vec2 nuv = (vNearXZ - nearRect.xy) / nearRect.zw; if (nuv.x > 0.0 && nuv.y > 0.0 && nuv.x < 1.0 && nuv.y < 1.0 && texture2D(nearMask, nuv).r > 0.5) discard;
  vec2 cuv = (vNearXZ - cutRect.xy) / cutRect.zw; if (cuv.x > 0.0 && cuv.y > 0.0 && cuv.x < 1.0 && cuv.y < 1.0 && texture2D(cutMask, cuv).r > 0.5) discard; }`);
    };
    const key = m.customProgramCacheKey.bind(m);
    m.customProgramCacheKey = () => key() + '|near';
    cuttable(m, true); // garage doorways and drives
  }

  /** Keep the tileset origin under the player so the flat map and the globe agree locally. */
  private recenter(x: number, z: number) {
    const f = this.world.frame, { lat, lon } = toLL(f, x, z);
    // the plugin re-applies its own lat/lon when the root tileset loads, so keep them in sync
    const reo = this.reo as unknown as { lat: number; lon: number; height: number };
    reo.lat = lat * DEG; reo.lon = lon * DEG; reo.height = 0;
    this.reo.transformLatLonHeightToOrigin(lat * DEG, lon * DEG, 0);
    this.holder.position.set(x, f.home ? ROCKLIN_Y : -geoidAt(lat, lon) * 10, z);
    this.cx = x; this.cz = z;
    this.fix.clear();
  }

  /** Photo ground minus our ground at (x, z), in game units (`rest`, the best guess without it, where not sampled yet). */
  groundFix(x: number, z: number, rest = 0) {
    if (!this.ready) return 0;
    // bilinear between the four nearest samples (nearest-cell lookups made cars jolt at every 4 m step)
    const fx = x / CELL, fz = z / CELL, i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    let sum = 0, wsum = 0;
    for (const [di, dj, w] of [[0, 0, (1 - tx) * (1 - tz)], [1, 0, tx * (1 - tz)], [0, 1, (1 - tx) * tz], [1, 1, tx * tz]] as const) {
      const f = this.fix.get((i + di) * 100003 + (j + dj));
      if (f) { sum += f.d * w; wsum += w; }
    }
    const k = Math.min(1, wsum * 2);
    return wsum > 0 ? (sum / wsum) * k + rest * (1 - k) : rest; // fades to `rest` at the edge of the sampled area
  }

  /**
   * Abroad: the ground as this piece of the city has it becomes the game's own (in memory, for as long as we're here),
   * the finest piece last, so that streets, people, trees and houses all stand on the ground you see.
   */
  private learn(x0: number, z0: number, x1: number, z1: number, C: number, nx: number, nz: number, own: Float32Array, size: number) {
    learnGround(this.world, [x0, z0, x1, z1], size, (X, Z) => own[Math.max(0, Math.min(nz - 1, Math.floor((Z - z0) / C))) * nx + Math.max(0, Math.min(nx - 1, Math.floor((X - x0) / C)))]);
  }

  /** Which mapped buildings stand up in this piece of the city, and which are only a picture on the ground. */
  private sort3D(x0: number, x1: number, z0: number, z1: number, rad: number, size: number, vgrid: VGrid, wp: Float32Array[], ground: (x: number, z: number) => number) {
    if (size > 7000) return;
    const seen = (this.world.seen3D ??= new Map());
    for (const b of buildingsNear(this.world, (x0 + x1) / 2, (z0 + z1) / 2, rad)) {
      const mx = (b.minx + b.maxx) / 2, mz = (b.miny + b.maxy) / 2, was = seen.get(b.id);
      // the piece with its middle counts; but a big block is spread over several, and has few points for its size: any that has it standing will do
      const its = !(was && was.size < size) && mx >= x0 && mx <= x1 && mz >= z0 && mz <= z1;
      if (!its && (was?.up || size >= FINE)) continue;
      const g = ground(Math.max(x0, Math.min(x1, mx)), Math.max(z0, Math.min(z1, mz)));
      let top = 0, n = 0, tall = 0;
      vgrid.each(b.minx - 10, b.maxx + 10, b.miny - 10, b.maxy + 10, (mi, i) => {
        const x = wp[mi][i], z = wp[mi][i + 2], h = wp[mi][i + 1] - g;
        if (x < b.minx - 10 || x > b.maxx + 10 || z < b.miny - 10 || z > b.maxy + 10) return;
        if (h > top) top = h;
        if (h > 12) n++;
        if (h > 30) tall++;
      });
      const up = was?.up || (size < FINE && tall >= 40);
      if (its) seen.set(b.id, { size, top, n, up }); else if (up) seen.set(b.id, was ? { ...was, up } : { size, top, n, up });
    }
  }

  /** Median of three downward hits around (x, z) minus our ground (the scan is already smoothed by clean()). */
  private sample(x: number, z: number): number | null {
    const g = this.groundAt(x, z);
    const hs: number[] = [];
    for (const [ox, oz] of [[0, 0], [9, 5], [-6, -8]]) {
      this.ray.set(new THREE.Vector3(x + ox, g + 20000, z + oz), new THREE.Vector3(0, -1, 0)); // from high up: always lands on the top surface
      this.ray.far = 40000;
      const hit = firstShown(this.ray.intersectObject(this.tiles.group, true));
      if (hit) hs.push(hit.point.y);
    }
    if (!hs.length) return null;
    hs.sort((a, b) => a - b);
    return hs[Math.floor(hs.length / 2)] - g;
  }

  update(cam: THREE.Camera, px: number, pz: number, night: number, gold: number, rain: number) {
    if (!(Math.abs(px - this.cx) < 3000 && Math.abs(pz - this.cz) < 3000)) this.recenter(px, pz);
    this.holder.updateMatrixWorld(true);
    cam.updateMatrixWorld();
    this.tiles.update();
    this.updateAreas(px, pz);
    // Unlit photo textures already contain daylight: darken and warm them with the time of day and weather.
    const k = (0.2 + 0.8 * (1 - night)) * (1 - 0.35 * rain);
    const tint = this.tint.setRGB(k, k * (1 - gold * 0.12), k * (1 - gold * 0.25) * (1 + night * 0.25));
    for (const m of this.mats) m.color?.copy(tint);
    // Height calibration once the first detailed tiles are in, then local corrections.
    // The fixed geoid offset lines the photo ground up with the DEM to ~1 m (checked at Rocklin High and
    // Rocklin Road); auto-calibrating against early coarse tiles made it worse, so only local fixes remain.
    const now = performance.now();
    if (!this.ready) { // take over once the street you stand in is there, not while its ground is still missing
      if (this.loadedNear < 25) return;
      this.since ??= now;
      if (this.tiles.loadProgress < 0.97 && now - this.since < 12000) return;
      this.ready = true;
    }
    for (let n = 0; n < 8; n++) {
      const [i, j] = this.ring[this.ringI = (this.ringI + 1) % this.ring.length];
      const ci = Math.floor(px / CELL) + i, cj = Math.floor(pz / CELL) + j, key = ci * 100003 + cj;
      const old = this.fix.get(key);
      if (old && now - old.t < 6000) continue;
      const d = this.sample(ci * CELL, cj * CELL);
      // > 2.5 m off is a roof or wall, not road; eased so values never pop
      if (d !== null && Math.abs(d) < 25) this.fix.set(key, { d: old ? old.d + (d - old.d) * 0.5 : d, t: now });
    }
  }

  /**
   * Sports fields, tracks and courts are built flat: each OSM polygon gets one plane, fitted once to the scan's
   * own ground from the first tile that covers the whole field (parents load before children, so every finer
   * tile then reuses it and they all agree), the elevation model until then. Slope capped at 4 %.
   */
  private pitchGrid: Map<number, number[]> | null = null;
  private pitchArea: number[] = [];
  private pitchPlane = new Map<number, { a: number; b: number; c: number; mx: number; mz: number; final: boolean }>();
  private pitchIdx(x: number, z: number): number {
    const P = this.world.pitches;
    if (!this.pitchGrid) {
      this.pitchGrid = new Map();
      P.forEach((p, i) => {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, ar = 0;
        for (let k = 0, j = p.length - 2; k < p.length; j = k, k += 2) {
          x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]); z0 = Math.min(z0, p[k + 1]); z1 = Math.max(z1, p[k + 1]);
          ar += (p[j] - p[k]) * (p[j + 1] + p[k + 1]);
        }
        this.pitchArea[i] = Math.abs(ar) / 2;
        for (let a = Math.floor(x0 / 1000); a <= Math.floor(x1 / 1000); a++) for (let b = Math.floor(z0 / 1000); b <= Math.floor(z1 / 1000); b++) {
          const k = a * 100003 + b; let l = this.pitchGrid!.get(k); if (!l) this.pitchGrid!.set(k, (l = [])); l.push(i);
        }
      });
    }
    let best = -1;
    for (const i of this.pitchGrid.get(Math.floor(x / 1000) * 100003 + Math.floor(z / 1000)) ?? []) {
      if ((best < 0 || this.pitchArea[i] < this.pitchArea[best]) && inPoly(P[i], x, z)) best = i;
    }
    return best;
  }
  /** Fit (or reuse) field i's plane; `scanAt` gives the scan's ground where this tile covers it, else null. */
  private pitchFit(i: number, scanAt: (x: number, z: number) => number | null) {
    const have = this.pitchPlane.get(i);
    if (have?.final) return have;
    const p = this.world.pitches[i];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < p.length; k += 2) { x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]); z0 = Math.min(z0, p[k + 1]); z1 = Math.max(z1, p[k + 1]); }
    // interior samples (~3 m apart, ≥ 6 m inside when the field is big enough): edges blend with banks and kerbs
    const step = Math.max(30, Math.sqrt(((x1 - x0) * (z1 - z0)) / 400)), m = Math.min(60, (x1 - x0) / 4, (z1 - z0) / 4);
    const pts: number[] = [];
    for (let x = x0 + step / 2; x < x1; x += step) for (let z = z0 + step / 2; z < z1; z += step) {
      if (inPoly(p, x, z) && inPoly(p, x + m, z) && inPoly(p, x - m, z) && inPoly(p, x, z + m) && inPoly(p, x, z - m)) pts.push(x, z);
    }
    if (pts.length < 6) for (let x = x0 + step / 2; x < x1; x += step) for (let z = z0 + step / 2; z < z1; z += step) if (inPoly(p, x, z)) pts.push(x, z);
    if (pts.length < 6) return null;
    const S: number[] = [];
    let final: boolean;
    let lidar = true;
    for (let k = 0; k < pts.length && lidar; k += 2) lidar = hasFine(this.world, pts[k], pts[k + 1]);
    if (lidar) { // under a lidar patch: the real bare-earth field, no cars or trees in it — the best there is
      for (let k = 0; k < pts.length; k += 2) S.push(pts[k], pts[k + 1], fineHeightAt(this.world, pts[k], pts[k + 1]));
      final = true;
    } else {
      let scanned = 0;
      for (let k = 0; k < pts.length; k += 2) {
        const y = scanAt(pts[k], pts[k + 1]);
        if (y !== null) { scanned++; S.push(pts[k], pts[k + 1], y); }
      }
      final = scanned >= (pts.length / 2) * 0.9;
      if (!final) { // not covered by this tile: the elevation model, until a tile that covers the field comes in
        if (have) return have;
        S.length = 0;
        for (let k = 0; k < pts.length; k += 2) S.push(pts[k], pts[k + 1], this.groundAt(pts[k], pts[k + 1]));
      }
    }
    const n = S.length / 3;
    let mx = 0, mz = 0;
    for (let k = 0; k < S.length; k += 3) { mx += S[k]; mz += S[k + 1]; }
    mx /= n; mz /= n;
    // least squares, then again without the worst third (a bank, a bench, a hole in the scan)
    let keep = new Uint8Array(n).fill(1), a = 0, b = 0, c = 0;
    for (let pass = 0; pass < 2; pass++) {
      let N = 0, sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0;
      for (let q = 0; q < n; q++) {
        if (!keep[q]) continue;
        const x = S[q * 3] - mx, z = S[q * 3 + 1] - mz, y = S[q * 3 + 2];
        N++; sx += x; sz += z; sy += y; sxx += x * x; szz += z * z; sxz += x * z; sxy += x * y; szy += z * y;
      }
      // solve [N sx sz; sx sxx sxz; sz sxz szz]·[a b c] = [sy sxy szy] (Cramer)
      const d3 = (m: number[]) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
      const A = [N, sx, sz, sx, sxx, sxz, sz, sxz, szz], D = d3(A);
      if (Math.abs(D) < 1e-9) { a = sy / Math.max(1, N); b = c = 0; }
      else {
        a = d3([sy, sx, sz, sxy, sxx, sxz, szy, sxz, szz]) / D;
        b = d3([N, sy, sz, sx, sxy, sxz, sz, szy, szz]) / D;
        c = d3([N, sx, sy, sx, sxx, sxy, sz, sxz, szy]) / D;
      }
      if (pass === 0 && n >= 12) {
        const r = Array.from({ length: n }, (_, q) => Math.abs(S[q * 3 + 2] - (a + b * (S[q * 3] - mx) + c * (S[q * 3 + 1] - mz))));
        const cut = [...r].sort((u, v) => u - v)[Math.floor(n * 0.67)];
        keep = Uint8Array.from(r, (v) => (v <= cut ? 1 : 0));
      }
    }
    const g = Math.hypot(b, c);
    if (g > 0.04) { b *= 0.04 / g; c *= 0.04 / g; }
    const plane = { a, b, c, mx, mz, final };
    this.pitchPlane.set(i, plane);
    return plane;
  }
  /** Height of the field / court plane at (x, z), or null when (x, z) is on no mapped field. */
  private pitchY(x: number, z: number, scanAt: (x: number, z: number) => number | null, i = this.pitchIdx(x, z)): number | null {
    if (i < 0) return null;
    const pl = this.pitchFit(i, scanAt);
    return pl ? pl.a + pl.b * (x - pl.mx) + pl.c * (z - pl.mz) : null;
  }

  /**
   * Clean a detailed tile without hurting buildings: mapped buildings are never touched; tree crowns (from the
   * aerial-photo tree map) and anything under 2.6 m (cars, bushes, fences) go flat onto a smoothed ground, and
   * ground bumps are smoothed out; tall things that aren't trees stay (buildings the map is missing). The game's
   * own cars and trees take the removed ones' place. Ground = morphological opening (±8 m) of the lowest scanned points, blurred ~6 m
   * (bumps go, slopes stay), kept within 2.5 m of the USGS DEM; non-building points are snapped onto it.
   */
  private clean(scene: THREE.Object3D) {
    this.holder.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    const toWorld = new THREE.Matrix4(), toLocal = new THREE.Matrix4(), v = new THREE.Vector3();
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    if (!meshes.length) return;
    // world bounds of the tile
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const worldPos: Float32Array[] = [];
    for (const m of meshes) {
      toWorld.multiplyMatrices(this.tiles.group.matrixWorld, m.matrixWorld);
      const p = m.geometry.getAttribute('position');
      const out = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(toWorld);
        out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
        // bounds from the stored (float32) values: float64 bounds let an edge vertex round to just outside,
        // a −1 grid index, and a NaN height that made three.js cull the whole tile (holes showing the sky)
        const fx = out[i * 3], fz = out[i * 3 + 2];
        if (fx < x0) x0 = fx; if (fx > x1) x1 = fx; if (fz < z0) z0 = fz; if (fz > z1) z1 = fz;
      }
      worldPos.push(out);
    }
    const size = Math.max(x1 - x0, z1 - z0);
    for (const m of meshes) m.userData.cleanSize = size;
    const [kx0, kz0, kx1, kz1] = this.world.known, home = this.world.frame.home;
    if (x1 < kx0 || x0 > kx1 || z1 < kz0 || z0 > kz1) { this.skipped++; return; } // off our map
    if (this.near?.covers(x0, x1, z0, z1)) { for (const m of meshes) m.visible = false; this.skipped++; return; } // all rebuilt: never drawn
    // Flattened terrain (world.flatK): every scanned point drops by how much the DEM under it was lowered,
    // so hills shrink but buildings keep their height above the ground.
    const K = this.world.flatK, base = this.world.flatBase;
    const lowerAt = (x: number, z: number) => ((1 - K) / K) * (this.groundAt(x, z) - base);
    const writeBack = (m: THREE.Mesh, wp: Float32Array) => {
      toLocal.multiplyMatrices(this.tiles.group.matrixWorld, m.matrixWorld).invert();
      const src = m.geometry.getAttribute('position');
      const f = new Float32Array(src.count * 3);
      for (let i = 0; i < src.count; i++) {
        if (!Number.isFinite(wp[i * 3 + 1])) { v.fromBufferAttribute(src, i); f[i * 3] = v.x; f[i * 3 + 1] = v.y; f[i * 3 + 2] = v.z; continue; } // never write a NaN: keep the scan
        v.set(wp[i * 3], wp[i * 3 + 1], wp[i * 3 + 2]).applyMatrix4(toLocal);
        f[i * 3] = v.x; f[i * 3 + 1] = v.y; f[i * 3 + 2] = v.z;
      }
      m.geometry.setAttribute('position', new THREE.BufferAttribute(f, 3)); // float: quantised attributes can't hold moved points
      m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere();
    };
    const soft = !home && this.world.country !== 'US'; // abroad, the free ground heights can be 10 m out
    if (size > 40000 && soft) { this.skipped++; return; }
    if (size > 40000) { // big distant tiles: no full clean, but paved areas, courts and fields still go onto the ground
      const flatCov = new Set(['road', 'sidewalk', 'parking', 'rail', 'pitch']);
      meshes.forEach((m, mi) => {
        const wp = worldPos[mi]; let ch = false;
        for (let i = 0; i < wp.length; i += 3) {
          const cv = coverAt(this.world, wp[i], wp[i + 2]);
          if (!flatCov.has(cv)) continue;
          wp[i + 1] = (cv === 'pitch' ? this.pitchY(wp[i], wp[i + 2], () => null) : null) ?? fineHeightAt(this.world, wp[i], wp[i + 2]); ch = true;
        }
        if (ch) writeBack(m, wp);
      });
      if (K === 1) { this.skipped++; return; }
      meshes.forEach((m, mi) => { const wp = worldPos[mi]; for (let i = 0; i < wp.length; i += 3) wp[i + 1] -= lowerAt(wp[i], wp[i + 2]); writeBack(m, wp); });
      this.skipped++; return;
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rad = Math.hypot(x1 - x0, z1 - z0) / 2 + 50;
    const vgrid = new VGrid(worldPos);
    // buildings we reshape: roof measured from all the fine tiles that hold a piece of it, walls measured per side
    const doBuildings = size <= 3200 && !devFlag('tc-noshape') && (home || devFlag('tc-shape')); // coarser tiles are always far away
    if (doBuildings) for (const b of buildingsNear(this.world, cx, cz, rad)) {
      if (!this.shapes(b) || this.near?.ids.has(b.id)) continue;
      const bp = this.prepBuilding(b, worldPos, vgrid, [x0, x1, z0, z1], size);
      if (bp) {
        this.measureFaces(bp, worldPos, meshes, vgrid, size);
        const key = Array.from(bp.faceFinal).join('') + ':' + (bp.colN >= 20 ? 1 : 0) + ':' + (bp.final ? 1 : 0);
        if (!SCAN_WALLS && key !== bp.proxyKey && !bp.stepped && bp.mismatch <= 0.6) { this.buildProxy(bp); bp.proxyKey = key; }
      }
    }
    // masks at ~1 m: red = OSM building (kept whole), green = tree crown seen in the aerial photos, blue = bridge deck
    const px = Math.max(10, Math.ceil(size / 700)), mw = Math.ceil((x1 - x0) / px) + 1, mh = Math.ceil((z1 - z0) / px) + 1;
    const cv = new OffscreenCanvas(mw, mh), g = cv.getContext('2d', READ)!;
    g.lineJoin = 'round';
    g.fillStyle = g.strokeStyle = 'rgb(255,0,0)';
    for (const b of buildingsNear(this.world, cx, cz, rad)) {
      const bp = this.outlineOf(b);
      g.beginPath();
      for (let k = 0; k < bp.length; k += 2) { const X = (bp[k] - x0) / px, Y = (bp[k + 1] - z0) / px; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.closePath(); g.lineWidth = Math.max(1, 10 / px); g.fill(); g.stroke();
    }
    for (const st of this.world.stands) { // bleachers: structures too (not in the building list)
      let near = false;
      for (let k = 0; k < st.length && !near; k += 2) near = Math.abs(st[k] - cx) < rad && Math.abs(st[k + 1] - cz) < rad;
      if (!near) continue;
      g.beginPath();
      for (let k = 0; k < st.length; k += 2) { const X = (st[k] - x0) / px, Y = (st[k + 1] - z0) / px; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.closePath(); g.lineWidth = Math.max(1, 10 / px); g.fill(); g.stroke();
    }
    g.globalCompositeOperation = 'lighter'; // channels add up independently
    g.fillStyle = 'rgb(0,255,0)';
    for (const ti of this.treesNear(cx, cz, rad)) {
      const T = this.world.trees, r = ((T[ti + 2] % 1000) * 1.05 + 10) / px;
      g.beginPath(); g.arc((T[ti] - x0) / px, (T[ti + 1] - z0) / px, Math.max(1, r), 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgb(0,0,255)';
    for (const r of this.world.railBridges) {
      g.lineWidth = 120 / px; g.beginPath();
      for (let k = 0; k < r.length; k += 2) { const X = (r[k] - x0) / px, Y = (r[k + 1] - z0) / px; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.stroke();
    }
    for (const e of this.bridges) {
      g.lineWidth = (e.w + 40) / px; g.beginPath();
      for (let k = 0; k < e.pts.length; k += 3) { const X = (e.pts[k] - x0) / px, Y = (e.pts[k + 1] - z0) / px; if (k) g.lineTo(X, Y); else g.moveTo(X, Y); }
      g.stroke();
    }
    const mask = g.getImageData(0, 0, mw, mh).data;
    // ground grid (2 m on detailed tiles, coarser on big ones): lowest scanned point per cell, then a ~12 m min filter
    const C = Math.max(20, Math.ceil(size / 400)), nx = Math.ceil((x1 - x0) / C) + 1, nz = Math.ceil((z1 - z0) / C) + 1;
    const low = new Float32Array(nx * nz).fill(Infinity);
    for (const wp of worldPos) for (let i = 0; i < wp.length; i += 3) {
      // no ground under buildings or tree crowns (the scan only has roofs and canopy there): those cells are
      // filled from the open ground around them, or the DEM (canopy used as "ground" lifted verges by 2.5 m)
      const mk = (Math.floor((wp[i + 2] - z0) / px) * mw + Math.floor((wp[i] - x0) / px)) * 4;
      if (mask[mk] > 0 || mask[mk + 1] > 0) continue;
      const k = Math.floor((wp[i + 2] - z0) / C) * nx + Math.floor((wp[i] - x0) / C);
      if (wp[i + 1] < low[k]) low[k] = wp[i + 1];
    }
    // ±8 m window: removes cars and tree canopies up to ~16 m across (slopes survive an opening at any size)
    const R = Math.max(1, Math.round(80 / C)), tmp = new Float32Array(nx * nz), ground = new Float32Array(nx * nz), demG = new Float32Array(nx * nz), lowerG = new Float32Array(nx * nz), demR = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let m = Infinity; for (let d = -R; d <= R; d++) { const ii = i + d; if (ii >= 0 && ii < nx) m = Math.min(m, low[j * nx + ii]); } tmp[j * nx + i] = m; }
    // erosion done (tmp = min over x); finish min over z, then dilate (max) back: an "opening" that removes
    // cars and canopies narrower than the window but leaves slopes exactly where they were
    const ero = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let m = Infinity; for (let d = -R; d <= R; d++) { const jj = j + d; if (jj >= 0 && jj < nz) m = Math.min(m, tmp[jj * nx + i]); }
      ero[j * nx + i] = m;
    }
    const dil = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let m = -Infinity; for (let d = -R; d <= R; d++) { const ii = i + d; if (ii >= 0 && ii < nx && ero[j * nx + ii] !== Infinity) m = Math.max(m, ero[j * nx + ii]); } tmp[j * nx + i] = m; }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let m = -Infinity; for (let d = -R; d <= R; d++) { const jj = j + d; if (jj >= 0 && jj < nz && tmp[jj * nx + i] !== -Infinity) m = Math.max(m, tmp[jj * nx + i]); } dil[j * nx + i] = m; }
    // ~6 m box blur (twice ≈ gaussian): smooths bumps, a constant slope stays that slope
    const B = Math.max(1, Math.round(60 / C)), blur = (src: Float32Array, dst: Float32Array) => {
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        let sum = 0, n = 0;
        for (let dj = -B; dj <= B; dj++) for (let di = -B; di <= B; di++) {
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const vv = src[jj * nx + ii]; if (Number.isFinite(vv)) { sum += vv; n++; }
        }
        dst[j * nx + i] = n ? sum / n : NaN;
      }
    };
    const sm1 = new Float32Array(nx * nz), sm2 = new Float32Array(nx * nz);
    blur(dil, sm1); blur(sm1, sm2);
    if (soft) { // open country is a few big triangles: their insides are ground too, not only their corners
      const own = sm2.slice();
      meshes.forEach((m, mi) => {
        const wp = worldPos[mi], ix = m.geometry.index, n = ix ? ix.count : wp.length / 3;
        for (let t = 0; t + 2 < n; t += 3) {
          const [a, b, c] = [0, 1, 2].map((e) => (ix ? ix.getX(t + e) : t + e) * 3), ax = (wp[a] - x0) / C, az = (wp[a + 2] - z0) / C, bx = (wp[b] - x0) / C, bz = (wp[b + 2] - z0) / C, qx = (wp[c] - x0) / C, qz = (wp[c + 2] - z0) / C;
          const area = (bx - ax) * (qz - az) - (qx - ax) * (bz - az), lo = Math.min(wp[a + 1], wp[b + 1], wp[c + 1]), hi = Math.max(wp[a + 1], wp[b + 1], wp[c + 1]);
          if (!(Math.abs(area) > 2) || hi - lo > Math.sqrt(Math.abs(area)) * C * 0.6) continue; // (small, or a wall)
          for (let j = Math.max(0, Math.ceil(Math.min(az, bz, qz) - 0.5)); j < Math.min(nz, Math.max(az, bz, qz)); j++) for (let i = Math.max(0, Math.ceil(Math.min(ax, bx, qx) - 0.5)); i < Math.min(nx, Math.max(ax, bx, qx)); i++) {
            const k = j * nx + i, X = i + 0.5, Z = j + 0.5;
            if (Number.isFinite(sm2[k])) continue;
            const v = ((X - ax) * (qz - az) - (qx - ax) * (Z - az)) / area, u = ((bx - ax) * (Z - az) - (X - ax) * (bz - az)) / area;
            if (v < 0 || u < 0 || u + v > 1 || mask[(Math.min(mh - 1, Math.floor(Z * C / px)) * mw + Math.min(mw - 1, Math.floor(X * C / px))) * 4] > 0) continue;
            const h = wp[a + 1] + (wp[b + 1] - wp[a + 1]) * v + (wp[c + 1] - wp[a + 1]) * u;
            if (!(own[k] <= h)) own[k] = h;
          }
        }
      });
      this.learn(x0, z0, x1, z1, C, nx, nz, own, size);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const m = sm2[j * nx + i];
      const demFlat = fineHeightAt(this.world, x0 + (i + 0.5) * C, z0 + (j + 0.5) * C); // lidar under campuses
      const dem = base + (demFlat - base) / K; // the scan is still at real (unflattened) heights here
      lowerG[j * nx + i] = dem - demFlat;
      ground[j * nx + i] = Math.max(dem - 25, Math.min(Number.isFinite(m) ? m : dem, dem + 25)); // capped near the DEM, never a hole
      demG[j * nx + i] = Math.min(ground[j * nx + i], dem);
      demR[j * nx + i] = dem;
    }
    this.sort3D(x0, x1, z0, z1, rad, size, vgrid, worldPos, (X, Z) => ground[Math.max(0, Math.min(nz - 1, Math.floor((Z - z0) / C))) * nx + Math.max(0, Math.min(nx - 1, Math.floor((X - x0) / C)))]);
    const flats = home ? [] : buildingsNear(this.world, cx, cz, rad).filter((b) => isFlat(this.world, b)); // those we draw: the city's lump goes
    const onFlat = (X: number, Z: number) => flats.some((b) => X > b.minx - 25 && X < b.maxx + 25 && Z > b.miny - 25 && Z < b.maxy + 25);
    // Seams: every tile works out its own ground, so neighbours disagree at their shared edge. Near a tile's
    // open edge we blend to the shared DEM/road surface instead, so both sides meet at the same height.
    const edgeD = new Float32Array(nx * nz).fill(1e9), queue: number[] = [];
    for (const wp of worldPos) {
      const key = (k: number) => Math.round(wp[k] / 5) * 73856093 ^ Math.round(wp[k + 2] / 5) * 19349663 ^ Math.round(wp[k + 1] / 5) * 83492791;
      const geo = meshes[worldPos.indexOf(wp)].geometry, idxA = geo.index, nTri = idxA ? idxA.count / 3 : wp.length / 9;
      const edges = new Map<number, number>(), ends = new Map<number, [number, number]>(), vid = (t: number) => (idxA ? idxA.getX(t) : t);
      const M26 = 67108864;
      for (let t = 0; t < nTri; t++) {
        const a = vid(t * 3), b = vid(t * 3 + 1), cc = vid(t * 3 + 2), ka = key(a * 3) >>> 0, kb = key(b * 3) >>> 0, kc = key(cc * 3) >>> 0;
        for (const [u, v] of [[ka, kb], [kb, kc], [kc, ka]]) {
          const lo = Math.min(u, v), hi = Math.max(u, v), e = (lo % M26) * M26 + (hi % M26);
          const n = (edges.get(e) ?? 0) + 1; edges.set(e, n); if (n === 1) ends.set(e, [lo, hi]);
        }
      }
      const open = new Set<number>();
      for (const [e, n] of edges) if (n === 1) { const [u, v] = ends.get(e)!; open.add(u); open.add(v); }
      if (!open.size) continue;
      for (let k = 0; k < wp.length; k += 3) {
        if (!open.has(key(k) >>> 0)) continue;
        const ci = Math.floor((wp[k] - x0) / C), cj = Math.floor((wp[k + 2] - z0) / C);
        if (ci < 0 || cj < 0 || ci >= nx || cj >= nz) continue;
        const q = cj * nx + ci; if (edgeD[q] !== 0) { edgeD[q] = 0; queue.push(q); }
      }
    }
    for (let h = 0; h < queue.length; h++) { // breadth-first distance (in cells) from the open edges
      const q = queue[h], i = q % nx, j = (q / nx) | 0, d0 = edgeD[q];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
        const qq = jj * nx + ii; if (edgeD[qq] > d0 + 1) { edgeD[qq] = d0 + 1; queue.push(qq); }
      }
    }
    // smooth (bilinear) lookups: nearest-cell lookups made 2 m stair-steps in the ground
    const bil = (A: Float32Array, X: number, Z: number) => {
      const fx = Math.min(nx - 1.001, Math.max(0, (X - x0) / C - 0.5)), fz = Math.min(nz - 1.001, Math.max(0, (Z - z0) / C - 0.5));
      const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
      return (A[j * nx + i] * (1 - tx) + A[j * nx + i + 1] * tx) * (1 - tz) + (A[(j + 1) * nx + i] * (1 - tx) + A[(j + 1) * nx + i + 1] * tx) * tz;
    };
    // the scan's ground for field planes (game heights), where this tile has it
    const scanAt = (X: number, Z: number) => (size > 7000 || X < x0 || X > x1 || Z < z0 || Z > z1 ? null : bil(ground, X, Z) - bil(lowerG, X, Z)); // coarse tiles: too rough to fit
    const blendCells = Math.max(1, 80 / C); // ~8 m
    // school campuses: one flat continuous ground (courts, quads, fields) — only mapped buildings stand on it
    const campusList = this.world.schools.filter((sc) => Math.hypot(sc.x - cx, sc.y - cz) < sc.r * 0.75 + rad);
    const inCampus = (X: number, Z: number) => campusList.some((sc) => Math.hypot(sc.x - X, sc.y - Z) < sc.r * 0.75);
    // within ~4 m of a school building: those are its walls (scans sit a metre or three off the map) → left for tidy
    const nearB = new OffscreenCanvas(mw, mh), ng = nearB.getContext('2d', READ)!;
    {
      ng.lineJoin = 'round';
      for (const b of buildingsNear(this.world, cx, cz, rad)) {
        const bp = this.outlineOf(b), pr = this.bprep.get(b.id);
        // a reshaped building has its own clean walls: only its walkway roofs (if any) need protecting
        const shaped = pr && pr.proxy && !pr.stepped && pr.mismatch <= 0.6;
        ng.lineWidth = shaped ? (2 * (Math.max(0, ...Array.from(pr.faceOff)) + 5)) / px : 80 / px;
        ng.beginPath();
        for (let k = 0; k < bp.length; k += 2) { const X = (bp[k] - x0) / px, Y = (bp[k + 1] - z0) / px; if (k) ng.lineTo(X, Y); else ng.moveTo(X, Y); }
        ng.closePath(); ng.fillStyle = ng.strokeStyle = '#f00'; ng.globalCompositeOperation = 'lighter'; ng.fill(); ng.stroke();
        ng.lineWidth = 30 / px; ng.strokeStyle = '#0f0'; ng.stroke(); // (green: within 1.5 m of the outline)
      }
    }
    for (const st of this.world.stands) if (Math.abs(st[0] - cx) < rad + 500 && Math.abs(st[1] - cz) < rad + 500) { // bleachers: what's beside them is theirs
      ng.beginPath(); for (let k = 0; k < st.length; k += 2) { const X = (st[k] - x0) / px, Y = (st[k + 1] - z0) / px; if (k) ng.lineTo(X, Y); else ng.moveTo(X, Y); }
      ng.closePath(); ng.lineWidth = 80 / px; ng.fillStyle = ng.strokeStyle = '#f00'; ng.fill(); ng.stroke();
    }
    const nearMask = ng.getImageData(0, 0, mw, mh).data;
    // Leaves: greener, yellower and darker than the street right here (every city was photographed in other light)
    const streetCol: number[][] = [];
    for (let mi = 0; mi < meshes.length; mi++) {
      const pix = this.texPixels(meshes[mi]), uv = meshes[mi].geometry.getAttribute('uv'), wp = worldPos[mi], step = Math.max(1, Math.floor(wp.length / 3 / 1500));
      if (pix && uv) for (let k = 0; k < wp.length / 3; k += step) if (Math.abs(wp[k * 3 + 1] - bil(ground, wp[k * 3], wp[k * 3 + 2])) < 4 && coverAt(this.world, wp[k * 3], wp[k * 3 + 2]) === 'road') { const o = pixelAt(pix, uv, k); streetCol.push(tone(pix.d[o], pix.d[o + 1], pix.d[o + 2])); }
    }
    if (streetCol.length >= 12) { // (a piece without a street goes by the ones before it)
      const now = [0, 1, 2].map((i) => streetCol.map((c) => c[i]).sort((a, b) => a - b)[streetCol.length >> 1]), was = this.street;
      this.street = was ? was.map((v, i) => v * 0.7 + now[i] * 0.3) : now;
    }
    const sc = this.street ?? [0, -0.03, 5.9];
    const leaves = new Map<THREE.Mesh, Float32Array | null>(), yellow = new Map<THREE.Mesh, Float32Array>(); // (and how much yellower than the street)
    const leafOf = (m: THREE.Mesh) => { // (each corner judged with those round it: single dark or green spots are everywhere)
      let L = leaves.get(m);
      if (L === undefined) {
        const pix = this.texPixels(m), uv = m.geometry.getAttribute('uv'), wp = worldPos[meshes.indexOf(m)], ix = m.geometry.index;
        if (!pix || !uv) L = null;
        else {
          const n = wp.length / 3, raw = new Float32Array(n), yel = new Float32Array(n), W = welded(wp), tri = ix ? (ix.array as ArrayLike<number>) : null;
          for (let k = 0; k < n; k++) { const o = pixelAt(pix, uv, k), t = tone(pix.d[o], pix.d[o + 1], pix.d[o + 2]); yel[k] = t[1] - sc[1]; raw[k] = t[0] - sc[0] + 0.5 * yel[k] - 0.08 * (t[2] - sc[2]); }
          L = smoothed(raw, W, tri); yellow.set(m, smoothed(yel, W, tri));
        }
        leaves.set(m, L);
      }
      const S = L, Y = yellow.get(m); return (k: number, more = 0.03, yel = -0.03) => S !== null && S[k] > more && Y![k] > yel; // (bluer than the street: a wall in the shade)
    };
    // how high the mapped houses' roofs are: what stands well above the roof beside it isn't that house's wall
    const RQ = 60, roofs = new Map<number, number[]>(), roofOf = new Map<number, number>(), roofAt = new Map<number, number>(), roofKey = (a: number, b: number) => a * 65537 + b;
    worldPos.forEach((wp, mi) => { const leaf = leafOf(meshes[mi]); for (let i = 0; i < wp.length; i += 3) {
      const X = wp[i], Z = wp[i + 2];
      if (X < kx0 || X > kx1 || Z < kz0 || Z > kz1 || !(mask[(Math.floor((Z - z0) / px) * mw + Math.floor((X - x0) / px)) * 4] > 0)) continue;
      const k = roofKey(Math.floor(X / RQ), Math.floor(Z / RQ)), l = roofs.get(k); if (l) l.push(X, Z, wp[i + 1], leaf(i / 3, 0.03) ? 1 : 0); else roofs.set(k, [X, Z, wp[i + 1], leaf(i / 3, 0.03) ? 1 : 0]);
    } });
    const houseAt = (X: number, Z: number) => { const b = buildingsNear(this.world, X, Z, 1).find((q) => inPoly(q.pts, X, Z)); return !b || (b.maxx - b.minx) * (b.maxy - b.miny) < 70000; }; // (not a church, with its steeple)
    const roofBy = (X: number, Z: number) => { // the highest of the houses right there (Infinity: none)
      const a = Math.floor(X / RQ), c = Math.floor(Z / RQ), k = roofKey(a, c); let v = roofAt.get(k);
      if (v !== undefined) return v;
      v = -Infinity;
      for (const b of buildingsNear(this.world, (a + 0.5) * RQ, (c + 0.5) * RQ, 75)) {
        let r = roofOf.get(b.id);
        if (r === undefined) { // from the lower part of what's inside its outline: a tree over it doesn't count
          const l: number[] = [], under: number[] = []; // (under: where it's leaves one sees)
          for (let i = Math.floor(b.minx / RQ); i <= Math.floor(b.maxx / RQ); i++) for (let j = Math.floor(b.miny / RQ); j <= Math.floor(b.maxy / RQ); j++) {
            const q = roofs.get(roofKey(i, j)); if (!q) continue;
            for (let n = 0; n < q.length; n += 4) if (q[n + 2] > bil(ground, q[n], q[n + 1]) + 20 && inPoly(b.pts, q[n], q[n + 1])) (q[n + 3] ? under : l).push(q[n + 2]);
          }
          const all = l.length + under.length, at = (v: number[], q: number) => v.sort((p, w) => p - w)[Math.floor(v.length * q)];
          if (l.length > 3 && l.length > all * 0.25) r = at(l, (b.maxx - b.minx) * (b.maxy - b.miny) < 70000 ? 0.45 : 0.92); // (of a block or a tower most of what one sees is wall)
          else if (all > 3) { const m = at([...l, ...under], 0.15), g = bil(ground, (b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2); r = (b.maxx - b.minx) * (b.maxy - b.miny) < 60000 ? Math.min(m, g + 55) : m; } // (all under trees: a house like any other)
          else r = -Infinity;
          if (home) r = Math.min(r, bil(ground, (b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2) + b.z * 1.2 + 15); // (measured from the air: a tree standing in it can't make it taller)
          roofOf.set(b.id, r);
        }
        v = Math.max(v, r);
      }
      roofAt.set(k, v = v === -Infinity ? Infinity : v);
      return v;
    };
    const inK = (A: Uint8ClampedArray, X: number, Z: number, ch: number) => A[(Math.max(0, Math.min(mh - 1, Math.floor((Z - z0) / px))) * mw + Math.max(0, Math.min(mw - 1, Math.floor((X - x0) / px)))) * 4 + ch] > 0;
    // Roofs and decks the map doesn't have: big flat pieces high up, that aren't green. Round them the rules for a mapped building count.
    let own: Uint8ClampedArray | null = null;
    meshes.forEach((m, mi) => {
      const wp = worldPos[mi], ix = m.geometry.index, leaf = leafOf(m), W = welded(wp);
      const tops = flatTops(wp, ix ? (ix.array as ArrayLike<number>) : null, W, (k) => wp[k * 3 + 1] - bil(ground, wp[k * 3], wp[k * 3 + 2]) > 25 && !inK(mask, wp[k * 3], wp[k * 3 + 2], 0) && !inK(mask, wp[k * 3], wp[k * 3 + 2], 1));
      if (!tops.length) return;
      let green = 0; for (const k of tops) if (leaf(k)) green++;
      if (green > tops.length * 0.45) return;
      const oc = new OffscreenCanvas(mw, mh), og = oc.getContext('2d', READ)!; og.fillStyle = og.strokeStyle = '#fff'; og.lineWidth = 40 / px; og.lineJoin = 'round';
      for (let t = 0; t < tops.length; t += 3) { og.beginPath(); for (let q = 0; q < 3; q++) { const X = (wp[tops[t + q] * 3] - x0) / px, Y = (wp[tops[t + q] * 3 + 2] - z0) / px; if (q) og.lineTo(X, Y); else og.moveTo(X, Y); } og.closePath(); og.fill(); og.stroke(); }
      const d = og.getImageData(0, 0, mw, mh).data; if (!own) own = d; else for (let i = 0; i < d.length; i += 4) if (d[i]) own[i] = 255;
    });
    const gone3: number[] = [], seen2: number[] = []; // the foliage that went (x, z, height, the colour of leaves?), and the corners this piece has
    meshes.forEach((m, mi) => {
      const wp = worldPos[mi];
      const green = leafOf(m), pix = this.texPixels(m), uv = m.geometry.getAttribute('uv');
      const was = wp.slice();
      // per-vertex role, for the edge pass below: 1 = snapped onto a paved surface, 2 = building/wall (keep)
      const role = new Uint8Array(wp.length / 3), fell = new Uint8Array(wp.length / 3), big = new Uint8Array(wp.length / 3), rest = new Map<number, number>(); // (fell: was a tree top over a street; rest: what's over a roof goes no lower; big: beside a big building)
      for (let i = 0; i < wp.length; i += 3) {
        const X = wp[i], Z = wp[i + 2];
        const mi4 = (Math.floor((Z - z0) / px) * mw + Math.floor((X - x0) / px)) * 4;
        const gone = flats.length > 0 && (mask[mi4] > 0 || nearMask[mi4] > 0) && onFlat(X, Z);
        if (mask[mi4] > 0 && !gone && wp[i + 1] - bil(ground, X, Z) > 25) { // a tree over a low house's roof: down onto the roof, and with it what hangs on it
          const roof = roofBy(X, Z);
          if (wp[i + 1] > roof + 8 && wp[i + 1] <= roof + 25 && roof - bil(ground, X, Z) < 120 && green(i / 3)) { rest.set(i / 3, roof); wp[i + 1] = roof; role[i / 3] = 4; continue; } // (leaves just over it)
          if (wp[i + 1] > roof + 25 && roof - bil(ground, X, Z) < 120) { rest.set(i / 3, roof); if ((wp[i + 1] > roof + 60 && houseAt(X, Z)) || green(i / 3, wp[i + 1] > roof + 60 ? 0.015 : 0.03)) wp[i + 1] = roof; role[i / 3] = 4; continue; }
        }
        if ((mask[mi4] > 0 && !gone) || X < kx0 || X > kx1 || Z < kz0 || Z > kz1) { role[i / 3] = 2; continue; } // a mapped building, or off our map: never touched
        const gi = Math.floor((Z - z0) / C) * nx + Math.floor((X - x0) / C);
        const gDem = bil(demR, X, Z), we = Math.min(1, Math.min(edgeD[gi], 1e3) / blendCells), wE = we * we * (3 - 2 * we);
        const gy = gDem + (bil(ground, X, Z) - gDem) * wE; // photo ground inside the tile, shared surface at its edges
        if (mask[mi4 + 2] > 0) {
          // overpass: keep the deck and its rails (up to 3 m above it), flatten trees and poles onto the deck
          const deck = home ? this.deckAt(X, Z) + lowerG[gi] : Infinity; // elsewhere deck heights are only guessed
          if (wp[i + 1] > deck + 30) wp[i + 1] = deck;
          role[i / 3] = 2; // the edge passes below must not pull a deck down to the road under it
          continue;
        }
        // on a mapped field / court / track (its OSM outline, not the coarse 4 m raster): that field's plane
        const fieldI = this.pitchIdx(X, Z);
        // FUSION (surveyed areas): the lidar says what really stands here, the map says what kind of ground it is.
        //   structure (building / pole / walkway) within 1 m → keep the scan, but never above the measured top + 0.5 m
        //   ground, low plants, trees, parked cars → the scan's lump isn't a structure: onto the measured ground
        //     (fields on their plane); our own trees and cars stand in for the real ones
        //   anything else → the usual rules below
        const sv = devFlag('tc-nofuse') ? null : surveyAt(this.world, X, Z);
        if (sv) {
          const cv = fieldI >= 0 ? 'pitch' : coverAt(this.world, X, Z);
          const paved = cv === 'road' || cv === 'sidewalk' || cv === 'parking' || cv === 'rail' || cv === 'pitch';
          // on pavement a low "building" the laser saw in 2018 is a parked truck, a trailer or a portable since
          // moved (the scan shows a lot there now); lamp posts and anything taller are real
          const struct = sv.k === 6 || (sv.k === 4 && (!paved || sv.top - sv.ground > 45));
          if (struct) { if (wp[i + 1] > sv.top + 5) wp[i + 1] = sv.top + 5; role[i / 3] = 2; this.fusedN++; continue; }
          if (sv.k === 1 || sv.k === 2 || sv.k === 3 || sv.k === 5 || sv.k === 4) {
            const py = fieldI >= 0 ? this.pitchY(X, Z, scanAt, fieldI) : null;
            wp[i + 1] = (py !== null ? py + lowerG[gi] : gDem);
            if (paved) role[i / 3] = 1;
            this.fusedN++;
            continue;
          }
        }
        if (campusList.length && inCampus(X, Z)) {
          if (nearMask[mi4] > 0) { role[i / 3] = 2; continue; } // a wall: left as scanned
          // the 2D map says what's flat: courts, fields, track, playgrounds, lots, roads, sidewalks → one campus plane
          const cv = fieldI >= 0 ? 'pitch' : coverAt(this.world, X, Z);
          // one surface everywhere: the game's smooth ground (a separate campus plane met it with 1–2 m ledges)
          if (cv === 'pitch' || cv === 'parking' || cv === 'road' || cv === 'sidewalk') {
            const py = cv === 'pitch' ? this.pitchY(X, Z, scanAt, fieldI) : null; // a field or court: its own flat plane
            wp[i + 1] = py !== null ? py + lowerG[gi] : gDem; role[i / 3] = 1; continue;
          }
          // everything else on campus (grass slopes, berms) keeps its ground shape; school buildings are all mapped,
          // so anything tall out here (shaded tree blobs, light poles, fences) is clutter: onto the ground
          if (wp[i + 1] - gy > 5) { wp[i + 1] = gy; continue; }
        }
        if (gone) { wp[i + 1] = gy; continue; }
        const h = wp[i + 1] - gy;
        const onOwn = own !== null && (own as Uint8ClampedArray)[mi4] > 0;
        // the mapped outlines are up to metres off: what stands tall beside one is its wall, unless it's green or above the roof
        const roof = nearMask[mi4] > 0 ? roofBy(X, Z) : Infinity, tower = !(roof - gy < 120);
        if (Math.min(h, wp[i + 1] - bil(ground, X, Z)) > 25 && (nearMask[mi4] > 0 || onOwn) && !green(i / 3, nearMask[mi4 + 1] > 0 || onOwn ? 0.03 : 0.015, tower ? -0.01 : -0.03)) {
          if (home && roof - gy < 120 && !(nearMask[mi4 + 1] > 0)) { wp[i + 1] = gy; continue; } // (our outlines at home are good: a house's wall is right at them)
          if (tower) { role[i / 3] = 4; big[i / 3] = 1; continue; } // a big building's wall, unless it hangs on a tree
          if (wp[i + 1] < roof + 25) { role[i / 3] = 4; continue; } // a low one's wall or eaves
          wp[i + 1] = gy; continue;
        }
        // judgements from the 2D land-cover map
        const cov = fieldI >= 0 ? 'pitch' : coverAt(this.world, X, Z);
        const pavedHere = cov === 'road' || cov === 'sidewalk' || cov === 'parking' || cov === 'rail' || cov === 'pitch';
        if (h < -15 && !pavedHere) continue; // a real dip (creek, cutting) — but paved surfaces have none: flatten them too
        if (cov === 'water') { wp[i + 1] = gy; continue; } // ponds and pools: one flat surface
        if (pavedHere) { // courts, fields and tracks too: flat, on the same surface everywhere
          // paved: anything up to 4.5 m is a vehicle (cars, trucks, RVs, buses) → our traffic replaces it;
          // taller (street lights, signs, canopies) is real street furniture and stays.
          // Roads go exactly onto the game's road surface: one continuous plane across tiles (and the one cars drive on).
          const py = cov === 'pitch' ? this.pitchY(X, Z, scanAt, fieldI) : null; // fields and courts: each its own flat plane
          const flat = py !== null ? py + lowerG[gi] : gDem; // roads, sidewalks, rails, lots: exactly the game's ground
          // (clutter away from any building goes abroad only: in the US some downtown streets really are decks, high over the surveyed ground)
          if (h <= 250 || soft) { wp[i + 1] = flat; role[i / 3] = 1; if (h > 45) fell[i / 3] = 1; } // includes anything below: no dips in pavement
          continue;
        }
        // ground bumps, tree crowns (aerial-photo trees), and anything car/bush/fence-sized go onto the smooth ground;
        // anything taller that isn't a tree stays: that's a building the map doesn't have, or a real structure
        if (h <= 250 || home || soft || green(i / 3)) wp[i + 1] = gy; else role[i / 3] = 4; // (a mast, a tower)
      }
      // Paved edges: a triangle with one corner on the pavement and another (non-building) corner still off it
      // reads as a ledge or a ramp. Pull such corners within 3 m onto the paved corner's height (repeat to spread).
      const idx = m.geometry.index, nT = idx ? idx.count / 3 : wp.length / 9;
      for (let pass = 0; pass < 3; pass++) {
        let moved = 0;
        for (let t = 0; t < nT; t++) {
          const v = [0, 1, 2].map((q) => (idx ? idx.getX(t * 3 + q) : t * 3 + q));
          const paved = v.filter((a) => role[a] === 1);
          if (!paved.length || paved.length === 3) continue;
          for (const a of v) {
            if (role[a] !== 0) continue;
            for (const b of paved) {
              const dx = wp[a * 3] - wp[b * 3], dz = wp[a * 3 + 2] - wp[b * 3 + 2];
              if (dx * dx + dz * dz > 900 || Math.abs(wp[a * 3 + 1] - wp[b * 3 + 1]) < 4) continue;
              wp[a * 3 + 1] = wp[b * 3 + 1]; role[a] = 1; moved++; break;
            }
          }
        }
        if (!moved) break;
      }
      // The scan's mesh is coarse (corners 5–20 m apart): one corner on a raised verge or under a tree tilts the
      // whole triangle across the pavement. Corners of pavement triangles within 16 m that sit within -1.5…+4 m
      // of the pavement (a verge, not a wall or a ditch) come down onto it. Not spread further.
      for (let t = 0; t < nT; t++) {
        const v = [0, 1, 2].map((q) => (idx ? idx.getX(t * 3 + q) : t * 3 + q));
        if (!v.some((a) => role[a] === 1)) continue;
        for (const a of v) {
          if (role[a] !== 0) continue;
          let best = -1, bd = 160 * 160;
          for (const b of v) {
            if (role[b] !== 1) continue;
            const dx = wp[a * 3] - wp[b * 3], dz = wp[a * 3 + 2] - wp[b * 3 + 2], d2 = dx * dx + dz * dz;
            if (d2 < bd) { bd = d2; best = b; }
          }
          if (best < 0) continue;
          const dy = wp[a * 3 + 1] - wp[best * 3 + 1];
          if (dy > 40 || dy < -15 || Math.abs(dy) < 2) continue;
          wp[a * 3 + 1] = wp[best * 3 + 1]; role[a] = 3;
        }
      }
      const low = (k: number) => bil(home && surveyAt(this.world, wp[k * 3], wp[k * 3 + 2]) ? demR : ground, wp[k * 3], wp[k * 3 + 2]); // (where it's surveyed, that's the ground)
      for (const a of spikes(wp, idx ? (idx.array as ArrayLike<number>) : null, was, role, low)) wp[a * 3 + 1] = rest.get(a) ?? low(a);
      if (!home) this.openStreet(m, wp, fell, size);
      const left = noCurtains(wp, m.geometry.index ? (m.geometry.index.array as ArrayLike<number>) : null, was, (k) => {
        const mk = (Math.floor((wp[k * 3 + 2] - z0) / px) * mw + Math.floor((wp[k * 3] - x0) / px)) * 4;
        return mask[mk] > 0 || ((big[k] ? nearMask[mk] : nearMask[mk + 1]) > 0 && (role[k] === 2 || role[k] === 4)) || wp[k * 3] < kx0 || wp[k * 3] > kx1 || wp[k * 3 + 2] < kz0 || wp[k * 3 + 2] > kz1 || mask[mk + 2] > 0;
      }, low);
      if (left) m.geometry.setIndex(left);
      for (let k = 0; k < role.length; k++) {
        const X = wp[k * 3], Z = wp[k * 3 + 2], g0 = low(k), h = was[k * 3 + 1] - g0;
        seen2.push(X, Z);
        if (h < 28 || wp[k * 3 + 1] - (rest.get(k) ?? g0) > 12 || X < kx0 || X > kx1 || Z < kz0 || Z > kz1 || (role[k] === 1 && h < 50 && !green(k)) || (flats.length && onFlat(X, Z))) continue; // (under 5 m on pavement: a lorry)
        gone3.push(X, Z, h, green(k, 0) ? 1 : 0);
      }
      if (doBuildings) this.tidyBuildings(m, mi, wp, vgrid, cx, cz, rad, (X, Z) => bil(demR, X, Z));
      const bare = size <= 3200 && pix && uv ? underTrees(wp, was, m.geometry.index ? (m.geometry.index.array as ArrayLike<number>) : null, (k) => {
        if (role[k] === 0 && Math.abs(was[k * 3 + 1] - wp[k * 3 + 1]) < 8) return 3; // lawn
        if ((role[k] !== 2 && role[k] !== 4) || wp[k * 3 + 1] !== was[k * 3 + 1] || green(k, 0, -1)) return 0;
        const mk = (Math.floor((wp[k * 3 + 2] - z0) / px) * mw + Math.floor((wp[k * 3] - x0) / px)) * 4, h = wp[k * 3 + 1] - low(k);
        if (mask[mk] > 0 && wp[k * 3 + 1] > roofBy(wp[k * 3], wp[k * 3 + 2]) - 10) return 2;
        return nearMask[mk + 1] > 0 && h > 8 ? 1 : 0;
      }, (k) => rest.has(k), (a, b, c) => { const o = pixel(pix, (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3, (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3); return [pix.d[o], pix.d[o + 1], pix.d[o + 2]]; }, low, (v) => !v.some((k) => big[k]) || v.filter((k) => green(k, 0.015, -0.01)).length > 1, (k) => { // as high as the house there; nothing where there's none
        const X = wp[k * 3], Z = wp[k * 3 + 2], mk = (Math.floor((Z - z0) / px) * mw + Math.floor((X - x0) / px)) * 4, r = roofBy(X, Z);
        return flats.length && onFlat(X, Z) ? Infinity : r < Infinity && (mask[mk] > 0 || nearMask[mk] > 0 || nearMask[mk + 1] > 0) ? r + 8 : low(k);
      }) : null;
      const sunk = (a: ArrayLike<number>, i: number) => lowerG[Math.floor((a[i + 2] - z0) / C) * nx + Math.floor((a[i] - x0) / C)] || 0;
      for (let i = 0; i < wp.length; i += 3) wp[i + 1] -= sunk(wp, i);
      writeBack(m, wp);
      if (bare?.at.length) {
        const p = Float32Array.from(bare.pos); toLocal.multiplyMatrices(this.tiles.group.matrixWorld, m.matrixWorld).invert();
        for (let i = 0; i < p.length; i += 3) { v.set(p[i], p[i + 1] - sunk(p, i), p[i + 2]).applyMatrix4(toLocal); p[i] = v.x; p[i + 1] = v.y; p[i + 2] = v.z; }
        patch(m, bare.at, p, bare.col);
      }
    });
    if (size <= 7000) this.plant(size, cx, cz, rad, seen2, gone3);
    this.cleaned++;
  }

  /** The trees that went: ours stand in for them, where none does yet; and those that do get the height they really have. */
  private plant(size: number, x: number, z: number, rad: number, seen: number[], tops: number[]) {
    const w = this.world, T = w.trees, trees = (w.scanTrees ??= new ScanTrees());
    const built = (X: number, Z: number) => { // in a house, or half a metre from its wall (also in the pieces next door)
      const l = [...buildingsNear(w, X, Z, 25).map((b) => this.outlineOf(b)), ...w.stands];
      return l.length > 0 && [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]].some(([a, b]) => l.some((o) => inPoly(o, X + a, Z + b)));
    };
    if (size < 3300 && T.length) measureTrees(w, tops, this.treesNear(x, z, rad));
    trees.learn(size, seen, tops, (x, y, r) => {
      const p = offRoad(w, x, y); if (!p || built(p[0], p[1]) || coverAt(w, p[0], p[1]) === 'water') return null;
      return this.treesNear(p[0], p[1], r + 60).some((i) => Math.hypot(T[i] - p[0], T[i + 1] - p[1]) < Math.max(r, T[i + 2] % 1000) * 0.9) ? null : p;
    });
  }

  /** Where the scan has only the trees' tops over a street, pressing them flat paints it with leaves: those bits go, and the street painted from the map (infill.ts) shows. */
  private openStreet(m: THREE.Mesh, wp: Float32Array, fell: Uint8Array, size: number) {
    if (size > 7000) return;
    const w = this.world, idx = m.geometry.index, n = idx ? idx.count : wp.length / 3, keep: number[] = [], gone: number[] = [];
    for (let t = 0; t + 2 < n; t += 3) {
      const v = [0, 1, 2].map((q) => (idx ? idx.getX(t + q) : t + q));
      (fell[v[0]] && fell[v[1]] && fell[v[2]] ? gone : keep).push(...v);
    }
    if (!gone.length) return;
    m.geometry.setIndex(keep);
    const bare = (w.bare ??= new Uint8Array(w.hgt.length)), H = w.hcell;
    for (let t = 0; t < gone.length; t += 3) {
      const X = [0, 1, 2].map((q) => wp[gone[t + q] * 3]), Z = [0, 1, 2].map((q) => wp[gone[t + q] * 3 + 2]);
      for (let j = Math.floor((Math.min(...Z) - w.hy0) / H); j <= Math.ceil((Math.max(...Z) - w.hy0) / H); j++) for (let i = Math.floor((Math.min(...X) - w.hx0) / H); i <= Math.ceil((Math.max(...X) - w.hx0) / H); i++) if (i >= 0 && j >= 0 && i < w.hnx && j < w.hny) bare[j * w.hnx + i] = 1;
    }
  }

  /**
   * Mapped buildings we reshape (school campuses for now): the scan's walls hang like draped cloth (melted,
   * flared at the base, wavy eaves). Each building is prepared once from the first fine tile that holds all of
   * it (cached, so every tile and level of detail agrees): its roof is measured as a 1 m height grid, and how
   * well its OSM outline matches the scan.
   */
  private bprep = new Map<number, BPrep>();
  /** Wall/eave vertices moved so far (diagnostics). */
  shapedN = 0;
  /** Scan vertices decided by the lidar/map fusion (diagnostics). */
  fusedN = 0;
  shapeSkip = { noPrep: 0, stepped: 0, mismatch: 0, ok: 0 };
  /** School buildings get clean walls. (Houses did too: it took the upper floor off many of them. The scan's own are better.) */
  private shapes(b: Bld) { const x = (b.minx + b.maxx) / 2, y = (b.miny + b.maxy) / 2; return (b.maxx - b.minx) * (b.maxy - b.miny) >= 2500 && this.world.schools.some((s) => Math.hypot(s.x - x, s.y - y) < s.r); }
  /** The building's outline as it sits in the scan (registered when prepared), else the map's. */
  private outlineOf(b: Bld): ArrayLike<number> { return this.bprep.get(b.id)?.pts ?? b.pts; }
  /** Raised scan points per building pooled from the fine tiles that hold a piece of it (a building is often split
   *  across 40–80 m tiles, and the coarse tile that holds all of it has too few points), and which 4 m cells of
   *  its surroundings those tiles have covered: once all are covered the measurement is final. */
  private bpool = new Map<number, { x: number[]; z: number[]; y: number[]; g: number[]; seen: Set<string>; cov: Uint8Array; cw: number; ch: number }>();
  private prepBuilding(b: Bld, worldPos: Float32Array[], vgrid: VGrid, tb: [number, number, number, number], size: number): BPrep | null {
    const have = this.bprep.get(b.id);
    if (have?.final) return have;
    const M = 60; // look 6 m around the outline
    const fine = size <= 1600;
    if (!fine && have) return have; // coarse tiles only stand in until fine ones arrive
    // raised scan points (≥ 2.5 m over the ground) around the building, minus tree crowns from the aerial tree map
    const trees = this.treesNear((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2, Math.max(b.maxx - b.minx, b.maxy - b.miny) / 2 + 200), T = this.world.trees;
    let ex: number[] = [], ez: number[] = [], ey: number[] = [], eg: number[] = [];
    let final = false;
    vgrid.each(b.minx - M, b.maxx + M, b.miny - M, b.maxy + M, (mi, i) => {
      const wp = worldPos[mi], x = wp[i], z = wp[i + 2];
      if (x < b.minx - M || x > b.maxx + M || z < b.miny - M || z > b.maxy + M) return;
      const g = fineHeightAt(this.world, x, z);
      if (wp[i + 1] - g < 25) return;
      for (const t of trees) { const r = (T[t + 2] % 1000) + 10; if ((T[t] - x) ** 2 + (T[t + 1] - z) ** 2 < r * r) return; }
      ex.push(x); ez.push(z); ey.push(wp[i + 1]); eg.push(g);
    });
    if (fine) {
      let pool = this.bpool.get(b.id);
      if (!pool) {
        const cw = Math.ceil((b.maxx - b.minx + 2 * M) / 40) + 1, ch = Math.ceil((b.maxy - b.miny + 2 * M) / 40) + 1;
        this.bpool.set(b.id, (pool = { x: [], z: [], y: [], g: [], seen: new Set(), cov: new Uint8Array(cw * ch), cw, ch }));
      }
      const tkey = `${Math.round(tb[0])}|${Math.round(tb[2])}|${Math.round(size)}`;
      if (!pool.seen.has(tkey)) {
        pool.seen.add(tkey);
        for (let k = 0; k < ex.length; k++) { pool.x.push(ex[k]); pool.z.push(ez[k]); pool.y.push(ey[k]); pool.g.push(eg[k]); }
        // only the finest tiles count toward "measured everywhere": mid-size ones add points but are too sparse to settle it
        if (size <= 800) for (let j = 0; j < pool.ch; j++) for (let i = 0; i < pool.cw; i++) {
          const X = b.minx - M + (i + 0.5) * 40, Z = b.miny - M + (j + 0.5) * 40;
          if (X >= tb[0] && X <= tb[1] && Z >= tb[2] && Z <= tb[3]) pool.cov[j * pool.cw + i] = 1;
        }
      } else if (have) return have;
      ex = pool.x; ez = pool.z; ey = pool.y; eg = pool.g;
      final = pool.cov.every((c) => c === 1);
    }
    if (ex.length < 20) return null;
    // Registration was tried (best shift within ±3 m) but the first tile holding a whole building is a coarse
    // parent (vertices ~4 m apart), so it fitted noise; the outlines match the roofs to ~1 m anyway. Instead:
    // if many raised points sit 2.5–6 m outside the outline, scan and map disagree → leave this one as scanned.
    let far = 0;
    for (let k = 0; k < ex.length; k++) { const d = signedDist(b.pts, b.pts, ex[k], ez[k]).d; if (d > 25 && d < 60) far++; }
    const dx = 0, dz = 0;
    const pts = Float32Array.from(b.pts, (v, k) => v + (k % 2 ? dz : dx));
    const minx = b.minx + dx, maxx = b.maxx + dx, miny = b.miny + dz, maxy = b.maxy + dz;
    // inward normal per edge (outline winding varies)
    const np = pts.length / 2, inN = new Float32Array(np * 2);
    for (let i = 0, j = np - 1; i < np; j = i++) {
      const ax = pts[j * 2], az = pts[j * 2 + 1], vx = pts[i * 2] - ax, vz = pts[i * 2 + 1] - az, L = Math.hypot(vx, vz) || 1;
      let nx = -vz / L, nz = vx / L;
      if (!inPoly(pts, ax + vx / 2 + nx * 3, az + vz / 2 + nz * 3)) { nx = -nx; nz = -nz; }
      inN[i * 2] = nx; inN[i * 2 + 1] = nz;
    }
    // roof: highest raised point per 1 m cell well inside (≥ 0.8 m from the walls), then a 3×3 median
    const G = 10, gw = Math.ceil((maxx - minx) / G) + 1, gh = Math.ceil((maxy - miny) / G) + 1;
    const top = new Float32Array(gw * gh).fill(NaN);
    for (let k = 0; k < ex.length; k++) {
      if (signedDist(pts, inN, ex[k], ez[k]).d > -8) continue;
      const c = Math.floor((ez[k] - miny) / G) * gw + Math.floor((ex[k] - minx) / G);
      if (c >= 0 && c < top.length && !(top[c] >= ey[k])) top[c] = ey[k];
    }
    const roof = new Float32Array(gw * gh).fill(NaN), tmp: number[] = [];
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      tmp.length = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < gw && jj < gh && top[jj * gw + ii] === top[jj * gw + ii]) tmp.push(top[jj * gw + ii]); }
      if (tmp.length >= 3) { tmp.sort((a, c) => a - c); roof[j * gw + i] = tmp[tmp.length >> 1]; }
    }
    // sparse data (mid-size tiles): fall back to the raw per-cell tops, then to one roof height for the lot
    if (!roof.some((v) => v === v)) roof.set(top);
    if (!roof.some((v) => v === v)) {
      const inside: number[] = [];
      for (let k = 0; k < ex.length; k++) if (signedDist(pts, inN, ex[k], ez[k]).d < 0) inside.push(ey[k]);
      if (inside.length < 3) return null;
      inside.sort((a, c) => a - c); roof.fill(inside[inside.length >> 1]);
    }
    const all = Array.from(roof).filter((v) => v === v).sort((a, c) => a - c);
    if (!all.length) return null;
    const prep: BPrep = {
      pts, inN, dx, dz, minx, maxx, miny, maxy, gw, gh, roof, final, mismatch: far / ex.length,
      faceOff: new Float32Array(np), faceTop: new Float32Array(np).fill(NaN), faceFinal: new Uint8Array(np),
      eave: new Float32Array(np), wallCol: [0.82, 0.8, 0.76], roofCol: [0.55, 0.3, 0.33], colN: 0, proxy: false, proxyKey: '', id: b.id,
      typical: all[Math.floor(all.length * 0.5)], hi: all[Math.floor(all.length * 0.95)],
      stepped: all[Math.floor(all.length * 0.95)] - all[Math.floor(all.length * 0.05)] > 40, // bleachers, grandstands
    };
    for (let e = 0, j = np - 1; e < np; j = e++) { // eave per wall: the roof 1.5–3.5 m inside its middle
      const mx = (pts[j * 2] + pts[e * 2]) / 2, mz = (pts[j * 2 + 1] + pts[e * 2 + 1]) / 2;
      let H = NaN;
      for (const step of [15, 25, 35, 50]) { H = this.roofAt(prep, mx + inN[e * 2] * step, mz + inN[e * 2 + 1] * step); if (H === H) break; }
      prep.eave[e] = H === H ? H : prep.typical;
      // surveyed: the lidar's roof just inside this wall (median of 5 spots, 1.2 m in) is the real eave
      const L = Math.hypot(pts[e * 2] - pts[j * 2], pts[e * 2 + 1] - pts[j * 2 + 1]), hs: number[] = [];
      for (const t of [0.15, 0.32, 0.5, 0.68, 0.85]) {
        const sx = pts[j * 2] + (pts[e * 2] - pts[j * 2]) * t + inN[e * 2] * 12, sz = pts[j * 2 + 1] + (pts[e * 2 + 1] - pts[j * 2 + 1]) * t + inN[e * 2 + 1] * 12;
        const sv = L > 30 ? surveyAt(this.world, sx, sz) : null;
        if (sv && sv.k === 4 && sv.top - sv.ground > 20) hs.push(sv.top);
      }
      if (hs.length >= 3) { hs.sort((a, c) => a - c); prep.eave[e] = hs[hs.length >> 1]; }
    }
    if (have) { prep.proxy = have.proxy; prep.wallCol = have.wallCol; prep.roofCol = have.roofCol; prep.colN = have.colN; prep.faceOff.set(have.faceOff.length === np ? have.faceOff : prep.faceOff); prep.faceTop.set(have.faceTop.length === np ? have.faceTop : prep.faceTop); prep.faceFinal.set(have.faceFinal.length === np ? have.faceFinal : prep.faceFinal); } // rebuilt with the better data below
    this.bprep.set(b.id, prep);
    if (final) this.bpool.delete(b.id);
    return prep;
  }
  /**
   * Where each wall's outer face really is: the 85th percentile of how far raised scan points (≥ 1.5 m up, not
   * tree crowns) reach out from that outline edge — the wall itself, or the edge of a covered walkway along it —
   * and the face's top (75th percentile height of points near it). From a fine tile (≤ ~80 m) with enough points
   * it's kept and shared, so the same wall in neighbouring tiles snaps to the same line.
   */
  private measureFaces(p: BPrep, worldPos: Float32Array[], meshes: THREE.Mesh[], vgrid: VGrid, size: number) {
    const np = p.pts.length / 2;
    if (size <= 800) this.sampleColours(p, worldPos, meshes, vgrid);
    if (p.faceFinal.every((f) => f)) return;
    const trees = this.treesNear((p.minx + p.maxx) / 2, (p.miny + p.maxy) / 2, Math.max(p.maxx - p.minx, p.maxy - p.miny) / 2 + 200), T = this.world.trees;
    const ds: number[][] = Array.from({ length: np }, () => []), ys: number[][] = Array.from({ length: np }, () => []), gs: number[][] = Array.from({ length: np }, () => []);
    vgrid.each(p.minx - 50, p.maxx + 50, p.miny - 50, p.maxy + 50, (mi, i) => {
      const wp = worldPos[mi], x = wp[i], z = wp[i + 2];
      if (x < p.minx - 50 || x > p.maxx + 50 || z < p.miny - 50 || z > p.maxy + 50) return;
      const n = signedDist(p.pts, p.inN, x, z);
      if (n.d < -25 || n.d > 50) return;
      const g = fineHeightAt(this.world, x, z);
      if (wp[i + 1] - g < 15 || wp[i + 1] > p.eave[n.e] + 10) return; // walls and walkways sit below the eave
      for (const t of trees) { const r = (T[t + 2] % 1000) + 10; if ((T[t] - x) ** 2 + (T[t + 1] - z) ** 2 < r * r) return; }
      ds[n.e].push(n.d); ys[n.e].push(wp[i + 1]); gs[n.e].push(g);
    });
    const fine = size <= 800;
    for (let e = 0; e < np; e++) {
      if (p.faceFinal[e]) continue;
      const d = ds[e];
      if (d.length < 8) continue;
      const sd = [...d].sort((a, c) => a - c), off = Math.max(-10, Math.min(45, sd[Math.floor(sd.length * 0.85)]));
      const top: number[] = [];
      for (let k = 0; k < d.length; k++) if (d[k] > off - 15 && d[k] < off + 3) top.push(ys[e][k]);
      top.sort((a, c) => a - c);
      let faceTop = top.length >= 4 ? top[Math.floor(top.length * 0.75)] : NaN;
      let faceOff = off;
      if (off >= 15) {
        // a covered walkway has a level roof: heights between the wall and its edge bunch up (IQR < 0.8 m), 2.3 m
        // or more over the ground. A spread is tree or scan junk against the wall — not a walkway, just the wall.
        const under: number[] = [], gl: number[] = [];
        for (let k = 0; k < d.length; k++) if (d[k] > 5 && d[k] <= off) { under.push(ys[e][k]); gl.push(gs[e][k]); }
        under.sort((a, c) => a - c); gl.sort((a, c) => a - c);
        const iqr = under.length >= 6 ? under[Math.floor(under.length * 0.75)] - under[Math.floor(under.length * 0.25)] : Infinity;
        const walkTop = under.length ? under[Math.floor(under.length * 0.75)] : NaN, gMid = gl.length ? gl[gl.length >> 1] : 0;
        if (iqr < 8 && walkTop - gMid > 23) faceTop = walkTop;
        else { faceOff = Math.min(off, 5); faceTop = NaN; }
      }
      p.faceOff[e] = faceOff;
      p.faceTop[e] = faceTop;
      if (fine && d.length >= 12) p.faceFinal[e] = 1;
    }
  }

  /** Roof height of a prepared building at (x, z) (its median grid; the typical roof where it has no data). */
  private roofAt(p: BPrep, x: number, z: number) {
    const i = Math.floor((x - p.minx) / 10), j = Math.floor((z - p.miny) / 10);
    const v = i >= 0 && j >= 0 && i < p.gw && j < p.gh ? p.roof[j * p.gw + i] : NaN;
    return v === v ? v : NaN;
  }

  /** Wall and roof colours from the photo textures (fine tiles only): the brighter half of wall samples
   *  (walls under walkways are in shadow), the middle of roof samples. */
  private sampleColours(p: BPrep, worldPos: Float32Array[], meshes: THREE.Mesh[], vgrid: VGrid) {
    if (p.colN >= 60) return;
    const wall: number[][] = [], roof: number[][] = [];
    const pixOf = meshes.map((m) => this.texPixels(m)), uvOf = meshes.map((m) => m.geometry.getAttribute('uv'));
    vgrid.each(p.minx - 20, p.maxx + 20, p.miny - 20, p.maxy + 20, (mi, i) => {
      const pix = pixOf[mi], uv = uvOf[mi], wp = worldPos[mi];
      if (!pix || !uv) return;
      const x = wp[i], z = wp[i + 2];
      if (x < p.minx - 20 || x > p.maxx + 20 || z < p.miny - 20 || z > p.maxy + 20) return;
      const n = signedDist(p.pts, p.inN, x, z), g = fineHeightAt(this.world, x, z), y = wp[i + 1], H = p.eave[n.e];
      const isWall = Math.abs(n.d) < 15 && y > g + 10 && y < H - 10, isRoof = n.d < -30 && Math.abs(y - this.roofAtOr(p, x, z)) < 10;
      if (!isWall && !isRoof) return;
      const o = pixelAt(pix, uv, i / 3), c = [pix.d[o] / 255, pix.d[o + 1] / 255, pix.d[o + 2] / 255];
      (isWall ? wall : roof).push(c);
    });
    const pick = (a: number[][], lo: number, hi: number): [number, number, number] | null => {
      if (a.length < 10) return null;
      a.sort((x, y) => x[0] + x[1] + x[2] - (y[0] + y[1] + y[2]));
      const s2 = a.slice(Math.floor(a.length * lo), Math.max(Math.floor(a.length * lo) + 1, Math.floor(a.length * hi)));
      return [0, 1, 2].map((k) => s2.reduce((t, c) => t + c[k], 0) / s2.length) as [number, number, number];
    };
    const wc = pick(wall, 0.5, 0.9), rc = pick(roof, 0.3, 0.8);
    if (wc) p.wallCol = wc;
    if (rc) p.roofCol = rc;
    p.colN += wall.length;
  }
  private roofAtOr(p: BPrep, x: number, z: number) { const v = this.roofAt(p, x, z); return v === v ? v : p.typical; }

  /**
   * In one scan mesh, for every reshaped building: roofs onto their median grid (lumps, spikes and branches
   * gone), sagging eaves lifted level, and the scan's walls cut out — steep triangles along the outline (the
   * draped, melted walls) and the solid curtains photogrammetry hangs under covered walkways. Our own clean
   * walls (buildProxy) stand in their place, so the building keeps the map's shape and the scan's height.
   */
  private tidyBuildings(m: THREE.Mesh, mi: number, wp: Float32Array, vgrid: VGrid, cx: number, cz: number, rad: number, groundAt: (x: number, z: number) => number) {
    const idx = m.geometry.index;
    // triangles bucketed by centroid (20 m), built on first use
    let tgrid: Map<number, number[]> | null = null;
    const triGrid = () => {
      if (tgrid) return tgrid;
      tgrid = new Map();
      if (!idx) return tgrid;
      const A = idx.array;
      for (let t = 0; t < A.length; t += 3) {
        const a = A[t] * 3, b2 = A[t + 1] * 3, c = A[t + 2] * 3;
        const k = Math.floor((wp[a] + wp[b2] + wp[c]) / 600) * 100003 + Math.floor((wp[a + 2] + wp[b2 + 2] + wp[c + 2]) / 600);
        let l = tgrid.get(k); if (!l) tgrid.set(k, (l = [])); l.push(t);
      }
      return tgrid;
    };
    for (const b of buildingsNear(this.world, cx, cz, rad)) {
      if (!this.shapes(b) || this.near?.ids.has(b.id)) continue;
      const p = this.bprep.get(b.id);
      if (!p) { this.shapeSkip.noPrep++; continue; }
      if (p.stepped) { this.shapeSkip.stepped++; continue; } // stepped seating stays as scanned
      if (p.mismatch > 0.6) { this.shapeSkip.mismatch++; continue; } // the map doesn't match the scan here
      this.shapeSkip.ok++;
      const reach = 25 + Math.max(0, ...Array.from(p.faceOff), SCAN_WALLS ? 50 : 0);
      // Where each metre of each wall really stands in the scan: the median offset (from the map's outline) of the
      // scan's wall points there, smoothed, so a garage or bay that sticks out past the map's outline is its own face.
      // Walkways along schools (a level roof well out from the wall) keep the wall on the outline instead.
      const np = p.pts.length / 2;
      const edgeT = (n: { e: number; qx: number; qz: number }) => { const j = (n.e + np - 1) % np; return Math.hypot(n.qx - p.pts[j * 2], n.qz - p.pts[j * 2 + 1]); };
      let faces: number[][] | null = null;
      if (SCAN_WALLS) {
        const bins: number[][][] = Array.from({ length: np }, (_, e) => { const j = (e + np - 1) % np; return Array.from({ length: Math.max(1, Math.ceil(Math.hypot(p.pts[e * 2] - p.pts[j * 2], p.pts[e * 2 + 1] - p.pts[j * 2 + 1]) / 10)) }, () => []); });
        vgrid.each(p.minx - reach, p.maxx + reach, p.miny - reach, p.maxy + reach, (_mi, i) => {
          const x = wp[i], z = wp[i + 2];
          if (x < p.minx - reach || x > p.maxx + reach || z < p.miny - reach || z > p.maxy + reach) return;
          const n = signedDist(p.pts, p.inN, x, z);
          if (n.d < -20 || n.d > 60) return;
          const g = groundAt(x, z), y = wp[i + 1], H = p.eave[n.e];
          if (y < g + 8 || y > H - 3) return; // the wall's middle: no ground, no roof edge
          const bl = bins[n.e], k = Math.min(bl.length - 1, Math.floor(edgeT(n) / 10));
          bl[k].push(n.d);
        }, mi);
        faces = bins.map((bl, e) => {
          const walk = b.kind !== 0 && p.faceOff[e] >= 15;
          const med = bl.map((v) => (v.length >= 2 ? [...v].sort((a2, b2) => a2 - b2)[v.length >> 1] : NaN));
          // gaps take their nearest measured neighbour; then a 3-wide median; snap to 25 cm, between 1 m in and 5 m out
          for (let k = 0; k < med.length; k++) if (med[k] !== med[k]) { for (let r = 1; r < med.length; r++) { const a2 = med[k - r], b2 = med[k + r]; if (a2 === a2 && a2 !== undefined) { med[k] = a2; break; } if (b2 === b2 && b2 !== undefined) { med[k] = b2; break; } } }
          return med.map((v, k) => {
            if (walk) return NaN;
            const w3 = [med[k - 1], v, med[k + 1]].filter((q) => q === q && q !== undefined).sort((a2, b2) => a2 - b2);
            const m = w3.length ? w3[w3.length >> 1] : 0;
            return Math.max(-10, Math.min(50, Math.round((m === m ? m : 0) / 2.5) * 2.5));
          });
        });
      }
      const faceAt = (n: { e: number; qx: number; qz: number }): number | null => {
        const f = faces![n.e], v = f[Math.min(f.length - 1, Math.floor(edgeT(n) / 10))];
        return v === v ? v : null;
      };
      vgrid.each(p.minx - reach, p.maxx + reach, p.miny - reach, p.maxy + reach, (_mi, i) => {
        const x = wp[i], z = wp[i + 2];
        if (x < p.minx - reach || x > p.maxx + reach || z < p.miny - reach || z > p.maxy + reach) return;
        const n = signedDist(p.pts, p.inN, x, z);
        if (n.d < -1e9) return;
        const g = groundAt(x, z), y = wp[i + 1], H = p.eave[n.e];
        if (faces) { // the scan's own wall, photo and all, stood straight up where the scan says that stretch of wall is
          const fo = faceAt(n), walk = fo === null;
          const tgt = walk ? 0 : fo;
          if (n.d > -20 && n.d < tgt + 25 && y > g + 2) {
            const ix = p.inN[n.e * 2], iz = p.inN[n.e * 2 + 1];
            if (y < H + 3) { // wall
              wp[i] = n.qx - ix * tgt; wp[i + 2] = n.qz - iz * tgt;
              if (y > H - 4) wp[i + 1] = H; // the wall's top edge level with the eave
            } else if (n.d > tgt) { // the roof's edge hanging out past the wall: a short overhang, level with the eave
              const dd = Math.min(n.d, tgt + 6);
              wp[i] = n.qx - ix * dd; wp[i + 2] = n.qz - iz * dd; wp[i + 1] = H;
            } else { // just inside the wall: onto the measured roof
              const lr = surveyRoof(this.world, x, z);
              wp[i + 1] = Math.max(H, lr === lr ? lr : Math.min(this.roofAtOr(p, x, z), p.hi + 5));
            }
            this.shapedN++;
            return;
          }
        }
        if (n.d > -0.01) return; // vertices outside are handled by cutting triangles
        if (y - g < 25) return; // a courtyard or a hole in the scan: leave it
        if (n.d < -8) { // roof: onto the measured roof (lidar) where surveyed, else the scan's smoothed grid
          const lr = surveyRoof(this.world, x, z);
          wp[i + 1] = lr === lr ? lr : Math.min(this.roofAtOr(p, x, z), p.hi + 5);
          if (n.d > -25 && wp[i + 1] < H) wp[i + 1] = H; // a sagging eave comes up level with the wall top
        } else if (y < H && y > H - 15) wp[i + 1] = H;
      }, mi);
      if (!idx) continue;
      // cut the scan's walls: steep triangles in the wall band, and anything hanging under a walkway roof
      const A = idx.array as Uint16Array | Uint32Array, TG = triGrid(), cand: number[] = [];
      for (let ga = Math.floor((p.minx - reach) / 200); ga <= Math.floor((p.maxx + reach) / 200); ga++)
        for (let gb = Math.floor((p.miny - reach) / 200); gb <= Math.floor((p.maxy + reach) / 200); gb++) { const l = TG.get(ga * 100003 + gb); if (l) for (const t of l) cand.push(t); }
      for (const t of cand) {
        const a = A[t] * 3, b2 = A[t + 1] * 3, c = A[t + 2] * 3;
        if (a === b2 && b2 === c) continue;
        const x = (wp[a] + wp[b2] + wp[c]) / 3, z = (wp[a + 2] + wp[b2 + 2] + wp[c + 2]) / 3;
        if (x < p.minx - reach || x > p.maxx + reach || z < p.miny - reach || z > p.maxy + reach) continue;
        const n = signedDist(p.pts, p.inN, x, z), off = Math.max(0, p.faceOff[n.e]), walk = off >= 15;
        if (n.d < -20 || n.d > (walk ? off : 0) + 25) continue;
        const y = (wp[a + 1] + wp[b2 + 1] + wp[c + 1]) / 3, g = groundAt(x, z), H = p.eave[n.e];
        if (y < g + 1) continue; // the ground itself stays
        const ux = wp[b2] - wp[a], uy = wp[b2 + 1] - wp[a + 1], uz = wp[b2 + 2] - wp[a + 2];
        const vx = wp[c] - wp[a], vy = wp[c + 1] - wp[a + 1], vz = wp[c + 2] - wp[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz) || 1;
        const steep = Math.abs(ny) / nl < 0.7;
        const top = p.faceTop[n.e];
        const underWalk = walk && top === top && n.d > -20 && y < top - 3;
        const hugging = !walk && n.d > 0 && y < H + 5; // leftover drape just outside a plain wall: our wall is there now
        if (SCAN_WALLS ? underWalk : (steep && y < H + 5) || underWalk || hugging) { A[t + 1] = A[t]; A[t + 2] = A[t]; this.shapedN++; } // degenerate = gone
      }
      idx.needsUpdate = true;
    }
  }

  /** Shared facade texture: two 4 m bays (a window bay, a plain bay), stucco grain, a darker plinth. */
  private facadeTex: THREE.CanvasTexture | null = null;
  private proxyMat: THREE.MeshBasicMaterial | null = null;
  private facade() {
    if (this.facadeTex) return this.facadeTex;
    const W = 256, H = 128, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#f2f0ec'; g.fillRect(0, 0, W, H);
    for (let k = 0; k < 2600; k++) { const v = 225 + Math.random() * 30; g.fillStyle = `rgb(${v},${v},${v - 4})`; g.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5); }
    // 1 px = 4 m / 128: window 1.8 m wide, 1.0–2.3 m up, in the left bay; a plinth band 0–0.25 m; the plain bay
    // keeps a flat patch at its top for roofs/undersides (v ≈ 0.95)
    const m2px = 128 / 40;
    const wx = 64 - 9 * m2px, ww = 18 * m2px, wy0 = H - 23 * m2px, wh = 13 * m2px;
    g.fillStyle = '#d8d6d2'; g.fillRect(wx - 3, wy0 - 3, ww + 6, wh + 6); // frame
    const grd = g.createLinearGradient(0, wy0, 0, wy0 + wh); grd.addColorStop(0, '#41505c'); grd.addColorStop(1, '#2a333b');
    g.fillStyle = grd; g.fillRect(wx, wy0, ww, wh);
    g.fillStyle = '#9aa3a8'; g.fillRect(wx + ww / 2 - 1, wy0, 2, wh); // mullion
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, H - 2.5 * m2px, W, 2.5 * m2px); // plinth
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return (this.facadeTex = t);
  }

  /**
   * Clean stand-in walls for a reshaped building: each outline edge extruded from the lidar ground (0.5 m
   * below, so no gaps) to that wall's eave, with the facade texture tinted by the photo's wall colour and
   * shaded by facing (the photos have midday sun); a flat backstop just under the roof so no gap shows where
   * the scan's sagging edge was cut; and for walkways, the roof underside, a fascia and posts.
   */
  /** Stand-in walls are batched per 300 m area: one mesh (one draw call) per area, rebuilt a few per frame. */
  private areas = new Map<number, { mesh: THREE.Mesh | null; parts: Map<number, { pos: Float32Array; col: Float32Array; uv: Float32Array }>; dirty: boolean; x: number; z: number }>();
  private areaOf(p: BPrep) {
    const ax = Math.floor((p.minx + p.maxx) / 2 / 3000), az = Math.floor((p.miny + p.maxy) / 2 / 3000), k = ax * 100003 + az;
    let a = this.areas.get(k);
    if (!a) this.areas.set(k, (a = { mesh: null, parts: new Map(), dirty: false, x: (ax + 0.5) * 3000, z: (az + 0.5) * 3000 }));
    return a;
  }
  /** Rebuild changed area meshes (a few per frame) and drop the ones far from the player. */
  private updateAreas(px: number, pz: number) {
    let n = 0;
    for (const [k, a] of this.areas) {
      if (Math.hypot(a.x - px, a.z - pz) > 9000) { // far away: free it (rebuilt from the cache if we come back)
        if (a.mesh) { this.extras.remove(a.mesh); a.mesh.geometry.dispose(); }
        for (const id of a.parts.keys()) { const p = this.bprep.get(id); if (p) { p.proxy = false; p.proxyKey = ''; } }
        this.areas.delete(k); continue;
      }
      if (!a.dirty || n >= 3) continue;
      n++; a.dirty = false;
      let len = 0; for (const q of a.parts.values()) len += q.pos.length;
      const pos = new Float32Array(len), col = new Float32Array(len), uv = new Float32Array((len / 3) * 2);
      let o = 0, ou = 0;
      for (const q of a.parts.values()) { pos.set(q.pos, o); col.set(q.col, o); uv.set(q.uv, ou); o += q.pos.length; ou += q.uv.length; }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.computeBoundingSphere();
      if (a.mesh) { a.mesh.geometry.dispose(); a.mesh.geometry = geo; }
      else {
        if (!this.proxyMat) {
          this.proxyMat = new THREE.MeshBasicMaterial({ map: this.facade(), vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
          this.mats.add(this.proxyMat as THREE.Material & { color?: THREE.Color }); // night/time-of-day tint like the scan
        }
        a.mesh = new THREE.Mesh(geo, this.proxyMat); a.mesh.matrixAutoUpdate = false; this.extras.add(a.mesh);
      }
    }
  }
  private buildProxy(p: BPrep) {
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const quad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx2: number, cy: number, cz2: number, dx: number, dy: number, dz: number, c: number[], u0: number, v0: number, u1: number, v1: number) => {
      pos.push(ax, ay, az, bx, by, bz, cx2, cy, cz2, ax, ay, az, cx2, cy, cz2, dx, dy, dz);
      for (let k = 0; k < 6; k++) col.push(c[0], c[1], c[2]);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    };
    const flatUV = [0.75, 0.95, 0.75, 0.95] as const;
    const gAt = (x: number, z: number) => fineHeightAt(this.world, x, z);
    const np = p.pts.length / 2, wc = p.wallCol, rc = p.roofCol;
    const sun = [-0.45, 0.89]; // photos lit from the south-ish: +z is south
    let capH = Infinity;
    for (let e = 0, j = np - 1; e < np; j = e++) {
      const ax = p.pts[j * 2], az = p.pts[j * 2 + 1], bx = p.pts[e * 2], bz = p.pts[e * 2 + 1], L = Math.hypot(bx - ax, bz - az);
      if (L < 1) continue;
      const H = p.eave[e]; capH = Math.min(capH, H);
      const ox = -p.inN[e * 2], oz = -p.inN[e * 2 + 1];
      const shade = 0.8 + 0.2 * Math.max(0, ox * sun[0] + oz * sun[1]);
      const c = [wc[0] * shade, wc[1] * shade, wc[2] * shade];
      const segs = Math.max(1, Math.ceil(L / 40));
      for (let k = 0; k < segs; k++) {
        const t0 = k / segs, t1 = (k + 1) / segs;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const g0 = gAt(x0, z0), g1 = gAt(x1, z1);
        const u0 = (L * t0) / 80, u1 = (L * t1) / 80; // 8 m per texture (two bays)
        // v measured from the local ground: windows sit at the same height above it everywhere
        quad(x0, g0 - 5, z0, x1, g1 - 5, z1, x1, H, z1, x0, H, z0, c, u0, -5 / 40, u1, (H - g1) / 40);
        // (u/v per corner: the quad helper takes one v range; the small slope difference is invisible)
      }
      // covered walkway along this wall: underside, fascia, posts
      const off = p.faceOff[e], top = p.faceTop[e];
      if (off >= 15 && top === top) {
        const gm = gAt((ax + bx) / 2, (az + bz) / 2);
        if (top - gm > 22 && top < H + 8) {
          const yU = top - 1, fx = ox * off, fz = oz * off;
          const dark = [wc[0] * 0.42, wc[1] * 0.42, wc[2] * 0.44];
          quad(ax, yU, az, bx, yU, bz, bx + fx, yU, bz + fz, ax + fx, yU, az + fz, dark, ...flatUV); // underside
          quad(ax + fx, yU - 3, az + fz, bx + fx, yU - 3, bz + fz, bx + fx, top + 1, bz + fz, ax + fx, top + 1, az + fz, rc, ...flatUV); // fascia
          const posts = Math.max(1, Math.round(L / 35)), r = 1.2, pc = [0.86, 0.86, 0.84];
          for (let k = 0; k <= posts; k++) {
            const t = 0.02 + (0.96 * k) / posts, px = ax + (bx - ax) * t + ox * (off - 2), pz = az + (bz - az) * t + oz * (off - 2), g = gAt(px, pz);
            quad(px - r, g, pz - r, px + r, g, pz - r, px + r, yU, pz - r, px - r, yU, pz - r, pc, ...flatUV);
            quad(px + r, g, pz - r, px + r, g, pz + r, px + r, yU, pz + r, px + r, yU, pz - r, pc, ...flatUV);
            quad(px + r, g, pz + r, px - r, g, pz + r, px - r, yU, pz + r, px + r, yU, pz + r, pc, ...flatUV);
            quad(px - r, g, pz + r, px - r, g, pz - r, px - r, yU, pz - r, px - r, yU, pz + r, pc, ...flatUV);
          }
        }
      }
    }
    // roof backstop just under the scan's roof
    if (capH < Infinity) {
      const contour: THREE.Vector2[] = [];
      for (let k = 0; k < np; k++) contour.push(new THREE.Vector2(p.pts[k * 2], p.pts[k * 2 + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []), y = capH - 1;
      for (const [a, b2, c2] of tris) {
        pos.push(contour[a].x, y, contour[a].y, contour[b2].x, y, contour[b2].y, contour[c2].x, y, contour[c2].y);
        for (let k = 0; k < 3; k++) { col.push(rc[0], rc[1], rc[2]); uv.push(0.75, 0.95); }
      }
    }
    const a = this.areaOf(p);
    a.parts.set(p.id, { pos: Float32Array.from(pos), col: Float32Array.from(col), uv: Float32Array.from(uv) });
    a.dirty = true;
    p.proxy = true;
  }

  /** A school campus's ground as one plane (least squares over the DEM): flat courts, real gentle slope kept. */
  private campusPlanes = new Map<number, [number, number, number]>();
  // kept for reference: a per-campus plane (unused: it met the surrounding ground with ledges)
  campusY(x: number, z: number): number {
    let best = -1, bd = Infinity;
    this.world.schools.forEach((sc, i) => { const d = Math.hypot(sc.x - x, sc.y - z) / sc.r; if (d < bd) { bd = d; best = i; } });
    const sc = this.world.schools[best];
    let pl = this.campusPlanes.get(best);
    if (!pl) {
      let n = 0, sx = 0, sz = 0, sy = 0, sxx = 0, szz = 0, sxz = 0, sxy = 0, szy = 0;
      for (let i = -7; i <= 7; i++) for (let j = -7; j <= 7; j++) {
        const px = (i / 7) * sc.r * 0.7, pz = (j / 7) * sc.r * 0.7;
        if (Math.hypot(px, pz) > sc.r * 0.7) continue;
        const y = this.groundAt(sc.x + px, sc.y + pz);
        n++; sx += px; sz += pz; sy += y; sxx += px * px; szz += pz * pz; sxz += px * pz; sxy += px * y; szy += pz * y;
      }
      // solve [n sx sz; sx sxx sxz; sz sxz szz] [a b c] = [sy sxy szy]
      const A = [[n, sx, sz], [sx, sxx, sxz], [sz, sxz, szz]], B = [sy, sxy, szy];
      const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(A) || 1, col = (k: number) => A.map((r, ri) => r.map((v, ci) => (ci === k ? B[ri] : v)));
      pl = [det(col(0)) / D, det(col(1)) / D, det(col(2)) / D];
      this.campusPlanes.set(best, pl);
    }
    return pl[0] + pl[1] * (x - sc.x) + pl[2] * (z - sc.y);
  }

  private small: OffscreenCanvas | null = null;
  private texCache = new WeakMap<object, { d: Uint8ClampedArray; w: number; h: number } | null>();
  /** Pixels of a tile mesh's photo texture (downsampled to ≤128 px), cached per image. */
  private texPixels(m: THREE.Mesh) {
    const img = ((m.material as THREE.MeshBasicMaterial).map?.image ?? null) as (CanvasImageSource & { width: number; height: number }) | null;
    if (!img || !img.width) return null;
    if (this.texCache.has(img)) return this.texCache.get(img)!;
    let out: { d: Uint8ClampedArray; w: number; h: number } | null = null;
    try {
      const w = Math.min(128, img.width), h = Math.min(128, img.height);
      const cv = (this.small ??= new OffscreenCanvas(128, 128)), g = cv.getContext('2d', READ)!;
      g.clearRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      out = { d: g.getImageData(0, 0, w, h).data, w, h };
    } catch { out = null; }
    this.texCache.set(img, out);
    return out;
  }

  /** Distance to the first scanned surface along a ray (game units), or null. */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number | null {
    this.ray.set(new THREE.Vector3(ox, oy, oz), new THREE.Vector3(dx, dy, dz));
    this.ray.far = far;
    const near = this.near;
    const hits = this.ray.intersectObjects(near ? [this.tiles.group, this.extras, ...near.solids] : [this.tiles.group, this.extras], true);
    // the scan is invisible inside the rebuilt area: skip hits on it there
    const h = firstShown(near ? hits.filter((q) => near.solids.includes(q.object) || !near.inside(q.point.x, q.point.z)) : hits);
    return h ? h.distance : null;
  }

  /** The visible scanned surface directly under (x, z), searching down from `fromY`; null if nothing is there. */
  floorBelow(x: number, fromY: number, z: number, depth = 150): number | null {
    if (this.near?.inside(x, z)) { const g = this.near.groundAt(x, z); return g <= fromY && g >= fromY - depth ? g : null; }
    this.ray.set(new THREE.Vector3(x, fromY, z), new THREE.Vector3(0, -1, 0));
    this.ray.far = depth;
    const h = firstShown(this.ray.intersectObject(this.tiles.group, true));
    return h ? h.point.y : null;
  }

  /** How far ahead of (x, y, z) something stands, looking level along (nx, nz); null: nothing within `reach`. */
  wallAhead(x: number, y: number, z: number, nx: number, nz: number, reach: number): number | null {
    this.ray.set(new THREE.Vector3(x, y, z), new THREE.Vector3(nx, 0, nz)); this.ray.far = reach;
    return firstShown(this.ray.intersectObject(this.tiles.group, true))?.distance ?? null;
  }

  /** The visible surface at (x, z) closest to height `y`, at most `reach` above or below it (bridge decks). */
  floorNear(x: number, y: number, z: number, reach: number): number | null {
    this.ray.set(new THREE.Vector3(x, y + reach, z), new THREE.Vector3(0, -1, 0));
    this.ray.far = 2 * reach;
    let best: number | null = null;
    for (const h of this.ray.intersectObject(this.tiles.group, true)) {
      if ((best === null || Math.abs(h.point.y - y) < Math.abs(best - y)) && firstShown([h])) best = h.point.y;
    }
    return best;
  }

  attributions(): string {
    const out: string[] = [];
    for (const a of this.tiles.getAttributions()) if (a.type === 'string' && a.value) out.push(String(a.value));
    return out.join(' · ');
  }

  dispose() {
    this.tiles.dispose();
    for (const o of this.extras.children) (o as THREE.Mesh).geometry?.dispose();
    this.extras.clear(); this.areas.clear();
    this.facadeTex?.dispose(); this.proxyMat?.dispose();
  }
}
