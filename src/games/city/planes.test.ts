import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld } from './rocklin';
import { enterOrLeavePlane, parked, playerPlane } from './planes';
import { NO_INPUT, createCity, step, type Input } from './sim';

const P = 'public/city/v1/';
const world = buildWorld(JSON.parse(readFileSync(P + 'rocklin.json', 'utf8')), new Int16Array(readFileSync(P + 'rocklin-h.bin').buffer.slice(0) as ArrayBuffer));

/** A flat runway anywhere you like. */
function setup() {
  const c = createCity({ ...world, hgt: new Float32Array(world.hgt.length).fill(1000), buildings: [], bgrid: new Map() } as typeof world, 5);
  const p = parked(c, 0, 0, 0, 'Test Field');
  c.planes = [p]; c.player.x = 0; c.player.y = 30;
  expect(enterOrLeavePlane(c)).toBe(true);
  const fly = (secs: number, i: Partial<Input>, each?: () => void) => { for (let k = 0; k < secs * 60; k++) { step(c, { ...NO_INPUT, ...i }); each?.(); } };
  return { c, p, fly };
}

describe('planes', () => {
  it('takes off, climbs, turns, levels off and lands', () => {
    const { c, p, fly } = setup();
    let left = 0;
    fly(25, { gas: 1, pull: 1 }, () => { if (!left && !p.ground) left = p.x / 10; });
    expect(left).toBeGreaterThan(80); expect(left).toBeLessThan(450); // metres of runway
    expect(p.up).toBeGreaterThan(300);
    const climb = p.vz / 10;
    fly(20, { gas: 1, pull: 0 });
    const cruise = p.v / 10, up0 = p.up;
    fly(10, { gas: 1 });
    const drift = (p.up - up0) / 100; // m/s
    const a0 = p.a; let turned = 0, last = p.a;
    fly(5, { gas: 1, x: 1 }, () => { turned += Math.atan2(Math.sin(p.a - last), Math.cos(p.a - last)); last = p.a; });
    console.log({ runway: Math.round(left), climb: climb.toFixed(1), cruise: cruise.toFixed(0), drift: drift.toFixed(1), turn: ((turned / 5) * 57.3).toFixed(0) + '°/s', a0: a0.toFixed(2), up: (p.up / 10).toFixed(0) });
    expect(cruise).toBeGreaterThan(50); expect(Math.abs(drift)).toBeLessThan(4);
    expect(turned).toBeGreaterThan(0.6);
    // land: throttle off, glide, hold the nose up a little at the end
    fly(2, { brake: 1 });
    let t = 0;
    while (!p.ground && t < 400 && c.player.plane >= 0) { fly(0.1, { pull: p.up < 60 ? 0.5 : p.v > 420 ? 0.1 : -0.05 }); t += 0.1; }
    expect(playerPlane(c)).toBe(p); expect(p.ground).toBe(true);
    fly(25, { brake: 1 });
    expect(p.v).toBeLessThan(5);
    console.log({ glide: t.toFixed(0) });
    step(c, { ...NO_INPUT, enter: true });
    expect(c.player.plane).toBe(-1);
  });
  it('crashes when flown into the ground', () => {
    const { c, fly } = setup();
    fly(25, { gas: 1, pull: 1 });
    fly(20, { gas: 1, pull: -1 });
    expect(c.blasts.length + (c.status === 'wasted' ? 1 : 0)).toBeGreaterThan(0);
    expect(c.player.plane).toBe(-1);
  });
});
