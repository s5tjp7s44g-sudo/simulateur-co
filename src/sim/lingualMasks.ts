/**
 * Watched voxels on the lingual side (M2a), computed once on the intact case.
 * Frame: +Z is buccal, so the lingual side is towards -Z.
 * - bit WATCH_LINGUAL_CORTEX: outer surface of the lingual cortex (first bone met from the
 *   lingual side). Drilling it = perforation of the lingual plate.
 * - bit WATCH_LINGUAL_TOOTH_FACE: lingual surface of the 38 (lingual end of the first run of
 *   tooth voxels along Z). Drilling it = the section goes through the lingual face.
 * The surface voxels include the partial-density voxels up to the first solid one.
 * Only surfaces that face the lingual side are kept: the surface normal, estimated from the
 * entry depth of neighbouring columns, must be within `maxAngleDeg` of -Z. This leaves out the
 * top of the crest and the occlusal side of the crown, also met first from the lingual side
 * along a column but facing occlusally.
 * The lingual cortex must also lie lingual to the centre of the 38: above a lingual crest lower
 * than the buccal one, the first bone met from the lingual side is the inner face of the
 * buccal plate, which is not watched.
 */
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import { TOOTH38_LABELS } from './fragments';

export const WATCH_LINGUAL_CORTEX = 1;
export const WATCH_LINGUAL_TOOTH_FACE = 2;
/**
 * Bone lingual of the 38's bucco-lingual middle (z below `lingualOfZ`, the z of its long axis):
 * the drilling does not touch it (Binya, 14/12/2026: « On n'est même pas censé toucher l'os
 * lingual lors du fraisage »). Counted by the demo, not a rule of free play.
 */
export const WATCH_LINGUAL_BONE = 4;

const SOLID = 127.5;
const isExterior = (l: number) => l === Label.Air || l === Label.SoftTissue;

/**
 * The crown of the 38 (and 0.5 mm below its section plane): where the lingual face is watched.
 * Binya 7/12/2026: the roots are split lengthwise and may be cut through; the lingual nerve is
 * not at stake there.
 */
export function crownOnly(l: CaseLandmarks): (p: Vec3) => boolean {
  const c = l.axis38.point;
  const a = l.axis38.direction;
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return (p) => ((p[0] - c[0]) * a[0] + (p[1] - c[1]) * a[1] + (p[2] - c[2]) * a[2]) / n >= -0.5;
}

/**
 * `toothFaceWhere`: where the lingual face of the 38 is watched (default: everywhere).
 * `lingualOfZ`: bone with z below it gets WATCH_LINGUAL_BONE (none without it).
 */
export function buildWatchMask(
  vol: VoxelVolume,
  maxAngleDeg = 60,
  toothFaceWhere?: (p: Vec3) => boolean,
  lingualOfZ?: number,
): Uint8Array {
  const watch = new Uint8Array(vol.labels.length);
  const { nx, ny, nz } = vol;
  const stride = nx * ny;
  if (lingualOfZ !== undefined)
    for (let k = 0; k < nz && vol.origin[2] + k * vol.spacing < lingualOfZ; k++)
      for (let n = k * stride; n < (k + 1) * stride; n++) {
        const l = vol.labels[n];
        if (l === Label.Cortical || l === Label.Cancellous) watch[n] = WATCH_LINGUAL_BONE;
      }
  // Entry depth (k) of each column: -1 = nothing to watch there.
  const cortexK = new Int32Array(nx * ny).fill(-1);
  const toothK = new Int32Array(nx * ny).fill(-1);
  // Bucco-lingual centre of the 38 (voxel index along Z); no limit without a 38.
  let sumK = 0;
  let count = 0;
  for (let n = 0; n < vol.labels.length; n++)
    if (TOOTH38_LABELS[vol.labels[n] as number] === 1) {
      sumK += Math.floor(n / stride);
      count++;
    }
  const lingualOfTooth = count > 0 ? sumK / count : nz;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const base = vol.index(i, j, 0);
      // Lingual cortex: first non-exterior voxel along +Z, if it is cortical bone.
      let k = 0;
      while (k < nz) {
        const idx = base + k * stride;
        if (!isExterior(vol.labels[idx] as number) && (vol.density[idx] as number) > 0) break;
        k++;
      }
      if (k > 0 && k < nz && k < lingualOfTooth && vol.labels[base + k * stride] === Label.Cortical)
        cortexK[i + nx * j] = k;
      // Lingual face of the 38: start of the first (most lingual) run of tooth voxels.
      // Later runs in the same column start inside the crown (e.g. the buccal slope of a fossa).
      for (let kk = 0; kk < nz; kk++) {
        if (TOOTH38_LABELS[vol.labels[base + kk * stride] as number] === 1) {
          toothK[i + nx * j] = kk;
          break;
        }
      }
    }

  // Facing test: normal ∝ (dk/di, dk/dj, -1); angle to -Z ≤ max  ⇔  |grad|² ≤ tan²(max).
  const tan2 = Math.tan((maxAngleDeg * Math.PI) / 180) ** 2;
  const faces = (entry: Int32Array, i: number, j: number): boolean => {
    if (i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1) return false;
    const at = (a: number, b: number) => entry[a + nx * b] as number;
    const l = at(i - 1, j);
    const r = at(i + 1, j);
    const d = at(i, j - 1);
    const u = at(i, j + 1);
    if (l < 0 || r < 0 || d < 0 || u < 0) return false;
    const gx = (r - l) / 2;
    const gy = (u - d) / 2;
    return gx * gx + gy * gy <= tan2;
  };

  const mark = (
    base: number,
    k: number,
    bit: number,
    belongs: (l: number, k: number) => boolean,
  ): void => {
    for (; k < nz; k++) {
      const idx = base + k * stride;
      if (!belongs(vol.labels[idx] as number, k)) break;
      watch[idx] = (watch[idx] as number) | bit;
      if ((vol.density[idx] as number) > SOLID) break;
    }
  };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const base = vol.index(i, j, 0);
      const c = cortexK[i + nx * j] as number;
      if (c >= 0 && faces(cortexK, i, j))
        mark(base, c, WATCH_LINGUAL_CORTEX, (l) => l === Label.Cortical);
      const t = toothK[i + nx * j] as number;
      if (t >= 0 && faces(toothK, i, j))
        mark(
          base,
          t,
          WATCH_LINGUAL_TOOTH_FACE,
          (l, k) =>
            TOOTH38_LABELS[l] === 1 &&
            (!toothFaceWhere || toothFaceWhere(vol.voxelToWorld(i, j, k))),
        );
    }
  return watch;
}
