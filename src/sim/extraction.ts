/**
 * Extraction of the luxated parts of the 38 with forceps (M2c, Spec §8.3 "Rétention"): a part
 * comes out only if it can slide along the pull direction without meeting bone, the 37 or
 * another part of the 38 (an undercut blocks it). Pure geometry, testable without WebGL.
 *
 * The sweep starts from the part's seat (where it was before the luxation): the 1 mm luxation
 * displacement is drawn, not used here.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { LuxatedPart } from './luxation';

const SOLID = 127;

export type Obstacle = 'bone' | 'tooth37' | 'tooth38';

export type ExitResult =
  | { status: 'free' }
  /** `atMm`: how far the part slides before it is stopped; `at`: a central contact point. */
  | { status: 'blocked'; by: Obstacle; atMm: number; at: Vec3 };

export interface ExitParams {
  /** Length of the path tested (mm): enough to leave the socket. */
  sweepMm: number;
  /** A part is stopped when more than this share of its surface voxels hits one structure… */
  blockFraction: number;
  /** …and at least this many (one-voxel grazes are rounding, not undercuts). */
  minBlockVoxels: number;
  /** Ignore the bone: would the part come out once the bone in the way is removed? */
  ignoreBone?: boolean;
}

const surfaceCache = new WeakMap<LuxatedPart, Int32Array>();

/** Indices (in the part's own grid) of its solid voxels with an empty face neighbour. */
export function partSurface(part: LuxatedPart): Int32Array {
  const cached = surfaceCache.get(part);
  if (cached) return cached;
  const [nx, ny, nz] = part.dims;
  const solid = (i: number, j: number, k: number) =>
    i >= 0 &&
    j >= 0 &&
    k >= 0 &&
    i < nx &&
    j < ny &&
    k < nz &&
    (part.density[i + nx * (j + ny * k)] as number) > SOLID;
  const out: number[] = [];
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (!solid(i, j, k)) continue;
        if (
          !solid(i - 1, j, k) ||
          !solid(i + 1, j, k) ||
          !solid(i, j - 1, k) ||
          !solid(i, j + 1, k) ||
          !solid(i, j, k - 1) ||
          !solid(i, j, k + 1)
        )
          out.push(i + nx * (j + ny * k));
      }
  const r = Int32Array.from(out);
  surfaceCache.set(part, r);
  return r;
}

/** World position of voxel `q` of a part, at displacement `offset`. */
function voxelWorld(part: LuxatedPart, q: number, offset: Vec3): Vec3 {
  const [nx, ny] = part.dims;
  const i = q % nx;
  const j = Math.floor(q / nx) % ny;
  const k = Math.floor(q / (nx * ny));
  return [
    part.origin[0] + i * part.spacing + offset[0],
    part.origin[1] + j * part.spacing + offset[1],
    part.origin[2] + k * part.spacing + offset[2],
  ];
}

/** Is the world point inside a solid voxel of the part (drawn at `offset`)? */
function partSolidAt(part: LuxatedPart, p: Vec3, offset: Vec3): boolean {
  const h = part.spacing;
  const i = Math.round((p[0] - offset[0] - part.origin[0]) / h);
  const j = Math.round((p[1] - offset[1] - part.origin[1]) / h);
  const k = Math.round((p[2] - offset[2] - part.origin[2]) / h);
  const [nx, ny, nz] = part.dims;
  if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return false;
  return (part.density[i + nx * (j + ny * k)] as number) > SOLID;
}

function obstacleOf(label: number): Obstacle | null {
  if (label === Label.Cortical || label === Label.Cancellous) return 'bone';
  if (label === Label.Tooth37) return 'tooth37';
  if (label === Label.Enamel38 || label === Label.Dentin38 || label === Label.Pulp38)
    return 'tooth38';
  return null; // ligament, soft tissue, canal, air: no resistance to the pull
}

/**
 * Can `part` slide out along `dir` (unit, the pull)? Obstacles: hard matter of the volume, and
 * the other luxated parts where they are drawn.
 */
export function exitPath(
  vol: VoxelVolume,
  part: LuxatedPart,
  dir: Vec3,
  others: readonly { part: LuxatedPart; offset: Vec3 }[],
  p: ExitParams,
): ExitResult {
  const surf = partSurface(part);
  const limit = Math.max(p.minBlockVoxels, p.blockFraction * surf.length);
  const step = vol.spacing / 2;
  for (let s = step; s <= p.sweepMm; s += step) {
    const off: Vec3 = [dir[0] * s, dir[1] * s, dir[2] * s];
    const hits: Record<Obstacle, number> = { bone: 0, tooth37: 0, tooth38: 0 };
    let n = 0;
    const c: Vec3 = [0, 0, 0];
    for (const q of surf) {
      const w = voxelWorld(part, q, off);
      const [i, j, k] = vol.worldToVoxel(w);
      let by: Obstacle | null = null;
      if (vol.inBounds(i, j, k)) {
        const idx = vol.index(i, j, k);
        if ((vol.density[idx] as number) > SOLID) by = obstacleOf(vol.labels[idx] as number);
        if (by === 'bone' && p.ignoreBone) by = null;
      }
      if (!by) for (const o of others) if (partSolidAt(o.part, w, o.offset)) by = 'tooth38';
      if (by) {
        hits[by]++;
        n++;
        c[0] += w[0];
        c[1] += w[1];
        c[2] += w[2];
      }
    }
    const by = (Object.keys(hits) as Obstacle[]).reduce((a, b) => (hits[b] > hits[a] ? b : a));
    // Each obstacle on its own: grazes of several structures do not add up to an undercut.
    if (hits[by] > limit) {
      // The contact with the main obstacle nearest to the centre of the contacts (the centre
      // itself may lie in the empty seat, under a curved contact patch).
      const m: Vec3 = [c[0] / n, c[1] / n, c[2] / n];
      let at: Vec3 = m;
      let bestD = Infinity;
      for (const q of surf) {
        const w = voxelWorld(part, q, off);
        const [i, j, k] = vol.worldToVoxel(w);
        if (!vol.inBounds(i, j, k)) continue;
        const idx = vol.index(i, j, k);
        const o =
          (vol.density[idx] as number) > SOLID ? obstacleOf(vol.labels[idx] as number) : null;
        if (o !== by) continue;
        const d = (w[0] - m[0]) ** 2 + (w[1] - m[1]) ** 2 + (w[2] - m[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          at = w;
        }
      }
      return { status: 'blocked', by, atMm: s, at };
    }
  }
  return { status: 'free' };
}

/**
 * The luxated part between the beaks of the forceps: the first one met by the beaks coming in
 * along `axis` (on the segment from `lengthMm` behind the tip `p` to `p`, within `maxMm` of
 * it). -1 if none.
 */
export function partNear(
  parts: readonly { part: LuxatedPart; offset: Vec3 }[],
  p: Vec3,
  axis: Vec3,
  lengthMm: number,
  maxMm: number,
): number {
  let best = -1;
  let bestT = Infinity;
  const r2 = maxMm * maxMm;
  const a: Vec3 = [p[0] - axis[0] * lengthMm, p[1] - axis[1] * lengthMm, p[2] - axis[2] * lengthMm];
  parts.forEach(({ part, offset }, n) => {
    const [nx, ny, nz] = part.dims;
    const h = part.spacing;
    // Box test first.
    for (let c = 0; c < 3; c++) {
      const lo = (part.origin[c] as number) + (offset[c] as number) - maxMm;
      const hi = lo + ([nx, ny, nz][c] as number) * h + 2 * maxMm;
      if (
        Math.max(p[c] as number, a[c] as number) < lo ||
        Math.min(p[c] as number, a[c] as number) > hi
      )
        return;
    }
    for (const q of partSurface(part)) {
      const w = voxelWorld(part, q, offset);
      // Distance to the segment [a, p].
      const t = Math.max(
        0,
        Math.min(
          lengthMm,
          (w[0] - a[0]) * axis[0] + (w[1] - a[1]) * axis[1] + (w[2] - a[2]) * axis[2],
        ),
      );
      const d =
        (w[0] - a[0] - axis[0] * t) ** 2 +
        (w[1] - a[1] - axis[1] * t) ** 2 +
        (w[2] - a[2] - axis[2] * t) ** 2;
      if (d <= r2 && t < bestT) {
        bestT = t;
        best = n;
      }
    }
  });
  return best;
}

/** Is there a solid voxel of the 38 (still in the volume) within `maxMm` of `p`? */
export function toothNear(vol: VoxelVolume, p: Vec3, maxMm: number): boolean {
  const [ci, cj, ck] = vol.worldToVoxel(p);
  const r = Math.ceil(maxMm / vol.spacing);
  for (let k = ck - r; k <= ck + r; k++)
    for (let j = cj - r; j <= cj + r; j++)
      for (let i = ci - r; i <= ci + r; i++) {
        if (!vol.inBounds(i, j, k)) continue;
        if ((i - ci) ** 2 + (j - cj) ** 2 + (k - ck) ** 2 > r * r) continue;
        const idx = vol.index(i, j, k);
        if (
          (vol.density[idx] as number) > SOLID &&
          obstacleOf(vol.labels[idx] as number) === 'tooth38'
        )
          return true;
      }
  return false;
}
