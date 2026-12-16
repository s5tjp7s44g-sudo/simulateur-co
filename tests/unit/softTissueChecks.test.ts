import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { FlapLandmarks, Vec3 } from '../../src/anatomy/caseFormat';
import { gingivaAtTip, inLingualNerve, retractorIsLingual } from '../../src/sim/softTissueChecks';

/* Synthetic ridge (frame: +x distal, y up, +z buccal): bone z in [4.5, 10.5) below y = 5,
 * gingiva y in [5, 6.5) over z in [3, 12). Crest line at z = 7.5. */
const H = 0.25;
const [NX, NY, NZ] = [40, 32, 60];
function makeVolume(): VoxelVolume {
  const labels = new Uint8Array(NX * NY * NZ);
  const density = new Uint8Array(NX * NY * NZ);
  for (let k = 0; k < NZ; k++)
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        const y = j * H;
        const z = k * H;
        const idx = i + NX * (j + NY * k);
        if (z >= 4.5 && z < 10.5 && y < 5) {
          labels[idx] = Label.Cortical;
          density[idx] = 255;
        } else if (y >= 5 && y < 6.5 && z >= 3 && z < 12) {
          labels[idx] = Label.SoftTissue;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({
    dims: [NX, NY, NZ],
    spacingMm: H,
    originMm: [0, 0, 0],
    labels,
    density,
  });
}
const ref: FlapLandmarks = {
  intrasulcular: [],
  crest: [
    [6, 6.5, 7.5],
    [9, 6.5, 7.5],
  ],
  release: [],
  mesialX: 1,
  hingeY: 2,
};

describe('inLingualNerve', () => {
  const nerve = {
    points: [
      [0, 0, 0],
      [10, 0, 0],
    ] as Vec3[],
    radiusMm: 1,
  };
  it('is true on the polyline and false just outside the radius', () => {
    expect(inLingualNerve(nerve, [[5, 0, 0]])).toBe(true);
    expect(inLingualNerve(nerve, [[5, 1.1, 0]])).toBe(false);
    expect(
      inLingualNerve(nerve, [
        [5, 5, 5],
        [5, 0.5, 0],
      ]),
    ).toBe(true);
  });
  it('handles a single point and an empty list', () => {
    expect(inLingualNerve({ points: [[0, 0, 0]], radiusMm: 1 }, [[0.5, 0, 0]])).toBe(true);
    expect(inLingualNerve({ points: [], radiusMm: 1 }, [[0, 0, 0]])).toBe(false);
  });
});

describe('retractorIsLingual', () => {
  const vol = makeVolume();
  it('is true for a tip in lingual gingiva behind the crest start', () => {
    expect(retractorIsLingual(vol, ref, [8, 5.75, 4])).toBe(true);
  });
  it('is false for buccal gingiva', () => {
    expect(retractorIsLingual(vol, ref, [8, 5.75, 11])).toBe(false);
  });
  it('is false above the gingiva surface', () => {
    expect(retractorIsLingual(vol, ref, [8, 7.5, 4])).toBe(false);
  });
});

describe('gingivaAtTip', () => {
  it('returns a SoftTissue voxel index on gingiva in place', () => {
    const vol = makeVolume();
    const idx = gingivaAtTip(vol, [5, 5.75, 8], 0.5);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(vol.labels[idx]).toBe(Label.SoftTissue);
  });
  it('only the tip counts: gingiva along the shank does not stop the bur', () => {
    // A bur stood upright with its tip in the bone, 1.5 mm under the gingiva layer: its shank
    // crosses the gingiva (y 5 to 6.5), its tip's ball (1.15 mm) does not reach it.
    const vol = makeVolume();
    const tip: Vec3 = [5, 3.5, 8];
    for (const u of [1.75, 2.25, 2.75]) {
      const [i, j, k] = vol.worldToVoxel([tip[0], tip[1] + u, tip[2]]);
      expect(vol.labels[vol.index(i, j, k)]).toBe(Label.SoftTissue);
    }
    expect(gingivaAtTip(vol, tip, 1.15)).toBe(-1);
    // The same bur with its tip in the gingiva is stopped.
    expect(gingivaAtTip(vol, [5, 5.75, 8], 1.15)).toBeGreaterThanOrEqual(0);
  });
  it('returns -1 over bone uncovered by the flap', () => {
    const vol = makeVolume();
    for (let n = 0; n < vol.labels.length; n++)
      if (vol.labels[n] === Label.SoftTissue) vol.density[n] = 0;
    expect(gingivaAtTip(vol, [5, 5.75, 8], 0.5)).toBe(-1);
    expect(gingivaAtTip(makeVolume(), [5, 3, 8], 0.5)).toBe(-1);
  });
});
