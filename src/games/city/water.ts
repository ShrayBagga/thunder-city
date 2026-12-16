/** Rivers, lakes and the sea: cars sink, people swim. Bridges, piers and islands are solid. */
import { inPoly, insideAnyBuilding, roadAt, type World } from './rocklin';
import { MODELS, toast, type City } from './sim';

interface Shore { x0: number; y0: number; x1: number; y1: number; ring: Float32Array; by: 1 | -1 }
const shores = new WeakMap<World, Shore[]>();
function shoresOf(w: World) {
  let l = shores.get(w);
  if (!l) {
    l = [];
    for (const [rings, by] of [[w.water, 1], [w.islands, -1]] as [Float32Array[], 1 | -1][]) for (const ring of rings) {
      const s: Shore = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, ring, by };
      let area = 0;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        s.x0 = Math.min(s.x0, ring[i]); s.x1 = Math.max(s.x1, ring[i]); s.y0 = Math.min(s.y0, ring[i + 1]); s.y1 = Math.max(s.y1, ring[i + 1]);
        area += (ring[j] - ring[i]) * (ring[j + 1] + ring[i + 1]);
      }
      if (by < 0 || Math.abs(area) > 40000) l.push(s); // nobody sinks in a puddle (under 200 m²)
    }
    shores.set(w, l);
  }
  return l;
}

/** Is this deep water? `layer` 1 = up on a bridge. */
export function inWater(w: World, x: number, y: number, layer = 0): boolean {
  let n = 0;
  for (const s of shoresOf(w)) if (x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1 && inPoly(s.ring, x, y)) n += s.by;
  if (n <= 0) return false;
  const r = roadAt(w, x, y, layer, 14);
  if (r && (layer === 1 || !r.edge.bridge)) return false;
  return !insideAnyBuilding(w, x, y); // a pier's buildings
}

/** Seconds a car stays up before it goes under, and when it is gone. */
const FLOATS = 1.4, GONE = 9;
/** How deep a car has sunk, game units. */
export const sunk = (wet: number | undefined) => (wet ? 5 + Math.max(0, wet - FLOATS) * 6 : 0);

export function stepWater(c: City, dt: number) {
  const w = c.world, beat = Math.floor(c.t / dt);
  // every player's car (split-screen: up to four)
  const mine = new Map<number, City['player']>();
  for (const q of c.seats) if (q.player.car >= 0) mine.set(q.player.car, q.player);
  for (const k of c.cars) {
    const me = mine.get(k.id);
    if (k.driver === 'ai' || (!me && (beat + k.id) % 12)) { if (!k.wet) continue; } // cars in the traffic keep to the streets
    else if (!k.wet) { if (Math.hypot(k.vx, k.vy) < 3 || !inWater(w, k.x, k.y, k.layer)) continue; k.wet = 0.01; if (me) toast(c, 'Your car is sinking!'); }
    else if (k.wet < FLOATS && !inWater(w, k.x, k.y, k.layer)) { k.wet = undefined; continue; } // it rolled through the edge
    k.wet! += dt;
    const drag = Math.exp(-dt * (k.wet! < FLOATS ? 1.6 : 4));
    k.vx *= drag; k.vy *= drag; k.yaw = (k.yaw ?? 0) * drag;
    if (me && sunk(k.wet) > MODELS[k.kind].w * 0.9) { k.driver = 'none'; me.car = -1; me.lastCar = k.id; } // you swim out
    if (k.wet! > GONE && !me) k.gone = true;
  }
  for (const { player: pl } of c.seats) {
    const plane = pl.plane >= 0 ? c.planes.find((p) => p.id === pl.plane) : undefined;
    if (plane?.ground && inWater(w, plane.x, plane.y)) { // a plane without floats
      c.planes = c.planes.filter((p) => p !== plane); pl.plane = -1;
      c.crashes.push({ x: plane.x, y: plane.y, power: 0.6 }); toast(c, 'The plane sank. Swim for the shore!');
    }
    const was = pl.swim;
    pl.swim = pl.car < 0 && pl.plane < 0 && pl.z <= 0 && inWater(w, pl.x, pl.y, pl.layer);
    if (pl.swim && !was) { pl.board = null; c.crashes.push({ x: pl.x, y: pl.y, power: 0.1 }); }
  }
}
