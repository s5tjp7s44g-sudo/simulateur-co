/**
 * Roots of the « Démo du geste » (Binya, 8/12/2026): the roots are taken out one by one, the
 * distal first along its axis, then the mesial one tipped into the distal socket (question 66).
 * - rootLeverPoint: where the straight elevator goes in for a root, between it and the bone;
 * - rootExit: the way out of a luxated root that the 37 and the other parts leave free, with the
 *   least bone in its way, never through the lingual cortex when another way exists.
 * Pure functions: they read the volume, never change it.
 */
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import { boneInPath, exitPath, type PartArc } from '../sim/extraction';
import { TOOTH38_LABELS } from '../sim/fragments';
import type { LuxatedPart } from '../sim/luxation';
import { crownFrame, type PathPoint } from './paths';

const SOLID = 127.5;
const STEP = 0.125;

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
const at = (vol: VoxelVolume, p: Vec3): number => {
  const [i, j, k] = vol.worldToVoxel(p);
  return vol.inBounds(i, j, k) ? vol.index(i, j, k) : -1;
};
const solid = (vol: VoxelVolume, n: number) => n >= 0 && (vol.density[n] as number) > SOLID;
const isTooth38 = (vol: VoxelVolume, n: number) =>
  solid(vol, n) && TOOTH38_LABELS[vol.labels[n] as number] === 1;
const isBone = (vol: VoxelVolume, n: number) =>
  solid(vol, n) && (vol.labels[n] === Label.Cortical || vol.labels[n] === Label.Cancellous);

/**
 * Where the straight elevator goes in for a root: just off its outer face (distal face for the
 * distal root, buccal face for the mesial one, away from the 37), at the first depth below the
 * cervical plane where bone stands within 1.5 mm of it; the blade goes down along the tooth
 * axis, tilted along the root face past the 37 where it stands over the root (`comeInClear`). The roots are told apart by the side of the tooth's centre they lie on (mesio-distally).
 */
export function rootLeverPoint(
  vol: VoxelVolume,
  l: CaseLandmarks,
  root: 'mesial' | 'distal',
  o: { axisAt?: (p: Vec3) => Vec3 } = {},
): PathPoint | null {
  const f = crownFrame(l);
  const down: Vec3 = [-f.axis[0], -f.axis[1], -f.axis[2]];
  const face = root === 'distal' ? f.distal : f.buccal;
  // The blade slides along the root face: held as the hand comes (`axisAt`), less what would
  // take it off the face; else straight down the tooth.
  const blade = (p: Vec3): Vec3 => {
    if (!o.axisAt) return down;
    const a = o.axisAt(p);
    const k = a[0] * face[0] + a[1] * face[1] + a[2] * face[2];
    const r = unit([a[0] - k * face[0], a[1] - k * face[1], a[2] - k * face[2]]);
    return r[0] * down[0] + r[1] * down[1] + r[2] * down[2] > 0 ? r : down;
  };
  for (let h = 1.5; h <= 8; h += 0.5) {
    // The root's centre at this depth: tooth voxels of a slab across the axis, on its side.
    const c0 = add(f.centre, down, h);
    let n = 0;
    const sum: Vec3 = [0, 0, 0];
    for (let u = -7; u <= 7; u += 0.25)
      for (let v = -7; v <= 7; v += 0.25) {
        if ((root === 'distal') !== u > 0) continue;
        const p = add(add(c0, f.distal, u), f.buccal, v);
        if (!isTooth38(vol, at(vol, p))) continue;
        n++;
        for (let q = 0; q < 3; q++) sum[q] = sum[q]! + p[q]!;
      }
    if (n < 16) continue;
    const c: Vec3 = [sum[0] / n, sum[1] / n, sum[2] / n];
    let last = -1;
    for (let t = 0; t <= 8; t += STEP) if (isTooth38(vol, at(vol, add(c, face, t)))) last = t;
    if (last < 0) continue;
    let bone = false;
    for (let t = last + STEP; t <= last + 1.5 && !bone; t += STEP)
      bone = isBone(vol, at(vol, add(c, face, t)));
    if (bone) {
      const tip = add(c, face, last + 0.25);
      return { tip, axis: comeInClear(vol, tip, blade(tip), face, f.distal) };
    }
  }
  return null;
}

/**
 * What stops the line of approach: the 37 only. Bone over the root is milled out of the way
 * before the elevator (the trough, the lowered buccal cortex); the 37 is not to be touched.
 */
const blocks = (vol: VoxelVolume, n: number): boolean =>
  solid(vol, n) && vol.labels[n] === Label.Tooth37;

/** How far back from the tip the line of approach must be clear (mm): out of the wound. */
const CLEAR_BACK_MM = 30;
/** Most tilt of the blade, along the root face, to come past what stands over the root. */
const MAX_TILT_DEG = 45;

/**
 * The blade's axis, tilted along the root face as little as will do so that the line it comes
 * in on, back from its tip, is clear: the 38 is tipped mesially and the 37's distal bulge stands
 * straight over the mesial root. Tilted towards the mesial first (handle distal, away from the
 * 37). Nothing clear within MAX_TILT_DEG: the axis as given.
 */
function comeInClear(vol: VoxelVolume, tip: Vec3, axis: Vec3, face: Vec3, distal: Vec3): Vec3 {
  const clear = (a: Vec3): boolean => {
    for (let s = 0; s <= CLEAR_BACK_MM; s += 2 * STEP) {
      const n = at(vol, add(tip, a, -s));
      if (n < 0) return true;
      if (blocks(vol, n)) return false;
    }
    return true;
  };
  const e = unit(cross(face, axis));
  const first = dot(e, distal) <= 0 ? 1 : -1;
  for (let deg = 0; deg <= MAX_TILT_DEG; deg += 5) {
    const t = (deg * Math.PI) / 180;
    for (const sign of deg === 0 ? [1] : [first, -first]) {
      const a = unit(
        add([0, 1, 2].map((q) => axis[q]! * Math.cos(t)) as Vec3, e, sign * Math.sin(t)),
      );
      if (clear(a)) return a;
    }
  }
  return axis;
}

/**
 * Way out of a luxated part: directions within `coneDeg` (default 50°) of its own way out (along
 * its curve), every 10° and 30° round it; kept if the 37 and the other parts let it out (bone set aside), then the
 * one with the least bone in its way, lingual cortex counted a thousand times (the lingual nerve,
 * Binya 8/12/2026). Returns the direction and the bone in the way (voxel indices).
 */
export function rootExit(
  vol: VoxelVolume,
  l: CaseLandmarks,
  part: LuxatedPart,
  arc: PartArc | null,
  others: readonly { part: LuxatedPart; offset: Vec3 }[],
  p: {
    sweepMm: number;
    blockFraction: number;
    minBlockVoxels: number;
    yieldBoneMm3?: number;
  },
  o: { coneDeg?: number } = {},
): { dir: Vec3; bone: number[]; lingualCortex: number } | null {
  const cone = o.coneDeg ?? 50;
  const f = crownFrame(l);
  const base = unit(arc?.exit ?? f.axis);
  const e1 = unit(Math.abs(base[0]) < 0.9 ? cross(base, [1, 0, 0]) : cross(base, [0, 1, 0]));
  const e2 = cross(base, e1);
  let best: { dir: Vec3; bone: number[]; lingualCortex: number; score: number } | null = null;
  for (let th = 0; th <= cone; th += 10)
    for (let ph = 0; ph < 360; ph += th === 0 ? 360 : 30) {
      const t = (th * Math.PI) / 180;
      const q = (ph * Math.PI) / 180;
      const d = unit(
        [0, 1, 2].map(
          (i) =>
            Math.cos(t) * base[i]! + Math.sin(t) * (Math.cos(q) * e1[i]! + Math.sin(q) * e2[i]!),
        ) as Vec3,
      );
      const free = exitPath(vol, part, d, others, { ...p, arc, ignoreBone: true });
      if (free.status !== 'free') continue;
      const { bone } = boneInPath(vol, part, d, { sweepMm: p.sweepMm, arc });
      let ling = 0;
      for (const n of bone) {
        if (vol.labels[n] !== Label.Cortical) continue;
        const i = n % vol.nx;
        const j = Math.floor(n / vol.nx) % vol.ny;
        const k = Math.floor(n / (vol.nx * vol.ny));
        const w: Vec3 = [
          vol.origin[0] + i * vol.spacing,
          vol.origin[1] + j * vol.spacing,
          vol.origin[2] + k * vol.spacing,
        ];
        if (dot(sub(w, f.centre), f.buccal) < 0) ling++;
      }
      const score = bone.length + 1000 * ling;
      if (!best || score < best.score) best = { dir: d, bone, lingualCortex: ling, score };
    }
  return best && { dir: best.dir, bone: best.bone, lingualCortex: best.lingualCortex };
}

/**
 * The crown as it will come out, before it is sectioned (Binya, 9/12/2026: the bone in its way
 * is taken before the section, not after): the 38 more than `gapMm` above the cervical plane, in
 * its own box, and a copy of the volume with that crown taken out (its seat empty, as once it is
 * luxated). The volume itself is not changed.
 */
export function crownBeforeSection(
  vol: VoxelVolume,
  l: CaseLandmarks,
  o: { gapMm: number },
): { part: LuxatedPart; vol: VoxelVolume } {
  const f = crownFrame(l);
  const h = vol.spacing;
  const inCrown = new Uint8Array(vol.labels.length);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-1, -1, -1];
  for (let k = 0; k < vol.nz; k++)
    for (let j = 0; j < vol.ny; j++)
      for (let i = 0; i < vol.nx; i++) {
        const n = vol.index(i, j, k);
        if (!isTooth38(vol, n)) continue;
        const w = vol.voxelToWorld(i, j, k);
        if (dot(sub(w, f.centre), f.axis) < o.gapMm) continue;
        inCrown[n] = 1;
        const ijk = [i, j, k];
        for (let q = 0; q < 3; q++) {
          lo[q] = Math.min(lo[q]!, ijk[q]!);
          hi[q] = Math.max(hi[q]!, ijk[q]!);
        }
      }
  const labels = vol.labels.slice();
  const density = vol.density.slice();
  const copy = new VoxelVolume({
    dims: [vol.nx, vol.ny, vol.nz],
    spacingMm: h,
    originMm: vol.origin,
    labels,
    density,
  });
  const empty = hi[0]! < 0;
  const dims: Vec3 = empty ? [0, 0, 0] : ([0, 1, 2].map((q) => hi[q]! - lo[q]! + 1) as Vec3);
  const pl = new Uint8Array(dims[0] * dims[1] * dims[2]);
  const pd = new Uint8Array(pl.length);
  let voxels = 0;
  if (!empty)
    for (let k = 0; k < dims[2]; k++)
      for (let j = 0; j < dims[1]; j++)
        for (let i = 0; i < dims[0]; i++) {
          const n = vol.index(i + lo[0]!, j + lo[1]!, k + lo[2]!);
          if (!inCrown[n]) continue;
          const m = i + dims[0] * (j + dims[1] * k);
          pl[m] = vol.labels[n] as number;
          pd[m] = vol.density[n] as number;
          labels[n] = Label.Air;
          density[n] = 0;
          voxels++;
        }
  const part: LuxatedPart = {
    dims,
    origin: empty ? vol.origin : vol.voxelToWorld(lo[0]!, lo[1]!, lo[2]!),
    spacing: h,
    labels: pl,
    density: pd,
    voxels,
    offset: [0, 0, 0],
  };
  return { part, vol: copy };
}
