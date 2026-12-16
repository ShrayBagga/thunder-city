/** What a car hits is pressed into it in its own shape. */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Bender, dent, piece, wheelsOf, type Piece } from './crumple';
import { clear, engineCrush, face, touch, type Dent } from './dents';
import { buildWorld, type RawWorld } from './rocklin';
import { MODELS, NO_INPUT, blocksLane, createCity, spawnCar, step, type Car } from './sim';
import { Trunks } from './trunks';

const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld({ ...raw, buildings: [], trees: [] }, new Int16Array(hb.byteLength / 2));
const T = new Trunks(); world.trunks = T;
beforeEach(() => T.clear());
const HL = MODELS.sedan.l / 2, HW = MODELS.sedan.w / 2;

function drive(v: number, kind: keyof typeof MODELS = 'sedan', y = 0) {
  const c = createCity(world, 1); c.rain = 0; c.cars = []; c.peds = [];
  const k = spawnCar(c, kind, '#fff', 0, y, 0, 'player'); k.vx = v; c.player.car = k.id; c.player.x = 0; c.player.y = y;
  return { c, k };
}
const go = (c: ReturnType<typeof drive>['c'], secs: number, gas = 0, each?: () => void) => { for (let t = 0; t < secs; t += 1 / 60) { step(c, { ...NO_INPUT, gas }, 1 / 60); each?.(); } };
const solid = (k: Car) => (k.dents ?? []).filter((q) => q.h === undefined);

describe('what a crash leaves', () => {
  it('a pole: a round groove as wide as the pole, and the pole standing in it', () => {
    T.add(150, 2, 1.3, 85);
    const { c, k } = drive(268); go(c, 1.5); // 60 mph
    const [q] = solid(k); expect(solid(k)).toHaveLength(1); expect(q.by).toBe('pole'); expect(q.r).toBe(1.3);
    expect(q.d).toBeGreaterThan(5); expect(q.d).toBeLessThan(15); expect(q.y).toBeCloseTo(2, 0);
    expect(k.x + HL).toBeGreaterThan(150 + 2); // the nose is past the pole on both sides of it
    expect(face(q, 1)).toBeLessThan(0.6); expect(face(q, 4)).toBeGreaterThan(q.d * 0.5); // round at the bottom, and up the sides quickly
  });
  it('the harder, the deeper; a nudge leaves nothing', () => {
    let was = 0;
    for (const v of [100, 180, 268, 400]) { T.clear(); T.add(120, 0, 1.3, 85); const { c, k } = drive(v); go(c, 1.5); const d = solid(k)[0].d; expect(d).toBeGreaterThan(was); was = d; }
    T.clear(); T.add(40, 0, 1.3, 85); const { c, k } = drive(24); go(c, 2); expect(solid(k)).toHaveLength(0); expect(k.health).toBe(100);
  });
  it('it stays in its groove when you push on, and you can back out', () => {
    T.add(150, 0, 1.3, 85);
    const { c, k } = drive(268); go(c, 1.5); const x = k.x, n = solid(k).length;
    go(c, 2, 1); expect(Math.abs(k.x - x)).toBeLessThan(2); expect(solid(k)).toHaveLength(n);
    for (let i = 0; i < 180; i++) step(c, { ...NO_INPUT, brake: 1 }, 1 / 60); expect(k.x).toBeLessThan(x - 30);
  });
  it('another car: a wide flat dent in each, not a groove', () => {
    const { c, k } = drive(300); const o = spawnCar(c, 'van', '#fff', 120, 0, Math.PI, 'none'); go(c, 1);
    const [a] = solid(k), [b] = solid(o); expect(a.by).toBe('car'); expect(b.by).toBe('car');
    expect(a.sl + a.sr).toBeGreaterThan(15); expect(face(a, Math.sign(a.sr - a.sl) * 5)).toBeLessThan(0.5); expect(a.d).toBeGreaterThan(b.d); // the van is heavier
  });
  it('hit in the side: the door gives, the engine doesn\'t', () => {
    const { c, k } = drive(260); const o = spawnCar(c, 'sedan', '#fff', 120, 0, Math.PI / 2, 'none'); go(c, 1);
    const [b] = solid(o); expect(Math.abs(Math.sin(b.a))).toBeGreaterThan(0.95); expect(o.health).toBe(100); expect(b.sl + b.sr).toBeGreaterThan(15); expect(k.x).toBeLessThan(o.x - HW);
  });
  it('only a crash that reaches the engine hurts it, and one crash never kills it outright', () => {
    T.add(-150, 0, 1.3, 85); const { c, k } = drive(-268); go(c, 1.5); expect(solid(k)[0].d).toBeGreaterThan(5); expect(k.health).toBe(100); // the boot
    T.clear(); T.add(150, 0, 1.3, 85); const b = drive(600, 'sports'); go(b.c, 1); expect(b.k.health).toBeGreaterThan(0); expect(b.k.health).toBeLessThan(40); expect(engineCrush(b.k, MODELS.sports.l / 2)).toBeGreaterThan(3);
  });
  it('a corner bent in by a wheel pulls to that side', () => {
    T.add(150, HW - 1.5, 1.3, 85); const { c, k } = drive(330); go(c, 1); expect(k.pull).toBeGreaterThan(0.02);
  });
  it('hitting the same spot again makes the same dent deeper', () => {
    T.add(150, 0, 1.3, 85); const { c, k } = drive(200); go(c, 1.2); const d = solid(k)[0].d;
    k.x -= 60; k.y = 0; k.a = 0; k.vy = 0; k.yaw = 0; k.vx = 250; go(c, 1.2); expect(solid(k)).toHaveLength(1); expect(solid(k)[0].d).toBeGreaterThan(d + 0.5);
  });
});

it('two cars touch where they met, however fast', () => {
  const a = { x: 0, y: 0, a: 0, vx: 600, vy: 0, hl: 24, hw: 9 }, b = { x: 41, y: 4, a: 0, vx: 0, vy: 0, hl: 24, hw: 9 };
  const t = touch(a, b, 1 / 60)!; expect(t.nx).toBeCloseTo(1); expect(t.y).toBeCloseTo(2, 0);
  expect(touch(a, { ...b, x: 49 }, 1 / 60)).toBeNull();
  const s = touch({ ...a, vx: 100, vy: 40 }, { ...b, x: 20, y: 17.5 }, 1 / 60)!; expect(s.ny).toBeCloseTo(1); // side by side
});

describe('the metal itself', () => {
  /** A box the size of a car, its sides one big rectangle each, with a second skin 2 further in. */
  function box(): Piece[] {
    const faces = (hl: number, hw: number, h0: number, h1: number, flip = 1) => {
      const pos: number[] = [], nor: number[] = [], ix: number[] = [];
      const quad = (p: number[][], n: number[]) => { const b = pos.length / 3; for (const q of p) { pos.push(...q); nor.push(...n.map((v) => v * flip)); } ix.push(b, b + 1, b + 2, b, b + 2, b + 3); };
      for (const s of [1, -1]) { quad([[s * hl, h0, -s * hw], [s * hl, h1, -s * hw], [s * hl, h1, s * hw], [s * hl, h0, s * hw]], [s, 0, 0]); quad([[s * hl, h0, s * hw], [s * hl, h1, s * hw], [-s * hl, h1, s * hw], [-s * hl, h0, s * hw]], [0, 0, s]); }
      quad([[-hl, h1, -hw], [-hl, h1, hw], [hl, h1, hw], [hl, h1, -hw]], [0, 1, 0]);
      return piece({ pos, nor, ix });
    };
    return [faces(HL, HW, 2, 8), faces(HL - 2, HW - 2, 2.5, 7.5)];
  }
  const pole: Dent = { by: 'pole', x: HL - 6, y: 1, a: Math.PI, d: 6, r: 1.5, kl: 60, sl: 1.45, kr: 60, sr: 1.45, hi: 99 };
  const verts = (p: Piece) => Array.from({ length: p.n }, (_, i) => [p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]]);

  it('lies against the pole, and none of it is inside the pole', () => {
    const [skin, inner] = box(); dent([skin, inner], pole, []);
    const cx = HL - 6 + 1.5, at = (p: Piece) => verts(p).filter(([x, y, z]) => x > 8 && y > 3 && y < 7 && Math.abs(z - 1) < 1.2);
    for (const p of [skin, inner]) for (const [x, , z] of verts(p)) expect(Math.hypot(x - cx, z - 1)).toBeGreaterThan(1.5 - 0.2);
    const on = at(skin).filter(([x]) => x < HL - 1); expect(on.length).toBeGreaterThan(40); for (const [x, , z] of on) expect(Math.abs(Math.hypot(x - cx, z - 1) - 1.5)).toBeLessThan(0.35);
    for (const [x] of at(inner)) expect(x).toBeLessThan(HL - 6 + 0.1); // what was behind is still behind
  });
  it('is as it was away from it', () => {
    const [skin] = box(); dent([skin], pole, []);
    const far = verts(skin).filter(([x]) => x < 0); expect(far.length).toBeGreaterThan(3); for (const [x, y, z] of far) expect([HL, HW].some((h, i) => Math.abs(Math.abs(i ? z : x) - h) < 1e-4) || Math.abs(y - 8) < 1e-4).toBe(true);
  });
  it('has no gaps: every side is shared by the two pieces next to it, as before', () => {
    const [skin] = box(), open = (p: Piece) => { const k = (i: number) => [0, 1, 2].map((j) => Math.round(p.pos[p.ix[i] * 3 + j] * 2000)).join(), m = new Map<string, number>(); for (let t = 0; t < p.m; t += 3) for (let j = 0; j < 3; j++) { const a = k(t + j), b = k(t + ((j + 1) % 3)), e = a < b ? `${a}|${b}` : `${b}|${a}`; m.set(e, (m.get(e) ?? 0) + 1); } return [...m].filter(([, n]) => n === 1).map(([e]) => e.split('|').map((v) => v.split(',').map(Number))); };
    dent([skin], pole, []);
    for (const [a, b] of open(skin)) expect(Math.max(a[1], b[1])).toBeLessThanOrEqual(2 * 2000 + 1); // only the open bottom
  });
  it('a wall leaves the whole front flat', () => {
    const [skin] = box(); dent([skin], { by: 'wall', x: HL - 4, y: 0, a: Math.PI, d: 4, r: 0, kl: 0, sl: 20, kr: 0, sr: 20, hi: 99 }, []);
    const most = Math.max(...verts(skin).map(([x]) => x)); expect(most).toBeLessThan(HL - 4 + 0.25);
  });
  it('glass in the way is gone, and lamps there are out', () => {
    const [a, b] = box(); a.glass = true; b.lamp = true; const m = a.m; dent([a, b], { ...pole, d: 8, x: HL - 8 }, []);
    const tri = new Set<number>(); for (let t = 0; t < a.m; t++) tri.add(a.ix[t]); expect([...tri].some((i) => a.hurt[i] > 0.7)).toBe(false); expect(a.m).not.toBe(m);
    expect(Math.max(...b.hurt.subarray(0, b.n))).toBe(2);
  });
  it('a bullet leaves a hole the size of a bullet', () => {
    const [skin] = box(), q: Dent = { by: 'shot', x: 3, y: HW - 0.5, a: -Math.PI / 2, d: 0.5, r: 0.4, kl: 60, sl: 0.39, kr: 60, sr: 0.39, hi: 99, h: 5 };
    dent([skin], q, []); const hole = verts(skin).filter((_, i) => skin.hurt[i] > 2); expect(hole.length).toBeGreaterThan(2); for (const [x, y] of hole) expect(Math.hypot(x - 3, y - 5)).toBeLessThan(0.45);
    expect(clear(q, 3, HW)).toBeLessThan(0);
  });
  it('comes out the same from whoever bends it in the background, crash after crash', () => {
    const parts = box(), far = piece({ pos: [-90, 1, 0, -90, 2, 0, -90, 1, 2], nor: [1, 0, 0, 1, 0, 0, 1, 0, 0] }), b = new Bender(), raw_ = (p: Piece, name: string) => ({ name, pos: p.pos.slice(0, p.n * 3), nor: p.nor.slice(0, p.n * 3), ix: p.ix.slice(0, p.m) });
    const second: Dent = { ...pole, x: -HL + 3, a: 0, d: 3 }, from = [...parts.map((p, i) => raw_(p, `p${i}`)), raw_(far, 'far')];
    const one = b.bend({ id: 'k', kind: 'sedan', dents: [pole], fine: 0.5, lost: 0, from }), two = b.bend({ id: 'k', kind: 'sedan', dents: [second], fine: 0.5, lost: 0 });
    expect(one.parts.map((p) => p.i)).not.toContain(parts.length); // what wasn't touched isn't sent back
    const here = from.map(piece), wheels = wheelsOf('sedan'); dent(here, pole, wheels); dent(here, second, wheels);
    const got = two.parts.find((p) => p.i === 0)!; expect(got.pos).toEqual(here[0].pos.slice(0, here[0].n * 3)); expect(got.ix).toEqual(here[0].ix.slice(0, here[0].m));
    expect(b.bend({ id: 'k', kind: 'sedan', dents: [], fine: 0.5, lost: 0 }).parts).toEqual([]);
  });
});

it('street lights stay when the trees are put down again, until the next ones', () => {
  const at = (x: number) => { let n = 0; T.near(x, 0, 5, () => n++); return n; };
  T.poles([{ x: 50, y: 0, r: 1, h: 85 }]); T.add(0, 0, 2, 60); T.clear(); expect([at(0), at(50)]).toEqual([0, 1]);
  T.poles([{ x: 90, y: 0, r: 1, h: 85 }]); expect([at(50), at(90)]).toEqual([0, 1]); T.poles([]);
});
it('nothing is parked where traffic drives', () => {
  const e = world.edges.find((q) => q.cls === 5 && q.lf === 1 && q.lb === 1 && q.len > 900 && !q.bridge)!, i = Math.floor(e.pts.length / 6) * 3, p = e.pts, a = Math.atan2(p[i + 4] - p[i + 1], p[i + 3] - p[i]);
  const x = (p[i] + p[i + 3]) / 2, y = (p[i + 1] + p[i + 4]) / 2, beside = (d: number) => blocksLane(world, x - Math.sin(a) * d, y + Math.cos(a) * d, a, 'sedan');
  expect([beside(15), beside(-15), beside(e.w / 2 - 11), beside(11 - e.w / 2)]).toEqual([true, true, false, false]);
});
