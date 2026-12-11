import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import type { BurPose, BurShape } from '../../src/sim/bur';
import { applyDrill, speedTable } from '../../src/sim/drilling';
import { burOverlap, moveBur, settleBur, type BurBody } from '../../src/sim/burProxy';

const H = 0.25;
const N = 120; // 30 mm cube

/**
 * Bone below y = 10, with a drilled shaft (radius 1.5 mm) at x = z = 10 from the surface down to
 * y = 4, and a soft-tissue layer above the bone at x > 20.
 */
function block(): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const idx = i + N * (j + N * k);
        const shaft = Math.hypot(x - 10, z - 10) < 1.5 && y >= 4;
        if (y < 10 && !shaft) {
          labels[idx] = Label.Cancellous;
          density[idx] = 255;
        } else if (y < 11 && x > 20) {
          labels[idx] = Label.SoftTissue;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const down: Vec3 = [0, -1, 0];
const ball: BurShape = { kind: 'ball', radius: 1.15, length: 0 };
const body: BurBody = { toleranceMm: 0.35, neckRadiusMm: 0.8, reachMm: 12, headRadiusMm: 4 };
const pose = (tip: Vec3, axis: Vec3 = down): BurPose => ({ tip, axis });
const params = {
  baseRate: 2250,
  speedByLabel: speedTable({ cancellous: 1, cortical: 0.3 }),
  watchMargin: 0.5,
};

describe('drawn bur: it does not go through intact matter', () => {
  it('slides freely down a drilled shaft', () => {
    const vol = block();
    const p = moveBur(vol, ball, pose([10, 12, 10]), pose([10, 4.2, 10]), body, 0.125, 200);
    expect(p.tip[1]).toBeCloseTo(4.2, 3);
    expect(burOverlap(vol, ball, p, body)).toBe(0);
  });

  it('stops at the surface of intact bone, sunk at most the tolerance', () => {
    const vol = block();
    const p = moveBur(vol, ball, pose([4, 12, 4]), pose([4, 5, 4]), body, 0.125, 200);
    expect(p.tip[1]).toBeLessThan(10);
    expect(p.tip[1]).toBeGreaterThan(10 - body.toleranceMm - 0.3);
  });

  it('cannot be pulled sideways out of the shaft through the bone wall', () => {
    const vol = block();
    const p = moveBur(vol, ball, pose([10, 6, 10]), pose([16, 6, 10]), body, 0.125, 200);
    // The ball (radius 1.15) stops against the wall at 1.5 mm, a little into it at most.
    expect(p.tip[0]).toBeLessThan(10 + 1.5 - 1.15 + body.toleranceMm + 0.2);
  });

  it('goes on as fast as it drills: the drawn bur advances only where it removed bone', () => {
    const vol = block();
    let p = pose([4, 10.3, 4]);
    const target = pose([4, 7, 4]);
    p = moveBur(vol, ball, p, target, body);
    const start = p.tip[1];
    for (let n = 0; n < 120; n++) {
      applyDrill(vol, ball, p, 1 / 60, 1, params);
      p = moveBur(vol, ball, p, target, body);
    }
    expect(p.tip[1]).toBeLessThan(start - 1);
    expect(burOverlap(vol, ball, p, body)).toBe(0);
  });

  it('passes through soft tissue', () => {
    const vol = block();
    const p = moveBur(vol, ball, pose([24, 13, 10]), pose([24, 10.2, 10]), body, 0.125, 200);
    expect(p.tip[1]).toBeCloseTo(10.2, 3);
  });

  it('the shank does not cut: the bur cannot be tilted in a narrow shaft', () => {
    const vol = block();
    const from = pose([10, 4.5, 10]);
    const tilted: Vec3 = [Math.sin(0.5), -Math.cos(0.5), 0];
    const p = moveBur(vol, ball, from, pose([10, 4.5, 10], tilted), body, 0.125, 200);
    expect(p.axis[0]).toBeLessThan(Math.sin(0.5) / 2);
    expect(burOverlap(vol, ball, p, body)).toBe(0);
  });

  it('the head of the handpiece stops at the surface', () => {
    const vol = block();
    // reach 12: the head meets the bone surface (y = 10) when the tip is at y = -2, below the
    // bottom of the shaft; a short reach stops the head first.
    const short: BurBody = { ...body, reachMm: 3 };
    const p = moveBur(vol, ball, pose([10, 12, 10]), pose([10, 4.2, 10]), short, 0.125, 200);
    expect(p.tip[1]).toBeGreaterThan(10 - 3 - 0.5);
  });

  it('a bur overlapping matter may move out of it, not further in', () => {
    const vol = block();
    const inside = pose([4, 9, 4]);
    expect(burOverlap(vol, ball, inside, body)).toBeGreaterThan(0);
    expect(moveBur(vol, ball, inside, pose([4, 7, 4]), body).tip[1]).toBeCloseTo(9, 3);
    expect(moveBur(vol, ball, inside, pose([4, 13, 4]), body, 0.125, 200).tip[1]).toBeCloseTo(
      13,
      3,
    );
  });
});

describe('drawn bur put down on the matter', () => {
  it('backs out along its axis until it overlaps nothing', () => {
    const vol = block();
    // Tilted bur, its tip 0.35 mm under the flat surface: its flank sinks deeper.
    const axis: Vec3 = [Math.sin(0.8), -Math.cos(0.8), 0];
    const p = settleBur(vol, ball, pose([4, 9.65, 4], axis), body);
    expect(burOverlap(vol, ball, p, body)).toBe(0);
    expect(p.tip[1]).toBeGreaterThan(9.65);
  });
});

describe('ball bur put down by its tip (Binya, 8/12/2026)', () => {
  it('only the neck and the head lift the bur: its tip may sink before the rest of the ball touches', () => {
    const vol = block();
    // Ball sunk 0.8 mm into the bone (more than the tolerance), neck well clear of it.
    const sunk = pose([4, 9.2, 4]);
    expect(settleBur(vol, ball, sunk, body).tip[1]).toBeGreaterThan(9.2 + 0.2);
    expect(settleBur(vol, ball, sunk, { ...body, workingPart: false }).tip).toEqual(sunk.tip);
  });

  it('still lifts the bur when its neck would be in the matter', () => {
    const vol = block();
    // Sunk 3 mm: the neck (from 2.55 mm behind the tip) is in the bone.
    const deep = pose([4, 7, 4]);
    const p = settleBur(vol, ball, deep, { ...body, workingPart: false });
    expect(p.tip[1]).toBeGreaterThan(7.25);
    expect(burOverlap(vol, ball, p, { ...body, workingPart: false })).toBe(0);
  });
});

describe('neck sampled at fixed places along its line', () => {
  /** A full plane of matter one voxel thick, at y = 20, and nothing else. */
  function plate(): VoxelVolume {
    const labels = new Uint8Array(N * N * N);
    const density = new Uint8Array(N * N * N);
    const j = 80; // y = 20 mm
    for (let k = 0; k < N; k++)
      for (let i = 0; i < N; i++) {
        labels[i + N * (j + N * k)] = Label.Cortical;
        density[i + N * (j + N * k)] = 255;
      }
    return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
  }

  it('a straight back-out does not find matter between two rings of the neck', () => {
    // The neck crosses a thin plate; backed out along its own line, it sweeps the same line:
    // what it overlaps does not change with the step (a neck that crossed matter between two
    // rings and could not back out wedged the ball bur in its hole).
    const vol = plate();
    const neck: BurBody = { ...body, headRadiusMm: 0, workingPart: false };
    const counts = [0, 0.125, 0.25, 0.375, 0.5].map((k) =>
      burOverlap(vol, ball, pose([10, 12 + k, 10]), neck),
    );
    expect(new Set(counts).size).toBe(1);
  });
});
