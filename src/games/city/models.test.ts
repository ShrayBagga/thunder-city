import { describe, expect, it } from 'vitest';
import { buildCar, buildHuman } from './models';
import { MODELS, type CarKind } from './sim';

describe('detailed models', () => {
  it('people are built from ~100 shapes', () => {
    const h = buildHuman();
    console.log('person shapes', h.shapes);
    expect(h.shapes).toBeGreaterThanOrEqual(100);
  });
  it('every car is built from ~75 shapes', () => {
    for (const k of Object.keys(MODELS) as CarKind[]) {
      const c = buildCar(k);
      console.log(k, 'shapes', c.shapes);
      expect(c.shapes).toBeGreaterThanOrEqual(75);
    }
  });
});
