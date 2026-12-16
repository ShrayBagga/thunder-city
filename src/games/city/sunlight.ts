/**
 * Sunlight on the photo world. Photo surfaces (Google's scan, the rebuilt blocks) are unlit: their daylight is in the
 * picture. This lays the sun's real shadows over them, from the same shadow map that lights the cars and people, so
 * everything stands in one light. Where the picture is already in shade it isn't darkened twice.
 */
import * as THREE from 'three';

/** Stands in while there is no shadow map (light mode, the first frame): the shader's sampler must have one of its kind. */
const NONE = new THREE.DepthTexture(1, 1);
NONE.compareFunction = THREE.LessEqualCompare; NONE.needsUpdate = true;

type Patched = THREE.Material & { tcSun?: boolean };

/**
 * How the photos are printed. The scan's greys lean to purple (its asphalt most of all) and it's flat: no purple, sun-lit
 * things a little warm, shade a little cool, and more between dark and light. (On colours as the eye sees them: the root.)
 */
const GRADE = `if (photoLook > 0.0) {
  vec3 lk = sqrt(max(outgoingLight, 0.0));
  float pu = max(0.0, min(lk.r, lk.b) - lk.g);
  lk += vec3(-0.35, 0.65, -0.35) * pu;
  float lu = dot(lk, vec3(0.3, 0.59, 0.11));
  lk *= mix(vec3(0.97, 1.0, 1.015), vec3(1.035, 1.0, 0.93), smoothstep(0.3, 0.75, lu));
  vec3 lc = clamp(lk, 0.0, 1.0);
  lk = mix(lk, lc * lc * (3.0 - 2.0 * lc), 0.35);
  outgoingLight = mix(outgoingLight, lk * lk, photoLook);
}`;

export class Sunlight {
  private u = {
    sunMap: { value: NONE as THREE.Texture },
    sunMat: { value: new THREE.Matrix4() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    /** What is left of the light in the shade, per colour; the fourth number turns it all off at 0. */
    sunShade: { value: new THREE.Vector4(1, 1, 1, 0) },
    sunTexel: { value: 1 / 4096 },
    /** How much of the print (GRADE) there is. */
    photoLook: { value: 1 },
  };
  /** Direction to the sun, for whatever else needs it (the trees' shadows). */
  get dir() { return this.u.sunDir; }

  /** Per frame: `strength` 0 (night, heavy rain, light mode) … 1 (clear day). */
  update(light: THREE.DirectionalLight, dir: THREE.Vector3, strength: number, gold: number) {
    const u = this.u, map = light.castShadow ? light.shadow.map : null;
    u.sunMap.value = map?.depthTexture ?? NONE;
    u.sunMat.value = light.shadow.matrix; // kept up to date by the shadow pass
    u.sunDir.value.copy(dir);
    u.sunTexel.value = 1 / light.shadow.mapSize.x;
    u.sunShade.value.set(0.25 + gold * 0.02, 0.28, 0.35 + gold * 0.03, map?.depthTexture ? strength : 0); // skylight: bluer than the sun
  }

  /**
   * Make a photo material take the shadows. `form`: its walls and roofs facing away from the sun are in shade too.
   * `old`: the picture still has its own day's shadows; ground dark in it is left alone.
   */
  shade(m: THREE.Material, form = false, old = false) {
    const mm = m as Patched;
    if (mm.tcSun) return;
    mm.tcSun = true;
    const prev = m.onBeforeCompile, U = this.u;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSunW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSunW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vSunW; uniform highp sampler2DShadow sunMap; uniform mat4 sunMat; uniform vec3 sunDir; uniform vec4 sunShade; uniform float sunTexel; uniform float photoLook;
float sunSeen(vec3 n) {
  vec3 q = (sunMat * vec4(vSunW + n * 0.7, 1.0)).xyz;
  vec2 e = abs(q.xy * 2.0 - 1.0); float edge = smoothstep(0.8, 0.98, max(e.x, e.y)); // the map ends softly
  if (edge >= 1.0 || q.z >= 1.0) return 1.0;
  float phi = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853, s = 0.0;
  for (int i = 0; i < 8; i++) {
    float t = float(i) * 2.399963 + phi;
    s += texture(sunMap, vec3(q.xy + vec2(cos(t), sin(t)) * sqrt((float(i) + 0.5) / 8.0) * 1.4 * sunTexel, q.z - 0.0001));
  }
  return mix(s / 8.0, 1.0, edge);
}`)
        .replace('#include <opaque_fragment>', `if (sunShade.w > 0.0) {
  vec3 sunN = normalize(cross(dFdx(vSunW), dFdy(vSunW)));
  float seen = sunSeen(sunN);
  ${form ? 'seen = min(seen, smoothstep(-0.05, 0.3, dot(sunN, sunDir)));' : ''}
  #ifdef USE_MAP
    float was = dot(texture2D(map, vMapUv, 4.0).rgb, vec3(0.2126, 0.7152, 0.0722)); // about half a metre of the picture
    #else
    float was = 1.0;
  #endif
  outgoingLight *= mix(vec3(1.0), sunShade.rgb, (1.0 - seen) * sunShade.w * ${form ? '0.6 * ' : ''}${old ? 'smoothstep(0.02, 0.11, was)' : 'smoothstep(0.004, 0.03, was)'});
}
${GRADE}
#include <opaque_fragment>`);
    };
    const key = m.customProgramCacheKey.bind(m);
    m.customProgramCacheKey = () => `${key()}|sun${form ? 1 : 0}${old ? 1 : 0}`;
    m.needsUpdate = true;
  }
}

/**
 * What the street round the player looks like, as light: six small pictures of it (no cars or people) become the
 * reflections and the soft light on everything that moves. One picture a frame, again when the player has moved on.
 */
export class Surroundings {
  private cube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false }); // 256: as the sky's own, so no shader changes
  private cam = new THREE.CubeCamera(4, 4000, this.cube);
  private pm: THREE.PMREMGenerator;
  private out: (THREE.WebGLRenderTarget | null)[] = [null, null];
  private k = 0;
  private face = -1;
  private at = new THREE.Vector3(1e9, 0, 0);
  private t = 0;
  /** Ground where the scan has no tiles loaded (behind the camera), or the sky would light everything from below. */
  private floor = new THREE.Mesh(new THREE.CircleGeometry(3000, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x77736a, toneMapped: false, fog: false }));

  constructor(private gl: THREE.WebGLRenderer, private scene: THREE.Scene) { this.pm = new THREE.PMREMGenerator(gl); this.floor.visible = false; scene.add(this.floor); }

  /** `hide`: what must not light itself. `light`: how bright the ground is now (time of day). */
  update(dt: number, x: number, y: number, z: number, light: THREE.Color, hide: Iterable<THREE.Object3D>) {
    this.t += dt;
    if (this.face < 0) {
      if (Math.hypot(x - this.at.x, z - this.at.z) < 60 && this.t < 4) return;
      this.at.set(x, y, z); this.face = 0; this.t = 0;
    }
    const { gl, scene, cam } = this;
    if (cam.coordinateSystem !== gl.coordinateSystem) { cam.coordinateSystem = gl.coordinateSystem; cam.updateCoordinateSystem(); }
    const back = [...hide].filter((o) => o.visible);
    for (const o of back) o.visible = false;
    cam.position.copy(this.at); cam.position.y += 16; cam.updateMatrixWorld(true);
    this.floor.position.set(this.at.x, this.at.y - 12, this.at.z); this.floor.visible = true;
    (this.floor.material as THREE.MeshBasicMaterial).color.set(0x77736a).multiply(light);
    const auto = gl.shadowMap.autoUpdate, rt = gl.getRenderTarget();
    gl.shadowMap.autoUpdate = false;
    gl.setRenderTarget(this.cube, this.face);
    gl.render(scene, cam.children[this.face] as THREE.Camera);
    gl.setRenderTarget(rt);
    gl.shadowMap.autoUpdate = auto;
    this.floor.visible = false;
    for (const o of back) o.visible = true;
    if (++this.face < 6) return;
    this.face = -1;
    this.k = 1 - this.k;
    this.out[this.k] = this.pm.fromCubemap(this.cube.texture, this.out[this.k]);
    scene.environment = this.out[this.k]!.texture;
  }
  /** True once the first capture is in use. */
  get on() { return !!this.out[this.k]; }
  dispose() { this.cube.dispose(); this.pm.dispose(); for (const o of this.out) o?.dispose(); this.floor.geometry.dispose(); }
}
