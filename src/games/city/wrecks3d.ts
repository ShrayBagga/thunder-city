/**
 * Draws dented cars. Cars are drawn many at a time from one shape each, so one that's been in a crash gets a body of its
 * own, bent by crumple.ts, as long as it's near you; its paint is scraped where it hit and its broken lamps stay dark.
 */
import * as THREE from 'three';
import { Bender, type Bend, type Bent } from './crumple';
import type { Dent } from './dents';
import { isLite } from './device';
import type { Car } from './sim';

type Set3 = Record<string, THREE.InstancedMesh>;
interface Body { key: string; /** Its name with whoever bends it: no two bodies ever share one. */ mail: string; /** The undamaged car it was. */ from: Set3; set: Set3; lamps: THREE.InstancedBufferAttribute; ready: boolean; done: WeakSet<Dent>; lost: number; used: number }

/** Lets a car's material show scraped paint and broken lamps: aHurt, 0 as new … 1 to the metal, 2 broken, 3 a hole. */
export function wears(m: THREE.Material, name: string) {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHurt; varying float vHurt; varying vec3 vCarP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHurt = aHurt; vCarP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vHurt; varying vec3 vCarP;
float tcH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float tcN(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(tcH(i), tcH(i + vec3(1, 0, 0)), f.x), mix(tcH(i + vec3(0, 1, 0)), tcH(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(tcH(i + vec3(0, 0, 1)), tcH(i + vec3(1, 0, 1)), f.x), mix(tcH(i + vec3(0, 1, 1)), tcH(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float tcHurt = 0.0;
if (vHurt > 0.01) {
  float a = tcN(vCarP * vec3(0.25, 3.2, 0.25)), b = tcN(vCarP * vec3(0.5, 11.0, 0.5) + 9.0), c = tcN(vCarP * vec3(1.2, 34.0, 1.2)), fade = 1.0 - min(1.0, fwidth(vCarP.y) * 14.0); // scratches along the metal, deep ones and fine ones
  tcHurt = smoothstep(0.62, 0.98, min(vHurt, 1.0) * 0.72 + (a - 0.5) * 0.5 + ((b - 0.5) * 0.5 + (c - 0.5) * 0.35) * fade);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * 0.3 + 0.01, vec3(0.16, 0.155, 0.15), b), tcHurt * 0.8);
  if (vHurt > 1.5) diffuseColor.rgb *= vHurt > 2.4 ? 0.04 : 0.35;
}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.62, tcHurt);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - tcHurt;\n#endif');
  };
  m.customProgramCacheKey = () => `${key()}|worn-${name}`;
}

const isLamp = (n: string) => /^(head|tail|emission)/.test(n);

export class Wrecks {
  private all = new Map<string, Body>();
  private t = 0; private serial = 0;
  /** Bends the metal, off the main thread if the browser can (crumpleWorker.ts). */
  private worker: Worker | null = null; private here: Bender | null = null;
  private back: Bent[] = [];
  constructor(private scene: THREE.Scene, /** The drawn cars' sets: this adds and takes away its own. */ private sets: Map<string, Set3>, private gone: (key: string) => void) {}

  begin() {
    if (!this.t++) this.start(); // (ready before the first crash)
    const m = this.back.shift(); if (m) this.show(m); // (one a frame)
  }
  /** The bent body to draw this car with (a set of its own with room for one), or null: like any other of its kind. `far`: the light version. */
  of(k: Car, far: boolean): Body | null {
    if (!k.dents?.length) return null;
    const id = `dent:${k.id}${far ? '|far' : ''}`; let b = this.all.get(id);
    const todo = k.dents.filter((q) => !(far && q.by === 'shot') && !b?.done.has(q)), lost = k.lost ?? 0;
    if (!b && !todo.length) return null;
    const first = !b; b ??= this.make(id, k, far);
    b.used = this.t;
    if (todo.length || b.lost !== lost) {
      b.lost = lost; for (const q of todo) b.done.add(q);
      this.send({ id: b.mail, kind: k.kind, dents: todo, lost, fine: far ? 1.3 : isLite() ? 0.9 : 0.6, from: first ? this.asNew(b.from) : undefined });
    }
    if (b.ready) return b;
    const other = this.all.get(`dent:${k.id}${far ? '' : '|far'}`); // until it's ready: how it looked from further off, or from nearer
    if (!other?.ready) return null;
    other.used = this.t; return other;
  }
  /** Their lamps as set this frame. */
  lit() { for (const b of this.all.values()) b.lamps.needsUpdate = true; }
  /** Lets go of those not drawn for a while, and of the ones longest unseen when there are too many (each split-screen view draws its own). */
  end() {
    const most = isLite() ? 5 : 16;
    for (const [id, b] of this.all) if (this.t - b.used > 240 || (this.all.size > most && b.used < this.t - 8)) this.drop(id, b);
  }
  private drop(id: string, b: Body) {
    for (const m of Object.values(b.set)) { this.scene.remove(m); this.free(m.geometry); m.dispose(); }
    this.all.delete(id); this.sets.delete(id); this.gone(id);
    this.worker?.postMessage({ drop: b.mail }); this.here?.drop(b.mail);
  }
  /** (What a piece shares with the undamaged cars stays.) */
  private free(g: THREE.BufferGeometry) {
    for (const [n, a] of Object.entries(g.attributes)) if (!(a as { own?: boolean }).own) g.deleteAttribute(n);
    if (g.index && !(g.index as { own?: boolean }).own) g.setIndex(null);
    g.dispose();
  }
  clear() { for (const [id, b] of [...this.all]) this.drop(id, b); }
  dispose() { this.clear(); this.worker?.terminate(); this.worker = null; }

  /** The car's undamaged pieces, to send to whoever bends them. */
  private asNew(from: Set3): Bend['from'] {
    const arr = (a: unknown) => (a as THREE.BufferAttribute | undefined)?.array as Float32Array | undefined;
    return Object.entries(from).map(([name, src]) => {
      const g = src.geometry, col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
      return { name, pos: arr(g.getAttribute('position'))!, nor: arr(g.getAttribute('normal'))!, uv: arr(g.getAttribute('uv')), col: arr(col), colN: col?.itemSize, ix: g.index?.array, glass: (src.material as THREE.Material).transparent && !isLamp(name), lamp: isLamp(name) };
    });
  }
  private start() {
    try {
      this.worker = new Worker(new URL('./crumpleWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<Bent>) => this.back.push(e.data);
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; this.here = new Bender(); this.clear(); }; // it can't: bend them here, all from new
    } catch { this.here = new Bender(); }
  }
  private send(m: Bend) { if (this.worker) this.worker.postMessage(m); else this.back.push((this.here ??= new Bender()).bend(m)); }

  private make(id: string, k: Car, far: boolean): Body {
    const b: Body = { key: id, mail: `${id}#${this.serial++}`, from: this.sets.get(far && this.sets.has(`${k.kind}|far`) ? `${k.kind}|far` : k.kind)!, set: {}, lamps: Object.assign(new THREE.InstancedBufferAttribute(new Float32Array(2), 2), { own: true }), ready: false, done: new WeakSet(), lost: 0, used: this.t };
    this.all.set(id, b);
    return b;
  }

  /** Puts a newly bent body on, or the pieces of it that changed. */
  private show(m: Bent) {
    const id = m.id.slice(0, m.id.lastIndexOf('#')), b = this.all.get(id); if (!b || b.mail !== m.id) return;
    if (!b.ready) {
      for (const [name, src] of Object.entries(b.from)) {
        const own = new THREE.BufferGeometry();
        for (const [n, a] of Object.entries(src.geometry.attributes)) own.setAttribute(n, a);
        own.setIndex(src.geometry.index); own.setAttribute('iLamp', b.lamps);
        const mesh = new THREE.InstancedMesh(own, src.material, 1); mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = src.castShadow; mesh.receiveShadow = src.receiveShadow; mesh.renderOrder = src.renderOrder;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.scene.add(mesh); b.set[name] = mesh;
      }
      b.ready = true; this.sets.set(id, b.set);
    }
    const meshes = Object.values(b.set);
    for (const p of m.parts) {
      const mesh = meshes[p.i], g = new THREE.BufferGeometry(), put = (n: string, a: Float32Array | undefined, size: number) => { if (a) g.setAttribute(n, Object.assign(new THREE.BufferAttribute(a, size), { own: true })); };
      put('position', p.pos, 3); put('normal', p.nor, 3); put('uv', p.uv, 2); put('color', p.col, p.colN ?? 3); put('aHurt', p.hurt, 1);
      g.setIndex(Object.assign(new THREE.BufferAttribute(p.ix, 1), { own: true }));
      g.setAttribute('iLamp', b.lamps);
      const was = mesh.geometry; mesh.geometry = g; was.deleteAttribute('iLamp'); this.free(was);
    }
    if (m.parts.length) this.gone(b.key); // (a garage floor mirrors the new shape)
  }
}
