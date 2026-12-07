/**
 * Virtual thumb of the demo: it deflects the same sticks as a person's thumb (raw deflection,
 * before the dead zone), so that one step covers the error, at most at full deflection.
 */
import { describe, expect, it } from 'vitest';
import { joystickStep, stickValue } from '../../src/input/joysticks';
import { aimStick, moveStick, reached } from '../../src/demo/controller';

const dt = 1 / 60;
const deadZone = 0.15;
const R = 60;
const p = { movePxPerS: 240, tiltRadPerS: 0.5 };
const bounds = { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 };
/** What the joypad does with a raw deflection: the dead-zone mapping of the touch sticks. */
const throughPad = (raw: [number, number]) =>
  stickValue(raw[0] * R, raw[1] * R, { radiusPx: R, deadZone });

describe('virtual thumb', () => {
  it('pushes towards the target and never overshoots in one step', () => {
    for (const err of [
      [1, 0],
      [0.3, -0.2],
      [-50, 20],
      [3, 3],
    ] as [number, number][]) {
      const raw = moveStick(err, { movePxPerS: p.movePxPerS, dt, deadZone });
      const s = joystickStep({ x: 0, y: 0 }, [0, 0], throughPad(raw), [0, 0], dt, p, bounds);
      const moved = Math.hypot(s.x, s.y);
      expect(moved).toBeLessThanOrEqual(Math.hypot(...err) + 1e-9);
      expect(moved).toBeGreaterThan(0);
      expect(s.x * err[0] + s.y * err[1]).toBeGreaterThan(0);
    }
  });

  it('covers a small error in one step', () => {
    const raw = moveStick([1, 0], { movePxPerS: p.movePxPerS, dt, deadZone });
    const s = joystickStep({ x: 0, y: 0 }, [0, 0], throughPad(raw), [0, 0], dt, p, bounds);
    expect(s.x).toBeCloseTo(1, 6);
  });

  it('aims with the joystick sign conventions', () => {
    const raw = aimStick([0.001, 0.001], { tiltRadPerS: p.tiltRadPerS, dt, deadZone });
    expect(raw[0]).toBeGreaterThan(0);
    expect(raw[1]).toBeLessThan(0);
    const s = joystickStep({ x: 0, y: 0 }, [0, 0], [0, 0], throughPad(raw), dt, p, bounds);
    expect(s.tilt[0]).toBeCloseTo(0.001, 6);
    expect(s.tilt[1]).toBeCloseTo(0.001, 6);
  });

  it('acts on small errors despite the dead zone', () => {
    const raw = moveStick([0.01, 0], { movePxPerS: p.movePxPerS, dt, deadZone });
    expect(Math.hypot(...raw)).toBeGreaterThan(deadZone);
  });

  it('rests at zero error', () => {
    expect(moveStick([0, 0], { movePxPerS: p.movePxPerS, dt, deadZone })).toEqual([0, 0]);
    expect(aimStick([0, 0], { tiltRadPerS: p.tiltRadPerS, dt, deadZone })).toEqual([0, 0]);
  });

  it('caps at full deflection', () => {
    const raw = moveStick([1000, 0], { movePxPerS: p.movePxPerS, dt, deadZone });
    expect(Math.hypot(...raw)).toBeCloseTo(1, 9);
  });

  it('says when the target is reached', () => {
    expect(reached([0.5, 0], [0.001, 0], { px: 1, rad: 0.01 })).toBe(true);
    expect(reached([2, 0], [0, 0], { px: 1, rad: 0.01 })).toBe(false);
    expect(reached([0, 0], [0, 0.05], { px: 1, rad: 0.01 })).toBe(false);
  });
});
