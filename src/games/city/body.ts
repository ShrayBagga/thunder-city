/**
 * What a player has besides health: breath for running, focus for aiming (the world slows down), and what's in their
 * pockets to put them right. And what the police know of them: what they wear, their face, their car, their gun. Out of
 * sight, in other clothes or another car, they're hard to pick out again.
 */
import { act, playerCar, toast, type Car, type City, type Input, type Player } from './sim';
import type { Gun } from './weapons';

/* ------------------------------------------------------------------ breath and focus (0 … 1; not set: full) */
/** Seconds of running, and to get it back; out of breath, they can't run again until this much is back. */
export const RUN = 30, REST = 12, SECOND_WIND = 0.2;
/** Focus: how slow the world goes, how long it lasts and how long it takes to come back (seconds, as you feel them). */
export const SLOW = 0.4, FOCUS = 8, REFOCUS = 45;
export const breathOf = (p: Player) => p.breath ?? 1;
export const focusOf = (p: Player) => p.focus ?? 1;

/** Once a tick: `input` as they can carry it out (out of breath: no running). */
export function stepBody(c: City, input: Input, dt: number): Input {
  const pl = c.player, onFoot = pl.car < 0 && pl.plane < 0;
  if (pl.winded && !input.sprint && breathOf(pl) >= SECOND_WIND) pl.winded = false; // (let go of the button first)
  const going = Math.hypot(input.x, input.y) > 0.15, run = !!input.sprint && onFoot && going && !pl.winded && !input.aiming && c.status === 'play';
  pl.breath = Math.max(0, Math.min(1, breathOf(pl) + (run ? -dt / RUN : dt / REST)));
  if (pl.breath <= 0) pl.winded = true;
  // Focus is for one player alone: it's everyone's world that slows down.
  const aiming = !!input.aiming && onFoot && !pl.board && !pl.swim && c.status === 'play' && c.seats.length === 1;
  if (input.focus && aiming) pl.slow = !pl.slow && focusOf(pl) > 0.06;
  if (!aiming || focusOf(pl) <= 0) pl.slow = false;
  pl.focus = Math.max(0, Math.min(1, focusOf(pl) + (pl.slow ? -dt / SLOW / FOCUS : dt / REFOCUS)));
  if (input.take && c.status === 'play' && !pl.nab) take(c, input.take);
  return pl.winded && input.sprint ? { ...input, sprint: false } : input;
}

/* ------------------------------------------------------------------ in their pockets */
export type Item = 'pills' | 'stim' | 'vest';
export interface ItemSpec { id: Item; name: string; what: string; max: number; start: number; does: string }
export const ITEMS: ItemSpec[] = [
  { id: 'pills', name: 'Painkillers', what: 'Medicine', max: 5, start: 2, does: '+50 health' },
  { id: 'stim', name: 'Adrenaline pen', what: 'Medicine', max: 3, start: 1, does: 'Full health, breath and focus' },
  { id: 'vest', name: 'Body armour', what: 'Armour', max: 2, start: 0, does: 'Full armour' },
];
export const ITEM = Object.fromEntries(ITEMS.map((i) => [i.id, i])) as Record<Item, ItemSpec>;
export type Bag = Record<Item, number>;
export const startBag = (): Bag => Object.fromEntries(ITEMS.map((i) => [i.id, i.start])) as Bag;
export const bagOf = (p: Player): Bag => (p.bag ??= startBag());
/** One more in the bag. False: no room for it. */
export function pocket(c: City, id: Item): boolean {
  const b = bagOf(c.player);
  if (b[id] >= ITEM[id].max) return false;
  b[id]++; toast(c, `+ ${ITEM[id].name}`);
  return true;
}
/** Use one. */
export function take(c: City, id: Item): boolean {
  const pl = c.player, b = bagOf(pl), no = (why: string) => { toast(c, why); return false; };
  if (b[id] <= 0) return no(`No ${ITEM[id].name.toLowerCase()} left`);
  if (id === 'vest') { if (pl.armor >= 100) return no('You’re wearing one'); pl.armor = 100; }
  else if (id === 'pills') { if (pl.health >= 100) return no('You’re not hurt'); pl.health = Math.min(100, pl.health + 50); }
  else {
    if (pl.health >= 100 && breathOf(pl) > 0.9 && focusOf(pl) > 0.9) return no('You’re not hurt');
    pl.health = 100; pl.breath = 1; pl.focus = 1; pl.winded = false;
  }
  b[id]--;
  if (pl.car < 0 && pl.plane < 0) act(c, id === 'pills' ? 'eat' : 'use', 0);
  return true;
}

/* ------------------------------------------------------------------ what the police know */
export interface Tips { face?: boolean; look?: number; car?: string; gun?: Gun }
const carKey = (k: Car) => `${k.id}${k.color}`;
/** An officer has the (swapped-in) player in sight, or someone has told them. */
export function noticed(c: City) {
  const pl = c.player, k = playerCar(c), t = (pl.tips ??= {});
  if (pl.plane >= 0) return;
  if (k) { t.car = carKey(k); return; }
  t.face = true; t.look = pl.look ?? -1;
  if (c.gun !== 'fists') t.gun = c.gun;
}
/** What they know: clothes, face, car, gun. 0: nothing, 1: not any more (changed since), 2: yes, and it still fits. */
export function knownOf(c: City): [number, number, number, number] {
  const pl = c.player, t = pl.tips, k = playerCar(c) ?? c.cars.find((q) => q.id === pl.lastCar);
  if (!t || c.stars <= 0) return [0, 0, 0, 0];
  return [t.look === undefined ? 0 : t.look === (pl.look ?? -1) ? 2 : 1, t.face ? 2 : 0, t.car === undefined ? 0 : k && t.car === carKey(k) ? 2 : 1, !t.gun ? 0 : t.gun === c.gun ? 2 : 1];
}
/** Out of sight this long, they go by what they know (s); how near they must then be to know someone who has changed (of their usual sight). */
export const LOST = 2.5, DISGUISED = 0.3;
/** How far an officer can tell the (swapped-in) player for who they are, of their usual sight. */
export function sightOf(c: City): number {
  const pl = c.player, t = pl.tips, k = playerCar(c);
  if (!t || c.seenT <= LOST) return 1;
  return (k ? t.car === carKey(k) : t.look === (pl.look ?? -1)) ? 1 : DISGUISED;
}
