/**
 * Real streets as Gaussian splats: 3D scenes trained from real 360° street photos (Mapillary contributors, CC-BY-SA)
 * with scripts/rocklin/pano_to_colmap.py → COLMAP → Brush, placed in Rocklin by align_splat.py and baked into
 * game coordinates. Rendered by Spark (three.js). Loaded on demand, so players who never get near one don't
 * download the renderer.
 *
 * The list is INDEX: [{ url, centre: [x, z], radius, matrix? }]; each url is a file in BASE. Each .spz is stored
 * around its own centre (x, 0, z) — the format's fixed-point positions only reach ±2048 units — and placed there. An
 * entry with a `matrix` (column-major, e.g. a pilot's align.json) is a trainer's raw .ply placed by that matrix
 * instead, to check what the .spz conversion loses.
 *
 * In dev both come from scripts/rocklin/raw/splats/ (served by Vite, never copied into a build). Live, the scenes are
 * public/city/v1/splats/*.spz, which the host caches for a year (give a changed scene a new file name), and the list
 * is public/splats/index.json, which is re-checked on every visit.
 */
import * as THREE from 'three';
import { CITY } from './assets';
import type { Sunlight } from './sunlight';

const BASE = `${CITY}splats/`;
const INDEX = '/splats/index.json';
const ROAD_LIFT = 0.5; // a sharp road sits 5 cm over the scene's own road, so it hides it
// road tiles load within 70 m of the camera and are dropped past 110 m (each is ~8 MB of graphics memory; 2 MB light)
const SHOW = 500; // a scene shows from 50 m outside its edge; from further off its loose points hang in the sky as haze, and the photo scan is better
const ROAD_LOAD = 700, ROAD_DROP = 1100, ROAD_LOAD_LIGHT = 500, ROAD_DROP_LIGHT = 800;

/** `roads`: sharp road surfaces (scripts/rocklin/road_texture.py), each a .json next to the scene, with its bounds
 *  `b` [x0, z0, x1, z1] so it can load by distance (a bare name loads with the scene). */
export type RoadRef = string | { url: string; b: [number, number, number, number] };
/** `lite`: the light-mode versions (device.ts): a pruned scene and half-resolution road tiles. */
export interface StreetSplat { url: string; centre: [number, number]; radius: number; matrix?: number[]; roads?: RoadRef[]; lite?: { url: string; roads?: RoadRef[] } }
interface RoadPatch { img: string; mask: string; x0: number; z0: number; x1: number; z1: number; cell: number; nx: number; nz: number; heights: number[] }

export class StreetSplats {
  readonly group = new THREE.Group();
  private loaded = new Set<string>();
  private parts = new Map<string, THREE.Object3D[]>(); // each loaded scene and its floor
  private near = new Set<string>();                   // the ones showing
  list: StreetSplat[] = [];

  private constructor(private gl: THREE.WebGLRenderer, private light: boolean) { this.group.name = 'street-splats'; }

  /** `light`: use each scene's light versions where it has them (device.ts). */
  static async create(gl: THREE.WebGLRenderer, light = false): Promise<StreetSplats | null> {
    const res = await fetch(INDEX).catch(() => null);
    if (!res?.ok) return null;
    const s = new StreetSplats(gl, light);
    const list = (await res.json()) as StreetSplat[];
    s.list = light ? list.map((e) => (e.lite ? { ...e, url: e.lite.url, roads: e.lite.roads ?? e.roads } : e)) : list;
    if (!s.list.length) return null;
    return s;
  }

  private spark: unknown = null;
  /** Is a street scene showing? */
  get showing() { return this.near.size > 0; }
  /** Called when a scene appears or goes (things it replaces step aside, or come back). */
  onChange: (() => void) | null = null;
  /** Bare ground (lidar) and land cover, for the floor under each scene; set by the renderer. */
  ground: ((x: number, z: number) => number) | null = null;
  cover: ((x: number, z: number) => string) | null = null;
  /** The sun's shadows, for the road and the floor; set by the game. */
  sunlight: Sunlight | null = null;

  /** A sharp road surface over a scene's own (smeared) road: each 2 cm of it copied from the one closest street photo
   *  that saw it, projected onto the measured ground — real lane lines, cracks and reflectors, nothing averaged.
   *  Laid 5 cm above the scene's road so it hides it; holes (the mask) where the ground isn't flat (hedges, poles,
   *  planting), where the scene shows instead. */
  private roads = new Map<string, { mesh: THREE.Mesh; patch: RoadPatch }>();
  private roadsLoading = new Set<string>();
  /** Height of a loaded sharp road surface at (x, z), or null outside them — where people and cars stand. */
  roadHeightAt(x: number, z: number): number | null {
    for (const { patch: p } of this.roads.values()) {
      const fx = (x - p.x0) / p.cell, fz = (z - p.z0) / p.cell;
      if (fx < 0 || fz < 0 || fx > p.nx - 1 || fz > p.nz - 1) continue;
      const i = Math.min(p.nx - 2, Math.floor(fx)), j = Math.min(p.nz - 2, Math.floor(fz)), tx = fx - i, tz = fz - j, H = p.heights, n = p.nx;
      return (H[j * n + i] * (1 - tx) + H[j * n + i + 1] * tx) * (1 - tz) + (H[(j + 1) * n + i] * (1 - tx) + H[(j + 1) * n + i + 1] * tx) * tz + ROAD_LIFT;
    }
    return null;
  }

  private async road(url: string) {
    const p = (await (await fetch(`${BASE}${url}`)).json()) as RoadPatch;
    const loader = new THREE.TextureLoader();
    const [map, mask] = await Promise.all([loader.loadAsync(`${BASE}${p.img}`), loader.loadAsync(`${BASE}${p.mask}`)]);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = mask.anisotropy = this.gl.capabilities.getMaxAnisotropy(); // seen at a glancing angle from eye height
    const g = new THREE.PlaneGeometry(1, 1, p.nx - 1, p.nz - 1);
    const pos = g.attributes.position as THREE.BufferAttribute, uv = g.attributes.uv as THREE.BufferAttribute;
    for (let j = 0; j < p.nz; j++) for (let i = 0; i < p.nx; i++) {
      const k = j * p.nx + i, x = p.x0 + i * p.cell, z = p.z0 + j * p.cell;
      pos.setXYZ(k, x, p.heights[k] + ROAD_LIFT, z);
      uv.setXY(k, (x - p.x0) / (p.x1 - p.x0), 1 - (z - p.z0) / (p.z1 - p.z0)); // image row 0 is z0 (textures load flipped)
    }
    g.computeBoundingSphere(); // (the plane's rows now run +z, which keeps its faces pointing up)
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, alphaMap: mask, alphaTest: 0.5, toneMapped: false }));
    this.sunlight?.shade(m.material); // photographed under cloud: no shadows of its own
    m.name = `road:${url}`;
    this.group.add(m);
    this.roads.set(url, { mesh: m, patch: p });
  }

  /** Load the road tiles near (x, z) and drop the far ones. */
  private roadsNear(item: StreetSplat, x: number, z: number) {
    for (const r of item.roads ?? []) {
      const url = typeof r === 'string' ? r : r.url;
      const d = typeof r === 'string' ? 0 : Math.hypot(Math.max(0, r.b[0] - x, x - r.b[2]), Math.max(0, r.b[1] - z, z - r.b[3]));
      const have = this.roads.get(url);
      const near = this.light ? ROAD_LOAD_LIGHT : ROAD_LOAD, far = this.light ? ROAD_DROP_LIGHT : ROAD_DROP;
      if (d < near && !have && !this.roadsLoading.has(url)) {
        this.roadsLoading.add(url);
        void this.road(url).catch((err) => console.warn('road surface unavailable', url, err)).finally(() => this.roadsLoading.delete(url));
      } else if (d > far && have) {
        this.group.remove(have.mesh); have.mesh.geometry.dispose();
        const mat = have.mesh.material as THREE.MeshBasicMaterial; mat.map?.dispose(); mat.alphaMap?.dispose(); mat.dispose();
        this.roads.delete(url);
      }
    }
  }

  /** A solid floor under a scene. The street photos never saw the road right under the camera (the panoramas' logo
   *  and the truck's hood cover it), so a scene's road is half see-through at eye level; Google's map is cut away
   *  there, so the sky showed through as haze. Lidar ground in the map's colours, a little low so it never covers
   *  the scene's own road. */
  private floor(item: StreetSplat) {
    const ground = this.ground; if (!ground) return;
    const CELL = 20, n = Math.ceil((item.radius * 2) / CELL), [cx, cz] = item.centre, x0 = cx - item.radius, z0 = cz - item.radius;
    const pos = new Float32Array((n + 1) * (n + 1) * 3), col = new Float32Array(pos.length), c = new THREE.Color();
    // colours as the scene itself shows them (its road, sampled from renders at 6–10 m: #605c59); unlit like the scene
    const COL: Record<string, number> = { road: 0x605c59, parking: 0x625e5a, sidewalk: 0x8a847b, grass: 0x6f6a4f, yard: 0x6f6a4f, tree: 0x5f5d45, pitch: 0x63694a };
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL, k = (j * (n + 1) + i) * 3;
      pos[k] = x; pos[k + 1] = ground(x, z) - 3; pos[k + 2] = z;
      c.setHex(COL[this.cover?.(x, z) ?? ''] ?? 0x6e685e, THREE.SRGBColorSpace); col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
    const idx: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (Math.hypot(x0 + (i + 0.5) * CELL - cx, z0 + (j + 0.5) * CELL - cz) > item.radius) continue; // the scene's own circle
      const a = j * (n + 1) + i, b = a + 1, d = a + n + 1, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    this.sunlight?.shade(m.material);
    m.name = `floor:${item.url}`;
    this.group.add(m);
    this.parts.get(item.url)?.push(m);
  }

  /** Load the scenes within reach of the camera (once each), and their road tiles near it. */
  async update(x: number, z: number) {
    for (const item of this.list) {
      this.show(item, x, z);
      if (this.loaded.has(item.url)) { this.roadsNear(item, x, z); continue; }
      if (Math.hypot(item.centre[0] - x, item.centre[1] - z) > item.radius + 3000) continue;
      this.loaded.add(item.url);
      const { SparkRenderer, SplatMesh } = await import('@sparkjsdev/spark');
      if (!this.spark) {
        // dev: try renderer settings without a rebuild, e.g. localStorage tc-spark = {"focalAdjustment":2}
        let devOpts = {};
        if (import.meta.env.DEV) try { devOpts = JSON.parse(localStorage.getItem('tc-spark') || '{}'); } catch { /* none */ }
        // light: points drawn out to 2.4 rather than 2.8 standard deviations — fewer pixels each, hardly visible
        const spark = new SparkRenderer({ renderer: this.gl, ...(this.light ? { maxStdDev: Math.sqrt(6) } : {}), ...devOpts });
        this.group.add(spark);
        this.spark = spark;
      }
      let devMesh = {}; // dev: e.g. localStorage tc-mesh = {"extSplats":true}
      if (import.meta.env.DEV) try { devMesh = JSON.parse(localStorage.getItem('tc-mesh') || '{}'); } catch { /* none */ }
      const mesh = new SplatMesh({ url: `${BASE}${item.url}`, ...devMesh });
      if (item.matrix) new THREE.Matrix4().fromArray(item.matrix).decompose(mesh.position, mesh.quaternion, mesh.scale);
      else mesh.position.set(item.centre[0], 0, item.centre[1]);
      this.group.add(mesh);
      this.parts.set(item.url, [mesh]);
      this.floor(item);
      this.roadsNear(item, x, z);
      this.show(item, x, z);
    }
  }

  private show(item: StreetSplat, x: number, z: number) {
    const parts = this.parts.get(item.url), on = !!parts && Math.hypot(item.centre[0] - x, item.centre[1] - z) < item.radius + SHOW;
    parts?.forEach((p) => { p.visible = on; });
    if (on === this.near.has(item.url)) return;
    if (on) this.near.add(item.url); else this.near.delete(item.url);
    this.onChange?.();
  }

  /** Where the photo scan steps aside: [x, z, radius] per scene. */
  holes(): [number, number, number][] { return this.list.filter((s) => this.near.has(s.url)).map((s) => [s.centre[0], s.centre[1], s.radius]); }

  /** Is (x, z) inside a real-street scene (where the photo scan should step aside)? */
  covers(x: number, z: number): boolean {
    return this.list.some((s) => this.near.has(s.url) && Math.hypot(s.centre[0] - x, s.centre[1] - z) < s.radius);
  }
}
