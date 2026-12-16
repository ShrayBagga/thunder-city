import { describe, expect, it } from 'vitest';
import { look } from './film';

describe('the picture\'s colours', () => {
  it('is golden in daylight and only a touch at night or indoors', () => {
    expect(look(1)).toEqual({ filter: 'brightness(0.910) contrast(1.140) saturate(0.870)', layer: 0.32 });
    expect(look(0)).toEqual({ filter: 'brightness(1.000) contrast(1.060) saturate(1.100)', layer: 0.1 });
  });
  it('moves in small steps between them, and stays in range', () => {
    expect(look(0.5).layer).toBeCloseTo(0.21); expect(look(0.501)).toEqual(look(0.5));
    expect(look(7)).toEqual(look(1)); expect(look(-3)).toEqual(look(0));
  });
});
