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

/**
 * Rigid motion of a part pulled out with forceps: it turns about the centre of curvature of its
 * roots, `centre`, by `k` radians per mm, so that a curved root follows its own curve out of its
 * socket (distal rotation, Binya's answer to question 51). A pull that departs from the way out
 * along that curve (`exit`) adds the difference as a slide. A straight part just slides.
 */
export interface PartArc {
  centre: Vec3;
  /** Rotation axis (unit): turning about it moves the part back along its curve. */
  axis: Vec3;
  /** Curvature of the part's centreline (1/mm). */
  k: number;
  /** Way out along the part's own curve at its coronal end (unit). */
  exit: Vec3;
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const crossV = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * Pull of the forceps (Binya, 8/12/2026: the extraction axis is at right angles to the handle):
 * the drag `drag` (world), without its part along the unit `handle`. A drag along the handle
 * takes the way of `fallback` (e.g. towards the viewer); failing both, any direction across it.
 */
export function pullAcrossHandle(handle: Vec3, drag: Vec3, fallback: Vec3): Vec3 {
  const across = (v: Vec3): Vec3 | null => {
    const k = dot3(v, handle);
    const p: Vec3 = [v[0] - handle[0] * k, v[1] - handle[1] * k, v[2] - handle[2] * k];
    return Math.hypot(p[0], p[1], p[2]) > 1e-6 * (Math.hypot(v[0], v[1], v[2]) || 1)
      ? unit(p)
      : null;
  };
  const t: Vec3 = Math.abs(handle[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return across(drag) ?? across(fallback) ?? (across(t) as Vec3);
}

/** Rotation matrix (row-major) of `angle` radians about the unit `axis`. */
export function rotationMatrix(axis: Vec3, angle: number): number[] {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c,
    t * x * y - s * z,
    t * x * z + s * y,
    t * x * y + s * z,
    t * y * y + c,
    t * y * z - s * x,
    t * x * z - s * y,
    t * y * z + s * x,
    t * z * z + c,
  ];
}

/** Where the seat point `w` of a part is once pulled `s` mm along `dir` (see PartArc). */
export function arcMove(arc: PartArc | null, dir: Vec3, s: number): (w: Vec3) => Vec3 {
  if (!arc || arc.k === 0) return (w) => [w[0] + dir[0] * s, w[1] + dir[1] * s, w[2] + dir[2] * s];
  const m = rotationMatrix(arc.axis, arc.k * s);
  const [cx, cy, cz] = arc.centre;
  const tx = (dir[0] - arc.exit[0]) * s;
  const ty = (dir[1] - arc.exit[1]) * s;
  const tz = (dir[2] - arc.exit[2]) * s;
  return (w) => {
    const x = w[0] - cx;
    const y = w[1] - cy;
    const z = w[2] - cz;
    return [
      cx + (m[0] as number) * x + (m[1] as number) * y + (m[2] as number) * z + tx,
      cy + (m[3] as number) * x + (m[4] as number) * y + (m[5] as number) * z + ty,
      cz + (m[6] as number) * x + (m[7] as number) * y + (m[8] as number) * z + tz,
    ];
  };
}

/** Solve the 3x3 system `a x = b` (Cramer); null if singular. */
function solve3(a: number[], b: Vec3): Vec3 | null {
  const det = (m: number[]) =>
    (m[0] as number) * ((m[4] as number) * (m[8] as number) - (m[5] as number) * (m[7] as number)) -
    (m[1] as number) * ((m[3] as number) * (m[8] as number) - (m[5] as number) * (m[6] as number)) +
    (m[2] as number) * ((m[3] as number) * (m[7] as number) - (m[4] as number) * (m[6] as number));
  const d = det(a);
  if (Math.abs(d) < 1e-9) return null;
  const col = (c: number) => {
    const m = a.slice();
    for (let r = 0; r < 3; r++) m[3 * r + c] = b[r] as number;
    return det(m) / d;
  };
  return [col(0), col(1), col(2)];
}

/** Share of a part below the cervical plane for it to be a root (or carry one) to follow. */
const ROOT_FRACTION = 0.3;

/**
 * Curve of the root portion of a part (below the cervical plane of the tooth, `cej` and the
 * occlusal unit `toothAxis`): centroids of 0.5 mm slices across the tooth axis, fitted with a
 * parabola. Null for a part with less than `minRootMm` of root, or with less than 30 % of it
 * below that plane (a crown fragment, even cut obliquely: its edge is not a root to follow), or
 * straight roots: it slides out.
 */
export function partArc(
  part: LuxatedPart,
  cej: Vec3,
  toothAxis: Vec3,
  minRootMm = 4,
): PartArc | null {
  const a: Vec3 = unit([-toothAxis[0], -toothAxis[1], -toothAxis[2]]); // towards the apex
  const t0: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = unit(crossV(a, t0));
  const e2 = crossV(a, e1);
  const BIN = 0.5;
  const bins = new Map<number, { n: number; s: number; q1: number; q2: number }>();
  let solid = 0;
  let below = 0;
  const [nx, ny, nz] = part.dims;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if ((part.density[i + nx * (j + ny * k)] as number) <= SOLID) continue;
        const d: Vec3 = [
          part.origin[0] + i * part.spacing - cej[0],
          part.origin[1] + j * part.spacing - cej[1],
          part.origin[2] + k * part.spacing - cej[2],
        ];
        const s = dot3(d, a);
        solid++;
        if (s < 0) continue;
        below++;
        const b = Math.floor(s / BIN);
        const e = bins.get(b) ?? { n: 0, s: 0, q1: 0, q2: 0 };
        e.n++;
        e.s += s;
        e.q1 += dot3(d, e1);
        e.q2 += dot3(d, e2);
        bins.set(b, e);
      }
  const rows = [...bins.values()].map((e) => ({
    w: e.n,
    s: e.s / e.n,
    q1: e.q1 / e.n,
    q2: e.q2 / e.n,
  }));
  if (rows.length < 3 || below < ROOT_FRACTION * solid) return null;
  const s0 = Math.min(...rows.map((r) => r.s));
  const s1 = Math.max(...rows.map((r) => r.s));
  if (s1 - s0 < minRootMm) return null;
  // Weighted least squares: q(s) = c0 + c1 (s - s0) + c2 (s - s0)^2, for each lateral component.
  const m = new Array<number>(9).fill(0);
  const b1: Vec3 = [0, 0, 0];
  const b2: Vec3 = [0, 0, 0];
  for (const r of rows) {
    const x = r.s - s0;
    const p = [1, x, x * x];
    for (let u = 0; u < 3; u++) {
      for (let v = 0; v < 3; v++)
        m[3 * u + v] = (m[3 * u + v] as number) + r.w * (p[u] as number) * (p[v] as number);
      b1[u] = (b1[u] as number) + r.w * (p[u] as number) * r.q1;
      b2[u] = (b2[u] as number) + r.w * (p[u] as number) * r.q2;
    }
  }
  const c1 = solve3(m, b1);
  const c2 = solve3(m, b2);
  if (!c1 || !c2) return null;
  const vec = (u: number, v: number): Vec3 => [
    e1[0] * u + e2[0] * v,
    e1[1] * u + e2[1] * v,
    e1[2] * u + e2[2] * v,
  ];
  // Tangent (towards the apex) and curvature vector at the coronal end.
  const tg = unit([
    a[0] + vec(c1[1], c2[1])[0],
    a[1] + vec(c1[1], c2[1])[1],
    a[2] + vec(c1[1], c2[1])[2],
  ]);
  const kv = vec(2 * c1[2], 2 * c2[2]);
  const kt = dot3(kv, tg);
  const kp: Vec3 = [kv[0] - kt * tg[0], kv[1] - kt * tg[1], kv[2] - kt * tg[2]];
  const k = Math.hypot(kp[0], kp[1], kp[2]);
  if (k < 1e-4) return null;
  const mdir: Vec3 = [kp[0] / k, kp[1] / k, kp[2] / k];
  const off = vec(c1[0], c2[0]);
  const x0: Vec3 = [
    cej[0] + a[0] * s0 + off[0],
    cej[1] + a[1] * s0 + off[1],
    cej[2] + a[2] * s0 + off[2],
  ];
  return {
    centre: [x0[0] + mdir[0] / k, x0[1] + mdir[1] / k, x0[2] + mdir[2] / k],
    // Turning about m x t moves the part back along its own curve (towards its coronal end).
    axis: unit(crossV(mdir, tg)),
    k,
    exit: [-tg[0], -tg[1], -tg[2]],
  };
}

export interface ExitParams {
  /** Length of the path tested (mm): enough to leave the socket. */
  sweepMm: number;
  /** A part is stopped when more than this share of its surface voxels hits one structure… */
  blockFraction: number;
  /** …and at least this many (one-voxel grazes are rounding, not undercuts). */
  minBlockVoxels: number;
  /**
   * Bone the luxation pushes aside (mm³): a part whose path meets no more bone than this comes
   * out, the socket dilated (Binya, 9/12/2026, question 68). Absent: none.
   */
  yieldBoneMm3?: number;
  /** Ignore the bone: would the part come out once the bone in the way is removed? */
  ignoreBone?: boolean;
  /** The part's own curve, if any: it turns while it comes out (see PartArc). */
  arc?: PartArc | null;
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
  // The bone met so far, each voxel once: while it is no more than yields, it does not hold.
  const yieldVoxels = (p.yieldBoneMm3 ?? 0) / vol.spacing ** 3;
  const boneMet = new Set<number>();
  for (let s = step; s <= p.sweepMm; s += step) {
    const move = arcMove(p.arc ?? null, dir, s);
    const at0: Vec3 = [0, 0, 0];
    const hits: Record<Obstacle, number> = { bone: 0, tooth37: 0, tooth38: 0 };
    let n = 0;
    const c: Vec3 = [0, 0, 0];
    for (const q of surf) {
      const w = move(voxelWorld(part, q, at0));
      const [i, j, k] = vol.worldToVoxel(w);
      let by: Obstacle | null = null;
      if (vol.inBounds(i, j, k)) {
        const idx = vol.index(i, j, k);
        if ((vol.density[idx] as number) > SOLID) by = obstacleOf(vol.labels[idx] as number);
        if (by === 'bone' && p.ignoreBone) by = null;
        if (by === 'bone' && yieldVoxels > 0) boneMet.add(idx);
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
    if (yieldVoxels > 0 && boneMet.size <= yieldVoxels) hits.bone = 0;
    const by = (Object.keys(hits) as Obstacle[]).reduce((a, b) => (hits[b] > hits[a] ? b : a));
    // Each obstacle on its own: grazes of several structures do not add up to an undercut.
    if (hits[by] > limit) {
      // The contact with the main obstacle nearest to the centre of the contacts (the centre
      // itself may lie in the empty seat, under a curved contact patch).
      const m: Vec3 = [c[0] / n, c[1] / n, c[2] / n];
      let at: Vec3 = m;
      let bestD = Infinity;
      for (const q of surf) {
        const w = move(voxelWorld(part, q, at0));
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
 * The matter in the way of `part` pulled out along `dir` (and its curve, `p.arc`): the voxels of
 * bone (indices in the volume, each once) and the number of voxels of the 37 its surface meets
 * over `p.sweepMm`. The bone is what an ostectomy for that path would have to remove.
 */
export function boneInPath(
  vol: VoxelVolume,
  part: LuxatedPart,
  dir: Vec3,
  p: { sweepMm: number; arc?: PartArc | null },
): { bone: number[]; tooth37: number } {
  const surf = partSurface(part);
  const bone = new Set<number>();
  const t37 = new Set<number>();
  const at0: Vec3 = [0, 0, 0];
  const step = vol.spacing / 2;
  for (let s = step; s <= p.sweepMm; s += step) {
    const move = arcMove(p.arc ?? null, dir, s);
    for (const q of surf) {
      const [i, j, k] = vol.worldToVoxel(move(voxelWorld(part, q, at0)));
      if (!vol.inBounds(i, j, k)) continue;
      const idx = vol.index(i, j, k);
      if ((vol.density[idx] as number) <= SOLID) continue;
      const o = obstacleOf(vol.labels[idx] as number);
      if (o === 'bone') bone.add(idx);
      else if (o === 'tooth37') t37.add(idx);
    }
  }
  return { bone: [...bone], tooth37: t37.size };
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

/**
 * Bone (mm³) that yields to the luxation on a part's way out (the socket dilates): a crown, as
 * measured on its way out (question 68); a root, which the elevator dilates its socket round,
 * more (Binya, 9/12/2026, question 71). A part with enamel in it is a crown.
 */
export function yieldBoneFor(
  part: LuxatedPart,
  x: { yieldBoneMm3: { value: number }; yieldBoneRootMm3: { value: number } },
): number {
  for (let i = 0; i < part.labels.length; i++)
    if (part.density[i] && part.labels[i] === Label.Enamel38) return x.yieldBoneMm3.value;
  return x.yieldBoneRootMm3.value;
}
