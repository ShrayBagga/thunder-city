/** The weapon wheel: what's on it and where. Eight cards round a ring, the first at the top, clockwise; two pages of them. */
import type { Item } from './body';
import type { Gun } from './weapons';

/** Each card's middle from the ring's, px of a picture 1920 × 1072. */
export const RING: readonly [number, number][] = [[0, -276], [234, -164], [295, 0], [234, 164], [0, 276], [-234, 164], [-295, 0], [-234, -164]];
export const GUN_CARDS: readonly (Gun | null)[] = ['pistol', 'smg', 'fists', null, 'rifle', null, 'shotgun', null];
export const ITEM_CARDS: readonly (Item | null)[] = ['pills', null, 'stim', null, 'vest', null, null, null];
export type Tab = 0 | 1;
export const cardsOf = (tab: Tab): readonly (Gun | Item | null)[] => (tab ? ITEM_CARDS : GUN_CARDS);

/** Which card a direction points at (screen: x right, y down): the nearest one with something on it. */
export function cardAt(tab: Tab, x: number, y: number): number {
  const a = Math.atan2(y, x), cards = cardsOf(tab); let best = 0, bd = Infinity;
  RING.forEach(([rx, ry], k) => {
    if (!cards[k]) return;
    const d = Math.abs(Math.atan2(Math.sin(Math.atan2(ry, rx) - a), Math.cos(Math.atan2(ry, rx) - a)));
    if (d < bd) { bd = d; best = k; }
  });
  return best;
}
