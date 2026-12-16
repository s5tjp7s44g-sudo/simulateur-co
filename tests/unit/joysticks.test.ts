import { describe, expect, it } from 'vitest';
import { joystickStep, stickValue, pivotHolds } from '../../src/input/joysticks';

const stick = { radiusPx: 50, deadZone: 0.15 };

describe('stickValue', () => {
  it('is zero at rest and inside the dead zone', () => {
    expect(stickValue(0, 0, stick)).toEqual([0, 0]);
    expect(stickValue(5, 0, stick)).toEqual([0, 0]);
  });

  it('reaches 1 at the rim and stays there beyond it, in the direction of the thumb', () => {
    expect(stickValue(50, 0, stick)[0]).toBeCloseTo(1);
    const [x, y] = stickValue(0, -200, stick);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(-1);
    const d = stickValue(30, 30, stick);
    expect(Math.hypot(d[0], d[1])).toBeLessThanOrEqual(1 + 1e-9);
    expect(d[0]).toBeCloseTo(d[1]);
  });

  it('grows from 0 just past the dead zone', () => {
    const v = stickValue(7.5 + 0.01, 0, stick)[0];
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(0.01);
    expect(stickValue(25, 0, stick)[0]).toBeCloseTo((0.5 - 0.15) / 0.85);
  });
});

describe('joystickStep', () => {
  const p = { movePxPerS: 100, tiltRadPerS: 0.5 };
  const bounds = { left: 0, top: 0, right: 400, bottom: 300 };

  it('moves the instrument on screen with the left stick', () => {
    const r = joystickStep({ x: 200, y: 150 }, [0, 0], [1, -0.5], [0, 0], 0.5, p, bounds);
    expect(r.x).toBeCloseTo(250);
    expect(r.y).toBeCloseTo(125);
    expect(r.tilt).toEqual([0, 0]);
  });

  it('tilts with the right stick the way the handle is dragged with the mouse', () => {
    // Dragging the handle right and up gives tilt (+x, +y) (screen y grows downwards).
    const r = joystickStep({ x: 200, y: 150 }, [0.1, 0], [0, 0], [1, -1], 0.2, p, bounds);
    expect(r.tilt[0]).toBeCloseTo(0.2);
    expect(r.tilt[1]).toBeCloseTo(0.1);
  });

  it('keeps the instrument inside the view', () => {
    const r = joystickStep({ x: 395, y: 5 }, [0, 0], [1, -1], [0, 0], 1, p, bounds);
    expect(r.x).toBe(400);
    expect(r.y).toBe(0);
  });
});

describe('pivotHolds', () => {
  const tip: [number, number, number] = [0, 0, 0];
  it('lets the drawn bur come down onto the pivot', () => {
    // Held 1.5 mm up at the start of the push, now 0.5 mm: the tilt is made.
    expect(pivotHolds(tip, [0, 0, 0.05], [0, 0, 1.5], [0.1, 0, 0.5], 0.3)).toBe(true);
  });
  it('stops the tilt when the walls push the drawn bur away from the pivot', () => {
    expect(pivotHolds(tip, [0, 0, 0], [0, 0, 0.2], [0, 0, 1.2], 0.3)).toBe(false);
  });
  it('stops the tilt when the hovering tip would land elsewhere', () => {
    expect(pivotHolds(tip, [2, 0, 0], [0, 0, 0], [0, 0, 0], 0.3)).toBe(false);
    expect(pivotHolds(tip, null, [0, 0, 0], [0, 0, 0], 0.3)).toBe(false);
  });
});
