/**
 * Incision of the gingiva (M3): the scalpel opens full-thickness cuts, and the operator's
 * cuts are graded against the reference flap. Pure logic, testable without WebGL.
 */
import type { FlapLandmarks, Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { VoxelBox } from './drilling';

const SOLID = 127.5;
/** Spacing (mm) at which the reference polylines are sampled. */
const SAMPLE_STEP_MM = 0.5;
/** Below this covered fraction a segment counts as missing. */
const MISSING_FRACTION = 0.2;

export interface IncisionParams {
  halfWidthMm: number;
  depthMm: number;
}

/** Cut mask over the volume: 1 where the blade opened the gingiva (or the flap tore). */
export type CutMask = Uint8Array;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Opens the solid SoftTissue voxels within `halfWidthMm` of the quad swept by the segment
 * a→b along `axis` over `depthMm` (full thickness: only gingiva is ever changed). Sets their
 * density to 0 and marks them in `cut`. a === b cuts a dot.
 */
export function incise(
  vol: VoxelVolume,
  cut: CutMask,
  a: Vec3,
  b: Vec3,
  axis: Vec3,
  p: IncisionParams,
): { opened: number[]; changed: VoxelBox | null } {
  const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
  const w: Vec3 = [
    (axis[0] / len) * p.depthMm,
    (axis[1] / len) * p.depthMm,
    (axis[2] / len) * p.depthMm,
  ];
  const u = sub(b, a);
  const uu = dot(u, u);
  const ww = dot(w, w);
  const uw = dot(u, w);
  // Parallelogram degenerate (tap, or stroke along the axis): use the segment a → a + w.
  const det = uu * ww - uw * uw;
  const degenerate = det <= 1e-12 * Math.max(uu * ww, 1e-12);

  const s = vol.spacing;
  const hw = p.halfWidthMm;
  const lo: Vec3 = [0, 0, 0];
  const hi: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const pts = [a[c]!, b[c]!, a[c]! + w[c]!, b[c]! + w[c]!];
    lo[c] = Math.min(...pts) - hw;
    hi[c] = Math.max(...pts) + hw;
  }
  const o = vol.origin;
  const i0 = Math.max(0, Math.ceil((lo[0] - o[0]) / s));
  const j0 = Math.max(0, Math.ceil((lo[1] - o[1]) / s));
  const k0 = Math.max(0, Math.ceil((lo[2] - o[2]) / s));
  const i1 = Math.min(vol.nx - 1, Math.floor((hi[0] - o[0]) / s));
  const j1 = Math.min(vol.ny - 1, Math.floor((hi[1] - o[1]) / s));
  const k1 = Math.min(vol.nz - 1, Math.floor((hi[2] - o[2]) / s));

  const opened: number[] = [];
  let bi0 = Infinity,
    bj0 = Infinity,
    bk0 = Infinity,
    bi1 = -1,
    bj1 = -1,
    bk1 = -1;
  const hw2 = hw * hw;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const idx = vol.index(i, j, k);
        if (vol.labels[idx] !== Label.SoftTissue || (vol.density[idx] ?? 0) <= SOLID) continue;
        const q = sub([o[0] + i * s, o[1] + j * s, o[2] + k * s], a);
        let ps: number;
        let pt: number;
        if (degenerate) {
          ps = 0;
          pt = ww > 0 ? Math.min(1, Math.max(0, dot(q, w) / ww)) : 0;
        } else {
          const qu = dot(q, u);
          const qw = dot(q, w);
          ps = Math.min(1, Math.max(0, (qu * ww - qw * uw) / det));
          pt = Math.min(1, Math.max(0, (qw * uu - qu * uw) / det));
        }
        const dx = q[0] - ps * u[0] - pt * w[0];
        const dy = q[1] - ps * u[1] - pt * w[1];
        const dz = q[2] - ps * u[2] - pt * w[2];
        if (dx * dx + dy * dy + dz * dz >= hw2) continue;
        vol.density[idx] = 0;
        cut[idx] = 1;
        opened.push(idx);
        if (i < bi0) bi0 = i;
        if (j < bj0) bj0 = j;
        if (k < bk0) bk0 = k;
        if (i > bi1) bi1 = i;
        if (j > bj1) bj1 = j;
        if (k > bk1) bk1 = k;
      }
  const changed: VoxelBox | null =
    opened.length > 0 ? { i0: bi0, j0: bj0, k0: bk0, i1: bi1 + 1, j1: bj1 + 1, k1: bk1 + 1 } : null;
  return { opened, changed };
}

export type SegmentId = 'intrasulcular' | 'crest' | 'release';
export type SegmentStatus = 'ok' | 'incomplete' | 'missing';

/** Points every `step` mm along a polyline (first and last point included). */
function resample(poly: Vec3[], step: number): Vec3[] {
  if (poly.length === 0) return [];
  const out: Vec3[] = [poly[0]!];
  let carry = 0;
  for (let n = 1; n < poly.length; n++) {
    const p0 = poly[n - 1]!;
    const p1 = poly[n]!;
    const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    let t = step - carry;
    while (t <= d + 1e-9) {
      const f = d > 0 ? t / d : 0;
      out.push([
        p0[0] + (p1[0] - p0[0]) * f,
        p0[1] + (p1[1] - p0[1]) * f,
        p0[2] + (p1[2] - p0[2]) * f,
      ]);
      t += step;
    }
    carry = d - (t - step);
  }
  const last = poly[poly.length - 1]!;
  const tail = out[out.length - 1]!;
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1], last[2] - tail[2]) > step * 0.25)
    out.push(last);
  return out;
}

/** A cut voxel lies within tolMm of p. */
export function covered(vol: VoxelVolume, cut: CutMask, p: Vec3, tolMm: number): boolean {
  const s = vol.spacing;
  const o = vol.origin;
  const r = Math.ceil(tolMm / s);
  const ci = Math.round((p[0] - o[0]) / s);
  const cj = Math.round((p[1] - o[1]) / s);
  const ck = Math.round((p[2] - o[2]) / s);
  const tol2 = tolMm * tolMm;
  for (let k = Math.max(0, ck - r); k <= Math.min(vol.nz - 1, ck + r); k++)
    for (let j = Math.max(0, cj - r); j <= Math.min(vol.ny - 1, cj + r); j++)
      for (let i = Math.max(0, ci - r); i <= Math.min(vol.nx - 1, ci + r); i++) {
        if (!cut[vol.index(i, j, k)]) continue;
        const dx = o[0] + i * s - p[0];
        const dy = o[1] + j * s - p[1];
        const dz = o[2] + k * s - p[2];
        if (dx * dx + dy * dy + dz * dz <= tol2) return true;
      }
  return false;
}

/** Gingiva (cut, lifted or in place) lies within tolMm of p: there is something to cut there. */
function gingivaNear(vol: VoxelVolume, p: Vec3, tolMm: number): boolean {
  const s = vol.spacing;
  const o = vol.origin;
  const r = Math.ceil(tolMm / s);
  const ci = Math.round((p[0] - o[0]) / s);
  const cj = Math.round((p[1] - o[1]) / s);
  const ck = Math.round((p[2] - o[2]) / s);
  const tol2 = tolMm * tolMm;
  for (let k = Math.max(0, ck - r); k <= Math.min(vol.nz - 1, ck + r); k++)
    for (let j = Math.max(0, cj - r); j <= Math.min(vol.ny - 1, cj + r); j++)
      for (let i = Math.max(0, ci - r); i <= Math.min(vol.nx - 1, ci + r); i++) {
        if (vol.labels[vol.index(i, j, k)] !== Label.SoftTissue) continue;
        const dx = o[0] + i * s - p[0];
        const dy = o[1] + j * s - p[1];
        const dz = o[2] + k * s - p[2];
        if (dx * dx + dy * dy + dz * dz <= tol2) return true;
      }
  return false;
}

/**
 * Samples each reference polyline every 0.5 mm; a sample is covered when a cut voxel lies within
 * tolMm. A sample with no gingiva within tolMm is not graded: there is nothing to cut (case A's
 * distal trait crosses the top of the ramus, which the volume cuts off bare). This is a
 * simulator choice (controller ruling, 14/12/2026), not a clinical one.
 */
export function evaluateIncision(
  vol: VoxelVolume,
  cut: CutMask,
  ref: FlapLandmarks,
  tolMm: number,
  coverFraction: number,
): Record<SegmentId, SegmentStatus> {
  const grade = (poly: Vec3[]): SegmentStatus => {
    const all = resample(poly, SAMPLE_STEP_MM);
    if (all.length === 0) return 'missing';
    const samples = all.filter((p) => gingivaNear(vol, p, tolMm));
    if (samples.length === 0) return 'ok';
    let n = 0;
    for (const p of samples) if (covered(vol, cut, p, tolMm)) n++;
    const f = n / samples.length;
    if (f >= coverFraction) return 'ok';
    return f < MISSING_FRACTION ? 'missing' : 'incomplete';
  };
  return {
    intrasulcular: grade(ref.intrasulcular),
    crest: grade(ref.crest),
    release: grade(ref.release),
  };
}

/** z of the crest line at x: crest[0].z before it, the crest polyline, then its last z. */
export function crestZAt(ref: FlapLandmarks, x: number): number {
  const c = ref.crest;
  if (c.length === 0) return 0;
  const first = c[0]!;
  if (x <= first[0]) return first[2];
  for (let n = 1; n < c.length; n++) {
    const p0 = c[n - 1]!;
    const p1 = c[n]!;
    if (x <= p1[0]) {
      const dx = p1[0] - p0[0];
      return dx > 1e-9 ? p0[2] + ((p1[2] - p0[2]) * (x - p0[0])) / dx : p1[2];
    }
  }
  return c[c.length - 1]![2];
}

/**
 * Signed distance in the xz plane from `p` to the reference crest + release polyline, positive
 * on the lingual side: left of the mesio-distal direction (dx, dz), i.e. along (dz, -dx), so
 * -z for a segment heading +x. Perpendicular where the closest point is inside a segment; at a
 * corner the full distance, signed by the corner's mean normal; past an end, the component
 * along that end segment's normal. NaN when the polyline has no segment.
 */
export function lingualOfCrest(ref: FlapLandmarks, p: Vec3): number {
  const line = [...ref.crest, ...ref.release.slice(1)];
  // Segments in xz (those with no extent in xz: steps straight up a wall, skipped).
  const segs: { a: Vec3; ux: number; uz: number; len: number }[] = [];
  for (let n = 1; n < line.length; n++) {
    const a = line[n - 1]!;
    const b = line[n]!;
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (len > 1e-6) segs.push({ a, ux: (b[0] - a[0]) / len, uz: (b[2] - a[2]) / len, len });
  }
  if (segs.length === 0) return NaN;
  let best = Infinity;
  let signed = NaN;
  for (let n = 0; n < segs.length; n++) {
    const s = segs[n]!;
    const qx = p[0] - s.a[0];
    const qz = p[2] - s.a[2];
    const t = qx * s.ux + qz * s.uz;
    const tc = Math.min(s.len, Math.max(0, t));
    const dx = qx - tc * s.ux;
    const dz = qz - tc * s.uz;
    const d = Math.hypot(dx, dz);
    if (d >= best - 1e-9) continue;
    best = d;
    // Lingual normal of the segment; at a corner, the mean with the neighbour's, and the full
    // distance (past an end of the polyline: only the part across it counts).
    const end = tc <= 0 ? -1 : tc >= s.len ? 1 : 0;
    const other = end === 0 ? undefined : segs[n + end];
    if (other) {
      const along = dx * (s.uz + other.uz) - dz * (s.ux + other.ux);
      signed = along >= 0 ? d : -d;
    } else {
      signed = dx * s.uz - dz * s.ux;
    }
  }
  return signed;
}

/**
 * Any of `points` behind the 37 (x > crest[0].x) lingual of the reference crest + release line by
 * more than marginMm, measured across the line (lingualOfCrest): a crest that turns lingually
 * behind the 37 does not make a cut beside it read as lingual.
 */
export function incisionGoesLingual(points: Vec3[], ref: FlapLandmarks, marginMm: number): boolean {
  const first = ref.crest[0];
  if (!first) return false;
  return points.some((p) => p[0] > first[0] && lingualOfCrest(ref, p) > marginMm);
}
