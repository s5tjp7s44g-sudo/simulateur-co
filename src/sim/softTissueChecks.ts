/**
 * Pure soft-tissue checks (M3): lingual nerve tube, lingual retractor side, gingiva at an
 * instrument tip. Frame: +x distal, y up, +z buccal; lingual = smaller z than the crest line.
 */
import type { CaseLandmarks, FlapLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import { crestZAt } from './incision';

const SOLID = 127.5;

function distToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const len2 = abx * abx + aby * aby + abz * abz;
  const t =
    len2 < 1e-12
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / len2),
        );
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t), p[2] - (a[2] + abz * t));
}

/** Any point within radiusMm of the nerve polyline (segments between landmarks.lingualNerve.points). */
export function inLingualNerve(nerve: CaseLandmarks['lingualNerve'], points: Vec3[]): boolean {
  const pts = nerve.points;
  if (pts.length === 0) return false;
  return points.some((p) => {
    if (pts.length === 1)
      return Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1], p[2] - pts[0]![2]) <= nerve.radiusMm;
    for (let n = 1; n < pts.length; n++)
      if (distToSegment(p, pts[n - 1]!, pts[n]!) <= nerve.radiusMm) return true;
    return false;
  });
}

/** Retractor tip lingual of the crest line (crestZAt) and below the gingiva surface. */
export function retractorIsLingual(vol: VoxelVolume, ref: FlapLandmarks, tip: Vec3): boolean {
  if (tip[2] >= crestZAt(ref, tip[0])) return false;
  const [i, j, k] = vol.worldToVoxel(tip);
  // Below the surface: solid gingiva at the tip or anywhere above it in the same column.
  for (let jj = Math.max(j, 0); jj < vol.ny; jj++) {
    if (!vol.inBounds(i, jj, k)) return false;
    const idx = vol.index(i, jj, k);
    if (vol.labels[idx] === Label.SoftTissue && (vol.density[idx] ?? 0) > SOLID) return true;
  }
  return false;
}

/** Index of a solid SoftTissue voxel within radiusMm of the tip, or -1. */
export function gingivaAtTip(vol: VoxelVolume, tip: Vec3, radiusMm: number): number {
  const s = vol.spacing;
  const [ci, cj, ck] = vol.worldToVoxel(tip);
  const r = Math.ceil(radiusMm / s);
  let best = -1;
  let bestD = Infinity;
  for (let k = ck - r; k <= ck + r; k++)
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        if (!vol.inBounds(i, j, k)) continue;
        const idx = vol.index(i, j, k);
        if (vol.labels[idx] !== Label.SoftTissue || (vol.density[idx] ?? 0) <= SOLID) continue;
        const w = vol.voxelToWorld(i, j, k);
        const d = Math.hypot(w[0] - tip[0], w[1] - tip[1], w[2] - tip[2]);
        if (d <= radiusMm && d < bestD) {
          bestD = d;
          best = idx;
        }
      }
  return best;
}
