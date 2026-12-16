/**
 * Realistic people: Microsoft Rocketbox avatars (MIT licence), converted to
 * GLB with Blender by scripts/rocklin/people_blender.py; clips are baked onto
 * each gender's skeleton by scripts/rocklin/anims_blender.py. Each nearby
 * person is a skinned mesh playing motion-captured clips for standing, walking
 * and running, with everything else they do laid over that (moves.ts: punching,
 * reloading, swimming, sitting down, using things). When they go down they become a small verlet ragdoll that drives the bones. People further
 * than the pool can hold fall back to the cheap instanced figures.
 */
import * as THREE from 'three';
import { CITY } from './assets';
import { isLite } from './device';
import { shrink } from './parts3d';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { gunRack, type Held } from './guns3d';
import { Moves, type Part } from './moves';
import type { MoveKind } from './sim';
import { GUN, SHAPES, type Gun } from './weapons';

const DIR = `${CITY}people/`;
const MALE = ['Male_Adult_01', 'Male_Adult_03', 'Male_Adult_05', 'Male_Adult_12', 'Male_Adult_16'];
const FEMALE = ['Female_Adult_01', 'Female_Adult_04', 'Female_Adult_07', 'Female_Adult_10', 'Female_Adult_13'];
const PER_AVATAR = 4; // 40 skinned people near the camera (busier school campuses)
const COP = 'Police_Male_06', COP_SLOTS = 4, COP_AVATAR = 99;
/** Metres per second each clip covers at timeScale 1 (from the mocap root travel). */
const CLIP_SPEED = { walk: 1.0, run: 2.9 };
const SCALE = 10; // 10 game units = 1 m
const BODY = 0.92; // Rocketbox adults are tall (1.82 m); 0.92 gives ~1.68 m, which reads right next to the real buildings
const FACING = Math.PI / 2; // turns the model so it faces the sim's angle
const CLIPS = {
  idle: 'idle_neutral_01', walk: 'walk_neutral_01', run: 'run_neutral_01',
  phone: 'cell_phone_textmessage', talk: 'gestic_talk_neutral_01', cower: 'crouch_idle',
  sit: 'sit_chair_idle_neutral_01',
} as const;
type Gait = keyof typeof CLIPS;

/** The short moves (sim.ts sets them): which stretches of the clip, how fast, and if it's the whole body even on the move. */
const MOVES: Record<MoveKind, { cut: [number, number][]; rate: number; in: number; out: number; body?: boolean; clip?: string }> = {
  jab: { cut: [[0.13, 0.66]], rate: 1.7, in: 0.05, out: 0.2 }, cross: { cut: [[0.16, 0.78]], rate: 1.7, in: 0.05, out: 0.2 },
  use: { cut: [[0.4, 1.5]], rate: 1.5, in: 0.12, out: 0.2 }, grab: { cut: [[0.05, 0.8]], rate: 0.9, in: 0.12, out: 0.2 },
  drink: { cut: [[0, 6.4]], rate: 1.8, in: 0.35, out: 0.35 }, dive: { cut: [[0.16, 1.4]], rate: 1.35, in: 0.06, out: 0.25, body: true },
  eat: { cut: [[0, 5]], rate: 1.5, in: 0.3, out: 0.35, clip: 'drink' },
  kneel: { cut: [[0.1, 0.95], [1.8, 2.4], [4.35, 5.1]], rate: 1.25, in: 0.15, out: 0.2 },
};
/** Each gun's kick: how long (s), how far the muzzle climbs (rad) and how far back it comes (cm). */
const KICK = { pistol: { t: 0.22, up: 0.26, back: 2 }, smg: { t: 0.08, up: 0.035, back: 1.6 }, shotgun: { t: 0.42, up: 0.2, back: 7 }, rifle: { t: 0.11, up: 0.04, back: 2.4 } };
/** Seconds to sit down, get up, get in and out. */
const TRIP: Record<string, number> = { 'foot>chair': 1, 'chair>foot': 0.8, 'foot>bed': 1.8, 'bed>foot': 1, 'foot>car': 0.5, 'car>foot': 0.5 };
/** How far to lower the body in the water (the clips are part of the way down already), swimming along and treading water. */
const SWIM = -1, TREAD = -2.8;
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), FORE = new THREE.Vector3(0, 0, 1);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (k: number) => { const t = Math.max(0, Math.min(1, k)); return t * t * (3 - 2 * t); };
const foot = (kind: string) => kind === 'foot';

/* ---------------------------------------------------------------- ragdoll */
// Particles sit on these bones; bodies are driven from them when someone goes down.
const RJ = ['Pelvis', 'Spine2', 'Head', 'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot',
  'L_UpperArm', 'L_Forearm', 'L_Hand', 'R_UpperArm', 'R_Forearm', 'R_Hand'] as const;
const J = Object.fromEntries(RJ.map((n, i) => [n, i])) as Record<(typeof RJ)[number], number>;
const LINKS: [number, number][] = [
  [J.Pelvis, J.Spine2], [J.Spine2, J.Head], [J.Pelvis, J.L_Thigh], [J.Pelvis, J.R_Thigh], [J.L_Thigh, J.R_Thigh],
  [J.Spine2, J.L_UpperArm], [J.Spine2, J.R_UpperArm], [J.L_UpperArm, J.R_UpperArm], [J.L_Thigh, J.Spine2],
  [J.R_Thigh, J.Spine2], [J.L_UpperArm, J.Pelvis], [J.R_UpperArm, J.Pelvis], [J.Head, J.L_UpperArm], [J.Head, J.R_UpperArm],
  [J.L_Thigh, J.L_Calf], [J.L_Calf, J.L_Foot], [J.R_Thigh, J.R_Calf], [J.R_Calf, J.R_Foot],
  [J.L_UpperArm, J.L_Forearm], [J.L_Forearm, J.L_Hand], [J.R_UpperArm, J.R_Forearm], [J.R_Forearm, J.R_Hand],
];
/** Limb bones aimed at a child particle: [bone, from particle, to particle]. */
const AIMS: [string, number, number][] = [
  ['L_Thigh', J.L_Thigh, J.L_Calf], ['L_Calf', J.L_Calf, J.L_Foot], ['R_Thigh', J.R_Thigh, J.R_Calf], ['R_Calf', J.R_Calf, J.R_Foot],
  ['L_UpperArm', J.L_UpperArm, J.L_Forearm], ['L_Forearm', J.L_Forearm, J.L_Hand], ['R_UpperArm', J.R_UpperArm, J.R_Forearm], ['R_Forearm', J.R_Forearm, J.R_Hand],
];
const G = 98; // gravity, units/s²

interface Rag {
  p: Float32Array; o: Float32Array; // positions, previous positions (verlet)
  rest: Float32Array; // link rest lengths
  t: number;
  ground: number;
  sgn: number; // which way "forward" the body's left/up cross product points

  q0: { pelvis: THREE.Quaternion; chest: THREE.Quaternion; fp: THREE.Matrix4; fc: THREE.Matrix4 };
}

interface Slot {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  acts: Record<Gait, THREE.AnimationAction>;
  gait: Gait;
  avatar: number;
  owner: number; // ped id, -1 free
  seen: boolean;
  fresh: boolean; snap: boolean; // new in view; drawn for the first time this frame
  arm: THREE.Bone[]; // right upper arm, forearm, hand
  bones: Record<string, THREE.Bone>;
  axis: Map<THREE.Bone, THREE.Vector3>; // bone direction toward its child, in bone space
  rag?: Rag;
  gun: THREE.Group; // every gun (guns3d), the one in hand shown
  aimW: number; // 0 holstered … 1 arm fully up (draw / holster blend)
  carryW: number; // 0 put away … 1 in the hand, pointed at the ground
  lastAim: number;
  handsW: number; // 0 … 1 hands up
  wheelW: number; // 0 … 1 hands on a steering wheel
  cuffW: number; holdW: number; cuffs: THREE.Object3D[]; // arms behind the back; hands on someone; the handcuffs, one on each wrist
  female: boolean;
  /** The bones moves.ts knows, in its order; what the clips alone made of them this frame; and whether a move has bent them since. */
  all: (THREE.Bone | undefined)[]; base: Float32Array; dirty: boolean;
  lays: Map<string, Lay>;
  phone: THREE.Object3D; can: THREE.Object3D; burger: THREE.Object3D;
  h: number; lean: number; // facing (sim angle), and leaning into a turn
  px: number; pz: number; dir: number; hip: number; back: boolean; // the way they're going, and the legs turned to it while the chest faces the aim
  sink: number; // how far down in the water
  p: THREE.Vector3; q: THREE.Quaternion; // where the body should be
  hipAt: THREE.Vector3; // the hips, from the feet (game units, in the body's own frame)
  kind: string; seat?: { x: number; y: number; z: number; a: number }; // on foot, or in what kind of seat
  tr: { t: number; dur: number; was: string; p: THREE.Vector3; q: THREE.Quaternion; seat?: { x: number; y: number; z: number; a: number }; p2?: THREE.Vector3; q2?: THREE.Quaternion; hip0?: THREE.Vector3 } | null; // getting in, out, down or up
  held: Gun; up: number; push: number; // the gun in hand, how far its muzzle has climbed and how far back it has come
  air: number; // seconds of landing left
  idleT: number; nextT: number; fid: { key: string; clip: string; t: number } | null; // standing about
}
/** A move laid over the body: how far in, how strongly, and how fast it comes and goes. */
interface Lay { clip: string; part: Part; t: number; w: number; rate: number; top: number; in: number; out: number; on: boolean; set: boolean; hips: boolean | 'spot'; z: number }

export interface PersonPose {
  id: number;
  x: number; y: number; z: number; // three.js world position (feet)
  a: number; // sim heading
  speed: number; // game units per second
  down: boolean;
  act?: string; // what they're busy with: phone | call | talk | cower | film | hands (up, in a hold-up) | fill (reaching into a till) | alert (no idling)
  vx?: number; vy?: number; // knock-down impulse (sim units/s) for the ragdoll
  aim?: number; // sim angle to point the right arm at (gun drawn)
  gun?: Gun; // what's in their hand (a pistol unless said)
  carry?: boolean; // keeps it in the hand when not aiming
  cop?: boolean; // police officer on foot
  vz?: number; // in the air: how fast they're going up (game units/s)
  seat?: { x: number; y: number; z: number; a: number; kind?: 'car' | 'chair' | 'bed'; /** On a bed: lying, with their feet here and pointing this way. */ lie?: { x: number; y: number; z: number; a: number } }; // sitting at this spot instead (a car's, unless said)
  steer?: number; // how far the car's wheel is turned (rad)
  doorT?: number; // seconds into opening a car door
  move?: { k: MoveKind; at: number; age: number }; // a short move, when it began and seconds since
  shot?: number; // seconds since they fired
  reload?: number; // 0…1 through changing the magazine
  hurt?: number; // 1 just hit … 0
  guard?: boolean; // fists up
  swim?: boolean; // y is the water's surface
  low?: boolean; // badly hurt
  look?: number; // dressed as this one of the people (players)
  cuff?: number; // arms behind their back: 0 not yet … 1 in handcuffs
  tug?: boolean; // fighting it
  holds?: { id: number; walk: boolean }; // has hold of this person: their wrists, or (walking them) an arm and a wrist
}

/** Keep rotations and the pelvis bob only, so one set of clips fits every avatar of that gender. */
function cleanClip(clip: THREE.AnimationClip) {
  clip.tracks = clip.tracks.filter((t) => {
    const [node, prop] = [t.name.slice(0, t.name.lastIndexOf('.')), t.name.slice(t.name.lastIndexOf('.') + 1)];
    if (prop === 'scale') return false;
    if (prop === 'position') return node === 'Bip01_Pelvis';
    return true;
  });
  return clip;
}

let PROP: { bun: THREE.BufferGeometry; patty: THREE.BufferGeometry; leaf: THREE.BufferGeometry; bread: THREE.Material; meat: THREE.Material; green: THREE.Material; phone: THREE.BufferGeometry; face: THREE.BufferGeometry; can: THREE.BufferGeometry; ring: THREE.BufferGeometry; link: THREE.BufferGeometry; steel: THREE.Material; dark: THREE.Material; glow: THREE.Material; tin: THREE.Material } | null = null;
const props = () => (PROP ??= {
  bun: new THREE.LatheGeometry([[0, -3.4], [4.6, -3.4], [5, -2.6], [4.9, -1.5], [0, -1.5], [0, 0.4], [5, 0.4], [5, 1.6], [4, 3.1], [2, 3.9], [0, 4.1]].map(([r, y]) => new THREE.Vector2(r, y)), 20), patty: new THREE.CylinderGeometry(5.1, 5.1, 1.3, 18).translate(0, -0.8, 0), leaf: new THREE.CylinderGeometry(5.5, 5.4, 0.5, 11).translate(0, 0.15, 0),
  bread: new THREE.MeshStandardMaterial({ color: 0xc98a45, roughness: 0.6 }), meat: new THREE.MeshStandardMaterial({ color: 0x4a2a1a, roughness: 0.85 }), green: new THREE.MeshStandardMaterial({ color: 0x6fa23c, roughness: 0.7 }),
  phone: new THREE.BoxGeometry(14.6, 0.8, 7.2), face: new THREE.PlaneGeometry(13.6, 6.4).rotateX(-Math.PI / 2).translate(0, 0.42, 0), can: new THREE.CylinderGeometry(3.1, 3.1, 12, 14), ring: new THREE.TorusGeometry(3.7, 0.45, 6, 18), link: new THREE.TorusGeometry(0.8, 0.2, 4, 8), steel: new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.25, metalness: 0.85 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.35 }), glow: new THREE.MeshStandardMaterial({ color: 0x8fb4d8, emissive: 0x5d86b4, emissiveIntensity: 0.6, roughness: 0.2 }),
  tin: new THREE.MeshStandardMaterial({ color: 0xb8323a, roughness: 0.3, metalness: 0.6 }),
});
/** A phone and a drink, for the right hand (centimetres; the palm is at about x 9, the fingers run along x). */
function phoneModel() { const g = new THREE.Group(), P = props(); g.add(new THREE.Mesh(P.phone, P.dark), new THREE.Mesh(P.face, P.glow)); g.position.set(10, 4, 0); g.visible = false; return g; }
/** One half of a pair of handcuffs, on a wrist (and on the left one, the chain). */
function cuffModel(chain: boolean) {
  const g = new THREE.Group(), P = props(), ring = new THREE.Mesh(P.ring, P.steel);
  ring.rotation.y = Math.PI / 2; ring.scale.set(1, 0.8, 1); g.add(ring);
  if (chain) for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(P.link, P.steel); l.position.set(0.3, 0, (i - 1) * 1.5 + 5); l.rotation.set(i % 2 ? 0 : Math.PI / 2, Math.PI / 2, 0); g.add(l); }
  g.visible = false; return g;
}
/** A burger in its wrapper. */
function burgerModel() {
  const g = new THREE.Group(), P = props();
  g.add(new THREE.Mesh(P.bun, P.bread), new THREE.Mesh(P.patty, P.meat), new THREE.Mesh(P.leaf, P.green)); g.rotation.x = Math.PI / 2; g.position.set(9, 4.5, 0); g.visible = false; return g;
}
function canModel() { const g = new THREE.Group(), P = props(); g.add(new THREE.Mesh(P.can, P.tin)); g.rotation.x = Math.PI / 2; g.position.set(8, 5, 0); g.visible = false; return g; }

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();

/** Orthonormal frame from an "up" vector and a rough "left" vector. */
function frame(up: THREE.Vector3, left: THREE.Vector3, out: THREE.Matrix4) {
  const u = _v.copy(up).normalize();
  const f = _v2.crossVectors(left, u).normalize();
  const l = _v3.crossVectors(u, f).normalize();
  return out.makeBasis(l, u, f);
}

/** Who gets a body, the nearest first: officers have their own `cops` bodies out of `all`, everyone else shares the rest. */
export function nearestWithBody<T extends { cop?: boolean }>(peds: T[], cops: number, all: number): T[] {
  let folk = all - cops;
  return peds.filter((p) => (p.cop ? cops-- : folk--) > 0);
}

export class People {
  readonly group = new THREE.Group();
  private slots: Slot[] = [];
  private player!: Slot;
  /** Players 2 to 4 (split-screen), each a different person from the crowd's own looks. */
  private mates: Slot[] = [];
  private byOwner = new Map<number, Slot>();
  private shadows = true;
  private moves!: Moves;
  private t = 0;

  private constructor() {}

  static async load(): Promise<People> {
    const p = new People();
    const loader = new GLTFLoader();
    const lite = isLite(), males = lite ? MALE.slice(0, 3) : MALE, names = [...males, ...(lite ? FEMALE.slice(0, 3) : FEMALE)];
    const [moves, animM, animF, player, cop, ...avatars] = await Promise.all([
      Moves.load(`${DIR}moves.bin`),
      loader.loadAsync(`${DIR}anims_m2.glb`),
      loader.loadAsync(`${DIR}anims_f.glb`),
      loader.loadAsync(`${DIR}player.glb`),
      loader.loadAsync(`${DIR}${COP}.glb`),
      ...names.map((n) => loader.loadAsync(`${DIR}${n}.glb`)),
    ]);
    p.moves = moves;
    const all = [...animM.animations, ...animF.animations];
    const set = (g: 'm' | 'f') => Object.fromEntries(Object.entries(CLIPS).map(([k, n]) =>
      [k, cleanClip((all.find((a) => a.name === `${g}_${n}`) ?? all.find((a) => a.name === `m_${n}`) ?? all.find((a) => a.name === `${g}_idle_neutral_01`))!.clone())])) as Record<Gait, THREE.AnimationClip>;
    const clips = { m: set('m'), f: set('f') };
    const prep = (scene: THREE.Object3D) => {
      scene.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats as THREE.MeshStandardMaterial[]) {
          mat.roughness = 0.8; mat.metalness = 0;
          if (lite) shrink(mat.map, 256);
          if (mat.transparent) { mat.transparent = false; mat.alphaTest = 0.5; mat.side = THREE.DoubleSide; }
        }
      });
    };
    const make = (src: THREE.Object3D, female: boolean, avatar: number): Slot => {
      const root = SkeletonUtils.clone(src);
      root.scale.setScalar(SCALE * BODY);
      root.visible = false;
      const mixer = new THREE.AnimationMixer(root);
      const cs = female ? clips.f : clips.m;
      const acts = Object.fromEntries(Object.entries(cs).map(([k, c]) => {
        const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(0); return [k, a];
      })) as Record<Gait, THREE.AnimationAction>;
      acts.idle.setEffectiveWeight(1);
      acts.idle.time = Math.random() * cs.idle.duration;
      const bones: Record<string, THREE.Bone> = {};
      root.traverse((o) => { if ((o as THREE.Bone).isBone) bones[o.name.replace('Bip01_', '')] = o as THREE.Bone; });
      // Each limb bone's axis toward its child, measured once in the bind pose.
      root.updateMatrixWorld(true);
      const axis = new Map<THREE.Bone, THREE.Vector3>();
      const kids: Record<string, string> = {
        L_Thigh: 'L_Calf', L_Calf: 'L_Foot', R_Thigh: 'R_Calf', R_Calf: 'R_Foot', L_UpperArm: 'L_Forearm',
        L_Forearm: 'L_Hand', R_UpperArm: 'R_Forearm', R_Forearm: 'R_Hand', R_Hand: 'R_Finger2',
      };
      for (const [b, c] of Object.entries(kids)) {
        const bb = bones[b], cb = bones[c] ?? bones['R_Finger0'];
        if (!bb || !cb) continue;
        const d = cb.getWorldPosition(new THREE.Vector3()).sub(bb.getWorldPosition(new THREE.Vector3()));
        axis.set(bb, d.applyQuaternion(bb.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize());
      }
      const arm = ['R_UpperArm', 'R_Forearm', 'R_Hand'].map((n) => bones[n]).filter(Boolean);
      const gun = gunRack(); // (bone space is centimetres, like the guns)
      arm[2]?.add(gun);
      const phone = phoneModel(), can = canModel(), burger = burgerModel();
      arm[2]?.add(phone, can, burger);
      const cuffs = [bones.L_Hand, bones.R_Hand].filter(Boolean).map((b, i) => { const q = cuffModel(i === 0); b.add(q); return q; });
      const body = moves.bones.map((b) => bones[b] as THREE.Bone | undefined);
      p.group.add(root);
      return { root, mixer, acts, gait: 'idle', avatar, owner: -1, seen: false, fresh: false, snap: false, arm, bones, axis, gun, aimW: 0, carryW: 0, lastAim: 0, handsW: 0, wheelW: 0, cuffW: 0, holdW: 0, cuffs, female,
        all: body, base: new Float32Array(body.length * 4 + 3), dirty: false, lays: new Map(), phone, can, burger, h: 0, lean: 0, px: 0, pz: 0, dir: 0, hip: 0, back: false, sink: 0,
        p: new THREE.Vector3(), q: new THREE.Quaternion(), hipAt: new THREE.Vector3(), kind: 'foot', tr: null, held: 'pistol', up: 0.02, push: 0, air: 0, idleT: 0, nextT: 3 + Math.random() * 10, fid: null };
    };
    for (const s of [player.scene, cop.scene, ...avatars.map((a) => a.scene)]) prep(s);
    p.player = make(player.scene, false, -1);
    avatars.forEach((a, k) => {
      for (let n = 0; n < (lite ? 2 : PER_AVATAR); n++) p.slots.push(make(a.scene, k >= males.length, k));
    });
    for (let n = 0; n < COP_SLOTS; n++) p.slots.push(make(cop.scene, false, COP_AVATAR));
    for (let i = 0; i < males.length || i + males.length < avatars.length; i++) for (const k of [i, i + males.length]) // a man, a woman, a man…
      if (k < (k === i ? males.length : avatars.length)) p.outfits.push(() => make(avatars[k].scene, k >= males.length, -10 - k));
    p.mates = [avatars[0], avatars[males.length], avatars[1]].map((a, k) => make(a.scene, k === 1, -2 - k));
    return p;
  }

  /** Each player's body now, and those in clothes they've bought. */
  private bodies: Slot[] = [];
  private wardrobe = new Map<string, Slot>();
  private outfits: (() => Slot)[] = [];
  private bodyOf(seat: number): Slot { return this.bodies[seat] ?? [this.player, ...this.mates][seat]; }
  private dressed(seat: number, look: number): Slot {
    const n = look % this.outfits.length, key = `${seat}:${n}`;
    let s = this.wardrobe.get(key);
    if (!s) { s = this.outfits[n](); s.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = this.shadows; }); this.wardrobe.set(key, s); }
    return s;
  }

  get capacity() { return this.slots.length; }
  /** Whether this person has a body now. */
  has(id: number) { return this.byOwner.has(id); }
  get active() { return this.byOwner.size + [this.player, ...this.mates].filter((s) => s.root.visible).length; }

  setShadows(on: boolean) {
    if (on === this.shadows) return;
    this.shadows = on;
    for (const s of [...this.slots, this.player, ...this.mates, ...this.wardrobe.values()]) s.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = on; });
  }

  /** Called once per frame with the nearest people (closest first). Returns ids drawn. */
  /** `player`: player 1, or every player in split-screen (null: not drawn as a person, e.g. flying). */
  update(dt: number, peds: PersonPose[], player: PersonPose | null | (PersonPose | null)[], camPos: THREE.Vector3): Set<number> {
    const drawn = new Set<number>();
    this.t += dt;
    for (const s of this.slots) s.seen = false;
    const want: PersonPose[] = [];
    for (const p of nearestWithBody(peds, this.slots.filter((s) => s.avatar === COP_AVATAR).length, this.slots.length)) {
      // Keep existing assignments, then hand out free slots, preferring each ped's own look.
      const s = this.byOwner.get(p.id);
      if (s) { s.seen = true; this.pose(s, p, dt, camPos); drawn.add(p.id); } else want.push(p);
    }
    for (const [id, s] of this.byOwner) if (!s.seen) { s.owner = -1; s.root.visible = false; s.rag = undefined; this.byOwner.delete(id); }
    for (const p of want) {
      const look = p.cop ? COP_AVATAR : (p.id * 2654435761) % 1e9 % (MALE.length + FEMALE.length);
      const s = this.slots.find((k) => k.owner < 0 && k.avatar === look) ?? (p.cop ? undefined : this.slots.find((k) => k.owner < 0 && k.avatar !== COP_AVATAR));
      if (!s) continue;
      s.owner = p.id; s.seen = true; s.fresh = true;
      this.byOwner.set(p.id, s);
      this.pose(s, p, dt, camPos);
      drawn.add(p.id);
    }
    const list = Array.isArray(player) ? player : [player];
    [this.player, ...this.mates].forEach((own, k) => {
      const p = list[k] ?? null, s = p?.look === undefined ? own : this.dressed(k, p.look), was = this.bodies[k];
      if (was && was !== s) { was.root.visible = false; was.lays.clear(); }
      this.bodies[k] = s;
      if (p && !s.root.visible) s.fresh = true;
      s.root.visible = !!p;
      if (p) this.pose(s, p, dt, camPos);
    });
    return drawn;
  }

  /** The end of a player's barrel (world), while the gun is out; null otherwise. */
  muzzle(seat: number): THREE.Vector3 | null {
    const s = this.bodyOf(seat);
    const m = s?.root.visible && s.gun.visible ? s.gun.children.find((k) => k.visible) : undefined;
    if (!m) return null;
    const [mx, my] = SHAPES[m.name as Held].muzzle;
    return s.gun.localToWorld(new THREE.Vector3(mx, my, 0));
  }

  private pose(s: Slot, p: PersonPose, dt: number, camPos: THREE.Vector3) {
    const fresh = (s.snap = s.fresh); s.fresh = false;
    s.root.visible = true;
    if (p.down) {
      s.gun.visible = s.phone.visible = s.can.visible = s.burger.visible = false; s.aimW = s.carryW = 0; s.handsW = 0; s.tr = null; s.kind = 'foot';
      if (!s.rag) {
        s.root.position.set(p.x, p.y, p.z);
        s.root.rotation.set(0, -p.a + FACING, 0);
        s.root.updateMatrixWorld(true);
        this.startRag(s, p);
        // Someone already lying there when they came into view: settle them before drawing.
        if (fresh) for (let k = 0; k < 90; k++) this.stepRag(s.rag!, 1 / 30);
      }
      this.stepRag(s.rag!, Math.min(dt, 1 / 30));
      this.applyRag(s);
      return;
    }
    if (s.rag) { s.rag = undefined; s.lays.clear(); this.restore(s); }
    this.place(s, p, dt, fresh);
    const ms = p.speed / SCALE, tr = s.tr, foot = !p.seat;
    let gait: Gait = !foot ? (p.seat!.kind === 'bed' && (!tr || tr.t > tr.dur * 0.55) ? 'idle' : 'sit') : ms < 0.3 || p.swim ? 'idle' : ms < 2.2 ? 'walk' : 'run';
    if (gait === 'idle' && foot && (p.act === 'phone' || p.act === 'talk' || p.act === 'cower')) gait = p.act;
    const ts = gait === 'walk' || gait === 'run' ? Math.min(gait === 'run' ? 3.2 : 1.8, Math.max(0.6, ms / CLIP_SPEED[gait])) : 1; // fast sprint: legs keep up
    this.setGait(s, gait, s.back ? -ts : ts);
    // far people animate at a lower rate
    const d = camPos.distanceTo(s.root.position);
    if (d > 500) { if ((p.id + Math.floor(performance.now() / 33)) % 3) return; dt *= 3; }
    this.restore(s);
    s.mixer.update(dt);
    this.keep(s);
    this.choose(s, p, ms, dt);
    this.layer(s, dt);
    if (s.tr && s.bones.Pelvis) { s.root.updateMatrixWorld(true); s.bones.Pelvis.getWorldPosition(s.hipAt).sub(s.root.position).applyQuaternion(_q.copy(s.root.quaternion).invert()); }
    if (Math.abs(s.hip) > 0.01) { for (const n of ['Spine1', 'Spine2']) this.turn(s.bones[n], -s.hip / 2); } // the legs go one way, the chest faces another
    this.hold(s, p, dt);
    s.handsW = p.act === 'hands' ? Math.min(1, s.handsW + dt * 4) : Math.max(0, s.handsW - dt * 3);
    if (s.handsW > 0) this.handsUp(s, s.h, s.handsW * s.handsW * (3 - 2 * s.handsW));
    if (p.seat && p.cuff === undefined && (p.seat.kind ?? 'car') === 'car' && (!tr || tr.t > tr.dur * 0.6)) s.wheelW = Math.min(1, s.wheelW + dt * 5); else s.wheelW = Math.max(0, s.wheelW - dt * 6);
    if (s.wheelW > 0) this.steer(s, p.steer ?? 0, s.wheelW);
    this.arrest(s, p, dt);
    s.phone.visible = foot && ms < 2.5 && (p.act === 'phone' || p.act === 'film' || p.act === 'call') && s.handsW === 0;
    s.can.visible = p.move?.k === 'drink' && p.move.age > 0.5 && p.move.age < 3.3;
    s.burger.visible = p.move?.k === 'eat' && p.move.age > 0.3 && p.move.age < 3.1;
  }

  /** The clips on their own only write bones that change, so what a move bent has to be put back before the next frame. */
  private restore(s: Slot) {
    if (!s.dirty) return;
    s.all.forEach((b, i) => b?.quaternion.fromArray(s.base, i * 4));
    s.all[0]?.position.fromArray(s.base, s.all.length * 4);
    s.dirty = false;
  }
  private keep(s: Slot) {
    s.all.forEach((b, i) => b?.quaternion.toArray(s.base, i * 4));
    s.all[0]?.position.toArray(s.base, s.all.length * 4);
    s.dirty = true;
  }

  /**
   * Where the body is and which way it faces. Turns are quick, not instant, with a lean into them at speed. Sitting
   * down, getting up and getting in and out of cars are carried across from where they were.
   */
  private place(s: Slot, p: PersonPose, dt: number, fresh: boolean) {
    const r = s.root, seat = p.seat, kind = seat ? seat.kind ?? 'car' : 'foot', at = seat ?? p, ms = p.speed / SCALE;
    const far = fresh || Math.hypot(at.x - r.position.x, at.z - r.position.z) > 45;
    const mx = p.x - s.px, mz = p.z - s.pz, m = Math.hypot(mx, mz);
    if (m > 0.4) { if (m < 30) s.dir = Math.atan2(mz, mx); s.px = p.x; s.pz = p.z; }
    if (kind !== s.kind) {
      if (!far && s.bones.Pelvis) s.bones.Pelvis.getWorldPosition(s.hipAt).sub(r.position).applyQuaternion(_q.copy(r.quaternion).invert());
      s.tr = far ? null : { t: 0, dur: TRIP[`${s.kind}>${kind}`] ?? 0.5, was: s.kind, p: r.position.clone(), q: r.quaternion.clone(), seat: s.seat };
      s.kind = kind;
    }
    if (seat) s.seat = { x: seat.x, y: seat.y, z: seat.z, a: seat.a };
    let turn = 0;
    const want = seat ? seat.a : p.aim ?? p.a;
    if (far || seat) s.h = want;
    else { turn = wrap(want - s.h) * (1 - Math.exp(-dt * (p.aim !== undefined ? 20 : p.id <= 0 ? 13 : 8))); s.h = wrap(s.h + turn); }
    s.lean += (Math.max(-0.16, Math.min(0.16, dt > 0 ? (turn / dt) * ms * 0.008 : 0)) - s.lean) * Math.min(1, dt * 7);
    let hip = 0; s.back = false;
    if (p.aim !== undefined && foot(kind) && ms > 0.3) { // aiming while they walk: sideways or backwards, facing the target
      hip = wrap(s.dir - s.h);
      if (Math.abs(hip) > 1.9) { s.back = true; hip = wrap(hip + Math.PI); }
      hip = Math.max(-1.2, Math.min(1.2, hip));
    }
    s.hip += (hip - s.hip) * Math.min(1, dt * 9);
    s.sink += ((p.swim ? (ms > 0.3 ? SWIM : TREAD) : 0) - s.sink) * Math.min(1, dt * 3);
    if (p.swim) s.sink += Math.sin(this.t * 2.2) * 0.02;
    const yaw = (a: number, q: THREE.Quaternion) => q.setFromAxisAngle(UP, -a + FACING);
    if (seat?.lie) { // on their back, head at the headboard
      const l = seat.lie;
      _v.set(-Math.cos(l.a), 0, -Math.sin(l.a)); _v2.set(0, 1, 0);
      s.q.setFromRotationMatrix(_m.makeBasis(_v3.crossVectors(_v, _v2), _v, _v2)); s.p.set(l.x, l.y, l.z);
    } else { yaw(seat ? seat.a : s.h + s.hip, s.q).multiply(_q.setFromAxisAngle(FORE, s.lean)); s.p.set(at.x, at.y + (seat ? 0 : s.sink), at.z); }
    const tr = s.tr;
    if (tr && !far) {
      tr.t += dt;
      const k = Math.min(1, tr.t / tr.dur), M = this.moves;
      const sitting = kind === 'chair' || (kind === 'bed' && k < 0.55), st = s.seat;
      if (sitting && st && tr.was === 'foot') { // back into the seat from where they stood, as fast as the recording goes
        const kk = kind === 'bed' ? k / 0.55 : k, f = M.ahead('sitDown', kk * M.len('sitDown')) / (M.ahead('sitDown', 0) || 1);
        r.position.set(st.x + (tr.p.x - st.x) * f, tr.p.y + (st.y - tr.p.y) * ease((kk - 0.2) / 0.5), st.z + (tr.p.z - st.z) * f);
        r.quaternion.copy(tr.q).slerp(yaw(st.a, _q2), ease(kk / 0.4));
        if (kind === 'bed') { tr.p2 = r.position.clone(); tr.q2 = r.quaternion.clone(); }
      } else if (kind === 'foot' && tr.was === 'chair' && tr.seat) { // up and away from it
        const f = M.ahead('standUp', k * M.len('standUp')) / (M.ahead('standUp', 9) || 1), sa = tr.seat;
        r.position.set(sa.x + (s.p.x - sa.x) * f, sa.y + (s.p.y - sa.y) * ease(k * 1.6), sa.z + (s.p.z - sa.z) * f);
        r.quaternion.copy(yaw(sa.a, _q2)).slerp(s.q, ease((k - 0.6) / 0.4));
      } else { // in or out of a car, down on a bed or up off it: the hips go straight across and the body turns about them
        const late = kind === 'bed', e = ease(late ? (k - 0.55) / 0.45 : k), p0 = late && tr.p2 ? tr.p2 : tr.p, q0 = late && tr.q2 ? tr.q2 : tr.q, H = s.bones.Pelvis;
        tr.hip0 ??= H ? _v.copy(s.hipAt).applyQuaternion(q0).add(p0).clone() : p0.clone();
        r.quaternion.copy(q0).slerp(s.q, e);
        if (H) {
          const h = _v.copy(s.hipAt), to = _v2.copy(h).applyQuaternion(s.q).add(s.p);
          r.position.lerpVectors(tr.hip0, to, e).sub(h.applyQuaternion(r.quaternion));
        } else r.position.lerpVectors(p0, s.p, e);
      }
      if (k >= 1) s.tr = null;
    } else { s.tr = null; r.position.copy(s.p); r.quaternion.copy(s.q); }
  }

  /** Lay a move over the body for this frame (`key`: the same one from frame to frame). Not asked for again, it fades out. */
  private lay(s: Slot, key: string, clip: string, part: Part, o: { t?: number; rate?: number; w?: number; in?: number; out?: number; hips?: boolean | 'spot'; /** What goes over what: 0 going along or standing about, 1 fists up, 2 doing something, 3 being hit. */ z?: number } = {}) {
    let l = s.lays.get(key);
    if (!l) s.lays.set(key, (l = { clip, part, t: o.t ?? 0, w: s.snap ? 1 : 0, rate: 1, top: 1, in: 0.15, out: 0.2, on: true, set: false, hips: part === 'all', z: o.z ?? 2 }));
    l.on = true; l.part = part; l.set = o.t !== undefined; l.rate = o.rate ?? 1; l.top = o.w ?? 1; l.in = o.in ?? 0.15; l.out = o.out ?? 0.2; l.hips = o.hips ?? part === 'all';
    if (o.t !== undefined) l.t = o.t;
  }
  private layer(s: Slot, dt: number) {
    for (const [key, l] of s.lays) {
      if (!l.on || !l.set) l.t += dt * l.rate;
      l.w = l.on ? Math.min(l.top, l.w + dt / l.in) : l.w - dt / l.out;
      if (l.w <= 0) s.lays.delete(key);
    }
    for (let z = 0; z < 4; z++) for (const l of s.lays.values()) {
      if (l.z !== z) continue;
      this.moves.apply(s.all, l.clip, l.t, l.w * l.w * (3 - 2 * l.w), l.part, l.hips);
    }
    for (const l of s.lays.values()) l.on = false;
  }
  /** This body's own recording of a move, where men and women have different ones. */
  private own(s: Slot, name: string) { const n = `${name}_${s.female ? 'f' : 'm'}`; return this.moves.has(n) ? n : name; }

  /** Which moves go over the body now. */
  private choose(s: Slot, p: PersonPose, ms: number, dt: number) {
    const M = this.moves, tr = s.tr, still = ms < 0.3;
    if (p.seat || tr) {
      if (tr && (s.kind === 'chair' || (s.kind === 'bed' && tr.t < tr.dur * 0.6)) && tr.was === 'foot') this.lay(s, 'sit', 'sitDown', 'all', { t: Math.min(1, tr.t / (tr.dur * (s.kind === 'bed' ? 0.55 : 1))) * M.len('sitDown'), in: 0.12, out: 0.35, hips: 'spot' });
      if (tr && s.kind === 'foot' && (tr.was === 'chair' || tr.was === 'bed')) this.lay(s, 'rise', 'standUp', 'all', { t: (tr.t / tr.dur) * M.len('standUp'), in: tr.was === 'bed' ? 0.35 : 0.1, out: 0.25, hips: 'spot' });
      if (p.seat) { s.idleT = 0; return; }
    }
    if (p.swim) { const c = still ? 'tread' : 'swim'; this.lay(s, c, c, 'all', { rate: still ? 1 : Math.max(0.8, ms / 2.2), in: 0.35, out: 0.35, z: 0 }); return; }
    if (p.vz !== undefined) { this.lay(s, 'air', 'jump', 'all', { t: 0.17 + Math.max(0, (42 - p.vz) / 98) * 0.95, hips: false, in: 0.07, out: 0.12, z: 0 }); s.air = 0.5; }
    else if (s.air > 0) { const age = 0.5 - s.air; s.air -= dt; this.lay(s, 'land', 'land', 'all', { t: 0.12 + age * 2, w: still ? 0.62 : 0.35, in: 0.05, out: 0.25, z: 0 }); }
    if (ms > 3.4) { // running hard: a real run, not the jog played faster
      const c = p.low ? 'limp' : ms > 7 ? 'sprint' : this.own(s, 'run'), v = c === 'limp' ? 3.4 : c === 'sprint' ? 6.6 : 5.2;
      this.lay(s, c, c, 'all', { rate: Math.min(1.9, ms / v) * (s.back ? -1 : 1), in: 0.2, out: 0.22, z: 0 });
    }
    if (p.hurt) this.lay(s, 'hit', 'hit', 'upper', { t: 0.03 + (1 - p.hurt) * 0.3, w: 0.9, in: 0.04, out: 0.18, z: 3 });
    if (p.guard && !p.reload) this.lay(s, 'guard', 'jab', still ? 'all' : 'upper', { t: 0, w: 0.95, in: 0.15, out: 0.45, z: 1 });
    if (p.doorT !== undefined) this.lay(s, 'door', 'use', 'upper', { t: 0.5 + p.doorT * 1.5, in: 0.1, out: 0.2 });
    const mv = p.move, spec = mv && MOVES[mv.k];
    if (mv && spec) {
      let age = mv.age * spec.rate, i = 0;
      while (i < spec.cut.length && age > spec.cut[i][1] - spec.cut[i][0]) { age -= spec.cut[i][1] - spec.cut[i][0]; i++; }
      if (i < spec.cut.length) this.lay(s, `${mv.k}:${mv.at}:${i}`, spec.clip ?? mv.k, still || spec.body ? 'all' : 'upper', { t: spec.cut[i][0] + age, rate: spec.rate, in: spec.in, out: spec.out });
    }
    const act = p.act;
    if (act === 'dance' && still) { // each their own way, and not all in step
      const n = Math.abs(p.id), c = ['dance_m', 'dance_f', 'dance_x'][n % 3 === 2 ? 2 : s.female ? 1 : 0];
      this.lay(s, c, c, 'all', { t: this.t * (c === 'dance_x' ? 0.95 : 1.05) + (n * 37) % 19, in: 0.4, out: 0.4, hips: 'spot', z: 0 });
    } else if (act === 'fill') this.lay(s, 'work', 'work', 'all', { rate: 1.5, in: 0.25 });
    else if (act === 'call') { const c = this.own(s, 'call'); this.lay(s, c, c, still ? 'all' : 'upper', { in: 0.35, out: 0.35 }); }
    else if (act === 'film') { const c = this.own(s, 'film'); this.lay(s, c, c, 'all', { rate: 0.6, in: 0.5, out: 0.5 }); }
    else if (act === 'talk' && still) { // a group takes turns: one talks, the others listen; now and then they all laugh
      const turn = Math.floor(this.t / 5), c = turn % 4 === 3 ? this.own(s, 'laugh') : this.own(s, 'listen');
      if (turn % 4 === 3 || (turn + p.id) % 2) this.lay(s, `${c}:${c.startsWith('laugh') ? turn : 0}`, c, 'all', { in: 0.6, out: 0.6, z: 0 });
    }
    // standing about: look round, scratch, stretch, each in their own time
    if (still && !mv && !p.guard && p.aim === undefined && !p.cop && (!act || act === 'none')) {
      s.idleT += dt;
      if (s.fid) { this.lay(s, s.fid.key, s.fid.clip, 'all', { in: 0.5, out: 0.6, z: 0 }); if ((s.fid.t -= dt) < 0.6) s.fid = null; }
      else if (s.idleT > s.nextT) {
        const c = this.own(s, p.carry ? 'look' : ['look', 'scratch', 'look', 'stretch'][Math.floor(Math.random() * 4)]); // (no scratching with a gun in the hand)
        s.fid = { key: `${c}:${s.idleT.toFixed(1)}`, clip: c, t: M.len(c) }; s.nextT = s.idleT + M.len(c) + 5 + Math.random() * 12;
      }
    } else { s.idleT = 0; s.nextT = 4 + Math.random() * 8; s.fid = null; }
  }

  /** The gun: drawn, aimed, kicking with each shot, its magazine changed; and put away again. */
  private hold(s: Slot, p: PersonPose, dt: number) {
    const held = p.gun ?? 'pistol', busy = !!p.move && (p.move.k === 'grab' || p.move.k === 'use') && p.move.age < 0.7; // (a hand's needed: the gun comes down for it)
    const out = (p.aim !== undefined || p.reload !== undefined) && held !== 'fists' && !busy;
    const carry = !!p.carry && held !== 'fists' && !p.move && !p.swim && !p.seat && !p.down && !p.hurt && !p.guard && p.cuff === undefined && p.doorT === undefined && (!p.act || p.act === 'none' || p.act === 'alert');
    if (held !== s.held) { if (s.aimW > 0.4) s.aimW = 0.4; s.carryW = 0; s.held = held; } // another gun: down, and up with the new one
    s.carryW = carry ? Math.min(1, s.carryW + dt * 4) : Math.max(0, s.carryW - dt * 6);
    // Draw the gun (arm comes up over ~0.2 s) and holster it again (~0.4 s) instead of snapping.
    s.aimW = out ? Math.min(1, s.aimW + dt * 5) : Math.max(0, s.aimW - dt * (busy ? 8 : 2.5));
    if (out) s.lastAim = p.aim ?? p.a;
    s.gun.visible = (s.aimW > 0.35 || s.carryW > 0.35) && held !== 'fists';
    if ((s.aimW <= 0 && s.carryW <= 0) || s.arm.length !== 3 || held === 'fists') return;
    const from = s.carryW > 0 ? this.carry(s, held) : undefined;
    if (s.aimW <= 0) return;
    const w = s.aimW * s.aimW * (3 - 2 * s.aimW), K = KICK[held], kick = p.shot !== undefined && p.shot < K.t ? (1 - p.shot / K.t) ** 2 : 0, r = p.reload;
    s.up = 0.02 + kick * K.up; s.push = kick * K.back;
    if (GUN[held].twoHands) {
      this.moves.apply(s.all, 'aim', 0, w, 'fingers');
      if (r !== undefined) s.up -= 0.2 * Math.sin(Math.min(1, r) * Math.PI);
      this.shoulder(s, s.lastAim, w, held, r, held === 'shotgun' && p.shot !== undefined ? Math.sin(Math.max(0, Math.min(1, (p.shot - 0.25) / 0.4)) * Math.PI) : 0, from);
      return;
    }
    this.moves.apply(s.all, 'aim', this.t, w, 'upper');
    const change = r !== undefined ? ease(Math.min(r, 1 - r) / 0.1) : 0;
    if (change > 0) this.moves.apply(s.all, 'reload', r! * this.moves.len('reload'), change * w, 'upper');
    if (kick > 0) this.moves.apply(s.all, 'shoot', 0.1, Math.min(1, kick * 1.2) * w * (1 - change), 'upper');
    s.root.updateMatrixWorld(true);
    if (s.gun.visible) this.holdGun(s, held, s.lastAim, w * (1 - change), undefined, change > 0 ? undefined : from && { dir: from.dir });
  }

  /** In the hand but not aimed: a pistol down by the leg, a long gun across the body with its muzzle at the ground ahead. Says how it lies. */
  private carry(s: Slot, gun: Held): { dir: THREE.Vector3; at?: THREE.Vector3 } {
    const w = s.carryW * s.carryW * (3 - 2 * s.carryW), f = new THREE.Vector3(Math.cos(s.h), 0, Math.sin(s.h)), lat = new THREE.Vector3(-f.z, 0, f.x);
    this.moves.apply(s.all, 'aim', 0, w, 'fingers');
    s.root.updateMatrixWorld(true);
    const [ru, rf, rh] = s.arm, L = [s.bones.L_UpperArm, s.bones.L_Forearm, s.bones.L_Hand], k = rh.getWorldScale(new THREE.Vector3()).x;
    if (!GUN[gun].twoHands || L.some((b) => !b)) {
      const dir = (s.axis.get(rh) ?? new THREE.Vector3(1, 0, 0)).clone().applyQuaternion(rh.getWorldQuaternion(new THREE.Quaternion())).normalize().addScaledVector(f, 0.55).normalize();
      this.holdGun(s, gun, s.h, 1, undefined, undefined, dir);
      return { dir };
    }
    // from the chest, so that it goes along with the steps
    const S = ru.getWorldPosition(new THREE.Vector3()), l = L[0].getWorldPosition(new THREE.Vector3()), sg = Math.sign(S.clone().sub(l).dot(lat)) || 1, mid = S.clone().add(l).multiplyScalar(0.5);
    const dir = f.clone().multiplyScalar(0.62).addScaledVector(lat, -sg * 0.6).addScaledVector(UP, -0.5).normalize();
    const at = mid.addScaledVector(f, 13 * k).addScaledVector(lat, sg * 15 * k).addScaledVector(UP, -30 * k);
    const side = new THREE.Vector3().crossVectors(dir, UP).normalize(), up = new THREE.Vector3().crossVectors(side, dir).normalize(), [gx, gy] = SHAPES[gun].grip2 ?? [20, 0];
    const bend = (n: number) => new THREE.Vector3(0, -1, 0).addScaledVector(lat, n * 0.7).addScaledVector(f, -0.5);
    this.reach(s, ru, rf, rh, at.clone().addScaledVector(dir, -8 * k).addScaledVector(up, -2 * k), bend(sg), w);
    this.holdGun(s, gun, s.h, 1, at, undefined, dir);
    this.reach(s, L[0], L[1], L[2], at.clone().addScaledVector(dir, (gx - 7) * k).addScaledVector(up, (gy - 3) * k), bend(-sg), w);
    return { dir, at };
  }

  /** Hands on the wheel, turning with it. */
  private steer(s: Slot, steer: number, w: number) {
    this.moves.apply(s.all, 'drive', this.t, w, 'arms');
    s.root.updateMatrixWorld(true);
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(s.root.quaternion); // legs out ahead to the pedals, not straight down as on a chair
    for (const k of ['L', 'R']) { this.turn(s.bones[`${k}_Thigh`], -0.16 * w, side); this.turn(s.bones[`${k}_Calf`], -0.62 * w, side); this.turn(s.bones[`${k}_Foot`], 0.3 * w, side); }
    const L = [s.bones.L_UpperArm, s.bones.L_Forearm, s.bones.L_Hand], R = s.arm;
    if (Math.abs(steer) < 0.02 || L.some((b) => !b) || R.length !== 3) return;
    s.root.updateMatrixWorld(true);
    const l = L[2].getWorldPosition(new THREE.Vector3()), r = R[2].getWorldPosition(new THREE.Vector3()), mid = l.clone().add(r).multiplyScalar(0.5);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(s.root.quaternion), axis = fwd.multiplyScalar(0.9).addScaledVector(UP, -0.42).normalize(), q = new THREE.Quaternion().setFromAxisAngle(axis, steer * w);
    const pole = new THREE.Vector3(0, -1, 0);
    this.reach(s, L[0], L[1], L[2], l.sub(mid).applyQuaternion(q).add(mid), pole, 1);
    this.reach(s, R[0], R[1], R[2], r.sub(mid).applyQuaternion(q).add(mid), pole, 1);
  }

  /** Turn a bone (and what hangs from it) about the upright, or another line, in the world. */
  private turn(b: THREE.Bone | undefined, ang: number, about = DOWN) {
    if (!b) return;
    b.updateWorldMatrix(true, false);
    const world = _q2.setFromAxisAngle(about, ang).multiply(b.getWorldQuaternion(_q));
    b.quaternion.copy(b.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
    b.updateMatrixWorld(true);
  }

  /** Arms brought behind the back and cuffed there; and the officer's hands on them. */
  private arrest(s: Slot, p: PersonPose, dt: number) {
    const to = p.cuff === undefined ? 0 : Math.min(1, 0.3 + p.cuff * 1.1);
    s.cuffW += Math.max(-dt * 4, Math.min(dt * 3, to - s.cuffW));
    for (const q of s.cuffs) q.visible = (p.cuff ?? 0) > 0.9;
    s.holdW = p.holds ? Math.min(1, s.holdW + dt * 4) : Math.max(0, s.holdW - dt * 4);
    if (s.cuffW <= 0 && s.holdW <= 0) return;
    s.root.updateMatrixWorld(true);
    const f = new THREE.Vector3(Math.cos(s.h), 0, Math.sin(s.h)), lat = new THREE.Vector3(-Math.sin(s.h), 0, Math.cos(s.h)), at = s.root.getWorldPosition(new THREE.Vector3());
    const arms = (['L', 'R'] as const).map((k) => [s.bones[`${k}_UpperArm`], s.bones[`${k}_Forearm`], s.bones[`${k}_Hand`]] as const);
    if (arms.some((a) => a.some((b) => !b))) return;
    const k = arms[0][2].getWorldScale(new THREE.Vector3()).x;
    if (s.cuffW > 0 && s.bones.Pelvis) {
      const w = s.cuffW * s.cuffW * (3 - 2 * s.cuffW), hip = s.bones.Pelvis.getWorldPosition(new THREE.Vector3()), sway = p.tug ? Math.sin(this.t * 17) : 0;
      if (p.tug) for (const n of ['Spine', 'Spine1', 'Spine2']) this.turn(s.bones[n], sway * 0.06);
      for (const [u, fo, h] of arms) {
        const sg = Math.sign(u.getWorldPosition(new THREE.Vector3()).sub(at).dot(lat)) || 1;
        const t = hip.clone().addScaledVector(f, -(16 + (sway > 0 ? 3 * sway : 0)) * k).addScaledVector(lat, (sg * 6 + sway * 3) * k).addScaledVector(UP, 7 * k);
        this.reach(s, u, fo, h, t, new THREE.Vector3().addScaledVector(lat, sg * 1.1).addScaledVector(f, -0.8).addScaledVector(UP, -0.1), w);
      }
    }
    const o = p.holds && (p.holds.id <= 0 ? this.bodyOf(-p.holds.id) : this.byOwner.get(p.holds.id));
    if (s.holdW > 0 && o?.root.visible) {
      o.root.updateMatrixWorld(true);
      const w = s.holdW * s.holdW * (3 - 2 * s.holdW), side = (b: THREE.Bone) => b.getWorldPosition(new THREE.Vector3()).sub(at).dot(lat);
      const theirs = (['L', 'R'] as const).map((n) => ({ wrist: o.bones[`${n}_Hand`], arm: o.bones[`${n}_UpperArm`], el: o.bones[`${n}_Forearm`] })).filter((q) => q.wrist && q.arm && q.el);
      for (const [u, fo, h] of arms) {
        const sg = Math.sign(side(u)) || 1, near = theirs.sort((a, b) => sg * (side(b.arm) - side(a.arm)))[0]; // the arm on the same side
        if (!near) continue;
        const grip = p.holds!.walk && sg > 0 ? near.arm.getWorldPosition(new THREE.Vector3()).lerp(near.el.getWorldPosition(new THREE.Vector3()), 0.7) : near.wrist.getWorldPosition(new THREE.Vector3());
        this.reach(s, u, fo, h, grip.addScaledVector(f, -7 * k).addScaledVector(lat, sg * 2 * k), new THREE.Vector3(0, -1, 0).addScaledVector(lat, sg * 0.7), w);
      }
    }
  }

  /** Both hands up by the head (a hold-up), blended by `w`, over whatever the clip is doing. */
  private handsUp(s: Slot, a: number, w: number) {
    const fwd = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), lat = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), up = new THREE.Vector3(0, 1, 0);
    s.root.updateMatrixWorld(true);
    const at = s.root.getWorldPosition(new THREE.Vector3());
    for (const side of ['L', 'R'] as const) {
      const upper = s.bones[`${side}_UpperArm`], fore = s.bones[`${side}_Forearm`];
      if (!upper || !fore) continue;
      const sg = Math.sign(upper.getWorldPosition(new THREE.Vector3()).sub(at).dot(lat)) || 1; // which side this arm is on
      const dirs = [
        lat.clone().multiplyScalar(sg * 0.85).addScaledVector(up, 0.3).addScaledVector(fwd, 0.2), // elbows out at the shoulders
        lat.clone().multiplyScalar(sg * 0.12).addScaledVector(up, 1).addScaledVector(fwd, 0.12), // forearms straight up
      ];
      [upper, fore].forEach((b, k) => {
        const before = b.quaternion.clone();
        this.pointBone(b, s.axis.get(b) ?? new THREE.Vector3(1, 0, 0), dirs[k]);
        if (w < 1) { b.quaternion.copy(before.slerp(b.quaternion, w)); b.updateMatrixWorld(true); }
      });
    }
  }

  private setGait(s: Slot, g: Gait, timeScale: number) {
    s.acts[g].timeScale = timeScale;
    if (s.gait === g) return;
    const from = s.acts[s.gait], to = s.acts[g];
    to.reset(); to.setEffectiveWeight(1); to.play();
    // long ambient clips start at a random point so groups don't move in sync
    if (g !== 'walk' && g !== 'run') to.time = Math.random() * to.getClip().duration;
    from.crossFadeTo(to, 0.3, false);
    s.gait = g;
  }

  /** Rotate a bone (keeping its parent) so that its child-ward axis points along `dir` in world space. */
  private pointBone(b: THREE.Bone, axisLocal: THREE.Vector3, dir: THREE.Vector3) {
    const wq = b.getWorldQuaternion(_q);
    const cur = _v.copy(axisLocal).applyQuaternion(wq);
    const fix = _q2.setFromUnitVectors(cur.normalize(), _v2.copy(dir).normalize());
    const world = fix.multiply(wq);
    const parentQ = b.parent!.getWorldQuaternion(new THREE.Quaternion());
    b.quaternion.copy(parentQ.invert().multiply(world));
    b.updateMatrixWorld(true);
  }

  /** The gun in the right hand, level along the aim (`at`: where its grip goes, world; else in the palm). `from`: how it lay before; `to`: pointed this way instead. */
  private holdGun(s: Slot, gun: Held, a: number, w: number, at?: THREE.Vector3, from?: { dir: THREE.Vector3; at?: THREE.Vector3 }, to?: THREE.Vector3) {
    for (const m of s.gun.children) m.visible = m.name === gun;
    const hand = s.arm[2];
    hand.updateMatrixWorld(true);
    const k = hand.getWorldScale(new THREE.Vector3()).x, hq = hand.getWorldQuaternion(new THREE.Quaternion());
    const along = (s.axis.get(hand) ?? new THREE.Vector3(1, 0, 0)).clone().applyQuaternion(hq).normalize();
    const dir = to ?? new THREE.Vector3(Math.cos(a), s.up, Math.sin(a)).normalize();
    const fwd = (from?.dir ?? along).clone().lerp(dir, w).normalize(); // drawing: from the hand's own way round to the aim
    const side = new THREE.Vector3().crossVectors(fwd, UP).addScaledVector(new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), 1e-3).normalize();
    const up = new THREE.Vector3().crossVectors(side, fwd).normalize();
    const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwd, up, side));
    const grip = (at && from?.at ? from.at.clone().lerp(at, w) : at?.clone()) ?? hand.getWorldPosition(new THREE.Vector3()).addScaledVector(along, 7 * k).addScaledVector(up, -1.5 * k).addScaledVector(dir, -s.push * k);
    s.gun.quaternion.copy(hq.invert().multiply(wq));
    s.gun.position.copy(hand.worldToLocal(grip));
    s.gun.updateMatrixWorld(true);
  }

  /** A long gun at the shoulder: the stock in the shoulder, the right hand on the grip, the left on the front grip. */
  private shoulder(s: Slot, a: number, w: number, gun: Held, change?: number, pump = 0, from?: { dir: THREE.Vector3; at?: THREE.Vector3 }) {
    const L = { u: s.bones.L_UpperArm, f: s.bones.L_Forearm, h: s.bones.L_Hand }, [ru, rf, rh] = s.arm;
    if (!L.u || !L.f || !L.h) return;
    s.root.updateMatrixWorld(true);
    const k = rh.getWorldScale(new THREE.Vector3()).x, shape = SHAPES[gun];
    const dir = new THREE.Vector3(Math.cos(a), s.up, Math.sin(a)).normalize(), up = new THREE.Vector3(0, 1, 0);
    const lat = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), mid = s.root.getWorldPosition(new THREE.Vector3());
    const S = ru.getWorldPosition(new THREE.Vector3()), sg = Math.sign(S.clone().sub(mid).dot(lat)) || 1; // which side the right arm is on
    const butt = -Math.min(...shape.parts.map((p) => p.x0));
    // the grip: a stock's length out from the shoulder (no further back: it came out behind it), a little in toward the chest and down to cheek height
    const G = S.clone().addScaledVector(dir, (butt - 1 - s.push) * k).addScaledVector(lat, -sg * 5 * k).addScaledVector(up, (change === undefined ? -2 : -2 - 6 * Math.sin(Math.min(1, change) * Math.PI)) * k);
    const out = (sgn: number) => new THREE.Vector3(0, -1, 0).addScaledVector(lat, sgn * 0.8);
    this.reach(s, ru, rf, rh, G.clone().addScaledVector(dir, -8 * k).addScaledVector(up, -2 * k), out(sg), w);
    this.holdGun(s, gun, a, w, G, from);
    const model = s.gun.children.find((m) => m.name === gun), slide = model?.getObjectByName('pump'), mag = model?.getObjectByName('mag');
    const [gx, gy] = shape.grip2 ?? [20, 0], [fx, fy] = shape.feed ?? [8, -2], on = (x: number, y: number) => G.clone().addScaledVector(dir, x * k).addScaledVector(up, y * k);
    if (slide) slide.position.x = -9 * pump;
    const front = on(gx - 9 * pump, gy), n = change === undefined ? 1 : Math.min(1, change);
    let F = front;
    if (mag) { mag.visible = true; mag.position.set(0, 0, 0); }
    if (n < 1) { // the left hand: off the front grip to the magazine, out with it, a full one from the belt, in, and back
      const feed = on(fx, fy), off = on(fx - 4, fy - 12), belt = s.root.getWorldPosition(new THREE.Vector3()).addScaledVector(up, 92 * k).addScaledVector(lat, -sg * 20 * k).addScaledVector(dir, 8 * k);
      const path: [number, THREE.Vector3][] = [[0, front], [0.14, feed], [0.2, feed], [0.32, off], [0.48, belt], [0.54, belt], [0.72, off], [0.82, feed], [0.87, feed], [1, front]];
      const i = path.findIndex(([t]) => t >= n), [t0, A] = path[Math.max(0, i - 1)], [t1, B] = path[Math.max(0, i)];
      F = A.clone().lerp(B, ease((n - t0) / (t1 - t0 || 1)));
      if (mag) {
        mag.visible = n < 0.4 || n > 0.54; // dropped; the new one comes up from the belt in the hand
        if (n > 0.2 && n < 0.82) { mag.position.copy(s.gun.worldToLocal(F.clone())).sub(new THREE.Vector3(fx, fy, 0)); mag.position.x -= 6 * Math.min(1, mag.position.length() / 10); } // (in the fingers, not ahead of them)
      }
    }
    this.reach(s, L.u, L.f, L.h, F.clone().addScaledVector(dir, -7 * k).addScaledVector(up, -2 * k), out(-sg), w);
  }

  /** Two-bone reach: bend `upper` and `fore` so that `hand` (their child) lands on `target`, the elbow toward `pole`. */
  private reach(s: Slot, upper: THREE.Bone, fore: THREE.Bone, hand: THREE.Bone, target: THREE.Vector3, pole: THREE.Vector3, w: number) {
    const S = upper.getWorldPosition(new THREE.Vector3()), E0 = fore.getWorldPosition(new THREE.Vector3()), H0 = hand.getWorldPosition(new THREE.Vector3());
    const a = S.distanceTo(E0), b = E0.distanceTo(H0), toT = target.clone().sub(S);
    const d = Math.max(Math.abs(a - b) + 1e-3, Math.min(a + b - 1e-3, toT.length())), n = toT.normalize();
    const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))), sinA = Math.sqrt(1 - cosA * cosA);
    const pn = pole.clone().addScaledVector(n, -pole.dot(n)).normalize();
    const E = S.clone().addScaledVector(n, a * cosA).addScaledVector(pn, a * sinA);
    for (const [bone, to] of [[upper, E], [fore, S.clone().addScaledVector(n, d)]] as const) {
      const before = bone.quaternion.clone();
      this.pointBone(bone, s.axis.get(bone) ?? new THREE.Vector3(1, 0, 0), to.clone().sub(bone.getWorldPosition(new THREE.Vector3())));
      if (w < 1) { bone.quaternion.copy(before.slerp(bone.quaternion, w)); bone.updateMatrixWorld(true); }
    }
  }

  /* ------------------------------------------------------------ ragdoll */

  private startRag(s: Slot, pose: PersonPose) {
    const n = RJ.length;
    const P = new Float32Array(n * 3), O = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const b = s.bones[RJ[i]];
      const w = b ? b.getWorldPosition(_v) : _v.set(pose.x, pose.y + 9, pose.z);
      P.set([w.x, w.y, w.z], i * 3);
    }
    // Initial velocity: the hit sweeps the legs harder than the torso; a little lift and a knee buckle.
    const lim = (v: number) => Math.max(-180, Math.min(180, v));
    const ix = lim(pose.vx ?? (Math.random() - 0.5) * 30), iz = lim(pose.vy ?? (Math.random() - 0.5) * 30);
    const k = 1 / 60;
    const fwdX = Math.cos(pose.a), fwdZ = Math.sin(pose.a);
    for (let i = 0; i < n; i++) {
      const leg = i >= J.L_Thigh && i <= J.R_Foot, knee = i === J.L_Calf || i === J.R_Calf;
      const m = leg ? 1.15 : 0.75;
      let vx = ix * m, vz = iz * m;
      if (knee) { vx += fwdX * 25; vz += fwdZ * 25; }
      const vy = leg ? 4 : 14;
      O[i * 3] = P[i * 3] - vx * k; O[i * 3 + 1] = P[i * 3 + 1] - vy * k; O[i * 3 + 2] = P[i * 3 + 2] - vz * k;
    }
    const rest = new Float32Array(LINKS.length);
    LINKS.forEach(([a, b], i) => { rest[i] = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]); });
    const pv = (i: number) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    const fp = frame(pv(J.Spine2).sub(pv(J.Pelvis)), pv(J.L_Thigh).sub(pv(J.R_Thigh)), new THREE.Matrix4());
    const fc = frame(pv(J.Head).sub(pv(J.Spine2)), pv(J.L_UpperArm).sub(pv(J.R_UpperArm)), new THREE.Matrix4());
    const lat0 = pv(J.L_Thigh).sub(pv(J.R_Thigh)), up0 = pv(J.Spine2).sub(pv(J.Pelvis));
    const sgn = Math.sign(new THREE.Vector3().crossVectors(lat0, up0).dot(new THREE.Vector3(fwdX, 0, fwdZ))) || 1;
    s.rag = {
      p: P, o: O, rest, t: 0, ground: pose.y, sgn,
      q0: {
        pelvis: s.bones.Pelvis.getWorldQuaternion(new THREE.Quaternion()),
        chest: s.bones.Spine2.getWorldQuaternion(new THREE.Quaternion()),
        fp, fc,
      },
    };
  }

  private stepRag(r: Rag, dt: number) {
    if (r.t > 6) return; // settled
    r.t += dt;
    const P = r.p, O = r.o, n = RJ.length, gy = r.ground;
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const onGround = y <= gy + 1.6;
      const damp = onGround ? 0.82 : 0.995;
      P[i * 3] += (x - O[i * 3]) * damp;
      P[i * 3 + 1] += (y - O[i * 3 + 1]) * 0.995 - G * dt * dt;
      P[i * 3 + 2] += (z - O[i * 3 + 2]) * damp;
      O[i * 3] = x; O[i * 3 + 1] = y; O[i * 3 + 2] = z;
    }
    for (let it = 0; it < 8; it++) {
      for (let l = 0; l < LINKS.length; l++) {
        const [a, b] = LINKS[l];
        const dx = P[b * 3] - P[a * 3], dy = P[b * 3 + 1] - P[a * 3 + 1], dz = P[b * 3 + 2] - P[a * 3 + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-4;
        const k = ((d - r.rest[l]) / d) * 0.5;
        P[a * 3] += dx * k; P[a * 3 + 1] += dy * k; P[a * 3 + 2] += dz * k;
        P[b * 3] -= dx * k; P[b * 3 + 1] -= dy * k; P[b * 3 + 2] -= dz * k;
      }
      for (let i = 0; i < n; i++) {
        const rad = i === J.Head ? 1.1 : i === J.Pelvis || i === J.Spine2 ? 1.6 : 0.9;
        if (P[i * 3 + 1] < gy + rad) P[i * 3 + 1] = gy + rad;
      }
    }
    // Knees only bend forward: if a knee ends up behind the hip-ankle line, mirror it back.
    const pv = (i: number, o: THREE.Vector3) => o.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    const pel = pv(J.Pelvis, new THREE.Vector3()), chest = pv(J.Spine2, new THREE.Vector3());
    const lat = pv(J.L_Thigh, new THREE.Vector3()).sub(pv(J.R_Thigh, new THREE.Vector3()));
    const fwd = new THREE.Vector3().crossVectors(lat, chest.sub(pel)).normalize().multiplyScalar(r.sgn);
    for (const [h, kn, f] of [[J.L_Thigh, J.L_Calf, J.L_Foot], [J.R_Thigh, J.R_Calf, J.R_Foot]]) {
      const hip = pv(h, new THREE.Vector3()), knee = pv(kn, new THREE.Vector3()), foot = pv(f, new THREE.Vector3());
      const mid = hip.add(foot).multiplyScalar(0.5);
      const off = knee.sub(mid).dot(fwd);
      if (off < 0) { P[kn * 3] -= fwd.x * off * 2; P[kn * 3 + 1] -= fwd.y * off * 2; P[kn * 3 + 2] -= fwd.z * off * 2; }
    }
  }

  private applyRag(s: Slot) {
    const r = s.rag!, P = r.p;
    const pv = (i: number) => new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    // Pelvis: full orientation from the particle frame, then move the whole body so the pelvis sits on its particle.
    const setFrame = (b: THREE.Bone, q0: THREE.Quaternion, f0: THREE.Matrix4, up: THREE.Vector3, left: THREE.Vector3) => {
      const f = frame(up, left, _m);
      const rot = new THREE.Quaternion().setFromRotationMatrix(f.multiply(new THREE.Matrix4().copy(f0).invert()));
      const world = rot.multiply(q0);
      const parentQ = b.parent!.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.copy(parentQ.invert().multiply(world));
    };
    s.root.updateMatrixWorld(true);
    setFrame(s.bones.Pelvis, r.q0.pelvis, r.q0.fp, pv(J.Spine2).sub(pv(J.Pelvis)), pv(J.L_Thigh).sub(pv(J.R_Thigh)));
    s.root.updateMatrixWorld(true);
    const at = s.bones.Pelvis.getWorldPosition(new THREE.Vector3());
    s.root.position.add(pv(J.Pelvis).sub(at));
    s.root.updateMatrixWorld(true);
    setFrame(s.bones.Spine2, r.q0.chest, r.q0.fc, pv(J.Head).sub(pv(J.Spine2)), pv(J.L_UpperArm).sub(pv(J.R_UpperArm)));
    s.bones.Spine2.updateMatrixWorld(true);
    for (const [name, a, b] of AIMS) {
      const bone = s.bones[name], ax = bone && s.axis.get(bone);
      if (ax) this.pointBone(bone, ax, pv(b).sub(pv(a)));
    }
  }
}
