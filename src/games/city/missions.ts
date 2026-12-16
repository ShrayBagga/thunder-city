/**
 * Story missions: a small declarative step list per mission, run headless by `stepMission` (pure sim, no three).
 * Places are real Rocklin streets; people, brands and story are invented.
 */
import { edgePoint } from './rocklin';
import { crime, playerCar, spawnCar, toast, type CarKind, type City, type Ped } from './sim';

type PlaceRef = string | { ped: string } | { car: string };
export type Step =
  | { do: 'goto'; to: PlaceRef; r?: number; inCar?: boolean; text: string; time?: number }
  | { do: 'talk'; lines: [who: string, text: string, secs: number][] }
  | { do: 'spawnPed'; id: string; at: PlaceRef; flee?: boolean }
  | { do: 'spawnCar'; id: string; kind: CarKind; at: PlaceRef; color?: string }
  | { do: 'enterCar'; car: string; text: string }
  | { do: 'takeDown'; ped: string; text: string; time?: number }
  | { do: 'wanted'; stars: number; why: string }
  | { do: 'loseCops'; text: string }
  | { do: 'deliverCar'; car: string; to: PlaceRef; r?: number; text: string }
  | { do: 'reward'; money: number };

export interface Mission { id: string; title: string; giver: string; start: string; steps: Step[] }

export interface MissionState {
  id: string; step: number; t: number;
  peds: Record<string, number>; cars: Record<string, number>;
  target: { x: number; y: number } | null;
  objective: string;
  line: { who: string; text: string } | null;
}

/** Named places: the start (Rocklin High) or a point along a named street (nth edge with that name). */
const PLACES: Record<string, [street: string, nth: number] | 'spawn'> = {
  school: 'spawn',
  depot: ['Pacific Street', 3],
  rocklinRd: ['Rocklin Road', 6],
  sunset: ['Sunset Boulevard', 8],
  stanford: ['Stanford Ranch Road', 10],
  sierra: ['Sierra College Boulevard', 5],
};

export const MISSIONS: Mission[] = [
  {
    id: 'm1', title: 'First Day', giver: 'Tess', start: 'school',
    steps: [
      { do: 'talk', lines: [['Tess', "You're late. Marco's waiting by the old depot on Pacific.", 3.2], ['Tess', 'Grab any car. Try not to hit anyone.', 2.6]] },
      { do: 'goto', to: 'depot', r: 70, text: 'Drive to the old depot on Pacific Street', time: 180 },
      { do: 'spawnPed', id: 'marco', at: 'depot' },
      { do: 'goto', to: { ped: 'marco' }, r: 40, text: 'Find Marco' },
      { do: 'talk', lines: [['Marco', 'So Tess finally sent someone.', 2.4], ['Marco', "Keep your phone on. We've got work.", 2.6]] },
      { do: 'reward', money: 250 },
    ],
  },
  {
    id: 'm2', title: 'Paper Trail', giver: 'Marco', start: 'depot',
    steps: [
      { do: 'talk', lines: [['Marco', 'Some guy just grabbed my bag on Rocklin Road!', 2.6], ['Marco', 'Get it back. Quietly, if you can.', 2.4]] },
      { do: 'spawnPed', id: 'thief', at: 'rocklinRd', flee: true },
      { do: 'takeDown', ped: 'thief', text: 'Stop the thief', time: 150 },
      { do: 'goto', to: { ped: 'thief' }, r: 25, text: 'Grab the bag' },
      { do: 'goto', to: 'depot', r: 60, text: 'Bring the bag back to Marco' },
      { do: 'talk', lines: [['Marco', "That's everything. Nice.", 2.2]] },
      { do: 'reward', money: 400 },
    ],
  },
  {
    id: 'm3', title: 'Heat on Sunset', giver: 'Tess', start: 'school',
    steps: [
      { do: 'talk', lines: [['Tess', "There's a red coupe parked on Sunset that owes us money.", 3], ['Tess', 'Take it to the shop off Stanford Ranch. Lose any cops first.', 3]] },
      { do: 'spawnCar', id: 'coupe', kind: 'sports', at: 'sunset', color: '#b3121c' },
      { do: 'enterCar', car: 'coupe', text: 'Steal the red coupe on Sunset Boulevard' },
      { do: 'wanted', stars: 2, why: 'The owner called it in' },
      { do: 'loseCops', text: 'Lose the cops' },
      { do: 'deliverCar', car: 'coupe', to: 'stanford', r: 70, text: 'Deliver the coupe to the shop on Stanford Ranch Road' },
      { do: 'talk', lines: [['Tess', "Clean work. That's how it's done.", 2.4]] },
      { do: 'reward', money: 900 },
    ],
  },
];

export function placePoint(c: City, name: string): { x: number; y: number; a: number } {
  const p = PLACES[name];
  const w = c.world;
  if (!p || p === 'spawn') return { x: w.spawn.x, y: w.spawn.y, a: w.spawn.a };
  const id = w.names.indexOf(p[0]);
  const edges = w.edges.filter((e) => e.name === id);
  if (!edges.length) return { x: w.spawn.x, y: w.spawn.y, a: w.spawn.a };
  const e = edges[Math.min(p[1], edges.length - 1)];
  const out = { x: 0, y: 0, a: 0, h: 0 };
  edgePoint(e, e.len / 2, e.w / 2 + 3, out); // on the sidewalk
  return { x: out.x, y: out.y, a: out.a };
}

function resolve(c: City, m: MissionState, ref: PlaceRef) {
  if (typeof ref === 'string') return placePoint(c, ref);
  if ('ped' in ref) { const p = c.peds.find((q) => q.id === m.peds[ref.ped]); return p ? { x: p.x, y: p.y, a: p.a } : null; }
  const k = c.cars.find((q) => q.id === m.cars[ref.car]);
  return k ? { x: k.x, y: k.y, a: k.a } : null;
}

/** Start markers of missions the player can take now (next not-done mission per giver order). */
export function availableMissions(c: City) {
  if (c.mission || !c.world.frame.home) return []; // the story plays in Rocklin
  const next = MISSIONS.find((m) => !c.done.includes(m.id));
  return next ? [{ m: next, at: placePoint(c, next.start) }] : [];
}

function fail(c: City, why: string) {
  const m = c.mission!;
  for (const id of Object.values(m.peds)) { const p = c.peds.find((q) => q.id === id); if (p) p.gone = true; }
  toast(c, `Mission failed: ${why}`);
  c.mission = null;
}

export function stepMission(c: City, dt: number) {
  const pl = c.player;
  if (!c.mission) {
    for (const { m, at } of availableMissions(c)) {
      if (Math.hypot(pl.x - at.x, pl.y - at.y) < 45 && !playerCar(c) && c.stars === 0 && c.status === 'play') {
        c.mission = { id: m.id, step: 0, t: 0, peds: {}, cars: {}, target: null, objective: '', line: null };
        toast(c, m.title);
      }
    }
    return;
  }
  const ms = c.mission, def = MISSIONS.find((m) => m.id === ms.id)!;
  if (c.status !== 'play') { fail(c, c.status === 'busted' ? 'busted' : 'wasted'); return; }
  const st = def.steps[ms.step];
  if (!st) { c.done.push(ms.id); toast(c, `${def.title} — complete`); c.mission = null; return; }
  ms.t += dt;
  const next = () => { ms.step++; ms.t = 0; ms.target = null; ms.objective = ''; ms.line = null; };
  const pp = playerCar(c) ?? pl;
  switch (st.do) {
    case 'talk': {
      let acc = 0;
      for (const [who, text, secs] of st.lines) { acc += secs; if (ms.t < acc) { ms.line = { who, text }; return; } }
      next(); return;
    }
    case 'spawnPed': {
      const at = resolve(c, ms, st.at)!;
      const p: Ped = { id: c.nextId++, x: at.x, y: at.y, a: at.a, e: 0, dir: 1, s: 0, side: 1, speed: 0, state: st.flee ? 'flee' : 'idle',
        t: st.flee ? 999 : 9999, vx: Math.cos(at.a), vy: Math.sin(at.a), anim: 0, act: st.flee ? 'none' : 'phone', mission: true };
      c.peds.push(p); ms.peds[st.id] = p.id; next(); return;
    }
    case 'spawnCar': {
      const at = resolve(c, ms, st.at)!;
      const k = spawnCar(c, st.kind, st.color ?? '#d9dde1', at.x, at.y, at.a, 'none');
      k.kept = true; ms.cars[st.id] = k.id; next(); return;
    }
    case 'goto': case 'deliverCar': {
      if (st.do === 'deliverCar') {
        const k = c.cars.find((q) => q.id === ms.cars[st.car]);
        if (!k || k.health <= 0) { fail(c, 'the car was wrecked'); return; }
        if (playerCar(c) !== k) { ms.objective = 'Get back in the car'; ms.target = { x: k.x, y: k.y }; return; }
      }
      const at = resolve(c, ms, st.to);
      if (!at) { fail(c, 'they got away'); return; }
      ms.target = { x: at.x, y: at.y }; ms.objective = st.text;
      if (st.do === 'goto' && st.time && ms.t > st.time) { fail(c, 'out of time'); return; }
      if (Math.hypot(pp.x - at.x, pp.y - at.y) < (st.r ?? 40) && (st.do !== 'deliverCar' || c.stars === 0)) next();
      else if (st.do === 'deliverCar' && c.stars > 0) ms.objective = 'Lose the cops before the drop-off';
      return;
    }
    case 'enterCar': {
      const k = c.cars.find((q) => q.id === ms.cars[st.car]);
      if (!k || k.health <= 0) { fail(c, 'the car was wrecked'); return; }
      ms.target = { x: k.x, y: k.y }; ms.objective = st.text;
      if (playerCar(c) === k) next();
      return;
    }
    case 'takeDown': {
      const p = c.peds.find((q) => q.id === ms.peds[st.ped]);
      if (!p) { fail(c, 'they got away'); return; }
      if (p.state !== 'down' && p.state !== 'flee') { p.state = 'flee'; p.t = 999; } // keeps running
      ms.target = { x: p.x, y: p.y }; ms.objective = st.text;
      if (st.time && ms.t > st.time) { fail(c, 'they got away'); return; }
      // shot, run over, or tackled (catch up on foot)
      if (!playerCar(c) && p.state !== 'down' && Math.hypot(pl.x - p.x, pl.y - p.y) < 12) { p.state = 'down'; p.t = 60; p.vx = Math.cos(pl.a) * 60; p.vy = Math.sin(pl.a) * 60; }
      if (p.state === 'down') next();
      return;
    }
    case 'wanted': crime(c, st.stars, st.why); next(); return;
    case 'loseCops': ms.objective = st.text; if (c.stars === 0) next(); return;
    case 'reward': c.money += st.money; toast(c, `+$${st.money}`); next(); return;
  }
}
