/**
 * The other places you can walk into (places.ts): their names, signs and colours, and the plan of each one's room.
 *
 * A room's frame, in metres: the middle of the doors at 0, 0; u runs out of the doors (the room is at u < 0), v to the
 * right as you walk out.
 */
export type PlaceKind = 'police' | 'hospital' | 'guns' | 'body' | 'bank' | 'jewel' | 'food' | 'clothes' | 'club';
/** In this order round the map's squares: any three by three of them have all nine. */
export const PLACES: PlaceKind[] = ['police', 'food', 'guns', 'bank', 'hospital', 'body', 'jewel', 'clothes', 'club'];
export const isPlace = (k: string): k is PlaceKind => (PLACES as string[]).includes(k);

/** Its name, what its sign says, its colours (sign, the sign's line, letters), and its mark and colour on the map. */
export interface Brand { name: string; word: string; sub: string; c0: string; c1: string; line: string; ink: string; mark: string; color: string }
export const BRAND: Record<PlaceKind, Brand> = {
  police: { name: 'the police station', word: 'POLICE', sub: 'THUNDER CITY', c0: '#0a1d3f', c1: '#16386f', line: '#e8c55a', ink: '#ffffff', mark: 'P', color: '#5b8cff' },
  hospital: { name: 'Thunder General Hospital', word: 'HOSPITAL', sub: 'EMERGENCY', c0: '#0a5a78', c1: '#1183a6', line: '#ff5a5f', ink: '#ffffff', mark: '+', color: '#ff6b6b' },
  guns: { name: 'Thunder Arms', word: 'THUNDER ARMS', sub: 'GUNS · ROUNDS', c0: '#191c15', c1: '#2d3325', line: '#d0a23c', ink: '#f3ead2', mark: 'G', color: '#d8b04a' },
  body: { name: 'Thunder Body & Paint', word: 'BODY & PAINT', sub: 'REPAIRS', c0: '#17191d', c1: '#2b2f36', line: '#ff8a1e', ink: '#ffffff', mark: 'R', color: '#ff8a3c' },
  bank: { name: 'Thunder Bank', word: 'THUNDER BANK', sub: '', c0: '#0a3326', c1: '#12513c', line: '#d9b65c', ink: '#f6efd9', mark: 'B', color: '#5fd39a' },
  jewel: { name: 'Thunder Jewels', word: 'THUNDER JEWELS', sub: '', c0: '#0f0f12', c1: '#24222a', line: '#e3c27a', ink: '#f4e6c4', mark: 'J', color: '#f0d48a' },
  food: { name: 'Thunder Burger', word: 'THUNDER BURGER', sub: '', c0: '#b51f1c', c1: '#d8352b', line: '#ffcf40', ink: '#ffffff', mark: 'F', color: '#ffb84a' },
  clothes: { name: 'Thunder Threads', word: 'THUNDER THREADS', sub: '', c0: '#f3efe7', c1: '#e6dfd2', line: '#d8487e', ink: '#1d1b1a', mark: 'C', color: '#ff8fc0' },
  club: { name: 'Club Thunder', word: 'CLUB THUNDER', sub: '', c0: '#0b0613', c1: '#1c0b33', line: '#38e8ff', ink: '#ff4fd0', mark: 'N', color: '#c77dff' },
};

/** `h`: how high it stands (its shadow; 0: none, like bars). */
export interface Rect { u0: number; u1: number; v0: number; v1: number; h: number }
/** Someone who's always there. `a`: which way they face (0: out of the doors); `sit`: how high a seat; `look`: an officer. */
export interface Crew { u: number; v: number; a: number; act?: 'dance' | 'phone' | 'talk'; sit?: number; cop?: boolean }
/** Somewhere to press the button: within `r` of here. */
export interface Spot { id: string; u: number; v: number; r: number }
export interface Layout {
  d: number; w: number; h: number;
  /** In the way between the knees and the head. */
  solid: Rect[];
  /** The first is the one behind the counter. */
  crew: Crew[];
  /** Where the bag of cash goes, and how high. */
  till?: { u: number; v: number; h: number };
  spots: Spot[];
  /** Where you come round after an arrest, or after being patched up. */
  wake?: { u: number; v: number; a: number };
}
const R = (u0: number, u1: number, v0: number, v1: number, h = 1): Rect => ({ u0, u1, v0, v1, h });
const at = (id: string, u: number, v: number, r = 1.25): Spot => ({ id, u, v, r });

/** The vault's doorway (the bank): solid until it's open. */
export const VAULT = R(-11.45, -10.95, 4.7, 6.7);
export const LAYOUT: Record<PlaceKind, Layout> = {
  police: {
    d: 13, w: 16, h: 3.3,
    solid: [R(-6.5, -5.6, -3.6, 3.6), R(-8.7, -8.4, -3.6, 3.6, 3.3), R(-5.4, -1.6, 7.25, 8, 0.5), R(-5.4, -1.6, -8, -7.25, 0.5), R(-9.15, -9.05, 3.95, 8, 0), R(-13, -9.1, 3.95, 4.05, 0), R(-13, -12.3, -7.7, -4.3, 2.2), R(-11.9, -11.1, -2.6, -1, 0.75), R(-11.9, -11.1, 0.6, 2.2, 0.75), R(-8.6, -7.9, -8, -7, 1.85)],
    crew: [{ u: -7.4, v: 0.4, a: 0, cop: true }, { u: -10.4, v: -1.8, a: Math.PI, act: 'phone', cop: true }, { u: -10.9, v: 6.9, a: -2.2 }, { u: -4.2, v: 7.5, a: -Math.PI / 2, sit: 0.46 }],
    spots: [at('desk', -5.1, 0, 1.7), at('locker', -11.9, -6, 1.3)],
    wake: { u: -7.6, v: 5.9, a: 0 },
  },
  hospital: {
    d: 15, w: 16, h: 3,
    solid: [R(-6.6, -5.3, 2.4, 6.8), R(-6.2, -1.3, -7.9, -7.1, 0.5), R(-4.6, -1.3, 7.1, 7.9, 0.5), ...[-6, -2.2, 1.6, 5.4].map((v) => R(-14.9, -12.5, v - 0.55, v + 0.55, 0.6)), ...[-4.1, -0.3, 3.5].map((v) => R(-14.9, -11.9, v - 0.06, v + 0.06, 2.3))],
    crew: [{ u: -7.3, v: 4.6, a: 0 }, { u: -12, v: 1, a: 2.6, act: 'talk' }, { u: -13.5, v: -5.4, a: Math.PI / 2, sit: 0.62 }, { u: -2.4, v: -7.5, a: Math.PI / 2, sit: 0.45 }, { u: -4.8, v: -7.5, a: Math.PI / 2, sit: 0.45 }],
    spots: [at('heal', -4.8, 4.6, 1.8), at('kit', -11.6, 6.9, 1.2)],
    wake: { u: -11.7, v: -2.2, a: 0 },
  },
  guns: {
    d: 11, w: 13, h: 3.1,
    solid: [R(-8.4, -7.6, -4.6, 4.6), R(-6.6, -2.4, 5.9, 6.5), R(-6.6, -2.4, -6.5, -5.9), R(-1.7, -0.9, 4.2, 5, 0.5), R(-4.9, -3.1, -0.8, 0.8)],
    crew: [{ u: -9.3, v: 0, a: 0 }],
    spots: [at('buy:pistol', -7, -2.8, 1.6), at('buy:smg', -7, 2.8, 1.6), at('buy:shotgun', -4.5, 5.3, 1.7), at('buy:rifle', -4.5, -5.3, 1.7), at('vest', -1.6, 3.6, 1.1)],
  },
  body: {
    d: 14, w: 14, h: 4.6,
    solid: [R(-4.4, -3.5, 2.8, 6.4), R(-9.9, -9.5, -4.35, -3.85, 3.3), R(-9.9, -9.5, -0.35, 0.15, 3.3), R(-13.9, -13, -6.6, 1.5), R(-12.4, -7, -7, -6.2, 0.9), R(-13.6, -10.4, 4.9, 6.9, 1.6), R(-12.2, -7.2, -3.1, -1.1, 0)],
    crew: [{ u: -5.1, v: 4.6, a: 0 }, { u: -6.5, v: -2.1, a: Math.PI, act: 'talk' }],
    spots: [at('fix', -2.9, 4.6, 1.7)],
  },
  bank: {
    d: 16, w: 16, h: 4.3,
    solid: [R(-9.3, -8.4, -8, 2.5), R(-5.3, -4.7, -4.8, -4.2, 4.3), R(-5.3, -4.7, 4.2, 4.8, 4.3), R(-11.45, -10.95, 3.4, 4.7, 4.3), R(-11.45, -10.95, 6.7, 8, 4.3), R(-16, -11, 3.4, 3.65, 4.3), R(-16, -15.1, 3.65, 8), R(-3.4, -1.8, -7.2, -6.2), R(-13.4, -12.6, 7.1, 8), R(-7, -6.9, -5.2, -1.2, 0)],
    crew: [{ u: -10.1, v: -2.6, a: 0 }, { u: -10.1, v: -5.4, a: 0 }, { u: -10.1, v: 0.6, a: 0 }, { u: -7.5, v: -5.2, a: Math.PI }, { u: -3.6, v: 2.2, a: 0.5, act: 'phone' }],
    till: { u: -8.8, v: -2.6, h: 1.12 },
    spots: [at('cash:0', -14.6, 4.4, 0.75), at('cash:1', -14.6, 5.5, 0.6), at('cash:2', -14.6, 6.6, 0.75), at('cash:3', -13, 6.6, 0.8)],
  },
  jewel: {
    d: 10, w: 12, h: 3.1,
    solid: [R(-5.5, -4.5, -3.5, -1.1), R(-5.5, -4.5, 1.1, 3.5), R(-7.9, -2.2, 5.1, 6), R(-7.9, -2.2, -6, -5.1), R(-8.5, -7.7, -2.6, 2.6)],
    crew: [{ u: -9.1, v: 0, a: 0 }, { u: -3.3, v: -2.6, a: Math.PI }],
    till: { u: -8.1, v: 0, h: 1.02 },
    spots: [at('case:0', -5, -2.3, 1.3), at('case:1', -5, 2.3, 1.3), at('case:2', -6.5, 5.4, 1.35), at('case:3', -3.6, 5.4, 1.35), at('case:4', -6.5, -5.4, 1.35), at('case:5', -3.6, -5.4, 1.35)],
  },
  food: {
    d: 12, w: 15, h: 3.1,
    solid: [R(-8.4, -7.6, -5.2, 5.2), ...[-2, -4.5, -7].flatMap((u) => [R(u - 1.15, u + 1.15, 5.6, 7.5), R(u - 1.15, u + 1.15, -7.5, -5.6)]).filter((q) => q.u0 > -8.6), R(-4.6, -3.4, -0.6, 0.6)],
    crew: [{ u: -9.2, v: -1.6, a: 0 }, { u: -10.4, v: 2.2, a: Math.PI }, { u: -2.75, v: 6.5, a: 0, sit: 0.46 }, { u: -1.25, v: 6.6, a: Math.PI, sit: 0.46 }, { u: -5.25, v: -6.5, a: 0, sit: 0.46 }],
    till: { u: -8, v: -1.6, h: 1.04 },
    spots: [at('burger', -7, -1.6, 1.7), at('shake', -7, 2.4, 1.7)],
  },
  clothes: {
    d: 12, w: 14, h: 3.2,
    solid: [R(-5.2, -2.8, -3.5, -2.6, 1.5), R(-5.2, -2.8, 2.6, 3.5, 1.5), R(-8.7, -6.4, -3.5, -2.6, 1.5), R(-8.7, -6.4, 2.6, 3.5, 1.5), R(-10.6, -9.8, -6.2, -2.8), R(-5.6, -4, -0.6, 0.6), R(-1.4, -0.8, 3.6, 4.2, 1.8), R(-1.4, -0.8, -4.2, -3.6, 1.8), R(-12, -11.4, 1, 4, 2.4)],
    crew: [{ u: -11.3, v: -4.5, a: 0 }, { u: -4.2, v: -1.9, a: -Math.PI / 2 }],
    till: { u: -10.2, v: -4.5, h: 1.02 },
    spots: [at('look', -8.6, 5.9, 1.6)],
  },
  club: {
    d: 18, w: 18, h: 4.8,
    solid: [R(-16.6, -15.4, -1.9, 1.9), R(-12.4, -4.2, 6.6, 7.4), R(-16.8, -15, 3.4, 5, 3), R(-16.8, -15, -5, -3.4, 3), R(-13, -3, -9, -7.9, 0.6)],
    crew: [{ u: -8, v: 8.1, a: -Math.PI / 2 }, { u: -17, v: 0, a: 0, act: 'dance' }, ...[[-7.2, -2.6, 2.4], [-8.4, 2.9, -2], [-11.6, -2.9, 0.6], [-12.2, 1.4, 0], [-10.2, 3.3, -1.3], [-7, 1.6, 2.9], [-10.4, -1.1, 1.9]].map(([u, v, a]) => ({ u, v, a, act: 'dance' as const })), { u: -7, v: -8.2, a: Math.PI / 2, sit: 0.44 }, { u: -8, v: -8.2, a: Math.PI / 2, sit: 0.44 }],
    spots: [at('drink', -8, 6, 1.6), at('dance', -9.2, 0, 3.4)],
  },
};

/** What its till holds (dollars, from and to), and how many stars the alarm brings. None: nothing to rob at the counter. */
export const TILL: Partial<Record<PlaceKind, [number, number, number]>> = { bank: [900, 1900, 3], jewel: [300, 700, 2], food: [180, 420, 2], clothes: [160, 380, 2] };
/** Seconds the vault stays open, and until it (or a case) is worth another visit. */
export const VAULT_OPEN = 90, AGAIN = 420;
