import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld, type RawWorld } from './rocklin';
import { addHomes, cellOf, homeClear, planOf, stairT, type Plan } from './homes';
import type { City } from './sim';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));
const city = { world, shops: [], nextId: 1 } as unknown as City;
addHomes(city);
const home = city.shops[0];

const CH: Record<string, string> = { den: 'O', foyer: 'F', living: 'L', dining: 'D', family: 'R', kitchen: 'K', laundry: 'W', powder: 'p', garage: 'G', stair: 'S', hall: 'h', master: 'M', bed: 'B', bath: 'b', mbath: 'm', closet: 'c' };
/** The plan as text, front (the street) at the top, 25 cm a character. */
export function draw(p: Plan, f: number) {
  const rows: string[] = [];
  for (let u = p.us[p.nu] - 0.125; u > p.us[0]; u -= 0.25) {
    let row = '';
    for (let v = p.vs[0] + 0.125; v < p.vs[p.nv]; v += 0.25) {
      const k = cellOf(p, u, v), id = k < 0 ? -1 : p.own[f][k];
      if (id < 0) { row += ' '; continue; }
      const r = p.rooms[id];
      // walls: a dot where you can't stand
      row += homeClear(p, f, u, v) || (r.kind === 'stair') ? (CH[r.kind] ?? '?') : '·';
    }
    rows.push(row);
  }
  return rows.join('\n');
}

describe('a house you can walk into', () => {
  const p = planOf(city, home);
  it('lays out the measured house', () => {
    expect(home?.kind).toBe('home');
    console.log(`ROOMS ${p.rooms.map((r) => `${r.kind}${r.floor}:${r.area.toFixed(1)}`).join(' ')}`);
    console.log(`GROUND\n${draw(p, 0)}\nUPSTAIRS\n${draw(p, 1)}`);
    const n: Record<string, number> = {};
    for (const it of p.items) n[`${p.rooms[it.room].kind}:${it.piece}`] = (n[`${p.rooms[it.room].kind}:${it.piece}`] ?? 0) + 1;
    console.log(`FURNITURE ${p.items.length}: ${Object.entries(n).map(([k, c]) => (c > 1 ? `${k}×${c}` : k)).join(' ')}`);
    for (const k of ['living', 'family', 'kitchen', 'dining', 'garage', 'master', 'bath', 'mbath']) expect(p.rooms.some((r) => r.kind === k)).toBe(true);
    expect(p.stair).not.toBeNull();
  });
  it('can walk from the door to every room, and up the stairs', () => {
    // flood over a 20 cm lattice from inside the front door, through gaps and up and down the stairs
    const seen = new Set<number>(), key = (f: number, u: number, v: number) => (f * 2000 + Math.round(u * 5) + 1000) * 4000 + Math.round(v * 5) + 2000;
    const todo: [number, number, number][] = [[0, p.door.u - 0.5, p.door.v]];
    const reached = new Set<number>();
    while (todo.length) {
      const [f, u, v] = todo.pop()!, kk = key(f, u, v);
      if (seen.has(kk)) continue;
      seen.add(kk);
      const t = stairT(p, u, v), lv = t !== null ? (t > 0.5 ? 1 : 0) : f;
      if (!homeClear(p, lv, u, v)) continue;
      const c = cellOf(p, u, v);
      if (c >= 0 && p.own[lv][c] >= 0) reached.add(p.own[lv][c]);
      for (const [a, b] of [[0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]]) {
        const t2 = stairT(p, u + a, v + b), f2 = t2 !== null ? (t2 > 0.5 ? 1 : 0) : t !== null ? (t > 0.5 ? 1 : 0) : f;
        todo.push([f2, u + a, v + b]);
      }
    }
    const missed = p.rooms.filter((r) => r.cells.length && !reached.has(r.id)).map((r) => `${r.kind}${r.floor}`);
    expect(missed).toEqual([]);
  });
});
it('has room to stand and use everything you can use', () => {
  const p = planOf(city, home), stuck: string[] = [];
  for (const it of p.items) {
    if (!it.act) continue;
    // where it's used from: its front (a bed: anywhere round it), and how far away you can be
    const round = it.act === 'sleep' || it.act === 'sit', [u0, v0] = round ? [it.u, it.v] : [it.u + Math.cos(it.a) * it.d / 2, it.v + Math.sin(it.a) * it.d / 2];
    const reach = round ? Math.max(it.w, it.d) / 2 + (it.act === 'sleep' ? 0.7 : 0.6) : it.act === 'tv' ? 1.8 : 0.95;
    let ok = false;
    for (let r = 0.3; r <= reach && !ok; r += 0.1) for (let k = 0; k < 24 && !ok; k++) ok = homeClear(p, it.floor, u0 + Math.cos(k * Math.PI / 12) * r, v0 + Math.sin(k * Math.PI / 12) * r);
    if (!ok) stuck.push(`${p.rooms[it.room].kind}:${it.piece}`);
  }
  expect(stuck).toEqual([]);
  expect(new Set(p.items.map((i) => i.act)).size).toBeGreaterThanOrEqual(9); // sleep, tv, fridge, tap, shower, sit, stash, ammo, wash, vest
});
it('prints the doors', () => {
  const p = planOf(city, home);
  for (const w of p.walls) for (const h of w.holes) console.log(`HOLE f${w.floor} ${h.kind} ${w.lo >= 0 ? p.rooms[w.lo].kind : 'out'}|${w.hi >= 0 ? p.rooms[w.hi].kind : 'out'} ${(h.t1 - h.t0).toFixed(2)}`);
});
