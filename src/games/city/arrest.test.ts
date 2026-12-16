import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld, type RawWorld } from './rocklin';
import { addSeat, createCity, NO_INPUT, spawnCar, step, useSeat, type City, type Input } from './sim';

const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));

/** One star, on foot, with a patrol car pulled up beside you and nobody else about. */
function chase(seed = 1, far = 120): City {
  const c = createCity(world, seed);
  for (let i = 0; i < 10; i++) step(c, NO_INPUT);
  const pl = c.player;
  c.cars = []; c.peds = [];
  const k = spawnCar(c, 'police', '#111111', pl.x + Math.cos(world.spawn.a) * far, pl.y + Math.sin(world.spawn.a) * far, world.spawn.a, 'police');
  k.kept = true; c.stars = 1; c.lkp = { x: pl.x, y: pl.y }; c.seenT = 0;
  return c;
}
const run = (c: City, secs: number, input: (i: number) => Input, until: () => boolean) => { let i = 0; for (; i < secs * 60 && !until(); i++) { step(c, input(i)); c.coolT = 0; } return i / 60; };

describe('Being arrested', () => {
  it('takes an officer: they get out, cuff you, walk you to the car and drive you off', () => {
    const c = chase(), seen = new Set<string>();
    let nearest = 1e9;
    const t = run(c, 60, () => { if (c.player.nab) seen.add(c.player.nab.phase); const p = c.peds.find((q) => q.id === c.player.nab?.cop); if (p && c.player.nab!.phase === 'grab') nearest = Math.min(nearest, Math.hypot(p.x - c.player.x, p.y - c.player.y)); return NO_INPUT; }, () => c.status === 'busted');
    expect(c.status).toBe('busted');
    expect([...seen]).toEqual(['grab', 'walk', 'in']);
    expect(nearest).toBeLessThan(8); // hands on
    expect(t).toBeGreaterThan(5);
    const k = c.cars.find((q) => q.id === c.player.nab!.car)!, x = k.x, y = k.y;
    run(c, 4.5, () => NO_INPUT, () => false);
    expect(Math.hypot(c.player.x - k.x, c.player.y - k.y)).toBeLessThan(8); // in the back of it
    expect(Math.hypot(k.x - x, k.y - y)).toBeGreaterThan(30); // and away
    run(c, 3, () => NO_INPUT, () => c.status === 'play');
    expect(c.status).toBe('play'); expect(c.player.nab).toBeUndefined(); expect(c.stars).toBe(0);
    run(c, 5, () => NO_INPUT, () => false); // and everything is still somewhere
    expect([c.player, ...c.cars, ...c.peds].every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))).toBe(true);
  });

  it('nobody is busted by a patrol car alone', () => {
    const c = chase(2, 60);
    for (let i = 0; i < 60 * 12; i++) { step(c, NO_INPUT); c.peds = c.peds.filter((p) => p.cop === undefined); c.coolT = 0; }
    expect(c.status).toBe('play');
  });

  it('mashing a button breaks free, and costs a star; holding it down does not', () => {
    const c = chase(3);
    run(c, 40, () => NO_INPUT, () => !!c.player.nab);
    expect(c.player.nab).toBeDefined();
    run(c, 5, (i) => ({ ...NO_INPUT, jump: i % 8 < 4 }), () => !c.player.nab);
    expect(c.player.nab).toBeUndefined(); expect(c.status).toBe('play'); expect(c.stars).toBe(2);
    const d = chase(3);
    run(d, 40, () => NO_INPUT, () => !!d.player.nab);
    run(d, 30, () => ({ ...NO_INPUT, sprint: true }), () => d.status === 'busted');
    expect(d.status).toBe('busted');
  });

  it('you can run from them', () => {
    const c = chase(4);
    run(c, 40, () => NO_INPUT, () => c.peds.some((p) => p.cop !== undefined && Math.hypot(p.x - c.player.x, p.y - c.player.y) < 60));
    const a = world.spawn.a + Math.PI;
    run(c, 3, () => ({ ...NO_INPUT, x: Math.cos(a), y: Math.sin(a), sprint: true }), () => !!c.player.nab);
    expect(c.player.nab).toBeUndefined();
  });

  it('in a stopped car they come to the door and pull you out first; at speed they can’t', () => {
    const c = chase(5, 160), pl = c.player, k = spawnCar(c, 'sedan', '#888888', pl.x, pl.y, world.spawn.a, 'player');
    pl.car = k.id; k.kept = true;
    const seen: string[] = [];
    run(c, 60, () => { const n = pl.nab; if (n && seen[seen.length - 1] !== n.phase) seen.push(n.phase); return NO_INPUT; }, () => c.status === 'busted');
    expect(seen).toEqual(['pull', 'grab', 'walk', 'in']);
    expect(k.driver).toBe('none');
  });

  it('with two stars they shoot, until you give yourself up', () => {
    const c = chase(6); c.stars = 2;
    const pl = c.player;
    const at = () => c.shots.some((s) => s.cop);
    let shot = false;
    run(c, 25, (i) => { shot ||= at(); pl.health = 100; return { ...NO_INPUT, x: Math.cos(i / 20) * 0.6, y: Math.sin(i / 20) * 0.6 }; }, () => shot);
    expect(shot).toBe(true);
    run(c, 2, () => NO_INPUT, () => (pl.give ?? 0) > 1.3);
    shot = false;
    run(c, 30, () => { pl.health = 100; shot ||= at(); return NO_INPUT; }, () => !!pl.nab);
    expect(shot).toBe(false); expect(pl.nab).toBeDefined();
  });

  it('split-screen: knocking the officer down sets your friend free', () => {
    const c = chase(7); addSeat(c);
    run(c, 40, () => NO_INPUT, () => c.seats.some((q) => q.player.nab?.phase === 'walk'));
    const i = c.seats.findIndex((q) => q.player.nab), p = c.peds.find((q) => q.id === c.seats[i].player.nab!.cop)!;
    p.state = 'down'; p.t = 8;
    step(c, [NO_INPUT, NO_INPUT]);
    useSeat(c, 0);
    expect(c.seats[i].player.nab).toBeUndefined(); expect(c.seats[i].status).toBe('play');
  });
});
