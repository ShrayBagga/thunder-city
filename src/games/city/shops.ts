/**
 * Shops you can walk into and rob.
 *
 * Where: real convenience stores, gas stations and liquor stores from Overture Maps' places (their spots only; inside,
 * every one is our own made-up "Thunder Mart"). The door goes on the wall of the shop's building that faces the street.
 *
 * Inside: one room, public/city/v1/shops/store1.glb ("Convenience store 2" by Pasha, CC-BY-4.0, made ready by
 * scripts/shops/build_store.py). In the sim it lies behind the shop's door, turned to face out of it (room x runs out
 * of the door, room y to its right); shop3d.ts draws it far under the street, so nothing outside shows through and
 * nothing inside shows outside. While you're in, the police treat you as standing at the door.
 *
 * A robbery: point your gun at the clerk, who fills a bag while the silent alarm calls the police; take the bag off
 * the counter and get out.
 */
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { PMTiles } from 'pmtiles';
import { CITY } from './assets';
import { tileLat, tileLon, tileX, tileY, toLL, toXY, Z } from './place';
import { kerb, martFor } from './marts';
import { buildingsNear, inPoly, roadAt, type Bld, type World } from './rocklin';
import { garageHint } from './garages';
import { BRAND, LAYOUT, PLACES, TILL, VAULT_OPEN, isPlace, type Crew, type PlaceKind } from './placeData';
import { placeClear, placeHint, actAtPlace } from './places';
import { addHomes, homeClear, homeHint, homeUse, planOf, stepHome } from './homes';
import { asSeat, crime, toast, takeRound, type City, type Input } from './sim';
import { GUN } from './weapons';

/** 'home': a house you can walk into (homes.ts), with no till and nobody behind a counter. The other places: places.ts. */
export type ShopKind = 'store' | 'gas' | 'liquor' | 'home' | PlaceKind;
export interface Shop {
  id: number;
  /** The door, on the building's wall, and which way is out of it. */
  x: number; y: number; a: number;
  kind: ShopKind;
  name: string;
  /** When the till was last emptied (city time). */
  robbedT: number;
  /** Overture's id, and the building: a shop found twice is kept once. */
  key: string; bld: number;
  /** Its wall, to the left and right of the door (seen from inside), and how far out the street is (units). */
  lo: number; hi: number; street: number;
  /** When each thing in it was last taken, its vault opened, and a case in it smashed (city time). */
  took?: Record<string, number>; vaultT?: number; smashT?: number;
}

/** The robbery in progress: one at a time, and everyone shares the money and the stars. */
export interface Heist {
  shop: number;
  /** 'fill': the clerk is filling the bag; 'bag': it is on the counter. */
  phase: 'fill' | 'bag';
  t: number;
  cash: number;
  /** Seconds into the hold-up that the silent alarm goes off (then -1). */
  alarmT: number;
}

/** The room in its own frame (game units): the middle of the glass doors at 0, 0; x out of the doors. */
/** Shops on the map, the minimap and the street (pink: green is deliveries). */
export const SHOP_COLOR = '#ff7ab6';

export const ROOM = {
  model: `${CITY}shops/store1.glb`, walk: `${CITY}shops/store1.json`,
  /** Just inside the doors, facing in. */
  enter: { x: -13, y: -2 },
  /** Walk this close to the shop front to go out (through the doors). */
  leave: -12,
  /** Behind the till nearest the middle of the counter, facing the customers. */
  clerk: { x: -40.7, y: 41, a: -Math.PI / 2 },
  /** Where the clerk puts the bag of cash, on the counter. */
  till: { x: -40.7, y: 30, h: 9.6 },
  /** Inside the walls. */
  /** The middle of the shop floor (where its light is captured from). */
  mid: { x: -57, y: 8 },
  box: { x0: -112, x1: -2, y0: -52, y1: 67 },
};
/** Seconds to fill the bag; the alarm goes this far in; the till is worth robbing again this long after. */
export const FILL = 7, ALARM = 3.5, REFILL = 300;
/** What a till holds (from, to), and how many stars its alarm brings. */
const TAKE: Partial<Record<ShopKind, [number, number, number]>> = { store: [180, 420, 2], gas: [220, 560, 2], liquor: [300, 700, 2], ...TILL };
const NAMES = { store: 'Thunder Mart', gas: 'Thunder Mart gas station', liquor: 'Thunder Mart Liquor', home: 'the house', ...Object.fromEntries(PLACES.map((k) => [k, BRAND[k].name])) } as Record<ShopKind, string>;
/** A real shop (not a house). */
export const isShop = (s: Shop) => s.kind !== 'home';
export const isMart = (s: Shop) => s.kind !== 'home' && !isPlace(s.kind);
/** Its sign on the map and the minimap. */
export const markOf = (s: Shop) => (isPlace(s.kind) ? BRAND[s.kind] : { mark: '$', color: SHOP_COLOR });
/** Who works there (the first behind the till), where they stand in the room (m). */
const CLERK: Crew[] = [{ u: ROOM.clerk.x / 10, v: ROOM.clerk.y / 10, a: ROOM.clerk.a }];
const crewOf = (s: Shop) => (isPlace(s.kind) ? LAYOUT[s.kind].crew : CLERK);
/** Where the bag of cash goes (game units). */
export function tillOf(s: Shop) { const t = isPlace(s.kind) ? LAYOUT[s.kind].till : undefined; return t ? { x: t.u * 10, y: t.v * 10, h: t.h * 10 } : ROOM.till; }
/** How close to the door the enter button takes you in. */
const DOOR_R = 26;
/** Shops' doors stand this far apart at least (two listings for one shop). */
const APART = 120;

/* ------------------------------------------------------------------ the room's walls and shelves */
interface Walk { cell: number; x0: number; y0: number; w: number; h: number; g: Uint8Array }
let walk: Walk | null = null;
let walkLoad: Promise<void> | null = null;
/** The floor plan (which squares are walls, shelves and counters). Until it is in, only the walls. */
export function loadRoom(): Promise<void> {
  if (walk) return Promise.resolve();
  return (walkLoad ??= fetch(ROOM.walk).then((r) => r.json()).then((j: { cell: number; x0: number; y0: number; w: number; h: number; rows: string[] }) => setWalk(j))
    .catch((e) => { walkLoad = null; console.warn('Shop floor plan unavailable', e); }));
}
export function setWalk(j: { cell: number; x0: number; y0: number; w: number; h: number; rows: string[] }) {
  const g = new Uint8Array(j.w * j.h);
  j.rows.forEach((row, y) => { for (let x = 0; x < j.w; x++) g[y * j.w + x] = row.charCodeAt(x) === 49 ? 1 : 0; });
  walk = { cell: j.cell, x0: j.x0, y0: j.y0, w: j.w, h: j.h, g };
}
function blocked(u: number, v: number) {
  const b = ROOM.box;
  if (u < b.x0 || u > b.x1 || v < b.y0 || v > b.y1) return true;
  if (!walk) return false;
  const i = Math.floor((u - walk.x0) / walk.cell), j = Math.floor((v - walk.y0) / walk.cell);
  return i < 0 || j < 0 || i >= walk.w || j >= walk.h || walk.g[j * walk.w + i] === 1;
}
const BODY = 3.5;
/** Room for a person here? */
export function roomClear(u: number, v: number) {
  if (blocked(u, v)) return false;
  for (let k = 0; k < 8; k++) if (blocked(u + Math.cos((k * Math.PI) / 4) * BODY, v + Math.sin((k * Math.PI) / 4) * BODY)) return false;
  return true;
}

/* ------------------------------------------------------------------ frames */
/** A city point in the shop's room frame. */
export function toRoom(s: Shop, x: number, y: number) {
  const dx = x - s.x, dy = y - s.y, c = Math.cos(s.a), n = Math.sin(s.a);
  return { x: dx * c + dy * n, y: -dx * n + dy * c };
}
/** A room point in the city. */
export function fromRoom(s: Shop, u: number, v: number) {
  const c = Math.cos(s.a), n = Math.sin(s.a);
  return { x: s.x + u * c - v * n, y: s.y + u * n + v * c };
}
/** The street just outside the door. */
export function outside(s: Shop) { return { x: s.x + Math.cos(s.a) * 14, y: s.y + Math.sin(s.a) * 14 }; }
export function shopOf(c: City, id: number | undefined): Shop | null {
  return id === undefined ? null : c.shops.find((s) => s.id === id) ?? null;
}

/* ------------------------------------------------------------------ in and out */
/** The shop door the (swapped-in) player stands at, on foot, if any. */
export function doorNear(c: City): Shop | null {
  const pl = c.player;
  if (pl.car >= 0 || pl.plane >= 0 || pl.shop !== undefined || pl.swim || c.status !== 'play') return null;
  let best: Shop | null = null, bd = DOOR_R;
  for (const s of c.shops) {
    const d = Math.hypot(s.x - pl.x, s.y - pl.y);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
export function goIn(c: City, s: Shop) {
  const pl = c.player, home = s.kind === 'home' ? planOf(c, s) : null;
  // just inside, and a few steps in where the floor is free, so there's room to look over your shoulder
  const place = isPlace(s.kind), [u0, v0] = home ? [(home.door.u - 0.6) * 10, home.door.v * 10] : place ? [-13, 0] : [ROOM.enter.x, ROOM.enter.y];
  const free = (u: number) => (home ? homeClear(home, 0, u / 10, v0 / 10) : place ? placeClear(c, s, u / 10, v0 / 10) : roomClear(u, v0));
  let u = u0; while (u > u0 - 12 && free(u - 4)) u -= 1;
  const p = fromRoom(s, u, v0);
  pl.shop = s.id; pl.x = p.x; pl.y = p.y; pl.a = s.a + Math.PI; pl.z = 0; pl.vz = 0; pl.up = 0; pl.moving = false; pl.board = null;
  if (isMart(s)) void loadRoom();
}
export function goOut(c: City) {
  const pl = c.player, s = shopOf(c, pl.shop);
  pl.shop = undefined; pl.up = 0; pl.sit = undefined; pl.dance = false;
  if (!s) return;
  const o = outside(s);
  pl.x = o.x; pl.y = o.y; pl.a = s.a; pl.moving = false;
}
/** The enter button, on foot: in at a shop door, out near the doors inside. True when it did something. */
export function shopDoor(c: City): boolean {
  const pl = c.player;
  if (pl.shop !== undefined) { // a house: use what's in front of you; otherwise (and in shops) back out of the front door
    const s = shopOf(c, pl.shop);
    if (s?.kind === 'home' && homeUse(c, s)) return true;
    if (s && isPlace(s.kind) && actAtPlace(c, s)) return true;
    goOut(c); return true;
  }
  const s = doorNear(c);
  if (s) { goIn(c, s); return true; }
  return false;
}

/** Walking about inside (the swapped-in player). */
export function stepInside(c: City, input: Input, dt: number) {
  const pl = c.player, s = shopOf(c, pl.shop);
  if (!s) { pl.shop = undefined; return; }
  if (s.kind === 'home') { stepHome(c, s, input, dt); return; }
  const len = Math.hypot(input.x, input.y), place = isPlace(s.kind), clear = (u: number, v: number) => (place ? placeClear(c, s, u / 10, v / 10) : roomClear(u, v));
  if (len > 0.15 && c.status === 'play') {
    pl.dance = false;
    const sp = pl.aiming ? 26 : input.sprint ? 70 : 40, k = Math.min(1, len);
    const mx = (input.x / len) * k * sp * dt, my = (input.y / len) * k * sp * dt;
    const r = toRoom(s, pl.x, pl.y), cs = Math.cos(s.a), sn = Math.sin(s.a);
    const du = mx * cs + my * sn, dv = -mx * sn + my * cs;
    let u = r.x, v = r.y;
    if (!clear(u, v) || clear(u + du, v + dv)) { u += du; v += dv; } // (stuck in a shelf: walk out of it)
    else if (clear(u + du, v)) u += du;
    else if (clear(u, v + dv)) v += dv;
    const p = fromRoom(s, u, v);
    pl.x = p.x; pl.y = p.y;
    if (!input.fire && !pl.aiming) pl.a = Math.atan2(input.y, input.x);
    pl.anim += sp * k * dt * 0.16;
    pl.moving = true;
    if (place) { if (du > 0 && u > -5.5 && Math.abs(v) < 13) goOut(c); return; } // through the doors
    // walked up to the shop front (all glass, doors in the middle), or into a corner right by it: out you go
    if (du > 0 && (u > ROOM.leave || (u > ROOM.leave - 6 && u - r.x < du * 0.3))) goOut(c);
  } else pl.moving = false;
}

/** The clerk of a shop, if there is one now. */
export function clerkOf(c: City, s: Shop) { return c.peds.find((p) => p.clerk === s.id && !p.crew) ?? null; }

/**
 * A gun on the clerk (aimed, or the trigger pulled with it on them): with a full till, a hold-up; while the bag is being
 * filled, the gun stays on them (and a pulled trigger hurries them up). False when the gun isn't on the clerk.
 */
export function holdUp(c: City, aim: number, trigger: boolean): boolean {
  const pl = c.player, s = shopOf(c, pl.shop);
  if (!s || !TAKE[s.kind]) return false;
  const k = clerkOf(c, s), h = c.heist;
  if (!k || k.state === 'down') return false;
  const dx = k.x - pl.x, dy = k.y - pl.y, d = Math.hypot(dx, dy);
  if (d >= 90 || Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - aim), Math.cos(Math.atan2(dy, dx) - aim))) >= 0.55) return false;
  if (h && h.shop === s.id && h.phase === 'fill') { // "hurry up"
    c.aimT = 1.5; c.fireT = 0.4;
    if (trigger) h.t = Math.min(FILL - 0.2, h.t + 0.5);
    return true;
  }
  if (h) return false;
  c.aimT = 1.5; c.fireT = 0.5;
  if (c.t - s.robbedT < REFILL) { if (trigger) toast(c, 'The till was emptied not long ago: nothing worth taking'); return true; }
  const [lo, hi] = TAKE[s.kind]!;
  c.heist = { shop: s.id, phase: 'fill', t: 0, cash: Math.round((lo + (hi - lo) * c.rand()) / 5) * 5, alarmT: ALARM };
  k.act = 'hands'; k.a = Math.atan2(-dy, -dx);
  toast(c, s.kind === 'bank' ? 'Hold-up! Keep the gun on the teller: the vault is opening' : 'Hold-up! Keep the gun on the clerk');
  return true;
}

/** The trigger, inside (the swapped-in player): a hold-up when the gun is on the clerk, otherwise a shot across the room. */
export function fireInside(c: City, aim: number) {
  const pl = c.player, s = shopOf(c, pl.shop);
  if (!s) return;
  pl.a = aim;
  if (holdUp(c, aim, true)) return;
  if (c.ammo[c.gun] <= 0) { c.fireT = 0.6; toast(c, 'Out of rounds — find a yellow ammo box'); return; }
  c.fireT = GUN[c.gun].every; c.aimT = 1.2; takeRound(c);
  c.shots.push({ x1: pl.x, y1: pl.y, x2: pl.x, y2: pl.y, t: c.t, cop: false, gun: c.gun }); // heard, not drawn (the street is above)
  let k: City['peds'][number] | null = null, near = 400;
  for (const p of c.peds) {
    if (p.clerk !== s.id || p.state === 'down') continue;
    const dx = p.x - pl.x, dy = p.y - pl.y, along = dx * Math.cos(aim) + dy * Math.sin(aim), off = Math.abs(-dx * Math.sin(aim) + dy * Math.cos(aim));
    if (along > 0 && along < near && off < 6) { near = along; k = p; }
  }
  s.smashT = c.t; // (everyone ducks)
  if (k) {
    k.state = 'down'; k.t = 1e9; k.sit = undefined; k.vx = Math.cos(aim) * 40; k.vy = Math.sin(aim) * 40;
    crime(c, 2, k.crew ? 'Shot someone' : 'Shot a shop clerk');
  } else if (isPlace(s.kind)) crime(c, 1, 'Shots fired');
  if (isPlace(s.kind)) { c.lkp = outside(s); c.seenT = 0; }
}

/** Once a tick: clerks behind the counters people are at, the robbery's clock, and the police knowing where you are. */
export function stepShops(c: City, dt: number) {
  const used = new Set<number>();
  for (const q of c.seats) if (q.player.shop !== undefined) used.add(q.player.shop);
  if (c.heist) used.add(c.heist.shop);
  for (const id of used) {
    const s = shopOf(c, id);
    if (!s || s.kind === 'home') continue;
    const crew = crewOf(s), panic = c.t - (s.smashT ?? -1e9) < 25 || (c.heist?.shop === id && c.heist.t > 0.6);
    if (!c.peds.some((p) => p.clerk === id)) crew.forEach((k, i) => {
      const at = fromRoom(s, k.u * 10, k.v * 10);
      c.peds.push({ id: c.nextId++, x: at.x, y: at.y, a: s.a + k.a, e: 0, dir: 1, s: 0, side: 1, speed: 0, state: 'idle', t: 1e9, vx: 0, vy: 0, anim: 0, act: k.act ?? 'none', clerk: id, crew: i || undefined, sit: k.sit });
    });
    else for (const p of c.peds) if (p.clerk === id && p.state !== 'down' && (p.crew || c.heist?.shop !== id)) p.act = panic && !crew[p.crew ?? 0]?.cop ? (p.crew ? 'cower' : 'hands') : crew[p.crew ?? 0]?.act ?? 'none';
  }
  for (const p of c.peds) if (p.clerk !== undefined && !used.has(p.clerk)) p.gone = true;

  const h = c.heist;
  if (!h) return;
  const s = shopOf(c, h.shop);
  if (!s) { c.heist = null; return; }
  const k = clerkOf(c, s), inside = c.seats.filter((q) => q.player.shop === s.id).map((q) => q.player);
  h.t += dt;
  if (h.alarmT >= 0 && h.t > h.alarmT) {
    h.alarmT = -1;
    crime(c, TAKE[s.kind]?.[2] ?? 2, s.kind === 'bank' ? 'Bank robbery: the silent alarm went off' : 'Store robbery: the silent alarm went off');
    c.lkp = outside(s); c.seenT = 0;
  }
  if (!inside.length) { // walked out
    if (h.phase === 'bag' || h.t > 1) toast(c, 'You left the cash behind');
    s.robbedT = c.t; c.heist = null;
    if (k && k.state !== 'down') k.act = 'none';
    return;
  }
  if (k && k.state !== 'down') c.seats.forEach((q, i) => { // standing still in a hold-up: the gun stays on the clerk
    if (q.player.shop === s.id) asSeat(c, i, () => {
      if (c.player.moving) return;
      c.player.a = Math.atan2(k.y - c.player.y, k.x - c.player.x); c.aimT = Math.max(c.aimT, 0.3);
    });
  });
  if (h.phase === 'fill') {
    if (!k || k.state === 'down') { // what was already in the bag drops on the counter
      h.cash = Math.round((h.cash * Math.min(1, h.t / FILL)) / 5) * 5; h.phase = 'bag';
      if (h.cash <= 0) { c.heist = null; s.robbedT = c.t; return; }
    } else {
      k.act = h.t < 1.3 ? 'hands' : h.t < FILL - 0.6 ? 'fill' : 'hands';
      if (h.t >= FILL) { h.phase = 'bag'; toast(c, 'The bag is on the counter: grab it'); if (s.kind === 'bank') { s.vaultT = c.t; toast(c, `The vault is open: ${VAULT_OPEN} seconds`); } }
    }
  } else {
    if (k && k.state !== 'down') k.act = 'hands';
    for (const pl of inside) {
      const r = toRoom(s, pl.x, pl.y), till = tillOf(s);
      if (Math.hypot(r.x - till.x, r.y - till.y) > (isPlace(s.kind) ? 21 : 17)) continue;
      c.money += h.cash; toast(c, `+$${h.cash}: now get out of here`); pl.move = { k: 'grab', t: c.t };
      s.robbedT = c.t; c.heist = null;
      return;
    }
  }
  // the alarm told the police where you are: they make for the door
  if (h.alarmT < 0 && c.stars > 0) { c.lkp = outside(s); c.seenT = 0; }
}

/** What to tell the (swapped-in) player about shops right now, if anything. */
export function shopHint(c: City, g: { use: string; aim: string; wheel: string }): string | null {
  const pl = c.player;
  if (pl.shop === undefined) {
    const gar = garageHint(c);
    if (gar) return `${g.use} — ${gar}`;
    const s = doorNear(c);
    return s ? `${g.use} — go into ${s.name}` : null;
  }
  const s = shopOf(c, pl.shop), h = c.heist;
  if (!s) return null;
  if (s.kind === 'home') { const h = homeHint(c, s); return h ? `${g.use} — ${h}` : `${g.use} — leave`; }
  if (h && h.shop === s.id) return h.phase === 'fill' ? `The clerk is filling the bag… ${Math.max(1, Math.ceil(FILL - h.t))}` : 'Grab the bag of cash off the counter';
  const here = isPlace(s.kind) ? placeHint(c, s) : null;
  const k = clerkOf(c, s);
  if (k && k.state !== 'down' && Math.hypot(k.x - pl.x, k.y - pl.y) < 90) {
    const rob = TAKE[s.kind] && c.t - s.robbedT >= REFILL ? (c.gun === 'fists' ? `${g.wheel} — pick a gun to rob the ${s.kind === 'bank' ? 'bank' : 'till'}` : `${g.aim} — rob the ${s.kind === 'bank' ? 'bank' : 'till'}`) : null;
    if (here) return `${g.use} — ${here}${rob ? ` · ${rob}` : ''}`;
    if (isPlace(s.kind)) return rob ? `${rob} · ${g.use} — leave` : `${g.use} — leave`;
    if (c.t - s.robbedT < REFILL) return `The till was emptied not long ago · ${g.use} — leave`;
    return `${rob} · ${g.use} — leave`;
  }
  return `${g.use} — ${here ?? 'leave'}`;
}

/* ------------------------------------------------------------------ where the shops are */
const BUCKET = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/';
let release: Promise<string> | null = null;
let places: PMTiles | null = null;
async function placesTile(x: number, y: number): Promise<ArrayBuffer | null> {
  release ??= fetch(`${BUCKET}?list-type=2&delimiter=/&prefix=tiles/`).then((r) => r.text()).then((t) => {
    const all = [...t.matchAll(/<Prefix>(tiles\/[\d.-]+\/)<\/Prefix>/g)].map((m) => m[1]).sort();
    if (!all.length) throw new Error('no map release');
    return all[all.length - 1];
  });
  const at = await release.catch((e) => { release = null; throw e; });
  places ??= new PMTiles(`${BUCKET}${at}places.pmtiles`);
  return (await places.getZxy(Z, x, y))?.data ?? null;
}

const KINDS: Record<string, ShopKind> = {
  police_station: 'police', hospital: 'hospital', emergency_department: 'hospital', emergency_room: 'hospital', gun_and_ammo_store: 'guns', auto_body_shop: 'body', bank: 'bank', bank_or_credit_union: 'bank', jewelry_store: 'jewel',
  burger_restaurant: 'food', diner: 'food', clothing_store: 'clothes', womens_clothing_store: 'clothes', mens_clothing_store: 'clothes', dance_club: 'club', nightlife_venue: 'club',
  convenience_store: 'store', gas_station: 'gas', fueling_station: 'gas', truck_gas_station: 'gas', liquor_store: 'liquor' };
export interface Found { key: string; lat: number; lon: number; kind: ShopKind; /** How sure the map is of it, 0–1. */ sure?: number }
/** The shops among one tile's places (z14 tile x, y). */
export function readPlaces(buf: ArrayBuffer, x: number, y: number): Found[] {
  const L = new VectorTile(new Pbf(new Uint8Array(buf))).layers.place;
  const out: Found[] = [];
  if (!L) return out;
  for (let i = 0; i < L.length; i++) {
    const f = L.feature(i), p = f.properties as Record<string, unknown>;
    if (p.operating_status === 'closed' || Number(p.confidence ?? 1) < 0.5) continue;
    let main = '';
    try { main = String(JSON.parse(String(p.taxonomy ?? '{}')).primary ?? ''); } catch { /* no taxonomy */ }
    const kind = KINDS[main] ?? KINDS[String(p.basic_category ?? '')];
    const g = kind && f.loadGeometry()[0]?.[0];
    if (!g) continue;
    out.push({ key: String(p.id ?? `${x}/${y}/${i}`), lon: tileLon(x + g.x / f.extent), lat: tileLat(y + g.y / f.extent), kind, sure: Number(p.confidence ?? 1) });
  }
  return out;
}

export function polyDist(p: ArrayLike<number>, x: number, y: number) {
  let best = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = p[j], ay = p[j + 1], vx = p[i] - ax, vy = p[i + 1] - ay, L2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L2));
    best = Math.min(best, Math.hypot(x - ax - vx * t, y - ay - vy * t));
  }
  return best;
}
const near: Bld[] = [];
/** The nearest point on a street to (x, y), searching out in rings (up to `far`). */
export function streetNear(w: World, x: number, y: number, far = 1500): { x: number; y: number } | null {
  for (let r = 20; r <= far; r += 20) {
    const n = Math.max(12, Math.round(r / 8));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (roadAt(w, px, py, 0, 0)) return { x: px, y: py };
    }
  }
  return null;
}
/**
 * A shop's spot → its door: on the building it is in (or the nearest, within 40 m), on the wall that faces the
 * nearest street, as close to the spot as the wall allows (kept off the corners).
 */
export function doorFor(w: World, x: number, y: number): { x: number; y: number; a: number; bld: number; lo: number; hi: number } | null {
  let bld: Bld | null = null, bd = 400;
  for (const b of buildingsNear(w, x, y, 400, near)) {
    const d = inPoly(b.pts, x, y) ? 0 : polyDist(b.pts, x, y);
    if (d < bd && !b.mart) { bd = d; bld = b; }
  }
  if (!bld) return null;
  const p = bld.pts, n = p.length / 2;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += p[i * 2] / n; cy += p[i * 2 + 1] / n; }
  const st = streetNear(w, cx, cy);
  let best: { ax: number; ay: number; vx: number; vy: number; L: number; nx: number; ny: number } | null = null, score = -Infinity;
  for (let i = 0; i < n; i++) {
    const ax = p[i * 2], ay = p[i * 2 + 1], bx = p[((i + 1) % n) * 2], by = p[((i + 1) % n) * 2 + 1];
    const vx = bx - ax, vy = by - ay, L = Math.hypot(vx, vy);
    if (L < 60) continue; // too short for the doors
    let nx = vy / L, ny = -vx / L;
    const mx = ax + vx / 2, my = ay + vy / 2;
    if (inPoly(p, mx + nx * 3, my + ny * 3)) { nx = -nx; ny = -ny; }
    const tx = st ? st.x - mx : 0, ty = st ? st.y - my : 0, td = Math.hypot(tx, ty) || 1;
    const sc = (st ? (nx * tx + ny * ty) / td : 0) + Math.min(L, 300) / 1500; // faces the street; a long frontage settles a tie
    if (sc > score) { score = sc; best = { ax, ay, vx, vy, L, nx, ny }; }
  }
  if (!best) return null;
  const t = Math.max(30 / best.L, Math.min(1 - 30 / best.L, ((x - best.ax) * best.vx + (y - best.ay) * best.vy) / (best.L * best.L)));
  const before = t * best.L, after = (1 - t) * best.L, right = best.vx * -best.ny + best.vy * best.nx > 0; // (v runs to the left of the way out)
  return { x: best.ax + best.vx * t + best.nx * 1.5, y: best.ay + best.vy * t + best.ny * 1.5, a: Math.atan2(best.ny, best.nx), bld: bld.id, lo: right ? before : after, hi: right ? after : before };
}

/** New shops onto the map (skipping ones already there: the same listing, building or doorway). */
export function addShops(c: City, found: Found[]) {
  const w = c.world, [x0, y0, x1, y1] = w.bounds;
  for (const f of found) {
    if (isPlace(f.kind)) continue; // addPlaces
    if (c.shops.some((s) => s.key === f.key)) continue;
    const at = toXY(w.frame, f.lat, f.lon);
    if (at.x < x0 || at.x > x1 || at.y < y0 || at.y > y1) continue;
    const d = doorFor(w, at.x, at.y);
    if (!d || c.shops.some((s) => s.bld === d.bld || Math.hypot(s.x - d.x, s.y - d.y) < APART)) continue;
    c.shops.push({ id: c.nextId++, ...d, kind: f.kind, name: NAMES[f.kind], robbedT: -1e9, key: f.key, street: kerb(w, d.x, d.y, d.a, 300) ?? 60 });
  }
}
/** How many of each kind a map square keeps: a town has a bank on every corner. */
const MOST: Partial<Record<PlaceKind, number>> = { food: 2, bank: 1 };
/** Doors along the same wall stand this far apart. */
const BESIDE = 110;
/** Room for a front on this wall, along from its spot if there's a shop there already. */
function slot(c: City, d: NonNullable<ReturnType<typeof doorFor>>) {
  const ux = -Math.sin(d.a), uy = Math.cos(d.a), mates = c.shops.filter((s) => Math.hypot(s.x - d.x, s.y - d.y) < 800).map((s) => ({ v: (s.x - d.x) * ux + (s.y - d.y) * uy, u: Math.hypot(s.x - d.x, s.y - d.y) })), low = -d.lo + 34, high = d.hi - 34;
  const free = (v: number) => v > low && v < high && mates.every((m) => m.u > 800 || Math.abs(m.v - v) >= BESIDE);
  for (const v of [0, ...[...mates.flatMap((m) => [m.v + BESIDE, m.v - BESIDE])].sort((a, b) => Math.abs(a) - Math.abs(b))]) if (free(v)) return { ...d, x: d.x + ux * v, y: d.y + uy * v, lo: d.lo + v, hi: d.hi - v };
  return null;
}
const area = (p: ArrayLike<number>) => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return Math.abs(a / 2); };
/** The other places of one map square: the surest of each kind (for a hospital, the biggest building). */
export function addPlaces(c: City, found: Found[]) {
  const w = c.world, [x0, y0, x1, y1] = w.bounds;
  for (const kind of PLACES) {
    let left = MOST[kind] ?? 1;
    const list = found.filter((f) => f.kind === kind).sort((a, b) => (b.sure ?? 0) - (a.sure ?? 0) || (a.key < b.key ? -1 : 1)).slice(0, 10).flatMap((f) => {
      const p = toXY(w.frame, f.lat, f.lon);
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) return [];
      const d = doorFor(w, p.x, p.y);
      return d && !w.rebuilt?.(d.x, d.y) ? [{ f, d, big: area(w.buildings[d.bld].pts) }] : [];
    });
    if (kind === 'hospital') list.sort((a, b) => b.big - a.big);
    for (const { f, d } of list) {
      if (left <= 0) break;
      if (c.shops.some((s) => s.key === f.key)) { left--; continue; }
      const q = slot(c, d);
      if (!q || c.shops.some((s) => Math.hypot(s.x - q.x, s.y - q.y) < 90)) continue;
      c.shops.push({ id: c.nextId++, ...q, kind, name: NAMES[kind], robbedT: -1e9, key: f.key, street: kerb(w, q.x, q.y, q.a, 300) ?? 60 });
      left--;
    }
  }
}
/** A mart of our own in a map square that has streets but no shop; and, if its turn's isn't there, one of the other places. */
export function fillSquare(c: City, tx: number, ty: number) {
  const w = c.world, A = toXY(w.frame, tileLat(ty), tileLon(tx)), B = toXY(w.frame, tileLat(ty + 1), tileLon(tx + 1)), [x0, y0, x1, y1] = w.known ?? w.bounds;
  const X0 = Math.min(A.x, B.x), X1 = Math.max(A.x, B.x), Y0 = Math.min(A.y, B.y), Y1 = Math.max(A.y, B.y), key = `mart:${tx}/${ty}`;
  if (X0 < x0 - 5 || X1 > x1 + 5 || Y0 < y0 - 5 || Y1 > y1 + 5) return; // only squares this piece of the map knows all of: the next piece would put it somewhere else
  const here = c.shops.filter((s) => s.x > X0 && s.x < X1 && s.y > Y0 && s.y < Y1), front = (x: number, y: number) => { const q = doorFor(w, x, y); return q && !c.shops.some((s) => s.bld === q.bld) ? { ...q, street: 0 } : null; };
  if (!here.some((s) => s.key === key || isMart(s))) {
    const d = martFor(w, tx, ty, front);
    if (d) c.shops.push({ id: c.nextId++, ...d, kind: 'store', name: NAMES.store, robbedT: -1e9, key });
  }
  const turn = PLACES[(((tx % 3) + 3) % 3) + 3 * (((ty % 3) + 3) % 3)], k2 = `place:${tx}/${ty}`;
  if (!here.some((s) => s.key === k2 || s.kind === turn)) {
    const d = martFor(w, tx, ty, front, 31);
    if (d) c.shops.push({ id: c.nextId++, ...d, kind: turn, name: NAMES[turn], robbedT: -1e9, key: k2 });
  }
}

/** Finds the shops round the player, a map tile (about 1.9 km) at a time, as they get near. */
export class ShopFinder {
  private done = new Set<string>();
  private world: World | null = null;
  private busy = false;
  update(c: City, x: number, y: number) {
    if (c.world !== this.world) { this.world = c.world; this.done.clear(); }
    addHomes(c);
    if (this.busy) return;
    const { lat, lon } = toLL(c.world.frame, x, y), tx = Math.floor(tileX(lon)), ty = Math.floor(tileY(lat));
    const todo: [number, number][] = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = `${tx + i}/${ty + j}`;
      if (!this.done.has(k)) { this.done.add(k); todo.push([tx + i, ty + j]); }
    }
    if (!todo.length) return;
    this.busy = true;
    const w = c.world;
    void Promise.all(todo.map(([tx2, ty2]) => placesTile(tx2, ty2).then((b) => (b ? readPlaces(b, tx2, ty2) : [])).catch(() => [] as Found[])))
      .then(async (lists) => {
        if (c.world !== w) return;
        addShops(c, lists.flat());
        for (const l of lists) { await new Promise((r) => setTimeout(r, 20)); if (c.world !== w) return; addPlaces(c, l); }
        for (const [tx2, ty2] of todo) { await new Promise((r) => setTimeout(r, 30)); if (c.world !== w) return; fillSquare(c, tx2, ty2); } // one at a time: it looks at a lot of ground
      })
      .finally(() => { this.busy = false; });
  }
}
