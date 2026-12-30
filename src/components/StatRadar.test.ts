import { describe, expect, it } from 'vitest';
import { radarPoint, statScale } from './StatRadar';
import type { StatValues } from '../types';

const stats = (v: number): StatValues => ({ int: v, str: v, vit: v, cre: v, soc: v, dis: v });

describe('StatRadar geometry', () => {
  it('shares the stat bars’ scale: at least 20, then the next ten above the top stat', () => {
    expect(statScale(stats(10))).toBe(20);
    expect(statScale({ ...stats(10), int: 21 })).toBe(30);
    expect(statScale({ ...stats(10), dis: 30 })).toBe(30);
  });

  it('puts the first stat straight up and goes round clockwise', () => {
    const top = radarPoint(0, 1);
    expect(top.x).toBeCloseTo(160);
    expect(top.y).toBeCloseTo(160 - 96);
    const second = radarPoint(1, 1);
    expect(second.x).toBeGreaterThan(160);
    expect(second.y).toBeLessThan(160);
    const opposite = radarPoint(3, 1);
    expect(opposite.x).toBeCloseTo(160);
    expect(opposite.y).toBeCloseTo(160 + 96);
  });

  it('draws nothing past the centre for a zero stat', () => {
    expect(radarPoint(2, 0)).toMatchObject({ x: 160, y: 160 });
  });
});
