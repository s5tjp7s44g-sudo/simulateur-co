import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { toothBox } from '../../src/sim/fragments';
import { bladeSides, luxate } from '../../src/sim/luxation';
import { bladeFit } from '../../src/tools/instrumentPose';

const H = 0.25;
const N = 80; // 20 mm cube

/**
 * Bone block (y < 12) holding a 38 block (x in [6, 14], y in [4, 12], z in [6, 14]); a 1 mm
 * trench drilled in the bone along the mesial face of the tooth (x in [5, 6]), 4 mm deep.
 */
function socket(): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const tooth = x >= 6 && x < 14 && y >= 4 && y < 12 && z >= 6 && z < 14;
        const trench = x >= 5 && x < 6 && y >= 8 && z >= 6 && z < 14;
        const idx = i + N * (j + N * k);
        if (tooth) {
          labels[idx] = Label.Dentin38;
          density[idx] = 255;
        } else if (y < 12) {
          labels[idx] = Label.Cancellous;
          density[idx] = trench ? 0 : 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const down: Vec3 = [0, -1, 0];
const alongTrench: Vec3 = [0, 0, 1];
const params = {
  reachMm: 2,
  displacementMm: 1,
  minPartVoxels: 64,
  bladeThicknessMm: 0.5,
  sideGapMm: 0.75,
};

describe('luxation with the straight elevator', () => {
  it('sees bone on one side of the blade and the 38 on the other in the trench', () => {
    const vol = socket();
    const sides = bladeSides(vol, [5.5, 8.5, 10], down, alongTrench, 0.5, 0.75);
    expect(new Set(sides)).toEqual(new Set(['bone', 'tooth38']));
  });

  it('moves the part touched away from the bone and out of the wound, out of the volume', () => {
    const vol = socket();
    const box = toothBox(vol);
    const before = vol.density.reduce(
      (a, d, n) => a + (vol.labels[n] === Label.Dentin38 ? d : 0),
      0,
    );
    const r = luxate(vol, box, [5.5, 8.5, 10], down, alongTrench, params);
    expect(r.status).toBe('luxated');
    if (r.status !== 'luxated') return;
    expect(r.parts).toHaveLength(1);
    const o = r.parts[0]!.offset;
    expect(Math.hypot(o[0], o[1], o[2])).toBeCloseTo(1, 6);
    expect(o[0]).toBeGreaterThan(0); // away from the bone wall of the trench (mesial)
    expect(o[1]).toBeGreaterThan(0); // out of the socket (occlusal)
    const after = vol.density.reduce(
      (a, d, n) => a + (vol.labels[n] === Label.Dentin38 ? d : 0),
      0,
    );
    expect(after).toBe(0);
    expect(before).toBeGreaterThan(0);
    // The part's own volume holds what was taken out.
    expect(r.parts[0]!.density.reduce((a, d) => a + d, 0)).toBe(before);
  });

  it('does nothing when the blade is not inserted (on top of the tooth)', () => {
    const vol = socket();
    const r = luxate(vol, toothBox(vol), [10, 12.5, 10], down, alongTrench, params);
    expect(r.status).toBe('not-inserted');
  });
});

describe('elevator found in a drilled gap, then luxation', () => {
  it('fits the blade into the gap between two parts and luxates both', () => {
    // Two 38 parts (x < 9.5 and x >= 10.5) in bone, separated by a drilled 1 mm gap: drilled
    // voxels become Air, as in the simulator.
    const labels = new Uint8Array(N * N * N);
    const density = new Uint8Array(N * N * N);
    for (let k = 0; k < N; k++)
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const x = i * H;
          const y = j * H;
          const z = k * H;
          const idx = i + N * (j + N * k);
          const tooth = x >= 6 && x < 14 && y >= 4 && y < 12 && z >= 6 && z < 14;
          const gap = x >= 9.5 && x < 10.5 && y >= 3 && z >= 6 && z < 14;
          if (gap) continue;
          if (tooth) {
            labels[idx] = Label.Dentin38;
            density[idx] = 255;
          } else if (y < 12) {
            labels[idx] = Label.Cancellous;
            density[idx] = 255;
          }
        }
    const vol = new VoxelVolume({
      dims: [N, N, N],
      spacingMm: H,
      originMm: [0, 0, 0],
      labels,
      density,
    });
    // Held across the gap, 0.6 mm to its side: the blade turns into it and slides down.
    const fit = bladeFit(vol, [10.6, 12, 10], down, [1, 0, 0], 3, 0.5, 3);
    expect(fit).not.toBeNull();
    expect(Math.abs(fit!.dir[2])).toBeGreaterThan(0.95);
    expect(fit!.tip[1]).toBeLessThan(7);
    const r = luxate(vol, toothBox(vol), fit!.tip, down, fit!.dir, params);
    expect(r.status).toBe('luxated');
    if (r.status === 'luxated') expect(r.parts).toHaveLength(2);
  });

  it('between the crown and the roots, luxates the crown only (question 50)', () => {
    // The same two parts, the gap now read as the section at the cervical line: the tooth's
    // occlusal axis is +X, its cervical plane x = 10 (crown x >= 10.5, roots x < 9.5).
    const vol = twoParts();
    const fit = bladeFit(vol, [10.6, 12, 10], down, [1, 0, 0], 3, 0.5, 3);
    const cervical = { point: [10, 0, 0] as Vec3, axis: [1, 0, 0] as Vec3 };
    const r = luxate(vol, toothBox(vol), fit!.tip, down, fit!.dir, { ...params, cervical });
    expect(r.status).toBe('luxated');
    if (r.status !== 'luxated') return;
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0]!.origin[0]).toBeGreaterThan(9.5);
    // The roots stay in the volume, for their separation.
    expect(vol.labels[vol.index(Math.round(8 / H), Math.round(8 / H), Math.round(10 / H))]).toBe(
      Label.Dentin38,
    );
    // Both parts on the same side of the cervical plane (two roots): both are luxated.
    const vol2 = twoParts();
    const fit2 = bladeFit(vol2, [10.6, 12, 10], down, [1, 0, 0], 3, 0.5, 3);
    const r2 = luxate(vol2, toothBox(vol2), fit2!.tip, down, fit2!.dir, {
      ...params,
      cervical: { point: [20, 0, 0], axis: [1, 0, 0] },
    });
    expect(r2.status === 'luxated' && r2.parts.length).toBe(2);
  });
});

/** Two 38 parts (x < 9.5 and x >= 10.5) in bone, separated by a drilled 1 mm gap. */
function twoParts(): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const idx = i + N * (j + N * k);
        const tooth = x >= 6 && x < 14 && y >= 4 && y < 12 && z >= 6 && z < 14;
        const gap = x >= 9.5 && x < 10.5 && y >= 3 && z >= 6 && z < 14;
        if (gap) continue;
        if (tooth) {
          labels[idx] = Label.Dentin38;
          density[idx] = 255;
        } else if (y < 12) {
          labels[idx] = Label.Cancellous;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}
