/**
 * Reads a parking lot's painted stall lines from the photoreal city: renders the lot top-down (in memory
 * only, nothing stored), finds bright thin stripes, then the stripe direction and spacing (~2.4–3.2 m) by
 * a periodicity search, the stall rows along that direction, and returns stall centres between lines.
 */
import * as THREE from 'three';

const PX = 640;

export function scanLot(gl: THREE.WebGLRenderer, holder: THREE.Object3D, pts: number[], focusX: number, focusZ: number, groundY: number): [number, number, number][] | null {
  // region: the lot's bbox, capped to 110 m around the part nearest the player
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]); }
  const span = 1100;
  const cx = Math.min(x1 - span / 2, Math.max(x0 + span / 2, focusX)), cz = Math.min(z1 - span / 2, Math.max(z0 + span / 2, focusZ));
  const half = Math.min(span, Math.max(x1 - x0, z1 - z0)) / 2 + 20;
  const ccx = x1 - x0 < span ? (x0 + x1) / 2 : cx, ccz = z1 - z0 < span ? (z0 + z1) / 2 : cz;
  const mpp = (2 * half) / PX; // game units per pixel

  // top-down render of just the scan
  const rt = new THREE.WebGLRenderTarget(PX, PX);
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 10, 20000);
  cam.position.set(ccx, groundY + 4000, ccz); cam.up.set(0, 0, -1); cam.lookAt(ccx, groundY, ccz);
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const parent = holder.parent, sc = new THREE.Scene();
  sc.add(holder);
  const prev = gl.getRenderTarget();
  gl.setRenderTarget(rt); gl.setClearColor(0x000000, 1); gl.clear(); gl.render(sc, cam);
  const px = new Uint8Array(PX * PX * 4);
  gl.readRenderTargetPixels(rt, 0, 0, PX, PX, px);
  gl.setRenderTarget(prev);
  parent?.add(holder);
  rt.dispose();
  // pixel (c, r from bottom) → world
  const wx = (c: number) => ccx - half + (c + 0.5) * mpp, wz = (r: number) => ccz + half - (r + 0.5) * mpp;

  // inside-lot mask
  const inLot = (x: number, z: number) => {
    let inside = false;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
      if ((yi > z) !== (yj > z) && x < ((xj - xi) * (z - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  // luma + local mean (box blur via integral image, ~1.5 m)
  const L = new Float32Array(PX * PX), I = new Float64Array((PX + 1) * (PX + 1));
  for (let k = 0; k < PX * PX; k++) L[k] = 0.3 * px[k * 4] + 0.59 * px[k * 4 + 1] + 0.11 * px[k * 4 + 2];
  for (let r = 0; r < PX; r++) { let row = 0; for (let c = 0; c < PX; c++) { row += L[r * PX + c]; I[(r + 1) * (PX + 1) + c + 1] = I[r * (PX + 1) + c + 1] + row; } }
  const B = Math.max(2, Math.round(15 / mpp));
  const mean = (c: number, r: number) => {
    const a0 = Math.max(0, c - B), a1 = Math.min(PX, c + B + 1), b0 = Math.max(0, r - B), b1 = Math.min(PX, r + B + 1);
    return (I[b1 * (PX + 1) + a1] - I[b0 * (PX + 1) + a1] - I[b1 * (PX + 1) + a0] + I[b0 * (PX + 1) + a0]) / ((a1 - a0) * (b1 - b0));
  };
  // white stripe pixels inside the lot
  const wxs: number[] = [], wzs: number[] = [];
  for (let r = 0; r < PX; r += 1) for (let c = 0; c < PX; c += 1) {
    const k = r * PX + c, R = px[k * 4], G = px[k * 4 + 1], Bl = px[k * 4 + 2];
    if (L[k] < mean(c, r) + 32) continue;
    if (Math.max(R, G, Bl) - Math.min(R, G, Bl) > 40) continue; // paint is white/near-grey
    const x = wx(c), z = wz(r);
    if (!inLot(x, z)) continue;
    wxs.push(x); wzs.push(z);
  }
  const N = wxs.length;
  if (N < 200) return null;
  // stripe direction and spacing: maximise periodicity of the across-stripe coordinate
  let best = { score: 0, th: 0, P: 27, ph: 0 };
  const evalAt = (th: number, P: number) => {
    const nx = -Math.sin(th), nz = Math.cos(th);
    let sr = 0, si = 0;
    for (let k = 0; k < N; k++) { const s = (wxs[k] * nx + wzs[k] * nz) * ((2 * Math.PI) / P); sr += Math.cos(s); si += Math.sin(s); }
    return { score: Math.hypot(sr, si) / N, ph: Math.atan2(si, sr) };
  };
  for (let d = 0; d < 180; d += 2) for (let P = 24; P <= 32; P += 1) {
    const th = (d * Math.PI) / 180, e = evalAt(th, P);
    if (e.score > best.score) best = { score: e.score, th, P, ph: e.ph };
  }
  for (let d = -2; d <= 2; d += 0.5) for (let P = best.P - 0.8; P <= best.P + 0.8; P += 0.2) {
    const th = best.th + (d * Math.PI) / 180, e = evalAt(th, P);
    if (e.score > best.score) best = { score: e.score, th, P, ph: e.ph };
  }
  if (best.score < 0.12) return null; // no clear stripe pattern
  const { th, P, ph } = best;
  const dx = Math.cos(th), dz = Math.sin(th), nx = -dz, nz = dx;
  // stripe positions s_k = (ph/2π + k)·P; rows: where stripe pixels pile up along the stripe direction
  const sOf = (x: number, z: number) => x * nx + z * nz, tOf = (x: number, z: number) => x * dx + z * dz;
  const onLine = (s: number) => { let f = (s / P - ph / (2 * Math.PI)) % 1; if (f < 0) f += 1; return Math.min(f, 1 - f) * P < 3; };
  const ts: number[] = [];
  for (let k = 0; k < N; k++) if (onLine(sOf(wxs[k], wzs[k]))) ts.push(tOf(wxs[k], wzs[k]));
  if (ts.length < 100) return null;
  const tMin = Math.min(...ts), tMax = Math.max(...ts), bin = 5;
  const hist = new Float32Array(Math.ceil((tMax - tMin) / bin) + 1);
  for (const t of ts) hist[Math.floor((t - tMin) / bin)]++;
  const avg = ts.length / hist.length;
  const rows: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= hist.length; i++) {
    const on = i < hist.length && hist[i] > avg * 0.9;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { const len = (i - start) * bin; if (len >= 35 && len <= 130) rows.push([tMin + start * bin, tMin + i * bin]); start = -1; }
  }
  // stalls: between neighbouring stripes, in rows deep enough for one (≈5.5 m) or two nose-to-nose
  const stalls: [number, number, number][] = [];
  const sVals = wxs.map((x, k) => sOf(x, wzs[k]));
  const s0 = Math.min(...sVals), s1 = Math.max(...sVals);
  const kFirst = Math.ceil((s0 / P - ph / (2 * Math.PI))), kLast = Math.floor((s1 / P - ph / (2 * Math.PI)));
  // which stripes are actually painted in which row (so no cars in aisles, planters or drive lanes)
  const seen = new Map<string, number>();
  for (let k = 0; k < N; k++) {
    const sv = sOf(wxs[k], wzs[k]); if (!onLine(sv)) continue;
    const tv = tOf(wxs[k], wzs[k]), ri = rows.findIndex(([a, b]) => tv >= a && tv <= b); if (ri < 0) continue;
    const kk = Math.round(sv / P - ph / (2 * Math.PI)), key = kk + ':' + ri;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  rows.forEach(([a, b], ri) => {
    const depth = b - a, n = depth > 90 ? 2 : 1;
    for (let q = 0; q < n; q++) {
      const t = n === 1 ? (a + b) / 2 : a + depth * (q === 0 ? 0.25 : 0.75);
      for (let k = kFirst; k < kLast; k++) {
        if ((seen.get(k + ':' + ri) ?? 0) + (seen.get(k + 1 + ':' + ri) ?? 0) < 6) continue; // no paint here
        const s = (k + ph / (2 * Math.PI) + 0.5) * P; // midway between stripe k and k+1
        const x = s * nx + t * dx, z = s * nz + t * dz;
        if (!inLot(x, z)) continue;
        stalls.push([x, z, th + (q === 0 ? 0 : Math.PI)]);
      }
    }
  });
  return stalls.length >= 4 ? stalls : null;
}
