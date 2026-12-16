import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import type { BurShape } from '../../src/sim/bur';
import type { BurBody } from '../../src/sim/burProxy';
import { instrumentClear, nearestFreeTilt, stepTilt } from '../../src/sim/autoTilt';

const H = 0.25;
const N = 120; // 30 mm cube

/** Bone below y = 10, with a drilled shaft (radius 1.5 mm) at x = z = 10 down to `bottom`. */
function shaft(bottom = 4): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const idx = i + N * (j + N * k);
        if (y < 10 && !(Math.hypot(x - 10, z - 10) < 1.5 && y >= bottom)) {
          labels[idx] = Label.Cancellous;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const ball: BurShape = { kind: 'ball', radius: 1.15, length: 0 };
const body: BurBody = { toleranceMm: 0.35, neckRadiusMm: 0.8, reachMm: 12, headRadiusMm: 4 };
const tilted = (deg: number): Vec3 => {
  const a = (deg * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a), 0];
};

describe('instrumentClear: neck, shank and head free to go on', () => {
  it('is clear straight down a shaft, not when the shank leans on its wall', () => {
    const vol = shaft();
    const tip: Vec3 = [10, 5, 10];
    expect(instrumentClear(vol, ball, body, tip, [0, -1, 0], 0.5, 5)).toBe(true);
    expect(instrumentClear(vol, ball, body, tip, tilted(30), 0.5, 5)).toBe(false);
  });

  it('is not clear when the head of the handpiece would touch the bone a little deeper', () => {
    const vol = shaft(-100);
    // Head 12 mm behind the tip, just above the bone (y < 10): 0.5 mm deeper, it touches it.
    const tip: Vec3 = [10, -2, 10];
    expect(instrumentClear(vol, ball, { ...body, headRadiusMm: 4 }, tip, [0, -1, 0], 0.5, 5)).toBe(
      false,
    );
    expect(instrumentClear(vol, ball, { ...body, headRadiusMm: 0 }, tip, [0, -1, 0], 0.5, 5)).toBe(
      true,
    );
  });
});

describe('nearestFreeTilt', () => {
  const max = Math.PI / 2;
  const step = (2 * Math.PI) / 180;
  const range = (30 * Math.PI) / 180;

  it('keeps the tilt when it is free', () => {
    expect(nearestFreeTilt([0.1, 0], max, step, range, () => true)).toEqual([0.1, 0]);
  });

  it('finds the smallest change of angulation that frees the instrument', () => {
    // Free only once tilted at least 0.3 rad to the right.
    const t = nearestFreeTilt([0.1, 0], max, step, range, (v) => v[0] >= 0.3);
    expect(t).not.toBeNull();
    expect(Math.hypot(t![0] - 0.1, t![1])).toBeLessThan(0.2 + step + 1e-9);
    expect(t![0]).toBeGreaterThanOrEqual(0.3);
  });

  it('never goes past the tilt limit of the instrument, nor further than the range', () => {
    expect(nearestFreeTilt([0, 0], 0.2, step, range, (v) => Math.hypot(...v) > 0.25)).toBeNull();
    expect(nearestFreeTilt([0, 0], max, step, range, (v) => v[0] > 0.6)).toBeNull();
  });
});

describe('stepTilt', () => {
  it('moves towards the target at most by the given angle', () => {
    expect(stepTilt([0, 0], [0.3, 0], 0.1)).toEqual([0.1, 0]);
    expect(stepTilt([0, 0], [0.05, 0], 0.1)).toEqual([0.05, 0]);
  });
});

describe('instrumentClear: the bur must still be able to back out along its axis', () => {
  /** Bone below y = 10, with a tunnel (radius 1.5 mm) along `axis` from (10, 3, 10), `length` long. */
  function tunnel(axis: Vec3, length: number): VoxelVolume {
    const labels = new Uint8Array(N * N * N);
    const density = new Uint8Array(N * N * N);
    for (let k = 0; k < N; k++)
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const p: Vec3 = [i * H - 10, j * H - 3, k * H - 10];
          const back = -(p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2]);
          const off = Math.hypot(
            p[0] + back * axis[0],
            p[1] + back * axis[1],
            p[2] + back * axis[2],
          );
          const hole = back > -2 && back < length && off < 1.5;
          if (j * H < 10 && !hole) {
            labels[i + N * (j + N * k)] = Label.Cancellous;
            density[i + N * (j + N * k)] = 255;
          }
        }
    return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
  }
  const short = { ...body, reachMm: 3.5, headRadiusMm: 0 };
  const tip: Vec3 = [10, 3, 10];

  it('is clear in a tunnel open to the surface', () => {
    expect(instrumentClear(tunnel(tilted(30), 20), ball, short, tip, tilted(30), 0.5, 5)).toBe(
      true,
    );
  });

  it('is not clear in a closed pocket where the neck fits but could not back out', () => {
    expect(instrumentClear(tunnel(tilted(30), 4), ball, short, tip, tilted(30), 0.5, 5)).toBe(
      false,
    );
  });
});
