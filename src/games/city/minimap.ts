/**
 * The map in the corner: a rounded box of streets and houses that turns with you, you low in the middle of it so it
 * shows what's ahead. Red while the police are after you (it pulses once they've lost sight of you), the room's plan
 * while you're indoors, shops as little white signs, and where you're headed kept on its edge.
 */
import { GARAGES } from './garages';
import { levelAt, planOf } from './homes';
import { LABEL } from './gameFonts';
import { ICON, iconOf, type Icon } from './hudIcons';
import { availableMissions } from './missions';
import { LAYOUT, isPlace } from './placeData';
import { buildingsNear, type Bld, type Edge, type World } from './rocklin';
import { ROOM, shopOf, toRoom } from './shops';
import { COP_FOV, COP_SIGHT, playerCar, seatPos, type City } from './sim';

/** One step of the screen's layout, in px: everything on it is measured on a picture 1920 × 1072. */
export const hudUnit = (w: number, h: number) => Math.max(0.62, Math.min(w / 1920, h / 1072));
/** The map's box in a picture `w` × `h`. */
export function mapBox(w: number, h: number) { const u = hudUnit(w, h); return { x: 22 * u, y: h - 187 * u, w: 305 * u, h: 170 * u, r: 16 * u, u }; }

/** How far the chart reaches from where it was drawn (game units), and its size (px). */
const REACH = 2600, PX = 1144, K = PX / (2 * REACH);
const mix = (a: number[], b: number[], k: number) => a.map((q, i) => Math.round(q + (b[i] - q) * k));
const PATHS = new Map<Icon, Path2D>();
const path = (i: Icon) => { let p = PATHS.get(i); if (!p) PATHS.set(i, p = new Path2D(ICON[i])); return p; };

export class MiniMap {
  private cv: HTMLCanvasElement | null = null;
  private at = { x: 1e9, y: 1e9 };
  private of: World | null = null;
  private across = 0;

  /** The streets and buildings round here, north up: redrawn every 60 m. Roads white, buildings black, see-through. */
  private chart(w: World, x: number, y: number) {
    if (this.of === w && Math.hypot(x - this.at.x, y - this.at.y) < 600) return;
    this.of = w; this.at = { x, y };
    const cv = (this.cv ??= Object.assign(document.createElement('canvas'), { width: PX, height: PX })), g = cv.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, PX, PX);
    g.setTransform(K, 0, 0, K, PX / 2 - x * K, PX / 2 - y * K);
    g.fillStyle = 'rgba(0,0,0,0.2)'; g.beginPath();
    for (const b of buildingsNear(w, x, y, REACH, [] as Bld[])) { for (let i = 0; i < b.pts.length; i += 2) { if (i) g.lineTo(b.pts[i], b.pts[i + 1]); else g.moveTo(b.pts[i], b.pts[i + 1]); } g.closePath(); }
    g.fill();
    const seen = new Set<number>(), l: Edge[] = [];
    for (let gx = Math.floor((x - REACH) / 400); gx <= Math.floor((x + REACH) / 400); gx++) for (let gy = Math.floor((y - REACH) / 400); gy <= Math.floor((y + REACH) / 400); gy++) {
      for (const packed of w.egrid.get((gy + 1024) * 4096 + (gx + 1024)) ?? []) { const id = Math.floor(packed / 4096); if (!seen.has(id)) { seen.add(id); l.push(w.edges[id]); } }
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    l.sort((a, b) => b.cls - a.cls);
    for (const e of l) {
      g.strokeStyle = e.cls <= 1 ? '#fff' : e.cls <= 4 ? '#ececec' : '#cfcfcf'; g.lineWidth = Math.max(e.w, 46); g.beginPath();
      for (let i = 0; i < e.pts.length; i += 3) { if (i) g.lineTo(e.pts[i], e.pts[i + 1]); else g.moveTo(e.pts[i], e.pts[i + 1]); }
      g.stroke();
    }
  }

  /** The plan of the room they're in, in its own frame (metres). */
  private room(g: CanvasRenderingContext2D, c: City, floor: string, dark: string) {
    const pl = c.player, s = shopOf(c, pl.shop)!;
    g.save(); g.translate(s.x, s.y); g.rotate(s.a); g.scale(10, 10);
    const box = (u0: number, v0: number, u1: number, v1: number) => g.fillRect(u0, v0, u1 - u0, v1 - v0);
    g.fillStyle = floor;
    if (s.kind === 'home') {
      const p = planOf(c, s), q = toRoom(s, pl.x, pl.y), n = levelAt(p, q.x / 10, q.y / 10, (pl.up ?? 0) / 10);
      for (let k = 0; k < p.nu * p.nv; k++) if (p.own[n]?.[k] >= 0) { const i = k % p.nu, j = Math.floor(k / p.nu); box(p.us[i] - 0.02, p.vs[j] - 0.02, p.us[i + 1] + 0.02, p.vs[j + 1] + 0.02); }
      g.strokeStyle = dark; g.lineCap = 'butt';
      for (const [u0, v0, u1, v1, half] of p.solid[n] ?? []) { g.lineWidth = Math.max(0.16, half * 2); g.beginPath(); g.moveTo(u0, v0); g.lineTo(u1, v1); g.stroke(); }
    } else if (isPlace(s.kind)) {
      const L = LAYOUT[s.kind];
      box(-L.d, -L.w / 2, 0, L.w / 2); g.fillStyle = dark; g.globalAlpha = 0.45;
      for (const r of L.solid) box(r.u0, r.v0, r.u1, r.v1);
    } else { const b = ROOM.box; box(b.x0 / 10, b.y0 / 10, 0, b.y1 / 10); }
    g.restore();
  }

  /** `yaw`: which way the camera looks. `gps`: the way to go (x, y pairs). */
  draw(g: CanvasRenderingContext2D, c: City, w: World, yaw: number, W: number, H: number, gps: number[], colors: readonly string[]) {
    const pc = playerCar(c), pl = c.player, px = pc ? pc.x : pl.x, py = pc ? pc.y : pl.y, flying = pl.plane >= 0, inside = pl.shop !== undefined;
    const b = mapBox(W, H), u = b.u, mx = b.x + b.w / 2, my = b.y + b.h * (flying ? 0.6 : inside ? 0.68 : 0.78);
    const want = inside ? 300 : flying ? 4200 : pc ? 1900 + Math.min(1300, Math.hypot(pc.vx, pc.vy) * 2) : 1700;
    this.across += (want - this.across) * (this.across && Math.abs(want - this.across) < 1500 ? 0.06 : 1);
    const S = b.w / this.across, a = -yaw - Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    const red = c.stars <= 0 ? 0 : c.seenT <= 2.5 ? 1 : 0.6 + 0.4 * Math.sin(c.t * 3);
    const ink = (l: number[], k = 1) => `rgba(${l.join()},${k})`;

    g.save();
    g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, b.r); g.clip();
    g.fillStyle = inside ? ink(mix([88, 78, 72], [49, 41, 58], red), 0.94) : ink(mix([82, 80, 80], [196, 96, 106], red), 0.84);
    g.fillRect(b.x, b.y, b.w, b.h);
    g.translate(mx, my); g.rotate(a); g.scale(S, S); g.translate(-px, -py);
    if (inside) this.room(g, c, ink(mix([208, 194, 181], [192, 90, 98], red)), ink(mix([70, 62, 58], [40, 30, 50], red)));
    else {
      this.chart(w, px, py);
      g.globalAlpha = 0.72 - 0.34 * red;
      g.drawImage(this.cv!, this.at.x - REACH, this.at.y - REACH, 2 * REACH, 2 * REACH);
      g.globalAlpha = 1;
      if (c.stars > 0) {
        if (c.seenT > 2.5) { // where they're looking for you
          g.fillStyle = 'rgba(120,30,50,0.28)'; g.strokeStyle = 'rgba(255,235,235,0.8)'; g.lineWidth = 2 * u / S;
          g.beginPath(); g.arc(c.lkp.x, c.lkp.y, c.searchR, 0, 7); g.fill(); g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.22)'; // what each patrol car can see
        for (const k of c.cars) if (k.driver === 'police' && !k.gone) { g.beginPath(); g.moveTo(k.x, k.y); g.arc(k.x, k.y, COP_SIGHT, k.a - COP_FOV, k.a + COP_FOV); g.closePath(); g.fill(); }
      }
      if (gps.length > 3) {
        g.lineCap = 'round'; g.lineJoin = 'round';
        for (const [col, lw] of [['rgba(20,16,30,0.55)', 7], ['#ffd84a', 4.4]] as const) {
          g.strokeStyle = col; g.lineWidth = lw * u / S; g.beginPath();
          for (let i = 0; i < gps.length; i += 2) { if (i) g.lineTo(gps[i], gps[i + 1]); else g.moveTo(gps[i], gps[i + 1]); }
          g.stroke();
        }
      }
    }
    g.restore();

    // Signs and dots, upright. `pin`: outside the box, kept on its edge.
    const spot = (x: number, y: number, pin: boolean): [number, number] | null => {
      const dx = (x - px) * S, dy = (y - py) * S; let sx = dx * ca - dy * sa, sy = dx * sa + dy * ca;
      const e = 2 * u, k = Math.max(sx > 0 ? sx / (b.x + b.w - mx - e) : sx / (b.x - mx + e), sy > 0 ? sy / (b.y + b.h - my - e) : sy / (b.y - my + e));
      if (k > 1) { if (!pin) return null; sx /= k; sy /= k; }
      return [mx + sx, my + sy];
    };
    const dot = (x: number, y: number, r: number, color: string, pin = false) => { const p = spot(x, y, pin); if (!p) return; g.fillStyle = color; g.strokeStyle = 'rgba(10,10,14,0.7)'; g.lineWidth = 1.2 * u; g.beginPath(); g.arc(p[0], p[1], r * u, 0, 7); g.fill(); g.stroke(); };
    const sign = (x: number, y: number, icon: Icon, pin = false, back = '#f4f3f0', fore = '#15151a') => {
      const p = spot(x, y, pin); if (!p) return;
      const r = 10.5 * u, k = (16 * u) / 24;
      g.fillStyle = back; g.beginPath(); g.roundRect(p[0] - r, p[1] - r, 2 * r, 2 * r, 5 * u); g.fill();
      g.save(); g.translate(p[0] - 12 * k, p[1] - 12 * k); g.scale(k, k); g.fillStyle = fore; g.fill(path(icon), 'evenodd'); g.restore();
    };
    if (!inside) {
      for (const s of c.shops) sign(s.x, s.y, iconOf(s.kind));
      if (w.frame.home) for (const q of GARAGES) sign((q.a[0] + q.c[0]) / 2, (q.a[1] + q.c[1]) / 2, 'garage');
      for (const s of c.sights) sign(s.x, s.y, 'star', false, '#ffd24a');
      for (const p of c.planes) if (p.id !== pl.plane) sign(p.x, p.y, 'plane');
      for (const k of c.pickups) if (k.t <= 0 && Math.hypot(k.x - px, k.y - py) < 700) dot(k.x, k.y, 4, k.kind === 'health' ? '#8fe0a0' : k.kind === 'armor' ? '#74b8e5' : '#ffd24a');
      if (!c.job) for (const q of c.boards) dot(q.x, q.y, 5.5, q.kind === 'race' ? '#5fe6ff' : '#9dff7a');
      if (c.mission?.target) dot(c.mission.target.x, c.mission.target.y, 8, '#ffd84a', true);
      else for (const { at } of availableMissions(c)) sign(at.x, at.y, 'flag', true, '#ff9a3a');
      const to = c.job?.points[c.job.idx]; if (to) dot(to.x, to.y, 8, c.job!.kind === 'race' ? '#5fe6ff' : '#ffd84a', true);
      const flash = Math.floor(c.t * 6) % 2;
      for (const k of c.cars) if (k.driver === 'police' && !k.gone) dot(k.x, k.y, 5, flash ? '#ff5a66' : '#6f8cff');
      for (const p of c.peds) if (p.cop !== undefined && p.state !== 'down') dot(p.x, p.y, 3.6, flash ? '#ff5a66' : '#6f8cff');
      c.seats.forEach((_, i) => { if (i !== c.seat) { const q = seatPos(c, i); dot(q.x, q.y, 7, colors[i], true); } });
    }

    g.strokeStyle = 'rgba(238,228,224,0.6)'; g.lineWidth = 1.8 * u; g.beginPath(); g.roundRect(b.x, b.y, b.w, b.h, b.r); g.stroke();
    const n = spot(px, py - 1e6, true)!;
    g.fillStyle = '#0c0c10'; g.beginPath(); g.arc(n[0], n[1], 8.5 * u, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = `700 ${12.5 * u}px ${LABEL}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', n[0], n[1] + 0.8 * u);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    // You: a dark disc on foot, a white one at the wheel
    const drive = !!pc || flying;
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.beginPath(); g.arc(mx, my, 17 * u, 0, 7); g.fill();
    g.fillStyle = drive ? '#f6f5f2' : '#3b3a40'; g.strokeStyle = drive ? 'rgba(20,20,24,0.35)' : '#f6f5f2'; g.lineWidth = 1.8 * u; g.beginPath(); g.arc(mx, my, 9.5 * u, 0, 7); g.fill(); g.stroke();
    g.save(); g.translate(mx, my); g.rotate((pc ? pc.a : pl.a) + a); g.fillStyle = drive ? '#2b2b30' : '#fff';
    g.beginPath(); g.moveTo(6 * u, 0); g.lineTo(-4.6 * u, 4.6 * u); g.lineTo(-2.4 * u, 0); g.lineTo(-4.6 * u, -4.6 * u); g.closePath(); g.fill(); g.restore();
  }
}
