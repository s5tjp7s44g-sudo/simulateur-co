import { describe, expect, it } from 'vitest';
import { twoFingerDelta } from '../../src/input/gestures';

describe('twoFingerDelta', () => {
  it('detects a pure pan', () => {
    const d = twoFingerDelta({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 3 }, { x: 15, y: 3 });
    expect(d.panX).toBeCloseTo(5);
    expect(d.panY).toBeCloseTo(3);
    expect(d.pinch).toBeCloseTo(1);
    expect(d.twist).toBeCloseTo(0);
  });
  it('detects a pinch (spread = zoom in)', () => {
    const d = twoFingerDelta({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: -5, y: 0 }, { x: 15, y: 0 });
    expect(d.pinch).toBeCloseTo(2);
    expect(d.panX).toBeCloseTo(0);
  });
  it('detects a counter-clockwise twist as positive', () => {
    // Screen coordinates: y down. Rotating b from +x towards -y (up) is counter-clockwise.
    const d = twoFingerDelta({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }, { x: 0, y: -10 });
    expect(d.twist).toBeCloseTo(Math.PI / 2);
  });
});
