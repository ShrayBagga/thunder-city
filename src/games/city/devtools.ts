/**
 * Dev-only helpers for checking the photo city from the browser console (never shipped: imported behind
 * import.meta.env.DEV). In a hidden/background browser pane the tile queues stall, so everything here pumps
 * them by hand.
 *
 *   await __dev.boot()                 start the game, wait for tiles
 *   await __dev.go(x, z)               move the player and let tiles load
 *   await __dev.shot(x, z, h, tx, tz)  render a still from a free camera into a full-page overlay
 *   __dev.hide()                       remove the overlay
 *   await __dev.drive(input, frames)   step the game with a fixed input (the hidden pane runs no game loop) and render
 *   __dev.flat(radius)                 ledge test on paved land cover around the player
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { NO_INPUT, step, type City, type Input } from './sim';
import { fineHeightAt } from './rocklin';

export function installDevTools(city: City, r: any) {
  const P = () => r.photo;
  const pump = () => {
    const T = P()?.tiles; if (!T) return;
    const all = [T.parseQueue, T.processNodeQueue];
    const oq = T.downloadQueue?.originQueues; if (oq) for (const q of oq.values()) all.push(q);
    for (const q of all) if (q && q._runjobs) { q.scheduled = false; q._runjobs(); }
  };
  const tick = async (n: number) => { for (let k = 0; k < n; k++) { pump(); r.render(0.033); await new Promise((res) => setTimeout(res, 0)); } };
  const surf = (x: number, z: number) => { const y = P()?.floorBelow(x, r.ground(x, z, 0) + 600, z, 1200); return y == null ? r.ground(x, z, 0) : y; };
  let overlay: HTMLImageElement | null = null;
  const dev = {
    pump, tick, surf,
    near: () => r.near, // the rebuilt area (stats, lamps, shrubs)
    photo: () => r.photo, // the cleaned photo scan (shapedN, shapeSkip, cleaned)
    realWalls: () => r.realWalls, // rebuilt house walls (areas, offset)
    view: () => r, city: () => city, // the renderer and the sim, for one-off checks
    async boot(frames = 300) {
      const t0 = performance.now();
      while (!P() && performance.now() - t0 < 15000) { r.render(0.033); await new Promise((res) => setTimeout(res, 0)); }
      r.resize(1024, 768);
      await tick(frames);
      return P()?.tiles.stats.loaded;
    },
    async go(x: number, z: number, frames = 220) { city.player.x = x; city.player.y = z; await tick(frames); },
    async shot(x: number, z: number, h: number, tx: number, tz: number, th = 0, frames = 30) {
      const cam = r.cam;
      let url = '';
      for (let k = 0; k < frames; k++) {
        pump();
        const gnd = (X: number, Z: number) => fineHeightAt(city.world, X, Z); // bare ground (lidar), not roofs
        cam.position.set(x, gnd(x, z) + h, z); cam.lookAt(tx, gnd(tx, tz) + th, tz); cam.updateMatrixWorld();
        P()?.update(cam, city.player.x, city.player.y, 0, 0, 0);
        r.gl.render(r.scene, cam);
        if (k === frames - 1) url = r.gl.domElement.toDataURL('image/jpeg', 0.8); // same task as the render: the game loop moves the camera between frames
        await new Promise((res) => setTimeout(res, 10));
      }
      if (!overlay) { overlay = document.createElement('img'); overlay.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;object-fit:contain;background:#000'; document.body.appendChild(overlay); }
      overlay.style.display = 'block'; overlay.src = url;
    },
    /** Render from an exact camera (game-unit position, forward and up, vertical fov in degrees) at 4:3, e.g. a source
     *  photo's own pose, to compare the street scene against the photo. `tone` false turns off the filmic tone curve. */
    async pose(p: number[], f: number[], u: number[], fov: number, tone = true, frames = 20) {
      const cam = r.cam, keep = { fov: cam.fov, aspect: cam.aspect, tm: r.gl.toneMapping };
      cam.fov = fov; cam.aspect = 4 / 3; cam.updateProjectionMatrix();
      if (!tone) r.gl.toneMapping = 0; // THREE.NoToneMapping
      let url = '';
      for (let k = 0; k < frames; k++) {
        pump();
        cam.position.set(p[0], p[1], p[2]); cam.up.set(u[0], u[1], u[2]);
        cam.lookAt(p[0] + f[0] * 100, p[1] + f[1] * 100, p[2] + f[2] * 100); cam.updateMatrixWorld();
        P()?.update(cam, city.player.x, city.player.y, 0, 0, 0);
        r.gl.render(r.scene, cam);
        if (k === frames - 1) url = r.gl.domElement.toDataURL('image/jpeg', 0.9);
        await new Promise((res) => setTimeout(res, 10));
      }
      cam.fov = keep.fov; cam.aspect = keep.aspect; cam.up.set(0, 1, 0); cam.updateProjectionMatrix(); r.gl.toneMapping = keep.tm;
      if (!overlay) { overlay = document.createElement('img'); overlay.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;object-fit:contain;background:#000'; document.body.appendChild(overlay); }
      overlay.style.display = 'block'; overlay.src = url;
    },
    hide() { if (overlay) overlay.style.display = 'none'; },
    /** Read or set the time of day (hours). The game clock runs an hour per 30 s, so set it right before each shot. */
    clock(h?: number) { if (h != null) city.clock = h; return city.clock; },
    async drive(input: Partial<Input>, frames = 60, snap = false) {
      for (let k = 0; k < frames; k++) {
        pump(); step(city, { ...NO_INPUT, ...input }); r.render(1 / 60);
        if (snap && k === frames - 1) dev.snap(); // same task as the render, or the canvas reads back blank
        else if (k % 10 === 9) await new Promise((res) => setTimeout(res, 0));
      }
      const pc = city.cars.find((k) => k.id === city.player.car);
      return pc && { mph: Math.round(Math.hypot(pc.vx, pc.vy) / 10 * 2.237), slideDeg: Math.round(Math.atan2(-pc.vx * Math.sin(pc.a) + pc.vy * Math.cos(pc.a), pc.vx * Math.cos(pc.a) + pc.vy * Math.sin(pc.a)) * 57.3), x: Math.round(pc.x), y: Math.round(pc.y) };
    },
    /** Show the canvas in the overlay; only right after a render in the same task (see drive's `snap`). */
    snap() {
      const url = r.gl.domElement.toDataURL('image/jpeg', 0.85);
      if (!overlay) { overlay = document.createElement('img'); overlay.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;object-fit:contain;background:#000'; document.body.appendChild(overlay); }
      overlay.style.display = 'block'; overlay.src = url;
    },
    /** Steps between neighbouring 4 m samples of the visible surface, per paved land-cover class. */
    flat(RAD = 2000) {
      const w = city.world, L = w.landcover!, pl = city.player;
      const cls = (x: number, z: number) => { const i = Math.floor((x - L.x0) / L.px), j = Math.floor((z - L.y0) / L.px); return i < 0 || j < 0 || i >= L.w || j >= L.h ? 0 : L.data[j * L.w + i]; };
      const nearB = (x: number, z: number) => w.buildings.some((b) => !(x < b.minx - 40 || x > b.maxx + 40 || z < b.miny - 40 || z > b.maxy + 40));
      const NAMES: Record<number, string> = { 1: 'road', 2: 'sidewalk', 3: 'parking', 5: 'pitch' }, S = 40;
      const grid = new Map<string, { y: number; k: number }>();
      for (let x = -RAD; x <= RAD; x += S) for (let z = -RAD; z <= RAD; z += S) {
        if (x * x + z * z > RAD * RAD) continue;
        const X = pl.x + x, Z = pl.y + z, k = cls(X, Z);
        if (!NAMES[k] || nearB(X, Z)) continue;
        const y = P().floorBelow(X, r.ground(X, Z, 0) + 400, Z, 800);
        if (y !== null) grid.set(x / S + ',' + z / S, { y, k });
      }
      const steps: Record<number, number[]> = {};
      for (const [key, p] of grid) {
        const [i, j] = key.split(',').map(Number);
        for (const nb of [i + 1 + ',' + j, i + ',' + (j + 1)]) { const q = grid.get(nb); if (q && q.k === p.k) (steps[p.k] ??= []).push(Math.abs(q.y - p.y) / 10); }
      }
      const out: Record<string, unknown> = {};
      for (const k in steps) { const s = steps[k].sort((a, b) => a - b); out[NAMES[k]] = { pairs: s.length, over50: s.filter((v) => v > 0.5).length, max: +s[s.length - 1].toFixed(2) }; }
      return out;
    },
  };
  /** Wall test on reshaped buildings near the player: horizontal rays at each outer face (0.5 / 1.5 / 2.5 m up,
   *  5 spots per edge ≥ 4 m long). lean = |hit at 2.5 m − hit at 0.5 m| (vertical walls → 0); wander = spread of
   *  the 1.5 m hits along an edge (straight walls → 0). Metres, medians over edges. */
  (dev as any).walls = async (count = 10) => {
    const ph = P(), lean: number[] = [], wander: number[] = [];
    let edges = 0;
    const s0 = city.world.schools[0];
    const list = city.world.buildings.filter((b) => ph.bprep.has(b.id) && Math.hypot((b.minx + b.maxx) / 2 - s0.x, (b.miny + b.maxy) / 2 - s0.y) < s0.r * 0.8)
      .sort((a, b) => (b.maxx - b.minx) * (b.maxy - b.miny) - (a.maxx - a.minx) * (a.maxy - a.miny)).slice(0, count);
    for (const b of list) {
      const p = ph.bprep.get(b.id);
      // park the camera above the building so its finest tiles are the ones shown
      const cx = (b.minx + b.maxx) / 2, cz = (b.miny + b.maxy) / 2, span = Math.max(b.maxx - b.minx, b.maxy - b.miny);
      await dev.go(cx, cz, 60);
      await dev.shot(cx + 1, cz + 1, Math.max(250, span * 0.9), cx, cz, 0, 60);
      const np = p.pts.length / 2;
      for (let i = 0, j = np - 1; i < np; j = i++) {
        const ax = p.pts[j * 2], az = p.pts[j * 2 + 1], bx = p.pts[i * 2], bz = p.pts[i * 2 + 1], L = Math.hypot(bx - ax, bz - az);
        if (L < 40) continue;
        const ix = p.inN[i * 2], iz = p.inN[i * 2 + 1], off = p.faceOff[i];
        const mid: number[] = [];
        for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
          const fx = ax + (bx - ax) * t - ix * off, fz = az + (bz - az) * t - iz * off, g = fineHeightAt(city.world, fx, fz);
          const hit = (h: number) => { const d = ph.rayHit(fx - ix * 60, g + h, fz - iz * 60, ix, 0, iz, 140); return d == null ? NaN : (d - 60) / 10; };
          const a = hit(5), m = hit(15), c = hit(25);
          if (a === a && c === c) lean.push(Math.abs(c - a));
          if (m === m) mid.push(m);
        }
        if (mid.length >= 3) { const mu = mid.reduce((s2, v) => s2 + v, 0) / mid.length; wander.push(Math.sqrt(mid.reduce((s2, v) => s2 + (v - mu) ** 2, 0) / mid.length)); edges++; }
      }
    }
    const med = (a: number[]) => { const s2 = [...a].sort((x, y) => x - y); return s2.length ? +s2[Math.floor(s2.length / 2)].toFixed(2) : null; };
    const p90 = (a: number[]) => { const s2 = [...a].sort((x, y) => x - y); return s2.length ? +s2[Math.floor(s2.length * 0.9)].toFixed(2) : null; };
    return { edges, lean_med: med(lean), lean_p90: p90(lean), wander_med: med(wander), wander_p90: p90(wander) };
  };
  /** Scan vs lidar around the player (metres): on open ground / low plants / parked cars / trees the scan should
   *  sit on the measured ground; on roofs it should match the measured top. */
  (dev as any).fusion = (RAD = 1500) => {
    const S = city.world.surveys[0]; if (!S) return 'no survey';
    const pl = city.player, out: Record<string, number[]> = { ground: [], tree: [], car: [], roof: [] };
    for (let x = -RAD; x <= RAD; x += 30) for (let z = -RAD; z <= RAD; z += 30) {
      const X = pl.x + x, Z = pl.y + z, i = Math.floor((X - S.x0) / S.cell), j = Math.floor((Z - S.y0) / S.cell);
      if (i < 1 || j < 1 || i >= S.nx - 1 || j >= S.ny - 1) continue;
      const q = j * S.nx + i, k = S.cls[q];
      const key = k === 1 || k === 2 ? 'ground' : k === 3 ? 'tree' : k === 5 ? 'car' : k === 4 ? 'roof' : null;
      if (!key) continue;
      const y = P().floorBelow(X, S.top[q] + 300, Z, 900); if (y == null) continue;
      out[key].push(((key === 'roof' ? y - S.top[q] : y - S.ground[q]) / 10));
    }
    const r: Record<string, unknown> = {};
    for (const k in out) { const a = out[k].map(Math.abs).sort((p2, q2) => p2 - q2); if (a.length) r[k] = { n: a.length, med: +a[a.length >> 1].toFixed(2), p90: +a[Math.floor(a.length * 0.9)].toFixed(2), over50cm: +(a.filter((v) => v > 0.5).length / a.length).toFixed(3) }; }
    return r;
  };
  (window as any).__dev = dev;
}
