/**
 * Photoreal trees as impostors: each species is a real scanned tree (Poly Haven, CC0) rendered offline from
 * 12 directions × 3 heights (scripts/rocklin/impostor.py) into a colour atlas and a normal atlas. In the game
 * every tree is one camera-facing quad that shows the nearest two views (blended) and is lit by the sun with
 * the stored normals: thousands of trees for a few thousand triangles.
 */
import * as THREE from 'three';
import { CITY } from './assets';
import { isLite } from './device';
import { shrink } from './parts3d';

interface Meta { yaw: number; pitches: number[]; px: number; radius: number; centre_h: number; height: number; width: number }
export const SPECIES = ['oak', 'broad', 'street', 'conifer', 'shrub'] as const;
/** Colour per species on top of the scan's own (the shrub scan is a dry Karoo bush: greener, like a watered garden one). */
const TINT: Partial<Record<string, [number, number, number]>> = { shrub: [0.95, 1.28, 0.7], oak: [0.86, 0.84, 0.6], street: [0.84, 0.82, 0.58], broad: [0.86, 0.84, 0.6] };
const SHARP = new Set<string>(['oak', 'street']); // the tall ones have a picture twice as sharp (not in light mode)
export type Species = (typeof SPECIES)[number];
/** Where each model's trunk stands, off its middle, and how thick it is at bumper height: metres in the model, measured from its twelve side views. Bushes have none. */
const TRUNK: Partial<Record<Species, { x: number; z: number; r: number }>> = { oak: { x: -0.1, z: -0.06, r: 0.27 }, broad: { x: -0.07, z: -0.82, r: 0.22 }, street: { x: -0.12, z: -0.79, r: 0.08 }, conifer: { x: 0.04, z: -0.08, r: 0.12 } };

class Kind {
  readonly mesh: THREE.InstancedMesh;
  readonly pos: THREE.InstancedBufferAttribute;
  readonly rot: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(readonly meta: Meta, color: THREE.Texture, normal: THREE.Texture, leaves: THREE.Texture, max: number, sun: { value: THREE.Vector3 }, tint: [number, number, number] = [1, 1, 1]) {
    const geo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0); // uv = position (0..1)
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.rot = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.pos);
    geo.setAttribute('iRot', this.rot);
    const mat = new THREE.MeshStandardMaterial({ map: color, color: new THREE.Color(...tint), alphaTest: 0.42, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    const rows = meta.pitches.length;
    /** The quad turned to face `eye`, showing the tree as it looks from there. */
    const turn = (eye: string) => `float s = iPos.w;
vec3 C = vec3(iPos.x, iPos.y + ${meta.centre_h.toFixed(4)} * s, iPos.z);
vec3 dn = ${eye};
dn = normalize(vec3(normalize(dn.xz + 1e-5), clamp(dn.y / max(length(dn.xz), 1e-4), 0.1, 20.0)).xzy); // seen from below it stays upright, trunk on the ground
float cy = cos(iRot.x), sy = sin(iRot.x);
vec3 ld = vec3(cy * dn.x - sy * dn.z, dn.y, sy * dn.x + cy * dn.z); // direction to the camera, tree frame
float th = atan(ld.x, ld.z); if (th < 0.0) th += 6.2831853;
float fy = th / 6.2831853 * ${meta.yaw.toFixed(1)};
float i0 = floor(fy); vBlend = fy - i0;
float i1 = mod(i0 + 1.0, ${meta.yaw.toFixed(1)});
float pd = degrees(asin(clamp(ld.y, -1.0, 1.0)));
float row = 0.0;
${meta.pitches.slice(1).map((p, i) => `if (pd > ${((meta.pitches[i] + p) / 2).toFixed(1)}) row = ${(i + 1).toFixed(1)};`).join('\n')}
vec2 q = position.xy;
vUvA = vec2((i0 + q.x) / ${meta.yaw.toFixed(1)}, (${(rows - 1).toFixed(1)} - row + q.y) / ${rows.toFixed(1)});
vUvB = vec2((i1 + q.x) / ${meta.yaw.toFixed(1)}, vUvA.y);
vYaw = iRot.x; vTint = iRot.y;
vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), dn));
vec3 up = cross(dn, right);
float hsz = ${meta.radius.toFixed(4)} * s;
vLeaf = q * vec2(iRot.z, 1.0) * hsz / 8.0 + fract(iPos.xz * 0.137); // 1.6 m per picture of leaves
vec3 transformed = C + (q.x - 0.5) * 2.0 * hsz * iRot.z * right + (q.y - 0.5) * 2.0 * hsz * up;`;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.nrmAtlas = { value: normal };
      sh.uniforms.leaves = { value: leaves };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec4 iPos; attribute vec3 iRot;
varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying float vYaw; varying float vTint; varying vec2 vLeaf;`)
        .replace('#include <begin_vertex>', `
${turn('normalize(cameraPosition - C)')}`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D nrmAtlas; uniform sampler2D leaves;
vec4 smoothTex(sampler2D t, vec2 uv) { // bicubic (B-spline): no steps along a trunk from close by
  vec2 sz = vec2(textureSize(t, 0)), p = uv * sz - 0.5, f = fract(p); p -= f;
  vec2 f2 = f * f, f3 = f2 * f, w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, a = (p - 0.5 + w1 / g0) / sz, b = (p + 1.5 + w3 / g1) / sz;
  return g0.y * (g0.x * textureLod(t, a, 0.0) + g1.x * textureLod(t, vec2(b.x, a.y), 0.0)) + g1.y * (g0.x * textureLod(t, vec2(a.x, b.y), 0.0) + g1.x * textureLod(t, b, 0.0));
}
varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying float vYaw; varying float vTint; varying vec2 vLeaf;`)
        .replace('#include <map_fragment>', `vec4 tA = texture2D(map, vUvA), tB = texture2D(map, vUvB);
vec4 tc = mix(tA, tB, vBlend);
vec2 tpp = fwidth(vLeaf) * 160.0; // centimetres per pixel: from near by the leaves themselves show
float near = 1.0 - smoothstep(0.8, 3.0, max(tpp.x, tpp.y));
if (near > 0.0) tc = mix(tc, mix(smoothTex(map, vUvA), smoothTex(map, vUvB), vBlend), near);
vec2 leaf = texture2D(leaves, vLeaf).rg;
float green = smoothstep(0.35, 0.6, 1.0 - tc.b / max(max(tc.r, tc.g), 1e-3)) * smoothstep(0.7, 0.9, tc.g / max(tc.r, 1e-3)); // leaves, not bark
tc.a += (leaf.y - 0.5) * 0.8 * near * green * step(0.02, tc.a);
tc.rgb *= mix(1.0, mix(0.75 + texture2D(leaves, vLeaf * vec2(2.3, 0.4)).r * 0.5, 0.3 + leaf.x * 1.45, green), near);
tc.rgb *= mix(vec3(1.0), vec3(0.8, 0.86, 0.66) * clamp(pow(dot(tc.rgb, vec3(0.3, 0.59, 0.11)) / 0.066, 1.6), 0.4, 1.7), green); // deeper, and dark between the clumps
diffuseColor *= tc; diffuseColor.rgb *= vTint;`)
        .replace('#include <normal_fragment_begin>', `float faceDirection = 1.0;
vec3 nb = mix(texture2D(nrmAtlas, vUvA).rgb, texture2D(nrmAtlas, vUvB).rgb, vBlend) * 2.0 - 1.0; // Blender axes
vec3 nl = vec3(nb.x, nb.z, -nb.y);
float cyw = cos(vYaw), syw = sin(vYaw);
vec3 nw = vec3(cyw * nl.x + syw * nl.z, nl.y, -syw * nl.x + cyw * nl.z);
vec3 normal = normalize((viewMatrix * vec4(normalize(nw + vec3(0.0, 0.25, 0.0)), 0.0)).xyz); // a little skylight lift
vec3 nonPerturbedNormal = normal;`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
float sky = mix(0.3, 1.0, smoothstep(-0.55, 0.75, nw.y)); // the underside of a crown sees little of the sky; and leaves aren't shiny
reflectedLight.indirectDiffuse *= sky; reflectedLight.indirectSpecular *= 0.25 * sky;`);
    };
    mat.customProgramCacheKey = () => 'impostor-' + rows + '-' + meta.yaw;
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true; // its outline as the sun sees it
    this.mesh.customDepthMaterial = new THREE.ShaderMaterial({
      uniforms: { atlas: { value: color }, leaves: { value: leaves }, sunDir: sun }, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 iPos; attribute vec3 iRot; uniform vec3 sunDir;
varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying vec2 vLeaf; float vYaw, vTint;
void main() {${turn('sunDir')}
gl_Position = projectionMatrix * viewMatrix * vec4(transformed, 1.0); }`,
      fragmentShader: `uniform sampler2D atlas; uniform sampler2D leaves; varying vec2 vUvA; varying vec2 vUvB; varying float vBlend; varying vec2 vLeaf;
void main() { if (mix(texture2D(atlas, vUvA).a, texture2D(atlas, vUvB).a, vBlend) + (texture2D(leaves, vLeaf).g - 0.5) * 0.8 < 0.45) discard; gl_FragColor = vec4(1.0); }`, // light falls through the gaps between the leaves
    });
    this.mesh.receiveShadow = false; // a flat picture: its own shadow would cut it in half
  }
}

export class Forest {
  readonly group = new THREE.Group();
  private kinds = new Map<Species, Kind>();
  private constructor() { this.group.name = 'forest'; }

  static async load(light: boolean, sun: { value: THREE.Vector3 }, max = isLite() ? 3000 : 9000): Promise<Forest> {
    const f = new Forest();
    const loader = new THREE.TextureLoader(), leaves = await loader.loadAsync(`${CITY}trees/leaves.webp`);
    leaves.wrapS = leaves.wrapT = THREE.RepeatWrapping; leaves.anisotropy = 4;
    await Promise.all(SPECIES.map(async (s) => {
      const [meta, color, normal] = await Promise.all([
        fetch(`${CITY}trees/${s}.json`).then((r) => { if (!r.ok) throw new Error(s); return r.json() as Promise<Meta>; }),
        loader.loadAsync(`${CITY}trees/${s}-color${!light && SHARP.has(s) ? 2 : ''}.webp`),
        loader.loadAsync(`${CITY}trees/${s}-normal.webp`),
      ]);
      color.colorSpace = THREE.SRGBColorSpace;
      if (isLite()) { shrink(color, 1536); shrink(normal, 768); }
      for (const t of [color, normal]) { t.anisotropy = 4; t.minFilter = THREE.LinearMipmapLinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; }
      const k = new Kind(meta, color, normal, leaves, max, sun, TINT[s]);
      f.kinds.set(s, k);
      f.group.add(k.mesh);
    }));
    return f;
  }

  /** Real height of one species' model, metres (game trees are scaled to their measured height). */
  height(s: Species) { return this.kinds.get(s)!.meta.height; }

  /** The trunk of a tree as `add` draws it: how far off the tree's middle it stands, and its radius (game units). */
  trunk(s: Species, h: number, yaw: number, wide = 1): { x: number; z: number; r: number } {
    const t = TRUNK[s]; if (!t) return { x: 0, z: 0, r: 0 };
    const k = (h / this.kinds.get(s)!.meta.height) * wide, c = Math.cos(yaw), n = Math.sin(yaw);
    return { x: (c * t.x + n * t.z) * k, z: (-n * t.x + c * t.z) * k, r: Math.max(1.2, t.r * k) };
  }

  begin() { for (const k of this.kinds.values()) k.n = 0; }
  /** A tree standing at (x, ground, z), `h` game units tall, turned `yaw`, colour × `tint`, `wide` × as wide as the model. */
  add(s: Species, x: number, ground: number, z: number, h: number, yaw: number, tint: number, wide = 1) {
    const k = this.kinds.get(s)!;
    if (k.n >= k.mesh.instanceMatrix.count) return;
    const sc = h / k.meta.height;
    k.pos.setXYZW(k.n, x, ground, z, sc);
    k.rot.setXYZ(k.n, yaw, tint, wide);
    k.n++;
  }
  end() {
    for (const k of this.kinds.values()) {
      k.mesh.count = k.n;
      k.pos.needsUpdate = true; k.rot.needsUpdate = true;
      k.pos.addUpdateRange(0, k.n * 4); k.rot.addUpdateRange(0, k.n * 3);
    }
  }
  dispose() {
    for (const k of this.kinds.values()) {
      k.mesh.geometry.dispose();
      const m = k.mesh.material as THREE.MeshStandardMaterial;
      m.map?.dispose(); m.dispose();
    }
  }
}
