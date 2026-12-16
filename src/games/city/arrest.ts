/**
 * Being arrested. Nobody is busted for standing near a police car: an officer on foot has to get their hands on you.
 *
 * One officer at a time goes for each player (`after`) while the rest cover. On foot, they grab you when they catch you;
 * in a car (or a plane on the ground) that has stopped, they come to the door and pull you out. Then the cuffs go on,
 * which takes a few seconds: mash a button to break free (harder with more officers around, and it's another star). Once
 * cuffed you're walked to a patrol car and put in the back, and only then are you busted. Knock the officer down at any
 * point before that (a friend can) and you're free.
 *
 * Standing still with nothing going on while the police are on you is giving up: your hands go up and they hold fire.
 */
import { insideAnyBuilding, lineClear, resolveCircle } from './rocklin';
import { flying } from './planes';
import { MODELS, act, crime, doorPoint, footRoute, playerCar, toast, type Car, type City, type Input, type Ped, type Player } from './sim';

export interface Arrest {
  /** The officer's id (Ped.id), and the patrol car you're taken to (-1: none near). */
  cop: number; car: number;
  phase: 'pull' | 'grab' | 'walk' | 'in' | 'ride';
  /** Seconds into the phase; how far on the cuffs are and how near you are to breaking free, 0 … 1. */
  t: number; cuff: number; fight: number;
  /** Which back door (1: the driver's side), the way there (x, y pairs), and how long since you got any closer. */
  side: 1 | -1; route: number[] | null; best: number; stuck: number; /** Seconds waiting for the car to pull up. */ wait: number;
  /** Was a button down last tick? */
  down: boolean;
}

/** Seconds standing still before your hands go up; seconds to put the cuffs on. */
export const GIVE_UP = 1.2, CUFF = 3.4;
/** How far behind you the officer stands, and how far off a patrol car can be to come for you (units). */
const BEHIND = 5.6, FAR = 1100, WALK = 21;
/** A patrol car further off than this drives up first. */
export const NEAR = 130;

export const holding = (c: City, p: Ped) => c.seats.some((q) => q.player.nab?.cop === p.id && q.player.nab.phase !== 'ride');
/** Hands up? */
export const gaveUp = (pl: Player) => (pl.give ?? 0) > GIVE_UP;
/** Cuffed, or with a hand on you. */
export const held = (pl: Player) => !!pl.nab;

/** The officer lets go (or never will again). */
export function letGo(c: City, pl: Player) {
  const p = pl.nab && c.peds.find((q) => q.id === pl.nab!.cop);
  if (p) p.speed = 0;
  pl.nab = undefined; pl.give = 0; pl.after = undefined;
}

/** The way out of the car an officer has to come to: the driver's door, or the other side when that one's against a wall. */
export function doorOf(c: City, car: Car) {
  const l = doorPoint(car, 8), r = doorPoint(car, 8, true);
  return insideAnyBuilding(c.world, l.x, l.y) && !insideAnyBuilding(c.world, r.x, r.y) ? { ...r, right: true } : { ...l, right: false };
}

/** Every tick for the (swapped-in) player: standing still with the police on them is giving up. */
export function stepGiveUp(c: City, input: Input, dt: number) {
  const pl = c.player, car = playerCar(c);
  const busy = input.fire || input.trigger || input.aiming || input.jump || pl.board || pl.reload || pl.swim || pl.z > 0 || pl.shop !== undefined || c.t - (pl.shotT ?? -9) < 2 || c.t - (pl.punchT ?? -9) < 1.5;
  const still = car ? Math.hypot(car.vx, car.vy) < 30 && Math.abs(input.gas) + Math.abs(input.brake) < 0.1 : pl.plane < 0 && Math.hypot(input.x, input.y) < 0.15;
  const near = !busy && still && c.stars > 0 && c.status === 'play' && c.peds.some((p) => {
    if (p.cop === undefined || p.state === 'down') return false;
    const d = Math.hypot(p.x - pl.x, p.y - pl.y);
    return d < 330 && (d < 90 || lineClear(c.world, p.x, p.y, pl.x, pl.y));
  });
  pl.give = near ? (pl.give ?? 0) + dt : 0;
}

/** Who goes for the (swapped-in) player: the nearest officer on their feet, and the same one until that stops making sense. */
export function pickOfficer(c: City) {
  const pl = c.player;
  if (pl.nab) return;
  let best: Ped | null = null, bd = 900;
  for (const p of c.peds) {
    if (p.cop === undefined || p.state === 'down' || p.gone || c.t < (p.stun ?? 0) || holding(c, p)) continue;
    const d = Math.hypot(p.x - pl.x, p.y - pl.y) - (p.id === pl.after ? 60 : 0);
    if (d < bd) { bd = d; best = p; }
  }
  pl.after = c.stars > 0 && !flying(c) ? best?.id : undefined;
}

/** May an officer walk in for the (swapped-in) player now, rather than keep their distance? */
export function goingIn(c: City, p: Ped) {
  if (c.player.after !== p.id || c.player.shop !== undefined || c.player.swim) return false;
  const car = playerCar(c);
  return c.stars < 2 || gaveUp(c.player) || (!!car && Math.hypot(car.vx, car.vy) < 30);
}

/** Once a tick, in the wanted system: has the officer reached the (swapped-in) player? `bustT` counts their hand on you. */
export function stepReach(c: City, dt: number) {
  const pl = c.player, p = pl.after !== undefined ? c.peds.find((q) => q.id === pl.after) : undefined;
  if (pl.nab) { c.bustT = 0; return; }
  let on = false, need = 0.18;
  if (p && p.state !== 'down' && c.t > (pl.free ?? 0) && c.stars > 0 && c.status === 'play' && !flying(c) && pl.shop === undefined) {
    const car = playerCar(c);
    if (car) {
      const d = doorOf(c, car);
      need = 1.1;
      on = Math.hypot(car.vx, car.vy) < 30 && Math.hypot(p.x - d.x, p.y - d.y) < 9;
    } else if (pl.plane >= 0) { const q = c.planes.find((k) => k.id === pl.plane); need = 1.1; on = !!q && q.v < 30 && Math.hypot(p.x - q.x, p.y - q.y) < 60; }
    else on = !pl.swim && pl.z < 4 && Math.hypot(p.x - pl.x, p.y - pl.y) < 13 && (!pl.moving || (pl.pace ?? 0) < 70); // (you can sprint past)
  }
  c.bustT = on ? c.bustT + dt : Math.max(0, c.bustT - dt * 2);
  if (!on || c.bustT < need || !p) return;
  const car = playerCar(c), n: Arrest = { cop: p.id, car: -1, phase: 'grab', t: 0, cuff: 0, fight: 0, side: 1, route: null, best: 1e9, stuck: 0, wait: 0, down: true };
  if (car) { // out of the door, stumbling past the officer
    const d = doorOf(c, car), o = doorPoint(car, 17, d.right), away = Math.atan2(o.y - car.y, o.x - car.x);
    car.driver = 'none'; car.e = -1; car.kept = true; car.vx = car.vy = 0;
    pl.car = -1; pl.lastCar = car.id; pl.exitT = 0.6; pl.x = o.x; pl.y = o.y; pl.a = away; pl.layer = car.layer;
    n.phase = 'pull'; act(c, 'dive');
    toast(c, 'They pulled you out of the car');
  } else if (pl.plane >= 0) { pl.plane = -1; pl.x = p.x + Math.cos(p.a) * 12; pl.y = p.y + Math.sin(p.a) * 12; }
  pl.board = null; pl.reload = undefined; pl.z = 0; pl.vz = 0; pl.nab = n; c.bustT = 0; c.aimT = 0;
  if (n.phase === 'grab') pl.a = Math.atan2(pl.y - p.y, pl.x - p.x); // turned away from the officer
}

/** Walk `o` toward (x, y); true once there. */
function go(c: City, o: { x: number; y: number }, x: number, y: number, v: number, dt: number) {
  const dx = x - o.x, dy = y - o.y, d = Math.hypot(dx, dy), s = Math.min(d, v * dt);
  if (d > 0.01) { o.x += (dx / d) * s; o.y += (dy / d) * s; }
  resolveCircle(c.world, o, 5);
  return d <= v * dt + 0.5;
}
/** A patrol car's back door on one side (its own frame: along, out from the side). */
function rear(car: Car, side: number, out: number, along = -0.14) {
  const m = MODELS[car.kind], f = { x: Math.cos(car.a), y: Math.sin(car.a) }, o = (m.w / 2 + out) * side;
  return { x: car.x + f.x * m.l * along + f.y * o, y: car.y + f.y * m.l * along - f.x * o };
}

/** The way round to one of a car's back doors, the nearer one unless it's against a wall. */
function wayTo(c: City, pl: Player, k: Car, n: Arrest): number[] {
  const dx = pl.x - k.x, dy = pl.y - k.y, lx = dx * Math.cos(k.a) + dy * Math.sin(k.a), ly = -dx * Math.sin(k.a) + dy * Math.cos(k.a), m = MODELS[k.kind], mine = ly > 0 ? -1 : 1;
  n.side = mine;
  const a = rear(k, mine, 12), b = rear(k, -mine, 12);
  if (insideAnyBuilding(c.world, a.x, a.y) && !insideAnyBuilding(c.world, b.x, b.y)) n.side = -mine as 1 | -1;
  const to = rear(k, n.side, 15), out = lineClear(c.world, pl.x, pl.y, to.x, to.y) ? [] : (footRoute(c, pl.x, pl.y, to.x, to.y) ?? []).slice(2);
  if (Math.abs(ly) < m.w / 2 + 8 || n.side !== mine) { const e = rear(k, n.side, 15, Math.sign(lx || 1) * (0.5 + 10 / m.l)); out.push(e.x, e.y); } // round its end first, not through it
  return [...out, to.x, to.y];
}

/** Held by an officer (the swapped-in player): true while you can't do anything for yourself. */
export function stepNab(c: City, input: Input, dt: number): boolean {
  const pl = c.player, n = pl.nab;
  if (!n) return false;
  const p = c.peds.find((q) => q.id === n.cop), car = n.car >= 0 ? c.cars.find((k) => k.id === n.car) : undefined;
  n.t += dt;
  if (n.phase === 'ride') { // in the back, being driven off
    if (car) { pl.x = car.x; pl.y = car.y; pl.a = car.a; }
    return true;
  }
  if (!p || p.state === 'down' || c.status !== 'play') { // the officer's down: you're loose
    const free = c.status === 'play';
    letGo(c, pl);
    if (free) { pl.free = c.t + 3; toast(c, 'The officer is down: you got away'); }
    return false;
  }
  pl.aiming = false; pl.moving = false; pl.give = 0; p.route = undefined;
  const fx = Math.cos(pl.a), fy = Math.sin(pl.a);
  if (n.phase === 'pull') {
    const o = { x: pl.x - fx * 14, y: pl.y - fy * 14 };
    if (n.t < 0.45) { pl.x += fx * 16 * dt; pl.y += fy * 16 * dt; resolveCircle(c.world, pl, 5); }
    p.a = pl.a; p.speed = 0; if (n.t > 0.4) { go(c, p, o.x, o.y, 30, dt); p.speed = 24; }
    if (n.t > 1.05) { n.phase = 'grab'; n.t = 0; }
    return true;
  }
  if (n.phase === 'grab') {
    const there = go(c, p, pl.x - fx * BEHIND, pl.y - fy * BEHIND, 34, dt) || n.t > 1.2;
    p.a = pl.a; p.speed = there ? 0 : 20;
    const down = !!(input.fire || input.trigger || input.jump || input.sprint || input.enter || input.use || input.melee);
    if (down && !n.down) {
      const others = c.peds.filter((q) => q !== p && q.cop !== undefined && q.state !== 'down' && Math.hypot(q.x - pl.x, q.y - pl.y) < 60).length;
      n.fight += 1 / Math.min(16, 9 + others * 2);
    }
    n.down = down;
    n.fight = Math.max(0, n.fight - dt * 0.16);
    if (there) n.cuff = Math.min(1, n.cuff + dt / CUFF);
    if (n.fight >= 1) { // an elbow back, and off
      p.stun = c.t + 2.2; p.x -= fx * 7; p.y -= fy * 7; resolveCircle(c.world, p, 5);
      letGo(c, pl); pl.free = c.t + 2.6; act(c, 'cross', 0.45);
      const was = c.stars; c.crimeT = 0; crime(c, 1, 'Resisting arrest'); c.stars = Math.max(c.stars, Math.min(5, was + 1));
      toast(c, 'You broke free: run!');
      return true;
    }
    if (n.cuff >= 1) {
      let best: Car | undefined, bd = FAR;
      for (const k of c.cars) {
        if (k.driver !== 'police' || k.gone || k.burnt || k.wet || k.layer !== pl.layer || Math.hypot(k.vx, k.vy) > 60 || c.seats.some((q) => q.player.nab?.car === k.id)) continue;
        const d = Math.hypot(k.x - pl.x, k.y - pl.y) - (k.id === p.cop ? 120 : 0);
        if (d < bd) { bd = d; best = k; }
      }
      n.phase = 'walk'; n.t = 0; n.car = best?.id ?? -1;
    }
    return true;
  }
  if (n.phase === 'walk') {
    if (!car || car.burnt || n.t > 24 || n.stuck > 3) { // no car to take you to: busted where you stand
      n.car = -1; p.speed = 0;
      if (n.t > 1.6) { c.status = 'busted'; c.statusT = 3.5; n.phase = 'ride'; n.t = 0; }
      return true;
    }
    if (!n.route) { // standing there cuffed until the car's here, then the way to its back door
      p.speed = 0; n.wait += dt;
      const far = Math.hypot(car.x - pl.x, car.y - pl.y) > NEAR + 25;
      if (n.t < 0.5 || (n.wait < 9 && (Math.hypot(car.vx, car.vy) > 6 || (far && n.wait < 2)))) return true;
      n.route = wayTo(c, pl, car, n); n.t = 0;
      let L = 0; for (let i = 0, x = pl.x, y = pl.y; i < n.route.length; i += 2) { L += Math.hypot(n.route[i] - x, n.route[i + 1] - y); x = n.route[i]; y = n.route[i + 1]; }
      if (L > 260) { n.car = -1; n.t = 0.6; return true; } // it can't get near: no long march through the streets
    }
    const [x, y] = n.route, d = Math.hypot(x - pl.x, y - pl.y), last = n.route.length <= 2;
    if (d + n.route.length * 1000 < n.best - 1) { n.best = d + n.route.length * 1000; n.stuck = 0; } else n.stuck += dt;
    pl.a = Math.atan2(y - pl.y, x - pl.x); pl.moving = true; pl.pace = WALK;
    const there = go(c, pl, x, y, WALK, dt) || d < (last ? 2.5 : 8);
    const hx = Math.cos(pl.a), hy = Math.sin(pl.a);
    go(c, p, pl.x - hx * 6 + hy * 2.4, pl.y - hy * 6 - hx * 2.4, WALK * 1.6, dt); p.a = pl.a; p.speed = WALK;
    if (there) { n.route.splice(0, 2); if (!n.route.length) { n.phase = 'in'; n.t = 0; p.move = { k: 'use', t: c.t }; } }
    return true;
  }
  // in the back: the door opened, you in, the door shut
  if (!car) { n.phase = 'walk'; return true; }
  const stand = rear(car, n.side, 12, -0.34), in2 = rear(car, n.side, 12);
  go(c, p, stand.x, stand.y, 22, dt); p.speed = Math.hypot(stand.x - p.x, stand.y - p.y) > 1 ? 14 : 0;
  p.a = Math.atan2(car.y - p.y, car.x - p.x) + (n.t < 1.5 ? 0.5 * n.side : 0);
  pl.x = in2.x; pl.y = in2.y; pl.a = Math.atan2(car.y - pl.y, car.x - pl.x);
  if (n.t > 1.35 && (p.move?.t ?? 0) < c.t - 1.2) p.move = { k: 'use', t: c.t };
  if (n.t > 2) { p.cop = car.id; p.speed = 0; n.phase = 'ride'; n.t = 0; c.status = 'busted'; c.statusT = 5; }
  return true;
}

/** What to tell the (swapped-in) player about it, if anything. `mash`: the button. */
export function arrestHint(c: City, mash: string): string | null {
  const pl = c.player, n = pl.nab;
  if (n) return n.phase === 'grab' || n.phase === 'pull' ? `Mash ${mash} to break free!` : n.phase === 'ride' ? null : 'Under arrest';
  if (c.bustT > 0.1 && pl.car >= 0) return 'They’re at your door: drive!';
  if (gaveUp(pl)) return pl.car >= 0 ? 'You’re giving yourself up: drive to get away' : 'Hands up: you’re giving yourself up. Move to run';
  return null;
}
