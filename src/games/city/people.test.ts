import { describe, expect, it } from 'vitest';
import { nearestWithBody } from './people';

const crowd = (folk: number, cops: number[] = []) => Array.from({ length: folk }, (_, i) => ({ i, cop: cops.includes(i) }));

describe('who gets a realistic body', () => {
  it('is the nearest people, and bodies kept for officers are not counted for the others', () => {
    expect(nearestWithBody(crowd(60), 4, 44).map((p) => p.i)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });
  it('goes on past officers there is no body for', () => {
    const got = nearestWithBody(crowd(12, [0, 1, 2, 3, 4, 5]), 4, 44);
    expect(got.filter((p) => p.cop).length).toBe(4); expect(got.map((p) => p.i)).toEqual([0, 1, 2, 3, 6, 7, 8, 9, 10, 11]);
  });
});
