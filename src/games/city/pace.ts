/**
 * How much the game asks of the machine, from how fast its frames come: less when it struggles, and more again once it
 * has had room for a while. (Until 2026-12-13 a drop was for good, and a tab left in the background, which browsers run
 * at one frame a second, came back as a city of blurry blocks.)
 */
export interface PaceState { low: boolean; scale: number }
export class Pace {
  low: boolean; scale: number;
  private cap: number; private top: number;
  private slow = 0; private smooth = 0; private calm = 0; private need = 12; private upT = -1e9; private t = 0;
  /** `fixed`: low graphics for good (the light version, or the player's own setting). */
  constructor(scale: number, cap: number, low = false, public fixed = false) { this.scale = scale; this.cap = this.top = cap; this.low = low; }

  /** One frame, `gap` seconds after the last. `loading`: the city is still arriving, which is slow on any machine. True: something changed. */
  frame(gap: number, loading: boolean, auto: boolean): boolean {
    if (gap > 0.9) { this.slow = this.smooth = this.calm = 0; return false; } // asleep in the background, not slow
    this.t += gap;
    const dt = Math.min(0.25, gap);
    if (dt > 0.028) { this.slow += loading ? dt * 0.3 : dt; this.calm = Math.max(0, this.calm - dt * 3); } else { this.slow = Math.max(0, this.slow - dt * 0.5); this.calm += dt; }
    this.smooth = dt < 0.019 ? this.smooth + dt : 0;
    if (this.slow > 2) {
      this.slow = this.calm = 0;
      if (this.t - this.upT < 40) this.need = Math.min(400, this.need * 3); // it didn't have the room after all: wait longer before the next try
      if (!this.low && !this.fixed && auto) { this.low = true; return true; }
      if (this.scale > 0.6) { this.scale = this.cap = Math.max(0.6, this.scale - 0.15); return true; }
      return false;
    }
    if (this.smooth > 4 && this.scale < this.cap - 0.01) { this.smooth = 0; this.scale = Math.min(this.cap, this.scale + 0.15); return true; }
    if (this.calm > this.need && !loading) {
      this.calm = 0;
      if (this.low && !this.fixed && auto) { this.low = false; this.upT = this.t; return true; }
      if (this.cap < this.top - 0.01) { this.cap = Math.min(this.top, this.cap + 0.15); this.upT = this.t; } // (the next smooth stretch uses it)
    }
    return false;
  }
}
