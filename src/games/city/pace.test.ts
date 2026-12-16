import { describe, expect, it } from 'vitest';
import { Pace } from './pace';

const run = (p: Pace, secs: number, gap: number, loading = false, auto = true) => { for (let t = 0; t < secs; t += gap) p.frame(gap, loading, auto); return p; };

describe('How much the game asks of the machine', () => {
  it('a tab asleep in the background (a frame a second) keeps its detail', () => { const p = run(new Pace(1, 1), 300, 1.01); expect(p.low).toBe(false); expect(p.scale).toBe(1); });
  it('a slow machine gets simpler pictures, then smaller ones', () => { const p = run(new Pace(1, 1), 3, 0.05); expect(p.low).toBe(true); run(p, 4, 0.05); expect(p.scale).toBeLessThan(1); });
  it('slow while the city arrives is not yet a slow machine', () => { const p = run(new Pace(1, 1), 5, 0.05, true); expect(p.low).toBe(false); run(p, 4, 0.05, true); expect(p.low).toBe(true); });
  it('the detail comes back once there is room, and tries less and less often on a machine that never has it', () => {
    const p = run(new Pace(1, 1), 3, 0.05); expect(p.low).toBe(true); run(p, 14, 1 / 60); expect(p.low).toBe(false);
    let ups = 0; for (let i = 0; i < 600 * 60; i++) { const was = p.low; p.frame(p.low ? 1 / 60 : 0.05, false, true); if (was && !p.low) ups++; }
    expect(ups).toBeGreaterThan(0); expect(ups).toBeLessThan(5);
  });
  it('a smaller picture grows back too', () => { const p = run(new Pace(1.25, 2), 12, 0.05); expect(p.scale).toBeLessThan(0.9); run(p, 400, 1 / 60); expect(p.scale).toBeCloseTo(2, 1); });
  it('the light version and the player’s own choice stay as they are', () => { expect(run(new Pace(1, 1, true, true), 300, 1 / 60).low).toBe(true); expect(run(new Pace(1, 1), 10, 0.05, false, false).low).toBe(false); });
});
