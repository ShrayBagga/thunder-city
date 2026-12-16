/**
 * The whole world, one piece at a time: round wherever the player is, usaWorker.ts downloads and builds about 9 km of real
 * streets, buildings, ground and trees as a World like Rocklin's. Near its edge the next piece is built in the background
 * and the game moves over to it (sim.ts enterWorld, render3d.ts setWorld) without stopping. Rocklin itself stays the
 * hand-built map. Google's city covers the whole world (in 3D in the bigger
 * places), so it carries straight on.
 */
import { isLite } from './device';
import { loadGeoid, tileLat, tileLon, tileX, tileY, toLL, toXY, type Frame } from './place';
import { buildWorldGently, coverAt, treesOffRoads, type RawWorld, type World } from './rocklin';

interface Made { country: string; left: boolean; frame: Frame; raw: RawWorld; heights: Float32Array; lots: World['lots']; pitches: number[][]; railBridges: number[][]; cover: NonNullable<World['landcover']> }
type Reply = { id: number; progress?: number; place?: Made; trees?: number[]; error?: string };

let worker: Worker | null = null, nextId = 1;
const waiting = new Map<number, (m: Reply) => void>();

/** Builds the piece of the world round (lat, lon). Its trees follow tile by tile through `onTrees`, the nearest first. */
export function loadPlace(lat: number, lon: number, onProgress: (share: number) => void, onTrees: (w: World) => void): Promise<World> {
  if (!worker) {
    worker = new Worker(new URL('./usaWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => waiting.get(e.data.id)?.(e.data);
    worker.onerror = () => { // it could not start at all: say so instead of waiting for ever
      worker = null;
      for (const [id, tell] of [...waiting]) tell({ id, error: 'the map builder did not start' });
    };
  }
  const id = nextId++;
  return new Promise((res, rej) => {
    let made: Promise<World> | null = null;
    const planted: number[][] = [];
    waiting.set(id, (m) => {
      if (m.error) { waiting.delete(id); rej(new Error(m.error)); } else if (m.progress !== undefined) onProgress(m.progress);
      else if (m.place) {
        const p = m.place;
        made = Promise.all([buildWorldGently(p.raw, p.heights, p.frame), loadGeoid(p.frame.lat, p.frame.lon)]).then(([w]) => {
          const tx = Math.floor(tileX(p.frame.lon)), ty = Math.floor(tileY(p.frame.lat)), a = toXY(p.frame, tileLat(ty - 1), tileLon(tx - 1)), b = toXY(p.frame, tileLat(ty + 2), tileLon(tx + 2));
          w.known = [a.x, a.y, b.x, b.y];
          w.country = p.country; w.left = p.left;
          w.landcover = p.cover; w.lots = p.lots; w.pitches = p.pitches; w.railBridges = p.railBridges; w.treeH = new Float32Array(0);
          return w;
        });
        made.then(res, rej);
      } else if (m.trees) {
        planted.push(m.trees);
        if (planted.length === 9) {
          waiting.delete(id);
          if (isLite() && !waiting.size) { worker?.terminate(); worker = null; } // and all its memory
        }
        void made?.then((w) => { plant(w, m.trees!); onTrees(w); });
      }
    });
    worker!.postMessage({ id, lat, lon, lite: isLite() });
  });
}

function plant(w: World, list: number[]) {
  const t: number[] = [], h: number[] = [];
  for (let i = 0; i < list.length; i += 4) {
    const c = coverAt(w, list[i], list[i + 1]);
    if (c === 'pitch' || c === 'water' || c === 'rail') continue; // the greenest lawns look like leaves
    t.push(list[i], list[i + 1], list[i + 2]); h.push(list[i + 3]);
  }
  const add = { ...w, trees: Int32Array.from(t), treeH: Float32Array.from(h) };
  treesOffRoads(add);
  const trees = new Int32Array(w.trees.length + add.trees.length), treeH = new Float32Array(w.treeH.length + add.treeH.length);
  trees.set(w.trees); trees.set(add.trees, w.trees.length); treeH.set(w.treeH); treeH.set(add.treeH, w.treeH.length);
  w.trees = trees; w.treeH = treeH;
}

/** Rocklin's own map reaches this far in from its edges before (and after) the rest of the country takes over. */
const OUT = 15000, BACK = 23000;
const room = (w: World, x: number, y: number) => Math.min(x - w.bounds[0], y - w.bounds[1], w.bounds[2] - x, w.bounds[3] - y);
export const insideHome = (home: World, x: number, y: number, now: boolean) => room(home, x, y) > (now ? OUT : BACK);
/** Has the player left the middle tile of this piece (with a little slack, so nobody flickers between two)? */
export function leftMiddle(w: World, x: number, y: number) {
  const { lat, lon } = toLL(w.frame, x, y);
  return Math.abs(tileX(lon) - tileX(w.frame.lon)) > 0.62 || Math.abs(tileY(lat) - tileY(w.frame.lat)) > 0.62;
}
