import { describe, expect, it } from 'vitest';
import { crumbs, flatTops, measureTrees, ScanTrees, smoothed, underTrees } from './scanTrees';
import { isFlat, type Bld, type World } from './rocklin';

/** A round crown: the corners the scan has of it. */
const crown = (x: number, y: number, r: number, h: number, leaf = 1, step = 12) => {
  const out: number[] = [];
  for (let a = -r; a <= r; a += step) for (let b = -r; b <= r; b += step) { const d = Math.hypot(a, b) / r; if (d <= 1) out.push(x + a, y + b, h * Math.sqrt(1 - d * d * 0.8), leaf); }
  return out;
};
const land = (w: number) => { const out: number[] = []; for (let x = 0; x < w; x += 30) for (let y = 0; y < w; y += 30) out.push(x, y); return out; };
const list = (s: ScanTrees) => { const l: { x: number; y: number; r: number; h: number }[] = []; s.each((t) => l.push(t)); return l.sort((a, b) => a.x - b.x); };
const anywhere = (x: number, y: number): [number, number] => [x, y];

describe('trees the scan has', () => {
  it('plants one tree per crown, as high as it was', () => {
    const s = new ScanTrees();
    s.learn(600, land(600), [...crown(150, 150, 40, 110), ...crown(400, 300, 30, 70)], anywhere);
    const l = list(s);
    expect(l.length).toBe(2);
    expect(Math.hypot(l[0].x - 150, l[0].y - 150)).toBeLessThan(15);
    expect(l[0].h).toBeGreaterThan(100);
    expect(l[1].h).toBeGreaterThan(60); expect(l[1].h).toBeLessThan(75);
  });
  it('a tree on the seam between two pieces is there whichever comes first', () => {
    // seams fall anywhere in a crown, and each piece has corners right up to it
    const L: number[] = []; for (let x = 0; x < 600; x += 10) for (let y = 0; y < 600; y += 10) L.push(x, y);
    const half = (l: number[], n: number, right: boolean, at: number) => { const o: number[] = []; for (let k = 0; k < l.length; k += n) if (l[k] >= at === right) o.push(...l.slice(k, k + n)); return o; };
    for (let at = 270; at <= 335; at += 5) for (const h of [60, 89, 140]) {
      const T = [...crown(300, 150, 8 + h * 0.28, h), ...crown(300, 420, 8 + (h + 10) * 0.28, h + 10)]; // (as wide as a tree of that height is)
      for (const order of [[false, true], [true, false], [true, false, true, false]]) {
        const s = new ScanTrees(); s.learn(1200, L, T, anywhere);
        for (const right of order) s.learn(right ? 386 : 387, half(L, 2, right, at), half(T, 4, right, at), anywhere);
        const l = list(s), name = `seam ${at}, ${h} high, ${order}`;
        expect(l.length, name).toBe(2);
        for (const [y, H] of [[150, h], [420, h + 10]]) expect(l.some((t) => Math.hypot(t.x - 300, t.y - y) < 26 && t.h > H * 0.8), name + ` at ${y}`).toBe(true);
      }
    }
  });
  it('a lamp post is no tree', () => {
    const s = new ScanTrees();
    s.learn(600, land(600), [300, 300, 80, 1], anywhere);
    expect(s.count).toBe(0);
  });
  it('an awning is none either', () => {
    const s = new ScanTrees();
    s.learn(600, land(600), [...crown(150, 150, 40, 60, 0), ...crown(400, 400, 40, 90)], anywhere);
    expect(s.count).toBe(1);
  });
  it('a sharper piece knows better, a rougher one changes nothing, and a tree stays where it stood', () => {
    const s = new ScanTrees();
    s.learn(1200, land(600), [...crown(150, 150, 40, 110), ...crown(400, 400, 40, 90)], anywhere);
    const before = list(s)[0];
    s.learn(600, land(600), crown(158, 144, 40, 112), anywhere); // the second one wasn't a tree after all
    expect(list(s).length).toBe(1);
    expect(list(s)[0].x).toBe(before.x);
    const v = s.version;
    s.learn(2400, land(600), crown(300, 300, 40, 110), anywhere);
    expect(s.count).toBe(1); expect(s.version).toBe(v);
  });
  it('a wood is many trees, not one', () => {
    const s = new ScanTrees(), tops: number[] = [];
    for (let x = 0; x < 600; x += 12) for (let y = 0; y < 600; y += 12) tops.push(x, y, 100 + 20 * Math.sin(x / 17) * Math.cos(y / 19), 1);
    s.learn(600, land(600), tops, anywhere);
    expect(s.count).toBeGreaterThan(60); expect(s.count).toBeLessThan(350);
  });
  it('stands only where a trunk can', () => {
    const s = new ScanTrees();
    s.learn(600, land(600), [...crown(150, 150, 40, 110), ...crown(400, 400, 40, 90)], (x, y) => (x < 250 ? null : [x + 40, y]));
    expect(s.count).toBe(1); expect(list(s)[0].x).toBeGreaterThan(425);
  });
  it('goes along to the next piece of the map', () => {
    const s = new ScanTrees();
    s.learn(600, land(600), crown(150, 150, 40, 110), anywhere);
    const t = s.moved((x, y) => [x + 1000, y - 5000]);
    expect(list(t)[0].x).toBeCloseTo(list(s)[0].x + 1000); expect(list(t)[0].y).toBeCloseTo(list(s)[0].y - 5000);
    t.learn(1200, land(600).map((v, i) => v + (i % 2 ? -5000 : 1000)), [], anywhere); // (it remembers which piece was the sharpest)
    expect(t.count).toBe(1);
  });
  it('gives our own trees the height they have', () => {
    const w = { frame: { home: false }, trees: Int32Array.from([150, 150, 40, 900, 900, 30]), treeH: Float32Array.from([50, 60]) } as unknown as World;
    measureTrees(w, crown(150, 150, 40, 110), [0, 3]);
    expect(w.treeH[0]).toBeGreaterThan(100); expect(w.treeH[1]).toBe(60);
  });
});

describe('roofs the map does not have', () => {
  const grid = (n: number, step: number, h: (i: number, j: number) => number) => {
    const wp: number[] = [], ix: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) wp.push(i * step, h(i, j), j * step);
    for (let j = 0; j + 1 < n; j++) for (let i = 0; i + 1 < n; i++) { const a = j * n + i; ix.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
    return { wp, ix, weld: Int32Array.from({ length: n * n }, (_, k) => k) };
  };
  it('finds a flat roof and a gentle gable', () => {
    const a = grid(6, 20, () => 60), b = grid(6, 20, (i) => 60 + 4 * i);
    expect(flatTops(a.wp, a.ix, a.weld, () => true).length).toBe(a.ix.length);
    expect(flatTops(b.wp, b.ix, b.weld, () => true).length).toBe(b.ix.length);
  });
  it('a tree is none', () => {
    const t = grid(9, 12, (i, j) => 60 + 40 * Math.cos((i - 4) / 3) * Math.cos((j - 4) / 3) + 9 * Math.sin(i * 12.9 + j * 78.2));
    expect(flatTops(t.wp, t.ix, t.weld, () => true).length).toBe(0);
  });
});

describe('what is left of a crown', () => {
  it('goes when it hangs in the air, and nothing else does', () => {
    // the ground (0..3), a bit of leaves 6 m up (4..6), a chimney on a roof (7..10 joined to a wall from the ground 11)
    const wp = [-100, 0, -100, 100, 0, -100, 100, 0, 100, -100, 0, 100, 0, 60, 0, 10, 60, 0, 0, 62, 10, 40, 50, 40, 50, 50, 40, 40, 50, 50, 45, 60, 45, 40, 0, 40], ix = [0, 1, 2, 0, 2, 3, 4, 5, 6, 7, 8, 9, 7, 8, 10, 7, 11, 8];
    const same = Int32Array.from({ length: 12 }, (_, k) => k);
    expect([...crumbs(wp, ix, same, () => 0, () => false)]).toEqual([6]);
    expect([...crumbs(wp, ix, same, () => 0, (t) => t === 15)].sort((a, b) => a - b)).toEqual([6, 9, 12]); // (without the wall the chimney hangs too)
    expect(crumbs(wp, ix, same, () => 0, () => false, 10).size).toBe(0); // too big to be a crumb
  });
});

describe('a wall behind a tree', () => {
  const red = (): [number, number, number] => [200, 40, 40], low = () => 0;
  it('goes straight down from the roof, in the colour of the wall beside it', () => {
    // a house wall (0..3), and next to it the skin of a tree that stood there: its top now on the roof, its foot out on the lawn
    const now = [0, 0, 0, 40, 0, 0, 40, 60, 0, 0, 60, 0, 60, 60, 0, 90, 60, 0, 75, 0, 40, 75, 70, -30], was = [...now]; was[13] = was[16] = 150; was[19] = 120;
    const r = underTrees(now, was, [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 5, 7], (k) => (k < 4 ? 1 : 0), () => false, red, low);
    expect(r.at).toEqual([6]); expect(r.pos.length).toBe(r.col.length);
    expect(r.col.every((c, i) => [1, 0.82].some((k) => Math.abs(c - (i % 3 ? 40 : 200) * k) < 0.5))).toBe(true); // (darker at its foot)
    const tri = Array.from({ length: r.pos.length / 9 }, (_, t) => r.pos.slice(t * 9, t * 9 + 9));
    expect(tri.slice(0, 2).every((p) => p[2] === 0 && p[5] === 0 && p[8] === 0)).toBe(true); // upright, under the roof's edge
    expect(tri[2].filter((_, i) => i % 3 === 1)).toEqual([0, 0, 0]); // and the lawn at its foot, flat
    expect(tri.length).toBe(5); // and closed at both ends
  });
  it('hangs from a roof no higher than the house, or lies down', () => {
    const now = [0, 0, 0, 40, 0, 0, 40, 60, 0, 0, 60, 0, 60, 60, 0, 90, 60, 0, 75, 0, 40, 75, 70, -30], was = [...now]; was[13] = was[16] = 150; was[19] = 120;
    const high = (ix: number[], most: number) => Math.max(...underTrees(now, was, ix, (k) => (k < 4 ? 1 : 0), () => false, red, low, undefined, () => most).pos.filter((_, i) => i % 3 === 1));
    const house = [0, 1, 2, 0, 2, 3, 4, 5, 6], roof = [...house, 4, 5, 7];
    expect(high(roof, 80)).toBe(60); expect(high(roof, 40)).toBe(0); expect(high(house, 80)).toBe(0);
  });
  it('and a roof that of the roof', () => {
    const now = [0, 60, 0, 40, 60, 0, 0, 60, 40, 50, 60, 50, 90, 60, 50, 50, 60, 90], was = [...now]; was[10] = was[13] = was[16] = 130;
    const r = underTrees(now, was, [0, 1, 2, 3, 4, 5], (k) => (k < 3 ? 2 : 0), (k) => k > 2, red, low);
    expect(r.at).toEqual([3]); expect(r.pos).toEqual(now.slice(9)); expect(r.col.length).toBe(9);
  });
  it('leaves alone what stands where no ground is known', () => {
    const now = [0, 0, 0, 40, 0, 0, 40, 60, 0, 0, 60, 0, 60, 60, 0, 90, 60, 0, 75, 0, 40, 75, 70, -30], was = [...now]; was[13] = was[16] = 150; was[19] = 120;
    const r = underTrees(now, was, [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 5, 7], (k) => (k < 4 ? 1 : 0), () => false, red, () => NaN);
    expect(r.at).toEqual([]); expect(r.pos.some(Number.isNaN)).toBe(false);
  });
  it('leaves walls and the ground alone', () => {
    const now = [0, 0, 0, 40, 0, 0, 40, 60, 0, 0, 0, 90, 40, 0, 90, 40, 0, 130], was = [...now]; was[10] = was[13] = was[16] = 90; // a hedge, flat now
    expect(underTrees(now, was, [0, 1, 2, 3, 4, 5], () => 1, () => false, red, low).at).toEqual([]);
  });
});

describe('the leaf test', () => {
  it('does not go by a single spot', () => {
    const n = 25, ix: number[] = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const a = j * 5 + i; ix.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); }
    const raw = new Float32Array(n).fill(-0.02); raw[12] = 0.2;
    const v = smoothed(raw, Int32Array.from({ length: n }, (_, k) => k), ix);
    expect(v[12]).toBeLessThan(0.06); expect(v[0]).toBeLessThan(0);
  });
});

describe('a building the city has in 3D', () => {
  const b = { id: 1, minx: 0, miny: 0, maxx: 600, maxy: 600 } as unknown as Bld, at = (n: number, up: boolean) => ({ seen3D: new Map([[1, { size: 760, top: 80, n, up }]]) }) as unknown as World;
  it('is not taken away for having few points for its size', () => { expect(isFlat(at(97, true), b)).toBe(false); });
  it('but a picture on the ground is drawn by us', () => { expect(isFlat(at(6, false), b)).toBe(true); expect(isFlat(at(97, false), b)).toBe(true); });
});
