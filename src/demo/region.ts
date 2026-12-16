/**
 * Ball-bur paths over a given region of bone (demo): the bone that stops the head of the
 * contra-angle before the end of a section (« abaisser la corticale vestibulaire », Binya
 * 8/12/2026), or the bone in the way of a root pulled out (the inter-radicular septum).
 * Pure functions: they read the volume, never change it.
 */
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import tuning from '../../content/tuning.json';
import { SHANK_RADIUS_MM, type BurShape } from '../sim/bur';
import {
  CLEAR_37,
  CLEAR_CANAL,
  PLUNGE_MM,
  clearance,
  crownFrame,
  type Pass,
  type PathPoint,
} from './paths';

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

/**
 * Bone voxels (indices, the virtual ligament with them) that touch the crown of the 38 — a tooth
 * voxel at or above the enamel-cement junction (axis38.point, plane across axis38.direction) one
 * face away. What the ball must take for the bur to reach the junction with no bone left against
 * the crown (Binya, 9/12/2026).
 */
export function crownContactBone(
  vol: VoxelVolume,
  l: { axis38: { point: Vec3; direction: Vec3 } },
): number[] {
  const a = unit(l.axis38.direction);
  const c = l.axis38.point;
  const out = new Set<number>();
  const faces = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ] as const;
  for (let k = 0; k < vol.nz; k++)
    for (let j = 0; j < vol.ny; j++)
      for (let i = 0; i < vol.nx; i++) {
        const n = vol.index(i, j, k);
        const lab = vol.labels[n];
        if (lab !== Label.Enamel38 && lab !== Label.Dentin38 && lab !== Label.Pulp38) continue;
        if (dot(sub(vol.voxelToWorld(i, j, k), c), a) < 0) continue;
        for (const [di, dj, dk] of faces) {
          if (!vol.inBounds(i + di, j + dj, k + dk)) continue;
          const m = vol.index(i + di, j + dj, k + dk);
          if (isBone(vol, m)) out.add(m);
        }
      }
  return [...out];
}

/** Tooth the ball may cut as it runs along the crown (mm into it): a skin, not a bite. */
const CROWN_SKIN_MM = 0.15;
/**
 * Tilts of the bur tried round the crown (degrees off the hand's axis: away from the crown, then
 * along it), in order: ergonomics of the demo, not a clinical value. Past 30° the handpiece would
 * lie on the cheek or the tongue.
 */
const TILTS_DEG: [number, number][] = [
  [0, 0],
  [15, 0],
  [30, 0],
  [15, 15],
  [15, -15],
  [30, 15],
  [30, -15],
];
/** How far the ball comes down its axis to a point (mm): the lift of the demo's hand. */
const DESCENT_MM = 6;
/**
 * How far the coming-down ball may graze the crown (mm): under the contact the drawn bur is
 * allowed (tuning.drilling.penetrationMm, 0.35 mm), so it slides past without cutting.
 */
const DESCENT_SKIN_MM = 0.25;
/** Length of bur behind the ball checked for the neck (mm): up to the head (headStop). */
const NECK_MM = 10;

/**
 * Ball passes that take the bone against the crown (crownContactBone) down to the enamel-cement
 * junction, the ball running along the crown (Binya, 9/12/2026: « la fraise atteigne directement
 * la jonction émail-cément, sans laisser d'os en contact avec la couronne »). Each ball is laid
 * against the crown, off the tooth axis, over a point of that bone; balls a point already lies in
 * are not repeated. Rings round the crown, top down; the bur lifts between points far apart.
 * Points too close to the 37 or the canal, or out of reach, are left out.
 */
export function crownContactPasses(
  vol: VoxelVolume,
  l: CaseLandmarks,
  o: {
    ballRadiusMm: number;
    axisAt?: (p: Vec3) => Vec3;
    reachable?: (p: PathPoint) => boolean;
  },
): Pass[] {
  const a = unit(l.axis38.direction);
  const c0 = l.axis38.point;
  const fr = crownFrame(l);
  const r = o.ballRadiusMm;
  const h = vol.spacing;
  const ball: BurShape = { kind: 'ball', radius: r, length: 2 * r };
  const down: Vec3 = [-a[0], -a[1], -a[2]];
  const isTooth = (p: Vec3) => {
    const [i, j, k] = vol.worldToVoxel(p);
    if (!vol.inBounds(i, j, k)) return false;
    const n = vol.index(i, j, k);
    const lab = vol.labels[n];
    return (
      (lab === Label.Enamel38 || lab === Label.Dentin38 || lab === Label.Pulp38) &&
      (vol.density[n] as number) > SOLID
    );
  };
  /** How deep a ball centred at `c` goes into the crown (mm; ≤ 0: not at all). */
  const bite = (c: Vec3) => {
    let d = Infinity;
    const m = Math.ceil(r / h);
    for (let z = -m; z <= m; z++)
      for (let y = -m; y <= m; y++)
        for (let x = -m; x <= m; x++) {
          const e = Math.hypot(x, y, z) * h;
          if (e > r || e >= d) continue;
          if (isTooth([c[0] + x * h, c[1] + y * h, c[2] + z * h])) d = e;
        }
    return r - d;
  };
  const pts = crownContactBone(vol, l)
    .map((n) => {
      const p = centreOf(vol, n);
      const v = sub(p, c0);
      return { p, ht: dot(v, a), v };
    })
    .sort((x, y) => y.ht - x.ht);
  const centres: { c: Vec3; ht: number; th: number; pose: PathPoint }[] = [];
  // The neck and shank do not cut: against the crown's bulge (or the 37) they would stop the
  // bur. Their radius less the contact the drawn bur may have.
  const rn = Math.min(SHANK_RADIUS_MM, r) - tuning.drilling.penetrationMm.value;
  const neckOnTooth = (c: Vec3, axis: Vec3) => {
    const [e1, e2] = basis(axis);
    for (let s = r + h; s <= NECK_MM; s += h)
      for (let k = 0; k < 8; k++) {
        const w = add(
          add(add(c, axis, -s), e1, rn * Math.cos((k * Math.PI) / 4)),
          e2,
          rn * Math.sin((k * Math.PI) / 4),
        );
        const [i, j, kk] = vol.worldToVoxel(w);
        if (!vol.inBounds(i, j, kk)) continue;
        const lab = vol.labels[vol.index(i, j, kk)];
        if (
          lab === Label.Enamel38 ||
          lab === Label.Dentin38 ||
          lab === Label.Pulp38 ||
          lab === Label.Tooth37
        )
          return true;
      }
    return false;
  };
  /**
   * The ball at `c`, the bur along `base` or, if the head of the contra-angle stops there, tilted
   * so the head leans away from the crown (TILTS_DEG); null when none gets there.
   */
  const poseAt = (c: Vec3, base: Vec3, out: Vec3): PathPoint | null => {
    // Along the crown, sideways to `out` (round the axis).
    const side = unit(cross(base, out));
    for (const [deg, lat] of TILTS_DEG) {
      const t = Math.tan((deg * Math.PI) / 180);
      const tl = Math.tan((lat * Math.PI) / 180);
      const axis = unit(add(add(base, out, -t), side, tl));
      const pose: PathPoint = { tip: add(c, axis, r), axis, ball: r };
      if (clearance(vol, ball, pose, [Label.Canal], CLEAR_CANAL) < CLEAR_CANAL) return null;
      if (clearance(vol, ball, pose, [Label.Tooth37], CLEAR_37) < CLEAR_37 + 0.25) return null;
      if (neckOnTooth(c, axis)) continue;
      // The hand brings the ball in along its axis (DemoPlayer, lift): it must come down past
      // the bulge of the crown, not through it (the ball would have to cut the enamel).
      let free = true;
      for (let s2 = 0.5; free && s2 <= DESCENT_MM; s2 += 0.5)
        free = bite(add(c, axis, -s2)) <= DESCENT_SKIN_MM;
      if (!free) continue;
      if (!o.reachable || o.reachable(pose)) return pose;
    }
    return null;
  };
  const f1 = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));
  const f2 = cross(a, f1);
  for (const q of pts) {
    if (centres.some((b) => Math.hypot(...sub(q.p, b.c)) < r - h / 2)) continue;
    // Outward from the tooth axis, across it.
    const rad = sub(q.v, [a[0] * q.ht, a[1] * q.ht, a[2] * q.ht]);
    if (Math.hypot(...rad) < 1e-6) continue;
    const out = unit(rad);
    // Only the buccal half of the crown, distal included: never the lingual side, nor the
    // disto-lingual corner (the lingual plate and the lingual nerve just inside it, Spec §5; the
    // demo perforated the plate there).
    if (dot(out, fr.buccal) < 0) continue;
    // The point just inside the ball, then out until the ball only skins the crown.
    let c = add(q.p, out, r - h);
    for (let s = 0; s < 1.5 && bite(c) > CROWN_SKIN_MM; s += h / 2) c = add(c, out, h / 2);
    if (Math.hypot(...sub(q.p, c)) > r - h / 4) continue;
    const base = o.axisAt ? unit(o.axisAt(c)) : down;
    const pose = poseAt(c, base, out);
    if (!pose) continue;
    const v = sub(c, c0);
    centres.push({ c, ht: dot(v, a), th: Math.atan2(dot(v, f2), dot(v, f1)), pose });
  }
  // Rings 1 mm high, top down, each round the crown; the bur lifts across a gap.
  const rings = new Map<number, typeof centres>();
  for (const b of centres) {
    const k = Math.floor(b.ht);
    rings.set(k, [...(rings.get(k) ?? []), b]);
  }
  const passes: Pass[] = [];
  for (const k of [...rings.keys()].sort((x, y) => y - x)) {
    let cur: PathPoint[] = [];
    let last: Vec3 | null = null;
    for (const b of rings.get(k)!.sort((x, y) => x.th - y.th)) {
      if (last && Math.hypot(...sub(b.c, last)) > 2 * r && cur.length) {
        passes.push({ points: cur });
        cur = [];
      }
      cur.push(b.pose);
      last = b.c;
    }
    if (cur.length) passes.push({ points: cur });
  }
  return passes;
}
