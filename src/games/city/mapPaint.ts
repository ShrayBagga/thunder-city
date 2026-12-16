/**
 * What the ground looks like from the map alone: streets with their lines, pavements, car parks, grass and water, painted
 * on one picture round the player. It lies under Google's city (infill.ts) and shows wherever that has a gap.
 */
import * as THREE from 'three';
import { LANDCOVER, coverAt, type World } from './rocklin';

const PX = 1024, SIZE = 13000; // 1.3 km across: a pixel is 1.27 m
const COLOUR: Record<(typeof LANDCOVER)[number], [number, number, number]> = {
  none: [124, 119, 108], road: [86, 86, 87], sidewalk: [146, 142, 134], parking: [98, 98, 98], grass: [92, 102, 62], pitch: [92, 106, 64],
  water: [62, 84, 92], rail: [112, 104, 96], yard: [110, 112, 78], commercial: [130, 126, 116], tree: [80, 90, 56],
};
/** Street surface by class of road, and which have pavements (cars' lanes are 3.3 m). */
const PAVED = new Set([2, 3, 4, 5, 6]);

export class MapPaint {
  readonly tex: THREE.CanvasTexture;
  private cv = document.createElement('canvas');
  private low = document.createElement('canvas');
  private grain: HTMLCanvasElement;
  private world: World | null = null;
  x0 = 1e9; y0 = 1e9;
  constructor() {
    this.cv.width = this.cv.height = PX; this.low.width = this.low.height = 256;
    this.grain = document.createElement('canvas'); this.grain.width = this.grain.height = 128;
    const g = this.grain.getContext('2d')!, d = g.createImageData(128, 128);
    for (let k = 0; k < d.data.length; k += 4) { const v = Math.random(); d.data[k] = d.data[k + 1] = d.data[k + 2] = v < 0.5 ? 0 : 255; d.data[k + 3] = Math.abs(v - 0.5) * 60; }
    g.putImageData(d, 0, 0);
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8; this.tex.flipY = false;
  }
  /** Where (x, y) is on the picture, 0–1. */
  uv(x: number, y: number): [number, number] { return [(x - this.x0) / SIZE, (y - this.y0) / SIZE]; }

  /** Paint again, if (x, y) has come too far from the middle. */
  around(w: World, x: number, y: number) {
    if (w === this.world && Math.hypot(x - this.x0 - SIZE / 2, y - this.y0 - SIZE / 2) < 1800) return;
    this.world = w; this.x0 = Math.round(x - SIZE / 2); this.y0 = Math.round(y - SIZE / 2);
    const g = this.cv.getContext('2d')!, l = this.low.getContext('2d')!, n = 256, im = l.createImageData(n, n), c = SIZE / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [r, gr, b] = COLOUR[coverAt(w, this.x0 + (i + 0.5) * c, this.y0 + (j + 0.5) * c)], k = (j * n + i) * 4;
      im.data[k] = r; im.data[k + 1] = gr; im.data[k + 2] = b; im.data[k + 3] = 255;
    }
    l.putImageData(im, 0, 0);
    g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(this.low, 0, 0, PX, PX);
    const s = PX / SIZE; g.setTransform(s, 0, 0, s, -this.x0 * s, -this.y0 * s);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const near = w.edges.filter((e) => { if (e.bridge) return false; const a = e.pts, k = a.length - 3, m = e.len; return Math.min(a[0], a[k]) < this.x0 + SIZE + m && Math.max(a[0], a[k]) > this.x0 - m && Math.min(a[1], a[k + 1]) < this.y0 + SIZE + m && Math.max(a[1], a[k + 1]) > this.y0 - m; });
    const run = (colour: string, width: (e: World['edges'][number]) => number) => {
      g.strokeStyle = colour;
      for (const e of near) { const W = width(e); if (!W) continue; g.lineWidth = W; g.beginPath(); for (let k = 0; k < e.pts.length; k += 3) if (k) g.lineTo(e.pts[k], e.pts[k + 1]); else g.moveTo(e.pts[k], e.pts[k + 1]); g.stroke(); }
    };
    const rgb = (k: keyof typeof COLOUR) => `rgb(${COLOUR[k].join()})`;
    run(rgb('sidewalk'), (e) => (PAVED.has(e.cls) ? e.w + 44 : 0));
    run(rgb('road'), (e) => e.w);
    g.lineCap = 'butt';
    run('rgba(212,206,190,0.5)', (e) => (e.cls <= 4 && e.lf > 0 && e.lb > 0 ? 5 : 0)); // the line down the middle
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = g.createPattern(this.grain, 'repeat')!; g.fillRect(0, 0, PX, PX);
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); }
}
