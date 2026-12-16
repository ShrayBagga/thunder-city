import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildWorld, type RawWorld } from './rocklin';
import { NO_INPUT, createCity, lockTarget, step, type City, type Input, type Ped } from './sim';
import { GUN, iconPath, nextGun, startAmmo } from './weapons';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));

/** A quiet street: nobody but the people we put there. */
function city(): City {
  const c = createCity(world, 7);
  c.peds = []; c.cars = []; c.pickups = [];
  return c;
}
function person(c: City, along: number, side = 0): Ped {
  const pl = c.player, fx = Math.cos(pl.a), fy = Math.sin(pl.a);
  const p = { id: c.nextId++, x: pl.x + fx * along - fy * side, y: pl.y + fy * along + fx * side, a: 0, e: 0, dir: 1, s: 0, side: 1, speed: 0, state: 'idle', t: 1e9, vx: 0, vy: 0, anim: 0, act: 'none' } as unknown as Ped;
  c.peds.push(p);
  return p;
}
const press = (c: City, i: Partial<Input>) => step(c, { ...NO_INPUT, ...i });

describe('weapons', () => {
  it('goes round the wheel, past guns with no rounds', () => {
    const a = startAmmo();
    expect(nextGun('fists', a)).toBe('pistol');
    a.smg = 0;
    expect(nextGun('pistol', a)).toBe('shotgun');
    expect(nextGun('rifle', a)).toBe('fists');
    expect(nextGun('pistol', a, -1)).toBe('fists');
  });

  it('fires a shotgun as seven pellets, heard once', () => {
    const c = city(); c.gun = 'shotgun';
    const n = c.shots.length, rounds = c.ammo.shotgun;
    press(c, { fire: true, aim: c.player.a });
    const shots = c.shots.slice(n);
    expect(shots.length).toBe(7);
    expect(shots.filter((s) => !s.quiet).length).toBe(1);
    expect(c.ammo.shotgun).toBe(rounds - 1);
  });

  it('keeps an automatic firing while the trigger is held, but not a pistol', () => {
    const c = city(); c.gun = 'smg';
    const smg = c.ammo.smg;
    for (let i = 0; i < 60; i++) press(c, { trigger: true, aim: c.player.a });
    expect(smg - c.ammo.smg).toBeGreaterThanOrEqual(10); // ~13 a second
    c.gun = 'pistol';
    const pistol = c.ammo.pistol;
    for (let i = 0; i < 60; i++) press(c, { trigger: true, aim: c.player.a });
    expect(c.ammo.pistol).toBe(pistol); // one shot per press
  });

  it('aims: faces the crosshair and walks slowly', () => {
    const c = city(), pl = c.player, x0 = pl.x, y0 = pl.y, side = pl.a + Math.PI / 2;
    for (let i = 0; i < 60; i++) press(c, { aiming: true, aim: pl.a + 0, x: Math.cos(side), y: Math.sin(side) });
    expect(pl.aiming).toBe(true);
    expect(Math.hypot(pl.x - x0, pl.y - y0)).toBeLessThan(36); // 3 m/s, not a 5 m/s jog
    expect(Math.hypot(pl.x - x0, pl.y - y0)).toBeGreaterThan(20);
    const a = pl.a;
    press(c, { x: Math.cos(side), y: Math.sin(side) });
    expect(pl.aiming).toBe(false);
    expect(Math.abs(Math.atan2(Math.sin(pl.a - a), Math.cos(pl.a - a)))).toBeGreaterThan(1); // not aiming: faces the way it walks
  });

  it('runs out of rounds onto the next gun, and an ammo box fills the one in hand', () => {
    const c = city(); c.gun = 'rifle'; c.ammo.rifle = 1;
    press(c, { fire: true, aim: c.player.a });
    expect(c.ammo.rifle).toBe(0);
    expect(c.gun).toBe('pistol');
    c.gun = 'smg';
    const smg = c.ammo.smg;
    c.pickups.push({ x: c.player.x, y: c.player.y, kind: 'ammo', t: 0 });
    press(c, {});
    expect(c.ammo.smg).toBe(smg + GUN.smg.pickup);
  });

  it('punches whoever is in front, and takes a weapon from the wheel', () => {
    const c = city(); c.gun = 'fists';
    const p = person(c, 10), rounds = { ...c.ammo };
    press(c, { fire: true, aim: c.player.a });
    expect(p.state).toBe('down');
    expect(c.ammo).toEqual(rounds);
    for (let i = 0; i < 30; i++) press(c, {});
    press(c, { pick: 'shotgun' });
    expect(c.gun).toBe('shotgun');
    c.ammo.rifle = 0;
    press(c, { pick: 'rifle' }); // no rounds: stays
    expect(c.gun).toBe('shotgun');
  });

  it('locks a controller\'s aim on the person ahead, not one behind', () => {
    const c = city();
    const behind = person(c, -60), ahead = person(c, 150, 20);
    expect(lockTarget(c, c.player.a)).toBe(ahead.id);
    expect(lockTarget(c, c.player.a + Math.PI)).toBe(behind.id);
    expect(lockTarget(c, c.player.a + Math.PI / 2)).toBeNull();
  });

  it('draws every gun as an icon', () => {
    for (const g of ['pistol', 'smg', 'shotgun', 'rifle'] as const) expect(iconPath(g, 72, 34)).toMatch(/^M[\d.]+ [\d.]+L/);
  });
});
