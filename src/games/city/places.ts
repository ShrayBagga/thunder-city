/**
 * The other places you can walk into: police station, hospital, gun shop, body shop, bank, jewellery store, burger
 * place, clothes shop, nightclub. They are shops (shops.ts) with a room of their own each, laid out in placeData.ts and
 * drawn by place3d.ts. Real ones stand where the map has them; a square of the map without gets one of the nine
 * (shops.ts), so all nine are within reach anywhere. Every name is made up.
 */
import { LOUD } from './garages';
import { HYPER, PAINT, act, crime, toast, type Car, type City } from './sim';
import { LAYOUT, VAULT, VAULT_OPEN, AGAIN, isPlace, type PlaceKind, type Rect } from './placeData';
import { fromRoom, outside, shopOf, toRoom, type Shop } from './shops';
import { ITEM, bagOf, pocket } from './body';
import { GUN, type Gun } from './weapons';

const taken = (c: City, s: Shop, id: string) => c.t - (s.took?.[id] ?? -1e9) < AGAIN;
export const vaultOpen = (c: City, s: Shop) => s.kind === 'bank' && c.t - (s.vaultT ?? -1e9) < VAULT_OPEN;

/* ------------------------------------------------------------------ walking about */
const BODY = 0.32;
/** Room for a person here (m)? */
export function placeClear(c: City, s: Shop, u: number, v: number) {
  const L = LAYOUT[s.kind as PlaceKind];
  if (u > -0.2 || u < -L.d + BODY || Math.abs(v) > L.w / 2 - BODY) return false;
  const hit = (q: Rect) => { const a = u - Math.max(q.u0, Math.min(q.u1, u)), b = v - Math.max(q.v0, Math.min(q.v1, v)); return a * a + b * b < BODY * BODY; };
  return !L.solid.some(hit) && !(s.kind === 'bank' && !vaultOpen(c, s) && hit(VAULT));
}

/* ------------------------------------------------------------------ what the button does */
const pay = (c: City, n: number) => { if (c.money < n) { toast(c, `That's $${n}: you have $${Math.round(c.money)}`); return false; } c.money -= n; return true; };
const PRICE: Partial<Record<Gun, number>> = { pistol: 40, smg: 90, shotgun: 60, rifle: 140 };
/** A car as good as new, in another colour. */
export function fixCar(c: City, car: Car) {
  car.health = 100; car.dents = undefined; car.crushed = 0; car.pull = 0; car.lost = 0; car.burnT = undefined;
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), was = rgb(car.color), off = (h: string) => Math.hypot(...rgb(h).map((n, i) => n - was[i]));
  const all = HYPER.has(car.kind) ? LOUD : PAINT, far = all.filter((q) => off(q) > 110), other = far.length ? far : all.filter((q) => q !== car.color); // a colour you'd notice
  if (car.kind !== 'police' && car.kind !== 'taxi') car.color = other[Math.floor(c.rand() * other.length)];
}
export const FIX = 150;
/** Repairs and a respray: the police lose you, unless they're watching. */
export function respray(c: City, car: Car): boolean {
  if (!pay(c, FIX)) return false;
  fixCar(c, car);
  if (c.stars > 0 && c.seenT > 2.5) { c.stars = 0; toast(c, 'Good as new, in a new colour: the police have lost you'); }
  else toast(c, c.stars > 0 ? 'Good as new, but the police are watching' : 'Good as new, in a new colour');
  return true;
}
/** The player's car, left outside. */
function carOutside(c: City, s: Shop) {
  const k = c.cars.find((q) => q.id === c.player.lastCar && !q.burnt && !q.gone);
  return k && Math.hypot(k.x - s.x, k.y - s.y) < 700 ? k : null;
}

/** What the button does at a spot: the words, and the deed. Null: nothing here now. */
function deed(c: City, s: Shop, id: string): { text: string; go: () => void } | null {
  const pl = c.player, [what, which] = id.split(':');
  switch (what) {
    case 'desk': {
      const fine = c.stars * 150;
      return c.stars > 0 ? { text: `own up and pay the fine ($${fine})`, go: () => { if (pay(c, fine)) { c.stars = 0; toast(c, 'Fine paid: they have nothing on you now'); act(c, 'use', 0.4); } } } : null;
    }
    case 'locker': return taken(c, s, id) ? null : { text: 'raid the weapons locker', go: () => {
      (s.took ??= {})[id] = c.t; pl.armor = 100; act(c, 'grab', 0.6);
      for (const g of ['pistol', 'smg', 'shotgun', 'rifle'] as const) c.ammo[g] = Math.min(GUN[g].max, c.ammo[g] + GUN[g].pickup);
      crime(c, 3, 'You robbed the police!'); c.lkp = outside(s); c.seenT = 0;
    } };
    case 'heal': return pl.health < 100 ? { text: 'get patched up ($40)', go: () => { if (pay(c, 40)) { pl.health = 100; toast(c, '+ Full health'); act(c, 'use', 0.5); } } }
      : bagOf(pl).stim < ITEM.stim.max ? { text: 'buy an adrenaline pen ($60)', go: () => { if (pay(c, 60)) { pocket(c, 'stim'); act(c, 'grab', 0.4); } } } : null;
    case 'kit': return taken(c, s, id) ? null : pl.health >= 100 ? (bagOf(pl).pills < ITEM.pills.max ? { text: 'pocket some painkillers', go: () => { (s.took ??= {})[id] = c.t; pocket(c, 'pills'); act(c, 'grab', 0.5); } } : null) : { text: 'help yourself to a first-aid kit', go: () => { (s.took ??= {})[id] = c.t; pl.health = Math.min(100, pl.health + 50); toast(c, '+ Health'); act(c, 'grab', 0.5); } };
    case 'buy': {
      const g = GUN[which as Gun], p = PRICE[g.id]!;
      return c.ammo[g.id] >= g.max ? { text: `${g.name}: you can't carry more rounds`, go: () => {} } : { text: `${g.name}: ${g.pickup} rounds ($${p})`, go: () => {
        if (!pay(c, p)) return;
        c.ammo[g.id] = Math.min(g.max, c.ammo[g.id] + g.pickup); toast(c, `+ ${g.pickup} rounds for the ${g.name.toLowerCase()}`); act(c, 'grab', 0.4);
      } };
    }
    case 'vest': return pl.armor >= 100 ? (bagOf(pl).vest < ITEM.vest.max ? { text: 'buy a spare vest ($200)', go: () => { if (pay(c, 200)) { pocket(c, 'vest'); act(c, 'grab', 0.5); } } } : null) : { text: 'buy body armour ($200)', go: () => { if (pay(c, 200)) { pl.armor = 100; toast(c, '+ Body armour'); act(c, 'grab', 0.5); } } };
    case 'fix': {
      const k = carOutside(c, s);
      return k ? { text: `repair and respray your car ($${FIX})`, go: () => { if (respray(c, k)) act(c, 'use', 0.5); } } : { text: 'nothing to fix: bring a car', go: () => toast(c, 'Park outside and come in, or drive into the bay') };
    }
    case 'cash': return vaultOpen(c, s) && !taken(c, s, id) ? { text: 'grab the cash', go: () => {
      (s.took ??= {})[id] = c.t; const n = 600 + Math.round(c.rand() * 16) * 50; c.money += n; toast(c, `+$${n.toLocaleString('en-US')}`); act(c, 'grab', 0.7);
    } } : null;
    case 'case': return taken(c, s, id) ? null : { text: 'smash the case', go: () => {
      const first = !Object.values(s.took ?? {}).some((t) => c.t - t < 60);
      (s.took ??= {})[id] = c.t; s.smashT = c.t; const n = 250 + Math.round(c.rand() * 14) * 25; c.money += n; toast(c, `+$${n} of jewellery`); act(c, 'cross', 0.55);
      if (first) { crime(c, 2, 'The jewellery store alarm is ringing'); c.lkp = outside(s); c.seenT = 0; }
    } };
    case 'burger': return { text: 'a burger ($12)', go: () => { if (pay(c, 12)) { pl.health = Math.min(100, pl.health + 60); toast(c, '+ Health (that was a good burger)'); act(c, 'eat', 0.5); } } };
    case 'shake': return { text: 'a milkshake ($5)', go: () => { if (pay(c, 5)) { pl.health = Math.min(100, pl.health + 25); toast(c, '+ Health'); act(c, 'drink', 0.5); } } };
    case 'drink': return { text: 'a cold soda ($6)', go: () => { if (pay(c, 6)) { pl.health = Math.min(100, pl.health + 25); toast(c, '+ Health'); act(c, 'drink', 0.5); } } };
    case 'look': return { text: 'try on the next outfit ($50)', go: () => { if (pay(c, 50)) { pl.look = ((pl.look ?? -1) + 1) % 1000; toast(c, 'New look'); } } };
    case 'dance': return pl.dance ? { text: 'stop dancing', go: () => { pl.dance = false; } } : { text: 'dance', go: () => { pl.dance = true; pl.moving = false; } };
  }
  return null;
}
/** The spot in reach that the player faces most: what the button works. */
function spotAt(c: City, s: Shop) {
  const pl = c.player, r = toRoom(s, pl.x, pl.y), u = r.x / 10, v = r.y / 10, L = LAYOUT[s.kind as PlaceKind];
  let best: { id: string; text: string; go: () => void } | null = null, bd = Infinity;
  for (const q of L.spots) {
    const d = Math.hypot(q.u - u, q.v - v);
    if (d > q.r || d / q.r >= bd) continue;
    const w = deed(c, s, q.id);
    if (w) { best = { id: q.id, ...w }; bd = d / q.r; }
  }
  return best;
}
/** False: nothing to use here (then the button leaves). */
export function actAtPlace(c: City, s: Shop): boolean {
  if (c.heist?.shop === s.id && c.heist.phase === 'fill') return true; // (busy: the gun's on the teller)
  const q = spotAt(c, s);
  if (!q) return false;
  const p = LAYOUT[s.kind as PlaceKind].spots.find((k) => k.id === q.id)!, w = fromRoom(s, p.u * 10, p.v * 10), pl = c.player;
  if (!q.id.startsWith('dance') && Math.hypot(w.x - pl.x, w.y - pl.y) > 3) pl.a = Math.atan2(w.y - pl.y, w.x - pl.x);
  q.go();
  return true;
}
export const placeHint = (c: City, s: Shop) => spotAt(c, s)?.text ?? null;

/** Where to come round: the nearest station (after an arrest) or hospital. Null: none known near here. */
export function wakeAt(c: City, kind: 'police' | 'hospital', x: number, y: number): Shop | null {
  let best: Shop | null = null, bd = 40000;
  for (const s of c.shops) if (s.kind === kind) { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = s; } }
  return best;
}
/** …and stand there, inside. */
export function wake(c: City, s: Shop) {
  const k = LAYOUT[s.kind as PlaceKind].wake!, p = fromRoom(s, k.u * 10, k.v * 10), pl = c.player;
  pl.shop = s.id; pl.x = p.x; pl.y = p.y; pl.a = s.a + k.a; pl.z = 0; pl.vz = 0; pl.up = 0; pl.moving = false; pl.board = null;
}
export const placeOf = (c: City, id: number | undefined) => { const s = shopOf(c, id); return s && isPlace(s.kind) ? s : null; };
