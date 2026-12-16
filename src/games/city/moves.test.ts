import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Moves } from './moves';
import { buildWorld, type RawWorld } from './rocklin';
import { NO_INPUT, act, createCity, inMag, step, type Car, type City, type Input } from './sim';
import { GUN } from './weapons';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));
const mb = readFileSync('public/city/v1/people/moves.bin');
const moves = Moves.parse(mb.buffer.slice(mb.byteOffset, mb.byteOffset + mb.byteLength) as ArrayBuffer);

function city(): City {
  const c = createCity(world, 7);
  c.peds = []; c.cars = []; c.pickups = [];
  return c;
}
const run = (c: City, secs: number, i: Partial<Input> = {}) => { for (let k = 0; k < Math.round(secs * 60); k++) step(c, { ...NO_INPUT, ...i }); };
const body = () => moves.bones.map(() => new THREE.Object3D());
/** How far each bone has turned from where it was (rad). */
const turned = (b: THREE.Object3D[]) => b.map((x) => 2 * Math.acos(Math.min(1, Math.abs(x.quaternion.w))));

describe('the moves file', () => {
  it('has every move people.ts plays', () => {
    const both = ['run', 'call', 'look', 'scratch', 'stretch', 'film', 'listen', 'laugh'].flatMap((n) => [`${n}_m`, `${n}_f`]);
    for (const n of [...both, 'limp', 'sprint', 'sitDown', 'standUp', 'work', 'drink', 'jab', 'cross', 'reload', 'aim', 'shoot', 'swim', 'tread', 'drive', 'jump', 'land', 'hit', 'use', 'grab', 'dive', 'kneel']) {
      expect(moves.has(n), n).toBe(true);
      expect(moves.len(n), n).toBeGreaterThan(0.2);
    }
    expect(mb.byteLength).toBeLessThan(800_000);
  });

  it('turns only the bones asked for, and nothing at no strength', () => {
    const b = body();
    moves.apply(b, 'aim', 0, 0, 'upper');
    expect(Math.max(...turned(b))).toBe(0);
    moves.apply(b, 'aim', 0, 1, 'fingers');
    turned(b).forEach((r, i) => { if (!moves.bones[i].includes('Finger')) expect(r, moves.bones[i]).toBe(0); });
    const u = body();
    moves.apply(u, 'sprint', 0.2, 1, 'upper');
    turned(u).forEach((r, i) => { if (/Thigh|Calf|Foot|Pelvis/.test(moves.bones[i])) expect(r, moves.bones[i]).toBe(0); });
    expect(Math.max(...turned(u))).toBeGreaterThan(0.2);
    expect(u[0].position.length()).toBe(0); // the hips stay put
  });

  it('sits down from in front of the seat to on it, and on the spot when asked', () => {
    expect(moves.ahead('sitDown', 0)).toBeGreaterThan(30); // cm
    expect(Math.abs(moves.ahead('sitDown', 9))).toBeLessThan(3);
    expect(moves.ahead('standUp', 9)).toBeGreaterThan(30);
    expect(moves.ahead('nothing', 1)).toBe(0);
    const b = body();
    moves.apply(b, 'standUp', 9, 1, 'all', 'spot');
    expect(b[0].position.x).toBe(0);
  });

  it('is no loss if the file is missing', async () => {
    const none = await Moves.load('http://127.0.0.1:9/none');
    expect(none.names).toEqual([]);
    none.apply([], 'jab', 0, 1);
  });
});

describe('magazines', () => {
  it('empties, changes itself, and fires again', () => {
    const c = city(), g = GUN.pistol, a = c.player.a;
    c.gun = 'pistol'; c.ammo.pistol = 40;
    expect(inMag(c)).toBe(g.mag);
    let shots = 0;
    for (let k = 0; k < 60 * 30 && !c.player.reload; k++) { const was = c.ammo.pistol; step(c, { ...NO_INPUT, aiming: true, aim: a, fire: k % 2 === 0, trigger: true }); shots += was - c.ammo.pistol; }
    expect(shots).toBe(g.mag);
    const left = c.ammo.pistol;
    run(c, g.reload * 0.8, { aiming: true, aim: a, fire: true });
    expect(c.ammo.pistol).toBe(left); // not while it's being changed
    run(c, g.reload * 0.4, { aiming: true, aim: a });
    expect(c.player.reload).toBeUndefined();
    expect(inMag(c)).toBe(g.mag);
  });

  it('changes a part-used one on the button, but not a full one, and stops if the gun is put away', () => {
    const c = city();
    c.gun = 'rifle'; c.ammo.rifle = 90;
    step(c, { ...NO_INPUT, melee: true });
    expect(c.player.reload).toBeUndefined();
    c.player.used = { rifle: 10 };
    expect(inMag(c)).toBe(GUN.rifle.mag - 10);
    step(c, { ...NO_INPUT, melee: true });
    expect(c.player.reload?.gun).toBe('rifle');
    c.gun = 'fists';
    run(c, 0.1);
    expect(c.player.reload).toBeUndefined();
    c.gun = 'rifle';
    expect(inMag(c)).toBe(GUN.rifle.mag - 10);
  });

  it('never holds more than there is', () => {
    const c = city();
    c.gun = 'shotgun'; c.ammo.shotgun = 3;
    expect(inMag(c)).toBe(3);
  });
});

describe('moves in the game', () => {
  it('punches left, then right, and keeps the fists up for a while', () => {
    const c = city();
    c.gun = 'fists';
    step(c, { ...NO_INPUT, melee: true });
    const first = c.player.move?.k;
    run(c, 0.8);
    step(c, { ...NO_INPUT, melee: true });
    expect([first, c.player.move?.k].sort()).toEqual(['cross', 'jab']);
    expect(c.t - (c.player.punchT ?? -9)).toBeLessThan(0.1);
  });

  it('stands still while a move needs it', () => {
    const c = city(), x = c.player.x, y = c.player.y;
    act(c, 'kneel', 1);
    run(c, 0.5, { x: 1 });
    expect(Math.hypot(c.player.x - x, c.player.y - y)).toBeLessThan(0.5);
    run(c, 1, { x: 1 });
    expect(Math.hypot(c.player.x - x, c.player.y - y)).toBeGreaterThan(10);
  });

  it('throws the driver out before you take the wheel', () => {
    const c = city(), pl = c.player, t = createCity(world, 7).cars[0];
    const k = { ...t, id: c.nextId++, kind: 'sedan', x: pl.x + Math.sin(pl.a) * 22, y: pl.y - Math.cos(pl.a) * 22, a: pl.a, vx: 0, vy: 0, driver: 'none', kept: true, layer: 0, garage: undefined } as Car;
    c.cars.push(k);
    k.driver = 'ai'; k.e = -1; k.speed = 0;
    let out = -1, wheel = -1;
    for (let i = 0; i < 60 * 4 && wheel < 0; i++) {
      k.vx = k.vy = 0; k.speed = 0;
      step(c, { ...NO_INPUT, enter: i === 0 });
      if (out < 0 && c.peds.some((p) => p.move?.k === 'dive' && p.state === 'flee')) out = i;
      if (pl.car === k.id) wheel = i;
    }
    expect(out).toBeGreaterThan(0);
    expect(wheel).toBeGreaterThan(out + 15);
  });
});
