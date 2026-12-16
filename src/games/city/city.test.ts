import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld, heightAt, onRoad, treesOffRoads, type RawWorld } from './rocklin';
import { flat } from './dents';
import { NO_INPUT, addSeat, asSeat, createCity, crime, crush, damage, insideBuilding, playerCar, removeSeat, seatPos, step, witness, type Input } from './sim';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));

describe('Rocklin world', () => {
  it('has the real city in it', () => {
    expect(world.edges.length).toBeGreaterThan(8000);
    expect(world.buildings.length).toBeGreaterThan(20000);
    for (const n of ['Sunset Boulevard', 'Pacific Street', 'Rocklin Road', 'Stanford Ranch Road', 'Sierra College Boulevard']) expect(world.names).toContain(n);
  });
  it('has hills', () => {
    const hs = world.nodes.map((n) => heightAt(world, n.x, n.y));
    expect(Math.max(...hs) - Math.min(...hs)).toBeGreaterThan(500); // > 50 m of relief
  });
  it('starts the player on a street, not in a building', () => {
    expect(insideBuilding({ world } as never, world.spawn.x, world.spawn.y)).toBe(false);
  });
});

describe('Sunset City sim on Rocklin', () => {
  it('fills the streets and traffic stays on the road for a minute', () => {
    const c = createCity(world, 7);
    for (let i = 0; i < 60 * 60; i++) step(c, NO_INPUT);
    const ai = c.cars.filter((k) => k.driver === 'ai');
    expect(ai.length).toBeGreaterThan(20);
    expect(c.peds.length).toBeGreaterThan(30);
    expect(ai.filter((k) => !onRoad(world, k.x, k.y)).length).toBeLessThanOrEqual(ai.length * 0.15);
    expect(ai.filter((k) => insideBuilding(c, k.x, k.y)).length).toBe(0);
    expect(ai.filter((k) => Math.hypot(k.vx, k.vy) > 20).length).toBeGreaterThan(ai.length * 0.3);
  });

  it('lets the player get in a car and drive it', () => {
    const c = createCity(world, 3);
    const target = c.cars[0];
    for (let i = 0; i < 900 && Math.hypot(target.x - c.player.x, target.y - c.player.y) > 30; i++) {
      step(c, { ...NO_INPUT, x: target.x - c.player.x, y: target.y - c.player.y });
    }
    step(c, { ...NO_INPUT, enter: true } as Input);
    expect(c.player.board).not.toBeNull(); // walks to the door, opens it, climbs in
    for (let i = 0; i < 60 * 4 && !playerCar(c); i++) step(c, NO_INPUT);
    const car = playerCar(c);
    expect(car).not.toBeNull();
    const x0 = car!.x, y0 = car!.y;
    for (let i = 0; i < 120; i++) step(c, { ...NO_INPUT, gas: 1 });
    expect(Math.hypot(car!.x - x0, car!.y - y0)).toBeGreaterThan(120);
  });

  it('sends police after a wanted player and busts them (not runs them over) when they stop', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const c = createCity(world, seed);
      crime(c, 1, 'test');
      for (let i = 0; i < 60 * 90 && c.status === 'play'; i++) {
        step(c, NO_INPUT);
        c.coolT = 0;
      }
      expect(c.status, `seed ${seed}`).toBe('busted');
    }
  }, 60000);

  it('shooting a pedestrian drops them, and a witness gets you a star', () => {
    const c = createCity(world, 9);
    for (let i = 0; i < 30; i++) step(c, NO_INPUT);
    const [p, w] = c.peds.filter((q) => q.state !== 'down');
    c.player.x = p.x - 40; c.player.y = p.y; p.speed = 0;
    w.x = c.player.x - 25; w.y = c.player.y + 5; w.state = 'idle'; w.t = 30; // a bystander right behind you
    c.cars = c.cars.filter((k) => Math.hypot(k.x - c.player.x, k.y - c.player.y) > 300); // nobody gets run over mid-test
    step(c, { ...NO_INPUT, fire: true, aim: Math.atan2(p.y - c.player.y, p.x - c.player.x) });
    expect(c.peds.some((q) => q.state === 'down')).toBe(true);
    for (let i = 0; i < 60 * 7; i++) step(c, NO_INPUT);
    expect(c.stars).toBeGreaterThan(0);
  });
});

describe('Crash damage', () => {
  it('dents, knocks bumpers off, then burns and explodes', () => {
    const c = createCity(world, 3);
    for (let i = 0; i < 30; i++) step(c, NO_INPUT);
    const car = c.cars.find((k) => k.driver === 'ai')!;
    const fx = Math.cos(car.a), fy = Math.sin(car.a);
    const nose = { x: car.x + fx * 26, y: car.y + fy * 26 };
    const ped = c.peds.find((p) => p.state !== 'down');
    if (ped) { ped.x = car.x + 50; ped.y = car.y; }
    crush(c, car, 'wall', flat(20, 20), nose.x, nose.y, -fx, -fy, 240);
    expect(car.dents!.length).toBe(1);
    expect((car.lost ?? 0) & 1).toBe(1);
    expect(c.debris.length).toBeGreaterThan(0);
    damage(c, car, 100);
    for (let i = 0; i < 60 * 8; i++) step(c, NO_INPUT);
    expect(car.burnt).toBe(true);
    expect(c.blasts.length).toBe(1);
    if (ped && Math.hypot(ped.x - car.x, ped.y - car.y) < 140) expect(ped.state).toBe('down');
  });
});

describe('Witnesses', () => {
  it('a crime nobody sees gives no stars; a witness call does, unless the witness is stopped', () => {
    const c = createCity(world, 4);
    for (let i = 0; i < 30; i++) step(c, NO_INPUT);
    c.cars = c.cars.filter((k) => k.driver !== 'police');
    const keep = c.peds;
    c.peds = [];
    witness(c, c.player.x, c.player.y, 1, 'test');
    expect(c.calls.length).toBe(0);
    c.peds = keep;
    const p = c.peds.find((q) => q.state !== 'down')!;
    p.x = c.player.x + 30; p.y = c.player.y;
    witness(c, c.player.x, c.player.y, 1, 'test');
    expect(c.calls.length).toBe(1);
    const call = c.calls[0];
    c.peds.find((q) => q.id === call.w)!.state = 'down'; // stop whoever actually made the call
    c.t = call.t + 1;
    step(c, NO_INPUT);
    expect(c.stars, c.toasts.map((t) => (t as { text?: string }).text ?? String(t)).join('|')).toBe(0);
  });
});

describe('Missions', () => {
  it('plays all three story missions start to finish', async () => {
    const { MISSIONS, placePoint } = await import('./missions');
    const c = createCity(world, 11);
    const run = (n: number) => { for (let i = 0; i < n; i++) { step(c, NO_INPUT); c.coolT = 0; } };
    const goTo = (x: number, y: number) => { const pc = playerCar(c); if (pc) { pc.x = x; pc.y = y; pc.vx = pc.vy = 0; } c.player.x = x; c.player.y = y; };
    for (const m of MISSIONS) {
      if (c.done.includes(m.id)) continue; // already chained straight on from the previous one
      c.cars = c.cars.filter((k) => k.driver !== 'police'); c.stars = 0;
      const pc = playerCar(c); if (pc) { step(c, { ...NO_INPUT, enter: true } as Input); }
      for (let i = 0; i < 600 && c.status !== 'play'; i++) step(c, NO_INPUT);
      const s = placePoint(c, m.start); goTo(s.x, s.y);
      c.cars = c.cars.filter((k) => k.driver === 'player' || Math.hypot(k.x - s.x, k.y - s.y) > 250); run(2);
      expect(c.mission?.id, `${m.id} status=${c.status} stars=${c.stars} car=${c.player.car} d=${Math.hypot(c.player.x - s.x, c.player.y - s.y).toFixed(0)} board=${!!c.player.board} done=${c.done}`).toBe(m.id);
      for (let guard = 0; guard < 400 && c.mission; guard++) {
        const ms = c.mission;
        const st = MISSIONS.find((q) => q.id === ms.id)!.steps[ms.step];
        if (st?.do === 'enterCar' && ms.target && !c.player.board) { goTo(ms.target.x + 25, ms.target.y); step(c, { ...NO_INPUT, enter: true } as Input); run(200); continue; }
        if (st?.do === 'loseCops') { c.stars = 0; run(2); continue; }
        if (ms.target) goTo(ms.target.x, ms.target.y);
        run(30);
      }
      expect(c.done, m.id + ' ' + c.toasts.map((t) => (t as { text?: string }).text ?? t).join('|')).toContain(m.id);
    }
    expect(c.money).toBeGreaterThan(500 + 250 + 400);
  }, 60000);
});

describe('2D map judgements', () => {
  it('fills a real parking lot with parked cars in stall rows', () => {
    const lots = JSON.parse(readFileSync('public/city/v1/lots.json', 'utf8')) as { id: number; pts: number[] }[];
    const c = createCity(world, 12);
    c.world.lots = lots;
    // stand in the middle of the biggest lot
    const big = lots.map((l) => ({ l, n: l.pts.length })).sort((a, b) => b.n - a.n)[0].l;
    let cx = 0, cy = 0; for (let i = 0; i < big.pts.length; i += 2) { cx += big.pts[i]; cy += big.pts[i + 1]; }
    c.player.x = cx / (big.pts.length / 2); c.player.y = cy / (big.pts.length / 2);
    for (let i = 0; i < 90; i++) step(c, NO_INPUT);
    const lotCars = c.cars.filter((k) => k.lot !== undefined);
    expect(lotCars.length).toBeGreaterThan(5);
    c.world.lots = [];
  });
});

describe('Traffic', () => {
  it('cars do not drive through each other at junctions, and traffic keeps flowing', () => {
    const c = createCity(world, 21);
    let overlaps = 0;
    const start = new Map<number, [number, number]>();
    for (let i = 0; i < 60 * 60; i++) {
      step(c, NO_INPUT);
      if (i === 600) for (const k of c.cars) if (k.driver === 'ai') start.set(k.id, [k.x, k.y]);
      if (i % 30 !== 0) continue;
      const ai = c.cars.filter((k) => k.driver === 'ai' && Math.hypot(k.vx, k.vy) > 20);
      for (let a = 0; a < ai.length; a++) for (let b = a + 1; b < ai.length; b++) {
        const A = ai[a], B = ai[b];
        if (Math.abs(Math.cos(A.a - B.a)) > 0.8) continue; // same/opposite direction: lanes keep them apart
        if (Math.hypot(A.x - B.x, A.y - B.y) < 14) overlaps++;
      }
    }
    expect(overlaps).toBeLessThanOrEqual(2);
    // still moving: most cars that existed at 10 s have travelled somewhere since
    let moved = 0, n = 0;
    for (const k of c.cars) { const s0 = start.get(k.id); if (!s0) continue; n++; if (Math.hypot(k.x - s0[0], k.y - s0[1]) > 200) moved++; }
    expect(moved / Math.max(1, n)).toBeGreaterThan(0.5);
  }, 120000);

  it('plants no tree in a street, and loses few', () => {
    const w = { ...world, trees: world.trees.slice(), treeH: new Float32Array(world.trees.length / 3) }, n = w.trees.length;
    treesOffRoads(w);
    let bad = 0;
    for (let i = 0; i < w.trees.length; i += 3) if (onRoad(w, w.trees[i], w.trees[i + 1])) bad++;
    expect(bad).toBe(0);
    expect(w.trees.length).toBeGreaterThan(n * 0.97);
    expect(w.treeH.length).toBe(w.trees.length / 3);
  });

  it('split-screen: four players each move on their own, share the wanted level, and a fallen one comes back beside a friend', () => {
    const c = createCity(world, 5);
    for (let i = 0; i < 30; i++) step(c, NO_INPUT);
    expect([addSeat(c), addSeat(c), addSeat(c), addSeat(c)]).toEqual([1, 2, 3, -1]);
    for (const s of c.seats) expect(insideBuilding(c, s.player.x, s.player.y)).toBe(false);
    c.cars = c.cars.filter((k) => Math.hypot(k.x - c.player.x, k.y - c.player.y) > 400); // nobody gets run over mid-test
    const start = c.seats.map((_, i) => ({ ...seatPos(c, i) }));
    const walk: Input = { ...NO_INPUT, x: 1, y: 0 };
    for (let i = 0; i < 60; i++) step(c, [NO_INPUT, walk, NO_INPUT]); // player 4 has no input this tick: stands still
    expect(c.seat).toBe(0);
    const moved = c.seats.map((_, i) => Math.hypot(seatPos(c, i).x - start[i].x, seatPos(c, i).y - start[i].y));
    expect(moved[0]).toBeLessThan(1);
    expect(moved[1]).toBeGreaterThan(25); // about 5 m in a second
    expect(moved[2]).toBeLessThan(1);
    expect(moved[3]).toBeLessThan(1);
    // each has their own health; the stars are everyone's
    crime(c, 2, 'test');
    asSeat(c, 2, () => { c.player.health = -10; });
    step(c, [NO_INPUT, NO_INPUT, NO_INPUT, NO_INPUT]);
    asSeat(c, 2, () => expect(c.status).toBe('wasted'));
    expect(c.status).toBe('play');
    for (let i = 0; i < 60 * 4; i++) step(c, [NO_INPUT, NO_INPUT, NO_INPUT, NO_INPUT]);
    asSeat(c, 2, () => { expect(c.status).toBe('play'); expect(c.player.health).toBe(100); });
    expect(c.stars).toBeGreaterThan(0); // a friend still playing: the chase goes on
    const p1 = seatPos(c, 0), p3 = seatPos(c, 2);
    expect(Math.hypot(p1.x - p3.x, p1.y - p3.y)).toBeLessThan(1300);
    removeSeat(c, 3);
    expect(c.seats.length).toBe(3);
  });
});
