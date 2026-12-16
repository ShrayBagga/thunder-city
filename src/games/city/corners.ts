/**
 * Less light gets into the corners of a room, along the edges of its ceiling and down by the floor. One box per room:
 * what it's drawn with is told which room (`at`) just before.
 */
import * as THREE from 'three';

const U = { roomInv: { value: new THREE.Matrix4() }, roomLo: { value: new THREE.Vector3(-1e6, -1e6, -1e6) }, roomHi: { value: new THREE.Vector3(1e6, 1e6, 1e6) } };
const done = new WeakSet<THREE.Material>();

/** The room now drawn: where it is (its own axes: u, height, v, game units) and its walls, floor and ceiling. */
export function cornersAt(x: number, y: number, z: number, turn: number, lo: [number, number, number], hi: [number, number, number]) {
  U.roomInv.value.makeRotationY(turn).setPosition(x, y, z).invert(); U.roomLo.value.set(...lo); U.roomHi.value.set(...hi);
}

/** Everything in `o` takes it. */
export function corners(o: THREE.Object3D) {
  o.traverse((k) => {
    const m = (k as THREE.Mesh).material; if (!m) return;
    for (const mat of Array.isArray(m) ? m : [m]) if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !done.has(mat)) { done.add(mat); patch(mat); }
  });
}
function patch(m: THREE.Material) {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoomW;').replace('#include <project_vertex>', '#include <project_vertex>\nvRoomW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoomW; uniform mat4 roomInv; uniform vec3 roomLo; uniform vec3 roomHi;')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
{
  vec3 rq = (roomInv * vec4(vRoomW, 1.0)).xyz, rn = abs((roomInv * vec4(inverseTransformDirection(normal, viewMatrix), 0.0)).xyz);
  vec3 near = (1.0 - 0.5 * exp(-max(rq - roomLo, 0.0) / 6.0)) * (1.0 - 0.5 * exp(-max(roomHi - rq, 0.0) / 6.0)); // (60 cm)
  near = mix(near, vec3(1.0), smoothstep(0.3, 0.9, rn)); // a wall doesn't shade itself
  float dim = near.x * near.y * near.z;
  reflectedLight.indirectDiffuse *= dim; reflectedLight.indirectSpecular *= dim; reflectedLight.directDiffuse *= mix(1.0, dim, 0.7);
}`);
  };
  m.customProgramCacheKey = () => `${key()}|corners`;
  m.needsUpdate = true;
}
