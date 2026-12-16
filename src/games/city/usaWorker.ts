/**
 * Downloads and builds a piece of the world off the main thread (usa.ts talks to it). Everything comes free from public
 * servers the browser may read directly: roads, buildings, borders and land use from Overture Maps' own tiles, ground
 * heights from the AWS terrain tiles, and trees found in the US government's infrared aerial photos (NAIP, public
 * domain) or, abroad, the ones on the map.
 */
import { PMTiles } from 'pmtiles';
import { frameOf, tileLat, tileLon, tileX, tileY, toXY, Z, type Frame } from './place';
import { LANDCOVER } from './rocklin';
import { build, keepsLeft, plantTrees, readBase, readCountry, readGreens, readTile, type Dem, type Greens, type Place, type Tile, mend } from './usaBuild';
import { findTrees } from './usaTrees';

/** Streets reach this many tiles (about 1.9 km each) out from the middle one (the light version: one), buildings and trees one tile. */
let FAR = 2;
const NEAR = 1;
const BUCKET = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/';

const post = (m: unknown, move: Transferable[] = []) => (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, move);

/** The newest monthly release (only the last two are kept). */
let release: Promise<string> | null = null;
const maps = new Map<string, PMTiles>();
async function tile(theme: string, z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  release ??= fetch(`${BUCKET}?list-type=2&delimiter=/&prefix=tiles/`).then((r) => r.text()).then((t) => {
    const all = [...t.matchAll(/<Prefix>(tiles\/[\d.-]+\/)<\/Prefix>/g)].map((m) => m[1]).sort();
    if (!all.length) throw new Error('no map release');
    return all[all.length - 1];
  });
  const at = await release.catch((e) => { release = null; throw e; });
  let m = maps.get(theme);
  if (!m) maps.set(theme, (m = new PMTiles(`${BUCKET}${at}${theme}.pmtiles`)));
  return (await m.getZxy(z, x, y))?.data ?? null;
}

/** Newest-used results first out of the way: driving on reuses most of the last area. */
function keep<T>(max: number) {
  const m = new Map<string, Promise<T>>();
  return (k: string, make: () => Promise<T>) => {
    let v = m.get(k);
    if (v) m.delete(k); else { v = make(); v.catch(() => m.delete(k)); }
    m.set(k, v);
    while (m.size > max) m.delete(m.keys().next().value!);
    return v;
  };
}
const borders = keep<ArrayBuffer | null>(8), greens = keep<Greens | null>(16);
const streets = keep<Tile>(60), houses = keep<Tile['buildings']>(24), bases = keep<ReturnType<typeof readBase>>(16), dems = keep<Float32Array>(50), leaves = keep<number[]>(24);

async function pixels(url: string): Promise<{ d: Uint8ClampedArray; w: number; h: number }> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const g = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(b, 0, 0);
  return { d: g.getImageData(0, 0, b.width, b.height).data, w: b.width, h: b.height };
}

const height = (x: number, y: number) => dems(`${x}/${y}`, async () => {
  const { d } = await pixels(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`), h = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
  return mend(h);
});

/** One class per 4 m, the way scripts/rocklin/landcover.py paints Rocklin. */
function paint(p: Place) {
  const PX = 40, [x0, y0, x1, y1] = p.raw.bounds, w = Math.ceil((x1 - x0) / PX), h = Math.ceil((y1 - y0) / PX), data = new Uint8Array(w * h);
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  g.lineCap = g.lineJoin = 'round';
  const path = (q: number[], step = 2) => { for (let i = 0; i < q.length; i += step) { const x = (q[i] - x0) / PX, y = (q[i + 1] - y0) / PX; if (i) g.lineTo(x, y); else g.moveTo(x, y); } };
  const pass = (kind: (typeof LANDCOVER)[number], draw: () => void) => { // one class at a time: blended edge pixels would read as another class
    g.clearRect(0, 0, w, h); draw();
    const px = g.getImageData(0, 0, w, h).data, c = LANDCOVER.indexOf(kind);
    for (let i = 0; i < data.length; i++) if (px[i * 4 + 3] >= 128) data[i] = c;
  };
  for (const kind of ['yard', 'commercial', 'grass', 'pitch', 'parking', 'water'] as const) {
    const fill = (k: string) => { for (const a of p.areas) if (a.kind === k) { g.beginPath(); path(a.pts); g.closePath(); g.fill(); } };
    pass(kind, () => {
      fill(kind);
      if (kind === 'water') { g.globalCompositeOperation = 'destination-out'; fill('island'); g.globalCompositeOperation = 'source-over'; }
    });
  }
  pass('rail', () => { g.lineWidth = 50 / PX; for (const r of p.raw.rails) { g.beginPath(); path(r); g.stroke(); } });
  const road = (more: number, ok: (cls: number) => boolean) => { for (const e of p.raw.edges) if (!e[6] && ok(e[2])) { g.lineWidth = (e[5] + more) / PX; g.beginPath(); path(e[8], 3); g.stroke(); } };
  pass('sidewalk', () => { road(90, (c) => c > 1 && c < 7); g.lineWidth = 1; for (const k of p.walks) { g.beginPath(); path(k); g.stroke(); } });
  pass('road', () => road(0, () => true));
  return { data, x0, y0, px: PX, w, h };
}

async function make(id: number, lat: number, lon: number, lite: boolean) {
  FAR = lite ? 1 : 2;
  const tx = Math.floor(tileX(lon)), ty = Math.floor(tileY(lat)), frame: Frame = frameOf(tx, ty);
  const tiles = new Map<string, Tile>(), near = new Set<string>(), dem = new Map<string, Float32Array>(), base: ReturnType<typeof readBase> = [];
  const jobs: Promise<unknown>[] = [], seen = new Set<string>();
  let done = 0;
  const job = (p: Promise<unknown>) => jobs.push(p.then(() => post({ id, progress: ++done / jobs.length })));
  for (let j = -FAR; j <= FAR; j++) for (let i = -FAR; i <= FAR; i++) {
    const x = tx + i, y = ty + j, k = `${x}-${y}`, close = Math.max(Math.abs(i), Math.abs(j)) <= NEAR;
    if (close) near.add(k);
    const own = close ? houses(k, async () => readTile(x, y, null, await tile('buildings', Z, x, y)).buildings) : Promise.resolve([]);
    job(Promise.all([streets(k, async () => readTile(x, y, await tile('transportation', Z, x, y), null)), own]).then(([t, buildings]) => tiles.set(k, { ...t, buildings })));
    job(height(x, y).then((h) => dem.set(k, h)));
    const bk = `${x >> 1}/${y >> 1}`;
    if (!seen.has(bk)) { seen.add(bk); job(bases(bk, async () => { const b = await tile('base', Z - 1, x >> 1, y >> 1); return b ? readBase(x >> 1, y >> 1, b) : []; }).then((a) => base.push(...a))); }
  }
  let country = '';
  const bx = tileX(lon) / 4, by = tileY(lat) / 4, div = borders(`${bx | 0}/${by | 0}`, () => tile('divisions', Z - 2, Math.floor(bx), Math.floor(by))).then((b) => { if (b) country = readCountry(b, bx % 1, by % 1); }).catch(() => { /* drive on the right */ });
  job(div);
  await Promise.all(jobs);
  const nw = toXY(frame, tileLat(ty - FAR), tileLon(tx - FAR)), se = toXY(frame, tileLat(ty + FAR + 1), tileLon(tx + FAR + 1));
  const D: Dem = { at(la, lo) {
    const px = tileX(lo) * 256 - 0.5, py = tileY(la) * 256 - 0.5, i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j;
    const g = (a: number, b: number) => { // the edge tiles' last pixels repeat
      const qx = Math.max((tx - FAR) * 256, Math.min((tx + FAR + 1) * 256 - 1, a)), qy = Math.max((ty - FAR) * 256, Math.min((ty + FAR + 1) * 256 - 1, b));
      return dem.get(`${qx >> 8}-${qy >> 8}`)![(qy & 255) * 256 + (qx & 255)];
    };
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  } };
  const p = build(frame, tiles, near, base, D, [Math.round(nw.x), Math.round(nw.y), Math.round(se.x), Math.round(se.y)]);
  const cover = paint(p);
  post({ id, place: { country, left: keepsLeft(country), frame, raw: p.raw, heights: p.heights, lots: p.lots, pitches: p.pitches, railBridges: p.railBridges, cover } }, [p.heights.buffer, cover.data.buffer]);

  // then the trees, the middle tile first: the photo server is slow
  const order = [...near].map((k) => k.split('-').map(Number)).sort((a, b) => Math.hypot(a[0] - tx, a[1] - ty) - Math.hypot(b[0] - tx, b[1] - ty));
  const grow = async ([x, y]: number[]) => {
    const t = tiles.get(`${x}-${y}`)!, mapped = async () => {
      const g = await greens(`${x >> 1}/${y >> 1}`, async () => { const b = await tile('base', Z - 1, x >> 1, y >> 1); return b ? readGreens(x >> 1, y >> 1, b) : null; });
      return g ? plantTrees(x, y, t, base, g) : [];
    };
    const list = await leaves(`${x}-${y}`, () => (country === 'US' ? findTrees(x, y, t, pixels) : mapped())).catch(() => mapped()).catch(() => [] as number[]);
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 4) { const q = toXY(frame, list[i], list[i + 1]); out.push(Math.round(q.x), Math.round(q.y), list[i + 2], list[i + 3]); }
    post({ id, trees: out });
  };
  await grow(order[0]);
  if (lite) for (const o of order.slice(1)) await grow(o); // one photo in memory at a time
  else await Promise.all(order.slice(1).map(grow));
}

self.onmessage = (e: MessageEvent<{ id: number; lat: number; lon: number; lite: boolean }>) => {
  make(e.data.id, e.data.lat, e.data.lon, e.data.lite).catch((err: Error) => post({ id: e.data.id, error: err.message || String(err) }));
};
