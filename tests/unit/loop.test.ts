import { describe, expect, it } from 'vitest';
import { FixedStepLoop } from '../../src/app/FixedStepLoop';

describe('FixedStepLoop', () => {
  it('runs a constant number of steps regardless of frame timing', () => {
    const a: number[] = [];
    const b: number[] = [];
    const la = new FixedStepLoop(1 / 60, (_, i) => a.push(i));
    const lb = new FixedStepLoop(1 / 60, (_, i) => b.push(i));
    for (let t = 0; t <= 1.0001; t += 1 / 30) la.advance(t);
    for (let t = 0; t <= 1.0001; t += 1 / 144) lb.advance(t);
    expect(Math.abs(a.length - 60)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.length - 60)).toBeLessThanOrEqual(1);
  });
});
