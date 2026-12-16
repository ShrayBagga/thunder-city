/**
 * Every control in one table: the controller button and the keyboard key side by side, for walking, driving and
 * flying. The layout is the standard one for open-world crime games (the PlayStation layout first, with the PC keys
 * next to it), so players who know the genre already know it. The game reads its buttons and keys from here and the
 * start screen and pause menu draw their lists from here: change a binding in this file and nothing else.
 *
 * Rows with `ready: false` have their button kept for an action that isn't in the game yet; they're not read and
 * aren't shown.
 */
import { BTN } from './pad';

export type Mode = 'foot' | 'car' | 'plane' | 'any';
export type PadName = 'ps' | 'xbox';

export interface Control {
  id: string;
  mode: Mode;
  what: string;
  /** The controller button (standard Gamepad layout). None for the sticks: see `pad`. */
  btn?: number;
  /** The controller side when it isn't one button (the sticks). */
  pad?: string;
  /** Hold the button (shown as "(hold)"). */
  hold?: boolean;
  /** KeyboardEvent.key values, lower case. Mouse buttons are read where the mouse is. */
  keys?: string[];
  /** What the keyboard side is called on screen. */
  key: string;
  ready: boolean;
}

export const CONTROLS: Control[] = [
  // On foot
  { mode: 'foot', id: 'move', what: 'Move', pad: 'Left stick', key: 'W A S D (or arrows)', ready: true },
  { mode: 'foot', id: 'look', what: 'Look around', pad: 'Right stick', key: 'Mouse', ready: true },
  { mode: 'foot', id: 'sprint', what: 'Run', btn: BTN.cross, hold: true, keys: ['shift'], key: 'Shift', ready: true },
  { mode: 'foot', id: 'jump', what: 'Jump', btn: BTN.square, keys: [' '], key: 'Space', ready: true },
  { mode: 'foot', id: 'enter', what: 'Get in a car or plane', btn: BTN.triangle, keys: ['f'], key: 'F', ready: true },
  { mode: 'foot', id: 'use', what: 'Use: doors, shops, things indoors', btn: BTN.right, keys: ['e'], key: 'E', ready: true },
  { mode: 'foot', id: 'fire', what: 'Shoot (hold: automatic guns) · punch', btn: BTN.r2, key: 'Left click', ready: true },
  { mode: 'foot', id: 'aim', what: 'Aim (a controller locks on to the nearest person)', btn: BTN.l2, hold: true, key: 'Right click', ready: true },
  { mode: 'foot', id: 'melee', what: 'Reload · punch with bare hands', btn: BTN.circle, keys: ['r'], key: 'R', ready: true },
  { mode: 'foot', id: 'cover', what: 'Take cover', btn: BTN.r1, keys: ['q'], key: 'Q', ready: false },
  { mode: 'foot', id: 'wheel', what: 'Weapon wheel: point at one, let go', btn: BTN.l1, hold: true, keys: ['tab'], key: 'Tab', ready: true },
  { mode: 'foot', id: 'pick', what: 'Point at a weapon (in the wheel)', pad: 'Right stick', key: 'Mouse', ready: true },
  { mode: 'foot', id: 'tab', what: 'Weapons or items (in the wheel)', btn: BTN.r1, keys: ['r'], key: 'R', ready: true },
  { mode: 'foot', id: 'pills', what: 'Take painkillers (in the wheel)', btn: BTN.square, keys: ['q'], key: 'Q', ready: true },
  { mode: 'foot', id: 'stim', what: 'Use an adrenaline pen (in the wheel)', btn: BTN.triangle, keys: ['e'], key: 'E', ready: true },
  { mode: 'foot', id: 'focus', what: 'Focus while aiming: the world slows down', btn: BTN.r3, keys: ['c'], key: 'C', ready: true },
  { mode: 'foot', id: 'weapon', what: 'Next weapon', btn: BTN.left, key: 'Mouse wheel, or 1 – 5', ready: true },
  // (Ctrl is the usual key, but Ctrl + W closes the browser tab and a page can't stop it.)
  { mode: 'foot', id: 'sneak', what: 'Sneak', btn: BTN.l3, keys: ['x'], key: 'X', ready: false },
  { mode: 'foot', id: 'behind', what: 'Look behind', btn: BTN.r3, hold: true, keys: ['c'], key: 'C', ready: false },
  // In a car
  { mode: 'car', id: 'steer', what: 'Steer', pad: 'Left stick', key: 'A D', ready: true },
  { mode: 'car', id: 'gas', what: 'Gas', btn: BTN.r2, keys: ['w', 'arrowup'], key: 'W', ready: true },
  { mode: 'car', id: 'brake', what: 'Brake · reverse', btn: BTN.l2, keys: ['s', 'arrowdown'], key: 'S', ready: true },
  { mode: 'car', id: 'handbrake', what: 'Handbrake', btn: BTN.r1, keys: [' '], key: 'Space', ready: true },
  { mode: 'car', id: 'horn', what: 'Horn', btn: BTN.l3, keys: ['e'], key: 'E', ready: true },
  { mode: 'car', id: 'enter', what: 'Get out', btn: BTN.triangle, keys: ['f'], key: 'F', ready: true },
  { mode: 'car', id: 'look', what: 'Look around', pad: 'Right stick', key: 'Mouse', ready: true },
  { mode: 'car', id: 'behind', what: 'Look behind', btn: BTN.r3, hold: true, keys: ['c'], key: 'C', ready: false },
  { mode: 'car', id: 'driveby', what: 'Aim from the car (then R1 / left click shoots)', btn: BTN.l1, hold: true, key: 'Right click', ready: false },
  { mode: 'car', id: 'radio', what: 'Radio station', btn: BTN.left, keys: ['q'], key: 'Q', ready: false },
  { mode: 'car', id: 'lights', what: 'Headlights', btn: BTN.right, keys: ['h'], key: 'H', ready: false },
  // In a plane
  { mode: 'plane', id: 'gas', what: 'More throttle', btn: BTN.r2, keys: ['w'], key: 'W', ready: true },
  { mode: 'plane', id: 'brake', what: 'Less throttle', btn: BTN.l2, keys: ['s'], key: 'S', ready: true },
  { mode: 'plane', id: 'pitch', what: 'Nose down · up', pad: 'Left stick ↑ ↓', key: '↑ ↓', ready: true },
  { mode: 'plane', id: 'turn', what: 'Turn', pad: 'Left stick ← →', key: 'A D (or ← →)', ready: true },
  { mode: 'plane', id: 'enter', what: 'Get out (on the ground)', btn: BTN.triangle, keys: ['f'], key: 'F', ready: true },
  { mode: 'plane', id: 'look', what: 'Look around', pad: 'Right stick', key: 'Mouse', ready: true },
  // Any time
  { mode: 'any', id: 'map', what: 'Map', btn: BTN.create, keys: ['m'], key: 'M', ready: true },
  { mode: 'any', id: 'pause', what: 'Pause', btn: BTN.options, keys: ['p'], key: 'P', ready: true },
  { mode: 'any', id: 'camera', what: 'Camera view', btn: BTN.touchpad, keys: ['v'], key: 'V', ready: false },
];

const NAMES: Record<number, [ps: string, xbox: string]> = {
  [BTN.cross]: ['✕', 'A'], [BTN.circle]: ['○', 'B'], [BTN.square]: ['□', 'X'], [BTN.triangle]: ['△', 'Y'],
  [BTN.l1]: ['L1', 'LB'], [BTN.r1]: ['R1', 'RB'], [BTN.l2]: ['L2', 'LT'], [BTN.r2]: ['R2', 'RT'],
  [BTN.create]: ['Create', 'View'], [BTN.options]: ['Options', 'Menu'], [BTN.l3]: ['L3', 'LS'], [BTN.r3]: ['R3', 'RS'],
  [BTN.up]: ['D-pad ↑', 'D-pad ↑'], [BTN.down]: ['D-pad ↓', 'D-pad ↓'], [BTN.left]: ['D-pad ←', 'D-pad ←'], [BTN.right]: ['D-pad →', 'D-pad →'],
  [BTN.ps]: ['PS', 'Xbox'], [BTN.touchpad]: ['Touchpad', '—'],
};

/** What the controller side of a control is called on screen. */
export function padLabel(c: Control, kind: PadName = 'ps'): string {
  if (c.btn === undefined) return c.pad ?? '';
  return NAMES[c.btn]?.[kind === 'ps' ? 0 : 1] ?? `Button ${c.btn}`;
}

export function modeOf(inCar: boolean, inPlane: boolean): Exclude<Mode, 'any'> {
  return inPlane ? 'plane' : inCar ? 'car' : 'foot';
}

function find(id: string, mode: Mode): Control | undefined {
  return CONTROLS.find((c) => c.id === id && c.ready && (c.mode === mode || c.mode === 'any'));
}

/** One of the control's keys is in `keys` (held keys, or this frame's new presses). */
export function keyOn(keys: ReadonlySet<string>, id: string, mode: Mode): boolean {
  return !!find(id, mode)?.keys?.some((k) => keys.has(k));
}

/** Held on the controller (`b`: each button's pressed state). */
export function padOn(b: readonly boolean[], id: string, mode: Mode): boolean {
  const c = find(id, mode);
  return c?.btn !== undefined && !!b[c.btn];
}

/** Pressed on the controller this frame (down now, up last frame). */
export function padHit(b: readonly boolean[], prev: readonly boolean[], id: string, mode: Mode): boolean {
  const c = find(id, mode);
  return c?.btn !== undefined && !!b[c.btn] && !prev[c.btn];
}

/** How far the control's trigger is pulled, 0 … 1. */
export function padValue(pad: Gamepad, id: string, mode: Mode): number {
  const c = find(id, mode);
  return c?.btn !== undefined ? pad.buttons[c.btn]?.value ?? 0 : 0;
}
