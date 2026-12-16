/**
 * The houses Google's city leaves out. It has the bigger towns in 3D; in small towns, villages and new streets a house is
 * only a picture on flat ground. Those (photoreal.ts tells which) stand here, drawn from their outlines on the map like
 * the drawn city's (drawn.ts), in squares round the player.
 */
import * as THREE from 'three';
import { MapPaint } from './mapPaint';
import { raise, type DrawnMats, type Facade } from './drawn';
import { FINE, buildingsNear, coverAt, heightAt, isFlat, type Bld, type World } from './rocklin';
import type { Geo } from './parts3d';

const SQ = 1600;
/** Where most houses have flat roofs: South Asia, the Middle East and North Africa, much of Latin America and West Africa. */
const FLAT_ROOFS = new Set('IN PK BD NP AF IR IQ SA AE QA KW BH OM YE JO SY LB IL PS EG LY TN DZ MA EH SD MR ML NE TD SN GM ER DJ SO MX GT SV HN NI PE BO EC CO VE DO HT CU CV CY MT'.split(' '));
interface Square { key: string; meshes: THREE.Mesh[] }

/** The lowest ground under a building. */
export function footOf(w: World, b: Bld) {
  let h = Infinity;
  for (let i = 0; i < b.pts.length; i += 2) h = Math.min(h, heightAt(w, b.pts[i], b.pts[i + 1]));
  return Math.min(h + 12, heightAt(w, (b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2)); // (on a slope: dug in)
}

export class Infill {
  readonly group = new THREE.Group();
  /** Under the city's ground: where two of its pieces don't quite meet, this shows instead of the sky. */
  private under = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ toneMapped: false }));
  private paint = new MapPaint();
  private underAt = { x: 1e9, y: 0, t: 0 };
  private squares = new Map<string, Square>();
  private world: World | null = null;
  private t = 0;
  constructor(private mats: DrawnMats, private far: number) { this.group.name = 'infill'; (this.under.material as THREE.MeshBasicMaterial).map = this.paint.tex; this.under.frustumCulled = false; this.group.add(this.under); }

  /** `tint`: how bright photos are now. */
  private lay(w: World, x: number, y: number, tint: THREE.Color, not?: (x: number, y: number) => boolean) {
    const u = this.underAt, N = 90, H = w.hcell;
    (this.under.material as THREE.MeshBasicMaterial).color.copy(tint);
    if (Math.hypot(x - u.x, y - u.y) < 500 && this.now - u.t < (w.frame.home ? 1e9 : 3)) return;
    u.x = x; u.y = y; u.t = this.now;
    this.paint.around(w, x, y);
    const i0 = Math.round((x - w.hx0) / H) - N / 2, j0 = Math.round((y - w.hy0) / H) - N / 2, pos = new Float32Array((N + 1) ** 2 * 3), uv = new Float32Array((N + 1) ** 2 * 2), idx: number[] = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const k = (j * (N + 1) + i) * 3, X = w.hx0 + (i0 + i) * H, Y = w.hy0 + (j0 + j) * H;
      pos[k] = X; pos[k + 1] = heightAt(w, X, Y) - (not?.(X, Y) || coverAt(w, X, Y) === 'water' ? 200 : w.bare?.[(j0 + j) * w.hnx + i0 + i] ? 2 : w.frame.home ? 12 + Math.hypot(X - x, Y - y) * 0.05 : w.country === 'US' ? 9 : 18); pos[k + 2] = Y;
      uv.set(this.paint.uv(X, Y), (j * (N + 1) + i) * 2);
      if (i < N && j < N) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1; idx.push(a, c, b, b, c, c + 1); }
    }
    const g = new THREE.BufferGeometry().setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.under.geometry.dispose(); this.under.geometry = g;
  }
  private now = 0;
  /** In Rocklin only the sheet under the holes in the scan; not where `not` says. */
  sheet(w: World, x: number, y: number, dt: number, tint: THREE.Color, not: (x: number, y: number) => boolean) {
    if (w !== this.world) { this.clear(); this.world = w; this.underAt.x = 1e9; }
    this.now += dt; this.lay(w, x, y, tint, not);
  }

  /** Now and then: what stands where, the nearest first, one square at a time. */
  update(w: World, x: number, y: number, dt: number, tint: THREE.Color) {
    if (w !== this.world) { this.clear(); this.world = w; this.underAt.x = 1e9; }
    this.t += dt; this.now += dt;
    this.lay(w, x, y, tint);
    if (this.t < 0.12) return;
    this.t = 0;
    if (!w.seen3D) return;
    let flat = 0, up = 0; // a place with no 3D at all: the houses further off are flat too
    for (const b of buildingsNear(w, x, y, 2500)) if ((w.seen3D.get(b.id)?.size ?? 1e9) < FINE) { if (isFlat(w, b)) flat++; else up++; }
    if (flat + up > 5) w.allFlat = flat > 11 * up;
    const ci = Math.floor(x / SQ), cj = Math.floor(y / SQ), n = Math.ceil(this.far / SQ), order: [number, number, number][] = [];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const X = (ci + i) * SQ, Y = (cj + j) * SQ, d = Math.hypot(Math.max(X - x, 0, x - X - SQ), Math.max(Y - y, 0, y - Y - SQ));
      if (d < this.far) order.push([d, ci + i, cj + j]);
    }
    order.sort((a, b) => a[0] - b[0]);
    const keep = new Set(order.map(([, i, j]) => `${i},${j}`));
    for (const [k, q] of this.squares) if (!keep.has(k)) { this.drop(q); this.squares.delete(k); }
    for (const [, i, j] of order) {
      const X = i * SQ, Y = j * SQ, k = `${i},${j}`, list = buildingsNear(w, X + SQ / 2, Y + SQ / 2, SQ / 2).filter((b) => {
        const mx = (b.minx + b.maxx) / 2, my = (b.miny + b.maxy) / 2;
        return mx >= X && mx < X + SQ && my >= Y && my < Y + SQ && isFlat(w, b);
      });
      const key = list.map((b) => `${b.id}:${Math.round(footOf(w, b) / 6)}`).join(), was = this.squares.get(k);
      if (was ? was.key === key : !list.length) continue;
      const meshes: THREE.Mesh[] = [];
      if (list.length) {
        const { walls, roof, flat: tops } = raise(list, (b) => footOf(w, b), FLAT_ROOFS.has(w.country));
        const add = (g: Geo, m: THREE.Material) => {
          const geo = g.build();
          if (!geo) return;
          geo.computeBoundingSphere();
          const o = new THREE.Mesh(geo, m); o.castShadow = o.receiveShadow = true; o.matrixAutoUpdate = false;
          this.group.add(o); meshes.push(o);
        };
        for (const f of Object.keys(walls) as Facade[]) add(walls[f], this.mats.walls[f]);
        add(roof, this.mats.roof); add(tops, this.mats.flat);
      }
      if (was) this.drop(was);
      this.squares.set(k, { key, meshes });
      return;
    }
  }
  private drop(q: Square) { for (const m of q.meshes) { this.group.remove(m); m.geometry.dispose(); } }
  clear() { for (const q of this.squares.values()) this.drop(q); this.squares.clear(); }
}
