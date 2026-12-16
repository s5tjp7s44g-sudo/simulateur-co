/** The procedural case with its roots cut out of the volume, as after the crown and a luxation (tests). */
import params from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { TOOTH38_LABELS } from '../../src/sim/fragments';
import type { LuxatedPart } from '../../src/sim/luxation';

export const { info, volume } = generateProceduralCase(params as unknown as ProceduralParams, {
  spacingMm: 0.25,
});
export const cej = info.landmarks.axis38.point;
export const axis = info.landmarks.axis38.direction;
export const exitParams = { sweepMm: 12, blockFraction: 0.01, minBlockVoxels: 8 };

/**
 * The case after the crown is sectioned at the cervical line and taken out: the root part (the
 * 38 below the cervical plane, one root or both) is cut out of the volume, as the luxation does.
 * `side`: 0 both roots, -1 the mesial root, 1 the distal root (split along the furcation).
 */
export function rootsOut(side: -1 | 0 | 1): { vol: VoxelVolume; part: LuxatedPart } {
  const vol = new VoxelVolume({
    ...volume,
    labels: volume.labels.slice(),
    density: volume.density.slice(),
  });
  const h = vol.spacing;
  const a: Vec3 = [-axis[0], -axis[1], -axis[2]];
  const m: Vec3 = [axis[1], -axis[0], 0]; // mesio-distal direction of the 38 (distal +)
  const pd = new Uint8Array(vol.labels.length);
  for (let k = 0; k < vol.nz; k++)
    for (let j = 0; j < vol.ny; j++)
      for (let i = 0; i < vol.nx; i++) {
        const idx = vol.index(i, j, k);
        if (!TOOTH38_LABELS[vol.labels[idx] as number] || !vol.density[idx]) continue;
        const d = [0, 1, 2].map((c) => [i, j, k][c]! * h + vol.origin[c]! - cej[c]!);
        const s = d[0]! * a[0] + d[1]! * a[1] + d[2]! * a[2];
        const x = d[0]! * m[0] + d[1]! * m[1];
        // Furcation midline: the roots curve distally together (1.5 mm at the apex).
        const t = Math.min(1, s / 13);
        const mid = 1.5 * t * t;
        if (s >= 0.25 && (side === 0 || (side < 0 ? x < mid : x >= mid))) pd[idx] = 255;
        vol.labels[idx] = Label.Air;
        vol.density[idx] = 0;
      }
  const part: LuxatedPart = {
    dims: [vol.nx, vol.ny, vol.nz],
    origin: vol.origin,
    spacing: h,
    labels: new Uint8Array(pd.length).fill(Label.Dentin38),
    density: pd,
    voxels: pd.reduce((n, v) => n + (v ? 1 : 0), 0),
    offset: [0, 0, 0],
  };
  return { vol, part };
}
