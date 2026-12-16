/**
 * Sunset City simulation on the real Rocklin road network: player (on foot / driving),
 * traffic that follows lanes, one-ways and signals, police that route along streets,
 * pedestrians on sidewalks, guns, wanted level, jobs. No DOM; fixed 60 Hz.
 */
import { stepMission, type MissionState } from './missions';
import { NEAR, doorOf, gaveUp, goingIn, holding, letGo, pickOfficer, stepGiveUp, stepNab, stepReach, type Arrest } from './arrest';
import { enterOrLeavePlane, flying, placePlanes, playerPlane, stepPlane, type Plane } from './planes';
import { stepWater } from './water';
import { bentWheels, clear, depth, engineCrush, entry, flat, press, room, round, sideOf, touch, wallAt, type Box, type Dent, type Hit, type Shape } from './dents';
import { aroundTrunks, carOnTrunk, sidestep, steerRound, trunkAhead } from './trunks';
import { atGarageDoor, canReach, garageAt, garageById, keepParked, stepGarages, useGarage } from './garages';
import { wake, wakeAt } from './places';
import { noticed, pocket, sightOf, stepBody, type Bag, type Item, type Tips } from './body';
import { fireInside, holdUp, outside, shopDoor, stepInside, stepShops, type Heist, type Shop } from './shops';
import { GUN, nextGun, startAmmo, type Gun } from './weapons';
import {
  CLASS_SPEED, canDrive, edgePoint, heightAt, insideAnyBuilding, lineClear, nearestNode, resolveCircle, roadAt, route, signalState,
  surfaceAt, type Edge, type World, segmentsNear,
} from './rocklin';

export const DT = 1 / 60;

export type CarKind = 'sedan' | 'hatch' | 'suv' | 'sports' | 'pickup' | 'van' | 'taxi' | 'police' | 'selva' | 'goblin';
/** Hypercars: found in garages (garages.ts), never in traffic. */
export const HYPER: ReadonlySet<CarKind> = new Set(['selva', 'goblin']);
/** Cars set up to slide: less help from the electronics. */
const LOOSE: ReadonlySet<CarKind> = new Set(['sports', 'goblin']);
/**
 * l, w: footprint (units, 10 per metre). max: top speed (units/s). zeroTo60: seconds, before traction limits.
 * mu: tyre grip (1 = 1 g of cornering; a little above real cars, for fun). drive: driven wheels (front, rear, all).
 * off: how much speed it keeps off the road (its grip there follows). brake: braking power (1 = an ordinary car).
 * tons: in a crash the heavier one wins. tough: how much damage it shrugs off. about: told when you first take one.
 */
export interface Model { l: number; w: number; max: number; zeroTo60: number; mu: number; drive: 'f' | 'r' | 'a'; off: number; brake: number; tons: number; tough: number; about: string }
export const MODELS: Record<CarKind, Model> = {
  // real-world footprints (×10 units per metre): mid-size sedan, compact hatch, crossover SUV, coupe,
  // crew-cab pickup, minivan, sedan taxi, police SUV
  sedan: { l: 49, w: 18.4, max: 480, zeroTo60: 5.6, mu: 1.15, drive: 'f', off: 0.5, brake: 1, tons: 1.6, tough: 1, about: 'Sedan: good at everything on the road' },
  hatch: { l: 43, w: 17.9, max: 430, zeroTo60: 6, mu: 1.24, drive: 'f', off: 0.48, brake: 1.08, tons: 1.2, tough: 0.8, about: 'Hatchback: small and nimble, but light in a crash' },
  suv: { l: 46, w: 18.6, max: 430, zeroTo60: 6.6, mu: 1.05, drive: 'a', off: 0.78, brake: 0.95, tons: 2, tough: 1.25, about: 'SUV: sturdy, and good off-road' },
  sports: { l: 48, w: 19.2, max: 700, zeroTo60: 2.9, mu: 1.38, drive: 'r', off: 0.18, brake: 1.2, tons: 1.5, tough: 0.8, about: 'Sports car: very fast, hopeless off-road' },
  pickup: { l: 59, w: 20.3, max: 385, zeroTo60: 7.6, mu: 1, drive: 'a', off: 0.92, brake: 0.88, tons: 2.6, tough: 1.6, about: 'Pickup: slow, but best off-road and hard to stop' },
  van: { l: 52, w: 19.9, max: 350, zeroTo60: 8.8, mu: 0.95, drive: 'f', off: 0.45, brake: 0.85, tons: 2.3, tough: 1.4, about: 'Van: slow and heavy, takes a beating' },
  taxi: { l: 49, w: 18.4, max: 455, zeroTo60: 5.2, mu: 1.12, drive: 'f', off: 0.5, brake: 1.05, tons: 1.7, tough: 1.2, about: 'Taxi: quick off the line and well worn in' },
  police: { l: 50.5, w: 20, max: 620, zeroTo60: 4.2, mu: 1.25, drive: 'a', off: 0.68, brake: 1.12, tons: 2.2, tough: 1.5, about: 'Police car: fast, tough, strong brakes' },
  selva: { l: 46, w: 20.6, max: 960, zeroTo60: 2.1, mu: 1.62, drive: 'a', off: 0.14, brake: 1.5, tons: 1.4, tough: 0.8, about: 'Selva: a hypercar. Over 200 mph, and grip to match' },
  goblin: { l: 46.5, w: 20.6, max: 900, zeroTo60: 2.3, mu: 1.5, drive: 'r', off: 0.16, brake: 1.45, tons: 1.3, tough: 0.75, about: 'Goblin: a track car with plates. Give it gas and it slides' },
};
/** Everyone's brakes, times this: well over a real car's, so you can stop for a corner you saw late. */
const BRAKES = 1.45;
/** 1 g in units/s². */
export const G = 98;
/** Extra grip and power for police cars while you're wanted. */
const PURSUIT = 1.3;
/** Engine pull at a standstill (units/s²): fades as (1 − (v/top)²), which puts 60 mph at the model's zeroTo60. */
const launch = (m: Model) => (Math.atanh(268.2 / m.max) * m.max) / m.zeroTo60;
// Real-world colour mix on US roads: white, black, greys and silvers dominate.
export const PAINT = ['#e9eaea', '#f2f2f0', '#e3e4e2', '#ecebe6', '#dfe1e3', '#16181b', '#1f2124', '#121314', '#26282b', '#5c6066', '#6d7176', '#4b4f54', '#7b7f84',
  '#a9adb1', '#b8bcc0', '#9fa3a7', '#233a5e', '#2f4f7f', '#8a1a1f', '#a3221f', '#3a4a3c', '#6b5a45', '#c8b896'];
const TRAFFIC_KINDS: CarKind[] = ['sedan', 'sedan', 'sedan', 'suv', 'suv', 'hatch', 'pickup', 'pickup', 'van', 'sports'];
const LANE_W = [37, 36, 35, 34, 33, 30, 27, 35];

export interface Car {
  id: number;
  kind: CarKind;
  color: string;
  x: number; y: number; a: number;
  vx: number; vy: number;
  steer: number; throttle: number;
  braking: boolean;
  /** The engine: 100 runs, under 40 it smokes, at 0 it burns. */
  health: number;
  /** What's been pressed into it (dents.ts), how far that pushed the engine in, and the way bent wheels pull. */
  dents?: Dent[]; crushed?: number; pull?: number;
  /** Bumpers knocked off: bit 1 front, bit 2 rear. */
  lost?: number;
  /** Seconds burning since the engine died; explodes at BURN_TIME. */
  burnT?: number;
  burnt?: boolean;
  driver: 'none' | 'player' | 'ai' | 'police';
  /** Sliding speed at the tyres (units/s): skid marks, smoke. */
  slip: number;
  /** Yaw rate (rad/s), and smoothed accelerations along / across the car (units/s²) for body pitch and roll. */
  yaw?: number; lon?: number; lat?: number;
  /** Seconds since the handbrake was let go (the stability assist waits a moment so slides can start). */
  hbT?: number;
  skidPrev: [number, number, number, number] | null;
  hitT: number;
  horn: number;
  layer: number;
  /** Lane tracking (AI + police when routing). e < 0 = free physics. */
  e: number; dir: 1 | -1; s: number; lane: number; speed: number; cruise: number;
  nextE: number; nextDir: 1 | -1;
  free: number;
  path: number[]; repathT: number;
  stuck: number; reverseT: number;
  kept: boolean;
  /** Intersection this car has reserved (and the edge it came in on). */
  juncNode?: number; juncInE?: number;
  /** Parked in this OSM parking lot (lot cars come and go with the lot). */
  lot?: number;
  /** In this garage (garages.ts): it stays. -1: one you left in a garage yourself. */
  garage?: number;
  /** Police car with officers out on foot. */
  deployed?: boolean;
  /** Police: seconds barely moving (mode switch after 5 s), and a lockout on direct pursuit. */
  /** Police search waypoint inside the search circle. */
  sx?: number; sy?: number; st?: number; routeLen?: number;
  idleT?: number; noDirect?: number; ax?: number; ay?: number; ad?: number; farT?: number;
  /** Seconds in deep water (water.ts). */
  wet?: number;
  /** Removed at the next population pass (e.g. a stuck cop out of sight, replaced by a fresh one). */
  gone?: boolean;
}

/** A short move of the body, for the renderer (people.ts): what, and since when (City.t). Nothing in the game waits on it. */
export type MoveKind = 'jab' | 'cross' | 'use' | 'grab' | 'drink' | 'eat' | 'dive' | 'kneel';
export interface Move { k: MoveKind; t: number }
export type PedState = 'walk' | 'idle' | 'flee' | 'down';
export interface Ped {
  id: number;
  x: number; y: number; a: number;
  e: number; dir: 1 | -1; s: number; side: 1 | -1;
  speed: number;
  state: PedState;
  t: number;
  vx: number; vy: number;
  anim: number;
  /** What an idle ped is doing: ambient scenario or a reaction to danger. */
  act?: PedAct;
  move?: Move;
  /** When they last fired (officers). */
  shotT?: number;
  /** Officer on foot: id of their patrol car. Shoved off: staggering until then (City.t). */
  cop?: number; stun?: number;
  gone?: boolean;
  /** Story character: never despawned or scared off by the ambient systems. */
  mission?: boolean;
  /** Student on a school campus (index into world.schools): wanders the grounds instead of sidewalks. */
  school?: number;
  /** Wander target (students), and the danger a fleeing ped is running from. */
  wx?: number; wy?: number; tx?: number; ty?: number;
  /** On-foot route around buildings (x, y pairs) and when it was planned. */
  route?: number[]; routeT?: number;
  /** Behind the counter of this shop (shops.ts): stays put, drawn inside. */
  clerk?: number;
  /** One of the others there (places.ts): which, and how high they sit (m). */
  crew?: number; sit?: number;
}

export type PedAct = 'none' | 'phone' | 'talk' | 'cower' | 'film' | 'hands' | 'fill' | 'dance';

export interface Job { kind: 'delivery' | 'race'; points: { x: number; y: number }[]; idx: number; timeLeft: number; reward: number; label: string }
export interface Board { x: number; y: number; kind: 'delivery' | 'race' }
export interface Pickup { x: number; y: number; kind: 'health' | 'armor' | 'ammo'; t: number }

export interface Input { x: number; y: number; gas: number; brake: number; handbrake: boolean; /** Get in or out of a car or plane (with none in reach: `use`). */ enter: boolean; /** Use what's in front of you: a door, a shop, things in a house. */ use?: boolean; sprint: boolean; horn: boolean; /** Change the magazine; with bare hands, punch. */ melee?: boolean; /** Pressed the trigger this frame. */ fire?: boolean; /** The trigger is held (automatic guns keep firing). */ trigger?: boolean; /** Holding the aim button. */ aiming?: boolean; /** Take this weapon (from the wheel or a number key). */ pick?: Gun; /** The next (1) or previous (−1) weapon. */ cycle?: number; aim?: number; jump?: boolean; /** In a plane: −1 nose down … 1 nose up. */ pull?: number; /** Slow the world down while aiming (a press), and something out of the bag (body.ts). */ focus?: boolean; take?: Item }
export const NO_INPUT: Input = { x: 0, y: 0, gas: 0, brake: 0, handbrake: false, enter: false, sprint: false, horn: false };

export interface City {
  world: World;
  rand: () => number;
  t: number;
  clock: number;
  nextId: number;
  cars: Car[];
  peds: Ped[];
  planes: Plane[];
  /** Kinds of car you have driven: each is introduced once. */
  known?: Set<CarKind>;
  /** Famous places on this piece of the map (travel.ts finds them). */
  sights: { name: string; x: number; y: number }[];
  /** Shops you can walk into and rob (shops.ts finds them), and the robbery going on. */
  shops: Shop[];
  heist: Heist | null;
  player: {
    x: number; y: number; a: number; health: number; armor: number; car: number; plane: number; anim: number; moving: boolean; layer: number;
    /** Jump height above the ground and vertical speed. */
    z: number; vz: number;
    /** Getting into a car: walk to the door (phase 0), open it and climb in (phase 1). */
    board: { car: number; t: number; phase: 0 | 1; right?: boolean } | null;
    /** Seconds left of climbing out of `lastCar`. */
    exitT: number; lastCar: number;
    swim: boolean;
    /** Inside this shop or house (shops.ts, homes.ts). */
    shop?: number;
    /** In a house: how high the floor under them is over its ground floor (upstairs, on the stairs). */
    up?: number;
    /** Sitting or lying on a piece of furniture in a house: where (game x, y), how high (m), facing, and its id. */
    sit?: [number, number, number, number, number];
    /** …and lying on it, not sitting (a bed). */
    lie?: boolean;
    /** Holding the aim button: facing the crosshair, gun up, walking. */
    aiming?: boolean;
    /** The body's last short move, when they last fired and last threw a punch (City.t), and how fast they are going on foot. */
    move?: Move; shotT?: number; punchT?: number; pace?: number;
    /** Seconds they can't walk for: sitting down, getting up, reaching for something. */
    hold?: number;
    /** Dancing; and dressed as this one of the people (none: their own clothes). */
    dance?: boolean; look?: number;
    /** Under arrest (arrest.ts); seconds they've stood still for the police; the officer going for them; can't be grabbed again until then. */
    nab?: Arrest; give?: number; after?: number; free?: number;
    /** Rounds fired from each gun's magazine, and the change of magazine going on. */
    used?: Partial<Record<Gun, number>>; reload?: { gun: Gun; t: number; dur: number };
    /** Breath and focus (0 … 1; not set: full), out of breath, the world slowed down for them, what they carry, and what the police know of them (body.ts). */
    breath?: number; focus?: number; winded?: boolean; slow?: boolean; bag?: Bag; tips?: Tips;
  };
  /** Rounds for each gun, and the weapon in hand (weapons.ts). */
  ammo: Record<Gun, number>;
  gun: Gun;
  fireT: number;
  aimT: number;
  hurtT: number;
  shots: { x1: number; y1: number; x2: number; y2: number; t: number; cop: boolean; /** Fired by the player with this gun. */ gun?: Gun; /** A shotgun's other pellets: drawn, not heard again. */ quiet?: boolean }[];
  pickups: Pickup[];
  money: number;
  /** Cash hidden at the house (homes.ts): safe from bail and hospital bills. */
  stash?: number;
  stars: number;
  coolT: number;
  bustT: number;
  spawnPoliceT: number;
  status: 'play' | 'wasted' | 'busted';
  statusT: number;
  job: Job | null;
  boards: Board[];
  boardLock: number;
  toasts: { text: string; t: number }[];
  skids: number[];
  crashes: { x: number; y: number; power: number }[];
  viewR: number;
  /** Loose car parts flying or lying around (bumpers). */
  debris: { x: number; y: number; z: number; vx: number; vy: number; vz: number; a: number; spin: number; len: number; t: number; color: string }[];
  /** Explosions, for effects and sound. */
  blasts: { x: number; y: number; t: number; /** Height above the ground. */ up?: number }[];
  /** 911 calls from witnesses, landing after a delay unless the caller is stopped. */
  calls: { t: number; sev: number; why: string; x: number; y: number; w: number }[];
  /** Where the police last saw the player, how long ago, and the search radius around it. */
  lkp: { x: number; y: number };
  seenT: number;
  searchR: number;
  /** Story mission in progress, and the ids of missions completed. */
  mission: MissionState | null;
  done: string[];
  /** Intersection reservations: who is crossing each junction right now (prevents cars driving through each other). */
  junc: Map<number, { car: number; inE: number; inH: number; turn: number; t: number }[]>;
  /** Weather: rain intensity 0…1 easing toward a target that changes every few minutes. */
  rain: number; rainTarget: number; rainT: number;
  crimeT: number;
  freshT: number;
  /**
   * Split-screen: everyone playing (1 to 4). The sim works on `player` and the per-player fields above; `useSeat` swaps
   * one player in. Money, the wanted level, missions and jobs are shared.
   */
  seats: Seat[];
  /** Which seat is swapped in. Outside `step`, always 0. */
  seat: number;
}

export type Player = City['player'];
export interface Seat { player: Player; ammo: Record<Gun, number>; gun: Gun; fireT: number; aimT: number; hurtT: number; bustT: number; status: City['status']; statusT: number }
/** Most players at once (split-screen). */
export const MAX_SEATS = 4;

/** Swap player `i` in: `c.player`, `c.ammo`, `c.status`… are theirs until the next swap. */
export function useSeat(c: City, i: number) {
  if (i === c.seat || !c.seats[i]) return;
  const o = c.seats[c.seat], n = c.seats[i];
  o.player = c.player; o.ammo = c.ammo; o.gun = c.gun; o.fireT = c.fireT; o.aimT = c.aimT; o.hurtT = c.hurtT; o.bustT = c.bustT; o.status = c.status; o.statusT = c.statusT;
  c.player = n.player; c.ammo = n.ammo; c.gun = n.gun; c.fireT = n.fireT; c.aimT = n.aimT; c.hurtT = n.hurtT; c.bustT = n.bustT; c.status = n.status; c.statusT = n.statusT;
  c.seat = i;
}
/** Run `f` as player `i`, then swap back. */
export function asSeat<T>(c: City, i: number, f: () => T): T {
  const was = c.seat;
  useSeat(c, i);
  try { return f(); } finally { useSeat(c, was); }
}
/** The seat nearest to (x, y). */
export function nearestSeat(c: City, x: number, y: number): number {
  let best = 0, bd = Infinity;
  c.seats.forEach((s, i) => {
    const k = s.player.car >= 0 ? c.cars.find((q) => q.id === s.player.car) : null, p = k ?? s.player, d = Math.hypot(p.x - x, p.y - y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
/** Where a seat's player is (their car, if they're in one). */
export function seatPos(c: City, i: number): { x: number; y: number } {
  const pl = c.seats[i].player, k = pl.car >= 0 ? c.cars.find((q) => q.id === pl.car) : null;
  return k ?? pl;
}
/** A new player, on foot beside player 1. Returns their seat, or -1 when all four are playing. */
export function addSeat(c: City): number {
  if (c.seats.length >= MAX_SEATS) return -1;
  useSeat(c, 0);
  const n = c.seats.length, at = seatPos(c, 0), a = c.player.a + Math.PI / 2 + n * 0.9;
  const player: Player = { x: at.x + Math.cos(a) * 30, y: at.y + Math.sin(a) * 30, a: c.player.a, health: 100, armor: 0, car: -1, plane: -1, anim: 0, moving: false, layer: c.player.layer, z: 0, vz: 0, board: null, exitT: 0, lastCar: -1, swim: false };
  if (insideAnyBuilding(c.world, player.x, player.y)) { player.x = at.x; player.y = at.y; }
  c.seats.push({ player, ammo: startAmmo(), gun: 'pistol', fireT: 0, aimT: 0, hurtT: 0, bustT: 0, status: 'play', statusT: 0 });
  return n;
}
/**
 * Player `i` wandered too far from player 1 (only the piece of the map round player 1 is loaded): put them on a street
 * close behind, still in their car if they had one.
 */
export function bringBack(c: City, i: number) {
  if (i <= 0 || !c.seats[i]) return;
  useSeat(c, 0);
  const lead = seatPos(c, 0), m = c.seats[i].player, k = m.car >= 0 ? c.cars.find((q) => q.id === m.car) : null;
  const sp = randomRoad(c.world, lead.x, lead.y, 450, c.rand) ?? { x: lead.x - Math.cos(c.player.a) * 60, y: lead.y - Math.sin(c.player.a) * 60, a: c.player.a };
  m.plane = -1; m.board = null; m.z = 0; m.vz = 0; m.layer = 0; m.swim = false; letGo(c, m);
  m.shop = undefined; m.sit = undefined; m.dance = false; // (out of whatever building they were in, too)
  m.x = sp.x; m.y = sp.y; m.a = sp.a;
  if (k) { k.x = sp.x; k.y = sp.y; k.a = sp.a; k.vx = 0; k.vy = 0; k.yaw = 0; k.layer = 0; k.wet = undefined; }
}
/** Player `i` (not player 1) leaves: their car stays where it is. */
export function removeSeat(c: City, i: number) {
  if (i <= 0 || i >= c.seats.length) return;
  useSeat(c, 0);
  const pl = c.seats[i].player, k = pl.car >= 0 ? c.cars.find((q) => q.id === pl.car) : null;
  if (k) { k.driver = 'none'; k.e = -1; }
  c.seats.splice(i, 1);
}

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 1e9) / 1e9;
  };
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pt = { x: 0, y: 0, a: 0, h: 0 };

export function createCity(world: World, seed = 1337): City {
  const c: City = {
    world, rand: rng(seed ^ 0x9e3779b9), t: 0, clock: 17.2, nextId: 1, cars: [], peds: [], planes: [], sights: [], shops: [], heist: null,
    player: { x: world.spawn.x, y: world.spawn.y, a: world.spawn.a, health: 100, armor: 0, car: -1, plane: -1, anim: 0, moving: false, layer: 0, z: 0, vz: 0, board: null, exitT: 0, lastCar: -1, swim: false },
    ammo: startAmmo(), gun: 'pistol', fireT: 0, aimT: 0, hurtT: 0, shots: [], pickups: [],
    money: 500, stars: 0, coolT: 0, bustT: 0, spawnPoliceT: 0, status: 'play', statusT: 0, job: null, boards: [],
    boardLock: 0, toasts: [], skids: [], crashes: [], viewR: 2200, debris: [], blasts: [], calls: [], lkp: { x: world.spawn.x, y: world.spawn.y }, seenT: 99, searchR: 0, mission: null, done: [], junc: new Map(), rain: 0, rainTarget: 0, rainT: 90, crimeT: 0, freshT: 0,
    seats: [], seat: 0,
  };
  c.seats.push({ player: c.player, ammo: c.ammo, gun: c.gun, fireT: 0, aimT: 0, hurtT: 0, bustT: 0, status: 'play', statusT: 0 });
  // A car parked at the kerb where you start.
  const se = world.edges[world.spawn.e];
  edgePoint(se, Math.min(se.len - 10, world.spawn.s + 60), se.w / 2 - 14, pt);
  const first = spawnCar(c, 'sports', '#c0262d', pt.x, pt.y, pt.a, 'none');
  first.kept = true;
  placeBoards(c);
  return c;
}

/** Job boards and pickups at spread-out street corners. */
function placeBoards(c: City) {
  const w = c.world;
  c.boards = []; c.pickups = [];
  w.landmarks.forEach((n, i) => {
    const e = w.edges[w.nodes[n].edges[0]];
    edgePoint(e, e.a === n ? 40 : e.len - 40, e.w / 2 + 14, pt);
    if (i % 6 === 0) c.boards.push({ x: pt.x, y: pt.y, kind: i % 12 === 0 ? 'race' : 'delivery' });
    else if (i % 4 === 1) c.pickups.push({ x: pt.x, y: pt.y, kind: i % 3 === 0 ? 'armor' : i % 3 === 1 ? 'health' : 'ammo', t: 0 });
  });
}

export function spawnCar(c: City, kind: CarKind, color: string, x: number, y: number, a: number, driver: Car['driver']): Car {
  const car: Car = {
    id: c.nextId++, kind, color, x, y, a, vx: 0, vy: 0, steer: 0, throttle: 0, braking: false, health: 100, driver,
    slip: 0, skidPrev: null, hitT: 0, horn: 0, layer: 0,
    e: -1, dir: 1, s: 0, lane: 0, speed: 0, cruise: 0.88 + c.rand() * 0.2, nextE: -1, nextDir: 1, free: 0, path: [], repathT: 0, stuck: 0, reverseT: 0, kept: false,
  };
  c.cars.push(car);
  return car;
}

/* ================================================================ physics */

/**
 * Lateral grip of one axle (per unit car mass): a Pacejka-style curve that peaks at ~7° of slip and falls off a little
 * once the tyres slide, out of whatever grip is left after the axle's driving or braking force `fx`.
 */
function tyre(vy: number, vx: number, cap: number, fx: number): number {
  const left = cap * Math.sqrt(Math.max(0.05, 1 - ((0.45 * fx) / Math.max(cap, 1e-3)) ** 2));
  const alpha = Math.atan2(Math.abs(vy), Math.max(Math.abs(vx), 30));
  return -Math.sign(vy) * left * Math.sin(1.4 * Math.atan(17 * alpha));
}

/**
 * A car on four tyres, seen from above (a "bicycle model"): front and rear axles each grip up to mu × the weight on
 * them, weight shifts forward under braking and back under power, past the limit the car slides (understeer at the
 * front, oversteer and drifts at the rear), and the handbrake locks the rear wheels. Driverless cars sit in Park.
 * Steering lock shrinks with speed so full lock on a keyboard lands near the grip limit instead of spinning.
 */
function drive(c: City, car: Car, steer: number, throttle: number, handbrake: boolean, dt: number, offroad = false) {
  const m = MODELS[car.kind];
  const dead = car.health <= 0;
  if (dead) throttle = Math.min(throttle, 0) * 0.3;
  const parked = car.driver === 'none';
  const pursuit = car.driver === 'police' && c.stars > 0 ? PURSUIT : 1; // chasing cops get a quiet edge, as in every chase game
  const top = m.max * (offroad ? m.off : 1);
  const mu = m.mu * pursuit * (dead ? 0.75 : 1) * (offroad ? 0.5 + 0.5 * m.off : 1) * (1 - 0.35 * c.rain); // wet roads
  const L = m.l * 0.6, half = L / 2, Iz = (m.l * m.l + m.w * m.w) / 12;
  const a0 = launch(m) * pursuit;
  // stability assist for human and police drivers (like ESC): bleeds off spin the steering isn't asking for.
  // Off while the handbrake is held and for a moment after, so slides start; sports cars let you drift more.
  car.hbT = handbrake ? 0 : (car.hbT ?? 9) + dt;
  const assist = car.driver === 'player' || car.driver === 'police' ? (LOOSE.has(car.kind) ? 1.4 : 2.6) * clamp((car.hbT - 0.15) / 0.45, 0, 1) : 0;
  const frontShare = m.drive === 'f' ? 1 : m.drive === 'r' ? 0 : 0.4;

  // steering wheel: ramps in, snaps back quicker
  if (car.pull && !parked) steer = clamp(steer + car.pull * Math.min(1, Math.abs(car.vx * Math.cos(car.a) + car.vy * Math.sin(car.a)) / 120), -1, 1); // a bent wheel
  const back = Math.sign(steer) !== Math.sign(car.steer) || Math.abs(steer) < Math.abs(car.steer);
  const rate = (back ? 9 : 5) * dt;
  car.steer += clamp(steer - car.steer, -rate, rate);
  const sp0 = Math.hypot(car.vx, car.vy);
  const lock = Math.min(0.55, ((L * mu * G * 1.25) / Math.max(1, sp0 * sp0) + 0.1) * (handbrake ? 1.35 : 1));
  const delta = car.steer * lock, cd = Math.cos(delta), sd = Math.sin(delta);

  // hills: gravity along the car's heading
  const fx0 = Math.cos(car.a), fy0 = Math.sin(car.a);
  const hf = surfaceAt(c.world, car.x + fx0 * 20, car.y + fy0 * 20, car.layer), hb = surfaceAt(c.world, car.x - fx0 * 20, car.y - fy0 * 20, car.layer);
  const slope = 70 * clamp((hf - hb) / 40, -0.4, 0.4); // clamp: bridge edges and cut banks are not real 80° hills

  const fromX = car.x, fromY = car.y;
  let yaw = car.yaw ?? 0, lon = car.lon ?? 0, lat = car.lat ?? 0;
  let slip = 0, spin = 0, braking = handbrake;
  const N = 4, h = dt / N;
  for (let it = 0; it < N; it++) {
    const fx = Math.cos(car.a), fy = Math.sin(car.a);
    const vf = car.vx * fx + car.vy * fy, vr = -car.vx * fy + car.vy * fx;
    const v = Math.hypot(vf, vr);
    let ax = 0, ay = 0, tq = 0;
    if (parked) {
      if (v > 0.1) { const k = Math.min(0.75 * mu * G, v / h) / v; ax = -vf * k; ay = -vr * k; } // all wheels locked
      yaw *= Math.exp(-8 * h);
      if (v > 60) slip = v;
    } else {
      const tr = clamp((-lon / G) * 0.12, -0.15, 0.15); // weight transfer
      const capF = mu * G * (0.5 + tr), capR = mu * G * (0.5 - tr) * 1.1; // a touch more grip at the back: stable, like road cars
      let push = 0, brake = 0;
      if (throttle > 0) {
        if (vf < -10) brake = throttle;
        else push = a0 * throttle * Math.max(0, 1 - (Math.max(0, vf) / top) ** 2);
      } else if (throttle < 0) {
        if (vf > 10) brake = -throttle;
        else push = a0 * 0.55 * throttle * Math.max(0, 1 - (Math.min(0, vf) / 150) ** 2); // reverse
      }
      if (brake > 0) braking = true;
      // a driven axle can't push harder than its grip (the rest is wheelspin); ABS keeps the brakes just under it.
      // Tyres hold a bit more in a straight line than sideways.
      const limF = capF * 1.15, limR = capR * 1.15;
      let pF = push * frontShare, pR = handbrake ? 0 : push * (1 - frontShare);
      // traction control: cut the power while the rear is stepping out (sports cars let it slide more)
      const rearAngle = Math.atan2(Math.abs(vr - yaw * half), Math.max(Math.abs(vf), 30));
      if (rearAngle > 0.14 && pR > 0) pR *= LOOSE.has(car.kind) ? 0.7 : 0.3;
      if (Math.abs(pF) > limF) { spin = Math.max(spin, Math.abs(pF) - limF); pF = Math.sign(pF) * limF; }
      if (Math.abs(pR) > limR) { spin = Math.max(spin, Math.abs(pR) - limR); pR = Math.sign(pR) * limR; }
      const stop = BRAKES * m.brake, bF = Math.min(brake * 1.2 * mu * G * 0.65, limF) * stop, bR = Math.min(brake * 1.2 * mu * G * 0.35, limR) * stop;
      // front axle, in the steered wheels' frame
      const vlf = vr + yaw * half;
      const vxt = vf * cd + vlf * sd, vyt = -vf * sd + vlf * cd;
      const fxt = pF - Math.sign(vxt) * bF * Math.min(1, Math.abs(vxt) / 5);
      const fyt = tyre(vyt, vxt, capF, fxt);
      const ffx = fxt * cd - fyt * sd, ffy = fxt * sd + fyt * cd;
      // rear axle
      const vlr = vr - yaw * half;
      let frx: number, fry: number;
      if (handbrake) {
        const vv = Math.hypot(vf, vlr), k = vv > 0.1 ? Math.min(0.8 * capR, vv / h) / vv : 0; // locked: slides
        frx = -vf * k; fry = -vlr * k;
      } else {
        frx = pR - Math.sign(vf) * bR * Math.min(1, Math.abs(vf) / 5);
        fry = tyre(vlr, vf, capR, frx);
      }
      ax = ffx + frx; ay = ffy + fry;
      tq = half * ffy - half * fry;
      // rolling resistance, engine braking off the gas, off-road drag
      const res = (throttle === 0 ? 14 + 0.00008 * vf * vf : 3) + (offroad ? 0.5 * (1 - m.off) * Math.abs(vf) : 0);
      ax -= Math.sign(vf) * Math.min(res, Math.abs(vf) / h);
      ax -= slope;
      slip = Math.max(slip, Math.abs(vyt), handbrake ? Math.abs(vlr) : Math.abs(vlr) * 0.8);
    }
    car.vx += (ax * fx - ay * fy) * h;
    car.vy += (ax * fy + ay * fx) * h;
    yaw = clamp(yaw + (tq / Iz) * h, -6, 6);
    if (assist > 0 && vf > 40) {
      const most = (mu * G * 1.05) / vf;
      yaw += (clamp((vf * Math.tan(delta)) / L, -most, most) - yaw) * Math.min(1, assist * h);
    }
    // at parking speeds the tyres just roll where they point
    const kin = parked ? 0 : clamp((40 - v) / 30, 0, 1);
    if (kin > 0) {
      const vf2 = car.vx * fx + car.vy * fy, vr2 = (-car.vx * fy + car.vy * fx) * (1 - kin * Math.min(1, 15 * h));
      yaw += ((vf2 * Math.tan(delta)) / L - yaw) * kin;
      car.vx = fx * vf2 - fy * vr2; car.vy = fy * vf2 + fx * vr2;
    }
    car.a = wrap(car.a + yaw * h);
    car.x += car.vx * h;
    car.y += car.vy * h;
    lon += (ax - lon) * Math.min(1, h * 8);
    lat += (ay - lat) * Math.min(1, h * 8);
  }
  car.yaw = yaw; car.lon = lon; car.lat = lat;
  car.slip = slip + spin * 3;
  car.braking = braking;
  car.throttle = throttle;
  const [x0, y0, x1, y1] = c.world.bounds;
  car.x = clamp(car.x, x0 + 20, x1 - 20);
  car.y = clamp(car.y, y0 + 20, y1 - 20);
  collideTrees(c, car, fromX, fromY);
  collideBuildings(c, car);

  const sp = Math.hypot(car.vx, car.vy);
  const nfx = Math.cos(car.a), nfy = Math.sin(car.a);
  const skidding = car.slip > 55 || (car.braking && sp > 160 && throttle < -0.5) || (handbrake && sp > 60);
  if (skidding && !offroad) {
    const rx = car.x - nfx * (m.l / 2 - 8), ry = car.y - nfy * (m.l / 2 - 8);
    const ox = -nfy * (m.w / 2 - 3), oy = nfx * (m.w / 2 - 3);
    const cur: [number, number, number, number] = [rx + ox, ry + oy, rx - ox, ry - oy];
    if (car.skidPrev) {
      c.skids.push(car.skidPrev[0], car.skidPrev[1], cur[0], cur[1], car.skidPrev[2], car.skidPrev[3], cur[2], cur[3]);
      if (c.skids.length > 8 * 1500) c.skids.splice(0, 8 * 100);
    }
    car.skidPrev = cur;
  } else car.skidPrev = null;
}

function collideBuildings(c: City, car: Car) {
  if (car.layer === 1) return; // up on a bridge deck
  const m = MODELS[car.kind];
  const nfx = Math.cos(car.a), nfy = Math.sin(car.a);
  const half = m.l / 2 - m.w / 2, rad = m.w / 2 + 1;
  for (const s of [1, -1]) {
    const ox = nfx * half * s, oy = nfy * half * s, p = { x: car.x + ox, y: car.y + oy };
    const hit = resolveCircle(c.world, p, rad);
    if (!hit) continue;
    // crushed flat against a wall, the car stands that much closer to it
    const nx = hit.nx * nfx + hit.ny * nfy, ny = -hit.nx * nfy + hit.ny * nfx, at = hit.at;
    let give = car.dents ? room(car, nx, ny, rad - s * half * nx, m.w / 2) : 0;
    if (at && car.dents) { const X = at.x - car.x, Y = at.y - car.y, lx = X * nfx + Y * nfy, ly = -X * nfy + Y * nfx; if (car.dents.some((q) => q.by === 'corner' && clear(q, lx, ly) > -0.05)) give = Infinity; }
    const back = Math.min(give, hit.depth);
    car.x = p.x - hit.nx * back - ox; car.y = p.y - hit.ny * back - oy;
    if (back >= hit.depth - 1e-6) continue;
    const vn = car.vx * hit.nx + car.vy * hit.ny;
    if (vn < 0) {
      const spring = 1.05 + 0.3 * Math.exp(vn / 130), dvx = -hit.nx * vn * spring, dvy = -hit.ny * vn * spring; // (crushed metal doesn't spring back)
      car.vx += dvx; car.vy += dvy;
      car.vx *= 0.8; car.vy *= 0.8;
      // an off-centre hit spins the car
      const Iz = (m.l * m.l + m.w * m.w) / 12;
      car.yaw = clamp((car.yaw ?? 0) + (((p.x - car.x) * dvy - (p.y - car.y) * dvx) / Iz) * 0.3, -6, 6);
      const wx = at?.x ?? p.x - hit.nx * rad, wy = at?.y ?? p.y - hit.ny * rad, w = at ? wallAt(at.pts, at.i, wx, wy, hit.nx, hit.ny) : { by: 'wall' as const, s: flat(20, 20) };
      const in_ = crush(c, car, w.by, w.s, wx, wy, hit.nx, hit.ny, -vn, back);
      car.x -= hit.nx * in_; car.y -= hit.ny * in_;
      if (car.e >= 0 && car.driver !== 'player') car.free = 2;
    }
  }
}

/** A car against the tree trunks and poles between where it was and where it is: they're thin, and a fast car covers metres a tick. */
function collideTrees(c: City, car: Car, x0: number, y0: number) {
  if (!c.world.trunks || car.layer === 1) return; // (up on a bridge deck)
  const m = MODELS[car.kind], dx = car.x - x0, dy = car.y - y0, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
  for (let i = 1; i <= n; i++) {
    const X = x0 + (dx * i) / n, Y = y0 + (dy * i) / n, hit = carOnTrunk(c.world, X, Y, car.a, m.l / 2, m.w / 2, car);
    if (!hit) continue;
    car.x = X + hit.nx * hit.deep; car.y = Y + hit.ny * hit.deep;
    // the trunk doesn't move: the car stops dead, or swings round it when it's caught by a corner
    const rx = hit.x - car.x, ry = hit.y - car.y, yaw = car.yaw ?? 0, vn = (car.vx - yaw * ry) * hit.nx + (car.vy + yaw * rx) * hit.ny;
    if (vn >= 0) return;
    const arm = rx * hit.ny - ry * hit.nx, Iz = (m.l * m.l + m.w * m.w) / 12, met = -vn / (1 + (arm * arm) / Iz), j = met * (1.01 + 0.11 * Math.exp(-met / 60)); // (crushed metal doesn't spring back)
    car.vx = (car.vx + hit.nx * j) * 0.97; car.vy = (car.vy + hit.ny * j) * 0.97;
    car.yaw = clamp(yaw + (arm * j) / Iz, -6, 6);
    // it grips: scrapes past a little slower, and once it's dug in it can only turn round it
    const tx = -hit.ny, ty = hit.nx, w = car.yaw, vt = (car.vx - w * ry) * tx + (car.vy + w * rx) * ty, turn = rx * ty - ry * tx, most = car.dents?.length || met > 70 ? Math.max(40, met) : met * 0.4;
    const f = clamp(-vt / (1 + (turn * turn) / Iz), -most, most); car.vx += tx * f; car.vy += ty * f; car.yaw = clamp(w + (turn * f) / Iz, -6, 6);
    // and the metal wraps round it: the car ends up that much further on, with the trunk standing in the groove
    const in_ = crush(c, car, 'pole', round(hit.r), hit.x, hit.y, hit.nx, hit.ny, met);
    car.x -= hit.nx * in_; car.y -= hit.ny * in_;
    if (car.e >= 0 && car.driver !== 'player') car.free = 2;
    return;
  }
}

export const BURN_TIME = 7;

/** Hurts a car's engine: shots, blasts, and crashes that reach it. At 0 it burns. */
export function damage(c: City, car: Car, amount: number) {
  const before = car.health;
  car.health = Math.max(0, car.health - amount);
  if (car.driver === 'player' && before > 0 && car.health === 0) toast(c, 'Engine on fire — get out before it blows!');
}

/**
 * Presses what a car ran into into it, in that thing's shape: it touches at (x, y), pushes toward (nx, ny) and they met at
 * `v`. `was`: how deep it stood in an earlier dent already. Returns how much further in it is now.
 */
export function crush(c: City, car: Car, by: Hit, s: Shape, x: number, y: number, nx: number, ny: number, v: number, was?: number): number {
  if (v > 60) { car.hitT = 0.3; c.crashes.push({ x, y, power: Math.min(1, (v - 45) / 280) }); if (c.crashes.length > 40) c.crashes.shift(); }
  const m = MODELS[car.kind], hl = m.l / 2, hw = m.w / 2, fx = Math.cos(car.a), fy = Math.sin(car.a);
  const ux = nx * fx + ny * fy, uy = -nx * fy + ny * fx, lx = (x - car.x) * fx + (y - car.y) * fy, ly = -(x - car.x) * fy + (y - car.y) * fx;
  const out = was ?? Math.max(0, Math.min(Math.abs(ux) > 1e-3 ? (hl + lx * Math.sign(ux)) / Math.abs(ux) : 1e9, Math.abs(uy) > 1e-3 ? (hw + ly * Math.sign(uy)) / Math.abs(uy) : 1e9));
  const limit = Math.abs(ux) > 0.7 ? hl * 0.64 : hw * 0.66, d = depth(by, v, m.tough, out, limit), add = d - out;
  const spare = Math.max(0, depth(by, v, m.tough, out, 1e9) - Math.max(out, limit)); // nothing left there to crush: the engine takes it
  if (add < 0.12 && spare < 0.5) return 0;
  if (add >= 0.12 && !car.burnt) press(car, { by, x: lx + ux * add, y: ly + uy * add, a: Math.atan2(uy, ux), d, ...s });
  const e = engineCrush(car, hl), in_ = Math.max(0, e - (car.crushed ?? 0)) + (e > 0 ? spare : 0);
  car.crushed = Math.max(car.crushed ?? 0, e);
  if (in_ > 0) damage(c, car, Math.min(in_ * 10.5, car.health > 45 ? car.health - 12 : 1e9)); // (the first crash leaves it smoking, the next one kills it)
  car.pull = bentWheels(car, hl, hw);
  // Hard hits on the nose or tail break its bumper; bits of it, of the lamps and of the paint fly off.
  const end = ux < -0.7 ? 1 : ux > 0.7 ? 2 : 0;
  if (end && d > 3) car.lost = (car.lost ?? 0) | end;
  for (let n = Math.min(12, Math.floor(add * 1.6)); n > 0; n--) {
    const out = 25 + c.rand() * 70, side = (c.rand() < 0.5 ? -1 : 1) * (0.7 + c.rand() * 1.3), vx = nx * Math.cos(side) - ny * Math.sin(side), vy = nx * Math.sin(side) + ny * Math.cos(side), t = c.rand();
    c.debris.push({ x: x + nx * 2, y: y + ny * 2, z: 2 + c.rand() * 5, vx: car.vx * 0.3 + vx * out, vy: car.vy * 0.3 + vy * out, vz: 15 + c.rand() * 45, a: c.rand() * 6.3, spin: (c.rand() - 0.5) * 14,
      len: 0.7 + t * t * 2.6, t: 0, color: t > 0.45 ? car.color : c.rand() < 0.4 ? '#c9d2d8' : '#1b1c1e' });
  }
  if (c.debris.length > 160) c.debris.splice(0, c.debris.length - 160);
  return add;
}
/** A bullet's hole, or the push of a blast, from (x, y) toward (tx, ty). */
function struck(c: City, car: Car, by: 'shot' | 'blast', x: number, y: number, tx: number, ty: number, d: number) {
  const m = MODELS[car.kind], q = car.burnt ? null : entry(car, m.l / 2, m.w / 2, x, y, tx, ty); if (!q) return;
  press(car, { by, x: q.x + Math.cos(q.a) * d, y: q.y + Math.sin(q.a) * d, a: q.a, d, ...round(by === 'shot' ? 0.4 : 15), h: by === 'shot' ? 3.5 + c.rand() * 4.5 : 6 });
}

function carCircles(car: Car): [number, number, number, number, number] {
  const m = MODELS[car.kind];
  const half = m.l / 2 - m.w / 2;
  const fx = Math.cos(car.a), fy = Math.sin(car.a);
  return [car.x + fx * half, car.y + fy * half, car.x - fx * half, car.y - fy * half, m.w / 2];
}
const boxOf = (k: Car): Box => ({ x: k.x, y: k.y, a: k.a, vx: k.vx, vy: k.vy, hl: MODELS[k.kind].l / 2, hw: MODELS[k.kind].w / 2 });
/** How high a car's front, back and sides stand. */
const tall = (k: Car) => (k.kind === 'pickup' || k.kind === 'van' || k.kind === 'suv' ? 10.5 : k.kind === 'selva' || k.kind === 'goblin' || k.kind === 'sports' ? 7.5 : 9);

function collideCars(c: City, dt: number) {
  const cars = c.cars;
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    for (let k = i + 1; k < cars.length; k++) {
      const b = cars[k];
      if (a.layer !== b.layer) continue;
      const dx0 = b.x - a.x, dy0 = b.y - a.y;
      if (dx0 * dx0 + dy0 * dy0 > 3900) continue;
      // Two tracked AI cars never shove each other (their following logic keeps gaps).
      if (a.e >= 0 && b.e >= 0 && a.free <= 0 && b.free <= 0 && a.driver === 'ai' && b.driver === 'ai') continue;
      const hit = touch(boxOf(a), boxOf(b), dt); if (!hit) continue;
      const { nx, ny } = hit, ma = MODELS[a.kind], mb = MODELS[b.kind];
      // where they're crushed flat already they stand closer
      const give = (q: Car, n: number) => { if (!q.dents) return 0; const m = MODELS[q.kind], fx = Math.cos(q.a), fy = Math.sin(q.a), X = n * (nx * fx + ny * fy), Y = n * (-nx * fy + ny * fx); return room(q, X, Y, (Math.abs(X) * m.l + Math.abs(Y) * m.w) / 2, m.w / 2); };
      const ga = give(a, -1), gb = give(b, 1), deep = hit.deep - ga - gb;
      if (deep <= 0) continue;
      a.x -= (nx * deep) / 2; a.y -= (ny * deep) / 2;
      b.x += (nx * deep) / 2; b.y += (ny * deep) / 2;
      const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rv >= 0) continue;
      const j = -rv * 0.65, sa = (2 * mb.tons) / (ma.tons + mb.tons), sb = 2 - sa; // the lighter car takes more of it
      a.vx -= nx * j * sa; a.vy -= ny * j * sa;
      b.vx += nx * j * sb; b.vy += ny * j * sb;
      // off-centre hits spin the cars (PIT manoeuvres, T-bones)
      const ia = (ma.l * ma.l + ma.w * ma.w) / 12, ib = (mb.l * mb.l + mb.w * mb.w) / 12;
      a.yaw = clamp((a.yaw ?? 0) + (((hit.x - a.x) * -ny * j - (hit.y - a.y) * -nx * j) / ia) * 0.25, -6, 6);
      b.yaw = clamp((b.yaw ?? 0) + (((hit.x - b.x) * ny * j - (hit.y - b.y) * nx * j) / ib) * 0.25, -6, 6);
      if (-rv > 40) {
        // Knocked off their line: physics until they settle.
        for (const k2 of [a, b]) if (k2.driver !== 'player' && k2.e >= 0) { k2.free = 2.5; }
      }
      if (-rv > 45) { // each takes the other's shape
        const A = boxOf(a), B = boxOf(b), inA = sideOf(B, -nx, -ny), inB = sideOf(A, nx, ny);
        crush(c, a, 'car', { ...inA.s, hi: tall(b) }, inA.x, inA.y, -nx, -ny, -rv * 0.75 * sa, ga);
        crush(c, b, 'car', { ...inB.s, hi: tall(a) }, inB.x, inB.y, nx, ny, -rv * 0.75 * sb, gb);
      }
      if (-rv > 70) {
        const pc = a.driver === 'player' ? a : b.driver === 'player' ? b : null;
        const other = pc === a ? b : a;
        if (pc && other.driver === 'police' && -rv > 120) crime(c, 1, 'Assaulting police');
        if (pc && other.driver === 'ai') other.horn = 1.2;
      }
    }
  }
}

/* ================================================================ lane following */

const laneOff = (w: World, e: Edge, dir: 1 | -1, lane: number) => {
  const lw = LANE_W[e.cls];
  const n = dir === 1 ? e.lf : e.lb;
  const l = Math.min(lane, n - 1);
  // Two-way: lanes start at the centre line. One-way: spread across the road.
  const off = e.lb === 0 || e.lf === 0 ? -(n * lw) / 2 + (l + 0.5) * lw : (l + 0.5) * lw;
  return (dir === 1) === w.left ? -off : off; // (some countries keep left)
};

/** Would a car parked here stand where traffic drives? */
export function blocksLane(w: World, x: number, y: number, a: number, kind: CarKind): boolean {
  const m = MODELS[kind];
  for (const q of segmentsNear(w, x, y)) {
    const e = w.edges[Math.floor(q / 4096)], i = (q % 4096) * 3, p = e.pts; if (e.bridge || e.cls === 6) continue; // (hardly anyone drives through the car parks)
    const dx = p[i + 3] - p[i], dy = p[i + 4] - p[i + 1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, al = (x - p[i]) * ux + (y - p[i + 1]) * uy, s = -(x - p[i]) * uy + (y - p[i + 1]) * ux;
    const c = Math.abs(Math.cos(a) * ux + Math.sin(a) * uy), n = Math.sqrt(Math.max(0, 1 - c * c)), wide = (c * m.w + n * m.l) / 2, long = (c * m.l + n * m.w) / 2;
    if (al < -long || al > L + long) continue;
    for (const dir of [1, -1] as const) for (let k = 0; k < (dir === 1 ? e.lf : e.lb); k++) if (Math.abs(s - laneOff(w, e, dir, k)) < wide + 10) return true;
  }
  return false;
}

/** Pick the next edge at the end of the current one. */
function chooseNext(c: City, car: Car, policeTo = -1): void {
  const w = c.world;
  const e = w.edges[car.e];
  const node = car.dir === 1 ? e.b : e.a;
  const opts: { e: number; dir: 1 | -1; wgt: number }[] = [];
  edgePoint(e, car.dir === 1 ? e.len : 0, 0, pt);
  const inH = car.dir === 1 ? pt.a : pt.a + Math.PI;
  // Police route says "go back the way you came": U-turn instead of wandering off at random.
  if (policeTo >= 0 && car.path.length > 1 && car.path[1] === (car.dir === 1 ? e.a : e.b)) {
    const back = (car.dir === 1 ? -1 : 1) as 1 | -1;
    if (canDrive(e, back)) { car.nextE = car.e; car.nextDir = back; car.path.shift(); return; }
  }
  for (const ei of w.nodes[node].edges) {
    if (ei === car.e && w.nodes[node].edges.length > 1) continue;
    const n = w.edges[ei];
    const dir: 1 | -1 = n.a === node ? 1 : -1;
    if (!canDrive(n, dir)) continue;
    if (n.cls === 6 && car.driver === 'ai' && c.rand() < 0.85) continue;
    const other = dir === 1 ? n.b : n.a;
    if (policeTo >= 0) {
      if (car.path.length > 1 && car.path[1] === other) { car.nextE = ei; car.nextDir = dir; car.path.shift(); return; }
    }
    edgePoint(n, dir === 1 ? 0 : n.len, 0, pt);
    const outH = dir === 1 ? pt.a : pt.a + Math.PI;
    const turn = Math.abs(wrap(outH - inH));
    const wgt = (turn < 0.5 ? 3 : turn < 2.2 ? 1 : 0.15) * (n.cls <= e.cls + 1 ? 1.5 : 0.7);
    opts.push({ e: ei, dir, wgt });
  }
  if (!opts.length) {
    // Dead end: turn around.
    if (canDrive(e, (car.dir === 1 ? -1 : 1) as 1 | -1)) { car.nextE = car.e; car.nextDir = car.dir === 1 ? -1 : 1; }
    else { car.nextE = -1; }
    return;
  }
  let r = c.rand() * opts.reduce((s, o) => s + o.wgt, 0);
  for (const o of opts) {
    r -= o.wgt;
    if (r <= 0) { car.nextE = o.e; car.nextDir = o.dir; return; }
  }
  car.nextE = opts[0].e; car.nextDir = opts[0].dir;
}

function nodeRadius(c: City, node: number): number {
  let r = 0;
  for (const ei of c.world.nodes[node].edges) r = Math.max(r, c.world.edges[ei].w / 2);
  return r + 6;
}

/** Snap a free car back onto the nearest lane. Returns false if it's nowhere near a road. */
function snapToLane(c: City, car: Car): boolean {
  const r = roadAt(c.world, car.x, car.y, car.layer, 40);
  if (!r || r.edge.cls === 6 && car.driver === 'ai') return false;
  const e = r.edge;
  edgePoint(e, r.s, 0, pt);
  let dir: 1 | -1 = Math.cos(wrap(car.a - pt.a)) >= 0 ? 1 : -1;
  if (!canDrive(e, dir)) dir = dir === 1 ? -1 : 1;
  if (!canDrive(e, dir)) return false;
  car.e = e.id; car.dir = dir; car.s = dir === 1 ? r.s : e.len - r.s; car.lane = 0; car.nextE = -1;
  car.speed = Math.max(0, Math.hypot(car.vx, car.vy));
  car.layer = e.bridge ? 1 : 0;
  return true;
}

function followLane(c: City, car: Car, dt: number, police: boolean) {
  const w = c.world;
  let e = w.edges[car.e];
  const limit = CLASS_SPEED[e.cls] * (police ? (c.stars > 0 ? 1.45 : 1) : car.cruise);
  let target = limit;
  const toEnd = e.len - car.s;
  const endNode = car.dir === 1 ? e.b : e.a;
  if (car.nextE < 0 && toEnd < 260) chooseNext(c, car, police ? 1 : -1);
  // Corner speed.
  if (car.nextE >= 0 && toEnd < 220) {
    edgePoint(e, car.dir === 1 ? e.len : 0, 0, pt);
    const inH = car.dir === 1 ? pt.a : pt.a + Math.PI;
    const n = w.edges[car.nextE];
    edgePoint(n, car.nextDir === 1 ? 0 : n.len, 0, pt);
    const outH = car.nextDir === 1 ? pt.a : pt.a + Math.PI;
    const turn = Math.abs(wrap(outH - inH));
    const corner = turn < 0.35 ? limit : turn > 2.6 ? 45 : 70 + 140 * (1 - turn / 2.6);
    target = Math.min(target, corner + toEnd * 0.9);
  }
  // Signals (police with sirens ignore them).
  let sigStop = false;
  if (!(police && c.stars > 0) && toEnd < 170) {
    edgePoint(e, car.dir === 1 ? e.len : 0, 0, pt);
    const inH = car.dir === 1 ? pt.a : pt.a + Math.PI;
    const st = signalState(w, endNode, inH, c.t);
    const stop = toEnd - nodeRadius(c, endNode) - 8;
    if (st === 'r' || (st === 'y' && stop > 30)) { target = Math.min(target, stop > 2 ? stop * 1.6 : 0); sigStop = true; }
  }
  // Intersections: claim the junction before entering; conflicting movements wait at the stop line.
  // First come, first served (waiting cars hold nothing, so it can't deadlock); claims expire after 8 s.
  if (car.juncNode !== undefined && (car.e !== car.juncInE || car.juncNode !== endNode) && (car.e !== car.juncInE ? car.s > nodeRadius(c, car.juncNode) + 25 : true)) {
    const l = c.junc.get(car.juncNode);
    if (l) { const i = l.findIndex((r) => r.car === car.id); if (i >= 0) l.splice(i, 1); }
    car.juncNode = undefined;
  }
  const claimAt = nodeRadius(c, endNode) + 30 + car.speed * 0.8; // close enough to be committed
  if (!(police && c.stars > 0) && !sigStop && toEnd < claimAt && w.nodes[endNode].edges.length >= 3 && car.juncNode !== endNode) {
    edgePoint(e, car.dir === 1 ? e.len : 0, 0, pt);
    const inH = car.dir === 1 ? pt.a : pt.a + Math.PI;
    let turn = 0;
    if (car.nextE >= 0) { const n = w.edges[car.nextE]; edgePoint(n, car.nextDir === 1 ? 0 : n.len, 0, pt); turn = wrap((car.nextDir === 1 ? pt.a : pt.a + Math.PI) - inH); }
    const l = (c.junc.get(endNode) ?? []).filter((r) => c.t - r.t < 8 && c.cars.some((k) => k.id === r.car));
    c.junc.set(endNode, l);
    const ok = l.every((r) => r.inE === car.e // same approach: following, not crossing
      || (Math.abs(wrap(r.inH - inH)) > 2.6 && Math.abs(r.turn) < 0.5 && Math.abs(turn) < 0.5)); // opposite, both straight
    if (ok) { l.push({ car: car.id, inE: car.e, inH, turn, t: c.t }); car.juncNode = endNode; car.juncInE = car.e; }
    else {
      const stop = toEnd - nodeRadius(c, endNode) - 8;
      target = Math.min(target, stop > 2 ? stop * 1.6 : 0);
    }
  }
  // Car / pedestrian ahead.
  const fx = Math.cos(car.a), fy = Math.sin(car.a);
  let gap = Infinity;
  // Lane-aware following: the next car in my lane, measured along the road (works through bends and
  // onto the street I'm turning into, where straight-line checks lose the queue's tail).
  for (const o of c.cars) {
    if (o === car || o.e < 0 || o.layer !== car.layer) continue;
    const half = (MODELS[o.kind].l + MODELS[car.kind].l) / 2;
    if (o.e === car.e && o.dir === car.dir && o.lane === car.lane && o.s > car.s) gap = Math.min(gap, o.s - car.s - half);
    else if (car.nextE >= 0 && o.e === car.nextE && o.dir === car.nextDir && (o.lane === car.lane || (o.dir === 1 ? w.edges[o.e].lf : w.edges[o.e].lb) === 1) && o.s < 260)
      gap = Math.min(gap, toEnd + o.s - half);
  }
  for (const o of c.cars) {
    if (o === car || o.layer !== car.layer) continue;
    const dx = o.x - car.x, dy = o.y - car.y;
    if (dx * dx + dy * dy > 200 * 200) continue;
    const along = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
    if (along > 0 && Math.abs(lat) < 13 && (Math.cos(o.a - car.a) > 0.6 || (o.driver !== 'ai' && Math.abs(lat) < 11))) gap = Math.min(gap, along - (MODELS[o.kind].l + MODELS[car.kind].l) / 2);
  }
  if (car.driver === 'ai') {
    for (const { player: pl } of c.seats) {
      if (pl.car >= 0) continue;
      const dx = pl.x - car.x, dy = pl.y - car.y, along = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
      if (along > -4 && along < 260 && Math.abs(lat) < 19) gap = Math.min(gap, along - MODELS[car.kind].l / 2 - 8);
    }
    for (const p of c.peds) {
      if (p.state === 'down') continue;
      const dx = p.x - car.x, dy = p.y - car.y;
      if (dx * dx + dy * dy > 160 * 160) continue;
      const along = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
      if (along > 0 && Math.abs(lat) < 14) gap = Math.min(gap, along - MODELS[car.kind].l / 2 - 8);
    }
  }
  if (gap < Infinity) target = Math.min(target, Math.sqrt(2 * 400 * Math.max(0, gap - 14)), Math.max(0, (gap - 14) * 2.4) + 60);
  car.speed += clamp(target - car.speed, -480 * dt, 150 * dt);
  car.braking = target < car.speed - 15 || car.speed < 3;
  car.s += car.speed * dt;
  // Advance across nodes.
  while (car.s > e.len) {
    if (car.nextE < 0) chooseNext(c, car, police ? 1 : -1);
    if (car.nextE < 0) { car.s = e.len; car.speed = 0; break; }
    car.s -= e.len;
    car.e = car.nextE; car.dir = car.nextDir; car.nextE = -1;
    e = w.edges[car.e];
    const n = car.dir === 1 ? e.lf : e.lb;
    car.lane = Math.min(car.lane, n - 1);
    car.layer = e.bridge ? 1 : 0;
  }
  // Place on the lane, easing so corners are smooth.
  edgePoint(e, car.dir === 1 ? car.s : e.len - car.s, laneOff(w, e, car.dir, car.lane), pt);
  const ta = car.dir === 1 ? pt.a : wrap(pt.a + Math.PI);
  const k = Math.min(1, dt * 9);
  const nx = car.x + (pt.x - car.x) * k, ny = car.y + (pt.y - car.y) * k;
  car.vx = (nx - car.x) / dt; car.vy = (ny - car.y) / dt;
  car.x = nx; car.y = ny;
  car.a = wrap(car.a + wrap(ta - car.a) * Math.min(1, dt * 8));
  car.yaw = 0;
}

function aiStep(c: City, car: Car, dt: number) {
  if (car.free > 0 || car.e < 0) {
    car.free -= dt;
    drive(c, car, 0, car.health > 0 ? -0.6 : -1, false, dt);
    if (car.free <= 0 && Math.hypot(car.vx, car.vy) < 30) {
      if (car.health <= 0 || !snapToLane(c, car)) { car.driver = 'none'; car.e = -1; }
    }
    return;
  }
  followLane(c, car, dt, false);
}

/* ================================================================ police */

/** Police sight: a 120° forward cone out to 52 m (60 m for the wanted check), or anything within 16 m. */
export const COP_FOV = 1.05, COP_SIGHT = 520;
function copSees(c: City, k: Car, x: number, y: number, range = COP_SIGHT) {
  if (flying(c)) return false;
  range *= sightOf(c);
  const d = Math.hypot(x - k.x, y - k.y);
  if (d > range) return false;
  if (d > 160 && Math.abs(wrap(Math.atan2(y - k.y, x - k.x) - k.a)) > COP_FOV) return false;
  return d < 160 || lineClear(c.world, k.x, k.y, x, y);
}

function deployOfficers(c: City, car: Car) {
  car.deployed = true;
  const m = MODELS[car.kind], fx = Math.cos(car.a), fy = Math.sin(car.a);
  for (const side of [1, -1]) {
    const p: Ped = { id: c.nextId++, x: car.x + fy * side * (m.w / 2 + 6), y: car.y - fx * side * (m.w / 2 + 6), a: car.a, e: 0, dir: 1, s: 0, side: 1,
      speed: 0, state: 'walk', t: 0, vx: 0, vy: 0, anim: 0, cop: car.id };
    c.peds.push(p);
  }
}

function policeStep(c: City, car: Car, dt: number) {
  const nab = c.seats.find((q) => q.player.nab?.car === car.id)?.player.nab;
  if (nab) { // someone's being brought to it, or is in the back: wait for the officers, then off to the station
    const pl = c.seats.find((q) => q.player.nab === nab)!.player, d = Math.hypot(pl.x - car.x, pl.y - car.y), sp = Math.hypot(car.vx, car.vy);
    if (nab.phase === 'walk' && !nab.route && d > NEAR && lineClear(c.world, car.x, car.y, pl.x, pl.y)) { // pulling up beside you
      car.e = -1; const diff = wrap(Math.atan2(pl.y - car.y, pl.x - car.x) - car.a), gap = d - NEAR + 30;
      drive(c, car, clamp(diff * 2.4, -1, 1), gap < (sp * sp) / (2 * 1.1 * MODELS[car.kind].mu * G) + 10 ? (sp > 15 ? -1 : 0) : sp > 140 ? 0 : 0.7, false, dt);
    } else if (nab.phase !== 'ride' || nab.t < 0.5 || (nab.t < 3 && c.peds.some((p) => p.cop === car.id && p.state !== 'down' && Math.hypot(p.x - car.x, p.y - car.y) < 80))) { car.vx *= Math.exp(-6 * dt); car.vy *= Math.exp(-6 * dt); car.speed = 0; }
    else if (car.e >= 0 || snapToLane(c, car)) followLane(c, car, dt, false);
    return;
  }
  const pl = playerPos(c);
  const d = Math.hypot(pl.x - car.x, pl.y - car.y);
  const see = copSees(c, car, pl.x, pl.y);
  // Target: the suspect while in sight; where they were last seen (dispatch); then search waypoints around it.
  let tx = pl.x, ty = pl.y, chasing = true;
  if (c.stars > 0 && !see && c.seenT > 2) {
    chasing = false;
    if (c.seenT <= 25) { tx = c.lkp.x; ty = c.lkp.y; }
    else {
      car.st = (car.st ?? 0) - dt;
      if (car.sx === undefined || car.st <= 0 || Math.hypot(car.x - car.sx, car.y - (car.sy ?? 0)) < 120) {
        const a = c.rand() * Math.PI * 2, r = Math.sqrt(c.rand()) * c.searchR;
        car.sx = c.lkp.x + Math.cos(a) * r; car.sy = c.lkp.y + Math.sin(a) * r; car.st = 14;
      }
      tx = car.sx; ty = car.sy ?? ty;
    }
  }
  const dT = Math.hypot(tx - car.x, ty - car.y);
  // Never stay stuck: < 6 m covered in 5 s swaps strategy; far, unseen and not closing for 15 s → fresh unit.
  car.noDirect = Math.max(0, (car.noDirect ?? 0) - dt);
  car.idleT = c.stars > 0 && d > 90 ? (car.idleT ?? 0) + dt : 0;
  if (car.idleT === 0 || car.ax === undefined) { car.ax = car.x; car.ay = car.y; }
  // Progress = edges left on the route (detours that first lead away still count), else distance.
  if (c.stars > 0 && dT > 700 && !see && !(car.deployed && c.peds.some((p) => p.cop === car.id && p.state !== 'down'))) { // (not while its officers are out)
    const metric = car.e >= 0 && car.path.length ? car.path.length * 1e5 : dT;
    car.farT = (car.farT ?? 0) + dt;
    if (metric < (car.ad ?? Infinity) - (car.path.length ? 1 : 150)) { car.ad = metric; car.farT = 0; }
    if (car.farT > 20) { car.gone = true; return; }
  } else { car.farT = 0; car.ad = undefined; }
  if (car.idleT > 5) {
    const moved = Math.hypot(car.x - car.ax, car.y - (car.ay ?? 0));
    car.idleT = 0; car.ax = car.x; car.ay = car.y;
    if (moved < 60) {
      // can't drive any closer (campus, yards, buildings in the way): officers go in on foot
      if (c.stars > 0 && d < 1200 && !car.deployed && c.status === 'play') { deployOfficers(c, car); return; }
      if (d > 600 && !see) { car.gone = true; return; }
      if (car.e >= 0) { car.e = -1; car.free = 0; return; } // blocked in a lane: drive around it
      if (snapToLane(c, car)) { car.free = 0; car.repathT = 0; car.noDirect = 10; return; } // wedged off-road: back to the streets
    }
  }
  if (car.e >= 0 && car.free <= 0) {
    // Leave the road for the last stretch: suspect in sight, or the route has run out near the target.
    const detour = (car.routeLen ?? 0) > dT * 3 && dT < 950; // the roads go the long way round: cut across
    const lastStretch = c.stars > 0 && !car.noDirect && ((see && d < 380) || (dT < 260 && car.path.length <= 1) || detour);
    if (lastStretch) { car.e = -1; car.free = 0; }
    else {
      car.repathT -= dt;
      if (car.repathT <= 0 && c.stars > 0) {
        car.repathT = 1.5;
        const e = c.world.edges[car.e];
        car.path = route(c.world, car.dir === 1 ? e.b : e.a, nearestNode(c.world, tx, ty), 2500) ?? [];
        let len = 0;
        for (let i = 1; i < car.path.length; i++) { const a = c.world.nodes[car.path[i - 1]], b = c.world.nodes[car.path[i]]; len += Math.hypot(a.x - b.x, a.y - b.y); }
        car.routeLen = len;
        car.nextE = -1;
      }
      followLane(c, car, dt, true);
      return;
    }
  }
  if (car.free > 0) car.free -= dt;
  // Direct driving with physics.
  const pv = chasing ? playerVel(c) : { x: 0, y: 0 };
  const ax = tx + pv.x * 0.45, ay = ty + pv.y * 0.45;
  const diff = wrap(Math.atan2(ay - car.y, ax - car.x) - car.a);
  const sp = Math.hypot(car.vx, car.vy);
  let throttle = 1;
  const slow = Math.hypot(pv.x, pv.y) < 40;
  if (slow) {
    // Pull up beside a stopped suspect (or the spot they were seen) instead of ramming it.
    const gap = (chasing ? d : dT) - 48, stopDist = (sp * sp) / (2 * 1.1 * MODELS[car.kind].mu * (c.stars > 0 ? PURSUIT : 1) * G);
    if (gap < stopDist + 15) throttle = sp > 15 ? -1 : 0;
    else throttle = Math.min(1, 0.25 + gap / 260);
  } else if (d < 70) throttle = -0.4;
  // Don't fly into a turn faster than the tyres can take it: the arc from here through the target, tangent to the heading.
  const R = (chasing ? d : dT) / (2 * (Math.abs(diff) < Math.PI / 2 ? Math.max(0.05, Math.abs(Math.sin(diff))) : 1));
  const vCorner = Math.sqrt(MODELS[car.kind].mu * PURSUIT * G * R) * 1.15;
  if (throttle > 0 && sp > vCorner) throttle = sp > vCorner * 1.2 ? -1 : 0;
  if (!chasing && dT < 70) car.st = 0; // reached a search point: pick another
  // Officers can't do much from inside the car: once the suspect is in sight, close and on foot or slow,
  // the car stops and two officers get out to arrest (1 star) or fight (2+ stars) on foot.
  const out = c.peds.filter((p) => p.cop === car.id && p.state !== 'down');
  const pcar = playerCar(c);
  const suspectSlow = !pcar || Math.hypot(pcar.vx, pcar.vy) < 90;
  if (!car.deployed && chasing && see && d < 280 && suspectSlow && c.stars > 0 && c.status === 'play') {
    if (sp > 18) { drive(c, car, 0, -1, false, dt); return; } // brake to a stop first
    deployOfficers(c, car);
  }
  if (car.deployed && out.length) { car.vx *= Math.exp(-6 * dt); car.vy *= Math.exp(-6 * dt); car.idleT = 0; return; } // wait for them
  if (car.deployed && !out.length && (d > 200 || c.stars === 0)) car.deployed = false;
  if (car.reverseT > 0) {
    car.reverseT -= dt;
    drive(c, car, -Math.sign(diff), -1, false, dt);
  } else {
    const round = steerRound(c.world, car.x, car.y, car.a, MODELS[car.kind].w / 2, clamp(sp * 0.7, 70, 300));
    drive(c, car, clamp(diff * 2.4 * (1 - Math.abs(round)) + round * 1.3, -1, 1), throttle, Math.abs(diff) > 1.7 && sp > 200, dt, !roadAt(c.world, car.x, car.y, car.layer));
    if (throttle > 0 && sp < 25) { car.stuck += dt; if (car.stuck > 1.2) { car.reverseT = 0.9; car.stuck = 0; } } else car.stuck = 0;
  }
  // Target far and out of sight: back onto the streets to route there.
  if (dT > 1000 && !see && sp < 400 && snapToLane(c, car)) { car.repathT = 0; car.free = 0; car.routeLen = 0; }
}

/* ================================================================ pedestrians */

const SIDEWALK_OK = (e: Edge) => e.cls >= 2 && e.cls <= 6 && !e.bridge;

function pedPlace(c: City, p: Ped, out = pt) {
  const e = c.world.edges[p.e];
  // on the sidewalk: past the real kerb on this side (measured from the aerial photos), ~1.5 m in
  const sgn = p.side * p.dir, kerb = (sgn > 0 ? e.hl : e.hr) ?? e.w / 2;
  const off = (kerb + 15 + ((p.id * 7) % 6)) * sgn;
  return edgePoint(e, p.dir === 1 ? p.s : e.len - p.s, off, out);
}

/** On-foot route around buildings: A* on a 3 m grid (cells blocked by building footprints), x/y waypoints. */
const footCell = 30;
export function footRoute(c: City, x0: number, y0: number, x1: number, y1: number): number[] | null {
  const R = Math.min(1600, Math.hypot(x1 - x0, y1 - y0) + 300);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, n = Math.ceil((2 * R) / footCell);
  const ox = cx - R, oy = cy - R;
  const blocked = new Uint8Array(n * n); // 0 unknown, 1 free, 2 blocked
  const free = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= n || j >= n) return false;
    const k = j * n + i;
    if (!blocked[k]) blocked[k] = insideAnyBuilding(c.world, ox + (i + 0.5) * footCell, oy + (j + 0.5) * footCell) ? 2 : 1;
    return blocked[k] === 1;
  };
  const si = Math.floor((x0 - ox) / footCell), sj = Math.floor((y0 - oy) / footCell);
  const ti = Math.floor((x1 - ox) / footCell), tj = Math.floor((y1 - oy) / footCell);
  const g = new Float32Array(n * n).fill(Infinity), prev = new Int32Array(n * n).fill(-1);
  const open: [number, number][] = [[0, sj * n + si]];
  g[sj * n + si] = 0;
  let found = -1, iter = 0;
  while (open.length && iter++ < 6000) {
    let bi = 0; for (let q = 1; q < open.length; q++) if (open[q][0] < open[bi][0]) bi = q;
    const [, k] = open.splice(bi, 1)[0];
    const i = k % n, j = (k / n) | 0;
    if (Math.abs(i - ti) <= 1 && Math.abs(j - tj) <= 1) { found = k; break; }
    for (const [di, dj, w] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.41], [1, -1, 1.41], [-1, 1, 1.41], [-1, -1, 1.41]]) {
      const ii = i + di, jj = j + dj;
      if (!free(ii, jj)) continue;
      const kk = jj * n + ii, gv = g[k] + w;
      if (gv < g[kk]) { g[kk] = gv; prev[kk] = k; open.push([gv + Math.hypot(ti - ii, tj - jj), kk]); }
    }
  }
  if (found < 0) return null;
  const pts: number[] = [];
  for (let k = found; k >= 0; k = prev[k]) pts.unshift(ox + ((k % n) + 0.5) * footCell, oy + (((k / n) | 0) + 0.5) * footCell);
  return pts;
}

/** On the wrong side of a car from its door: which way to walk to get round its nearer end. */
function aroundCar(k: Car, p: { x: number; y: number }): number | null {
  const m = MODELS[k.kind], fx = Math.cos(k.a), fy = Math.sin(k.a), u = (p.x - k.x) * fx + (p.y - k.y) * fy, v = -(p.x - k.x) * fy + (p.y - k.y) * fx;
  const e = Math.sign(u || 1), U = e * (m.l / 2 + 11), past = Math.abs(u) > m.l / 2 + 8;
  const tu = U, tv = past ? -Math.sign(v || 1) * (m.w / 2 + 9) : Math.sign(v || 1) * (m.w / 2 + 9);
  return Math.atan2((tu - u) * fy + (tv - v) * fx, (tu - u) * fx - (tv - v) * fy);
}

/** Officer on foot: close in on the suspect with the gun out; head back to the car once they're gone. */
function stepCop(c: City, p: Ped, dt: number) {
  if (holding(c, p)) { p.anim += p.speed * dt * 0.16; return; } // arrest.ts has them
  if (c.t < (p.stun ?? 0)) { p.speed = 0; return; }
  const car = c.cars.find((k) => k.id === p.cop);
  const pl = playerPos(c);
  const d = Math.hypot(pl.x - p.x, pl.y - p.y);
  const pcar = playerCar(c);
  const fleeingInCar = !!pcar && Math.hypot(pcar.vx, pcar.vy) > 100 && d > 250;
  const back = !car || c.stars === 0 || d > 1400 || fleeingInCar || c.status !== 'play';
  if (back) {
    if (!car) { p.gone = true; return; }
    const door = doorPoint(car, 4), dx = door.x - p.x, dy = door.y - p.y, dd = Math.hypot(dx, dy);
    if (dd < 6) { p.gone = true; return; } // back in the car
    p.speed = dd > 120 ? 50 : 30; p.a = Math.atan2(dy, dx);
    p.x += (dx / dd) * p.speed * dt; p.y += (dy / dd) * p.speed * dt;
  } else if (goingIn(c, p) && (d < 60 || lineClear(c.world, p.x, p.y, pl.x, pl.y))) { // theirs to arrest: right up to you, or to your car's door
    const to = pcar ? doorOf(c, pcar) : pl, dx = to.x - p.x, dy = to.y - p.y, dd = Math.hypot(dx, dy);
    p.route = undefined; p.a = dd > 8 ? Math.atan2(dy, dx) : Math.atan2(pl.y - p.y, pl.x - p.x);
    p.speed = dd < (pcar ? 3 : 10) ? 0 : dd > 90 || (c.player.moving && !pcar) ? 62 : gaveUp(c.player) ? 26 : 40;
    const s = Math.min(p.speed * dt, dd), lx = pcar ? -(p.x - pcar.x) * Math.sin(pcar.a) + (p.y - pcar.y) * Math.cos(pcar.a) : 0;
    const round = pcar && dd > 12 && Math.sign(lx) !== Math.sign(-(to.x - pcar.x) * Math.sin(pcar.a) + (to.y - pcar.y) * Math.cos(pcar.a)) ? aroundCar(pcar, p) : null; // (round the nose or tail, not through it)
    if (round) p.a = round;
    p.x += (round === null ? dx / (dd || 1) : Math.cos(round)) * s; p.y += (round === null ? dy / (dd || 1) : Math.sin(round)) * s;
  } else if (c.player.nab && d < 200) { // someone else has them: watch, and keep out of the way
    p.a = Math.atan2(pl.y - p.y, pl.x - p.x); p.route = undefined;
    p.speed = d < 42 ? 30 : 0;
    const side = p.id % 2 ? 0.7 : -0.7;
    p.x -= Math.cos(p.a + side) * p.speed * dt; p.y -= Math.sin(p.a + side) * p.speed * dt;
} else {
    p.a = Math.atan2(pl.y - p.y, pl.x - p.x);
    // walls in the way: walk a route around the buildings instead of into them
    if (d > 60 && !lineClear(c.world, p.x, p.y, pl.x, pl.y)) {
      if (!p.route || (p.routeT ?? 0) < c.t - 4) { p.route = footRoute(c, p.x, p.y, pl.x, pl.y) ?? undefined; p.routeT = c.t; }
      const r = p.route;
      while (r && r.length > 2 && Math.hypot(r[0] - p.x, r[1] - p.y) < 20) r.splice(0, 2);
      if (r && r.length >= 2) {
        p.a = Math.atan2(r[1] - p.y, r[0] - p.x);
        p.speed = d > 200 ? 52 : 30;
        p.x += Math.cos(p.a) * p.speed * dt; p.y += Math.sin(p.a) * p.speed * dt;
        aroundTrunks(c.world, p, 5); resolveCircle(c.world, p, 5);
        p.anim += p.speed * dt * 0.16;
        return;
      }
    } else p.route = undefined;
    if (c.stars >= 2) {
      // armed response: hold a firing distance of ~13–24 m, back off if you rush them
      const back2 = d < 130;
      p.speed = d > 240 ? 52 : back2 ? 22 : 0;
      const dir = back2 ? -1 : 1;
      p.x += Math.cos(p.a) * p.speed * dir * dt; p.y += Math.sin(p.a) * p.speed * dir * dt;
    } else {
      p.speed = d > 200 ? 52 : d > 46 ? 26 : 0; // walk up and make the arrest
      p.x += Math.cos(p.a) * p.speed * dt; p.y += Math.sin(p.a) * p.speed * dt;
    }
  }
  aroundTrunks(c.world, p, 5); resolveCircle(c.world, p, 5);
  p.anim += p.speed * dt * 0.16;
}

/** Students wander between spots on campus, stopping to chat or check their phones. */
function stepStudent(c: City, p: Ped, dt: number) {
  const sc = c.world.schools[p.school!];
  if (!sc) { p.gone = true; return; }
  if (p.wx === undefined || Math.hypot((p.wx ?? 0) - p.x, (p.wy ?? 0) - p.y) < 12) {
    if (p.wx !== undefined && c.rand() < 0.45) { p.state = 'idle'; p.act = c.rand() < 0.4 ? 'phone' : 'none'; p.t = 3 + c.rand() * 10; p.wx = undefined; return; }
    for (let k = 0; k < 8; k++) {
      const a = c.rand() * Math.PI * 2, r = Math.sqrt(c.rand()) * sc.r * 0.75;
      const x = sc.x + Math.cos(a) * r, y = sc.y + Math.sin(a) * r;
      if (!insideAnyBuilding(c.world, x, y)) { p.wx = x; p.wy = y; break; }
    }
    if (p.wx === undefined) return;
  }
  const dx = p.wx - p.x, dy = (p.wy ?? 0) - p.y, d = Math.hypot(dx, dy) || 1;
  const want = Math.atan2(dy, dx);
  p.a = wrap(p.a + wrap(want - p.a) * Math.min(1, dt * 4));
  p.x += Math.cos(p.a) * p.speed * dt; p.y += Math.sin(p.a) * p.speed * dt;
  const bx = p.x, by = p.y;
  aroundTrunks(c.world, p, 5); resolveCircle(c.world, p, 5);
  if (Math.hypot(p.x - bx, p.y - by) > 0.5 && c.rand() < dt * 2) p.wx = undefined; // blocked by a building: pick somewhere else
  p.anim += p.speed * dt * 0.16;
  if (d < 1) p.wx = undefined;
}

function spawnStudent(c: City, si: number): Ped | null {
  const sc = c.world.schools[si];
  for (let k = 0; k < 8; k++) {
    const a = c.rand() * Math.PI * 2, r = Math.sqrt(c.rand()) * sc.r * 0.7;
    const x = sc.x + Math.cos(a) * r, y = sc.y + Math.sin(a) * r;
    if (insideAnyBuilding(c.world, x, y)) continue;
    const p: Ped = { id: c.nextId++, x, y, a: c.rand() * Math.PI * 2, e: 0, dir: 1, s: 0, side: 1, speed: 10 + c.rand() * 5,
      state: 'walk', t: 5, vx: 0, vy: 0, anim: c.rand() * 4, school: si };
    const roll = c.rand();
    if (roll < 0.3) { // a group hanging out
      const n = 2 + Math.floor(c.rand() * 3);
      for (let j = 0; j < n; j++) {
        const q: Ped = j === 0 ? p : { ...p, id: c.nextId++, speed: 10 + c.rand() * 5, anim: c.rand() * 4 };
        const ang = (j / n) * Math.PI * 2;
        q.x = x + Math.cos(ang) * 6; q.y = y + Math.sin(ang) * 6; q.a = ang + Math.PI;
        q.state = 'idle'; q.act = 'talk'; q.t = 15 + c.rand() * 40;
        if (j === 0 || !insideAnyBuilding(c.world, q.x, q.y)) c.peds.push(q);
      }
    } else {
      if (roll < 0.45) { p.state = 'idle'; p.act = 'phone'; p.t = 8 + c.rand() * 20; }
      c.peds.push(p);
    }
    return p;
  }
  return null;
}

/** Crowd smarts: don't overlap each other, step aside for the player, and jump clear of oncoming cars. */
function stepCrowd(c: City, dt: number) {
  const P = c.peds;
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    if (a.state === 'down' || a.clerk !== undefined) continue;
    for (let j = i + 1; j < P.length; j++) {
      const b = P[j];
      if (b.state === 'down' || b.clerk !== undefined) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      if (Math.abs(dx) > 7 || Math.abs(dy) > 7) continue;
      const d = Math.hypot(dx, dy);
      if (d >= 6 || d < 1e-3) continue;
      const push = (6 - d) * 0.5 * Math.min(1, dt * 10);
      a.x -= (dx / d) * push; a.y -= (dy / d) * push; b.x += (dx / d) * push; b.y += (dy / d) * push;
    }
    for (const { player: pl } of c.seats) {
      if (pl.car >= 0 || a.cop !== undefined) continue;
      const dx = a.x - pl.x, dy = a.y - pl.y, d = Math.hypot(dx, dy);
      if (d < 8 && d > 1e-3) { a.x += (dx / d) * (8 - d) * 0.6; a.y += (dy / d) * (8 - d) * 0.6; }
    }
    if (a.cop !== undefined || a.state === 'flee' || a.mission) continue;
    for (const k of c.cars) {
      const sp = Math.hypot(k.vx, k.vy);
      if (sp < 60) continue;
      const dx = a.x - k.x, dy = a.y - k.y;
      if (Math.abs(dx) > 90 || Math.abs(dy) > 90) continue;
      const fx = k.vx / sp, fy = k.vy / sp, along = dx * fx + dy * fy, lat = -dx * fy + dy * fx;
      if (along > 0 && along < sp * 0.9 && Math.abs(lat) < MODELS[k.kind].w / 2 + 6) {
        // dive out of the way, to whichever side is closer
        const side = lat >= 0 ? 1 : -1;
        a.state = 'flee'; a.t = 0.7; a.act = 'none'; a.vx = -fy * side; a.vy = fx * side; a.tx = undefined; a.move = { k: 'dive', t: c.t };
        break;
      }
    }
  }
}

function stepPed(c: City, p: Ped, dt: number) {
  if (p.clerk !== undefined) return; // shops.ts
  if (p.cop !== undefined && p.state !== 'down') { stepCop(c, p, dt); return; }
  p.t -= dt;
  if (p.state === 'down') {
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= Math.exp(-4 * dt); p.vy *= Math.exp(-4 * dt);
    return;
  }
  if (p.state === 'flee') {
    const run = 55;
    if (p.mission || p.tx !== undefined) { // keep running away from the danger (or from you, for a mission runner)
      const pp = p.mission ? playerPos(c) : { x: p.tx!, y: p.ty! }, dx = p.x - pp.x, dy = p.y - pp.y, d = Math.hypot(dx, dy) || 1;
      p.vx += (dx / d - p.vx) * Math.min(1, dt * 2); p.vy += (dy / d - p.vy) * Math.min(1, dt * 2);
      const n = Math.hypot(p.vx, p.vy) || 1; p.vx /= n; p.vy /= n;
    }
    p.x += p.vx * run * dt; p.y += p.vy * run * dt;
    aroundTrunks(c.world, p, 5); resolveCircle(c.world, p, 5);
    p.a = Math.atan2(p.vy, p.vx);
    p.anim += run * dt * 0.16;
    if (p.t <= 0 && p.school !== undefined) { p.state = 'walk'; p.tx = undefined; p.wx = undefined; return; }
    if (p.t <= 0) {
      p.tx = undefined;
      const r = roadAt(c.world, p.x, p.y, 0, 90);
      if (r && SIDEWALK_OK(r.edge)) {
        p.e = r.edge.id; p.dir = 1; p.s = r.s; p.side = r.side as 1 | -1;
        p.state = 'walk';
      } else p.t = 1;
    }
    return;
  }
  if (p.state === 'idle') {
    if (p.t <= 0) { p.state = 'walk'; p.act = 'none'; p.t = 6 + c.rand() * 20; }
    return;
  }
  if (p.school !== undefined) { stepStudent(c, p, dt); return; }
  const e = c.world.edges[p.e];
  p.s += p.speed * dt;
  if (p.s > e.len) {
    const node = p.dir === 1 ? e.b : e.a;
    // Smarter crossing: at a signal, wait for the walk light (traffic going your way is green).
    if (c.world.nodes[node].signal && signalState(c.world, node, p.a, c.t) !== 'g') {
      p.s = e.len; pedPlace(c, p); p.x += (pt.x - p.x) * Math.min(1, dt * 6); p.y += (pt.y - p.y) * Math.min(1, dt * 6);
      return;
    }
    const opts = c.world.nodes[node].edges.filter((ei) => ei !== p.e && SIDEWALK_OK(c.world.edges[ei]));
    if (!opts.length) { p.dir = p.dir === 1 ? -1 : 1; p.s = 0; p.side = (-p.side) as 1 | -1; }
    else {
      const ni = opts[Math.floor(c.rand() * opts.length)];
      const n = c.world.edges[ni];
      p.e = ni; p.dir = n.a === node ? 1 : -1; p.s = 0;
    }
  }
  if (p.t <= 0 && c.rand() < 0.3) {
    p.state = 'idle';
    const phone = c.rand() < 0.35;
    p.act = phone ? 'phone' : 'none';
    p.t = phone ? 8 + c.rand() * 14 : 1.5 + c.rand() * 4;
    return;
  }
  if (p.t <= 0) p.t = 6 + c.rand() * 20;
  pedPlace(c, p);
  const tx = Math.cos(pt.a), ty = Math.sin(pt.a), aside = sidestep(c.world, pt.x, pt.y, tx, ty, 6); // round a tree in the way
  pt.x -= ty * aside; pt.y += tx * aside;
  const k = Math.min(1, dt * 6);
  p.x += (pt.x - p.x) * k; p.y += (pt.y - p.y) * k;
  p.a = wrap(p.a + wrap((p.dir === 1 ? pt.a : pt.a + Math.PI) - p.a) * Math.min(1, dt * 6));
  p.anim += p.speed * dt * 0.16;
}

function scare(c: City, x: number, y: number, r: number) {
  for (const p of c.peds) {
    if (p.state === 'down' || p.state === 'flee' || p.cop !== undefined || p.mission || p.clerk !== undefined) continue;
    const dx = p.x - x, dy = p.y - y;
    const d = Math.hypot(dx, dy);
    if (d > r) continue;
    // Not everyone runs: some freeze and cower, some pull out a phone and film. Too close and they bolt.
    const brave = ((p.id * 2654435761) >>> 0) % 100;
    const reacting = p.act === 'cower' || p.act === 'film';
    if (d > r * 0.3 && (reacting || brave < 35)) {
      if (!reacting) { p.state = 'idle'; p.act = brave < 18 ? 'cower' : 'film'; }
      p.t = 5 + c.rand() * 5;
      if (p.act === 'film') p.a = Math.atan2(-dy, -dx); else p.a = Math.atan2(dy, dx);
      continue;
    }
    p.act = 'none';
    p.state = 'flee'; p.tx = x; p.ty = y;
    p.t = 1.2 + c.rand() * 1.5;
    p.vx = dx / (d || 1);
    p.vy = dy / (d || 1);
  }
}

/* ================================================================ population */

function randomEdgeNear(c: City, x: number, y: number, minR: number, maxR: number, ok: (e: Edge) => boolean, layer = -1) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const ang = c.rand() * Math.PI * 2, rad = minR + c.rand() * (maxR - minR);
    const r = roadAt(c.world, x + Math.cos(ang) * rad, y + Math.sin(ang) * rad, layer, 30);
    if (r && ok(r.edge)) return { e: r.edge, s: r.s };
  }
  return null;
}

/** How far it is by road to where the suspect was last seen, setting out from `s` along `e` in direction `dir`. */
function roadsTo(c: City, e: Edge, s: number, dir: 1 | -1) {
  const w = c.world, path = route(w, dir === 1 ? e.b : e.a, nearestNode(w, c.lkp.x, c.lkp.y), 2500);
  if (!path) return Infinity;
  let len = dir === 1 ? e.len - s : s;
  for (let i = 1; i < path.length; i++) { const a = w.nodes[path[i - 1]], b = w.nodes[path[i]]; len += Math.hypot(a.x - b.x, a.y - b.y); }
  return len;
}

function spawnTraffic(c: City, x: number, y: number, minR: number, maxR: number, driver: 'ai' | 'police'): Car | null {
  const ACCEPT = [1, 1, 0.95, 0.9, 0.75, 0.4, 0.05, 0.6];
  const got = randomEdgeNear(c, x, y, minR, maxR, (e) => c.rand() < ACCEPT[e.cls]);
  if (!got) return null;
  const { e } = got;
  let dir: 1 | -1 = c.rand() < 0.5 ? 1 : -1;
  // a patrol car answering a call sets out the way that gets it there soonest (facing away, on a looping street, it drove off for a minute)
  if (driver === 'police' && c.stars > 0 && roadsTo(c, e, got.s, dir === 1 ? -1 : 1) < roadsTo(c, e, got.s, dir)) dir = dir === 1 ? -1 : 1;
  if (!canDrive(e, dir)) dir = dir === 1 ? -1 : 1;
  if (!canDrive(e, dir)) return null;
  const s = dir === 1 ? got.s : e.len - got.s;
  const lanes = dir === 1 ? e.lf : e.lb;
  const lane = Math.floor(c.rand() * lanes);
  edgePoint(e, dir === 1 ? s : e.len - s, laneOff(c.world, e, dir, lane), pt);
  if (c.cars.some((k) => Math.hypot(k.x - pt.x, k.y - pt.y) < 70)) return null;
  const kind: CarKind = driver === 'police' ? 'police' : c.rand() < 0.06 ? 'taxi' : TRAFFIC_KINDS[Math.floor(c.rand() * TRAFFIC_KINDS.length)];
  const car = spawnCar(c, kind, driver === 'police' ? '#f4f5f7' : kind === 'taxi' ? '#f2c230' : PAINT[Math.floor(c.rand() * PAINT.length)], pt.x, pt.y, dir === 1 ? pt.a : wrap(pt.a + Math.PI), driver);
  car.e = e.id; car.dir = dir; car.s = s; car.lane = lane; car.layer = e.bridge ? 1 : 0;
  car.speed = CLASS_SPEED[e.cls] * 0.7;
  return car;
}

function spawnParked(c: City, x: number, y: number, minR: number, maxR: number) {
  const got = randomEdgeNear(c, x, y, minR, maxR, (e) => e.cls === 5, 0);
  if (!got) return;
  const side = c.rand() < 0.5 ? 1 : -1;
  edgePoint(got.e, got.s, side * (got.e.w / 2 - 11), pt);
  if (c.cars.some((k) => Math.hypot(k.x - pt.x, k.y - pt.y) < 60) || insideAnyBuilding(c.world, pt.x, pt.y)) return;
  const kind = TRAFFIC_KINDS[Math.floor(c.rand() * TRAFFIC_KINDS.length)];
  if (atGarageDoor(c.world, pt.x, pt.y) || blocksLane(c.world, pt.x, pt.y, pt.a, kind)) return;
  spawnCar(c, kind, PAINT[Math.floor(c.rand() * PAINT.length)], pt.x, pt.y, (side === 1) !== c.world.left ? pt.a : wrap(pt.a + Math.PI), 'none');
}

function spawnPed(c: City, x: number, y: number, minR: number, maxR: number): Ped | null {
  const got = randomEdgeNear(c, x, y, minR, maxR, (e) => SIDEWALK_OK(e) && (e.cls <= 4 || c.rand() < 0.6), 0);
  if (!got) return null;
  const p: Ped = {
    id: c.nextId++, x: 0, y: 0, a: 0, e: got.e.id, dir: c.rand() < 0.5 ? 1 : -1, s: 0, side: c.rand() < 0.5 ? 1 : -1,
    speed: 11 + c.rand() * 4, state: 'walk', t: 5 + c.rand() * 20, vx: 0, vy: 0, anim: c.rand() * 4,
  };
  p.s = p.dir === 1 ? got.s : got.e.len - got.s;
  pedPlace(c, p);
  p.x = pt.x; p.y = pt.y; p.a = p.dir === 1 ? pt.a : pt.a + Math.PI;
  if (insideAnyBuilding(c.world, p.x, p.y)) return null;
  c.peds.push(p);
  // Ambient scenarios: people stopped on their phone, and small groups chatting.
  const roll = c.rand();
  if (roll < 0.12) { p.state = 'idle'; p.act = 'phone'; p.t = 12 + c.rand() * 30; }
  else if (roll < 0.24) {
    const n = 2 + (c.rand() < 0.35 ? 1 : 0);
    const cx = p.x, cy = p.y;
    for (let k = 0; k < n; k++) {
      const q: Ped = k === 0 ? p : { ...p, id: c.nextId++, speed: 11 + c.rand() * 4, anim: c.rand() * 4 };
      // Spread along the sidewalk (never out into the lane) and turn to face the middle.
      const tx = Math.cos(p.a), ty = Math.sin(p.a), along = (k - (n - 1) / 2) * 6, side = k % 2 ? 1.5 : -1.5;
      q.x = cx + tx * along - ty * side; q.y = cy + ty * along + tx * side;
      q.a = Math.atan2(cy - q.y, cx - q.x);
      q.state = 'idle'; q.act = 'talk'; q.t = 20 + c.rand() * 40;
      if (k > 0) { if (insideAnyBuilding(c.world, q.x, q.y)) continue; c.peds.push(q); }
    }
  }
  return p;
}

/* ---------------------------------------------------------------- parking lots (from the 2D map) */
interface LotInfo { id: number; cx: number; cy: number; r: number; pts: number[]; stalls?: [number, number, number][]; /** The ones with a car in them. */ free?: number[] }
const lotInfo = new WeakMap<World, LotInfo[]>();
const lotState = new WeakMap<City, { cars: Map<number, number[]>; t: number }>();
const LOT_KINDS: [CarKind, number][] = [['sedan', 0.3], ['suv', 0.3], ['pickup', 0.15], ['hatch', 0.1], ['van', 0.1], ['sports', 0.05]];

/** 0…1 hash of two integers with 32-bit maths (OSM ids are too big for float multiplication). */
function hash32(a: number, b: number) {
  let h = Math.imul((a % 2147483647) | 0, 0x9e3779b1) ^ Math.imul((b + 1) | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d); h = Math.imul(h ^ (h >>> 15), 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function inPolyFlat(pts: number[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Stall rows along the lot's main direction: two rows of 5.5 m stalls, then a 7 m aisle, stalls 2.7 m apart. */
export function lotStalls(L: LotInfo): [number, number, number][] {
  const p = L.pts, n = p.length / 2;
  // rows run parallel to the lot's dominant boundary direction (length-weighted edge angles, mod 90°)
  const bins = new Float64Array(45);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, dx = p[j * 2] - p[i * 2], dy = p[j * 2 + 1] - p[i * 2 + 1], len = Math.hypot(dx, dy);
    let ang = Math.atan2(dy, dx) % (Math.PI / 2); if (ang < 0) ang += Math.PI / 2;
    bins[Math.min(44, Math.floor((ang / (Math.PI / 2)) * 45))] += len;
  }
  let best = 0; for (let k = 1; k < 45; k++) if (bins[k] > bins[best]) best = k;
  let th = ((best + 0.5) / 45) * (Math.PI / 2);
  // run the rows along the longer extent
  const ext = (t: number) => { let a0 = Infinity, a1 = -Infinity; for (let i = 0; i < n; i++) { const u = (p[i * 2] - L.cx) * Math.cos(t) + (p[i * 2 + 1] - L.cy) * Math.sin(t); a0 = Math.min(a0, u); a1 = Math.max(a1, u); } return a1 - a0; };
  if (ext(th + Math.PI / 2) > ext(th)) th += Math.PI / 2;
  const ux = Math.cos(th), uy = Math.sin(th);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = p[i * 2] - L.cx, dy = p[i * 2 + 1] - L.cy, u = dx * ux + dy * uy, v = -dx * uy + dy * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const out: [number, number, number][] = [];
  for (let v = v0 + 30, row = 0; v < v1 - 25; row++) {
    const facing = row % 2 === 0 ? 1 : -1; // pairs of rows nose to nose
    for (let u = u0 + 18; u < u1 - 18; u += 27) {
      const x = L.cx + u * ux - v * uy, y = L.cy + u * uy + v * ux;
      const ok = [[0, 0], [10, 22], [-10, 22], [10, -22], [-10, -22]].every(([a, b]) => inPolyFlat(p, x + a * ux - b * uy, y + a * uy + b * ux));
      if (ok) out.push([x, y, th + (facing > 0 ? Math.PI / 2 : -Math.PI / 2)]);
    }
    v += row % 2 === 0 ? 55 : 55 + 70;
  }
  return out;
}

/** Replace a lot's guessed stall grid with stalls read from the painted lines (renderer: lotscan.ts). */
export function setLotLayout(c: City, id: number, stalls: [number, number, number][]) {
  const info = lotInfo.get(c.world), L = info?.find((q) => q.id === id);
  if (!L) return;
  L.stalls = stalls; L.free = undefined;
  const st = lotState.get(c);
  if (st?.cars.has(id)) {
    for (const k of c.cars) if (k.lot === id && k.driver === 'none') k.gone = true;
    st.cars.delete(id); st.t = 0; // refilled on the next tick with the real stalls
  }
}

/** Fill real parking lots near the player with our own parked cars (the scan's cars were flattened). */
function stepLots(c: City, dt: number) {
  let st = lotState.get(c);
  if (!st) lotState.set(c, (st = { cars: new Map(), t: 0 }));
  st.t -= dt;
  if (st.t > 0) return;
  st.t = 1;
  const lotCars = st.cars;
  const w = c.world;
  let info = lotInfo.get(w);
  if (!info || info.length !== w.lots.length) {
    info = w.lots.map((l) => {
      let cx = 0, cy = 0; const n = l.pts.length / 2;
      for (let i = 0; i < n; i++) { cx += l.pts[i * 2]; cy += l.pts[i * 2 + 1]; }
      cx /= n; cy /= n;
      let r = 0; for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(l.pts[i * 2] - cx, l.pts[i * 2 + 1] - cy));
      return { id: l.id, cx, cy, r, pts: l.pts };
    });
    lotInfo.set(w, info);
  }
  const pl = playerPos(c), R = 2200, CAP = 80;
  // drop lots that fell out of range (cars someone drove off are left alone)
  for (const [id, ids] of lotCars) {
    const L = info.find((q) => q.id === id);
    if (L && Math.hypot(L.cx - pl.x, L.cy - pl.y) < R + L.r + 600) continue;
    for (const k of c.cars) if (k.lot === id && k.driver === 'none') k.gone = true;
    lotCars.delete(id); void ids;
  }
  // Allocate the car budget to lots nearest-first; keep lots that still get a share, fill the new ones.
  const dist = (L: LotInfo) => Math.hypot(L.cx - pl.x, L.cy - pl.y);
  const occupied = (L: LotInfo) => {
    L.stalls ??= c.world.lotStalls.get(L.id) ?? lotStalls(L); // the detailed map's stalls, else a guess from the outline
    L.free ??= L.stalls.map((_, si) => si).filter((si) => hash32(L.id, si) <= 0.55 && !blocksLane(w, ...L.stalls![si], 'pickup')); // ~55 % full
    return L.free;
  };
  const want = new Map<number, number>();
  let budget = CAP;
  for (const L of info.filter((q) => dist(q) < R + q.r).sort((a, b) => dist(a) - dist(b))) {
    if (budget <= 0) break;
    const n = Math.min(budget, occupied(L).length);
    if (n > 0) { want.set(L.id, n); budget -= n; }
  }
  for (const id of [...lotCars.keys()]) {
    if (want.has(id)) continue;
    for (const k of c.cars) if (k.lot === id && k.driver === 'none') k.gone = true;
    lotCars.delete(id);
  }
  for (const [id, n] of want) {
    if (lotCars.has(id)) continue;
    const L = info.find((q) => q.id === id)!;
    // nearest occupied stalls first, so a capped big lot fills the part you can see
    const order = [...occupied(L)].sort((a, b) => Math.hypot(L.stalls![a][0] - pl.x, L.stalls![a][1] - pl.y) - Math.hypot(L.stalls![b][0] - pl.x, L.stalls![b][1] - pl.y)).slice(0, n);
    const ids: number[] = [];
    for (const si of order) {
      const [x, y, a] = L.stalls![si];
      let pick = hash32(L.id, si + 7777), kind: CarKind = 'sedan';
      for (const [k, wgt] of LOT_KINDS) { if (pick < wgt) { kind = k; break; } pick -= wgt; }
      const car = spawnCar(c, kind, PAINT[Math.floor(hash32(L.id, si + 99991) * PAINT.length)], x, y, a, 'none');
      car.lot = L.id; ids.push(car.id);
    }
    lotCars.set(id, ids);
  }
}

/** Cars parked on driveways and at the kerb, where the lidar (2018) or the street photos saw them, while you're near. */
const kerbState = new WeakMap<City, { cars: Map<string, number>; t: number }>();
function stepKerb(c: City, dt: number) {
  let st = kerbState.get(c);
  if (!st) kerbState.set(c, (st = { cars: new Map(), t: 0 }));
  st.t -= dt;
  if (st.t > 0) return;
  st.t = 1;
  const pl = playerPos(c), R = 2000;
  const put = (group: string | number, si: number, list: (number | string)[][]) => {
    (list as [number, number, number, (number | string)?][]).forEach(([x, y, a, what], i) => {
      const truck = typeof what !== 'string' && what, colour = typeof what === 'string' ? what : null;
      const key = group + ':' + i, d = Math.hypot(x - pl.x, y - pl.y), id = st!.cars.get(key);
      if (id !== undefined) {
        if (d < R + 900) return;
        const car = c.cars.find((k) => k.id === id);
        if (car) { if (car.driver === 'none') car.gone = true; else car.lot = undefined; } // taken: an ordinary car now
        st!.cars.delete(key);
        return;
      }
      if (d > R || atGarageDoor(c.world, x, y) || blocksLane(c.world, x, y, a, truck ? 'pickup' : 'sedan')) return; // (not across a garage that opens, nor out in the road)
      let pick = hash32(i, si + 5151), kind: CarKind = truck ? 'pickup' : 'sedan';
      if (!truck) for (const [k, wgt] of LOT_KINDS) { if (pick < wgt) { kind = k; break; } pick -= wgt; }
      const car = spawnCar(c, kind, colour ?? PAINT[Math.floor(hash32(i, si + 4242) * PAINT.length)], x, y, a + (hash32(i, 77) < 0.5 ? Math.PI : 0), 'none');
      car.lot = -1 - si; // kept like a lot's car (never counted as a random kerb car)
      st!.cars.set(key, car.id);
    });
  };
  c.world.surveys.forEach((S, si) => { if (S.detail?.cars) put(si, si, S.detail.cars); });
  let n = 900;
  for (const [name, list] of c.world.spotCars ?? []) put(name, n++, list); // rebuilt blocks: as in the street photos
}

function populate(c: City, dt: number) {
  const pl = c.seats.length > 1 ? seatPos(c, Math.floor(c.t / DT) % c.seats.length) : playerPos(c); // split-screen: round everyone in turn
  const R = c.viewR;
  const far = R + 900;
  const all = c.seats.map((_, i) => seatPos(c, i));
  const near = (x: number, y: number) => all.some((q) => Math.hypot(x - q.x, y - q.y) < far);
  c.cars = c.cars.filter((k) => k.driver === 'player' || (!k.gone && (k.kept || k.lot !== undefined || k.garage !== undefined || near(k.x, k.y))));
  c.peds = c.peds.filter((p) => !p.gone && (p.mission || p.clerk !== undefined || ((p.state === 'down' ? p.t > -30 : true) && near(p.x, p.y))));
  const kept = c.cars.filter((k) => k.kept && k.driver !== 'player' && k.garage === undefined);
  if (kept.length > 4) kept[0].kept = false;
  const fresh = c.freshT > 0;
  if (fresh) c.freshT -= dt;
  const ai = c.cars.filter((k) => k.driver === 'ai').length;
  const parked = c.cars.filter((k) => k.driver === 'none' && k.lot === undefined && k.garage === undefined).length;
  stepLots(c, dt);
  stepKerb(c, dt);
  const tries = fresh ? 30 : 2;
  for (let i = 0; i < tries && ai + i < 28; i++) spawnTraffic(c, pl.x, pl.y, fresh ? 120 : R * 0.8, R + 500, 'ai');
  for (let i = 0; i < tries && parked + i < 14; i++) spawnParked(c, pl.x, pl.y, fresh ? 80 : R * 0.8, R + 500);
  for (let i = 0; i < tries && c.peds.length + i < 70; i++) spawnPed(c, pl.x, pl.y, fresh ? 60 : R * 0.7, R + 300);
  // Schools: busy campuses in school hours, a few people around otherwise.
  const hour = c.clock % 24, open = hour > 7.3 && hour < 15.8;
  c.world.schools.forEach((sc, si) => {
    const d = Math.hypot(sc.x - pl.x, sc.y - pl.y);
    if (d > R + sc.r) { for (const p of c.peds) if (p.school === si && !near(p.x, p.y)) p.gone = true; return; }
    const want = Math.round((open ? 32 : 8) * Math.min(1.3, 0.5 + sc.r / 2500));
    let have = 0;
    for (const p of c.peds) if (p.school === si) have++;
    for (let k = 0; k < (fresh ? 12 : 2) && have < want; k++) { if (spawnStudent(c, si)) have = c.peds.filter((p) => p.school === si).length; }
  });
}

/* ================================================================ player, guns, crime */

const lastHit = new WeakMap<Car, number>();

/** Dead engines burn, then explode: hurting, knocking down and igniting what's nearby. */
function stepWrecks(c: City, dt: number) {
  for (const k of c.cars) {
    if (k.health > 0 || k.burnt || k.wet) continue;
    k.burnT = (k.burnT ?? 0) + dt;
    if (k.burnT < BURN_TIME) continue;
    k.burnt = true;
    if (k.driver !== 'player') { k.driver = 'none'; k.e = -1; }
    c.blasts.push({ x: k.x, y: k.y, t: c.t });
    if (c.blasts.length > 10) c.blasts.shift();
    c.crashes.push({ x: k.x, y: k.y, power: 1 });
    scare(c, k.x, k.y, 500);
    for (const o of c.cars) {
      if (o === k) continue;
      const d = Math.hypot(o.x - k.x, o.y - k.y);
      if (d > 130) continue;
      const f = 1 - d / 130;
      damage(c, o, (70 * f) / MODELS[o.kind].tough); struck(c, o, 'blast', k.x, k.y, o.x, o.y, 3.5 * f);
      o.vx += ((o.x - k.x) / (d || 1)) * 160 * f; o.vy += ((o.y - k.y) / (d || 1)) * 160 * f;
      if (o.driver === 'ai' && o.e >= 0) o.free = 2.5;
    }
    for (const p of c.peds) {
      const d = Math.hypot(p.x - k.x, p.y - k.y);
      if (d > 140 || p.state === 'down') continue;
      p.state = 'down'; p.t = 20; p.act = 'none';
      const f = 1 - d / 140;
      p.vx = ((p.x - k.x) / (d || 1)) * 170 * f; p.vy = ((p.y - k.y) / (d || 1)) * 170 * f;
    }
    c.seats.forEach((_, i) => asSeat(c, i, () => {
      const pp = playerPos(c), d = Math.hypot(pp.x - k.x, pp.y - k.y);
      if (d < 120) hurtPlayer(c, 85 * (1 - d / 120));
      if (c.player.car === k.id) { k.driver = 'none'; c.player.car = -1; c.player.x = k.x + 20; c.player.y = k.y; }
    }));
  }
  for (const b of c.debris) {
    if (b.z <= 0 && Math.abs(b.vx) + Math.abs(b.vy) < 1) continue;
    b.t += dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.vz -= 98 * dt; b.a += b.spin * dt;
    if (b.z <= 0) { b.z = 0; b.vz = Math.abs(b.vz) > 20 ? -b.vz * 0.3 : 0; b.vx *= 0.7; b.vy *= 0.7; b.spin *= 0.6; }
  }
}

export function hurtPlayer(c: City, amount: number) {
  const pl = c.player;
  const soak = Math.min(pl.armor, amount * 0.7);
  pl.armor -= soak;
  pl.health -= amount - soak;
  c.hurtT = 0.35;
}

function shoot(c: City, x: number, y: number, a: number, range: number) {
  const fx = Math.cos(a), fy = Math.sin(a);
  let best = range, hitPed: Ped | null = null, hitCar: Car | null = null;
  for (let d = 10; d < range; d += 8) {
    if (insideAnyBuilding(c.world, x + fx * d, y + fy * d)) { best = d; break; }
  }
  if (c.player.shop === undefined) best = trunkAhead(c.world, x, y, fx, fy, best);
  for (const p of c.peds) {
    if (p.state === 'down' || p.clerk !== undefined) continue;
    const rx = p.x - x, ry = p.y - y, along = rx * fx + ry * fy;
    if (along < 0 || along > best) continue;
    if (Math.abs(-rx * fy + ry * fx) < 7) { best = along; hitPed = p; hitCar = null; }
  }
  for (const k of c.cars) {
    if (k.driver === 'player') continue;
    const rx = k.x - x, ry = k.y - y, along = rx * fx + ry * fy;
    if (along < 0 || along > best) continue;
    if (Math.abs(-rx * fy + ry * fx) < MODELS[k.kind].w / 2 + 6) { best = along - MODELS[k.kind].w / 2; hitCar = k; hitPed = null; }
  }
  c.shots.push({ x1: x + fx * 10, y1: y + fy * 10, x2: x + fx * best, y2: y + fy * best, t: c.t, cop: false });
  return { ped: hitPed, car: hitCar, x: x + fx * best, y: y + fy * best };
}

/** Shoot the gun in hand toward `aim` (sim angle); `steady`: aiming, so a tighter spread. */
function playerFire(c: City, aim: number, steady: boolean) {
  const pl = c.player, g = GUN[c.gun];
  c.fireT = g.every;
  c.aimT = 1.2;
  takeRound(c);
  pl.a = aim;
  const copNear = c.cars.some((k) => k.driver === 'police' && Math.hypot(k.x - pl.x, k.y - pl.y) < 700);
  const downed = new Set<Ped>(), dented = new Set<Car>();
  for (let n = 0; n < g.pellets; n++) {
    const a = aim + (c.rand() * 2 - 1) * g.spread * (steady ? 1 : 1.8);
    const h = shoot(c, pl.x, pl.y, a, g.range);
    const shot = c.shots[c.shots.length - 1]; shot.gun = c.gun; shot.quiet = n > 0;
    if (h.ped && !downed.has(h.ped)) {
      const p = h.ped;
      downed.add(p);
      p.state = 'down'; p.t = 20;
      p.vx = Math.cos(a) * 40; p.vy = Math.sin(a) * 40;
      if (p.cop !== undefined) crime(c, 2, 'Shot a police officer'); else witness(c, pl.x, pl.y, 1, 'Shot someone', 2);
    } else if (h.car) {
      damage(c, h.car, g.carDmg / MODELS[h.car.kind].tough); struck(c, h.car, 'shot', pl.x, pl.y, pl.x + Math.cos(a), pl.y + Math.sin(a), 0.5);
      if (dented.has(h.car)) continue;
      dented.add(h.car);
      if (h.car.driver === 'police') crime(c, 2, 'Shooting at police');
      else if (h.car.driver === 'ai' && h.car.health <= 0) { h.car.driver = 'none'; h.car.e = -1; witness(c, pl.x, pl.y, 1, 'Wrecked a car'); }
      else if (copNear) crime(c, 1, 'Gunfire');
    } else if (n === 0 && copNear && c.stars === 0) crime(c, 1, 'Gunfire');
  }
  scare(c, pl.x, pl.y, 380);
  if (c.ammo[c.gun] <= 0) emptyGun(c);
  else if (inMag(c) <= 0) reload(c);
}

/**
 * Who a controller's aim locks on to (`yaw`: where the camera faces): the nearest person in sight within ~30° of it
 * and 70 m. Indoors, the clerk of the shop you're in. Null: nobody there.
 */
export function lockTarget(c: City, yaw: number): number | null {
  const pl = c.player;
  let best: Ped | null = null, bs = Infinity;
  for (const p of c.peds) {
    if (p.state === 'down' || p.clerk !== pl.shop) continue; // (outside: never a clerk; inside: only this shop's)
    const dx = p.x - pl.x, dy = p.y - pl.y, d = Math.hypot(dx, dy);
    if (d > 700 || d < 4) continue;
    const da = Math.abs(wrap(Math.atan2(dy, dx) - yaw));
    if (da > 0.55) continue;
    const sc = d * (1 + 3 * da);
    if (sc < bs && (pl.shop !== undefined || lineClear(c.world, pl.x, pl.y, p.x, p.y))) { best = p; bs = sc; }
  }
  return best ? best.id : null;
}

/** The player's body does this now (seen, not waited for). */
export function act(c: City, k: MoveKind, hold = 0) { c.player.move = { k, t: c.t }; if (hold) c.player.hold = Math.max(c.player.hold ?? 0, hold); }

/** Rounds left in the magazine of the gun in hand. */
export function inMag(c: City): number { return Math.max(0, Math.min(GUN[c.gun].mag - (c.player.used?.[c.gun] ?? 0), c.ammo[c.gun])); }
/** Start changing the magazine, unless it's full or there's nothing to fill it with. */
export function reload(c: City): boolean {
  const g = GUN[c.gun], left = inMag(c), pl = c.player;
  if (!g.mag || pl.reload || left >= Math.min(g.mag, c.ammo[c.gun])) return false;
  pl.reload = { gun: c.gun, t: 0, dur: g.reload };
  return true;
}
/** One round (or shell) leaves the magazine. */
export function takeRound(c: City) {
  c.ammo[c.gun]--; c.player.shotT = c.t;
  const used = (c.player.used ??= {}); used[c.gun] = (used[c.gun] ?? 0) + 1;
}

/** Out of rounds: on to the next weapon that has some (fists at worst). */
function emptyGun(c: City) {
  const was = GUN[c.gun].name, n = nextGun(c.gun, c.ammo);
  c.gun = n === 'fists' ? nextGun('fists', c.ammo) : n; // (another gun before fists)
  toast(c, `Out of rounds for the ${was.toLowerCase()} — find a yellow ammo box`);
}

/** A punch at whoever is in front within arm's reach. */
function punch(c: City, aim: number) {
  const pl = c.player, fx = Math.cos(aim), fy = Math.sin(aim);
  c.fireT = GUN.fists.every; pl.a = aim; pl.punchT = c.t;
  act(c, pl.move?.k === 'jab' && c.t - pl.move.t < 1.2 ? 'cross' : 'jab'); // left, right, left…
  let best: Ped | null = null, bd: number = GUN.fists.range;
  for (const p of c.peds) {
    if (p.state === 'down' || p.clerk !== undefined) continue;
    const dx = p.x - pl.x, dy = p.y - pl.y, d = Math.hypot(dx, dy);
    if (d < bd && dx * fx + dy * fy > d * 0.5) { best = p; bd = d; }
  }
  if (!best) return;
  best.state = 'down'; best.t = 8; best.vx = fx * 25; best.vy = fy * 25;
  if (best.cop !== undefined) crime(c, 1, 'Assaulted a police officer'); else witness(c, pl.x, pl.y, 1, 'Assault');
}

export function playerCar(c: City): Car | null {
  return c.player.car >= 0 ? c.cars.find((k) => k.id === c.player.car) ?? null : null;
}
export function playerPos(c: City): { x: number; y: number } {
  const car = playerCar(c);
  if (car) return { x: car.x, y: car.y };
  const s = c.player.shop !== undefined ? c.shops.find((q) => q.id === c.player.shop) : null;
  return s ? outside(s) : { x: c.player.x, y: c.player.y }; // inside a shop: as far as the street knows, at its door
}
function playerVel(c: City): { x: number; y: number } {
  const car = playerCar(c);
  return car ? { x: car.vx, y: car.vy } : { x: 0, y: 0 };
}
export function streetName(c: City): string {
  const p = playerPos(c);
  const r = roadAt(c.world, p.x, p.y, playerCar(c)?.layer ?? c.player.layer, 30);
  return r ? c.world.names[r.edge.name] || '' : '';
}

export function toast(c: City, text: string) {
  c.toasts.push({ text, t: c.t });
  if (c.toasts.length > 4) c.toasts.shift();
}

/**
 * A crime only counts if someone saw it. A cop in sight reports it at once (at `copSev`);
 * otherwise a bystander who saw it calls 911 a few seconds later — unless they're stopped first.
 */
export function witness(c: City, x: number, y: number, sev: number, why: string, copSev = sev) {
  for (const k of c.cars) {
    if (k.driver !== 'police' || k.gone) continue;
    const d = Math.hypot(k.x - x, k.y - y);
    if (d < 650 && (d < 120 || lineClear(c.world, k.x, k.y, x, y))) { crime(c, copSev, why); return; }
  }
  let best: Ped | null = null, bd = 330;
  for (const p of c.peds) {
    if (p.state === 'down' || p.clerk !== undefined) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bd && (d < 60 || lineClear(c.world, p.x, p.y, x, y))) { best = p; bd = d; }
  }
  if (!best) return;
  if (!c.calls.length) toast(c, 'A witness is calling 911…');
  c.calls.push({ t: c.t + 3 + c.rand() * 3, sev, why, x, y, w: best.id });
}

export function crime(c: City, add: number, why?: string) {
  if (c.crimeT > 0 && add < 2) return;
  c.crimeT = 2.5;
  const before = c.stars;
  c.stars = Math.min(5, Math.max(c.stars, 0) + add);
  c.coolT = 0;
  const pp = playerPos(c);
  c.lkp = { x: pp.x, y: pp.y }; c.seenT = 0; noticed(c);
  if (c.stars > before && why) toast(c, why);
}

/** Get out of your car, or start getting into the nearest one. False: no car in reach. */
function enterOrExit(c: City): boolean {
  const pl = c.player;
  const car = playerCar(c);
  if (car) {
    if (Math.hypot(car.vx, car.vy) > 70) return true;
    const m = MODELS[car.kind];
    const fx = Math.cos(car.a), fy = Math.sin(car.a);
    for (const side of [-1, 1]) {
      const p = { x: car.x + fy * side * (m.w / 2 + 11), y: car.y - fx * side * (m.w / 2 + 11) };
      const before = { ...p };
      resolveCircle(c.world, p, 6);
      if (Math.hypot(p.x - before.x, p.y - before.y) < 2 || side === 1) { pl.x = p.x; pl.y = p.y; pl.a = car.a; break; }
    }
    pl.layer = car.layer;
    car.driver = 'none';
    car.kept = true;
    pl.car = -1;
    pl.lastCar = car.id; pl.exitT = 0.6;
    const door = doorPoint(car, 9);
    const dd = { ...door };
    resolveCircle(c.world, dd, 6);
    if (Math.hypot(dd.x - door.x, dd.y - door.y) < 2) { pl.x = door.x; pl.y = door.y; pl.a = car.a + Math.PI / 2; }
    keepParked(c, car);
    return true;
  }
  let best: Car | null = null;
  let bd = Infinity;
  for (const k of c.cars) {
    const d = Math.hypot(k.x - pl.x, k.y - pl.y);
    if (!k.wet && d < MODELS[k.kind].l / 2 + 20 && d < bd && canReach(c, k)) { best = k; bd = d; }
  }
  if (!best) return false;
  if (pl.board) { pl.board = null; return true; } // pressing it again cancels
  pl.board = { car: best.id, t: 0, phase: 0, right: -(pl.x - best.x) * Math.sin(best.a) + (pl.y - best.y) * Math.cos(best.a) > 0 }; // in at the side you're on (and over to the wheel)
  return true;
}

/** Driver's door (left side) of a car, or the passenger's, a little out from the body. */
export function doorPoint(car: Car, out = 7, right = false) {
  const m = MODELS[car.kind], fx = Math.cos(car.a), fy = Math.sin(car.a), o = (m.w / 2 + out) * (right ? -1 : 1);
  return { x: car.x + fx * m.l * 0.08 + fy * o, y: car.y + fy * m.l * 0.08 - fx * o };
}

function stepBoarding(c: City, dt: number) {
  const pl = c.player, b = pl.board!;
  const best = c.cars.find((k) => k.id === b.car);
  if (!best || best.driver === 'player' || best.burnt) { pl.board = null; return; }
  b.t += dt;
  if (best.driver !== 'none') { best.speed = 0; best.vx *= Math.exp(-8 * dt); best.vy *= Math.exp(-8 * dt); }
  const door = doorPoint(best, 7, b.right);
  if (b.phase === 0) {
    const dx = door.x - pl.x, dy = door.y - pl.y, d = Math.hypot(dx, dy);
    if (d < 3 || b.t > 2) { b.phase = 1; b.t = 0; pl.x = door.x; pl.y = door.y; pl.moving = false; return; }
    const sp = Math.min(38, d / dt);
    pl.x += (dx / d) * sp * dt; pl.y += (dy / d) * sp * dt; pl.a = Math.atan2(dy, dx);
    pl.anim += sp * dt * 0.16; pl.moving = true;
    return;
  }
  pl.moving = false;
  pl.a = best.a + (b.right ? -Math.PI / 2 : Math.PI / 2); // face the door
  if (b.t < 0.4) return;
  if (best.driver === 'ai' || best.driver === 'police') { // whoever was driving is thrown out first, tumbling past you
    const out = doorPoint(best, 13, b.right), s = b.right ? -1 : 1, ux = Math.sin(best.a) * s, uy = -Math.cos(best.a) * s, fx = Math.cos(best.a), fy = Math.sin(best.a), n = Math.hypot(1, 0.8);
    const ped: Ped = { id: c.nextId++, x: out.x - fx * 8, y: out.y - fy * 8, a: 0, e: 0, dir: 1, s: 0, side: 1, speed: 20, state: 'flee', t: 2.5, vx: (ux - fx * 0.8) / n, vy: (uy - fy * 0.8) / n, anim: 0, move: { k: 'dive', t: c.t } };
    c.peds.push(ped);
    if (best.driver === 'police') crime(c, 2, 'Stole a police car');
    else witness(c, pl.x, pl.y, 1, 'Carjacking');
    best.driver = 'none'; best.kept = true; best.e = -1; best.speed = 0;
  }
  if (b.t < 0.9) return;
  pl.board = null;
  if (best.garage !== undefined) {
    if (best.garage < 0) best.garage = undefined;
    else if (!best.kept && !garageById(c.world, best.garage)?.spec.home) witness(c, pl.x, pl.y, 1, 'Stole a car out of a garage');
  }
  best.driver = 'player';
  const known = (c.known ??= new Set());
  if (!known.has(best.kind)) { known.add(best.kind); toast(c, MODELS[best.kind].about); }
  best.e = -1; best.free = 0; best.kept = true;
  pl.car = best.id;
}

/* ================================================================ jobs */

function startJob(c: City, b: Board) {
  const w = c.world;
  const pl = playerPos(c);
  if (b.kind === 'delivery') {
    for (let k = 0; k < 40; k++) {
      const n = w.landmarks[Math.floor(c.rand() * w.landmarks.length)];
      const node = w.nodes[n];
      const d = Math.hypot(node.x - pl.x, node.y - pl.y);
      if (d < 2500 || d > 9000) continue;
      const nm = w.names[w.edges[node.edges[0]].name] || 'the drop-off';
      c.job = { kind: 'delivery', points: [{ x: node.x, y: node.y }], idx: 0, timeLeft: Math.round(d / 260 + 22), reward: Math.round((120 + d / 14) / 10) * 10, label: `Deliver to ${nm}` };
      toast(c, `Delivery: ${nm}`);
      return;
    }
  } else {
    // Race: a route along real streets.
    let n = nearestNode(w, pl.x, pl.y);
    const pts: { x: number; y: number }[] = [];
    let last = n, total = 0;
    for (let k = 0; k < 200 && pts.length < 6; k++) {
      const opts = w.nodes[n].edges.filter((ei) => { const e = w.edges[ei]; return e.cls <= 5 && e.cls !== 0 && (e.a === n ? e.b : e.a) !== last; });
      if (!opts.length) break;
      const e = w.edges[opts[Math.floor(c.rand() * opts.length)]];
      last = n;
      n = e.a === n ? e.b : e.a;
      total += e.len;
      const prev = pts[pts.length - 1] ?? pl;
      if (Math.hypot(w.nodes[n].x - prev.x, w.nodes[n].y - prev.y) > 900) pts.push({ x: w.nodes[n].x, y: w.nodes[n].y });
    }
    if (pts.length < 3) return;
    c.job = { kind: 'race', points: pts, idx: 0, timeLeft: Math.round(total / 300 + 15), reward: 120 + pts.length * 60, label: 'Street race' };
    toast(c, 'Race! Hit the checkpoints.');
  }
}

function stepJob(c: City, dt: number) {
  const pl = playerPos(c);
  if (c.boardLock > 0) c.boardLock -= dt;
  if (!c.job) {
    if (c.boardLock > 0) return;
    for (const b of c.boards) {
      if (Math.hypot(b.x - pl.x, b.y - pl.y) < 40 && (b.kind === 'delivery' || playerCar(c))) { startJob(c, b); c.boardLock = 4; return; }
    }
    return;
  }
  const j = c.job;
  j.timeLeft -= dt;
  const p = j.points[j.idx];
  if (Math.hypot(p.x - pl.x, p.y - pl.y) < (j.kind === 'race' ? 90 : 60)) {
    j.idx++;
    if (j.idx >= j.points.length) {
      c.money += j.reward;
      toast(c, `+$${j.reward} — job done`);
      c.job = null; c.boardLock = 3;
    } else toast(c, `Checkpoint ${j.idx}/${j.points.length}`);
    return;
  }
  if (j.timeLeft <= 0) { toast(c, 'Out of time.'); c.job = null; c.boardLock = 3; }
}

/* ================================================================ wanted level */

function stepWanted(c: City, dt: number) {
  for (let i = c.calls.length - 1; i >= 0; i--) {
    const call = c.calls[i];
    if (c.t < call.t) continue;
    c.calls.splice(i, 1);
    const w = c.peds.find((p) => p.id === call.w);
    if (w && w.state !== 'down') { crime(c, call.sev, `${call.why} — a witness called it in`); c.lkp = { x: call.x, y: call.y }; }
  }
  const cops = c.cars.filter((k) => k.driver === 'police' && !k.gone);
  if (c.stars <= 0) {
    for (const k of cops) { if (k.e < 0) snapToLane(c, k); k.path = []; }
    c.seats.forEach((_, i) => asSeat(c, i, () => { c.bustT = 0; c.player.give = 0; c.player.after = undefined; c.player.tips = undefined; }));
    return;
  }
  // Each player in turn (split-screen): seen, cornered, shot at. The stars are everyone's.
  const many = c.seats.length > 1;
  let seenAny = false, seenAt = playerPos(c);
  for (let i = 0; i < c.seats.length; i++) asSeat(c, i, () => {
    if (many && c.status !== 'play') return;
    const pl = playerPos(c);
    let seen = false;
    for (const k of cops) {
      if (copSees(c, k, pl.x, pl.y, 600)) seen = true;
    }
    for (const p of c.peds) {
      if (p.cop === undefined || p.state === 'down' || flying(c)) continue;
      const d = Math.hypot(p.x - pl.x, p.y - pl.y);
      if (d < 600 * sightOf(c) && (d < 120 || lineClear(c.world, p.x, p.y, pl.x, pl.y))) seen = true;
    }
    if (seen) noticed(c);
    if (seen && !seenAny) { seenAny = true; seenAt = pl; }
    const pk = playerCar(c);
    const hid = c.player.shop !== undefined; // in a shop: they wait outside
    pickOfficer(c); stepReach(c, dt); // an officer has to get their hands on you (arrest.ts)
    // Cops open fire at 2+ stars: officers on foot, from where they stand, each at the player nearest to them.
    if (c.status === 'play' && c.stars >= 2 && !flying(c) && !hid && !c.player.nab && !gaveUp(c.player)) {
      const shooters = c.peds.filter((p) => p.cop !== undefined && p.state !== 'down' && c.t >= (p.stun ?? 0) && !holding(c, p)); // only officers on foot can shoot
      for (const k of shooters) {
        const d = Math.hypot(k.x - pl.x, k.y - pl.y);
        if (d > 380 || c.rand() > dt * (0.2 + c.stars * 0.1)) continue; // each officer: a shot every 2.5 s at two stars, every 1.4 s at five
        if (many && nearestSeat(c, k.x, k.y) !== i) continue;
        if (!lineClear(c.world, k.x, k.y, pl.x, pl.y)) continue;
        k.shotT = c.t;
        const miss = c.rand() < 0.45;
        const ox = miss ? (c.rand() - 0.5) * 40 : 0, oy = miss ? (c.rand() - 0.5) * 40 : 0;
        const ux = (pl.x - k.x) / (d || 1), uy = (pl.y - k.y) / (d || 1), bark = pk ? d : trunkAhead(c.world, k.x, k.y, ux, uy, d); // behind a tree you're safe
        if (bark < d) { c.shots.push({ x1: k.x, y1: k.y, x2: k.x + ux * bark, y2: k.y + uy * bark, t: c.t, cop: true }); continue; }
        c.shots.push({ x1: k.x, y1: k.y, x2: pl.x + ox, y2: pl.y + oy, t: c.t, cop: true });
        if (miss) continue;
        if (pk) { damage(c, pk, 4 / MODELS[pk.kind].tough); struck(c, pk, 'shot', k.x, k.y, pk.x + (c.rand() - 0.5) * 14, pk.y + (c.rand() - 0.5) * 14, 0.5); hurtPlayer(c, 3 + c.stars * 0.8); }
        else hurtPlayer(c, 4 + c.stars);
      }
    }
  });
  c.searchR = Math.min(900, 150 + c.seenT * 12);
  if (seenAny) { c.coolT = 0; c.lkp = { x: seenAt.x, y: seenAt.y }; c.seenT = 0; }
  else {
    c.seenT += dt;
    c.coolT += dt;
    if (c.coolT > 9 + c.stars * 2.5) {
      c.stars--;
      c.coolT = 0;
      if (c.stars === 0) toast(c, 'You lost the cops.');
    }
  }
  const want = [0, 2, 3, 5, 7, 9][c.stars];
  c.spawnPoliceT -= dt;
  if (cops.length < want && c.spawnPoliceT <= 0) {
    c.spawnPoliceT = 2.2 - c.stars * 0.25;
    const pl = many ? seatPos(c, nearestSeat(c, c.lkp.x, c.lkp.y)) : playerPos(c);
    const k = spawnTraffic(c, pl.x, pl.y, 900, 1500, 'police');
    if (k) k.repathT = 0;
  }
}

/** 3 miles. */
const RESPAWN = 48280;
/** The kerb of a random street within `far` of (x, y), every stretch of road as likely as any other. */
export function randomRoad(w: World, x: number, y: number, far: number, rand: () => number) {
  const out = { x: 0, y: 0, a: 0, h: 0 };
  const near = w.edges.filter((e) => e.cls >= 2 && e.cls <= 5 && !e.bridge && e.len > 60);
  let total = 0; for (const e of near) total += e.len;
  const m = w.frame.home ? 16000 : 0, [x0, y0, x1, y1] = w.bounds; // in Rocklin: on its own map, not where the rest of the country takes over
  for (let k = 0; k < 400 && total; k++) {
    let d = rand() * total, i = 0;
    while (i < near.length - 1 && d > near[i].len) d -= near[i++].len;
    edgePoint(near[i], d, (w.left ? -1 : 1) * (near[i].w / 2 + 11), out);
    if (Math.hypot(out.x - x, out.y - y) < far && Math.min(out.x - x0, out.y - y0, x1 - out.x, y1 - out.y) > m && !insideAnyBuilding(w, out.x, out.y)) return out;
  }
  return null;
}

function respawn(c: City) {
  letGo(c, c.player);
  // Split-screen: while a friend is still playing, come back on a street near them and the chase goes on.
  const mate = c.seats.findIndex((q, i) => i !== c.seat && q.status === 'play');
  if (mate >= 0) {
    const at = seatPos(c, mate), sp = randomRoad(c.world, at.x, at.y, 1200, c.rand) ?? at;
    Object.assign(c.player, { x: sp.x, y: sp.y, a: (sp as { a?: number }).a ?? c.player.a, layer: 0, board: null, z: 0, vz: 0, car: -1, plane: -1, health: 100, armor: 0, swim: false, shop: undefined });
    c.money = Math.max(0, c.money - 100); toast(c, `${c.status === 'busted' ? '-$100 bail' : '-$100 hospital bill'} (P${c.seat + 1})`);
    c.status = 'play';
    return;
  }
  // the police let you out of their station; after a wasting you come round in hospital (none known near here: on some street)
  const in_ = wakeAt(c, c.status === 'busted' ? 'police' : 'hospital', c.player.x, c.player.y), sp = in_ ? c.player : randomRoad(c.world, c.player.x, c.player.y, RESPAWN, c.rand) ?? c.player;
  c.player.x = sp.x; c.player.y = sp.y; c.player.a = sp.a; c.player.layer = 0; c.player.board = null; c.player.z = 0; c.player.shop = undefined; c.player.sit = undefined; c.player.dance = false; c.player.car = -1;
  if (in_) wake(c, in_);
  for (const p of c.peds) if (p.cop !== undefined) p.gone = true;
  for (const k of c.cars) k.deployed = false;
  c.player.health = 100;
  c.player.armor = 0;
  if (c.status === 'busted') { c.money = Math.max(0, c.money - 100); toast(c, in_ ? 'Released: -$100 bail' : '-$100 bail'); }
  else { c.money = Math.max(0, c.money - 100); toast(c, in_ ? 'Patched up: -$100 hospital bill' : '-$100 hospital bill'); }
  c.status = 'play';
  c.stars = 0;
  c.job = null;
  c.cars = c.cars.filter((k) => k.driver !== 'police');
  c.freshT = 1;
}

/**
 * Jump the player (and the car they're in) to (x, y). A spot inside a building moves to the nearest road; the
 * ambient traffic, parked cars and people re-spawn around the new place.
 */
export function teleport(c: City, x: number, y: number) {
  const w = c.world;
  if (insideAnyBuilding(w, x, y)) {
    const n = nearestNode(w, x, y, false);
    if (n >= 0) { x = w.nodes[n].x; y = w.nodes[n].y; }
  }
  const pl = c.player, pc = playerCar(c);
  pl.plane = -1;
  for (const q of c.seats) { q.player.shop = undefined; letGo(c, q.player); }
  c.heist = null;
  if (pc) { pc.x = x; pc.y = y; pc.vx = 0; pc.vy = 0; pc.yaw = 0; pc.layer = 0; }
  pl.x = x; pl.y = y; pl.layer = 0; pl.z = 0; pl.vz = 0;
  // split-screen: the others come too, on foot beside player 1
  c.seats.forEach((q, n) => {
    const m = q.player;
    if (m === pl) return;
    const k = m.car >= 0 ? c.cars.find((o) => o.id === m.car) : null;
    if (k) { k.driver = 'none'; k.e = -1; }
    m.car = -1; m.plane = -1; m.board = null; m.layer = 0; m.z = 0; m.vz = 0;
    m.x = x + Math.cos(pl.a + 1.6 + n) * 28; m.y = y + Math.sin(pl.a + 1.6 + n) * 28;
    if (insideAnyBuilding(w, m.x, m.y)) { m.x = x; m.y = y; }
  });
  c.freshT = 1;
}

/**
 * Carry on in the next piece of the map (usa.ts). `at` turns an old point into a new one: everyone stays where they are,
 * and cars and people find the same street under its new number. `jump`: somewhere else entirely, so only you come along.
 */
export function enterWorld(c: City, w: World, at: (x: number, y: number) => [number, number], jump: boolean) {
  const old = c.world, pl = c.player, mine = playerCar(c);
  if (jump) pl.plane = -1;
  // Split-screen: the others keep their cars on a drive across; on a jump they arrive on foot beside player 1.
  const mates = c.seats.filter((q) => q.player !== pl).map((q) => q.player);
  const mateCars = new Set(mates.map((m) => m.car).filter((id) => id >= 0));
  const move = (o: { x: number; y: number }) => { [o.x, o.y] = at(o.x, o.y); };
  if (c.mission && old.frame.home) { toast(c, 'Mission over: you left Rocklin'); c.mission = null; }
  c.world = w; c.junc.clear(); c.calls = []; c.shots = []; c.blasts = []; c.crashes = []; c.skids = [];
  c.shops = []; c.heist = null; for (const q of c.seats) { q.player.shop = undefined; if (jump || q.player.nab?.phase === 'ride') letGo(c, q.player); } // found again on the new map
  if (jump) {
    c.cars = mine ? [mine] : []; c.peds = []; c.debris = []; c.job = null; c.stars = 0; c.seenT = 99; c.freshT = 1; pl.layer = 0;
    mates.forEach((m, n) => { m.car = -1; m.plane = -1; m.board = null; m.layer = 0; m.x = pl.x + Math.cos(pl.a + 1.6 + n) * 28; m.y = pl.y + Math.sin(pl.a + 1.6 + n) * 28; });
  }
  c.peds = c.peds.filter((p) => !p.mission && p.school === undefined && p.clerk === undefined);
  lotState.delete(c); kerbState.delete(c); // parked cars come back with their lots
  c.cars = c.cars.filter((k) => (k.lot === undefined && k.garage === undefined) || k === mine || mateCars.has(k.id));
  move(pl); move(c.lkp);
  for (const m of mates) { move(m); const mp = jump ? null : c.planes.find((q) => q.id === m.plane); if (mp) move(mp); }
  const plane = playerPlane(c);
  if (plane) move(plane);
  if (jump) c.sights = []; else c.sights.forEach(move);
  placePlanes(c);
  for (const d of c.debris) move(d);
  if (c.job) c.job.points.forEach(move);
  for (const k of c.cars) {
    move(k);
    k.path = []; k.nextE = -1; k.juncNode = undefined; k.skidPrev = null; k.lot = undefined; k.garage = undefined; k.sx = undefined; k.ax = undefined;
    if (jump) k.layer = 0;
    if (k.e < 0) continue;
    const lane = k.lane;
    if (snapToLane(c, k)) k.lane = Math.min(lane, (k.dir === 1 ? w.edges[k.e].lf : w.edges[k.e].lb) - 1);
    else { k.e = -1; if (k.driver === 'ai') k.gone = true; }
  }
  for (const p of c.peds) {
    move(p); p.route = undefined;
    if (p.tx !== undefined) { const [x, y] = at(p.tx, p.ty!); p.tx = x; p.ty = y; }
    if (p.cop !== undefined) continue;
    const r = roadAt(w, p.x, p.y, 0, 90);
    if (!r || !SIDEWALK_OK(r.edge)) { p.gone = true; continue; }
    edgePoint(r.edge, r.s, 0, pt);
    p.e = r.edge.id; p.side = r.side as 1 | -1; p.dir = Math.cos(p.a - pt.a) >= 0 ? 1 : -1; p.s = p.dir === 1 ? r.s : r.edge.len - r.s;
  }
  c.peds = c.peds.filter((p) => !p.gone); // now: their street number means nothing on this map
  placeBoards(c);
}

/* ================================================================ step */

/**
 * One tick. `input`: player 1's, or one per player in split-screen (missing ones stand still). Each player moves in
 * turn, then the world (traffic, people, police) moves once.
 */
export function step(c: City, input: Input | Input[], dt = DT) {
  const inputs = Array.isArray(input) ? input : [input];
  c.t += dt;
  c.clock = (c.clock + dt / 30) % 24;
  if (c.crimeT > 0) c.crimeT -= dt;
  if (c.t < dt * 1.5) c.freshT = 1;
  for (let i = c.seats.length - 1; i >= 0; i--) { useSeat(c, i); stepSelf(c, inputs[i] ?? NO_INPUT, dt); }
  stepWorld(c, dt);
}

/** One player's own tick (swapped in with useSeat): getting in and out, driving, flying, walking, shooting, pickups. */
function stepSelf(c: City, input: Input, dt: number) {
  const w = c.world;
  const pl = c.player;

  if (c.status !== 'play') {
    c.statusT -= dt;
    if (c.statusT <= 0) respawn(c);
    input = NO_INPUT;
  }
  input = stepBody(c, input, dt);
  stepGiveUp(c, input, dt);
  if (pl.nab && stepNab(c, input, dt)) input = NO_INPUT;

  const onFoot = pl.car < 0 && pl.plane < 0;
  const door = () => { const was = pl.shop; if (useGarage(c)) { if (pl.shop === was) act(c, 'use', 0.35); } else shopDoor(c); };
  if (input.use && onFoot) door();
  else if (input.enter) {
    if (onFoot && pl.shop !== undefined) shopDoor(c); // indoors there's no car to get into: the door
    else if (!enterOrLeavePlane(c) && !enterOrExit(c) && onFoot) door();
  }
  if (pl.exitT > 0) pl.exitT -= dt;
  if ((pl.hold ?? 0) > 0) { pl.hold = pl.hold! - dt; input = { ...input, x: 0, y: 0, jump: false }; }
  if (pl.board) { stepBoarding(c, dt); input = { ...NO_INPUT }; }
  // Weapons: one picked on the wheel (or by number), or the next one round it.
  if (input.pick && input.pick !== c.gun && (input.pick === 'fists' || c.ammo[input.pick] > 0)) { c.gun = input.pick; c.fireT = Math.max(c.fireT, 0.2); }
  else if (input.cycle) { c.gun = nextGun(c.gun, c.ammo, input.cycle); c.fireT = Math.max(c.fireT, 0.2); }
  // The magazine: changed when it runs out, or on the button. Putting the gun away, getting in or swimming stops it.
  if (pl.reload) {
    if (pl.reload.gun !== c.gun || !onFoot || pl.board || pl.swim || c.status !== 'play') pl.reload = undefined;
    else if ((pl.reload.t += dt) >= pl.reload.dur) { (pl.used ??= {})[c.gun] = 0; pl.reload = undefined; }
  }
  if (input.melee && onFoot && !pl.board && !pl.swim && !pl.sit && c.status === 'play') { if (c.gun === 'fists') input = { ...input, fire: true }; else reload(c); }
  // Aiming (on foot): face the crosshair and walk, the gun up.
  const aiming = !!input.aiming && onFoot && !pl.board && !pl.swim && !pl.sit && c.status === 'play';
  pl.aiming = aiming;
  if (aiming && input.aim !== undefined) { pl.a = input.aim; if (c.gun !== 'fists') c.aimT = Math.max(c.aimT, 0.25); }
  // Jump (on foot): about 0.9 m.
  if (!playerCar(c) && pl.plane < 0) {
    if (input.jump && pl.z <= 0 && !pl.board && !pl.swim) pl.vz = 42;
    if (pl.z > 0 || pl.vz > 0) { pl.z += pl.vz * dt; pl.vz -= 98 * dt; if (pl.z <= 0) { pl.z = 0; pl.vz = 0; } }
  } else { pl.z = 0; pl.vz = 0; }
  const pc = playerCar(c), plane = playerPlane(c);
  if (plane) stepPlane(c, plane, input, dt);
  else if (pc) {
    const r = roadAt(w, pc.x, pc.y, pc.layer, 6);
    pc.layer = r && r.edge.bridge ? 1 : 0;
    drive(c, pc, input.x, pc.wet ? 0 : input.gas > 0.05 ? input.gas : -input.brake, input.handbrake, dt, !r);
    if (input.horn) { pc.horn = 0.2; scare(c, pc.x, pc.y, 160); }
    pl.x = pc.x; pl.y = pc.y; pl.a = pc.a; pl.layer = pc.layer;
    const sp = Math.hypot(pc.vx, pc.vy);
    if (sp > 230) scare(c, pc.x + pc.vx * 0.4, pc.y + pc.vy * 0.4, 70);
  } else if (pl.shop !== undefined) stepInside(c, input, dt);
  else if (pl.nab?.phase !== 'in' && pl.nab?.phase !== 'ride') {
    const len = Math.hypot(input.x, input.y), room = garageAt(w, pl.x, pl.y);
    const sp = pl.swim ? (input.sprint ? 30 : 20) : aiming ? 30 : input.sprint ? 95 : 50; // jog 5 m/s, sprint 9.5 m/s; aiming 3 m/s; swim 2 or 3
    if (len > 0.15) {
      const k = Math.min(1, len);
      pl.x += (input.x / len) * k * sp * dt;
      pl.y += (input.y / len) * k * sp * dt;
      if (!input.fire && !aiming) pl.a = Math.atan2(input.y, input.x);
      pl.anim += sp * k * dt * 0.16;
      pl.moving = true; pl.pace = sp * k;
    } else if (!pl.board && !pl.nab) pl.moving = false;
    if (pl.layer !== 1) aroundTrunks(w, pl, 5);
    resolveCircle(w, pl, 6);
    const r = roadAt(w, pl.x, pl.y, pl.layer, 4);
    pl.layer = r && r.edge.bridge ? 1 : 0;
    for (const k of c.cars) {
      if (k.layer !== pl.layer) continue;
      const [ax, ay, bx, by, rr] = carCircles(k);
      for (const [cx, cy] of [[ax, ay], [bx, by]]) {
        const dx = pl.x - cx, dy = pl.y - cy;
        const d = Math.hypot(dx, dy);
        if (d < rr + 6 && d > 0) {
          const sp2 = Math.hypot(k.vx, k.vy);
          if (sp2 > 110 && k.driver !== 'player' && k.driver !== 'police' && c.t - (lastHit.get(k) ?? -9) > 0.6) {
            lastHit.set(k, c.t); // one hit per impact, not one per frame of overlap
            hurtPlayer(c, sp2 * 0.09);
            c.crashes.push({ x: pl.x, y: pl.y, power: 0.4 });
          }
          pl.x += (dx / d) * (rr + 6 - d);
          pl.y += (dy / d) * (rr + 6 - d);
        }
      }
    }
    room?.keep(pl, 6);
    if (pl.health < 30) pl.health = Math.min(30, pl.health + dt * 1.5);
  }
  if (c.fireT > 0) c.fireT -= dt;
  if (c.aimT > 0) c.aimT -= dt;
  if (c.hurtT > 0) c.hurtT -= dt;
  if (plane || pl.swim) input = { ...input, fire: false };
  const pull = !!input.fire || (!!input.trigger && GUN[c.gun].auto); // a press, or holding an automatic's trigger
  if (input.aim !== undefined && pull && !pc) pl.a = input.aim;
  if (pl.shop !== undefined && aiming && c.gun !== 'fists' && c.fireT <= 0 && !pull) holdUp(c, input.aim ?? pl.a, false); // pointing at a clerk
  if (pull && !pc && c.fireT <= 0 && c.status === 'play') {
    if (c.gun !== 'fists' && pl.reload) { /* not till the magazine is in */ }
    else if (c.gun !== 'fists' && c.ammo[c.gun] > 0 && inMag(c) <= 0) reload(c);
    else if (pl.shop !== undefined) { if (c.gun !== 'fists') fireInside(c, input.aim ?? pl.a); }
    else if (c.gun === 'fists') punch(c, input.aim ?? pl.a);
    else if (c.ammo[c.gun] > 0) playerFire(c, input.aim ?? pl.a, aiming);
    else { c.fireT = 0.3; emptyGun(c); }
  }

  for (const pk of c.pickups) {
    if (pk.t > 0) { pk.t -= dt; continue; }
    if (c.status !== 'play' || plane || pl.shop !== undefined || Math.hypot(pk.x - pl.x, pk.y - pl.y) > 24) continue;
    if (pk.kind === 'health' && pl.health >= 100) { if (pocket(c, 'pills')) pk.t = 45; continue; } // (not needed now: kept for later)
    if (pk.kind === 'armor' && pl.armor >= 100) { if (pocket(c, 'vest')) pk.t = 45; continue; }
    pk.t = 45;
    if (pk.kind === 'health') { pl.health = Math.min(100, pl.health + 60); toast(c, '+ Health'); }
    else if (pk.kind === 'armor') { pl.armor = 100; toast(c, '+ Body armor'); }
    else {
      const g = GUN[c.gun === 'fists' ? 'pistol' : c.gun];
      c.ammo[g.id] = Math.min(g.max, c.ammo[g.id] + g.pickup);
      toast(c, `+ ${g.pickup} rounds for the ${g.name.toLowerCase()}`);
    }
  }
  if (c.status === 'play' && pl.health <= 0) {
    c.status = 'wasted';
    c.statusT = 3.5;
    const pk = playerCar(c);
    if (pk) { pk.driver = 'none'; pl.car = -1; }
    pl.plane = -1;
    letGo(c, pl);
  }
}

/** Everything else, once a tick, with player 1 swapped in. */
function stepWorld(c: City, dt: number) {
  const many = c.seats.length > 1;
  const plane = playerPlane(c);
  c.shots = c.shots.filter((s) => c.t - s.t < 0.12);
  stepWater(c, dt);
  stepWrecks(c, dt);
  c.rainT -= dt;
  if (c.rainT <= 0) { c.rainTarget = 0; c.rainT = 120 + c.rand() * 200; } // rain switched off (owner's call); the system stays for later
  c.rain += (c.rainTarget - c.rain) * Math.min(1, dt / 25);
  if (!plane) stepMission(c, dt);
  for (const k of c.cars) {
    if (k.hitT > 0) k.hitT -= dt;
    if (k.horn > 0) k.horn -= dt;
    if (k.driver === 'ai') aiStep(c, k, dt);
    else if (k.driver === 'police') { if (many) asSeat(c, nearestSeat(c, k.x, k.y), () => policeStep(c, k, dt)); else policeStep(c, k, dt); } // after whoever is nearest
    else if (k.driver === 'none' && (Math.abs(k.vx) + Math.abs(k.vy) > 1)) drive(c, k, 0, 0, Math.hypot(k.vx, k.vy) < 40, dt);
  }
  collideCars(c, dt);
  for (const p of c.peds) { if (many && p.cop !== undefined) asSeat(c, nearestSeat(c, p.x, p.y), () => stepPed(c, p, dt)); else stepPed(c, p, dt); } // officers go for whoever is nearest
  stepCrowd(c, dt);

  // Cars vs pedestrians.
  for (const k of c.cars) {
    const sp = Math.hypot(k.vx, k.vy);
    if (sp < 25) continue;
    const m = MODELS[k.kind];
    const fx = Math.cos(k.a), fy = Math.sin(k.a);
    for (const p of c.peds) {
      if (p.state === 'down' || p.clerk !== undefined) continue;
      const rx = p.x - k.x, ry = p.y - k.y;
      const lx = rx * fx + ry * fy, ly = -rx * fy + ry * fx;
      if (Math.abs(lx) > m.l / 2 + 5 || Math.abs(ly) > m.w / 2 + 5) continue;
      if (sp > (p.cop !== undefined ? 35 : 50)) { // officers walk right up to the car: pulling away knocks them down too
        p.state = 'down'; p.t = 14;
        p.vx = k.vx * 0.7 + (ly > 0 ? -fy : fy) * 60;
        p.vy = k.vy * 0.7 + (ly > 0 ? fx : -fx) * 60;
        c.crashes.push({ x: p.x, y: p.y, power: 0.5 });
        scare(c, p.x, p.y, 220);
        if (k.driver === 'player') witness(c, p.x, p.y, 1, p.cop !== undefined ? 'Ran over an officer' : 'Hit a pedestrian');
      } else {
        const s = ly >= 0 ? 1 : -1;
        p.x += -fy * s * 1.5; p.y += fx * s * 1.5;
        if (p.state === 'walk' || p.state === 'idle') { p.state = 'flee'; p.t = 0.8; p.vx = -fy * s; p.vy = fx * s; }
      }
    }
  }

  stepShops(c, dt);
  stepGarages(c, dt);
  stepWanted(c, dt);
  if (!plane) stepJob(c, dt);
  populate(c, dt);
}

export function insideBuilding(c: City, x: number, y: number): boolean {
  return insideAnyBuilding(c.world, x, y) !== null;
}

export { heightAt, surfaceAt };
