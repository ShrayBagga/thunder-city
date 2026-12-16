import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildWorld, roadAt } from './rocklin';
import { NO_INPUT, createCity, playerCar, step } from './sim';
import { inWater } from './water';

const P = 'public/city/v1/';
const town = buildWorld(JSON.parse(readFileSync(P + 'rocklin.json', 'utf8')), new Int16Array(readFileSync(P + 'rocklin-h.bin').buffer.slice(0) as ArrayBuffer));
/** A 100 m lake where there are no streets, with an island in it. */
const box = (x: number, y: number, r: number) => Float32Array.from([x - r, y - r, x + r, y - r, x + r, y + r, x - r, y + r]);
const [X, Y] = (() => {
  const [x0, y0, x1, y1] = town.bounds;
  for (let x = x0 + 3000; x < x1 - 3000; x += 300) for (let y = y0 + 3000; y < y1 - 3000; y += 300) if (!roadAt(town, x, y, -1, 800) && ![-800, 800].some((d) => roadAt(town, x + d, y, -1, 150))) return [x, y];
  throw new Error('no empty land');
})();
const world = { ...town, water: [box(X, Y, 500)], islands: [box(X + 250, Y, 60)], buildings: [], bgrid: new Map<number, number[]>() };

it('cars sink, you swim out, islands and streets stay dry', () => {
  expect(inWater(world, X, Y)).toBe(true);
  expect(inWater(world, X + 250, Y)).toBe(false);
  for (const e of town.edges.filter((_, i) => i % 400 === 0)) expect(inWater({ ...town }, e.pts[0], e.pts[1], e.bridge ? 1 : 0)).toBe(false);
  const c = createCity(world, 4), car = c.cars[0];
  Object.assign(car, { x: X - 700, y: Y, a: 0, vx: 250, vy: 0, driver: 'player' }); c.player.car = car.id;
  let under = 0;
  for (let i = 0; i < 60 * 12 && !under; i++) { step(c, { ...NO_INPUT, gas: 1 }); if (!playerCar(c)) under = i / 60; }
  expect(under).toBeGreaterThan(1); expect(under).toBeLessThan(10);
  step(c, NO_INPUT);
  expect(c.player.swim).toBe(true);
  for (let i = 0; i < 60 * 60 && c.player.swim; i++) step(c, { ...NO_INPUT, x: -1 });
  expect(c.player.swim).toBe(false); expect(c.player.x).toBeLessThan(X - 480);
  expect(c.cars.includes(car)).toBe(false);
});
