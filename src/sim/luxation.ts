/**
 * Luxation with the straight elevator (Binya, 6/12/2026). The elevator is inserted between the
 * bone and a part of the 38, between two parts, or between the 37 and the mesial part, then
 * turned: the parts it touches become mobile and move about 1 mm. No error is detected.
 *
 * Inserted = hard matter on both sides of the blade near its tip, at least one side being the
 * 38. The parts moved are taken out of the voxel volume (they are drawn on their own); the
 * extraction with forceps comes in M2c.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { VoxelBox } from './drilling';
import { components, TOOTH38_LABELS, toothMask } from './fragments';
import { IGNORE_SOFT_TISSUE, sampleDensity } from './raycast';

const SOLID = 127.5;

export type SideKind = 'tooth38' | 'bone' | 'tooth37' | null;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function kindOf(label: number): SideKind {
  if (TOOTH38_LABELS[label]) return 'tooth38';
  if (label === Label.Tooth37) return 'tooth37';
  if (label === Label.Cortical || label === Label.Cancellous || label === Label.Pdl38)
    return 'bone';
  return null;
}

/**
 * What lies on each side of the blade (faces perpendicular to `bladeDir` × `axis`), within
 * `gapMm` of its faces, over the last 2 mm of the blade. The 38 wins over the other tissues.
 */
export function bladeSides(
  vol: VoxelVolume,
  tip: Vec3,
  axis: Vec3,
  bladeDir: Vec3,
  thicknessMm: number,
  gapMm: number,
): [SideKind, SideKind] {
  const across = norm(cross(axis, bladeDir));
  const h = vol.spacing;
  const result: [SideKind, SideKind] = [null, null];
  for (const [s, sign] of [
    [0, -1],
    [1, 1],
  ] as const) {
    let found: SideKind = null;
    for (let back = 0.25; back <= 2; back += h)
      for (let w = -1; w <= 1; w += 1)
        for (let off = thicknessMm / 2 + h / 2; off <= thicknessMm / 2 + gapMm; off += h) {
          const p: Vec3 = [
            tip[0] - axis[0] * back + bladeDir[0] * w + across[0] * sign * off,
            tip[1] - axis[1] * back + bladeDir[1] * w + across[1] * sign * off,
            tip[2] - axis[2] * back + bladeDir[2] * w + across[2] * sign * off,
          ];
          if (sampleDensity(vol, p[0], p[1], p[2], IGNORE_SOFT_TISSUE) <= SOLID) continue;
          const [i, j, k] = vol.worldToVoxel(p);
          const kind = kindOf(vol.labelAt(i, j, k));
          if (kind === 'tooth38') found = kind;
          else if (kind && !found) found = kind;
        }
    result[s] = found;
  }
  return result;
}

export interface LuxatedPart {
  /** The part's voxels, in a box of the volume grid (world origin and spacing of the box). */
  dims: Vec3;
  origin: Vec3;
  spacing: number;
  labels: Uint8Array;
  density: Uint8Array;
  voxels: number;
  /** Displacement given by the luxation (mm). */
  offset: Vec3;
}

export type LuxationResult =
  | { status: 'luxated'; parts: LuxatedPart[]; changed: VoxelBox }
  /** The blade is not between two hard structures, one of them the 38. */
  | { status: 'not-inserted' }
  /** Inserted, but no part of the 38 big enough within reach. */
  | { status: 'no-tooth' };

export interface LuxationParams {
  reachMm: number;
  displacementMm: number;
  minPartVoxels: number;
  bladeThicknessMm: number;
  sideGapMm: number;
  /**
   * Cervical plane of the 38 (point, unit occlusal axis). With it, an elevator between a crown
   * part and a root part luxates the crown only: the roots, still in their sockets, are the
   * fulcrum and stay for the root separation (Binya, question 50: crown first, then the roots
   * separated from each other, then each root).
   */
  cervical?: { point: Vec3; axis: Vec3 };
}

/**
 * Luxate the parts of the 38 touched by the elevator: each moves `displacementMm` away from the
 * blade and out of the wound (against the instrument axis). Edits `vol` (the parts are removed).
 */
export function luxate(
  vol: VoxelVolume,
  box: VoxelBox,
  tip: Vec3,
  axis: Vec3,
  bladeDir: Vec3,
  p: LuxationParams,
): LuxationResult {
  const sides = bladeSides(vol, tip, axis, bladeDir, p.bladeThicknessMm, p.sideGapMm);
  if (!sides[0] || !sides[1] || (sides[0] !== 'tooth38' && sides[1] !== 'tooth38'))
    return { status: 'not-inserted' };

  const sx = box.i1 - box.i0;
  const sy = box.j1 - box.j0;
  const sz = box.k1 - box.k0;
  const sxy = sx * sy;
  const mask = toothMask(vol, box);
  const { comp, sizes } = components(mask, sx, sy, sz);
  const h = vol.spacing;
  const [ti, tj, tk] = vol.worldToVoxel(tip);
  const r = Math.ceil(p.reachMm / h);
  const touched = new Set<number>();
  for (let k = Math.max(box.k0, tk - r); k < Math.min(box.k1, tk + r + 1); k++)
    for (let j = Math.max(box.j0, tj - r); j < Math.min(box.j1, tj + r + 1); j++)
      for (let i = Math.max(box.i0, ti - r); i < Math.min(box.i1, ti + r + 1); i++) {
        if ((i - ti) ** 2 + (j - tj) ** 2 + (k - tk) ** 2 > r * r) continue;
        const c = comp[i - box.i0 + sx * (j - box.j0 + sy * (k - box.k0))] as number;
        if (c && (sizes[c] as number) >= p.minPartVoxels) touched.add(c);
      }
  if (touched.size === 0) return { status: 'no-tooth' };
  if (p.cervical && touched.size > 1) {
    // Height of each touched part's centre above the cervical plane.
    const sum = new Map<number, [number, number]>();
    const [px, py, pz] = p.cervical.point;
    const [ax, ay, az] = p.cervical.axis;
    for (let o = 0; o < comp.length; o++) {
      const c = comp[o] as number;
      if (!touched.has(c)) continue;
      const x = vol.origin[0] + (box.i0 + (o % sx)) * h;
      const y = vol.origin[1] + (box.j0 + (Math.floor(o / sx) % sy)) * h;
      const z = vol.origin[2] + (box.k0 + Math.floor(o / sxy)) * h;
      const e = sum.get(c) ?? [0, 0];
      e[0] += (x - px) * ax + (y - py) * ay + (z - pz) * az;
      e[1]++;
      sum.set(c, e);
    }
    const crown = [...touched].filter((c) => {
      const e = sum.get(c) as [number, number];
      return e[0] / e[1] > 0;
    });
    if (crown.length > 0 && crown.length < touched.size) {
      touched.clear();
      for (const c of crown) touched.add(c);
    }
  }

  const parts: LuxatedPart[] = [];
  let changed: VoxelBox | null = null;
  for (const id of touched) {
    // Voxels of the part, plus the partly filled 38 voxels at its surface (else a thin skin of
    // the part would stay behind in the volume).
    const take = new Uint8Array(mask.length);
    let i0 = Infinity;
    let j0 = Infinity;
    let k0 = Infinity;
    let i1 = -Infinity;
    let j1 = -Infinity;
    let k1 = -Infinity;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let n = 0;
    for (let o = 0; o < mask.length; o++) {
      if (comp[o] !== id) continue;
      const x = o % sx;
      const y = Math.floor(o / sx) % sy;
      const z = Math.floor(o / sxy);
      cx += x;
      cy += y;
      cz += z;
      n++;
      for (let dz = -1; dz <= 1; dz++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx;
            const Y = y + dy;
            const Z = z + dz;
            if (X < 0 || Y < 0 || Z < 0 || X >= sx || Y >= sy || Z >= sz) continue;
            const q = X + sx * (Y + sy * Z);
            if (take[q]) continue;
            if (q !== o && (mask[q] || comp[q])) continue; // solid voxel of another part
            const idx = vol.index(box.i0 + X, box.j0 + Y, box.k0 + Z);
            if (!TOOTH38_LABELS[vol.labels[idx] as number] || !vol.density[idx]) continue;
            take[q] = 1;
            i0 = Math.min(i0, X);
            j0 = Math.min(j0, Y);
            k0 = Math.min(k0, Z);
            i1 = Math.max(i1, X);
            j1 = Math.max(j1, Y);
            k1 = Math.max(k1, Z);
          }
    }
    // Part box with one empty voxel around, in volume coordinates.
    const pb = {
      i0: box.i0 + i0 - 1,
      j0: box.j0 + j0 - 1,
      k0: box.k0 + k0 - 1,
      i1: box.i0 + i1 + 2,
      j1: box.j0 + j1 + 2,
      k1: box.k0 + k1 + 2,
    };
    const dims: Vec3 = [pb.i1 - pb.i0, pb.j1 - pb.j0, pb.k1 - pb.k0];
    const labels = new Uint8Array(dims[0] * dims[1] * dims[2]);
    const density = new Uint8Array(labels.length);
    for (let Z = k0; Z <= k1; Z++)
      for (let Y = j0; Y <= j1; Y++)
        for (let X = i0; X <= i1; X++) {
          const q = X + sx * (Y + sy * Z);
          if (!take[q]) continue;
          const idx = vol.index(box.i0 + X, box.j0 + Y, box.k0 + Z);
          const t = X - i0 + 1 + dims[0] * (Y - j0 + 1 + dims[1] * (Z - k0 + 1));
          labels[t] = vol.labels[idx] as number;
          density[t] = vol.density[idx] as number;
          vol.density[idx] = 0;
        }
    // Away from the blade, across the axis, and out of the wound.
    const centre: Vec3 = [
      vol.origin[0] + (box.i0 + cx / n) * h,
      vol.origin[1] + (box.j0 + cy / n) * h,
      vol.origin[2] + (box.k0 + cz / n) * h,
    ];
    const away: Vec3 = [centre[0] - tip[0], centre[1] - tip[1], centre[2] - tip[2]];
    const along = dot(away, axis);
    const lateral = norm([
      away[0] - along * axis[0],
      away[1] - along * axis[1],
      away[2] - along * axis[2],
    ]);
    const dir = norm([lateral[0] - axis[0], lateral[1] - axis[1], lateral[2] - axis[2]]);
    parts.push({
      dims,
      origin: [vol.origin[0] + pb.i0 * h, vol.origin[1] + pb.j0 * h, vol.origin[2] + pb.k0 * h],
      spacing: h,
      labels,
      density,
      voxels: n,
      offset: [dir[0] * p.displacementMm, dir[1] * p.displacementMm, dir[2] * p.displacementMm],
    });
    changed = changed
      ? {
          i0: Math.min(changed.i0, pb.i0),
          j0: Math.min(changed.j0, pb.j0),
          k0: Math.min(changed.k0, pb.k0),
          i1: Math.max(changed.i1, pb.i1),
          j1: Math.max(changed.j1, pb.j1),
          k1: Math.max(changed.k1, pb.k1),
        }
      : pb;
  }
  return { status: 'luxated', parts, changed: changed as VoxelBox };
}
