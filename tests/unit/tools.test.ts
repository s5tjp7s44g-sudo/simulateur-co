import { describe, expect, it } from 'vitest';
import { ToolState } from '../../src/tools/ToolState';

const deg = (r: number) => (r * 180) / Math.PI;

describe('ToolState tilt', () => {
  it('is limited by the instrument, and each instrument keeps its own tilt', () => {
    const t = new ToolState(0.6);
    t.toolId = 'fissure';
    t.setTilt(1.2, 0); // ≈ 69°, allowed on the contra-angle (90°)
    expect(deg(t.tiltAngle)).toBeCloseTo(68.75, 1);
    t.toolId = 'elevator-straight';
    t.clampTilt();
    expect(t.tiltAngle).toBe(0);
    t.setTilt(1.2, 0);
    expect(deg(t.tiltAngle)).toBeCloseTo(30, 5);
    t.toolId = 'fissure';
    expect(deg(t.tiltAngle)).toBeCloseTo(68.75, 1);
    // Straight handpiece: 30° at most.
    t.handpieceId = 'straight';
    t.clampTilt();
    expect(deg(t.tiltAngle)).toBeCloseTo(30, 5);
  });
});
