/**
 * Small planes, waiting at the ends of every real runway in the US (airports.json: OurAirports, public domain).
 * Get in, full throttle, pull up past 60 mph. Simple to fly: it levels itself when you let go, and only falls if it gets too slow.
 */
import { CITY } from './assets';
import { toXY } from './place';
import { buildingsNear, heightAt, inPoly, type Bld, type World } from './rocklin';
import { hurtPlayer, toast, type City, type Input } from './sim';

export interface Plane {
  id: number;
  x: number; y: number;
  /** Height of the wheels above the sea, and above the ground, units. */
  h: number; up: number;
  a: number; pitch: number; roll: number;
  /** Airspeed and climb, units/s; throttle 0…1. */
  v: number; vz: number; thr: number;
  ground: boolean;
  /** Control surfaces, −1…1: for looks. */
  stick: number; bank: number;
  field: string;
}

/** Stalls below this (54 mph); flat out in level flight (165 mph). */
const STALL = 240, TOP = 740, PULL = 42;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

type Field = [name: string, big: 0 | 1, ends: number[]];
let fields: Field[] = [], loading: Promise<void> | null = null;
/** The runways of the US; planes appear once they are known. */
export function loadAirports(c: City) {
  return (loading ??= fetch(`${CITY}airports.json`).then((r) => r.json()).then((f: Field[]) => { fields = f; }).catch((e) => { loading = null; console.warn('airports:', e); })).then(() => placePlanes(c));
}

/** Airports near (lat, lon), for the map. */
export function airportsNear(lat: number, lon: number, km: number): { name: string; lat: number; lon: number }[] {
  const kx = 111.3 * Math.cos((lat * Math.PI) / 180), out: { name: string; lat: number; lon: number; d: number }[] = [];
  for (const [name, , e] of fields) { const d = Math.hypot((e[0] - lat) * 110.6, (e[1] - lon) * kx); if (d < km) out.push({ name, lat: e[0], lon: e[1], d }); }
  return out.sort((a, b) => a.d - b.d).slice(0, 25);
}

/** Planes on this piece of the map: one at each end of each runway, lined up and ready to go. */
export function placePlanes(c: City) {
  const w = c.world, [x0, y0, x1, y1] = w.known, mine = c.planes.find((p) => p.id === c.player.plane);
  c.planes = mine ? [mine] : [];
  for (const [field, , e] of fields) {
    if (Math.abs(e[0] - w.frame.lat) > 0.2 || Math.abs(e[1] - w.frame.lon) > 0.3) continue;
    for (let k = 0; k < e.length; k += 4) {
      const A = toXY(w.frame, e[k], e[k + 1]), B = toXY(w.frame, e[k + 2], e[k + 3]), L = Math.hypot(B.x - A.x, B.y - A.y);
      for (const [p, q] of [[A, B], [B, A]]) {
        const a = Math.atan2(q.y - p.y, q.x - p.x), x = p.x + ((q.x - p.x) / L) * 500, y = p.y + ((q.y - p.y) / L) * 500;
        if (x < x0 + 200 || x > x1 - 200 || y < y0 + 200 || y > y1 - 200) continue;
        if (mine && Math.hypot(mine.x - x, mine.y - y) < 300) continue;
        c.planes.push(parked(c, x, y, a, field));
      }
    }
  }
}
export function parked(c: City, x: number, y: number, a: number, field: string): Plane {
  return { id: c.nextId++, x, y, h: heightAt(c.world, x, y), up: 0, a, pitch: 0, roll: 0, v: 0, vz: 0, thr: 0, ground: true, stick: 0, bank: 0, field };
}

export const playerPlane = (c: City): Plane | null => (c.player.plane >= 0 ? c.planes.find((p) => p.id === c.player.plane) ?? null : null);
/** In the air: out of reach of everything that goes on in the streets. */
export const flying = (c: City) => { const p = playerPlane(c); return !!p && p.up > 60; };

/** The plane you could get into from here. */
export function planeNear(c: City): Plane | null {
  const pl = c.player;
  let best: Plane | null = null, bd = 75;
  for (const p of c.planes) { const d = Math.hypot(p.x - pl.x, p.y - pl.y); if (d < bd) { bd = d; best = p; } }
  return best;
}

/** E at a plane, or in one. Returns false if there is nothing to do here. */
export function enterOrLeavePlane(c: City): boolean {
  const pl = c.player, p = playerPlane(c);
  if (p) {
    if (!p.ground || p.v > 40) { toast(c, p.ground ? 'Stop the plane first' : 'Land first'); return true; }
    pl.plane = -1; p.thr = 0; p.v = 0;
    pl.x = p.x + Math.sin(p.a) * 24; pl.y = p.y - Math.cos(p.a) * 24; pl.a = p.a; pl.z = 0; pl.layer = 0;
    return true;
  }
  const near = pl.car < 0 ? planeNear(c) : null;
  if (!near) return false;
  pl.plane = near.id; pl.board = null; near.thr = 0;
  toast(c, 'W full throttle · S slower · hold ↓ or Space to climb · ↑ to dive · A D to turn');
  return true;
}

const tmp: Bld[] = [];
/** What is the plane touching? Its nose, middle and wing tips against the buildings. */
function hitsBuilding(w: World, p: Plane) {
  const fx = Math.cos(p.a), fy = Math.sin(p.a);
  for (const b of buildingsNear(w, p.x, p.y, 65, tmp)) {
    const top = b.base + b.z;
    for (const [l, s] of [[0, 0], [25, 0], [-50, 0], [0, 55], [0, -55]]) {
      const tip = p.h + 20 + Math.sin(p.pitch) * l + Math.sin(p.roll) * -s;
      if (tip < top && inPoly(b.pts, p.x + fx * l - fy * s, p.y + fy * l + fx * s)) return true;
    }
  }
  return false;
}

/** Its nose, middle and wing tips against the trees: the trunk and the thick limbs round it, up to just under the top. */
function hitsTree(w: World, p: Plane) {
  const fx = Math.cos(p.a), fy = Math.sin(p.a);
  let hit = false;
  for (const [l, s] of [[0, 0], [25, 0], [0, 55], [0, -55]]) {
    const x = p.x + fx * l - fy * s, y = p.y + fy * l + fx * s, tip = p.h + 20 + Math.sin(p.pitch) * l + Math.sin(p.roll) * -s;
    w.trunks?.near(x, y, 30, (tx, ty, r, h) => { if (!hit && Math.hypot(tx - x, ty - y) < Math.max(r, h * 0.1) && tip < heightAt(w, tx, ty) + h * 0.9) hit = true; });
  }
  return hit;
}

function crash(c: City, p: Plane) {
  c.planes = c.planes.filter((q) => q !== p);
  c.player.plane = -1; c.player.x = p.x; c.player.y = p.y; c.player.z = 0;
  c.blasts.push({ x: p.x, y: p.y, t: c.t, up: Math.max(0, p.up) });
  if (c.blasts.length > 10) c.blasts.shift();
  hurtPlayer(c, 400);
}

/** One step of flight. `pull`: −1 (nose down) … 1 (nose up). */
export function stepPlane(c: City, p: Plane, input: Input, dt: number) {
  const w = c.world, pl = c.player, pull = clamp(input.pull ?? 0, -1, 1), bank = clamp(input.x, -1, 1);
  p.stick += (pull - p.stick) * Math.min(1, dt * 8); p.bank += (bank - p.bank) * Math.min(1, dt * 8);
  p.thr = clamp(p.thr + (input.gas * 0.7 - input.brake * 0.9) * dt, 0, 1);
  const lift = Math.min(1, (p.v / STALL) ** 2), g = heightAt(w, p.x, p.y);
  // speed: engine, drag, gravity along the way you point, and the brakes
  let dv = p.thr * PULL * (1 - 0.25 * (p.v / TOP)) - PULL * 0.75 * (p.v / TOP) ** 2 - 98 * 0.8 * Math.sin(p.pitch);
  if (p.ground) dv -= input.brake && p.thr < 0.05 ? 60 : p.thr < 0.02 ? 9 : 1.5;
  p.v = clamp(p.v + dv * dt, 0, TOP * 1.35);
  if (p.ground) {
    // nose wheel steering; the tail lets the nose up once there is air over the wings
    p.a += p.bank * Math.min(1, p.v / 60) * clamp(1 - p.v / 600, 0.25, 1) * 0.9 * dt;
    p.roll += -p.roll * Math.min(1, dt * 6);
    const want = p.v > STALL * 0.75 ? Math.max(0, p.stick) * 0.2 : 0;
    p.pitch += (want - p.pitch) * Math.min(1, dt * 3);
    p.vz = 0; p.h = g; p.up = 0;
    if (p.v > STALL && p.pitch > 0.06) { p.ground = false; p.vz = 25; p.h = g + 1; }
  } else {
    p.roll += (p.bank * 0.85 - p.roll) * Math.min(1, dt * 1.9);
    const level = Math.abs(p.roll) * 0.05; // a little up elevator in the turns comes by itself
    p.pitch += ((p.stick > 0 ? p.stick * 0.38 : p.stick * 0.6) + level - p.pitch) * Math.min(1, dt * 1.5);
    if (lift < 1) p.pitch -= (1 - lift) * 1.2 * dt * (p.pitch > -0.5 ? 1 : 0); // too slow: the nose drops until it flies again
    p.a += ((98 * Math.tan(p.roll)) / Math.max(STALL, p.v)) * 1.35 * dt;
    const want = p.v * Math.sin(p.pitch) * lift - (1 - lift) * 260;
    p.vz += (want - p.vz) * Math.min(1, dt * 2.2);
    p.h += p.vz * dt;
  }
  p.a = Math.atan2(Math.sin(p.a), Math.cos(p.a));
  const k = p.v * Math.cos(p.pitch);
  p.x += Math.cos(p.a) * k * dt; p.y += Math.sin(p.a) * k * dt;
  const floor = heightAt(w, p.x, p.y);
  p.up = p.h - floor;
  if (!p.ground && p.up <= 0) {
    if (p.vz < -75 || Math.abs(p.roll) > 0.55 || p.pitch < -0.3) { crash(c, p); return; }
    p.ground = true; p.h = floor; p.up = 0; p.vz = 0; c.crashes.push({ x: p.x, y: p.y, power: 0.15 });
  } else if (p.ground) { p.h = floor; p.up = 0; }
  if (hitsBuilding(w, p) || hitsTree(w, p)) {
    if (p.v > 90) { crash(c, p); return; }
    p.x -= Math.cos(p.a) * k * dt * 2; p.y -= Math.sin(p.a) * k * dt * 2; p.v = 0; p.thr = 0;
  }
  pl.x = p.x; pl.y = p.y; pl.a = p.a; pl.z = 0; pl.vz = 0; pl.layer = 0; pl.moving = false;
}
