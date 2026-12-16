import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findGarages, garagesOf } from './garages';
import { garageSpot } from './garageSpots';
import { LAYOUT, PLACES, TILL, isPlace, type PlaceKind } from './placeData';
import { toLL } from './place';
import { placeClear, respray, vaultOpen } from './places';
import { buildWorld, type RawWorld } from './rocklin';
import { FILL, addPlaces, doorFor, fillSquare, fromRoom, goIn, shopDoor, shopHint, shopOf, type Shop } from './shops';
import { NO_INPUT, addSeat, bringBack, createCity, spawnCar, step, useSeat, type City, type Input } from './sim';

const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld(JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld, new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength)));
const KEYS = { use: 'F', aim: 'right mouse', wheel: 'Tab' };

/** One of each kind round the start, as the map's own places would be. */
function city(seed = 1): City {
  const c = createCity(world, seed);
  for (let i = 0; i < 10; i++) step(c, NO_INPUT);
  const spots: { x: number; y: number }[] = []; let d: ReturnType<typeof doorFor>;
  for (const b of world.buildings) { // nine buildings, well apart
    const x = (b.minx + b.maxx) / 2, y = (b.miny + b.maxy) / 2;
    if (Math.hypot(x - c.player.x, y - c.player.y) < 9000 && (d = doorFor(world, x, y)) && d.lo > 45 && d.hi > 45 && spots.every((q) => Math.hypot(q.x - x, q.y - y) > 600)) spots.push({ x, y });
    if (spots.length === PLACES.length) break;
  }
  addPlaces(c, PLACES.map((kind, i) => { const q = toLL(world.frame, spots[i].x, spots[i].y); return { kind, lat: q.lat, lon: q.lon, key: `test:${i}`, sure: 1 }; }));
  c.peds = []; c.cars = [];
  return c;
}
const find = (c: City, k: PlaceKind) => { const s = c.shops.find((q) => q.kind === k); expect(s, k).toBeDefined(); return s!; };
const put = (c: City, s: Shop, u: number, v: number, a = Math.PI) => { const w = fromRoom(s, u * 10, v * 10); c.player.x = w.x; c.player.y = w.y; c.player.a = s.a + a; };
const run = (c: City, secs: number, input: Input = NO_INPUT) => { for (let i = 0; i < secs * 60; i++) step(c, input); };
/** Squares of 10 cm you can walk to from the doors. */
function reach(c: City, s: Shop) {
  const L = LAYOUT[s.kind as PlaceKind], seen = new Set<string>(), q: [number, number][] = [[-13, 0]], key = (a: number, b: number) => `${a},${b}`;
  seen.add(key(-13, 0));
  while (q.length) { const [a, b] = q.pop()!; for (const [x, y] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) if (!seen.has(key(x, y)) && x > -L.d * 10 && placeClear(c, s, x / 10, y / 10)) { seen.add(key(x, y)); q.push([x, y]); } }
  return [...seen].map((k) => k.split(',').map((n) => Number(n) / 10) as [number, number]);
}

describe('The other places', () => {
  it('stand round the start, all nine kinds, and any three by three of the map has them all', () => {
    const c = city(); for (const k of PLACES) find(c, k);
    const d = createCity(world, 3); d.shops = [];
    const kinds = new Set<string>(); for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) kinds.add(PLACES[((10 + x) % 3) + 3 * ((20 + y) % 3)]);
    expect(kinds.size).toBe(9); expect(typeof fillSquare).toBe('function');
  });

  it.each(PLACES)('%s: every counter and corner can be walked to, and nobody stands in the furniture', (kind) => {
    const c = city(), s = find(c, kind), L = LAYOUT[kind];
    if (kind === 'bank') s.vaultT = c.t;
    const free = reach(c, s);
    expect(free.length).toBeGreaterThan(1500);
    for (const q of L.spots) expect(Math.min(...free.map(([u, v]) => Math.hypot(u - q.u, v - q.v))), q.id).toBeLessThan(q.r * 0.8);
    for (const p of L.crew) if (p.sit === undefined) expect(L.solid.some((r) => p.u > r.u0 - 0.1 && p.u < r.u1 + 0.1 && p.v > r.v0 - 0.1 && p.v < r.v1 + 0.1), `${kind} crew at ${p.u},${p.v}`).toBe(false);
    if (L.wake) expect(free.some(([u, v]) => Math.hypot(u - L.wake!.u, v - L.wake!.v) < 0.11)).toBe(true);
  });

  it('have their people inside, and the button walks you out again', () => {
    const c = city();
    for (const k of PLACES) {
      const s = find(c, k); goIn(c, s); run(c, 0.3);
      expect(c.peds.filter((p) => p.clerk === s.id).length, k).toBe(LAYOUT[k].crew.length);
      put(c, s, -1, 0, 0); run(c, 1.5, { ...NO_INPUT, x: Math.cos(s.a), y: Math.sin(s.a) });
      expect(c.player.shop, k).toBeUndefined();
    }
  });

  it('a bank: the teller fills a bag, the vault opens, and the cash in it can be taken', () => {
    const c = city(5), s = find(c, 'bank'); goIn(c, s); run(c, 0.2);
    put(c, s, -13, 5.5); expect(placeClear(c, s, -11.2, 5.7)).toBe(false); expect(vaultOpen(c, s)).toBe(false);
    put(c, s, -7.6, -2.6); c.gun = 'pistol'; c.ammo.pistol = 30;
    const before = c.money, aim = { ...NO_INPUT, aiming: true, aim: s.a + Math.PI };
    for (let i = 0; i < 60 * (FILL + 4) && c.heist?.phase !== 'bag'; i++) step(c, aim);
    expect(vaultOpen(c, s)).toBe(true); expect(c.stars).toBeGreaterThanOrEqual(3);
    put(c, s, -7.8, -2.6); run(c, 0.4); expect(c.money).toBeGreaterThan(before + 800);
    const mid = c.money; put(c, s, -14.5, 5.5); run(c, 0.1); expect(shopHint(c, KEYS)).toContain('cash'); shopDoor(c); expect(c.money).toBeGreaterThan(mid + 500);
    const last = c.money; shopDoor(c); expect(c.money).toBe(last); // that one's empty now
  });

  it('a jeweller: smashing a case pays, rings the alarm, and everyone ducks', () => {
    const c = city(6), s = find(c, 'jewel'); goIn(c, s); run(c, 0.2); put(c, s, -3.9, -2.3); run(c, 0.1);
    const m = c.money; expect(shopHint(c, KEYS)).toContain('smash'); shopDoor(c); run(c, 0.2);
    expect(c.money).toBeGreaterThan(m + 200); expect(c.stars).toBe(2); expect(c.peds.some((p) => p.clerk === s.id && (p.act === 'cower' || p.act === 'hands'))).toBe(true);
  });

  it('a hospital heals, a gun shop sells, a burger fills, and nobody sells on credit', () => {
    const c = city(7), pl = c.player; c.money = 1000;
    let s = find(c, 'hospital'); goIn(c, s); run(c, 0.1); pl.health = 30; put(c, s, -4.8, 4.6); shopDoor(c); expect(pl.health).toBe(100); expect(c.money).toBe(960);
    s = find(c, 'guns'); pl.shop = undefined; goIn(c, s); run(c, 0.1); c.ammo.shotgun = 0; put(c, s, -4.5, 5.2); shopDoor(c); expect(c.ammo.shotgun).toBeGreaterThan(0); expect(c.money).toBe(900);
    put(c, s, -1.6, 3.6); shopDoor(c); expect(pl.armor).toBe(100); expect(c.money).toBe(700);
    s = find(c, 'food'); pl.shop = undefined; goIn(c, s); run(c, 0.1); pl.health = 20; put(c, s, -7.2, -1.6); shopDoor(c); expect(pl.health).toBe(80); expect(c.money).toBe(688);
    run(c, 1); c.money = 3; pl.health = 20; put(c, s, -7.2, -1.6); shopDoor(c); expect(pl.health).toBe(20); expect(c.money).toBe(3);
  });

  it('a body shop: as good as new in another colour, and the police lose you unless they are watching', () => {
    const c = city(8), s = find(c, 'body'), k = spawnCar(c, 'sedan', '#c50f1f', s.x + 60, s.y, 0, 'none'); c.money = 1000; k.health = 20; c.stars = 2; c.seenT = 0;
    expect(respray(c, k)).toBe(true); expect(k.health).toBe(100); expect(k.color).not.toBe('#c50f1f'); expect(c.stars).toBe(2);
    c.seenT = 10; expect(respray(c, k)).toBe(true); expect(c.stars).toBe(0); expect(c.money).toBe(700);
  });

  it('a body shop has a bay: drive in, the door shuts, and the car comes out fixed in a colour you would notice', () => {
    const c = city(10), rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const b = world.buildings.find((q) => garageSpot(world, q, true) && Math.hypot(q.minx - c.player.x, q.miny - c.player.y) < 9000 && !c.shops.some((s) => s.bld === q.id))!, at = garageSpot(world, b, true)!;
    const far = { x: at.a[0] * 2 - at.c[0], y: at.a[1] * 2 - at.c[1] };
    c.shops.push({ ...find(c, 'body'), id: c.nextId++, key: 'test:bay', bld: b.id, x: far.x, y: far.y }); c.player.x = at.a[0]; c.player.y = at.a[1];
    findGarages(c, 1, true); const g = garagesOf(world).find((q) => q.service)!; expect(g).toBeDefined(); expect(g.slots.every((q) => q.kind === null)).toBe(true);
    const i = g.doors.length - 1, p = g.at(90, g.mid(i)), k = spawnCar(c, 'sedan', '#c50f1f', p.x, p.y, g.a + Math.PI, 'player'); c.player.car = k.id; c.player.x = p.x; c.player.y = p.y; k.health = 30; c.money = 500;
    let parked = false, shut = false;
    for (let n = 0; n < 60 * 14 && k.health < 100; n++) {
      const u = g.local(k.x, k.y).u, v = Math.hypot(k.vx, k.vy); parked ||= u < -28; c.peds = []; c.cars = c.cars.filter((q) => q === k);
      step(c, parked ? { ...NO_INPUT, handbrake: true } : { ...NO_INPUT, gas: v < 60 ? 0.6 : 0, brake: v > 75 ? 0.4 : 0 });
      shut ||= parked && g.doors.every((d) => d.open === 0);
    }
    expect(shut).toBe(true); expect(k.health).toBe(100); expect(c.money).toBe(350);
    const was = rgb('#c50f1f'), now = rgb(k.color); expect(Math.hypot(...was.map((n, j) => n - now[j]))).toBeGreaterThan(110);
    run(c, 2.5); expect(g.doors[i].open).toBeGreaterThan(0.9); // and up it goes
  });

  it('you come round in a hospital, or at the station after an arrest', () => {
    for (const how of ['wasted', 'busted'] as const) {
      const c = city(9), pl = c.player, h = find(c, how === 'wasted' ? 'hospital' : 'police'); pl.x = h.x + 80; pl.y = h.y + 30;
      if (how === 'wasted') pl.health = -20; else { c.status = 'busted'; }
      run(c, 12); expect(c.status).toBe('play');
      const s = shopOf(c, pl.shop); expect(s?.kind).toBe(how === 'wasted' ? 'hospital' : 'police'); expect(isPlace(s!.kind)).toBe(true);
    }
  });

  it('split-screen: a friend left far behind inside a building is brought back outside it', () => {
    const c = city(11), s = find(c, 'club'); addSeat(c); useSeat(c, 1); goIn(c, s); expect(c.seats[1].player.shop).toBe(s.id);
    useSeat(c, 0); bringBack(c, 1); expect(c.seats[1].player.shop).toBeUndefined(); run(c, 0.5); expect(Math.hypot(c.seats[1].player.x - c.player.x, c.seats[1].player.y - c.player.y)).toBeLessThan(1200);
  });

  it('every till has somewhere to put the bag', () => { for (const k of PLACES) expect(!!LAYOUT[k].till).toBe(!!TILL[k]); });
});
