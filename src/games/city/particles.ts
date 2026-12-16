/** Cheap camera-facing particles for smoke, fire and explosions (two instanced quads: normal + additive). */
import * as THREE from 'three';

function softTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.45, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Pool {
  mesh: THREE.InstancedMesh;
  n: number;
  p: Float32Array; v: Float32Array; life: Float32Array; age: Float32Array; s0: Float32Array; s1: Float32Array; col: Float32Array;
}

export class Particles {
  readonly group = new THREE.Group();
  private smoke: Pool;
  private fire: Pool;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(max = 400) {
    const tex = softTex();
    const make = (additive: boolean): Pool => {
      const mat = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false, fog: true,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, opacity: additive ? 1 : 0.6,
      });
      if (!additive) {
        // smoke: instance colour carries (alpha, grey, grey) so it fades out instead of going black
        mat.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>',
            'diffuseColor.a *= vColor.r; diffuseColor.rgb = vec3(vColor.g);');
        };
      }
      const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, max);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
      mesh.frustumCulled = false; mesh.count = 0; mesh.renderOrder = additive ? 3 : 2;
      this.group.add(mesh);
      return { mesh, n: 0, p: new Float32Array(max * 3), v: new Float32Array(max * 3), life: new Float32Array(max), age: new Float32Array(max),
        s0: new Float32Array(max), s1: new Float32Array(max), col: new Float32Array(max * 3) };
    };
    this.smoke = make(false);
    this.fire = make(true);
  }

  emit(kind: 'smoke' | 'fire', x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, color: number) {
    const P = kind === 'smoke' ? this.smoke : this.fire;
    const max = P.life.length;
    let i = P.n;
    if (i >= max) { // recycle the oldest-looking slot
      i = 0; let best = -1;
      for (let k = 0; k < max; k++) { const r = P.age[k] / P.life[k]; if (r > best) { best = r; i = k; } }
    } else P.n++;
    P.p.set([x, y, z], i * 3); P.v.set([vx, vy, vz], i * 3);
    P.life[i] = life; P.age[i] = 0; P.s0[i] = s0; P.s1[i] = s1;
    this.c.set(color); P.col.set([this.c.r, this.c.g, this.c.b], i * 3);
  }

  update(dt: number, cam: THREE.Camera) {
    this.q.copy(cam.quaternion);
    for (const P of [this.smoke, this.fire]) {
      const fire = P === this.fire;
      let w = 0;
      for (let i = 0; i < P.n; i++) {
        P.age[i] += dt;
        if (P.age[i] >= P.life[i]) continue;
        // compact live particles to the front
        if (w !== i) {
          P.p.copyWithin(w * 3, i * 3, i * 3 + 3); P.v.copyWithin(w * 3, i * 3, i * 3 + 3); P.col.copyWithin(w * 3, i * 3, i * 3 + 3);
          P.life[w] = P.life[i]; P.age[w] = P.age[i]; P.s0[w] = P.s0[i]; P.s1[w] = P.s1[i];
        }
        const k = P.age[w] / P.life[w];
        P.p[w * 3] += P.v[w * 3] * dt; P.p[w * 3 + 1] += P.v[w * 3 + 1] * dt; P.p[w * 3 + 2] += P.v[w * 3 + 2] * dt;
        P.v[w * 3] *= 1 - dt * 0.8; P.v[w * 3 + 2] *= 1 - dt * 0.8;
        const size = P.s0[w] + (P.s1[w] - P.s0[w]) * k;
        this.m.compose(this.v.set(P.p[w * 3], P.p[w * 3 + 1], P.p[w * 3 + 2]), this.q, this.s.set(size, size, size));
        P.mesh.setMatrixAt(w, this.m);
        const fade = fire ? (1 - k) * (1 - k) : Math.sin(Math.PI * Math.min(1, k * 1.4 + 0.05)) * (1 - k * 0.5);
        if (fire) P.mesh.setColorAt(w, this.c.setRGB(P.col[w * 3] * fade, P.col[w * 3 + 1] * fade, P.col[w * 3 + 2] * fade));
        else P.mesh.setColorAt(w, this.c.setRGB(fade, P.col[w * 3], P.col[w * 3]));
        w++;
      }
      P.n = w;
      P.mesh.count = w;
      P.mesh.instanceMatrix.needsUpdate = true;
      if (P.mesh.instanceColor) P.mesh.instanceColor.needsUpdate = true;
    }
  }
}
