import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import {
  bladeEntry,
  bladeFit,
  headStop,
  instrumentFrame,
  mesialOf,
  type InstrumentGeometry,
} from '../../src/tools/instrumentPose';
import { axialEntry, IGNORE_LIGAMENT } from '../../src/sim/raycast';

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

  it('turns the blade into the slot, even held across it', () => {
    // Drilled voxels lose their label: the slot is found by where the blade can go.
    const drilled = volumeOf((_x, y, z) => {
      const inSlot = y >= 11 && z >= 14.25 && z < 15.75;
      return [y < 15 && !inSlot ? Label.Dentin38 : Label.Air, y < 15 && !inSlot];
    });
    const fit = bladeFit(drilled, p, down, [0, 0, 1], 2.5, 0.4, 3);
    expect(fit).not.toBeNull();
    expect(Math.abs(fit!.dir[0])).toBeGreaterThan(0.95);
    expect(fit!.tip[1]).toBeCloseTo(11, 0);
  });

  it('on a slope, neither turns nor slides sideways', () => {
    // Surface rising 0.3 mm per mm along X.
    const slope = volumeOf((x, y) => [Label.Dentin38, y < 15 + 0.3 * (x - 15)]);
    const fit = bladeFit(slope, [15, 15, 15], down, [1, 0, 0], 2.5, 0.4, 3);
    expect(Math.abs(fit!.dir[0])).toBeGreaterThan(0.95);
    expect(Math.hypot(fit!.tip[0] - 15, fit!.tip[2] - 15)).toBeLessThan(1e-6);
  });

  it('feels up to 1 mm sideways for a slot it would just miss', () => {
    const drilled = volumeOf((_x, y, z) => {
      const inSlot = y >= 11 && z >= 14.25 && z < 15.75;
      return [y < 15 && !inSlot ? Label.Dentin38 : Label.Air, y < 15 && !inSlot];
    });
    const fit = bladeFit(drilled, [15, 15, 15.9], down, [0, 0, 1], 2.5, 0.4, 3);
    expect(fit!.tip[1]).toBeCloseTo(11, 0);
    expect(Math.abs(fit!.tip[2] - 15)).toBeLessThan(0.5);
  });

  it('on an intact surface, keeps the preferred orientation', () => {
    const fit = bladeFit(
      volumeOf((_x, y) => [Label.Dentin38, y < 15]),
      p,
      down,
      [0, 0, 1],
      2.5,
      0.4,
      3,
    );
    expect(Math.abs(fit!.dir[2])).toBeGreaterThan(0.95);
    expect(fit!.tip[1]).toBeCloseTo(15, 0);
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

describe('mandibular forceps handle (question 70)', () => {
  it('leaves the joint towards the mesial, across the beaks, lifted towards the viewer', () => {
    // 38 at the origin, 37 mesial along -X; occlusal plane normal +Y.
    const mesial = mesialOf({
      occlusalPlane: { point: [0, 0, 0], normal: [0, 1, 0] },
      axis37: { point: [-10, 2, 0], direction: [0, 1, 0] },
      axis38: { point: [0, 0, 0], direction: [0, 1, 0] },
    });
    expect(mesial[0]).toBeCloseTo(-1, 5);
    expect(mesial[1]).toBeCloseTo(0, 5);
    const beaks: Vec3 = [0, -1, 0];
    const view: Vec3 = [0, -0.8, -0.6];
    const f = instrumentFrame(beaks, view, mesial, {
      reachMm: 12,
      handle: 'perpendicular',
      handleRiseRad: Math.PI / 6,
      gripMm: 9,
      headRadiusMm: 0,
    });
    expect(dot(f.handle, beaks)).toBeCloseTo(0, 5);
    expect(f.handle[0]).toBeLessThan(-0.8);
    expect(dot(f.handle, view)).toBeLessThan(0);
  });
});

describe('the virtual ligament space (question 69)', () => {
  // Bone (y < 10) under a 1 mm ligament layer (10 <= y < 11), drawn with it.
  const lined = volumeOf((_x, y) => {
    if (y < 10) return [Label.Cancellous, true];
    if (y < 11) return [Label.Pdl38, true];
    return [Label.Air, false];
  });

  it('stops a bur on it, but lets the forceps beaks into it', () => {
    const p: Vec3 = [15, 14, 15];
    expect(axialEntry(lined, p, down, 3)![1]).toBeCloseTo(11, 0);
    expect(axialEntry(lined, p, down, 3, 40, IGNORE_LIGAMENT)![1]).toBeCloseTo(10, 0);
  });
});
