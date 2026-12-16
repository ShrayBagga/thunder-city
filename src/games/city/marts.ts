/**
 * A Thunder Mart wherever there are streets: in every square of the map (about 1.9 km) where the map knows no shop, one
 * moves into a shop building by the road, or, where there is none, gets its own building beside a junction, with a bay
 * that opens (garages.ts). Where it goes depends only on the place, so it's there again next time.
 */
import { tileLat, tileLon, toLL, toXY } from './place';
import { addBuilding, buildingsNear, coverAt, edgePoint, heightAt, inPoly, roadAt, type World } from './rocklin';
import { garageSpot, luck } from './garageSpots';

/** Its own building: along the road, and deep (units). */
export const MART = { w: 160, d: 100, h: 42 };
export interface MartSpot { x: number; y: number; a: number; bld: number; lo: number; hi: number; /** How far in front of its door the street is. */ street: number }

/** A number, 0–1, for a spot on Earth. */
function lot(w: World, x: number, y: number) {
  const { lat, lon } = toLL(w.frame, x, y);
  let h = (Math.round(lat * 5e3) * 83492791) ^ (Math.round(lon * 5e3) * 19349663);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** How far straight ahead of (x, y) the kerb is. */
export function kerb(w: World, x: number, y: number, a: number, far: number): number | null {
  for (let d = 4; d < far; d += 6) if (roadAt(w, x + Math.cos(a) * d, y + Math.sin(a) * d, 0, 16)) return d;
  return null;
}

/** Is there room for a mart whose front stands at (x, y), facing a? */
function room(w: World, x: number, y: number, a: number) {
  const ux = Math.cos(a), uy = Math.sin(a), [x0, y0, x1, y1] = w.bounds, hs: number[] = [];
  for (let u = -MART.d - 14; u <= 34; u += 16) for (let v = -MART.w / 2 - 14; v <= MART.w / 2 + 14; v += 17) {
    const X = x + ux * u - uy * v, Y = y + uy * u + ux * v;
    if (X < x0 + 50 || X > x1 - 50 || Y < y0 + 50 || Y > y1 - 50 || w.rebuilt?.(X, Y)) return false;
    if (roadAt(w, X, Y, 0, 10)) return false;
    const c = coverAt(w, X, Y);
    if (c === 'water' || c === 'rail' || c === 'pitch') return false;
    if (u > -MART.d - 10) hs.push(heightAt(w, X, Y));
  }
  for (const b of buildingsNear(w, x - ux * 40, y - uy * 40, 130)) {
    for (let i = 0; i < b.pts.length; i += 2) { const dx = b.pts[i] - x, dy = b.pts[i + 1] - y, u = dx * ux + dy * uy, v = dy * ux - dx * uy; if (u > -MART.d - 18 && u < 60 && Math.abs(v) < MART.w / 2 + 14) return false; }
    if (inPoly(b.pts, x - ux * 50, y - uy * 50)) return false;
  }
  return Math.max(...hs) - Math.min(...hs) < 16;
}

/** The mart of map square (tx, ty): where its door is. Builds it if it needs a building. */
export function martFor(w: World, tx: number, ty: number, doorFor: (x: number, y: number) => MartSpot | null, salt = 9): MartSpot | null {
  const A = toXY(w.frame, tileLat(ty), tileLon(tx)), B = toXY(w.frame, tileLat(ty + 1), tileLon(tx + 1));
  const x0 = Math.min(A.x, B.x), x1 = Math.max(A.x, B.x), y0 = Math.min(A.y, B.y), y1 = Math.max(A.y, B.y), here = (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
  // a shop building by the road
  const cand = buildingsNear(w, (x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2).filter((b) => b.kind === 5 && !b.mart && here((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2)
    && Math.min(b.maxx - b.minx, b.maxy - b.miny) > 75 && Math.max(b.maxx - b.minx, b.maxy - b.miny) < 700 && !w.rebuilt?.((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2));
  for (const b of cand.map((q) => ({ q, k: luck(w, q, salt) })).sort((p, q) => p.k - q.k).slice(0, 12).map((p) => p.q)) {
    const d = doorFor((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2);
    if (!d || d.bld !== b.id || d.lo + d.hi < 80) continue;
    const s = kerb(w, d.x, d.y, d.a, 300);
    if (s !== null) return { ...d, street: s };
  }
  // its own, by a junction (else along a road)
  const P = { x: 0, y: 0, a: 0, h: 0 }, tries: { k: number; e: number; s: number }[] = [];
  for (const e of w.edges) {
    if (e.bridge || e.cls < 1 || e.cls > 5 || e.len < 300) continue;
    for (const [n, s] of [[e.a, 190], [e.b, e.len - 190]] as const) { const q = w.nodes[n]; if (here(q.x, q.y)) tries.push({ k: lot(w, q.x, q.y) + (q.edges.length > 2 ? 0 : 1) + (e.cls === 5 ? 0.3 : 0), e: e.id, s }); }
    if (e.len > 1500) { edgePoint(e, e.len / 2, 0, P); if (here(P.x, P.y)) tries.push({ k: 2 + lot(w, P.x, P.y), e: e.id, s: e.len / 2 }); }
  }
  if (salt !== 9) for (const t of tries) t.k = Math.floor(t.k) + ((t.k * 97 + salt * 0.37) % 1); // (another one's turn: not the mart's corner)
  tries.sort((p, q) => p.k - q.k);
  for (const t of tries.slice(0, 160)) for (const side of [1, -1]) for (const back of [75, 110]) {
    const e = w.edges[t.e], off = side * (e.w / 2 + back);
    edgePoint(e, t.s, off, P);
    const a = P.a + (side > 0 ? -Math.PI / 2 : Math.PI / 2); // facing the road
    if (!room(w, P.x, P.y, a)) continue;
    const ux = Math.cos(a), uy = Math.sin(a), at = (u: number, v: number): [number, number] => [P.x + ux * u - uy * v, P.y + uy * u + ux * v], W = MART.w / 2;
    const b = addBuilding(w, [...at(0, -W), ...at(0, W), ...at(-MART.d, W), ...at(-MART.d, -W)], MART.h);
    const g = garageSpot(w, b, true);
    // the bay at one end, the shop over the rest
    let v = 0, lo = W - 4, hi = W - 4;
    if (g) {
      const L = Math.hypot(g.c[0] - g.a[0], g.c[1] - g.a[1]), m = ((g.doors[0].v0 + g.doors[0].v1) * 5) / L;
      const bay = (g.a[0] + (g.c[0] - g.a[0]) * m - P.x) * -uy + (g.a[1] + (g.c[1] - g.a[1]) * m - P.y) * ux;
      v = bay > 0 ? (-W + bay - 27) / 2 : (W + bay + 27) / 2;
      lo = hi = (2 * W - (W - Math.abs(bay)) - 27) / 2 - 3;
    }
    const [x, y] = at(1.5, v);
    return { x, y, a, bld: b.id, lo, hi, street: kerb(w, x, y, a, 300) ?? back - 20 };
  }
  return null;
}
