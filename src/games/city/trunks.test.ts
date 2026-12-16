/** Trees are solid: cars stop or swing round them, people walk round them, bullets stop in them. */
import { readFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { buildWorld, type RawWorld } from './rocklin';
import { MODELS, NO_INPUT, createCity, spawnCar, step, type Ped } from './sim';
import { aroundTrunks, sidestep, steerRound, trunkAhead, Trunks } from './trunks';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld({ ...raw, buildings: [], trees: [] }, new Int16Array(hb.byteLength / 2)); // flat, no houses
const T = new Trunks(); world.trunks = T;
beforeEach(() => T.clear());

/** A car with you in it at (0, 0), heading along x, at `v`. */
function car(v: number, kind: keyof typeof MODELS = 'sedan') {
  const c = createCity(world, 1); c.rain = 0; c.cars = []; c.peds = [];
  const k = spawnCar(c, kind, '#fff', 0, 0, 0, 'player'); k.vx = v;
  c.player.car = k.id; c.player.x = 0; c.player.y = 0;
  return { c, k };
}
const go = (c: ReturnType<typeof car>['c'], secs: number, dt: number, gas = 0, each?: () => void) => { for (let t = 0; t < secs; t += dt) { step(c, { ...NO_INPUT, gas }, dt); each?.(); } };

it('a car driven at a tree stops there, wrapped round it', () => {
  T.add(150, 0, 2.5, 90);
  const { c, k } = car(250), h0 = k.health;
  go(c, 1.5, 1 / 60, 0, () => expect(k.x + MODELS.sedan.l / 2).toBeLessThan(150 + 10));
  expect(Math.hypot(k.vx, k.vy)).toBeLessThan(40);
  expect(k.health).toBeLessThan(h0);
});
it('no car is fast enough to pass through one, however slow the computer', () => {
  for (const v of [300, 700, 1100]) for (const dt of [1 / 60, 1 / 20]) for (const off of [0, 4, -7]) {
    T.clear(); T.add(200, off, 1.5, 60);
    const { c, k } = car(v); let through = false;
    go(c, 1, dt, 0, () => { if (k.x > 200 && Math.abs(k.y - off) < MODELS.sedan.w / 2 - 1 && Math.abs(Math.sin(k.a)) < 0.2) through = true; });
    expect(through, `${v} at ${dt} off ${off}`).toBe(false);
  }
});
it('caught by a corner it swings round instead', () => {
  T.add(150, MODELS.sedan.w / 2 - 1, 2, 90);
  const { c, k } = car(250); let spun = 0;
  go(c, 1, 1 / 60, 0, () => { spun = Math.max(spun, Math.abs(k.yaw ?? 0)); });
  expect(spun).toBeGreaterThan(0.8); expect(Number.isFinite(k.x + k.y + k.a)).toBe(true);
});
it('a tree beside the car leaves it alone', () => {
  T.add(150, MODELS.sedan.w / 2 + 3, 2, 90);
  const { c, k } = car(250), h0 = k.health; go(c, 1, 1 / 60);
  expect(k.x).toBeGreaterThan(200); expect(k.health).toBe(h0); expect(Math.abs(k.y)).toBeLessThan(1);
});
it('someone on foot slides round it', () => {
  T.add(100, 0.5, 3, 90);
  const c = createCity(world, 1); c.cars = []; c.peds = []; c.player.x = 0; c.player.y = 0;
  for (let i = 0; i < 240; i++) { step(c, { ...NO_INPUT, x: 1 }, 1 / 60); expect(Math.hypot(c.player.x - 100, c.player.y - 0.5)).toBeGreaterThan(7.9); }
  expect(c.player.x).toBeGreaterThan(110);
});
it('walkers step aside in good time and come back', () => {
  T.add(0, 1, 3, 90); let was = 0;
  for (let x = -60; x <= 60; x += 0.5) {
    const s = sidestep(world, x, 0, 1, 0, 6), d = Math.hypot(x, s - 1);
    expect(d).toBeGreaterThan(8.9); expect(Math.abs(s - was)).toBeLessThan(0.7); was = s;
  }
  expect(sidestep(world, 40, 0, 1, 0, 6)).toBe(0);
});
it('a bullet stops in the trunk, and goes by beside it', () => {
  T.add(300, 0, 3, 90);
  expect(trunkAhead(world, 0, 0, 1, 0, 600)).toBeCloseTo(297, 0);
  expect(trunkAhead(world, 0, 3.5, 1, 0, 600)).toBe(600);
  expect(trunkAhead(world, 400, 0, 1, 0, 600)).toBe(600); // (it's behind)
  const c = createCity(world, 1); c.cars = []; c.peds = []; c.player.x = 0; c.player.y = 0; c.player.a = 0;
  const ped = { id: 9001, x: 320, y: 0, a: 0, e: 0, dir: 1, s: 0, side: 1, speed: 0, state: 'idle', t: 99, vx: 0, vy: 0, anim: 0 } as Ped;
  expect(trunkAhead(world, 0, 0, 1, 0, 400)).toBeLessThan(ped.x);
});
it('police steer to the free side', () => {
  T.add(150, 5, 2, 90); expect(steerRound(world, 0, 0, 0, 10, 200)).toBeLessThan(0);
  T.clear(); T.add(150, -5, 2, 90); expect(steerRound(world, 0, 0, 0, 10, 200)).toBeGreaterThan(0);
  T.clear(); T.add(150, 30, 2, 90); expect(steerRound(world, 0, 0, 0, 10, 200)).toBe(0);
});
it('finds every trunk near a place, also across squares', () => {
  for (let i = 0; i < 400; i++) T.add((i * 137) % 2000, (i * 251) % 2000, 1 + (i % 5), 60);
  for (const [x, y] of [[0, 0], [100, 100], [999, 1001], [1500, 320]]) {
    let n = 0, all = 0; T.near(x, y, 120, () => n++);
    for (let i = 0; i < 400; i++) if (Math.hypot((i * 137) % 2000 - x, (i * 251) % 2000 - y) < 120 + 1 + (i % 5)) all++;
    expect(n).toBe(all);
  }
  const p = { x: 0, y: 0 }; T.clear(); T.add(0, 0, 3, 60); aroundTrunks(world, p, 5); expect(Math.hypot(p.x, p.y)).toBeCloseTo(8);
});
