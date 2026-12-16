/**
 * Loads the cars: the Blender-generated ones (scripts/vehicles/carGen.py, meshopt-compressed by gltfpack), merged into
 * one geometry per part group (the shape the renderer instances), and the realistic ones (loadRealCars, below).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY } from './assets';
import { isLite } from './device';
import type { CarGeos } from './models';
import type { CarKind } from './sim';

const PARTS = ['paint', 'glass', 'trim', 'chrome', 'tyre', 'head', 'tail', 'plate', 'amber', 'extra'] as const;

export async function loadCars(kinds: readonly CarKind[]): Promise<Map<CarKind, CarGeos>> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const out = new Map<CarKind, CarGeos>();
  await Promise.all(kinds.map(async (k) => {
    const gltf = await loader.loadAsync(`${CITY}cars3/${k}.glb`);
    gltf.scene.updateMatrixWorld(true);
    const groups: Record<string, THREE.BufferGeometry[]> = {};
    let shapes = 0;
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = ((m.material as THREE.Material).name || 'paint').replace(/\.\d+$/, '');
      const src = m.geometry;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', src.getAttribute('position').clone());
      g.setAttribute('normal', src.getAttribute('normal').clone());
      if (src.index) g.setIndex(src.index.clone());
      g.applyMatrix4(m.matrixWorld);
      (groups[name] ??= []).push(g.index ? g.toNonIndexed() : g);
      shapes++;
    });
    const geos = { shapes } as CarGeos;
    for (const p of PARTS) (geos as unknown as Record<string, THREE.BufferGeometry | null>)[p] = groups[p] ? mergeGeometries(groups[p]) : null;
    out.set(k, geos);
  }));
  return out;
}

/**
 * Kinds that have a realistic model: CC-BY cars from Sketchfab (credits in carCredits.json, shown in the pause menu),
 * made game-ready by scripts/vehicles/build_cars.py. Any that fail to load keep the Blender-generated shape.
 */
export const REAL_KINDS: readonly CarKind[] = ['sedan', 'hatch', 'suv', 'sports', 'pickup', 'van', 'taxi', 'police', 'selva', 'goblin'];

/**
 * One material's worth of a realistic car: `paint…` is tinted per car, `glass…` is see-through, the rest keep their
 * own textures (plain-coloured parts share `flat_…` materials, their colours in a vertex colour).
 */
export interface RealCarPart { name: string; geo: THREE.BufferGeometry; mat: THREE.Material }
/** Full detail up close, a ~10× lighter version for distant cars. */
export interface RealCar { near: RealCarPart[]; far: RealCarPart[] | null }

export async function loadRealCars(kinds: readonly CarKind[]): Promise<Map<CarKind, RealCar>> {
  const out = new Map<CarKind, RealCar>(), dir = `${CITY}${isLite() ? 'cars5' : 'cars4'}/`; // cars5: scripts/vehicles/light_cars.py
  await Promise.all(kinds.map(async (k) => {
    try {
      const [near, far] = await Promise.all([loadParts(`${dir}${k}.glb`), loadParts(`${dir}${k}_far.glb`).catch(() => null)]);
      out.set(k, { near, far });
    } catch (err) { console.warn(`Realistic ${k} failed to load; using the built-in car`, err); }
  }));
  return out;
}

async function loadParts(url: string): Promise<RealCarPart[]> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const groups = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.Material;
    const g = new THREE.BufferGeometry();
    for (const a of ['position', 'normal', 'uv', 'color'] as const) {
      const src = m.geometry.getAttribute(a);
      if (src) g.setAttribute(a, floatCopy(src)); // gltfpack quantizes; the instancing and dent shader want plain floats
    }
    if (m.geometry.index) g.setIndex(m.geometry.index.clone());
    g.applyMatrix4(m.matrixWorld);
    rightWayOut(g);
    const e = groups.get(mat.name) ?? { mat, geos: [] };
    e.geos.push(g);
    groups.set(mat.name, e);
  });
  return [...groups].map(([name, e]) => {
    const mixed = e.geos.some((g) => g.index) && e.geos.some((g) => !g.index);
    const geos = mixed ? e.geos.map((g) => (g.index ? g.toNonIndexed() : g)) : e.geos;
    return { name, mat: e.mat, geo: geos.length === 1 ? geos[0] : mergeGeometries(geos)! };
  });
}

function floatCopy(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const n = a.itemSize, out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++) for (let j = 0; j < n; j++) out[i * n + j] = a.getComponent(i, j);
  return new THREE.BufferAttribute(out, n);
}

/** Turn round the triangles that face against their own normals (a model's mirrored parts): they'd be lit from behind. */
function rightWayOut(g: THREE.BufferGeometry) {
  const ix = g.index?.array, p = g.getAttribute('position')?.array, n = g.getAttribute('normal')?.array;
  if (!ix || !p || !n) return;
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const at = (k: number) => n[a + k] + n[b + k] + n[c + k];
    if ((uy * vz - uz * vy) * at(0) + (uz * vx - ux * vz) * at(1) + (ux * vy - uy * vx) * at(2) < 0) { const q = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = q; }
  }
}
