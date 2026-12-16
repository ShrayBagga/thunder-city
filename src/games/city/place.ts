/**
 * Where a piece of the game's world is on the real map. Every world (Rocklin, or a piece of the world built by usa.ts) is a
 * flat plane with its own centre, 10 units per metre, +x east, +y south; these convert between planes and lat/lon.
 */
import { CITY } from './assets';

export interface Frame {
  lat: number; lon: number;
  /** Game units per degree of longitude / latitude. */
  kx: number; ky: number;
  /** Rocklin: the hand-built map, with its lidar, rebuilt streets and story. */
  home: boolean;
}

export const ROCKLIN: Frame = { lat: 38.802, lon: -121.2565, kx: 111320 * Math.cos((38.802 * Math.PI) / 180) * 10, ky: 110574 * 10, home: true };

export const toLL = (f: Frame, x: number, y: number) => ({ lat: f.lat - y / f.ky, lon: f.lon + x / f.kx });
export const toXY = (f: Frame, lat: number, lon: number) => ({ x: (lon - f.lon) * f.kx, y: (f.lat - lat) * f.ky });
/** The same spot on another plane. */
export const reframe = (from: Frame, to: Frame) => (x: number, y: number): [number, number] =>
  [((x / from.kx) + from.lon - to.lon) * to.kx, ((y / from.ky) - from.lat + to.lat) * to.ky];

/* Pieces of the world are centred on the map tiles their data comes in. */
export const Z = 14;
const N = 2 ** Z;
export const tileX = (lon: number) => ((lon + 180) / 360) * N;
export const tileY = (lat: number) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N; };
export const tileLon = (x: number) => (x / N) * 360 - 180;
export const tileLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI;

export function frameOf(tx: number, ty: number): Frame {
  const lat = tileLat(ty + 0.5), f = (lat * Math.PI) / 180;
  return {
    lat, lon: tileLon(tx + 0.5), home: false,
    kx: (111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f) + 0.118 * Math.cos(5 * f)) * 10,
    ky: (111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f)) * 10,
  };
}

/* How far the sea level Google's 3D city is measured from lies above the one ground heights use, metres: a fine grid for
   the US (scripts/usa/geoid.py), a plainer one for the rest of the world (geoid_world.py). Half a degree to a cell. */
interface Grid { top: number; w: number; h: number; d: Int16Array }
const US_BOX = (lat: number, lon: number) => lat > 16 && lat < 72 && lon > -180 && lon < -60;
const grids: { us?: Grid; world?: Grid } = {}, coming: { us?: Promise<void>; world?: Promise<void> } = {};
export function loadGeoid(lat: number, lon: number) {
  const k = US_BOX(lat, lon) ? 'us' : 'world';
  return (coming[k] ??= fetch(`${CITY}${k}-geoid.bin`).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); })
    .then((b) => { grids[k] = { d: new Int16Array(b), ...(k === 'us' ? { top: 72, w: 241, h: 113 } : { top: 90, w: 721, h: 361 }) }; })
    .catch((e) => { coming[k] = undefined; throw e; }));
}
export function geoidAt(lat: number, lon: number) {
  const g = US_BOX(lat, lon) ? grids.us ?? grids.world : grids.world;
  if (!g) return US_BOX(lat, lon) ? -30 : 0;
  const fx = Math.max(0, Math.min(g.w - 1.001, (lon + 180) * 2)), fy = Math.max(0, Math.min(g.h - 1.001, (g.top - lat) * 2));
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, k = j * g.w + i, n = k + g.w;
  return ((g.d[k] * (1 - u) + g.d[k + 1] * u) * (1 - v) + (g.d[n] * (1 - u) + g.d[n + 1] * u) * v) / 100;
}
