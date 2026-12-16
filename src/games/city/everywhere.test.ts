import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildWorld, buildingsNear, heightAt, inPoly, insideAnyBuilding, roadAt, type RawWorld, type World } from './rocklin';
import { findGarages, frontsOf, garagesOf, type Garage } from './garages';
import { HYPER_SHARE, garageSpot } from './garageSpots';
import { raiseMap, despike, inherit, learnGround, noCurtains, spikes } from './learned';
import { MART } from './marts';
import { tileX, tileY, toLL } from './place';
import { mend } from './usaBuild';
import { fillSquare, fromRoom, outside } from './shops';
import { HYPER, NO_INPUT, createCity, playerCar, step, type City, type Input } from './sim';

const raw = () => JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const heights = () => new Int16Array(hb.buffer.slice(hb.byteOffset, hb.byteOffset + hb.byteLength));
const make = (r = raw()) => buildWorld(r, heights());

describe('garages everywhere', () => {
  let w: World; let all: { id: number; g: NonNullable<ReturnType<typeof garageSpot>> }[];
  beforeAll(() => { w = make(); all = w.buildings.flatMap((b) => { const g = garageSpot(w, b); return g ? [{ id: b.id, g }] : []; }); }, 60000);

  it('plenty of them, and one in five has a hypercar', () => {
    expect(all.length).toBeGreaterThan(w.buildings.length * 0.15);
    const hyper = all.filter(({ g }) => g.cars.some((k) => k && HYPER.has(k))).length / all.length;
    expect(HYPER_SHARE).toBe(0.2);
    expect(hyper).toBeGreaterThan(0.18); expect(hyper).toBeLessThan(0.22);
  });

  it('every room is inside its house, and every door looks out on a clear way to a street', () => {
    for (const { id, g } of all) {
      const b = w.buildings[id], L = Math.hypot(g.c[0] - g.a[0], g.c[1] - g.a[1]), vx = (g.c[0] - g.a[0]) / L, vy = (g.c[1] - g.a[1]) / L;
      const at = (u: number, v: number) => [g.a[0] + vy * u + vx * v, g.a[1] - vx * u + vy * v] as const;
      for (const d of g.doors) {
        const m = (d.v0 + d.v1) * 5;
        expect(inPoly(b.pts, ...at(-30, m))).toBe(true); expect(inPoly(b.pts, ...at(-(g.deep ?? 6.6) * 10 + 4, m))).toBe(true);
        expect(inPoly(b.pts, ...at(8, m))).toBe(false);
      }
      expect(roadAt(w, ...at(g.own!.street, L / 2), 0, 20)).not.toBeNull();
    }
  });

  it('the same house always has the same garage', () => {
    const again = make();
    for (const { id, g } of all.slice(0, 400)) expect(garageSpot(again, again.buildings[id])).toEqual(g);
  }, 60000);
});

/** A game with nobody else about. */
const run = (c: City, t: number, input: Partial<Input> = {}) => { for (let i = 0; i < t * 60; i++) { c.peds = []; c.cars = c.cars.filter((k) => k.garage !== undefined || k.driver === 'player'); step(c, { ...NO_INPUT, ...input }); } };

describe('a garage found on the map', () => {
  it('opens, and its hypercar drives out', () => {
    const w = make(), c = createCity(w);
    let g: Garage | undefined;
    for (const b of w.buildings) { // the first with one
      const s = garageSpot(w, b);
      if (!s || !s.cars.some((k) => k && HYPER.has(k)) || s.own!.street < 40) continue;
      c.player.x = s.a[0]; c.player.y = s.a[1]; findGarages(c, 1, true);
      g = garagesOf(w).find((q) => q.id === 1000 + b.id);
      if (g) break;
    }
    expect(g).toBeDefined();
    const i = g!.slots.findIndex((s) => s.kind && HYPER.has(s.kind)), out = g!.at(16, g!.mid(i));
    c.player.x = out.x; c.player.y = out.y;
    run(c, 0.5); expect(c.cars.some((k) => k.garage === g!.id)).toBe(false); // not measured yet (the renderer does that): no floor to stand on
    g!.moveTo(1); g!.fit = { y: 0, off: 1, street: 0 };
    run(c, 0.5); step(c, { ...NO_INPUT, use: true }); run(c, 2.6);
    expect(g!.doors[i].open).toBe(1);
    const car = c.cars.find((k) => k.garage === g!.id)!;
    expect(HYPER.has(car.kind)).toBe(true);
    const by = g!.local(car.x, car.y), side = g!.at(by.u, by.v + 13);
    c.player.x = side.x; c.player.y = side.y;
    step(c, { ...NO_INPUT, enter: true }); run(c, 2.5);
    expect(playerCar(c)?.id).toBe(car.id);
    run(c, 1.6, { gas: 0.7 });
    expect(g!.local(car.x, car.y).u).toBeGreaterThan(10);
  }, 60000);
  it('is in view, but only comes alive near you', () => {
    const w = make(), c = createCity(w); findGarages(c, 1, true);
    expect(frontsOf(w).length).toBeGreaterThan(garagesOf(w).length);
  }, 60000);
});

describe('Thunder Marts everywhere', () => {
  const squares = (w: World) => {
    const [x0, y0, x1, y1] = w.known, A = toLL(w.frame, x0, y0), B = toLL(w.frame, x1, y1), l: [number, number][] = [];
    for (let i = Math.ceil(tileX(A.lon)); i < Math.floor(tileX(B.lon)); i++) for (let j = Math.ceil(tileY(A.lat)); j < Math.floor(tileY(B.lat)); j++) l.push([i, j]);
    return l;
  };
  const fill = (w: World) => { const c = createCity(w); c.shops = []; for (const [i, j] of squares(w)) fillSquare(c, i, j); return c; };

  it('one in every square with streets, none twice, always in the same places', () => {
    const w = make(), c = fill(w), n = squares(w).length;
    expect(c.shops.length).toBeGreaterThan(n * 0.9);
    const was = c.shops.map((s) => [s.key, s.x, s.y, s.a]);
    for (const [i, j] of squares(w)) fillSquare(c, i, j);
    expect(c.shops).toHaveLength(was.length);
    expect(fill(make()).shops.map((s) => [s.key, s.x, s.y, s.a])).toEqual(was);
  }, 120000);

  it('where there are no shop buildings it builds its own: on clear ground, by a road, with a bay that opens', () => {
    const r = raw(); r.buildings = r.buildings.filter(([k]) => k !== 5);
    const w = make(r), before = w.buildings.length, c = fill(w);
    const own = c.shops.filter((s) => w.buildings[s.bld].mart);
    expect(own.length).toBeGreaterThan(5);
    expect(w.buildings.length).toBe(before + own.length);
    let bays = 0;
    for (const s of own) {
      const b = w.buildings[s.bld], o = outside(s), q = fromRoom(s, -MART.d / 2, 0);
      expect(inPoly(b.pts, q.x, q.y)).toBe(true); expect(insideAnyBuilding(w, o.x, o.y)).toBeNull();
      expect(s.street).toBeLessThan(200);
      for (const k of buildingsNear(w, (b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2, 60)) if (k.id !== b.id) for (let i = 0; i < k.pts.length; i += 2) expect(inPoly(b.pts, k.pts[i], k.pts[i + 1])).toBe(false);
      for (let i = 0; i < b.pts.length; i += 2) expect(roadAt(w, b.pts[i], b.pts[i + 1], 0, 0)).toBeNull();
      if (garageSpot(w, b, true)) bays++;
    }
    expect(bays).toBe(own.length);
  }, 120000);
});

describe('what the 3D city taught the game', () => {
  it('a lone spike goes, a slope stays', () => {
    const w = make(); w.hgt = Float32Array.from(w.hgt);
    const n = w.hnx, k = 40 * n + 40;
    for (let j = 30; j < 50; j++) for (let i = 30; i < 50; i++) w.hgt[j * n + i] = 1000 + i * 12;
    w.hgt[k] += 300; despike(w, 34, 46, 34, 46);
    expect(w.hgt[k]).toBeCloseTo(1480, 0); expect(w.hgt[k + 3]).toBe(1516);
  });
  it('the next piece of the map starts with it', () => {
    const away = () => { const w = make(); w.frame = { ...w.frame, home: false }; w.country = 'GB'; w.hgt = Float32Array.from(w.hgt); return w; };
    const a = away(), b = away(), was = b.hgt[5000], base = b.buildings[0].base;
    a.hq = new Float32Array(a.hgt.length).fill(500); raiseMap(a, 70); a.hgt[5000] += 9;
    a.seen3D = new Map([[3, { size: 400, top: 80, n: 50 }]]);
    inherit(a, b);
    expect(b.lifted).toBeCloseTo(70); expect(b.hgt[5000]).toBeCloseTo(was + 79, 1); expect(b.buildings[0].base).toBeCloseTo(base + 70);
    expect(b.seen3D?.get(3)?.n).toBe(50); expect(b.seen3D?.size).toBe(1);
  });

  // a city whose free heights are wrong, seen through a scan with trees, roofs and holes in it
  const abroad = (error: (x: number, y: number) => number) => {
    const real = make(), w = make(); w.frame = { ...w.frame, home: false }; w.country = 'GB';
    w.hgt = Float32Array.from(w.hgt);
    for (let j = 0; j < w.hny; j++) for (let i = 0; i < w.hnx; i++) w.hgt[j * w.hnx + i] += error(w.hx0 + i * w.hcell, w.hy0 + j * w.hcell);
    const dice = (x: number, y: number, n: number) => { const s = Math.sin(Math.floor(x / n) * 127.1 + Math.floor(y / n) * 311.7) * 43758.5; return s - Math.floor(s); };
    const own = (trees: number) => (x: number, y: number) => {
      if (buildingsNear(real, x, y, 30).some((b) => inPoly(b.pts, x, y))) return NaN;
      return heightAt(real, x, y) + (dice(x, y, 150) < trees ? 90 : dice(y, x, 60) < 0.01 ? -130 : 0);
    };
    const [x, y] = [-3000, -3000], streets: number[] = [];
    const learn = () => {
      learnGround(w, [x - 7500, y - 7500, x + 7500, y + 7500], 15000, own(0.45));
      for (let a = x - 3000; a < x + 3000; a += 1500) for (let b = y - 3000; b < y + 3000; b += 1500) learnGround(w, [a, b, a + 1500, b + 1500], 1500, own(0.2));
      for (const e of w.edges) if (!e.bridge) for (let k = 0; k < e.pts.length; k += 3) if (Math.abs(e.pts[k] - x) < 2800 && Math.abs(e.pts[k + 1] - y) < 2800) streets.push(Math.abs(heightAt(w, e.pts[k], e.pts[k + 1]) - heightAt(real, e.pts[k], e.pts[k + 1])));
      return streets.sort((p, q) => p - q);
    };
    return { w, real, learn, x, y };
  };
  it('the streets come out where they are, under trees and with the free heights 15 m out', () => {
    const { w, learn } = abroad((x, y) => 150 + 40 * Math.sin(x / 900) * Math.cos(y / 700)), off = learn();
    expect(off.length).toBeGreaterThan(100);
    expect(off[off.length >> 1]).toBeLessThan(5); expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(15); // half a metre, 1.5 m
    expect(Math.abs(w.lifted! + 150)).toBeLessThan(40);
  }, 60000);
  it('also where they jump by 70 m from one map sheet to the next', () => {
    const { w, real, learn, x, y } = abroad((a) => (a < -3000 ? 700 : 0)), off = learn();
    expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(15);
    let cliff = 0; for (let a = -2500; a < 2500; a += 100) for (let b = -2500; b < 2500; b += 100) if (Math.abs(heightAt(w, x + a, y + b) - heightAt(real, x + a, y + b)) > 120) cliff++;
    expect(cliff).toBeLessThan(25); // of 2500
  }, 60000);
  it('broken spots in the free heights are mended, cliffs are not', () => {
    const h = new Float32Array(65536), real = (k: number) => (k % 256 > 200 ? 300 : 20) + ((k / 256) | 0) * 0.1; // (a 280 m cliff)
    for (let k = 0; k < h.length; k++) h[k] = real(k);
    for (let j = 40; j < 57; j++) for (let i = 60; i < 77; i++) h[j * 256 + i] = -7972;
    for (let j = 38; j < 59; j++) h[j * 256 + 58] = -320; // what it bled into
    mend(h);
    for (let k = 0; k < h.length; k++) expect(Math.abs(h[k] - real(k))).toBeLessThan(2);
  });
  it('a piece with nothing but the tops of towers in it teaches nothing', () => {
    const { w, real } = abroad(() => 0), x = -3000, y = -3000, tops = (X: number, Y: number) => heightAt(real, X, Y) + 1040;
    learnGround(w, [x, y, x + 3000, y + 3000], 3000, tops); expect(w.lifted).toBeUndefined(); // the very first
    learnGround(w, [x - 7500, y - 7500, x + 7500, y + 7500], 15000, (X, Y) => heightAt(real, X, Y));
    const was = w.hgt.slice(); w.hq!.fill(0);
    learnGround(w, [x, y, x + 1500, y + 1500], 1500, tops); expect(w.hgt).toEqual(was); // and where nothing is known yet
  }, 60000);
  it('a cell the scan has nothing for stays a number, even on high ground all round it', () => {
    const { w, real } = abroad(() => 0), x = -3000, y = -3000, on = (X: number, Y: number, far = 4500) => Math.abs(X - x) < far && Math.abs(Y - y) < far;
    w.edges = w.edges.filter((e) => !e.pts.some((_, k) => k % 3 === 0 && on(e.pts[k], e.pts[k + 1], 5500))); // a plateau 60 m up with no streets, and holes in the scan of it
    learnGround(w, [x - 7500, y - 7500, x + 7500, y + 7500], 15000, (X, Y) => ((Math.round(X / 100) * 7 + Math.round(Y / 100) * 3) % 11 === 0 ? NaN : heightAt(real, X, Y) + (on(X, Y) ? 600 : 0)));
    expect(heightAt(w, x, y) - heightAt(real, x, y)).toBeGreaterThan(500); // believed
    expect(w.hgt.every((h) => Number.isFinite(h))).toBe(true);
  }, 60000);
  it('what is left of a tree goes, a house stays', () => {
    // a flat sheet of 10 by 10 corners, one left up in the air and a block of 5 by 5 that is a mapped house
    const n = 10, wp = new Float32Array(n * n * 3), role = new Uint8Array(n * n), index: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, house = i > 3 && i < 9 && j > 3 && j < 9;
      wp.set([i * 20, house || k === 11 ? 100 : 0, j * 20], k * 3); if (house) role[k] = 2;
      if (i < n - 1 && j < n - 1) index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
    expect(spikes(wp, index, wp.slice(), role, () => 0)).toEqual([11]);
  });
  it('a road the game has laid higher than the scan has it stays in one piece', () => {
    const n = 12, wp = new Float32Array(n * n * 3), was = new Float32Array(n * n * 3), index: number[] = [], role = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, road = i > 3 && i < 8; was.set([i * 20, 0, j * 20], k * 3); wp.set([i * 20, road ? 40 : 0, j * 20], k * 3); if (road) role[k] = j % 2 ? 1 : 3;
      if (i < n - 1 && j < n - 1) index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
    expect(spikes(wp, index, was, role, () => 0)).toEqual([]);
  });
  it('the skin between what stayed up and what went down is left out, a real wall is not', () => {
    const was = new Float32Array([0, 90, 0, 20, 85, 0, 0, 88, 20, 100, 60, 0, 101, 0, 0, 100, 60, 20]), tri = [0, 1, 2, 3, 4, 5];
    const wp = was.slice(); wp[4] = 0; // one corner of the crown went down; the wall (3, 4, 5) was that steep before
    expect(noCurtains(wp, tri, was, () => false, () => 0)).toEqual([3, 4, 5]);
    expect(noCurtains(wp, tri, was, (k) => k < 3, () => 0)).toBeNull(); // on a house it stays: its side would be open
    expect(noCurtains(was, tri, was, (k) => k < 3, () => 0)).toBeNull();
    expect(noCurtains(was, tri, was, () => false, () => 0)).toEqual([3, 4, 5]); // the crown alone, up in the air
  });
  it('a tree goes as a whole, not only its green side; a shed the map lacks stays', () => {
    const n = 30, was = new Float32Array(n * n * 3), index: number[] = [], role = new Uint8Array(n * n), tree: number[] = [], shed: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, t = i > 1 && i < 12 && j > 1 && j < 12, s = i > 13 && i < 28 && j > 13 && j < 28;
      was.set([i * 20, t ? 90 : s ? 60 : 0, j * 20], k * 3); if (t) tree.push(k); if (s) shed.push(k);
      if (i < n - 1 && j < n - 1) index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
    const wp = was.slice(); for (const k of tree) if (k % n < 7) wp[k * 3 + 1] = 0; // its sunny half went already
    const out = new Set(spikes(wp, index, was, role, () => 0));
    expect(tree.filter((k) => wp[k * 3 + 1] > 0 && !out.has(k))).toEqual([]);
    expect(shed.filter((k) => out.has(k))).toEqual([]);
    const shade = role.slice(); for (const k of tree) if (k % n > 8) shade[k] = 4; for (const k of shed) shade[k] = 4; // taken for walls
    const now = new Set(spikes(wp, index, was, shade, () => 0));
    expect(tree.filter((k) => wp[k * 3 + 1] > 0 && !now.has(k))).toEqual([]);
    expect(shed.filter((k) => now.has(k))).toEqual([]);
  });
});
