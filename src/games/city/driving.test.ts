/**
 * How the cars handle, measured on a flat, empty map: acceleration, braking, cornering grip, handbrake slides and
 * recovery, parking-speed turning, and that nothing goes NaN. The ranges are the tuning targets (a little grippier and
 * quicker than real cars); if a change moves a number out of range, the car will feel different.
 */
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { buildWorld, type RawWorld } from './rocklin';
import { HYPER, MODELS, NO_INPUT, createCity, spawnCar, step, type CarKind, type Input } from './sim';

// every spot counts as paved road (no off-road slowdown), not a bridge, unless `land.grass`
const land = vi.hoisted(() => ({ grass: false }));
vi.mock('./rocklin', async (orig) => {
  const m = await orig<typeof import('./rocklin')>();
  return { ...m, roadAt: () => (land.grass ? null : { edge: { bridge: false, cls: 1 }, seg: 0, t: 0, dist: 0, side: 1, h: 0, s: 0 }) };
});
const raw = JSON.parse(readFileSync('public/city/v1/rocklin.json', 'utf8')) as RawWorld;
const hb = readFileSync('public/city/v1/rocklin-h.bin');
const world = buildWorld({ ...raw, buildings: [] }, new Int16Array(hb.byteLength / 2));
const MPH = 1 / 10 * 2.237;

function setup(kind: CarKind) {
  const c = createCity(world, 1);
  c.rain = 0;
  const car = spawnCar(c, kind, '#fff', 0, 0, 0, 'player');
  c.player.car = car.id;
  c.player.x = 0; c.player.y = 0;
  return { c, car };
}
function run(c: ReturnType<typeof setup>['c'], car: ReturnType<typeof setup>['car'], input: Partial<Input>, secs: number, each?: (t: number) => void) {
  for (let i = 0; i < Math.round(secs * 60); i++) {
    c.cars = [car]; c.peds = []; c.stars = 0;
    step(c, { ...NO_INPUT, ...input });
    each?.(i / 60);
  }
}
const sp = (car: { vx: number; vy: number }) => Math.hypot(car.vx, car.vy);
function hold(c: ReturnType<typeof setup>['c'], car: ReturnType<typeof setup>['car'], mph: number, steer: number, secs: number, each?: (t: number) => void) {
  for (let i = 0; i < Math.round(secs * 60); i++) {
    c.cars = [car]; c.peds = []; c.stars = 0;
    const v = sp(car) * MPH;
    step(c, { ...NO_INPUT, x: steer, gas: v < mph ? 1 : 0, brake: v > mph + 3 ? 0.3 : 0 });
    each?.(i / 60);
  }
}

it('cars handle like cars', () => {
  const out: Record<string, Record<string, number | string>> = {};
  for (const kind of ['sedan', 'sports', 'pickup'] as CarKind[]) {
    const r: Record<string, number | string> = {};
    // 0-60, top speed
    let { c, car } = setup(kind);
    let t60 = NaN;
    run(c, car, { gas: 1 }, 40, (t) => { if (isNaN(t60) && sp(car) * MPH >= 60) t60 = t; });
    r.zeroTo60 = +t60.toFixed(2); r.topMph = Math.round(sp(car) * MPH);
    // braking from 60
    ({ c, car } = setup(kind)); car.vx = 60 / MPH;
    const x0 = car.x; let tb = NaN, xb = NaN;
    run(c, car, { brake: 1 }, 6, (t) => { if (isNaN(tb) && (sp(car) < 2 || car.vx < 0)) { tb = t; xb = car.x; } });
    r.brakeFrom60_m = +((xb - x0) / 10).toFixed(1); r.brakeFrom60_s = +tb.toFixed(2);
    // coast from 60 for 3 s
    ({ c, car } = setup(kind)); car.vx = 60 / MPH;
    run(c, car, {}, 3); r.coast3s_mph = Math.round(sp(car) * MPH);
    // steady full-lock circle at 30 and 60 mph
    for (const mph of [30, 60]) {
      ({ c, car } = setup(kind)); car.vx = mph / MPH;
      let slipMax = 0, turned = 0, prev = car.a;
      hold(c, car, mph, 1, 4, (t) => { let d = car.a - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; prev = car.a; if (t >= 3) turned += d; });
      const w = turned; // rad/s over the last second (unwrapped)
      hold(c, car, mph, 1, 0.5, () => { const fx = Math.cos(car.a), fy = Math.sin(car.a); slipMax = Math.max(slipMax, Math.abs(Math.atan2(-car.vx * fy + car.vy * fx, car.vx * fx + car.vy * fy))); });
      r[`lock${mph}_g`] = +((Math.abs(w) * sp(car)) / 98).toFixed(2);
      r[`lock${mph}_radius_m`] = +(sp(car) / Math.abs(w) / 10).toFixed(1);
      r[`lock${mph}_mphHeld`] = Math.round(sp(car) * MPH);
      r[`lock${mph}_bodySlipDeg`] = Math.round((slipMax * 180) / Math.PI);
    }
    // handbrake turn at 40 mph: steer + handbrake 0.8 s, then release
    ({ c, car } = setup(kind)); car.vx = 40 / MPH;
    run(c, car, { x: 1, handbrake: true }, 0.8);
    run(c, car, { gas: 1 }, 1.2);
    r.handbrake40_turnDeg = Math.round((car.a * 180) / Math.PI); r.handbrake40_mphAfter = Math.round(sp(car) * MPH);
    // handbrake tap at 60 mph, then let go of everything / hold the gas: recover or spin?
    for (const after of ['coast', 'gas'] as const) {
      ({ c, car } = setup(kind)); car.vx = 60 / MPH;
      run(c, car, { x: 1, handbrake: true }, 0.35);
      const aTap = car.a;
      run(c, car, after === 'gas' ? { gas: 1 } : {}, 2);
      const slideDeg = Math.round((Math.atan2(-car.vx * Math.sin(car.a) + car.vy * Math.cos(car.a), car.vx * Math.cos(car.a) + car.vy * Math.sin(car.a)) * 180) / Math.PI);
      r[`hbTap60_${after}_turnAfterDeg`] = Math.round(((car.a - aTap) * 180) / Math.PI); r[`hbTap60_${after}_slideDeg`] = slideDeg; r[`hbTap60_${after}_mph`] = Math.round(sp(car) * MPH);
    }
    // lane change at 60 mph, then hands off: does it settle?
    ({ c, car } = setup(kind)); car.vx = 60 / MPH;
    hold(c, car, 60, 1, 0.35); hold(c, car, 60, -1, 0.35);
    const aMid = car.a; hold(c, car, 60, 0, 2);
    r.laneChange_settleDeg = +(((car.a - aMid) * 180) / Math.PI).toFixed(1);
    r.laneChange_bodySlipDeg = Math.round((Math.abs(Math.atan2(-car.vx * Math.sin(car.a) + car.vy * Math.cos(car.a), car.vx * Math.cos(car.a) + car.vy * Math.sin(car.a))) * 180) / Math.PI);
    // parking speeds: full lock at 5 mph, reversing with the wheel turned, standing still with the wheel turned
    ({ c, car } = setup(kind)); car.vx = 5 / MPH;
    let turned5 = 0, prev5 = car.a;
    hold(c, car, 5, 1, 3, () => { let d = car.a - prev5; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; prev5 = car.a; turned5 += d; });
    r.lock5_radius_m = +((sp(car) * 3) / Math.abs(turned5) / 10).toFixed(1);
    ({ c, car } = setup(kind));
    run(c, car, { brake: 1 }, 2); r.reverseStraight2s_mph = -Math.round(sp(car) * MPH);
    ({ c, car } = setup(kind));
    run(c, car, { brake: 1, x: 1 }, 2);
    r.reverse2s_mph = -Math.round(sp(car) * MPH); r.reverse2s_turnDeg = Math.round((car.a * 180) / Math.PI);
    ({ c, car } = setup(kind));
    run(c, car, { x: 1 }, 2);
    r.still_moved_m = +(Math.hypot(car.x, car.y) / 10).toFixed(2); r.still_turnDeg = Math.round((car.a * 180) / Math.PI);
    // driverless car shoved at 30 mph slides to a stop
    ({ c, car } = setup(kind)); car.driver = 'none'; c.player.car = -1; car.vx = 30 / MPH;
    run(c, car, {}, 3); r.parkedShove_slide_m = +(car.x / 10).toFixed(1); r.parkedShove_mph = Math.round(sp(car) * MPH);
    r.nan = [car.x, car.y, car.a, car.vx, car.vy, car.yaw ?? 0].some((v) => !Number.isFinite(v)) ? 'NaN!' : 'ok';
    out[kind] = r;
  }
  const S = out.sedan as Record<string, number>, P = out.sports as Record<string, number>, K = out.pickup as Record<string, number>;
  for (const r of [S, P, K]) {
    expect(r.nan).toBe('ok');
    expect(r.brakeFrom60_m).toBeGreaterThan(11); expect(r.brakeFrom60_m).toBeLessThan(30); // not a wall, not a sled
    expect(r.coast3s_mph).toBeGreaterThan(40); // letting off the gas doesn't slam the brakes
    expect(r.lock60_g).toBeGreaterThan(0.85); expect(r.lock60_g).toBeLessThan(1.6); // tyres, not rails
    expect(Math.abs(r.lock60_bodySlipDeg)).toBeLessThan(8); // full lock at speed doesn't spin you
    expect(Math.abs(r.hbTap60_gas_slideDeg)).toBeLessThan(10); // a handbrake tap, then gas: back in line
    expect(Math.abs(r.hbTap60_gas_turnAfterDeg)).toBeGreaterThan(20); // ...after a real slide
    expect(r.lock5_radius_m).toBeLessThan(7.5); // parking-lot turns
    expect(r.still_moved_m).toBe(0);
    expect(r.parkedShove_mph).toBe(0); // a shoved parked car stops
  }
  expect(S.zeroTo60).toBeGreaterThan(4.5); expect(S.zeroTo60).toBeLessThan(7.5);
  expect(P.zeroTo60).toBeLessThan(4); expect(P.topMph).toBeGreaterThan(S.topMph);
  expect(K.zeroTo60).toBeGreaterThan(S.zeroTo60);
  expect(Math.abs(S.hbTap60_coast_slideDeg)).toBeLessThan(20); // ordinary cars catch a slide by themselves
});

it('each car has its own strengths', () => {
  const KINDS = Object.keys(MODELS) as CarKind[], out = {} as Record<CarKind, { to60: number; top: number; brake: number; grass: number }>;
  for (const kind of KINDS) {
    let { c, car } = setup(kind), to60 = NaN;
    run(c, car, { gas: 1 }, 40, (t) => { if (isNaN(to60) && sp(car) * MPH >= 60) to60 = t; });
    const top = sp(car) * MPH;
    ({ c, car } = setup(kind)); car.vx = 60 / MPH;
    let brake = NaN;
    run(c, car, { brake: 1 }, 6, () => { if (isNaN(brake) && sp(car) < 2) brake = car.x / 10; });
    land.grass = true;
    ({ c, car } = setup(kind)); run(c, car, { gas: 1 }, 30);
    land.grass = false;
    out[kind] = { to60: +to60.toFixed(1), top: Math.round(top), brake: +brake.toFixed(1), grass: Math.round(sp(car) * MPH) };
  }
  console.table(out);
  const best = (k: 'to60' | 'top' | 'brake' | 'grass', most: boolean) => [...KINDS].sort((a, b) => (most ? -1 : 1) * (out[a][k] - out[b][k]))[0];
  expect(best('top', true)).toBe('selva'); expect(best('to60', false)).toBe('selva'); expect(best('grass', true)).toBe('pickup');
  for (const k of KINDS) if (!HYPER.has(k)) { expect(out.sports.top).toBeGreaterThanOrEqual(out[k].top); expect(out.sports.to60).toBeLessThanOrEqual(out[k].to60); } // of what's on the road, the sports car
  expect(out.pickup.top).toBeLessThan(out.sedan.top); expect(out.sports.grass).toBeLessThan(out.sedan.grass);
  expect(new Set(KINDS.map((k) => JSON.stringify(out[k]))).size).toBe(KINDS.length); // no two alike
});
