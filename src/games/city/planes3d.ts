/** How the planes look: a Cessna 172 (scripts/vehicles/prep_plane.py) with a turning propeller and moving controls. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CITY } from './assets';
import type { Plane } from './planes';

const SEEN = 9000; // parked ones appear within 900 m
interface Body { root: THREE.Object3D; part: Record<string, THREE.Object3D>; rest: Record<string, number>; spin: number; disc: THREE.Mesh }

export class Planes3D {
  readonly group = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private loading = false;
  private bodies = new Map<number, Body>();
  private discMat = new THREE.MeshBasicMaterial({ color: 0x222222, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
  private e = new THREE.Euler();

  private async load() {
    this.loading = true;
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${CITY}plane/cessna.glb`);
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      m.castShadow = mat.name !== 'Glass_MAT'; m.receiveShadow = true;
      if (mat.name === 'Glass_MAT') { mat.color.set(0x1c2730); mat.opacity = 0.45; mat.roughness = 0.05; mat.metalness = 0.2; mat.depthWrite = false; }
    });
    this.model = gltf.scene;
  }

  private body(p: Plane): Body {
    let b = this.bodies.get(p.id);
    if (!b) {
      const root = this.model!.clone(), part: Body['part'] = {};
      root.traverse((o) => { if (o.name) part[o.name] = o; });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(11.4, 40).rotateY(Math.PI / 2), this.discMat);
      disc.position.copy(part.prop.position); disc.visible = false; root.add(disc);
      this.group.add(root);
      this.bodies.set(p.id, (b = { root, part, rest: {}, spin: Math.random() * 6, disc }));
    }
    return b;
  }

  /** `at`: the height to draw a plane's wheels at. */
  update(planes: Plane[], mine: Plane | null, cam: THREE.Vector3, dt: number, at: (p: Plane) => number) {
    const near = planes.filter((p) => p === mine || Math.hypot(p.x - cam.x, p.y - cam.z) < SEEN);
    if (near.length && !this.model) { if (!this.loading) void this.load().catch((err) => console.warn('plane:', err)); return; }
    const keep = new Set<number>();
    for (const p of near) {
      keep.add(p.id);
      const b = this.body(p), run = p === mine;
      b.root.position.set(p.x, at(p), p.y);
      b.root.quaternion.setFromEuler(this.e.set(p.roll, -p.a, p.pitch, 'YZX'));
      const speed = run ? 12 + p.thr * 30 : 0;
      b.spin += speed * dt;
      b.part.prop.rotation.x = b.spin;
      b.disc.visible = run;
      const set = (n: string, v: number) => { if (b.part[n]) b.part[n].rotation.z = v; };
      set('elevL', p.stick * 0.35); set('elevR', p.stick * 0.35); set('ailL', -p.bank * 0.3); set('ailR', p.bank * 0.3);
      if (b.part.rudder) b.part.rudder.rotation.y = -p.bank * 0.2;
    }
    for (const [id, b] of this.bodies) if (!keep.has(id)) { this.group.remove(b.root); this.bodies.delete(id); }
  }
}
