/**
 * Game controllers for Thunder City: a PlayStation pad (DualSense / DualShock) or any other "standard" pad, on a computer,
 * a Chromebook or a console's own browser. Buttons follow the standard layout; the names here are PlayStation's.
 */
export const BTN = { cross: 0, circle: 1, square: 2, triangle: 3, l1: 4, r1: 5, l2: 6, r2: 7, create: 8, options: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15, ps: 16, touchpad: 17 } as const;

export type PadKind = 'ps' | 'xbox';

/** Running in a PlayStation's own web browser. */
export const onPlayStation = () => typeof navigator !== 'undefined' && /PlayStation/i.test(navigator.userAgent);

export function firstPad(): Gamepad | null {
  return allPads()[0] ?? null;
}
/** Every controller plugged in (split-screen: one per player). */
export function allPads(): Gamepad[] {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
  return [...pads].filter((p): p is Gamepad => !!p && p.connected);
}
/** The controller in slot `index` (Gamepad.index), if still plugged in. */
export function padAt(index: number): Gamepad | null {
  if (index < 0) return null;
  const p = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads()[index] : null;
  return p && p.connected ? p : null;
}

/** Sony's pads report vendor 054c; a PlayStation's own browser only ever has its own pad. */
export function padKind(p: Gamepad): PadKind {
  return /054c|dualsense|dualshock|playstation|wireless controller/i.test(p.id) || onPlayStation() ? 'ps' : 'xbox';
}

/** What to call each action's button. */
export function glyphs(kind: PadKind | null) {
  // (the same buttons as controls.ts: get in △ / F, use D-pad → / E…)
  if (kind === 'ps') return { enter: '△', use: 'D-pad →', aim: 'L2', wheel: 'L1', jump: '□', horn: 'L3', fire: 'R2', gas: 'R2', brake: 'L2', handbrake: 'R1', map: 'Create', pause: 'Options', ok: '✕', back: '○' };
  if (kind === 'xbox') return { enter: 'Y', use: 'D-pad →', aim: 'LT', wheel: 'LB', jump: 'X', horn: 'LS', fire: 'RT', gas: 'RT', brake: 'LT', handbrake: 'RB', map: 'View', pause: 'Menu', ok: 'A', back: 'B' };
  return { enter: 'F', use: 'E', aim: 'Right click', wheel: 'Tab', jump: 'Space', horn: 'E', fire: 'Click', gas: 'W', brake: 'S', handbrake: 'Space', map: 'M', pause: 'P', ok: 'Enter', back: 'Esc' };
}

type Rumbler = Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } };
/** Shake the pad: strong = the big motor (thumps), weak = the small one (buzz). Quietly nothing where it can't. */
export function rumble(strong: number, weak: number, ms: number, index?: number) {
  const p = (index === undefined ? firstPad() : padAt(index)) as Rumbler | null;
  try { void p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch(() => {}); } catch { /* optional */ }
}

export type Dir = 'up' | 'down' | 'left' | 'right';

/** Edges and a repeating direction (D-pad or left stick) for menus, from any controller. One per loop. */
export class PadReader {
  private prev: boolean[] = [];
  private held: Dir | null = null;
  private next = 0;
  private was = new Map<number, boolean[]>();
  private cur = new Map<number, boolean[]>();
  /** The controller pushed furthest this frame (its sticks steer menus). */
  pad: Gamepad | null = null;
  /** Buttons held on any controller. */
  now: boolean[] = [];
  read(t: number) {
    this.prev = this.now;
    this.was = this.cur;
    this.cur = new Map();
    const pads = allPads();
    this.now = [];
    let push = -1;
    this.pad = pads[0] ?? null;
    for (const p of pads) {
      const b = p.buttons.map((x) => x.pressed);
      this.cur.set(p.index, b);
      b.forEach((on, i) => { if (on) this.now[i] = true; });
      const a = Math.max(Math.abs(p.axes[0] ?? 0), Math.abs(p.axes[1] ?? 0)) + (b.some(Boolean) ? 1 : 0);
      if (a > push) { push = a; this.pad = p; }
    }
    const d = this.stickDir();
    if (d !== this.held) { this.held = d; this.next = t; }
    if (!d) return null;
    if (t < this.next) return null;
    const first = this.next === t || this.next === 0;
    this.next = t + (first ? 380 : 140);
    return d;
  }
  hit(i: number) { return !!this.now[i] && !this.prev[i]; }
  /** Which controller (Gamepad.index) just pressed button i, or -1. */
  hitBy(i: number) {
    for (const [idx, b] of this.cur) if (b[i] && !this.was.get(idx)?.[i]) return idx;
    return -1;
  }
  /** Any button or a stick pushed: the player is using the pad. */
  active() { return !!this.pad && (this.now.some(Boolean) || this.pad.axes.some((a) => Math.abs(a) > 0.5)); }
  private stickDir(): Dir | null {
    const p = this.pad;
    if (!p) return null;
    const b = this.now;
    if (b[BTN.up]) return 'up';
    if (b[BTN.down]) return 'down';
    if (b[BTN.left]) return 'left';
    if (b[BTN.right]) return 'right';
    const x = p.axes[0] ?? 0, y = p.axes[1] ?? 0;
    if (Math.max(Math.abs(x), Math.abs(y)) < 0.6) return null;
    return Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
  }
}

// ---- moving through a menu with the pad ----

const FOCUS = 'pad-focus';
// checkVisibility also skips what a closed <details> hides (Chrome hides it with content-visibility, which keeps offsetParent)
const shown = (e: HTMLElement) => (e.checkVisibility ? e.checkVisibility() : e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
function targets(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, a[href], summary, select, input:not([type=text]):not([type=password])')]
    .filter((e) => shown(e) && !(e as HTMLButtonElement).disabled && !e.closest('.maplibregl-ctrl'));
}
export const padFocused = (root: HTMLElement) => root.querySelector<HTMLElement>(`.${FOCUS}`);
export function padFocus(e: HTMLElement | null, root: HTMLElement) {
  root.querySelectorAll(`.${FOCUS}`).forEach((o) => o.classList.remove(FOCUS));
  if (!e) return;
  e.classList.add(FOCUS);
  e.focus({ preventScroll: true });
  e.scrollIntoView({ block: 'nearest' });
}

/** Move to the nearest control in that direction; left and right change a slider or a list in place. */
export function padMove(root: HTMLElement, d: Dir) {
  const all = targets(root);
  const cur = padFocused(root);
  if (!cur || !all.includes(cur)) { padFocus(root.querySelector<HTMLElement>('[data-pad-default]') ?? all[0] ?? null, root); return; }
  if (d === 'left' || d === 'right') {
    if (cur instanceof HTMLInputElement && cur.type === 'range') {
      if (d === 'right') cur.stepUp(); else cur.stepDown();
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (cur instanceof HTMLSelectElement) {
      cur.selectedIndex = Math.max(0, Math.min(cur.options.length - 1, cur.selectedIndex + (d === 'right' ? 1 : -1)));
      cur.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
  }
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best: HTMLElement | null = null, bestS = Infinity;
  const ahead = all.filter((e) => e !== cur).map((e) => {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const along = d === 'right' ? x - ax : d === 'left' ? ax - x : d === 'down' ? y - ay : ay - y;
    return { e, along, across: d === 'left' || d === 'right' ? Math.abs(y - ay) : Math.abs(x - ax) };
  }).filter((c) => c.along > 4);
  // up / down: the next row first (a tick box on the left is still the next thing down), then the nearest in it;
  // left / right: the nearest, keeping to the same row
  const row = Math.min(...ahead.map((c) => c.along));
  for (const c of ahead) {
    const s = d === 'up' || d === 'down' ? (c.along <= row + 14 ? c.across : Infinity) : c.along + c.across * 2.5;
    if (s < bestS) { bestS = s; best = c.e; }
  }
  // nothing further that way: up and down wrap round to the other end
  if (!best && (d === 'up' || d === 'down')) {
    for (const e of all) {
      const r = e.getBoundingClientRect(), y = r.top + r.height / 2, s = (d === 'down' ? y : -y) + Math.abs(r.left + r.width / 2 - ax) * 0.01;
      if (e !== cur && s < bestS) { bestS = s; best = e; }
    }
  }
  if (best) padFocus(best, root);
}

/** ✕ presses the control under the highlight (or the menu's main button). Returns false when nothing was there. */
export function padPress(root: HTMLElement): boolean {
  const e = padFocused(root) ?? root.querySelector<HTMLElement>('[data-pad-default]');
  if (!e || !shown(e)) return false;
  if (e instanceof HTMLSelectElement) { padMove(root, 'right'); return true; }
  e.click();
  return true;
}
