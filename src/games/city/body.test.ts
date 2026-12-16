import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DISGUISED, FOCUS, ITEM, RUN, SLOW, bagOf, breathOf, focusOf, knownOf, sightOf, startBag } from './body';
import { buildWorld, type RawWorld } from './rocklin';
import { NO_INPUT, addSeat, createCity, crime, spawnCar, step, type City, type Input } from './sim';

const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));
function city(): City { const c = createCity(world, 2); c.cars = []; c.peds = []; c.pickups = []; return c; }
const run = (c: City, secs: number, i: Partial<Input>) => { for (let k = 0; k < secs * 60; k++) { c.cars = c.cars.filter((q) => q.driver === 'player' || q.kept); c.peds = []; c.player.health = Math.max(c.player.health, 1); step(c, { ...NO_INPUT, ...i }); } };

describe('Breath and focus', () => {
  it('running uses breath up, out of breath you jog, and it comes back', () => {
    const c = city(), far = (secs: number) => { const x = c.player.x, y = c.player.y; c.player.x = world.spawn.x; c.player.y = world.spawn.y; void x; void y; const a = c.player.anim; run(c, secs, { x: 1, sprint: true }); return (c.player.anim - a) / secs; };
    const fresh = far(2);
    run(c, RUN, { x: 1, sprint: true });
    expect(c.player.winded).toBe(true);
    expect(far(1)).toBeLessThan(fresh * 0.65);
    run(c, 13, {});
    expect(breathOf(c.player)).toBe(1); expect(c.player.winded).toBe(false);
    expect(far(1)).toBeCloseTo(fresh, 1);
  });
  it('focus slows the world only while aiming, runs out, and is for one player alone', () => {
    const c = city(); c.gun = 'pistol';
    step(c, { ...NO_INPUT, focus: true }); expect(c.player.slow).toBeFalsy();
    step(c, { ...NO_INPUT, aiming: true, focus: true }); expect(c.player.slow).toBe(true);
    run(c, FOCUS * SLOW + 0.2, { aiming: true });
    expect(c.player.slow).toBe(false); expect(focusOf(c.player)).toBeLessThan(0.1);
    c.player.focus = 1; step(c, { ...NO_INPUT, aiming: true, focus: true }); step(c, NO_INPUT); expect(c.player.slow).toBe(false);
    addSeat(c); step(c, [{ ...NO_INPUT, aiming: true, focus: true }]); expect(c.player.slow).toBeFalsy();
  });
});

describe('What you carry', () => {
  it('heals, and is never wasted', () => {
    const c = city(), b = bagOf(c.player);
    step(c, { ...NO_INPUT, take: 'pills' }); expect(b).toEqual(startBag()); // not hurt
    c.player.health = 40; step(c, { ...NO_INPUT, take: 'pills' }); expect(c.player.health).toBe(90); expect(b.pills).toBe(startBag().pills - 1);
    c.player.health = 10; c.player.breath = 0; step(c, { ...NO_INPUT, take: 'stim' }); expect(c.player.health).toBe(100); expect(breathOf(c.player)).toBe(1); expect(b.stim).toBe(0);
    c.player.health = 10; step(c, { ...NO_INPUT, take: 'stim' }); expect(c.player.health).toBeLessThan(11);
    step(c, { ...NO_INPUT, take: 'vest' }); expect(c.player.armor).toBe(0);
  });
  it('what you find and don’t need now goes in the bag, up to what fits', () => {
    const c = city(), b = bagOf(c.player);
    for (let i = 0; i < 9; i++) { c.pickups = [{ x: c.player.x, y: c.player.y, kind: 'health', t: 0 }]; step(c, NO_INPUT); }
    expect(b.pills).toBe(ITEM.pills.max);
    c.pickups = [{ x: c.player.x, y: c.player.y, kind: 'armor', t: 0 }]; step(c, NO_INPUT); expect(c.player.armor).toBe(100);
    c.pickups = [{ x: c.player.x, y: c.player.y, kind: 'armor', t: 0 }]; step(c, NO_INPUT); expect(b.vest).toBe(1);
  });
});

describe('What the police know', () => {
  it('they know your clothes, face and gun on foot; other clothes, out of sight, make you hard to pick out', () => {
    const c = city(); c.gun = 'pistol';
    expect(knownOf(c)).toEqual([0, 0, 0, 0]);
    crime(c, 1, 'test');
    expect(knownOf(c)).toEqual([2, 2, 0, 2]); expect(sightOf(c)).toBe(1);
    c.player.look = 7;
    expect(knownOf(c)).toEqual([1, 2, 0, 2]);
    expect(sightOf(c)).toBe(1); // changed right in front of them: no use
    c.seenT = 5; expect(sightOf(c)).toBe(DISGUISED);
    c.player.look = undefined; expect(sightOf(c)).toBe(1);
  });
  it('they know your car by its colour, and it’s all forgotten once they have lost you', () => {
    const c = city(), k = spawnCar(c, 'sedan', '#112233', c.player.x, c.player.y, 0, 'player'); k.kept = true;
    c.player.car = k.id; crime(c, 2, 'test');
    expect(knownOf(c)).toEqual([0, 0, 2, 0]);
    k.color = '#ffffff'; c.seenT = 5;
    expect(knownOf(c)).toEqual([0, 0, 1, 0]); expect(sightOf(c)).toBe(DISGUISED);
    c.stars = 0; step(c, NO_INPUT); expect(c.player.tips).toBeUndefined(); expect(sightOf(c)).toBe(1);
  });
});
