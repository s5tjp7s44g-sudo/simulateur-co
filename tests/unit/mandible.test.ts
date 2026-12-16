import { describe, expect, it } from 'vitest';
import { pchip } from '../../src/anatomy/procedural/mandible';

describe('pchip (monotone profile interpolation)', () => {
  const xs = [0, 3, 9, 17.5, 25.5];
  const ys = [6.5, 7, 9.2, 4.6, 4.5];

  it('passes through the control points', () => {
    xs.forEach((x, i) => expect(pchip(xs, ys, x)).toBeCloseTo(ys[i] as number, 9));
  });

  it('does not overshoot between control points', () => {
    for (let x = 0; x <= 25.5; x += 0.05) {
      const i = xs.findIndex((v, k) => x >= v && x <= (xs[k + 1] ?? Infinity));
      const a = ys[i] as number;
      const b = ys[i + 1] as number;
      const v = pchip(xs, ys, x);
      expect(v).toBeGreaterThanOrEqual(Math.min(a, b) - 1e-9);
      expect(v).toBeLessThanOrEqual(Math.max(a, b) + 1e-9);
    }
  });

  it('holds the end values outside the range', () => {
    expect(pchip(xs, ys, -2)).toBe(6.5);
    expect(pchip(xs, ys, 30)).toBe(4.5);
  });
});
