import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { toothBox } from '../../src/sim/fragments';
import { luxate, type LuxatedPart } from '../../src/sim/luxation';
import { exitPath, partNear, toothNear } from '../../src/sim/extraction';

const H = 0.25;
const N = 80; // 20 mm cube

/**
 * Bone block (y < 12) holding a 38 block (x in [6, 14], y in [4, 12], z in [6, 14]), with a
 * drilled trench along its mesial face (x in [5, 6], from y = 8). `undercut`: the bone overhangs
 * the distal half of the tooth (x > 11, y in [10, 12]), and the tooth fills under it.
 */
function socket(undercut = false): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const inBlock = x >= 6 && x < 14 && y >= 4 && y < 12 && z >= 6 && z < 14;
        const overhang = undercut && x >= 11 && y >= 10;
        const tooth = inBlock && !overhang;
        const trench = x >= 5 && x < 6 && y >= 8 && z >= 6 && z < 14;
        const idx = i + N * (j + N * k);
        if (tooth) {
          labels[idx] = Label.Dentin38;
          density[idx] = 255;
        } else if (y < 12 && !trench) {
          labels[idx] = Label.Cancellous;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const down: Vec3 = [0, -1, 0];
const up: Vec3 = [0, 1, 0];
const luxParams = {
  reachMm: 2,
  displacementMm: 1,
  minPartVoxels: 64,
  bladeThicknessMm: 0.5,
  sideGapMm: 0.75,
};
const exitParams = { sweepMm: 10, blockFraction: 0.01, minBlockVoxels: 8 };

function luxated(vol: VoxelVolume): LuxatedPart {
  const r = luxate(vol, toothBox(vol), [5.5, 9, 10], down, [0, 0, 1], luxParams);
  if (r.status !== 'luxated') throw new Error(r.status);
  return r.parts[0] as LuxatedPart;
}

describe('extraction with forceps: exit path of a luxated part', () => {
  it('comes out along the axis of its socket', () => {
    const vol = socket();
    expect(exitPath(vol, luxated(vol), up, [], exitParams)).toEqual({ status: 'free' });
  });

  it('is blocked by bone when pulled sideways', () => {
    const vol = socket();
    const r = exitPath(vol, luxated(vol), [1, 0, 0], [], exitParams);
    expect(r).toMatchObject({ status: 'blocked', by: 'bone' });
  });

  it('is blocked by an undercut of bone when pulled straight out', () => {
    const vol = socket(true);
    const r = exitPath(vol, luxated(vol), up, [], exitParams);
    expect(r.status).toBe('blocked');
    if (r.status === 'blocked') {
      expect(r.by).toBe('bone');
      expect(r.atMm).toBeLessThan(1);
    }
  });

  it('is blocked by another luxated part in the way', () => {
    const vol = socket();
    const part = luxated(vol);
    // The same part, standing 3 mm above the seat: in the way of the pull.
    const other = { part, offset: [0, 3, 0] as Vec3 };
    const r = exitPath(vol, part, up, [other], exitParams);
    expect(r).toMatchObject({ status: 'blocked', by: 'tooth38' });
  });

  it('finds the part between the beaks, and the parts not yet luxated', () => {
    const vol = socket();
    expect(toothNear(vol, [10, 12.2, 10], 1)).toBe(true);
    const part = luxated(vol);
    expect(toothNear(vol, [10, 12.2, 10], 1)).toBe(false);
    const parts = [{ part, offset: part.offset }];
    expect(partNear(parts, [10, 12.5, 10], down, 0, 1.5)).toBe(0);
    expect(partNear(parts, [10, 17, 10], down, 0, 1.5)).toBe(-1);
    // Tip beyond the part (it went through the empty seat): the beaks still hold it.
    expect(partNear(parts, [10, 2, 10], down, 10, 1.5)).toBe(0);
    expect(partNear(parts, [17, 2, 10], down, 10, 1.5)).toBe(-1);
  });
});
