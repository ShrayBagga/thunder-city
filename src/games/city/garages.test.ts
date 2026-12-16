import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld, insideAnyBuilding, type RawWorld } from './rocklin';
import { GARAGES, garageHint, garagesOf, type Garage } from './garages';
import { addHomes, planOf } from './homes';
import { toRoom } from './shops';
import { HYPER, MODELS, NO_INPUT, createCity, playerCar, step, type City, type Input } from './sim';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));

/** A quiet game (nobody else about) with the player out on the drive, in front of door i. */
function at(g: Garage, i: number, u = 45) {
  const c = createCity(world), p = g.at(u, g.mid(i));
  c.player.x = p.x; c.player.y = p.y;
  return c;
}
const run = (c: City, t: number, input: Partial<Input> = {}) => { for (let i = 0; i < t * 60; i++) { c.peds = []; c.cars = c.cars.filter((k) => k.garage !== undefined || k.driver === 'player'); step(c, { ...NO_INPUT, ...input }); } };
const press = (c: City, input: Partial<Input>) => step(c, { ...NO_INPUT, ...input });
const where = (c: City, g: Garage) => g.local(c.player.x, c.player.y);

describe('garages that open', () => {
  it('only where the rebuilt blocks stand', () => {
    expect(garagesOf(world)).toHaveLength(0);
    world.rebuilt = () => true; // (in a rebuilt block there are only these)
    world.spotCars = new Map(GARAGES.map((g) => [g.block!, []]));
    expect(garagesOf(world)).toHaveLength(GARAGES.length);
  });

  GARAGES.forEach((spec, n) => spec.cars.forEach((kind, i) => it(`${spec.block}/${spec.wall} door ${i + 1}: opens, lets you in${kind ? `, and the ${kind} drives out` : ''}`, () => {
    const g = garagesOf(world)[n], c = at(g, i), inward = { x: -g.ux, y: -g.uy };
    run(c, 0.2);
    // shut: you stop at the door
    run(c, 2, inward);
    expect(where(c, g).u).toBeGreaterThan(0); expect(where(c, g).u).toBeLessThan(14);
    expect(garageHint(c)).toBe('open the garage');
    press(c, { use: true });
    run(c, 2.6);
    expect(g.doors[i].open).toBe(1);
    if (!kind) {
      run(c, 2, inward);
      expect(where(c, g).u).toBeLessThan(-35); // walked to the cabinets, and no further
      expect(where(c, g).u).toBeGreaterThan(-g.deep + 5);
      expect(insideAnyBuilding(world, c.player.x, c.player.y)).toBeNull();
      run(c, 2, { x: g.ux, y: g.uy });
      expect(where(c, g).u).toBeGreaterThan(40);
      return;
    }
    const car = c.cars.find((k) => k.garage === g.id && k.kind === kind && Math.abs(g.local(k.x, k.y).v - g.mid(i)) < 12)!;
    expect(car).toBeTruthy();
    // beside it, in, and out onto the drive
    const p = g.at(-20, g.mid(i) + (MODELS[kind].w / 2 + 5)); c.player.x = p.x; c.player.y = p.y;
    press(c, { enter: true });
    run(c, 2.5);
    expect(playerCar(c)?.id).toBe(car.id);
    const health = car.health;
    run(c, 2.4, { gas: 0.7 });
    expect(g.local(car.x, car.y).u).toBeGreaterThan(60);
    expect(car.health).toBe(health); // without touching the door's sides
    expect(car.garage).toBeUndefined();
  })));

  it('a shut door keeps you in, too: walking, sprinting, and squeezing past the cars', () => {
    for (const g of garagesOf(world).filter((q) => !q.found)) g.doors.forEach((d, i) => { // (the others: photoDoors.test.ts)
      for (const sprint of [false, true]) for (const dv of [-0.45, 0, 0.45]) {
        const c = at(g, i), p = g.at(-14, g.mid(i) + dv * (d.v1 - d.v0)); c.player.x = p.x; c.player.y = p.y;
        for (const side of [0, 0.6, -0.6]) run(c, 0.7, { x: Math.cos(g.a + side), y: Math.sin(g.a + side), sprint });
        expect(where(c, g).u, `${g.spec.block}/${g.spec.wall} door ${i + 1}`).toBeLessThan(0);
      }
    });
  });

  it('shuts again, but never on somebody', () => {
    const g = garagesOf(world)[0], c = at(g, 1, 12);
    run(c, 0.1); press(c, { use: true }); run(c, 2.6);
    const p = g.at(0, g.mid(1)); c.player.x = p.x; c.player.y = p.y;
    press(c, { use: true }); run(c, 3);
    expect(g.doors[1].open).toBeGreaterThan(0.9);
    const o = g.at(20, g.mid(1)); c.player.x = o.x; c.player.y = o.y;
    press(c, { use: true }); run(c, 3);
    expect(g.doors[1].open).toBe(0);
  });

  it('the house and its garage lead into each other', () => {
    const g = garagesOf(world)[0], c = at(g, 0);
    addHomes(c);
    run(c, 0.1);
    const s = c.shops.find((q) => q.key === GARAGES[0].home)!;
    expect(s).toBeTruthy();
    const p = g.at(-g.deep + 14, g.left + 12); c.player.x = p.x; c.player.y = p.y;
    expect(garageHint(c)).toBe('go into the house');
    press(c, { use: true });
    expect(c.player.shop).toBe(s.id);
    // in by the garage's own door: not at the front one, and not back out again
    const q = planOf(c, s), r = toRoom(s, c.player.x, c.player.y);
    expect(Math.hypot(r.x / 10 - q.door.u, r.y / 10 - q.door.v)).toBeGreaterThan(1.5);
    run(c, 0.3);
    expect(c.player.shop).toBe(s.id);
    // turn round and walk back: the garage with the cars in it
    const back = c.player.a + Math.PI;
    run(c, 1, { x: Math.cos(back), y: Math.sin(back) });
    expect(c.player.shop).toBeUndefined();
    expect(g.inside(c.player.x, c.player.y)).toBe(true);
  });

  it('every garage holds what its sign promises: hypercars in most', () => {
    expect(GARAGES.filter((g) => g.cars.some((k) => k && HYPER.has(k))).length).toBe(GARAGES.length);
  });
});
