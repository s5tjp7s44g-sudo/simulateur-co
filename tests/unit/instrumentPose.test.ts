import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import {
  bladeEntry,
  headStop,
  instrumentFrame,
  slotDirection,
  type InstrumentGeometry,
} from '../../src/tools/instrumentPose';

const H = 0.25;
const N = 120; // 30 mm cube

/** `fill` returns [label, solid] for a point (mm); label kept even when drilled away. */
function volumeOf(fill: (x: number, y: number, z: number) => [number, boolean]): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const [l, solid] = fill(i * H, j * H, k * H);
        const idx = i + N * (j + N * k);
        labels[idx] = l;
        density[idx] = solid ? 255 : 0;
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const down: Vec3 = [0, -1, 0];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const contra: InstrumentGeometry = {
  reachMm: 10,
  handle: 'perpendicular',
  handleRiseRad: Math.PI / 6,
  gripMm: 10,
  headRadiusMm: 5,
};

describe('instrument held by the handle', () => {
  it('contra-angle: the handle is perpendicular to the bur, the tip is away from the grip', () => {
    // Looking down -Y at a horizontal surface, screen down = +Z.
    const f = instrumentFrame(down, down, [0, 0, 1], contra);
    expect(dot(f.handle, down)).toBeCloseTo(0, 6);
    // Bur along the line of sight: the handle lies across it, the whole grip distance apart.
    const lateral = Math.hypot(f.gripToTip[0], f.gripToTip[2]);
    expect(lateral).toBeCloseTo(10, 6);
    // The tip is above the pointer on screen (towards -Z, away from the screen's down).
    expect(f.gripToTip[2]).toBeLessThan(0);
  });

  it('straight instrument: handle behind the bur, along its axis', () => {
    const f = instrumentFrame(down, down, [0, 0, 1], { ...contra, handle: 'axial' });
    expect(f.handle).toEqual([-0, 1, -0]);
    expect(f.gripToTip[1]).toBeCloseTo(-20, 6);
  });
});

describe('head stop (depth limited to the bur out of the head)', () => {
  const slab = volumeOf((_x, y) => [Label.Cancellous, y < 15]);
  const tipOnSurface: Vec3 = [15, 15, 15];

  it('on a flat surface, the bur goes in by its exposed length', () => {
    expect(headStop(slab, tipOnSurface, down, contra, 3)).toBeCloseTo(10, 0);
  });

  it('in a wide cavity, the head goes down into it', () => {
    // Bowl 7 mm in radius and 3 mm deep under the head.
    const bowl = volumeOf((x, y, z) => {
      const inBowl = Math.hypot(x - 15, z - 15) < 7 && y >= 12;
      return [Label.Cancellous, y < 15 && !inBowl];
    });
    expect(headStop(bowl, tipOnSurface, down, contra, 3)).toBeCloseTo(13, 0);
  });

  it('no stop without a head (elevator)', () => {
    expect(headStop(slab, tipOnSurface, down, { ...contra, headRadiusMm: 0 }, 3)).toBe(Infinity);
  });
});

describe('blade in a slot', () => {
  // Tooth block (y < 15) with a 1.5 mm wide, 4 mm deep slot along X (z in [14.25, 15.75]).
  const slotted = volumeOf((_x, y, z) => {
    const inSlot = y >= 11 && z >= 14.25 && z < 15.75;
    return [y < 15 ? Label.Dentin38 : Label.Air, y < 15 && !inSlot];
  });
  const p: Vec3 = [15, 15, 15];

  it('finds the direction of the slot', () => {
    const d = slotDirection(slotted, [15, 13, 15], down, 2.5);
    expect(d).not.toBeNull();
    expect(Math.abs((d as Vec3)[0])).toBeGreaterThan(0.95);
  });

  it('a blade aligned with the slot slides to its bottom', () => {
    const tip = bladeEntry(slotted, p, down, [1, 0, 0], 2.5, 0.4, 3);
    expect(tip).not.toBeNull();
    expect((tip as Vec3)[1]).toBeCloseTo(11, 0);
  });

  it('a blade across the slot stops at its rim', () => {
    const tip = bladeEntry(slotted, p, down, [0, 0, 1], 2.5, 0.4, 3);
    expect((tip as Vec3)[1]).toBeCloseTo(15, 0);
  });
});
