/**
 * What garages found on the map do to the things standing round them (Google's city, the drawn houses): a doorway seen
 * through, where one is open, and a clear drive in front of every one. Set by garage3d.ts and garageFronts.ts, read by
 * every material a house can be made of.
 */
import * as THREE from 'three';

export const HOLES = 3; // open at once, the nearest to the player
export const holes = {
  /** The front's corner, and which way is out. */
  holeAt: { value: Array.from({ length: HOLES }, () => new THREE.Vector4(0, 0, 1, 0)) },
  /** The room: how deep, from v to v, and its ceiling (0 deep: none). */
  holeRoom: { value: Array.from({ length: HOLES }, () => new THREE.Vector4()) },
  /** The mouth: from v to v, its top and its floor. */
  holeMouth: { value: Array.from({ length: HOLES }, () => new THREE.Vector4()) },
};
const NONE = new THREE.DataTexture(new Float32Array([-1e9]), 1, 1, THREE.RedFormat, THREE.FloatType); NONE.needsUpdate = true;
/** The drives round the player: up to what height the scan is left out there, over `driveRect` [x0, z0, width, depth]. */
export const drives = { driveTop: { value: NONE as THREE.Texture }, driveRect: { value: new THREE.Vector4(1e9, 1e9, 1, 1) } };

const UV = `vec2 hd = P.xz - A.xy, hn = A.zw, he = cameraPosition.xz - A.xy; float u = dot(hd, hn), v = hd.y * hn.x - hd.x * hn.y, cu = dot(he, hn), cv = he.y * hn.x - he.x * hn.y;
  float k = cu / max(1e-4, cu - u), mv = mix(cv, v, k), my = mix(cameraPosition.y, P.y, k);`;
const main = /void\s+main\s*\(\s*\)\s*\{/;
function edit(m: THREE.Material, name: string, uniforms: object, decl: string, body: string) {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHole;').replace('#include <project_vertex>', '#include <project_vertex>\nvHole = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vHole; ${decl}`).replace(main, (v) => `${v}\n{ vec3 P = vHole;\n${body} }`);
  };
  m.customProgramCacheKey = () => `${key()}|${name}`;
  m.needsUpdate = true;
}

/** Let this material be cut (after any shader edits it has already). `scan`: Google's city, which also makes way for drives. */
export function cuttable(m: THREE.Material, scan = false) {
  const mm = m as THREE.Material & { tcHole?: boolean };
  if (mm.tcHole) return;
  mm.tcHole = true;
  edit(m, scan ? 'holes2' : 'holes', scan ? { ...holes, ...drives } : holes, `uniform vec4 holeAt[${HOLES}]; uniform vec4 holeRoom[${HOLES}]; uniform vec4 holeMouth[${HOLES}];${scan ? ' uniform highp sampler2D driveTop; uniform vec4 driveRect;' : ''}`,
    `${scan ? 'vec2 duv = (P.xz - driveRect.xy) / driveRect.zw; if (duv.x > 0.0 && duv.y > 0.0 && duv.x < 1.0 && duv.y < 1.0 && P.y < texture2D(driveTop, duv).r) discard;\n' : ''}for (int i = 0; i < ${HOLES}; i++) { vec4 A = holeAt[i], R = holeRoom[i], M = holeMouth[i]; if (R.x < 1.0) continue; ${UV}
  if (u >= 0.0) { if (u < 12.0 && v > M.x && v < M.y && P.y < M.z && P.y > M.w + 0.6) discard; }
  else if (cu > 0.0) { if (mv > M.x && mv < M.y && my < M.z && my > M.w - 2.0) discard; } // from outside: what the doorway would show
  else if (u > -R.x && v > R.y && v < R.z && P.y < R.w && P.y > M.w - 40.0) discard; }`);
}

/** Something in a garage's room: from outside, only seen through the doorway. */
export function behind<T extends THREE.Material>(m: T, at: THREE.Vector4, mouth: THREE.Vector4): T {
  edit(m, 'behind', { bAt: { value: at }, bMouth: { value: mouth } }, 'uniform vec4 bAt; uniform vec4 bMouth;',
    `vec4 A = bAt; ${UV}\n  if (cu > 0.0 && u < -0.05 && (mv < bMouth.x || mv > bMouth.y || my > bMouth.z)) discard;`);
  return m;
}
