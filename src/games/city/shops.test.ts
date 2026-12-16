import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tileLat, tileLon, toXY } from './place';
import { buildWorld, inPoly, insideAnyBuilding, type RawWorld } from './rocklin';
import { FILL, ROOM, doorFor, fromRoom, roomClear, setWalk, streetNear, toRoom, type Shop } from './shops';
import { NO_INPUT, createCity, playerPos, step, type City, type Input } from './sim';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(raw, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));
setWalk(JSON.parse(readFileSync('public/city/v1/shops/store1.json', 'utf8')));

// Rocklin Mini Mart, as Overture's places tile 14/2674/6274 has it
const mart = toXY(world.frame, tileLat(6274 + 1458 / 4096), tileLon(2674 + 3482 / 4096));

function shopAt(c: City): Shop {
  const d = doorFor(world, mart.x, mart.y)!;
  const s: Shop = { id: 9999, ...d, kind: 'store', name: 'Thunder Mart', street: 60, robbedT: -1e9, key: 'test' };
  c.shops.push(s);
  return s;
}
/** Walk (inside the shop) toward a room spot; false if it never got there. */
function walkTo(c: City, s: Shop, u: number, v: number, limit = 600) {
  for (let i = 0; i < limit; i++) {
    const r = toRoom(s, c.player.x, c.player.y);
    if (Math.hypot(r.x - u, r.y - v) < 2.5) return true;
    const to = fromRoom(s, u, v), dx = to.x - c.player.x, dy = to.y - c.player.y, d = Math.hypot(dx, dy);
    step(c, { ...NO_INPUT, x: dx / d, y: dy / d });
  }
  return false;
}
const press = (c: City, i: Partial<Input>) => { step(c, { ...NO_INPUT, ...i }); step(c, NO_INPUT); };

describe('shops', () => {
  it('puts the door on the shop building, facing a street', () => {
    const d = doorFor(world, mart.x, mart.y);
    expect(d).not.toBeNull();
    expect(Math.hypot(d!.x - mart.x, d!.y - mart.y)).toBeLessThan(600); // listings often sit at the street address, not on the roof
    const b = world.buildings[d!.bld];
    expect(inPoly(b.pts, d!.x - Math.cos(d!.a) * 4, d!.y - Math.sin(d!.a) * 4)).toBe(true); // a step back from the door is inside
    const o = { x: d!.x + Math.cos(d!.a) * 14, y: d!.y + Math.sin(d!.a) * 14 };
    expect(insideAnyBuilding(world, o.x, o.y)).toBeNull(); // just outside is outside
    const st = streetNear(world, o.x, o.y)!; // and it faces the nearest street
    expect(Math.cos(d!.a) * (st.x - o.x) + Math.sin(d!.a) * (st.y - o.y)).toBeGreaterThan(0);
  });

  it('has room to walk in and stand at the counter', () => {
    expect(roomClear(ROOM.enter.x, ROOM.enter.y)).toBe(true);
    expect(roomClear(ROOM.till.x, 22)).toBe(true); // customer side
    expect(roomClear(ROOM.till.x, ROOM.till.y)).toBe(false); // the counter itself
  });

  it('robs a shop: in, hold-up, alarm, cash, out', () => {
    const c = createCity(world, 5), s = shopAt(c);
    Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
    press(c, { enter: true });
    expect(c.player.shop).toBe(s.id);
    expect(playerPos(c)).toEqual({ x: s.x + Math.cos(s.a) * 14, y: s.y + Math.sin(s.a) * 14 }); // the street sees you at the door
    expect(walkTo(c, s, -40, -2)).toBe(true);
    expect(walkTo(c, s, ROOM.till.x, 21)).toBe(true);
    const clerk = c.peds.find((p) => p.clerk === s.id)!;
    expect(clerk).toBeDefined();
    const money = c.money, ammo = c.ammo.pistol;
    press(c, { fire: true, aim: Math.atan2(clerk.y - c.player.y, clerk.x - c.player.x) });
    expect(c.heist?.phase).toBe('fill');
    expect(c.ammo.pistol).toBe(ammo); // pointed, not fired
    for (let i = 0; i < 60 * (FILL + 0.5); i++) step(c, NO_INPUT);
    expect(c.stars).toBeGreaterThanOrEqual(2); // the silent alarm
    expect(c.heist).toBeNull(); // standing at the counter: the bag was taken at once
    expect(c.money).toBeGreaterThan(money + 100);
    expect(c.status).toBe('play'); // nobody arrests you through the walls
    expect(walkTo(c, s, -12, 0)).toBe(true);
    for (let i = 0; i < 120 && c.player.shop !== undefined; i++) step(c, { ...NO_INPUT, x: Math.cos(s.a), y: Math.sin(s.a) });
    expect(c.player.shop).toBeUndefined();
    expect(Math.hypot(c.player.x - s.x, c.player.y - s.y)).toBeLessThan(30);
    for (let i = 0; i < 10; i++) step(c, NO_INPUT);
    expect(c.peds.some((p) => p.clerk === s.id)).toBe(false); // no one in: no clerk
  });

  it('walking to the shop front gets you out, at any angle, and E leaves from anywhere', () => {
    const c = createCity(world, 8), s = shopAt(c);
    const stuck: string[] = [];
    for (const [u, v] of [[-45, 4], [-60, 27], [-30, -30], [-20, 50], [-25, -45], [-40, 45]]) { // spots with a clear way to the front (E works from anywhere else)
      if (!roomClear(u, v)) continue;
      for (const off of [-0.6, -0.3, 0, 0.3, 0.6]) {
        Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
        press(c, { enter: true });
        const p = fromRoom(s, u, v);
        Object.assign(c.player, { x: p.x, y: p.y });
        let i = 0;
        for (; i < 60 * 15 && c.player.shop !== undefined; i++) step(c, { ...NO_INPUT, x: Math.cos(s.a + off), y: Math.sin(s.a + off) });
        if (c.player.shop !== undefined) { stuck.push(`${u},${v} ${off}`); press(c, { enter: true }); }
      }
    }
    expect(stuck).toEqual([]);
    Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
    press(c, { enter: true });
    walkTo(c, s, -40, -2); walkTo(c, s, -80, 0);
    press(c, { enter: true });
    expect(c.player.shop).toBeUndefined();
  });

  it('a robbed till is empty for a while, and leaving mid hold-up loses the cash', () => {
    const c = createCity(world, 6), s = shopAt(c);
    Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
    press(c, { enter: true });
    walkTo(c, s, -40, -2); walkTo(c, s, ROOM.till.x, 21);
    const clerk = () => c.peds.find((p) => p.clerk === s.id)!;
    const aim = () => Math.atan2(clerk().y - c.player.y, clerk().x - c.player.x);
    press(c, { fire: true, aim: aim() });
    expect(c.heist).not.toBeNull();
    const money = c.money;
    walkTo(c, s, -12, 0);
    for (let i = 0; i < 120 && c.player.shop !== undefined; i++) step(c, { ...NO_INPUT, x: Math.cos(s.a), y: Math.sin(s.a) });
    step(c, NO_INPUT);
    expect(c.heist).toBeNull();
    expect(c.money).toBe(money);
    // back in: nothing in the till yet
    Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
    press(c, { enter: true });
    walkTo(c, s, -40, -2); walkTo(c, s, ROOM.till.x, 21);
    step(c, NO_INPUT);
    press(c, { fire: true, aim: aim() });
    expect(c.heist).toBeNull();
  });

  it('holds up the till just by aiming at the clerk, and not with bare fists', () => {
    const c = createCity(world, 5), s = shopAt(c);
    Object.assign(c.player, { x: s.x + Math.cos(s.a) * 15, y: s.y + Math.sin(s.a) * 15 });
    press(c, { enter: true });
    expect(walkTo(c, s, -40, -2)).toBe(true);
    expect(walkTo(c, s, ROOM.till.x, 21)).toBe(true);
    const clerk = c.peds.find((p) => p.clerk === s.id)!, aim = Math.atan2(clerk.y - c.player.y, clerk.x - c.player.x);
    c.gun = 'fists';
    for (let i = 0; i < 10; i++) step(c, { ...NO_INPUT, aiming: true, aim });
    expect(c.heist).toBeNull();
    c.gun = 'shotgun';
    const rounds = c.ammo.shotgun;
    for (let i = 0; i < 30; i++) step(c, { ...NO_INPUT, aiming: true, aim });
    expect(c.heist?.phase).toBe('fill');
    expect(c.ammo.shotgun).toBe(rounds); // pointed, not fired
  });
});
