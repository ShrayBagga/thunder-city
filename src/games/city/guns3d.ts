/**
 * The guns as 3D models, built from the side-view parts in weapons.ts (so the model in the hand and the icon on the
 * weapon wheel are the same shape). Centimetres, like the people's bones: x along the barrel, y up, origin at the
 * grip where the shooting hand holds it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SHAPES, type Gun, type Part } from './weapons';

export type Held = Exclude<Gun, 'fists'>;

let MATS: THREE.Material[] | null = null;
const mats = () => (MATS ??= [
  new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.38, metalness: 0.75 }), // blued steel
  new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.62, metalness: 0.05 }), // black polymer
  new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.55, metalness: 0 }), // walnut
]);

function partGeo(p: Part): THREE.BufferGeometry {
  const L = p.x1 - p.x0, H = p.y1 - p.y0, cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2;
  let g: THREE.BufferGeometry;
  if (p.round) g = new THREE.CylinderGeometry(H / 2, H / 2, L, 12, 1).rotateZ(Math.PI / 2);
  else g = new THREE.BoxGeometry(L, H, p.w);
  if (p.tilt) g.rotateZ(p.tilt);
  return g.translate(cx, cy, 0).toNonIndexed();
}

const GEOS = new Map<Held, THREE.BufferGeometry[]>(), MOVING = new Map<string, THREE.BufferGeometry>();
function geos(gun: Held): THREE.BufferGeometry[] {
  let out = GEOS.get(gun);
  if (out) return out;
  const by: THREE.BufferGeometry[][] = [[], [], []];
  for (const p of SHAPES[gun].parts) if (!p.moves) by[p.mat ?? 0].push(partGeo(p));
  out = by.map((list) => (list.length ? mergeGeometries(list)! : new THREE.BufferGeometry()));
  GEOS.set(gun, out);
  return out;
}

/** A new model of `gun` (shared geometry and materials: cheap to make one per person). */
export function gunModel(gun: Held): THREE.Group {
  const g = new THREE.Group();
  geos(gun).forEach((geo, i) => { if (geo.attributes.position) { const m = new THREE.Mesh(geo, mats()[i]); m.castShadow = true; g.add(m); } });
  for (const p of SHAPES[gun].parts) if (p.moves) { // the pump and the magazine: their own meshes, so they can move
    const key = `${gun}:${p.moves}`, geo = MOVING.get(key) ?? partGeo(p), m = new THREE.Mesh(geo, mats()[p.mat ?? 0]);
    MOVING.set(key, geo); m.name = p.moves; m.castShadow = true; g.add(m);
  }
  g.name = gun;
  return g;
}

/** Every gun, each in its own group, all hidden: show the one in hand. */
export function gunRack(): THREE.Group {
  const r = new THREE.Group();
  for (const k of Object.keys(SHAPES) as Held[]) { const m = gunModel(k); m.visible = false; r.add(m); }
  r.visible = false;
  return r;
}
