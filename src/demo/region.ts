/**
 * Ball-bur paths over a given region of bone (demo): the bone that stops the head of the
 * contra-angle before the end of a section (« abaisser la corticale vestibulaire », Binya
 * 8/12/2026), or the bone in the way of a root pulled out (the inter-radicular septum).
 * Pure functions: they read the volume, never change it.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import type { BurShape } from '../sim/bur';
import { CLEAR_37, CLEAR_CANAL, PLUNGE_MM, clearance, type Pass, type PathPoint } from './paths';

const SOLID = 127.5;
/** Sampling step along the axis (mm): half a voxel. */
const STEP = 0.125;
/** Points of a pass farther apart than this many grid cells start a new pass (the bur lifts). */
const ADJACENT_CELLS = 1.5;

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
function basis(a: Vec3): [Vec3, Vec3] {
  const e1 = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
  return [e1, cross(a, e1)];
}
// The virtual ligament space (question 69) is drawn as bone: cleared as bone.
const isBone = (vol: VoxelVolume, n: number) =>
  (vol.labels[n] === Label.Cortical ||
    vol.labels[n] === Label.Cancellous ||
    vol.labels[n] === Label.Pdl38) &&
  (vol.density[n] as number) > SOLID;
const centreOf = (vol: VoxelVolume, n: number): Vec3 => {
  const i = n % vol.nx;
  const j = Math.floor(n / vol.nx) % vol.ny;
  const k = Math.floor(n / (vol.nx * vol.ny));
  return [
    vol.origin[0] + i * vol.spacing,
    vol.origin[1] + j * vol.spacing,
    vol.origin[2] + k * vol.spacing,
  ];
};

/** Head of the contra-angle (see headStop in tools/instrumentPose.ts). */
export interface HeadShape {
  /** Bur tip to the face of the head (mm). */
  reachMm: number;
  radiusMm: number;
  /** Behind the face (mm): the head's own body, checked by the head stop too. */
  backMm: number;
  /** Room left in front of the face at the deepest pose (mm). */
  frontMm: number;
}

/**
 * Bone voxels (indices) inside the head of the contra-angle, or just in front of it, when the bur
 * is at each of `poses`: what the head stop meets. Bone only: the teeth are never cut away for
 * the head, so a pose the teeth stop stays out of reach.
 */
export function headRegion(vol: VoxelVolume, poses: PathPoint[], head: HeadShape): number[] {
  const out = new Set<number>();
  const h = vol.spacing;
  const R = head.radiusMm;
  for (const p of poses) {
    const a = unit(p.axis);
    const face = add(p.tip, a, -head.reachMm);
    const t0 = -head.backMm;
    const t1 = head.frontMm;
    // Bounding box of the cylinder.
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of [t0, t1])
      for (let q = 0; q < 3; q++) {
        const c = face[q]! + a[q]! * t;
        const ext = R * Math.sqrt(Math.max(0, 1 - a[q]! * a[q]!));
        lo[q] = Math.min(lo[q]!, c - ext);
        hi[q] = Math.max(hi[q]!, c + ext);
      }
    const [i0, j0, k0] = vol.worldToVoxel(lo).map((v) => Math.max(0, v));
    const [i1, j1, k1] = vol.worldToVoxel(hi);
    for (let k = k0!; k <= Math.min(vol.nz - 1, k1! + 1); k++)
      for (let j = j0!; j <= Math.min(vol.ny - 1, j1! + 1); j++)
        for (let i = i0!; i <= Math.min(vol.nx - 1, i1! + 1); i++) {
          const n = vol.index(i, j, k);
          if (!isBone(vol, n)) continue;
          const d = sub(
            [vol.origin[0] + i * h, vol.origin[1] + j * h, vol.origin[2] + k * h],
            face,
          );
          const t = dot(d, a);
          if (t < t0 || t > t1) continue;
          const r2 = dot(d, d) - t * t;
          if (r2 <= R * R) out.add(n);
        }
  }
  return [...out];
}

/**
 * Ball-bur passes that take `region` away, top-down along the direction of advance `axis`: the
 * bone above the region, on the way of the ball, is taken with it (the bone is lowered, not
 * undercut). Layers `passDepthMm` thick, each swept over a grid of cells (a few tenths of the
 * ball apart), cell by cell down to the deepest point of the region in the cell; points too close
 * to the 37 or the canal, or out of the instrument's reach, are left out. Points far apart start
 * a new pass (the bur is lifted between them).
 */
export function regionPasses(
  vol: VoxelVolume,
  region: number[],
  o: {
    ballRadiusMm: number;
    passDepthMm: number;
    axis: Vec3;
    /** Axis of the hand with the ball at `p`; absent: `axis` everywhere. */
    axisAt?: (p: Vec3) => Vec3;
    reachable?: (p: PathPoint) => boolean;
  },
): Pass[] {
  const u = unit(o.axis);
  const [e1, e2] = basis(u);
  const r = o.ballRadiusMm;
  const ball: BurShape = { kind: 'ball', radius: r, length: 2 * r };
  // The region and the bone above it along the axis, up to the first voxel that is not bone.
  const all = new Set<number>(region.filter((n) => isBone(vol, n)));
  for (const n of [...all]) {
    const c = centreOf(vol, n);
    for (let s = STEP; s <= 20; s += STEP) {
      const [i, j, k] = vol.worldToVoxel(add(c, u, -s));
      if (!vol.inBounds(i, j, k)) break;
      const m = vol.index(i, j, k);
      if (m === n) continue;
      if (!isBone(vol, m)) break;
      all.add(m);
    }
  }
  if (!all.size) return [];
  const g = 0.75 * r;
  type Cell = { x: number; y: number; deep: number; c: Vec3 };
  let zMin = Infinity;
  let zMax = -Infinity;
  const pts = [...all].map((n) => {
    const c = centreOf(vol, n);
    const z = dot(c, u);
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
    return { c, z, x: Math.round(dot(c, e1) / g), y: Math.round(dot(c, e2) / g) };
  });
  const passes: Pass[] = [];
  for (let z0 = zMin; z0 <= zMax; z0 += o.passDepthMm) {
    const cells = new Map<string, Cell>();
    for (const p of pts) {
      if (p.z < z0 || p.z >= z0 + o.passDepthMm) continue;
      const key = `${p.x},${p.y}`;
      const cell = cells.get(key);
      if (!cell) cells.set(key, { x: p.x, y: p.y, deep: p.z, c: p.c });
      else if (p.z > cell.deep) cell.deep = p.z;
    }
    // Serpentine: rows along e1, every other one reversed.
    const rows = new Map<number, Cell[]>();
    for (const c of cells.values()) rows.set(c.y, [...(rows.get(c.y) ?? []), c]);
    const ys = [...rows.keys()].sort((a, b) => a - b);
    const order: Cell[] = [];
    ys.forEach((y, i) => {
      const row = rows.get(y)!.sort((a, b) => a.x - b.x);
      order.push(...(i % 2 ? row.reverse() : row));
    });
    let cur: PathPoint[] = [];
    let last: Cell | null = null;
    const flush = () => {
      if (cur.length) passes.push({ points: cur });
      cur = [];
    };
    for (const cell of order) {
      // Ball centre: in the cell, its bottom a little past the deepest bone of the cell.
      const tipDepth = cell.deep + 0.3 * r;
      const lateral = add(add([0, 0, 0], e1, cell.x * g), e2, cell.y * g);
      const centre = add(lateral, u, tipDepth - r);
      const axis = o.axisAt ? unit(o.axisAt(centre)) : u;
      const pose: PathPoint = { tip: add(centre, axis, r), axis, ball: r };
      let ok = clearance(vol, ball, pose, [Label.Canal], CLEAR_CANAL) >= CLEAR_CANAL;
      for (let s = 0; ok && s <= PLUNGE_MM; s += 0.5)
        ok =
          clearance(vol, ball, { tip: add(pose.tip, axis, -s), axis }, [Label.Tooth37], CLEAR_37) >=
          CLEAR_37 + 0.25;
      if (ok && o.reachable) ok = o.reachable(pose);
      if (!ok) {
        flush();
        last = null;
        continue;
      }
      if (last && Math.hypot(cell.x - last.x, cell.y - last.y) > ADJACENT_CELLS) flush();
      cur.push(pose);
      last = cell;
    }
    flush();
  }
  return passes;
}

/**
 * The head stop of `headStop` (tools/instrumentPose.ts), on the volume with `removed` taken away:
 * the head can come `frontMm` further without meeting hard matter.
 */
function headClear(vol: VoxelVolume, p: PathPoint, head: HeadShape, removed: Set<number>): boolean {
  const a = unit(p.axis);
  const [e1, e2] = basis(a);
  const face = add(p.tip, a, -head.reachMm);
  for (const r of [head.radiusMm, head.radiusMm * 0.6])
    for (let q = 0; q < 12; q++) {
      const ang = (q / 12) * 2 * Math.PI + (r === head.radiusMm ? 0 : Math.PI / 12);
      const s0 = add(add(face, e1, r * Math.cos(ang)), e2, r * Math.sin(ang));
      for (let t = -head.backMm; t <= head.frontMm; t += STEP) {
        const [i, j, k] = vol.worldToVoxel(add(s0, a, t));
        if (!vol.inBounds(i, j, k)) continue;
        const n = vol.index(i, j, k);
        if ((vol.density[n] as number) <= SOLID || removed.has(n)) continue;
        const lab = vol.labels[n];
        if (lab !== Label.Air && lab !== Label.SoftTissue) return false;
      }
    }
  return true;
}

/**
 * Widens `region` until the ball can reach all of it: the bone that would stop the head of the
 * contra-angle holding the ball, at the points of the region's passes, joins the region (the bone
 * is lowered in a bevel, not undercut). At most `rounds` widenings.
 */
export function bevelForBall(
  vol: VoxelVolume,
  region: number[],
  o: { ballRadiusMm: number; passDepthMm: number; axis: Vec3; head: HeadShape; rounds?: number },
): number[] {
  const all = new Set(region);
  for (let round = 0; round < (o.rounds ?? 6); round++) {
    const passes = regionPasses(vol, [...all], o);
    // What the passes take: the region and the bone above it (regionPasses' own closure),
    // approximated by the voxels within the ball of each point.
    const removed = new Set(all);
    const r = o.ballRadiusMm;
    for (const p of passes)
      for (const q of p.points) {
        const c = add(q.tip, q.axis, -r);
        const n = Math.ceil(r / vol.spacing);
        const [ci, cj, ck] = vol.worldToVoxel(c);
        for (let k = ck - n; k <= ck + n; k++)
          for (let j = cj - n; j <= cj + n; j++)
            for (let i = ci - n; i <= ci + n; i++) {
              if (!vol.inBounds(i, j, k)) continue;
              const m = vol.index(i, j, k);
              const d = sub(centreOf(vol, m), c);
              if (dot(d, d) <= r * r && isBone(vol, m)) removed.add(m);
            }
      }
    const blocked = passes
      .flatMap((p) => p.points)
      .filter((q) => !headClear(vol, q, o.head, removed));
    if (!blocked.length) break;
    const before = all.size;
    for (const n of headRegion(vol, blocked, o.head)) if (!removed.has(n)) all.add(n);
    for (const n of removed) all.add(n);
    if (all.size === before) break;
  }
  return [...all];
}
