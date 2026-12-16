/**
 * Furniture for a house's made-up rooms (homes.ts): what each kind of room usually has, set where it fits.
 *
 * Everything goes against a wall or in the open where the room has space for it, never in a doorway, in front of
 * the stairs or across a window it would block, and never so that a room can't be walked into: after each piece the
 * floor is flooded from the front door (or the top of the stairs) and a piece that cuts anything off is taken away.
 * Sizes are ordinary American ones (a queen bed 1.6 × 2.1 m, counters 0.91 m high and 0.62 m deep, a 1.1 m kitchen
 * aisle).
 */
import { type Hole, type Plan, type RoomKind, type Wall } from './homes';

export type Piece =
  | 'sofa' | 'coffee' | 'lounge' | 'armchair' | 'tvstand' | 'tv' | 'rug' | 'plant' | 'plantSmall' | 'picture' | 'pictureWide' | 'pillows'
  | 'sideTable' | 'floorLamp' | 'diningTable' | 'diningChair' | 'desk' | 'deskChair' | 'bookcase' | 'console'
  | 'base' | 'upper' | 'fridge' | 'range' | 'hood' | 'sink' | 'dishwasher' | 'island' | 'stool' | 'pendant' | 'clock'
  | 'bed' | 'nightstand' | 'lamp' | 'dresser' | 'wardrobe' | 'bench' | 'fan'
  | 'toilet' | 'vanity' | 'mirror' | 'tub' | 'shower' | 'towel' | 'washer' | 'dryer' | 'shelves' | 'boxes' | 'toolChest' | 'workbench';
/** What pressing the button next to a piece does (homes.ts). */
export type Act = 'sleep' | 'tv' | 'fridge' | 'tap' | 'shower' | 'sit' | 'stash' | 'ammo' | 'wash' | 'vest';

export interface Item {
  id: number; piece: Piece; room: number; floor: number;
  /** The middle of its footprint (m), and which way its front faces: (cos a, sin a) in (u, v). */
  u: number; v: number; a: number;
  /** Across its front, front to back, up (m), and how high its bottom is off the floor. */
  w: number; d: number; h: number; y: number;
  /** In the way of walking? */
  solid: boolean;
  act?: Act;
  /** Which kind (bed size, number of sinks, the cabinets' doors…). */
  k?: number;
  /** Where you sit or lie on it, if you can (u, v, height m, facing). */
  seat?: [number, number, number, number];
}

const R = 0.1; // the floor map's squares (m)
const FREE = 0, WALL = 1, CLEAR = 2, FURN = 3;
const DOORISH = new Set<Hole['kind']>(['door', 'arch', 'front', 'slider', 'garage']);

/** A stretch of a room's wall you could put things against: the face's line, which way is into the room. */
interface Run { on: 'u' | 'v'; face: number; n: number; s0: number; s1: number; holes: Hole[]; outer: boolean; walls: number[] }
interface Rect { u0: number; u1: number; v0: number; v1: number }

class Floor {
  ni: number; nj: number; u0: number; v0: number;
  room: Int16Array; st: Uint8Array;
  constructor(readonly p: Plan, readonly f: number) {
    this.u0 = p.us[0]; this.v0 = p.vs[0];
    this.ni = Math.ceil((p.us[p.nu] - this.u0) / R); this.nj = Math.ceil((p.vs[p.nv] - this.v0) / R);
    this.room = new Int16Array(this.ni * this.nj).fill(-1); this.st = new Uint8Array(this.ni * this.nj).fill(WALL);
    let ci = 0;
    for (let i = 0; i < this.ni; i++) {
      const u = this.u0 + (i + 0.5) * R;
      while (ci < p.nu - 1 && u > p.us[ci + 1]) ci++;
      let cj = 0;
      for (let j = 0; j < this.nj; j++) {
        const v = this.v0 + (j + 0.5) * R;
        while (cj < p.nv - 1 && v > p.vs[cj + 1]) cj++;
        const r = p.own[f]?.[cj * p.nu + ci] ?? -1;
        if (r >= 0) { this.room[j * this.ni + i] = r; this.st[j * this.ni + i] = FREE; }
      }
    }
    for (const w of p.walls) { // walls and railings; their doorways stay walkable but bare
      if (w.floor !== f || w.kind === 'open') continue;
      const half = w.lo < 0 || w.hi < 0 ? 0.1 : 0.06, holes = w.holes.filter((h) => DOORISH.has(h.kind));
      let s = w.s0 - half;
      const put = (a: number, b: number, val: number) => this.fill(w.on === 'u' ? { u0: w.at - half, u1: w.at + half, v0: a, v1: b } : { u0: a, u1: b, v0: w.at - half, v1: w.at + half }, val, true);
      for (const h of [...holes].sort((x, y) => x.t0 - y.t0)) { put(s, h.t0, WALL); put(h.t0, h.t1, CLEAR); s = h.t1; }
      put(s, w.s1 + half, WALL);
    }
  }
  at(u: number, v: number) {
    const i = Math.floor((u - this.u0) / R), j = Math.floor((v - this.v0) / R);
    return i < 0 || j < 0 || i >= this.ni || j >= this.nj ? -1 : j * this.ni + i;
  }
  /** Every square whose middle is in the rectangle. */
  cells(r: Rect, fn: (k: number) => boolean | void) {
    const i0 = Math.max(0, Math.ceil((r.u0 - this.u0) / R - 0.5)), i1 = Math.min(this.ni - 1, Math.floor((r.u1 - this.u0) / R - 0.5));
    const j0 = Math.max(0, Math.ceil((r.v0 - this.v0) / R - 0.5)), j1 = Math.min(this.nj - 1, Math.floor((r.v1 - this.v0) / R - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (fn(j * this.ni + i) === false) return false;
    return i1 >= i0 && j1 >= j0;
  }
  fill(r: Rect, val: number, force = false) {
    this.cells(r, (k) => { if (force || this.st[k] === FREE || (val === FURN && this.st[k] === CLEAR)) this.st[k] = val; });
  }
  /** All of it in this room and free (or only to be kept clear, when `clear`)? */
  fits(r: Rect, room: number, clear = false) {
    return this.cells(r, (k) => this.room[k] === room && (this.st[k] === FREE || (clear && this.st[k] === CLEAR))) as boolean;
  }
  /** Can someone (0.2 m about) get from the entry to every one of these points? */
  reaches(entry: [number, number], to: [number, number][]) {
    const { ni, nj, st } = this, ok = new Uint8Array(ni * nj);
    for (let j = 2; j < nj - 2; j++) for (let i = 2; i < ni - 2; i++) {
      const k = j * ni + i, b = (x: number) => st[x] === WALL || st[x] === FURN;
      if (this.room[k] >= 0 && !b(k) && !b(k - 2) && !b(k + 2) && !b(k - 2 * ni) && !b(k + 2 * ni)) ok[k] = 1;
    }
    const near = (u: number, v: number) => { // the walkable square nearest a point (within 0.3 m)
      let best = -1, bd = 1e9;
      for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) {
        const k = this.at(u + di * R, v + dj * R);
        if (k >= 0 && ok[k] && di * di + dj * dj < bd) { bd = di * di + dj * dj; best = k; }
      }
      return best;
    };
    const s = near(entry[0], entry[1]);
    if (s < 0) return false;
    const seen = new Uint8Array(ni * nj), todo = [s];
    seen[s] = 1;
    while (todo.length) {
      const k = todo.pop()!;
      for (const n of [k - 1, k + 1, k - ni, k + ni]) if (ok[n] && !seen[n]) { seen[n] = 1; todo.push(n); }
    }
    return to.every(([u, v]) => { const k = near(u, v); return k >= 0 && seen[k] === 1; });
  }
}

/** A piece's footprint (axis-aligned: pieces face along u or v, or are round). */
export function footprint(it: { u: number; v: number; a: number; w: number; d: number }): Rect {
  const c = Math.abs(Math.cos(it.a)), s = Math.abs(Math.sin(it.a)), hu = (c * it.d + s * it.w) / 2, hv = (s * it.d + c * it.w) / 2;
  return { u0: it.u - hu, u1: it.u + hu, v0: it.v - hv, v1: it.v + hv };
}
const grow = (r: Rect, m: number): Rect => ({ u0: r.u0 - m, u1: r.u1 + m, v0: r.v0 - m, v1: r.v1 + m });

/** Furnish a house: everything, both floors. Deterministic (same plan, same furniture). */
export function furnish(p: Plan): Item[] {
  const items: Item[] = [], floors = p.own.map((_, f) => new Floor(p, f));
  let nextId = 0;

  /* ---------------- where people must be able to get to, per floor */
  const portals: [number, number][][] = p.own.map(() => []), entry: [number, number][] = p.own.map(() => [0, 0]);
  const side = (w: Wall, t: number, s: number): [number, number] => (w.on === 'u' ? [w.at + s * 0.45, t] : [t, w.at + s * 0.45]);
  for (const w of p.walls) {
    const pts: number[] = w.kind === 'open' ? [(w.s0 + w.s1) / 2] : w.holes.filter((h) => DOORISH.has(h.kind)).map((h) => (h.t0 + h.t1) / 2);
    for (const t of pts) for (const s of [-1, 1]) if ((s < 0 ? w.lo : w.hi) >= 0) portals[w.floor].push(side(w, t, s));
  }
  entry[0] = [p.door.u - 0.5, p.door.v];
  const st = p.stair;
  if (st) { // the landings at the foot and the head of the stairs
    const lo = st.along === 'u' ? (st.sign > 0 ? st.box.u0 : st.box.u1) : (st.sign > 0 ? st.box.v0 : st.box.v1);
    const mid = st.along === 'u' ? (st.box.v0 + st.box.v1) / 2 : (st.box.u0 + st.box.u1) / 2;
    const pt = (a: number): [number, number] => (st.along === 'u' ? [a, mid] : [mid, a]);
    portals[0].push(pt(lo - st.sign * 0.5));
    if (p.own[1]) { entry[1] = pt(lo + st.sign * (st.run + 0.5)); portals[1].push(entry[1]); }
    const keep = (a: number, b: number, f: number) => floors[f]?.fill(st.along === 'u' ? { u0: Math.min(a, b), u1: Math.max(a, b), v0: st.box.v0 - 0.1, v1: st.box.v1 + 0.1 } : { u0: st.box.u0 - 0.1, u1: st.box.u1 + 0.1, v0: Math.min(a, b), v1: Math.max(a, b) }, CLEAR);
    keep(lo, lo - st.sign * 1.1, 0);
    keep(lo + st.sign * st.run, lo + st.sign * (st.run + 1.2), 1);
  }
  // in front of doorways: room to swing a door and get past
  for (const w of p.walls) {
    if (w.kind === 'open') continue;
    for (const h of w.holes) {
      if (!DOORISH.has(h.kind)) continue;
      const deep = h.kind === 'garage' ? 1.4 : h.kind === 'front' || h.kind === 'slider' ? 1.3 : 1.05;
      for (const s of [-1, 1]) {
        if ((s < 0 ? w.lo : w.hi) < 0) continue;
        const a = w.at, b = w.at + s * deep, t0 = h.t0 - 0.12, t1 = h.t1 + 0.12;
        floors[w.floor].fill(w.on === 'u' ? { u0: Math.min(a, b), u1: Math.max(a, b), v0: t0, v1: t1 } : { u0: t0, u1: t1, v0: Math.min(a, b), v1: Math.max(a, b) }, CLEAR);
      }
    }
  }

  /* ---------------- a room's walls, as runs you can put things against */
  function runs(ri: number): Run[] {
    const out: Run[] = [];
    p.walls.forEach((w, wi) => {
      if (w.kind !== 'wall' || (w.lo !== ri && w.hi !== ri)) return;
      const half = w.lo < 0 || w.hi < 0 ? 0.1 : 0.06, n = w.lo === ri ? -1 : 1;
      out.push({ on: w.on, face: w.at + n * half, n, s0: w.s0, s1: w.s1, holes: [...w.holes], outer: w.lo < 0 || w.hi < 0, walls: [wi] });
    });
    // join the pieces of one straight wall (a room's wall is split where the room on its other side changes)
    out.sort((a, b) => (a.on === b.on ? (a.n === b.n ? (Math.abs(a.face - b.face) < 0.01 ? a.s0 - b.s0 : a.face - b.face) : a.n - b.n) : a.on < b.on ? -1 : 1));
    const merged: Run[] = [];
    for (const r of out) {
      const m = merged[merged.length - 1];
      if (m && m.on === r.on && m.n === r.n && Math.abs(m.face - r.face) < 0.01 && r.s0 - m.s1 < 0.15) {
        m.s1 = Math.max(m.s1, r.s1); m.holes.push(...r.holes); m.walls.push(...r.walls); m.outer ||= r.outer;
      } else merged.push({ ...r, holes: [...r.holes], walls: [...r.walls] });
    }
    return merged;
  }
  const len = (r: Run) => r.s1 - r.s0;
  /** Where a piece of width w and depth d sits against a run at s (its middle along the run). */
  const onRun = (r: Run, s: number, d: number, out = 0) => {
    const a = r.on === 'u' ? (r.n > 0 ? 0 : Math.PI) : r.n > 0 ? Math.PI / 2 : -Math.PI / 2;
    const c = r.face + r.n * (out + d / 2);
    return r.on === 'u' ? { u: c, v: s, a } : { u: s, v: c, a };
  };
  /** Does a piece over [s0, s1] of a run, as tall as `top`, get in the way of its doorways or windows? */
  const blocks = (r: Run, s0: number, s1: number, top: number, bottom = 0) =>
    r.holes.some((h) => s1 > h.t0 - 0.04 && s0 < h.t1 + 0.04 && (DOORISH.has(h.kind) || (top > h.y0 - 0.03 && bottom < h.y1)));
  const roomBox = (ri: number): Rect => {
    const b = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
    for (const k of p.rooms[ri].cells) {
      const i = k % p.nu, j = Math.floor(k / p.nu);
      b.u0 = Math.min(b.u0, p.us[i]); b.u1 = Math.max(b.u1, p.us[i + 1]); b.v0 = Math.min(b.v0, p.vs[j]); b.v1 = Math.max(b.v1, p.vs[j + 1]);
    }
    return b;
  };
  /** The doorways into a room, as points just inside it. */
  const doorsOf = (ri: number) => {
    const out: [number, number][] = [];
    for (const w of p.walls) {
      if (w.lo !== ri && w.hi !== ri) continue;
      const s = w.lo === ri ? -1 : 1;
      if (w.kind === 'open') out.push(side(w, (w.s0 + w.s1) / 2, s));
      else for (const h of w.holes) if (DOORISH.has(h.kind)) out.push(side(w, (h.t0 + h.t1) / 2, s));
    }
    return out;
  };

  /* ---------------- putting a piece down */
  type Spec = Omit<Item, 'id' | 'u' | 'v' | 'a' | 'room' | 'floor'> & { front?: number; clear?: boolean };
  /** Try to place it; keep it only if everyone can still get everywhere. */
  function put(ri: number, s: Spec, at: { u: number; v: number; a: number }, check = true): Item | null {
    const f = p.rooms[ri].floor, F = floors[f], it: Item = { ...s, id: nextId, room: ri, floor: f, u: at.u, v: at.v, a: at.a };
    delete (it as Spec).front; delete (it as Spec).clear;
    const r = footprint(it);
    if (s.solid && !F.fits(grow(r, -0.02), ri, s.clear)) return null;
    if (!s.solid) { // thin things on the wall: is the floor in front of that spot this room's?
      const c = Math.cos(at.a), sn = Math.sin(at.a), q = footprint({ u: at.u + c * (0.15 - s.d / 2), v: at.v + sn * (0.15 - s.d / 2), a: at.a, w: Math.max(0.12, s.w - 0.1), d: 0.3 });
      if (!F.cells(q, (k) => F.room[k] === ri || F.st[k] === WALL)) return null;
    }
    let fr: Rect | null = null;
    if (s.front) { // room in front of it (to open it, sit at it, stand at it)
      const c = Math.cos(at.a), sn = Math.sin(at.a), fx = at.u + c * (s.d / 2 + s.front / 2), fy = at.v + sn * (s.d / 2 + s.front / 2);
      fr = footprint({ u: fx, v: fy, a: at.a, w: s.w, d: s.front });
      if (!F.fits(grow(fr, -0.02), ri, true) && !F.cells(grow(fr, -0.02), (k) => F.st[k] !== WALL && F.st[k] !== FURN)) return null;
    }
    if (s.solid) {
      const was = new Map<number, number>();
      F.cells(r, (k) => { was.set(k, F.st[k]); });
      F.fill(r, FURN);
      if (check && !F.reaches(entry[f], portals[f])) { for (const [k, v] of was) F.st[k] = v; return null; }
    }
    if (fr) F.fill(fr, CLEAR);
    nextId++;
    items.push(it);
    return it;
  }
  /** The best spot along the room's walls for it (`score` higher is better), or null. */
  function againstWall(ri: number, s: Spec, score: (r: Run, sAt: number, at: { u: number; v: number; a: number }) => number, out = 0) {
    const cands: { sc: number; at: { u: number; v: number; a: number } }[] = [];
    for (const r of runs(ri)) {
      if (len(r) < s.w + 0.05) continue;
      for (let t = r.s0 + s.w / 2 + 0.05; t <= r.s1 - s.w / 2 - 0.05 + 1e-6; t += 0.05) {
        if (blocks(r, t - s.w / 2, t + s.w / 2, s.y + s.h, s.y)) continue;
        const at = onRun(r, t, s.d, out);
        cands.push({ sc: score(r, t, at), at });
      }
    }
    cands.sort((a, b) => b.sc - a.sc);
    let tries = 0;
    for (const c of cands) {
      if (!Number.isFinite(c.sc)) break;
      const it = put(ri, s, c.at);
      if (it) return it;
      if (++tries > 300) break;
    }
    return null;
  }
  /** The middle of the biggest free rectangle in the room (for tables, beds in the open, rugs). */
  function openSpot(ri: number, w: number, d: number, a: number, margin: number) {
    const F = floors[p.rooms[ri].floor], b = roomBox(ri), mid = p.rooms[ri].mid;
    let best: { u: number; v: number; sc: number } | null = null;
    for (let u = b.u0; u <= b.u1; u += 0.1) for (let v = b.v0; v <= b.v1; v += 0.1) {
      const r = footprint({ u, v, a, w, d });
      if (!F.fits(grow(r, -0.02), ri) || !F.cells(grow(r, margin), (k) => F.st[k] !== WALL && F.st[k] !== FURN)) continue;
      const sc = -Math.hypot(u - mid[0], v - mid[1]);
      if (!best || sc > best.sc) best = { u, v, sc };
    }
    return best;
  }
  const doorDist = (ri: number, at: { u: number; v: number }) => Math.min(9, ...doorsOf(ri).map(([u, v]) => Math.hypot(u - at.u, v - at.v)));
  const facesDoor = (ri: number, at: { u: number; v: number; a: number }) => { // how squarely a piece looks at the nearest doorway
    const ds = doorsOf(ri);
    if (!ds.length) return 0;
    let best = -1;
    for (const [u, v] of ds) { const L = Math.hypot(u - at.u, v - at.v) || 1; best = Math.max(best, ((u - at.u) * Math.cos(at.a) + (v - at.v) * Math.sin(at.a)) / L); }
    return best;
  };
  const windowsOn = (r: Run) => r.holes.filter((h) => h.kind === 'window' || h.kind === 'frosted').length;
  /** Beside a placed piece, against the same wall: at its left (-1) or right (+1) end. */
  const beside = (it: Item, sd: number, w: number, d: number, gap = 0.05) => {
    const lx = -Math.sin(it.a), ly = Math.cos(it.a), off = it.w / 2 + gap + w / 2; // to its left, seen from in front
    const back = it.d / 2 - d / 2; // the same wall behind
    return { u: it.u + lx * off * sd - Math.cos(it.a) * back, v: it.v + ly * off * sd - Math.sin(it.a) * back, a: it.a };
  };
  /** In front of a placed piece, `gap` away, facing it back (or the same way). */
  const before = (it: Item, gap: number, d: number, turn = true) => ({
    u: it.u + Math.cos(it.a) * (it.d / 2 + gap + d / 2), v: it.v + Math.sin(it.a) * (it.d / 2 + gap + d / 2), a: turn ? it.a + Math.PI : it.a,
  });
  const ceilAt = (ri: number) => p.ceil[p.rooms[ri].floor][p.rooms[ri].cells[0]];
  /** Something hung on the wall over a piece (a picture over the sofa, the mirror over the sink). */
  const over = (it: Item, s: Spec) => ({ ...s, solid: false, at: { u: it.u - Math.cos(it.a) * (it.d / 2 - s.d / 2), v: it.v - Math.sin(it.a) * (it.d / 2 - s.d / 2), a: it.a } });
  const hang = (ri: number, it: Item | null, s: Spec) => { if (it) { const o = over(it, s); put(ri, o, o.at, false); } };
  const fan = (ri: number) => { // a ceiling fan in the middle of a bedroom or family room
    const b = openSpot(ri, 1.3, 1.3, 0, -0.3) ?? { u: p.rooms[ri].mid[0], v: p.rooms[ri].mid[1] };
    put(ri, { piece: 'fan', w: 1.46, d: 1.46, h: 0.5, y: ceilAt(ri) - 0.5, solid: false }, { u: b.u, v: b.v, a: 0 }, false);
  };
  const plant = (ri: number, big = true) => { // in a corner, out of the way
    const s: Spec = big ? { piece: 'plant', w: 0.6, d: 0.6, h: 0.9, y: 0, solid: true } : { piece: 'plantSmall', w: 0.3, d: 0.3, h: 0.4, y: 0, solid: true };
    return againstWall(ri, s, (r, t) => -Math.min(t - r.s0, r.s1 - t) * 3 - (windowsOn(r) ? 0 : 0.5));
  };
  const rugUnder = (ri: number, r: Rect, k: number) => { // a rug under a group of furniture, as far as the room allows
    const F = floors[p.rooms[ri].floor];
    for (let m = 0; m < 0.6; m += 0.1) {
      const q = grow(r, -m);
      if (q.u1 - q.u0 < 1 || q.v1 - q.v0 < 1) break;
      if (F.cells(q, (c) => F.room[c] === ri && F.st[c] !== WALL)) {
        put(ri, { piece: 'rug', w: q.v1 - q.v0, d: q.u1 - q.u0, h: 0.012, y: 0, solid: false, k }, { u: (q.u0 + q.u1) / 2, v: (q.v0 + q.v1) / 2, a: 0 }, false);
        return;
      }
    }
  };
  const seatOn = (it: Item, h: number, back = 0.12): [number, number, number, number] => [it.u + Math.cos(it.a) * back, it.v + Math.sin(it.a) * back, h, it.a];

  /* ---------------- each kind of room */
  const byKind = (k: RoomKind) => p.rooms.map((r, i) => (r.kind === k ? i : -1)).filter((i) => i >= 0);

  function kitchen(ri: number) {
    const D = 0.62, F = floors[p.rooms[ri].floor];
    // the counters: the longest wall, and the wall round the corner from it
    const segs: { r: Run; s0: number; s1: number }[] = [];
    for (const r of runs(ri)) {
      let s = r.s0;
      for (const h of [...r.holes].sort((a, b) => a.t0 - b.t0)) {
        if (DOORISH.has(h.kind) || h.y0 < 0.95) { if (h.t0 - 0.05 - s > 0.6) segs.push({ r, s0: s, s1: h.t0 - 0.05 }); s = Math.max(s, h.t1 + 0.05); }
      }
      if (r.s1 - s > 0.6) segs.push({ r, s0: s, s1: r.s1 });
    }
    segs.sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0));
    const P = segs[0];
    if (!P || P.s1 - P.s0 < 1.8) return;
    let S: (typeof segs)[0] | undefined, corner = 0; // P's end at the corner: 0 at s0, 1 at s1
    for (const q of segs.slice(1)) {
      if (q.r.on === P.r.on || q.s1 - q.s0 < 1.2) continue;
      for (const [pe, pv] of [[0, P.s0], [1, P.s1]] as const) {
        const nearFace = Math.abs(pv - q.r.face) < 0.35, qEnd = Math.abs(q.s0 - P.r.face) < 0.35 ? 0 : Math.abs(q.s1 - P.r.face) < 0.35 ? 1 : -1;
        if (nearFace && qEnd >= 0 && (!S || q.s1 - q.s0 > S.s1 - S.s0)) { S = { ...q, s0: qEnd === 0 ? q.s0 + D : q.s0, s1: qEnd === 1 ? q.s1 - D : q.s1 }; corner = pe; }
      }
    }
    const pieces: { run: (typeof segs)[0]; s0: number; s1: number; piece: Piece; act?: Act }[] = [];
    const used = (seg: (typeof segs)[0], s0: number, s1: number) => pieces.some((x) => x.run === seg && s1 > x.s0 + 1e-3 && s0 < x.s1 - 1e-3);
    const take = (seg: (typeof segs)[0], s0: number, w: number, piece: Piece, act?: Act) => {
      if (s0 < seg.s0 - 1e-3 || s0 + w > seg.s1 + 1e-3 || used(seg, s0, s0 + w)) return false;
      pieces.push({ run: seg, s0, s1: s0 + w, piece, act }); return true;
    };
    // the fridge at the open end of the long run
    const fEnd = S ? (corner === 0 ? 1 : 0) : 1;
    take(P, fEnd ? P.s1 - 0.92 : P.s0, 0.92, 'fridge', 'fridge');
    // the sink under a window, if one's over the counters; the dishwasher beside it
    const win = [P, S].flatMap((q) => (q ? q.r.holes.filter((h) => h.kind === 'window' && h.y0 >= 0.95 && h.t0 >= q.s0 && h.t1 <= q.s1).map((h) => ({ q, h })) : []))[0];
    const sinkRun = win ? win.q : S ?? P, sinkMid = win ? (win.h.t0 + win.h.t1) / 2 : (sinkRun.s0 + sinkRun.s1) / 2;
    let sinkAt = Math.max(sinkRun.s0 + (sinkRun === P && corner === 0 ? D : 0), Math.min(sinkRun.s1 - 0.84 - (sinkRun === P && corner === 1 ? D : 0), sinkMid - 0.42));
    for (let k = 0; k < 20 && !take(sinkRun, sinkAt, 0.84, 'sink', 'tap'); k++) sinkAt += k % 2 ? -0.1 * k : 0.1 * k;
    const sink = pieces.find((x) => x.piece === 'sink');
    if (sink) { if (!take(sinkRun, sink.s1, 0.6, 'dishwasher')) take(sinkRun, sink.s0 - 0.6, 0.6, 'dishwasher'); }
    // the range: on the other run from the sink, or as far along from it as fits
    const rangeRun = S && sinkRun !== P ? P : S && S.s1 - S.s0 >= 1.6 ? S : P;
    const cornerOn = (q: typeof P) => (q === P ? (S ? (corner === 0 ? [P.s0, P.s0 + D] : [P.s1 - D, P.s1]) : null) : null);
    let best: number | null = null, bs = -1e9;
    for (let s0 = rangeRun.s0; s0 + 0.76 <= rangeRun.s1; s0 += 0.05) {
      const c = cornerOn(rangeRun);
      if (c && s0 + 0.76 > c[0] - 0.3 && s0 < c[1] + 0.3) continue;
      if (used(rangeRun, s0 - 0.3, s0 + 1.06)) continue;
      const sc = -Math.abs(s0 + 0.38 - (rangeRun.s0 + rangeRun.s1) / 2) + (sink && sink.run === rangeRun ? Math.min(2, Math.abs(s0 - sink.s0)) : 0);
      if (sc > bs) { bs = sc; best = s0; }
    }
    if (best !== null) take(rangeRun, best, 0.76, 'range');
    // cabinets in every gap
    for (const q of [P, S]) {
      if (!q) continue;
      const taken = pieces.filter((x) => x.run === q).sort((a, b) => a.s0 - b.s0);
      let s = q.s0;
      for (const x of [...taken, { s0: q.s1, s1: q.s1 }]) { if (x.s0 - s > 0.12) pieces.push({ run: q, s0: s, s1: x.s0, piece: 'base' }); s = Math.max(s, x.s1); }
    }
    const ceil = ceilAt(ri);
    for (const x of pieces) {
      const w = x.s1 - x.s0, mid = (x.s0 + x.s1) / 2, at = onRun(x.run.r, mid, x.piece === 'fridge' ? 0.76 : D);
      const it = put(ri, { piece: x.piece, w, d: x.piece === 'fridge' ? 0.76 : D, h: x.piece === 'fridge' ? 1.78 : 0.92, y: 0, solid: true, act: x.act, clear: true }, at, false);
      if (!it) continue;
      // up the wall: cabinets, the microwave over the range, a cabinet over the fridge; none across a window
      const up = (piece: Piece, y: number, h: number, d: number, s0: number, s1: number) => {
        if (s1 - s0 < 0.25 || blocks(x.run.r, s0, s1, y + h, y)) return;
        const a2 = onRun(x.run.r, (s0 + s1) / 2, d);
        put(ri, { piece, w: s1 - s0, d, h, y, solid: false }, a2, false);
      };
      const top = Math.min(ceil - 0.1, 2.3);
      if (x.piece === 'fridge') up('upper', 1.88, top - 1.88, 0.6, x.s0, x.s1);
      else if (x.piece === 'range') up('hood', 1.52, 0.42, 0.38, x.s0, x.s1), up('upper', 1.96, top - 1.96, 0.33, x.s0, x.s1);
      else {
        // split round windows
        let s = x.s0;
        const wins = x.run.r.holes.filter((h) => h.t1 > x.s0 && h.t0 < x.s1).sort((a, b) => a.t0 - b.t0);
        for (const h of wins) { up('upper', 1.45, top - 1.45, 0.33, s, h.t0 - 0.06); s = h.t1 + 0.06; }
        up('upper', 1.45, top - 1.45, 0.33, s, x.s1);
      }
    }
    // room to work at the counters
    for (const q of [P, S]) if (q) F.fill(footprint({ ...onRun(q.r, (q.s0 + q.s1) / 2, 1.0, D), w: q.s1 - q.s0, d: 1.0 }), CLEAR);
    // an island, if there's room for one with an aisle all round, and stools on its far side
    island: for (const [w, d] of [[2.4, 1.0], [2.0, 0.95], [1.6, 0.9], [1.2, 0.8]]) for (const q of [P, S]) { // lined up with either counter run
      if (!q) continue;
      const a = onRun(q.r, 0, 1).a, spot = openSpot(ri, w, d, a, 0.9);
      if (!spot) continue;
      const isl = put(ri, { piece: 'island', w, d, h: 0.92, y: 0, solid: true }, { u: spot.u, v: spot.v, a });
      if (!isl) continue;
      const n = Math.max(2, Math.min(4, Math.floor(w / 0.6)));
      for (let k = 0; k < n; k++) {
        const t = (k - (n - 1) / 2) * (w / n), back = { u: isl.u + Math.cos(a) * (d / 2 + 0.28) - Math.sin(a) * t, v: isl.v + Math.sin(a) * (d / 2 + 0.28) + Math.cos(a) * t, a: a + Math.PI };
        const it = put(ri, { piece: 'stool', w: 0.42, d: 0.42, h: 0.76, y: 0, solid: true, act: 'sit' }, back, true);
        if (it) it.seat = seatOn(it, 0.76, 0.02);
      }
      // two pendants over it
      for (const k of [-1, 1]) put(ri, { piece: 'pendant', w: 0.3, d: 0.3, h: 0.9, y: ceilAt(ri) - 0.9, solid: false }, { u: isl.u - Math.sin(a) * k * w * 0.25, v: isl.v + Math.cos(a) * k * w * 0.25, a }, false);
      break island;
    }
    // the clock, high on a bare stretch of wall
    againstWall(ri, { piece: 'clock', w: 0.34, d: 0.05, h: 0.34, y: 1.95, solid: false }, (r, t) => -Math.abs(t - (r.s0 + r.s1) / 2) - (r.outer ? 1 : 0));
  }

  function living(ri: number, family: boolean) {
    // the TV (family room) or the sofa (living room) on the best long wall
    let sofa: Item | null = null, tv: Item | null = null;
    if (family) {
      tv = againstWall(ri, { piece: 'tvstand', w: 1.8, d: 0.5, h: 0.6, y: 0, solid: true }, (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 0.5 + (r.outer ? 0 : 1) - windowsOn(r) * 0.5 + Math.min(4, doorDist(ri, at)) * 0.3);
      if (tv) {
        hang(ri, tv, { piece: 'tv', w: 1.45, d: 0.06, h: 0.84, y: 1.05, solid: false, act: 'tv' });
        // the sofa across from it, 3 m off (2.4 at least), its back to the room if need be
        for (const dist of [3.0, 2.8, 2.6, 2.4, 2.2]) {
          const at = before(tv, dist, 0.95);
          sofa = put(ri, { piece: 'sofa', w: 2.3, d: 0.95, h: 0.85, y: 0, solid: true, act: 'sit', k: 1 }, at);
          if (sofa) break;
        }
      }
    }
    if (!sofa) sofa = againstWall(ri, { piece: 'sofa', w: 2.2, d: 0.95, h: 0.85, y: 0, solid: true, act: 'sit', k: family ? 1 : 0 },
      (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 0.4 + len(r) * 0.2 + (windowsOn(r) ? -1 : 0) + facesDoor(ri, at) * 0.5, 0.02);
    if (!sofa) return;
    sofa.seat = seatOn(sofa, 0.45, 0.14);
    put(ri, { piece: 'pillows', w: 1.9, d: 0.3, h: 0.45, y: 0.42, solid: false, k: family ? 1 : 0 }, before(sofa, -0.68, 0.3, false), false);
    const table = put(ri, { piece: 'coffee', w: 1.2, d: 0.6, h: 0.39, y: 0, solid: true }, before(sofa, 0.42, 0.6));
    // two chairs facing the sofa across the table (living room), side tables at the sofa's ends
    if (!family && table) for (const k of [-1, 1]) {
      const at = before(sofa, 0.42 + 0.6 + 0.55, 0.85);
      const c = put(ri, { piece: 'lounge', w: 0.85, d: 0.85, h: 1.0, y: 0, solid: true, act: 'sit' }, { u: at.u - Math.sin(sofa.a) * k * 0.62, v: at.v + Math.cos(sofa.a) * k * 0.62, a: at.a });
      if (c) c.seat = seatOn(c, 0.42, 0.08);
    }
    for (const k of [-1, 1]) {
      const t = put(ri, { piece: 'sideTable', w: 0.5, d: 0.5, h: 0.55, y: 0, solid: true }, beside(sofa, k, 0.5, 0.5, 0.06));
      if (t && k < 0) put(ri, { piece: 'lamp', w: 0.35, d: 0.35, h: 0.6, y: 0.55, solid: false }, { u: t.u, v: t.v, a: t.a }, false);
    }
    if (family) put(ri, { piece: 'floorLamp', w: 0.4, d: 0.4, h: 1.6, y: 0, solid: true }, beside(sofa, 1, 0.4, 0.4, 0.6));
    // a rug under it all, a picture over the sofa (when it's against a wall), plants, a fan
    const group = [sofa, table, tv].filter((x): x is Item => !!x).map(footprint);
    const r = group.reduce((a, b) => ({ u0: Math.min(a.u0, b.u0), u1: Math.max(a.u1, b.u1), v0: Math.min(a.v0, b.v0), v1: Math.max(a.v1, b.v1) }));
    rugUnder(ri, family && tv ? grow({ ...r, ...(Math.abs(Math.cos(sofa.a)) > 0.5 ? { u0: Math.min(sofa.u, tv.u) + 0.4, u1: Math.max(sofa.u, tv.u) - 0.4 } : { v0: Math.min(sofa.v, tv.v) + 0.4, v1: Math.max(sofa.v, tv.v) - 0.4 }) }, 0.25) : grow(r, 0.35), family ? 1 : 0);
    if (!family || !tv) hang(ri, sofa, { piece: 'pictureWide', w: 0.75, d: 0.04, h: 0.5, y: 1.35, solid: false });
    plant(ri); plant(ri, false);
    if (family) fan(ri);
  }

  function dining(ri: number) {
    const b = roomBox(ri), long = b.u1 - b.u0 >= b.v1 - b.v0, a = long ? Math.PI / 2 : 0;
    const L = Math.min(2.2, Math.max(1.2, (long ? b.u1 - b.u0 : b.v1 - b.v0) - 2.0)), W = Math.min(1.0, Math.max(0.85, (long ? b.v1 - b.v0 : b.u1 - b.u0) - 1.9));
    const spot = openSpot(ri, L, W, a, 1.05) ?? openSpot(ri, L, W, a, 0.9) ?? openSpot(ri, L, W, a, 0.75); // room to pull the chairs out, if there is any
    if (!spot) return;
    const t = put(ri, { piece: 'diningTable', w: L, d: W, h: 0.76, y: 0, solid: true }, { u: spot.u, v: spot.v, a });
    if (!t) return;
    const per = L >= 1.8 ? 3 : 2;
    for (const sd of [-1, 1]) for (let k = 0; k < per; k++) {
      const off = (k - (per - 1) / 2) * (L / per), out = W / 2 + 0.3;
      const c = put(ri, { piece: 'diningChair', w: 0.45, d: 0.55, h: 0.98, y: 0, solid: true, act: 'sit' },
        { u: t.u + Math.cos(a) * sd * out - Math.sin(a) * off, v: t.v + Math.sin(a) * sd * out + Math.cos(a) * off, a: a + (sd > 0 ? Math.PI : 0) });
      if (c) c.seat = seatOn(c, 0.47, -0.02);
    }
    for (const sd of [-1, 1]) {
      const c = put(ri, { piece: 'diningChair', w: 0.45, d: 0.55, h: 0.98, y: 0, solid: true, act: 'sit' },
        { u: t.u - Math.sin(a) * sd * (L / 2 + 0.3), v: t.v + Math.cos(a) * sd * (L / 2 + 0.3), a: a + Math.PI / 2 * (sd > 0 ? 1 : -1) + Math.PI });
      if (c) c.seat = seatOn(c, 0.47, -0.02);
    }
    rugUnder(ri, grow(footprint(t), 0.75), 2);
    put(ri, { piece: 'pendant', w: 0.5, d: 0.5, h: 0.8, y: ceilAt(ri) - 0.8, solid: false, k: 1 }, { u: t.u, v: t.v, a }, false);
    againstWall(ri, { piece: 'console', w: 1.4, d: 0.42, h: 0.82, y: 0, solid: true }, (r, s2, at) => -Math.abs(s2 - (r.s0 + r.s1) / 2) - windowsOn(r) + (r.outer ? 0 : 1) - Math.max(0, 1.2 - doorDist(ri, at)) * 5);
    const pic = items.find((x) => x.room === ri && x.piece === 'console');
    hang(ri, pic ?? null, { piece: 'picture', w: 0.6, d: 0.04, h: 0.84, y: 1.3, solid: false });
    plant(ri);
  }

  function den(ri: number) {
    const desk = againstWall(ri, { piece: 'desk', w: 1.6, d: 0.75, h: 0.79, y: 0, solid: true, front: 0.8 }, (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 0.5 + windowsOn(r) * 0.8 + Math.min(3, doorDist(ri, at)) * 0.3);
    if (desk) { const c = put(ri, { piece: 'deskChair', w: 0.6, d: 0.6, h: 1.05, y: 0, solid: true, act: 'sit', clear: true }, before(desk, 0.05, 0.6)); if (c) c.seat = seatOn(c, 0.5, -0.02); }
    againstWall(ri, { piece: 'bookcase', w: 0.9, d: 0.35, h: 1.9, y: 0, solid: true }, (r, t) => -Math.abs(t - (r.s0 + r.s1) / 2) - windowsOn(r) * 2);
    againstWall(ri, { piece: 'bookcase', w: 0.9, d: 0.35, h: 1.9, y: 0, solid: true }, (r, t) => -Math.abs(t - (r.s0 + r.s1) / 2) - windowsOn(r) * 2);
    const ch = againstWall(ri, { piece: 'armchair', w: 0.82, d: 0.9, h: 1.02, y: 0, solid: true, act: 'sit' }, (r, t) => -Math.min(t - r.s0, r.s1 - t) * 2, 0.08);
    if (ch) { ch.seat = seatOn(ch, 0.44, 0.08); put(ri, { piece: 'floorLamp', w: 0.4, d: 0.4, h: 1.6, y: 0, solid: true }, beside(ch, 1, 0.4, 0.4, 0.08)); }
    rugUnder(ri, grow(roomBox(ri), -0.7), 3);
    plant(ri);
  }

  function bedroom(ri: number, main: boolean) {
    const W = main ? 1.95 : 1.55, Lb = main ? 2.15 : 2.08;
    const bed = againstWall(ri, { piece: 'bed', w: W, d: Lb, h: 1.15, y: 0, solid: true, act: 'sleep', k: main ? 1 : 0, front: 0.6 },
      (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 1.2 - windowsOn(r) * 2 + facesDoor(ri, at) * 1.5 + (r.outer ? 0 : 0.3));
    if (bed) {
      bed.seat = [bed.u - Math.cos(bed.a) * 0.2, bed.v - Math.sin(bed.a) * 0.2, 0.62, bed.a];
      put(ri, { piece: 'pillows', w: W * 0.75, d: 0.3, h: 0.45, y: 0.62, solid: false, k: main ? 2 : 3 }, { u: bed.u - Math.cos(bed.a) * (Lb / 2 - 0.42), v: bed.v - Math.sin(bed.a) * (Lb / 2 - 0.42), a: bed.a }, false);
      for (const k of [-1, 1]) {
        const n = put(ri, { piece: 'nightstand', w: 0.55, d: 0.45, h: 0.55, y: 0, solid: true }, beside(bed, k, 0.55, 0.45, 0.08));
        if (n) put(ri, { piece: 'lamp', w: 0.32, d: 0.32, h: 0.55, y: 0.55, solid: false }, { u: n.u, v: n.v, a: n.a }, false);
      }
      hang(ri, bed, { piece: 'pictureWide', w: 0.75, d: 0.04, h: 0.5, y: 1.4, solid: false });
      const rr = footprint(bed), fwd = { u: Math.cos(bed.a), v: Math.sin(bed.a) };
      rugUnder(ri, grow({ u0: rr.u0 + Math.max(0, fwd.u) * 0.7, u1: rr.u1 + Math.min(0, fwd.u) * 0.7, v0: rr.v0 + Math.max(0, fwd.v) * 0.7, v1: rr.v1 + Math.min(0, fwd.v) * 0.7 }, 0.55), main ? 4 : 5);
      if (main) put(ri, { piece: 'bench', w: 1.4, d: 0.42, h: 0.45, y: 0, solid: true, act: 'sit' }, before(bed, 0.05, 0.42, false));
    }
    // a dresser (with the stash in the main bedroom's), and a wardrobe where there's no closet
    const dr = againstWall(ri, { piece: 'dresser', w: main ? 1.7 : 1.3, d: 0.5, h: 0.82, y: 0, solid: true, act: main ? 'stash' : undefined, front: 0.6 },
      (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 0.5 - (bed ? Math.abs(((at.a - bed.a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) : 0) * 0.8 - windowsOn(r) * 0.5);
    if (dr && main) hang(ri, dr, { piece: 'tv', w: 1.1, d: 0.06, h: 0.64, y: 1.15, solid: false, act: 'tv' });
    else if (dr) hang(ri, dr, { piece: 'mirror', w: 0.8, d: 0.03, h: 0.9, y: 1.05, solid: false });
    if (!main) againstWall(ri, { piece: 'wardrobe', w: 1.0, d: 0.6, h: 2.0, y: 0, solid: true, front: 0.6, act: items.some((x) => x.act === 'vest') ? undefined : 'vest' }, (r, t) => -Math.min(t - r.s0, r.s1 - t) - windowsOn(r) * 2);
    else { const c = againstWall(ri, { piece: 'lounge', w: 0.85, d: 0.85, h: 1.0, y: 0, solid: true, act: 'sit' }, (r, t) => -Math.min(t - r.s0, r.s1 - t) * 2 + windowsOn(r), 0.1); if (c) c.seat = seatOn(c, 0.42, 0.08); }
    plant(ri, main);
    fan(ri);
  }

  function bathroom(ri: number, kind: 'bath' | 'mbath' | 'powder') {
    const b = roomBox(ri), short = Math.min(b.u1 - b.u0, b.v1 - b.v0);
    // the tub (or tub and shower) across a short end, wall to wall when the room's that narrow
    const vw = kind === 'mbath' ? 1.75 : kind === 'bath' ? 1.2 : 0.6;
    const vanity = (w: number) => againstWall(ri, { piece: 'vanity', w, d: kind === 'powder' ? 0.45 : 0.55, h: 0.86, y: 0, solid: true, act: 'tap', k: kind === 'mbath' && w > 1.4 ? 2 : 1, front: 0.6 },
      (r, t) => len(r) * 0.3 - Math.abs(t - (r.s0 + r.s1) / 2) * 0.5 - windowsOn(r) * 2);
    let van = kind === 'mbath' ? vanity(vw) ?? vanity(1.5) ?? vanity(1.0) : null;
    if (kind !== 'powder') {
      const tw = kind === 'bath' && short <= 1.9 ? short - 0.22 : 1.65;
      if (kind === 'mbath') againstWall(ri, { piece: 'shower', w: 1.2, d: 0.95, h: 2.05, y: 0, solid: true, act: 'shower', front: 0.5 }, (r, t) => -Math.min(t - r.s0, r.s1 - t) * 2 - windowsOn(r) * 3);
      againstWall(ri, { piece: 'tub', w: Math.max(1.5, tw), d: 0.78, h: 0.55, y: 0, solid: true, act: kind === 'bath' ? 'shower' : 'tap', k: kind === 'bath' ? 1 : 0 },
        (r, t) => -len(r) * 0.6 - Math.min(t - r.s0, r.s1 - t) * 1.5 + windowsOn(r) * (kind === 'mbath' ? 1 : -0.3));
    }
    van ??= vanity(vw) ?? vanity(vw * 0.75);
    if (van) hang(ri, van, { piece: 'mirror', w: van.w - 0.1, d: 0.02, h: 0.9, y: 1.05, solid: false });
    const toilet = againstWall(ri, { piece: 'toilet', w: 0.45, d: 0.7, h: 0.78, y: 0, solid: true, front: 0.55, act: 'sit' },
      (r, t, at) => -Math.min(t - r.s0, r.s1 - t) * 0.8 + (van ? Math.min(1.2, Math.hypot(at.u - van.u, at.v - van.v)) : 0) - windowsOn(r) * 0.2);
    if (toilet) toilet.seat = seatOn(toilet, 0.42, -0.08);
    againstWall(ri, { piece: 'towel', w: 0.6, d: 0.08, h: 0.5, y: 1.15, solid: false }, (r, t) => -Math.abs(t - (r.s0 + r.s1) / 2) - windowsOn(r));
  }

  function laundry(ri: number) {
    const wa = againstWall(ri, { piece: 'washer', w: 0.69, d: 0.75, h: 0.98, y: 0, solid: true, act: 'wash', front: 0.7 }, (r, t) => len(r) - Math.abs(t - r.s0 - 0.4) * 0.3 - windowsOn(r));
    if (wa) {
      const dr = put(ri, { piece: 'dryer', w: 0.69, d: 0.75, h: 0.98, y: 0, solid: true }, beside(wa, 1, 0.69, 0.75, 0.04)) ?? put(ri, { piece: 'dryer', w: 0.69, d: 0.75, h: 0.98, y: 0, solid: true }, beside(wa, -1, 0.69, 0.75, 0.04));
      put(ri, { piece: 'upper', w: dr ? 1.42 : 0.69, d: 0.33, h: 0.7, y: 1.5, solid: false }, { u: (dr ? (wa.u + dr.u) / 2 : wa.u) - Math.cos(wa.a) * (0.75 / 2 - 0.33 / 2), v: (dr ? (wa.v + dr.v) / 2 : wa.v) - Math.sin(wa.a) * (0.75 / 2 - 0.33 / 2), a: wa.a }, false);
    }
    againstWall(ri, { piece: 'base', w: 0.9, d: 0.62, h: 0.92, y: 0, solid: true, act: 'tap', k: 1, front: 0.6 }, (r, t) => -Math.abs(t - (r.s0 + r.s1) / 2) - windowsOn(r) * 0.2);
  }

  function garage(ri: number) {
    // shelves and the tool chest (your ammo) along the walls away from the doors, the rest left for cars
    const away = (r: Run) => (r.holes.some((h) => h.kind === 'garage') ? -9 : 0);
    const tc = againstWall(ri, { piece: 'toolChest', w: 0.7, d: 0.45, h: 0.66, y: 0, solid: true, act: 'ammo', front: 0.6 }, (r, t) => away(r) - Math.min(t - r.s0, r.s1 - t) * 0.2 + (r.outer ? 0.5 : 0), 0.02);
    againstWall(ri, { piece: 'workbench', w: 1.8, d: 0.65, h: 0.92, y: 0, solid: true }, (r, t, at) => away(r) - (tc ? Math.max(0, 2.5 - Math.hypot(at.u - tc.u, at.v - tc.v)) : 0) - Math.abs(t - (r.s0 + r.s1) / 2) * 0.2);
    for (let k = 0; k < 3; k++) {
      const sh = againstWall(ri, { piece: 'shelves', w: 1.1, d: 0.5, h: 2.14, y: 0, solid: true }, (r, t) => away(r) - Math.min(t - r.s0, r.s1 - t) * 0.6);
      if (sh && k < 2) put(ri, { piece: 'boxes', w: 0.45, d: 0.5, h: 0.34, y: 0, solid: true }, before(sh, 0.05, 0.5, false));
    }
  }

  function foyer(ri: number) {
    const c = againstWall(ri, { piece: 'console', w: 1.1, d: 0.36, h: 0.8, y: 0, solid: true }, (r, t, at) => -Math.abs(t - (r.s0 + r.s1) / 2) * 0.3 - windowsOn(r) - Math.max(0, 1.3 - doorDist(ri, at)) * 4);
    hang(ri, c, { piece: 'mirror', w: 0.75, d: 0.03, h: 0.95, y: 1.05, solid: false });
    plant(ri, false);
  }

  function hall(ri: number) {
    for (let k = 0; k < 3; k++) againstWall(ri, { piece: k % 2 ? 'picture' : 'pictureWide', w: k % 2 ? 0.6 : 0.75, d: 0.04, h: k % 2 ? 0.84 : 0.5, y: 1.3, solid: false },
      (r, t) => len(r) * 0.2 - ((k * 7.3 + t * 3.1) % 1.7) - (items.some((x) => x.room === ri && Math.hypot(x.u - (r.on === 'u' ? r.face : t), x.v - (r.on === 'u' ? t : r.face)) < 1.6) ? 9 : 0));
  }

  // the rooms with fixed things first (they fill the floor plan's tightest spots), then the rest
  for (const ri of byKind('kitchen')) kitchen(ri);
  for (const ri of byKind('mbath')) bathroom(ri, 'mbath');
  for (const ri of byKind('bath')) bathroom(ri, 'bath');
  for (const ri of byKind('powder')) bathroom(ri, 'powder');
  for (const ri of byKind('laundry')) laundry(ri);
  for (const ri of byKind('master')) bedroom(ri, true);
  for (const ri of byKind('bed')) bedroom(ri, false);
  for (const ri of byKind('family')) living(ri, true);
  for (const ri of byKind('living')) living(ri, false);
  for (const ri of byKind('dining')) dining(ri);
  for (const ri of byKind('den')) den(ri);
  for (const ri of byKind('garage')) garage(ri);
  for (const ri of byKind('foyer')) foyer(ri);
  for (const ri of byKind('hall')) hall(ri);
  return items;
}
