/**
 * What you see through a shop's front windows: the real street outside that shop, as it is right now, with its real
 * buildings, traffic and people. The rooms are drawn far under the street (shop3d.ts), so the player's own camera is
 * lifted straight up from the room to the door it stands under, everything behind the shop front is cut off, and that
 * picture is put in the glass, where it lines up from wherever you stand. Nothing of it is kept.
 * (Until 2026-12-13 every shop had the same painted, out-of-focus street.)
 */
import * as THREE from 'three';
import type { Shop } from './shops';

const VERT = /* glsl */ `varying vec3 vAt; varying vec2 vPaint;
void main() { vPaint = uv; vec4 w = modelMatrix * vec4(position, 1.0); vAt = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = /* glsl */ `varying vec3 vAt; varying vec2 vPaint;
uniform sampler2D view, paint; uniform float live, day, lift; uniform mat4 vp; uniform vec3 door, away;
void main() {
  if (live < 0.5) { gl_FragColor = linearToOutputTexel(vec4(texture2D(paint, vPaint).rgb * day, 1.0)); return; }
  // where this line of sight meets the street: the ground, or whatever stands 14 m off (only matters when the picture is a frame old)
  vec3 up = vec3(0.0, lift, 0.0), e = cameraPosition + up, d = vAt - cameraPosition;
  float t = (140.0 - dot(e - door, away)) / max(1e-4, dot(d, away));
  if (d.y < 0.0) t = min(t, (door.y - e.y) / d.y);
  vec4 q = vp * vec4(e + d * t, 1.0);
  vec3 c = texture2D(view, clamp(q.xy / q.w * 0.5 + 0.5, 0.001, 0.999)).rgb; // (already as the screen shows it)
  gl_FragColor = vec4(c * (1.3 - 0.3 * c) * 0.98 + 0.01, 1.0); // daylight is brighter than the room it is seen from
}`;

let glass: THREE.ShaderMaterial | null = null;
/** The glass of every shop front. `paint`: what it shows where there is no street to show (the room's own light is worked out with it). */
export function windowGlass(paint?: () => THREE.Texture | null) {
  glass ??= new THREE.ShaderMaterial({
    name: 'shop window', vertexShader: VERT, fragmentShader: FRAG, toneMapped: false, fog: false,
    uniforms: { view: { value: null }, paint: { value: null }, live: { value: 0 }, day: { value: 1 }, lift: { value: 0 }, vp: { value: new THREE.Matrix4() }, door: { value: new THREE.Vector3() }, away: { value: new THREE.Vector3(1, 0, 0) } },
  });
  if (paint && !glass.uniforms.paint.value) glass.uniforms.paint.value = paint();
  return glass;
}

/** One player's view out (each of the four has their own in split-screen). */
export class WindowView {
  /** Stands at the door looking out: the city is kept loaded for this one, whichever way the player looks. */
  readonly eye = new THREE.PerspectiveCamera(78, 2, 3, 16000);
  private rt: THREE.WebGLRenderTarget | null = null;
  private cam = new THREE.PerspectiveCamera();
  private vp = new THREE.Matrix4();
  private n = 0; private of = -1;
  private plane = new THREE.Plane(); private clip = new THREE.Vector4(); private q = new THREE.Vector4(); private f = new THREE.Vector3();
  private at = new THREE.Vector3(); private away = new THREE.Vector3();

  /** Put the eye at this shop's door, the street there at height `y`. */
  stand(s: Shop, y: number) {
    const c = Math.cos(s.a), n = Math.sin(s.a);
    this.eye.position.set(s.x + c * 10, y + 17, s.y + n * 10); this.eye.lookAt(s.x + c * 110, y + 15, s.y + n * 110); this.eye.updateMatrixWorld();
  }

  /** Can the glass be seen from here at all? */
  seen(cam: THREE.PerspectiveCamera, s: Shop) { cam.getWorldDirection(this.f); return this.f.x * Math.cos(s.a) + this.f.z * Math.sin(s.a) > -0.72; }

  /**
   * Take the picture: `floor` is the height of the room's floor, `street` that of the street at its door, `every` how
   * many frames one lasts. `draw` renders the street with the camera it is given.
   */
  take(gl: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, s: Shop, floor: number, street: number, w: number, h: number, every: number, draw: (cam: THREE.Camera) => void) {
    const fresh = this.of !== s.id; this.of = s.id;
    if (!fresh && this.n++ % every) return;
    const rt = (this.rt ??= this.target(w, h));
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    const C = this.cam, P = cam.projectionMatrix;
    cam.updateMatrixWorld();
    C.matrixAutoUpdate = false; C.near = cam.near; C.far = cam.far; C.fov = cam.fov; C.aspect = cam.aspect;
    C.position.copy(cam.position); C.position.y += street - floor; C.quaternion.copy(cam.quaternion); C.updateMatrix(); C.updateMatrixWorld(true);
    C.projectionMatrix.copy(P);
    this.vp.multiplyMatrices(P, C.matrixWorldInverse);
    // everything behind the shop front goes: the near plane laid along it (E. Lengyel's oblique clipping)
    this.away.set(Math.cos(s.a), 0, Math.sin(s.a)); this.at.set(s.x, street, s.y).addScaledVector(this.away, 5);
    this.plane.setFromNormalAndCoplanarPoint(this.away, this.at).applyMatrix4(C.matrixWorldInverse);
    const c = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant), e = C.projectionMatrix.elements, q = this.q;
    q.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(q));
    e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    C.projectionMatrixInverse.copy(C.projectionMatrix).invert();
    gl.setRenderTarget(rt); gl.clear(); draw(C); gl.setRenderTarget(null);
  }

  /** Show it in the glass for the room drawn next. */
  show(s: Shop, floor: number, street: number) {
    const u = windowGlass().uniforms;
    u.live.value = this.rt && this.of === s.id ? 1 : 0; u.view.value = this.rt?.texture ?? null; u.lift.value = street - floor;
    (u.vp.value as THREE.Matrix4).copy(this.vp); (u.door.value as THREE.Vector3).set(s.x, street, s.y); (u.away.value as THREE.Vector3).set(Math.cos(s.a), 0, Math.sin(s.a));
  }

  /** Nobody in here any more. */
  drop() { this.rt?.dispose(); this.rt = null; this.of = -1; this.n = 0; }

  private target(w: number, h: number) {
    const rt = new THREE.WebGLRenderTarget(w, h, { generateMipmaps: false });
    // drawn the way the screen is (film curve, sRGB), so nothing needs building twice and the glass shows just what you'd see outside
    (rt as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true;
    rt.texture.colorSpace = THREE.SRGBColorSpace; rt.texture.internalFormat = 'RGBA8';
    return rt;
  }
}
