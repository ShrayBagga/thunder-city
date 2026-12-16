/**
 * The people's moves beyond standing, walking and running: punching, reloading, swimming, sitting down, using things…
 * One small file (moves.bin, made by scripts/rocklin/moves_bake.py) from two free sets: Microsoft Rocketbox motion
 * capture (MIT) and Quaternius' Universal Animation Library (CC0). A move is laid over whatever the body is already
 * doing, on all of it or only from the waist up, so someone can punch or reload while they walk.
 */
import * as THREE from 'three';

interface Clip { o: number; n: number; d: number; b: number; loop: boolean }
/** Which bones a move is laid over. */
export type Part = 'all' | 'upper' | 'arms' | 'fingers';

const _a = new THREE.Quaternion(), _b = new THREE.Quaternion(), _p = new THREE.Vector3();

export class Moves {
  private parts: Record<Part, Uint8Array>;
  private constructor(readonly bones: string[], private clips: Record<string, Clip>, private data: Int16Array) {
    const on = (f: (b: string) => boolean) => Uint8Array.from(bones.map((b) => (f(b) ? 1 : 0)));
    const leg = (b: string) => /Thigh|Calf|Foot|Toe/.test(b), arm = (b: string) => /Clavicle|Arm|Forearm|Hand|Finger/.test(b);
    this.parts = {
      all: on(() => true), fingers: on((b) => b.includes('Finger')), upper: on((b) => !leg(b) && b !== 'Pelvis' && b !== 'Spine'),
      arms: on(arm),
    };
  }

  static parse(buf: ArrayBuffer): Moves {
    const n = new DataView(buf).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as { fps: number; bones: string[]; clips: Record<string, Clip> };
    return new Moves(h.bones, h.clips, new Int16Array(buf, 4 + n));
  }
  /** If it can't be had, people still stand, walk and run: the moves are only missing. */
  static async load(url: string): Promise<Moves> {
    try {
      const r = await fetch(url);
      if (r.ok) return Moves.parse(await r.arrayBuffer());
    } catch { /* offline, or not a moves file */ }
    return new Moves([], {}, new Int16Array());
  }

  has(name: string) { return name in this.clips; }
  get names() { return Object.keys(this.clips); }
  /** Seconds it lasts. */
  len(name: string) { return this.clips[name]?.d ?? 0; }

  /** How far ahead of where they stand the hips are at `t` (cm): stepping back into a chair, and out of it. */
  ahead(name: string, t: number) {
    const c = this.clips[name];
    if (!c) return 0;
    const f = Math.max(0, Math.min(t, c.d)) * ((c.n - 1) / c.d), i = Math.min(c.n - 2, Math.floor(f)), size = 3 + c.b * 4, a = this.data[c.o + i * size], b = this.data[c.o + (i + 1) * size];
    return (a + (b - a) * (f - i)) * 0.01;
  }

  /**
   * Lay a move over the body at time `t` (a loop wraps; anything else holds its last frame), by `w` (0…1).
   * `bones` are the body's own, in this.bones order. `hips` also moves the hips up, down and along (full-body moves); 'spot': up and down, but not ahead or back.
   */
  apply(bones: (THREE.Object3D | undefined)[], name: string, t: number, w: number, part: Part = 'all', hips: boolean | 'spot' = part === 'all') {
    const c = this.clips[name];
    if (!c || w <= 0) return;
    const f = Math.max(0, c.loop ? ((t % c.d) + c.d) % c.d : Math.min(t, c.d)) * ((c.n - 1) / c.d), i = Math.min(c.n - 2, Math.floor(f)), k = Math.min(1, f - i);
    const D = this.data, size = 3 + c.b * 4, A = c.o + i * size, B = A + size, on = this.parts[part];
    if (hips && bones[0]) {
      _p.set(hips === 'spot' ? 0 : D[A] + (D[B] - D[A]) * k, D[A + 1] + (D[B + 1] - D[A + 1]) * k, D[A + 2] + (D[B + 2] - D[A + 2]) * k).multiplyScalar(0.01);
      bones[0].position.lerp(_p, w);
    }
    for (let b = 0; b < c.b; b++) {
      const bone = bones[b];
      if (!on[b] || !bone) continue;
      const a = A + 3 + b * 4, e = B + 3 + b * 4;
      _a.set(D[a], D[a + 1], D[a + 2], D[a + 3]).normalize();
      _b.set(D[e], D[e + 1], D[e + 2], D[e + 3]).normalize();
      _a.slerp(_b, k);
      if (w >= 1) bone.quaternion.copy(_a); else bone.quaternion.slerp(_a, w);
    }
  }
}
