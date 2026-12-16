/**
 * The weapons you carry and pick from the weapon wheel: how each one shoots, and its shape. The shape is one list of
 * parts (a side view in centimetres, plus how wide each part is) that both the 3D model in the player's hand
 * (guns3d.ts) and the wheel's white icon are drawn from. All generic: no real makes or models.
 *
 * The gun's frame: x forward along the barrel, y up, z across; the origin is where the shooting hand holds the grip.
 */

export type Gun = 'fists' | 'pistol' | 'smg' | 'shotgun' | 'rifle';

export interface GunSpec {
  id: Gun;
  name: string;
  /** What sort of weapon it is, and what it's loaded with (the wheel's card). */
  sort: string; calibre: string;
  /** Keeps firing while the trigger is held. */
  auto: boolean;
  /** Seconds between shots. */
  every: number;
  /** Pellets per shot (0: a punch). */
  pellets: number;
  /** Random spread of each pellet either side, radians (more when not aiming). */
  spread: number;
  /** How far it reaches, game units (10 = 1 m). */
  range: number;
  /** Damage to a car, per pellet. */
  carDmg: number;
  /** Rounds you start with, the most you can carry, and what an ammo box gives. */
  start: number;
  max: number;
  pickup: number;
  /** Rounds in a magazine, and seconds to change it (fists: none). */
  mag: number;
  reload: number;
  /** Held in both hands (the left hand holds the front grip). */
  twoHands: boolean;
}

export const GUNS: GunSpec[] = [
  { id: 'fists', name: 'Fists', sort: 'Bare hands', calibre: '', auto: false, every: 0.42, pellets: 0, spread: 0, range: 16, carDmg: 0, start: 0, max: 0, pickup: 0, mag: 0, reload: 0, twoHands: false },
  { id: 'pistol', name: 'Pistol', sort: 'Sidearm', calibre: '9mm', auto: false, every: 0.17, pellets: 1, spread: 0.012, range: 700, carDmg: 14, start: 120, max: 360, pickup: 60, mag: 15, reload: 1.35, twoHands: false },
  { id: 'smg', name: 'Submachine gun', sort: 'Two-handed', calibre: '9mm', auto: true, every: 0.075, pellets: 1, spread: 0.045, range: 550, carDmg: 8, start: 150, max: 600, pickup: 120, mag: 30, reload: 1.7, twoHands: true },
  { id: 'shotgun', name: 'Pump shotgun', sort: 'Longarm', calibre: '12 gauge', auto: false, every: 0.85, pellets: 7, spread: 0.075, range: 280, carDmg: 7, start: 24, max: 120, pickup: 16, mag: 8, reload: 2.1, twoHands: true },
  { id: 'rifle', name: 'Assault rifle', sort: 'Longarm', calibre: '5.56mm', auto: true, every: 0.11, pellets: 1, spread: 0.018, range: 950, carDmg: 18, start: 120, max: 600, pickup: 90, mag: 30, reload: 1.8, twoHands: true },
];
export const GUN: Record<Gun, GunSpec> = Object.fromEntries(GUNS.map((g) => [g.id, g])) as Record<Gun, GunSpec>;

export function startAmmo(): Record<Gun, number> {
  return Object.fromEntries(GUNS.map((g) => [g.id, g.start])) as Record<Gun, number>;
}

/** The next weapon round the wheel (dir 1) or back (−1) that you can use: fists, or a gun with rounds in it. */
export function nextGun(gun: Gun, ammo: Record<Gun, number>, dir = 1): Gun {
  const i = GUNS.findIndex((g) => g.id === gun);
  for (let k = 1; k <= GUNS.length; k++) {
    const g = GUNS[(i + dir * k + GUNS.length * 2) % GUNS.length];
    if (g.id === 'fists' || ammo[g.id] > 0) return g.id;
  }
  return 'fists';
}

/* ------------------------------------------------------------------ shapes */

/** One part, seen from the side: a box from x0 to x1 and y0 to y1 (tilted by `tilt` radians about its middle), `w` wide;
 * or a round bar (`round`) along x through the middle of y0…y1. `mat`: 0 dark metal, 1 black polymer, 2 wood. */
export interface Part { x0: number; x1: number; y0: number; y1: number; w: number; tilt?: number; round?: boolean; mat?: 0 | 1 | 2; /** A part that moves: the pump slides, the magazine comes out. */ moves?: 'pump' | 'mag' }

export interface Shape { parts: Part[]; /** Where the left hand holds (two-handed guns). */ grip2?: [number, number]; /** The muzzle. */ muzzle: [number, number]; /** Where a magazine goes in (its bottom end), or shells do. */ feed?: [number, number] }

export const SHAPES: Record<Exclude<Gun, 'fists'>, Shape> = {
  pistol: {
    parts: [
      { x0: -3, x1: 16, y0: 1.2, y1: 4.4, w: 2.6 }, // slide
      { x0: -2, x1: 14, y0: -0.2, y1: 1.4, w: 2.4, mat: 1 }, // frame
      { x0: -3.4, x1: 1.6, y0: -10, y1: 0.6, w: 2.8, tilt: -0.22, mat: 1 }, // grip
      { x0: 1.2, x1: 6.4, y0: -2.6, y1: -1.9, w: 1.2, mat: 1 }, // trigger guard
      { x0: 15.6, x1: 16.6, y0: 2.2, y1: 3.4, w: 1, round: true }, // muzzle
      { x0: 13.6, x1: 14.6, y0: 4.4, y1: 5.1, w: 0.6 }, // front sight
    ],
    muzzle: [16.6, 2.8],
  },
  smg: {
    parts: [
      { x0: -8, x1: 18, y0: -0.4, y1: 4.6, w: 3.6 }, // receiver
      { x0: 18, x1: 27, y0: 1.4, y1: 3.2, w: 1.6, round: true }, // barrel
      { x0: 5, x1: 8.4, y0: -15, y1: -0.4, w: 2.4, tilt: 0.08, moves: 'mag' }, // magazine
      { x0: -3.4, x1: 1.4, y0: -9.5, y1: 0, w: 3, tilt: -0.2, mat: 1 }, // grip
      { x0: -26, x1: -8, y0: 0.6, y1: 1.6, w: 0.9 }, // stock bar
      { x0: -27, x1: -24.5, y0: -5, y1: 3.4, w: 3.4, mat: 1 }, // butt plate
      { x0: 0, x1: 12, y0: 4.6, y1: 5.6, w: 2 }, // top rail
    ],
    grip2: [6.7, -6],
    feed: [6.7, -13],
    muzzle: [27, 2.3],
  },
  shotgun: {
    parts: [
      { x0: -7, x1: 14, y0: -1, y1: 4.2, w: 3.8 }, // receiver
      { x0: 14, x1: 62, y0: 2.2, y1: 4.2, w: 2.1, round: true }, // barrel
      { x0: 10, x1: 53, y0: 0, y1: 1.9, w: 1.9, round: true }, // magazine tube
      { x0: 22, x1: 40, y0: -1.2, y1: 2.6, w: 4.4, mat: 2, moves: 'pump' }, // pump
      { x0: -3, x1: 1.6, y0: -8.5, y1: 0, w: 3, tilt: -0.3, mat: 2 }, // grip
      { x0: -38, x1: -6, y0: -5.5, y1: 3, w: 3.6, tilt: -0.07, mat: 2 }, // stock
      { x0: 1.4, x1: 6.6, y0: -2.8, y1: -2.1, w: 1.2 }, // trigger guard
    ],
    grip2: [31, 0.5],
    feed: [7, -2],
    muzzle: [62, 3.2],
  },
  rifle: {
    parts: [
      { x0: -9, x1: 22, y0: -1, y1: 5, w: 3.6 }, // receiver
      { x0: 22, x1: 43, y0: 0.2, y1: 4.8, w: 4, mat: 1 }, // handguard
      { x0: 43, x1: 57, y0: 2, y1: 3.4, w: 1.4, round: true }, // barrel
      { x0: 55, x1: 59, y0: 1.7, y1: 3.7, w: 2, round: true }, // muzzle device
      { x0: 6, x1: 11.5, y0: -19, y1: -1, w: 2.6, tilt: 0.22, moves: 'mag' }, // curved magazine
      { x0: -3.6, x1: 1.6, y0: -9.5, y1: 0, w: 3, tilt: -0.22, mat: 1 }, // grip
      { x0: -36, x1: -9, y0: -4.5, y1: 3.4, w: 3.8, tilt: -0.05, mat: 1 }, // stock
      { x0: -2, x1: 20, y0: 5, y1: 6.2, w: 2.2 }, // top rail
      { x0: 2, x1: 8, y0: 6.2, y1: 8.8, w: 2.4 }, // sight
    ],
    grip2: [32, -0.6],
    feed: [9, -17],
    muzzle: [59, 2.7],
  },
};

/** The wheel's icon: the side view as one SVG path (white silhouette), in a box `w` × `h` px. */
export function iconPath(gun: Exclude<Gun, 'fists'>, w: number, h: number): string {
  const s = SHAPES[gun];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const corners = s.parts.map((p) => {
    const cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2, t = p.tilt ?? 0, c = Math.cos(t), n = Math.sin(t);
    const pts = [[p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]].map(([x, y]) => [cx + (x - cx) * c - (y - cy) * n, cy + (x - cx) * n + (y - cy) * c]);
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return pts;
  });
  const k = Math.min(w / (x1 - x0), h / (y1 - y0)), ox = (w - (x1 - x0) * k) / 2, oy = (h - (y1 - y0) * k) / 2;
  return corners.map((pts) => `M${pts.map(([x, y]) => `${(ox + (x - x0) * k).toFixed(1)} ${(oy + (y1 - y) * k).toFixed(1)}`).join('L')}Z`).join('');
}
