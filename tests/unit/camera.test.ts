import { describe, expect, it } from 'vitest';
import { clampToCone, ConstrainedCamera } from '../../src/camera/ConstrainedCamera';
import type { Vec3 } from '../../src/anatomy/caseFormat';

const angleBetween = (a: Vec3, b: Vec3) =>
  Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));

describe('ConstrainedCamera', () => {
  const limits = {
    accessAxis: [0, 1, 0] as Vec3,
    accessConeRad: (40 * Math.PI) / 180,
    minDistance: 20,
    maxDistance: 100,
    panLimit: 10,
  };

  it('clampToCone keeps vectors inside and leaves inside vectors untouched', () => {
    const inside: Vec3 = [Math.sin(0.3), Math.cos(0.3), 0];
    expect(clampToCone(inside, [0, 1, 0], 0.7)).toEqual(inside);
    const out = clampToCone([1, 0, 0], [0, 1, 0], 0.7);
    expect(angleBetween(out, [0, 1, 0])).toBeCloseTo(0.7, 6);
  });

  it('never leaves the access cone, whatever the orbit', () => {
    const cam = new ConstrainedCamera([0, 0, 0], 50, limits);
    for (let i = 0; i < 200; i++) {
      cam.orbit(Math.sin(i) * 0.5, Math.cos(i * 1.3) * 0.5);
      cam.twist(0.2);
      expect(angleBetween(cam.dir, [0, 1, 0])).toBeLessThanOrEqual(limits.accessConeRad + 1e-6);
      expect(Math.hypot(...cam.dir)).toBeCloseTo(1, 6);
    }
  });

  it('clamps zoom and pan', () => {
    const cam = new ConstrainedCamera([5, 5, 5], 50, limits);
    cam.zoom(100);
    expect(cam.distance).toBe(100);
    cam.zoom(0.0001);
    expect(cam.distance).toBe(20);
    for (let i = 0; i < 50; i++) cam.pan(1, 1, 30);
    for (const k of [0, 1, 2] as const) {
      expect(Math.abs((cam.target[k] as number) - 5)).toBeLessThanOrEqual(10 + 1e-9);
    }
    cam.reset();
    expect(cam.target).toEqual([5, 5, 5]);
  });
});

describe('ConstrainedCamera.look', () => {
  const limits = {
    accessAxis: [0, 0, 1] as Vec3,
    accessConeRad: Math.PI / 4,
    minDistance: 20,
    maxDistance: 200,
    panLimit: 10,
  };
  it('looks from the given direction when it is inside the access cone', () => {
    const c = new ConstrainedCamera([0, 0, 0], 100, limits);
    c.look([0, Math.sin(0.3), Math.cos(0.3)]);
    const p = c.position();
    expect(p[1] / 100).toBeCloseTo(Math.sin(0.3), 6);
  });
  it('stops at the edge of the cone, towards the given direction', () => {
    const c = new ConstrainedCamera([0, 0, 0], 100, limits);
    c.look([0, 1, 0]);
    const p = c.position();
    expect(Math.atan2(p[1], p[2])).toBeCloseTo(Math.PI / 4, 6);
  });
});
