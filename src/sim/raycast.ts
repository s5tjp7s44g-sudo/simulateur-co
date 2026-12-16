/** Ray marching against the voxel volume (always in sync with drilling, no BVH needed). */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';

const ISO = 127.5;

/** Trilinear density, ignoring the labels in `ignore` (treated as empty). */
export function sampleDensity(
  vol: VoxelVolume,
  x: number,
  y: number,
  z: number,
  ignore: Uint8Array,
): number {
  const h = vol.spacing;
  const fx = (x - vol.origin[0]) / h;
  const fy = (y - vol.origin[1]) / h;
  const fz = (z - vol.origin[2]) / h;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const k = Math.floor(fz);
  const tx = fx - i;
  const ty = fy - j;
  const tz = fz - k;
  let acc = 0;
  for (let c = 0; c < 8; c++) {
    const di = c & 1;
    const dj = (c >> 1) & 1;
    const dk = (c >> 2) & 1;
    const a = i + di;
    const b = j + dj;
    const e = k + dk;
    if (a < 0 || b < 0 || e < 0 || a >= vol.nx || b >= vol.ny || e >= vol.nz) continue;
    const idx = vol.index(a, b, e);
    if (ignore[vol.labels[idx] as number]) continue;
    const w = (di ? tx : 1 - tx) * (dj ? ty : 1 - ty) * (dk ? tz : 1 - tz);
    acc += w * (vol.density[idx] as number);
  }
  return acc;
}

export const IGNORE_SOFT_TISSUE: Uint8Array = (() => {
  const t = new Uint8Array(256);
  t[Label.SoftTissue] = 1;
  return t;
})();

/**
 * Soft tissue and the periodontal ligament: the blade of an elevator slides into the virtual
 * ligament space around the roots (Binya, 9/12/2026, question 69).
 */
export const IGNORE_LIGAMENT: Uint8Array = (() => {
  const t = IGNORE_SOFT_TISSUE.slice();
  t[Label.Pdl38] = 1;
  return t;
})();

/** True when the point (mm) is inside hard matter (soft tissue ignored). */
export function isSolidAt(
  vol: VoxelVolume,
  p: Vec3,
  ignore: Uint8Array = IGNORE_SOFT_TISSUE,
): boolean {
  return sampleDensity(vol, p[0], p[1], p[2], ignore) > ISO;
}

/**
 * Where an instrument moving along `axis` meets matter, on the line through `p`: back off from
 * `p` (against the axis) until outside matter, at least `minBackMm`, then march forward. The
 * instrument comes from outside, so a wall in the way is met first. Null if no free space is
 * found within `maxBackMm`.
 */
export function axialEntry(
  vol: VoxelVolume,
  p: Vec3,
  axis: Vec3,
  minBackMm: number,
  maxBackMm = 40,
  ignore: Uint8Array = IGNORE_SOFT_TISSUE,
): Vec3 | null {
  const at = (d: number): Vec3 => [p[0] - axis[0] * d, p[1] - axis[1] * d, p[2] - axis[2] * d];
  let back = minBackMm;
  while (isSolidAt(vol, at(back), ignore)) {
    back += vol.spacing;
    if (back > maxBackMm) return null;
  }
  // March well past p: while the button is held, p stays put and the cut goes deeper.
  const hit = raycastVolume(vol, at(back), axis, back + maxBackMm, ignore);
  return hit ? hit.point : p;
}

export interface RayHit {
  point: Vec3;
  distance: number;
  label: number;
}

export function raycastVolume(
  vol: VoxelVolume,
  origin: Vec3,
  dir: Vec3,
  maxDist = 500,
  ignore: Uint8Array = IGNORE_SOFT_TISSUE,
): RayHit | null {
  // Clip the ray to the volume box.
  const lo: Vec3 = [...vol.origin];
  const hi: Vec3 = [
    vol.origin[0] + (vol.nx - 1) * vol.spacing,
    vol.origin[1] + (vol.ny - 1) * vol.spacing,
    vol.origin[2] + (vol.nz - 1) * vol.spacing,
  ];
  let t0 = 0;
  let t1 = maxDist;
  for (let a = 0; a < 3; a++) {
    const o = origin[a] as number;
    const d = dir[a] as number;
    if (Math.abs(d) < 1e-12) {
      if (o < (lo[a] as number) || o > (hi[a] as number)) return null;
      continue;
    }
    let ta = ((lo[a] as number) - o) / d;
    let tb = ((hi[a] as number) - o) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
  }
  if (t0 > t1) return null;
  const step = vol.spacing * 0.5;
  const at = (t: number) =>
    sampleDensity(
      vol,
      origin[0] + dir[0] * t,
      origin[1] + dir[1] * t,
      origin[2] + dir[2] * t,
      ignore,
    );
  let prevT = t0;
  for (let t = t0; t <= t1; t += step) {
    if (at(t) > ISO) {
      let a = prevT;
      let b = t;
      for (let it = 0; it < 8; it++) {
        const m = 0.5 * (a + b);
        if (at(m) > ISO) b = m;
        else a = m;
      }
      const point: Vec3 = [origin[0] + dir[0] * b, origin[1] + dir[1] * b, origin[2] + dir[2] * b];
      const [i, j, k] = vol.worldToVoxel(point);
      return { point, distance: b, label: vol.labelAt(i, j, k) };
    }
    prevT = t;
  }
  return null;
}
