/**
 * Reference paths of the « Démo du geste » (design 2026-12-07), computed from the case:
 * - trough: ball bur hugging the crown of the 38 on its buccal side, then distally up to the
 *   middle of the distal face, from the bone crest down to the cervical plane, clear of the 37;
 * - sections: fissure bur in the crown plane (leaving a lingual margin) or in the root plane
 *   (through), its axis the access direction projected into the plane, sweeping across the tooth.
 * Pure functions: they read the volume, never change it.
 */
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import { burBounds, sdBur, type BurShape, type BurPose } from '../sim/bur';
import { TOOTH38_LABELS } from '../sim/fragments';

/** Bur pose: `tip` is the deepest point, `axis` the unit direction of advance (into tissue). */
export interface PathPoint {
  tip: Vec3;
  axis: Vec3;
}
/** Put the bur down at points[0], plunge to its tip, then sweep through the points. */
export interface Pass {
  points: PathPoint[];
}
/** Frame of the 38 at the cervical plane: axis towards the occlusal surface, buccal, distal. */
export interface CrownFrame {
  centre: Vec3;
  axis: Vec3;
  buccal: Vec3;
  distal: Vec3;
}

const SOLID = 127.5;
/** Sampling step along rays (mm): half a voxel. */
const STEP = 0.125;
/** Clearance kept between the bur surface and the 37 (mm): one voxel past contact. */
const CLEAR_37 = 0.25;
/** Clearance kept between the bur surface and the canal (mm): the IAN_CONTACT rule fires at 0.5. */
const CLEAR_CANAL = 0.6;
/** Angular step of the trough (rad). */
const ARC_STEP = Math.PI / 36;
/** The buccal arc ends, and the distal arc starts, at the disto-buccal angle. */
const DISTO_BUCCAL = (3 * Math.PI) / 4;
/** Spacing of the section lines across the tooth (mm). */
const LINE_STEP = 0.4;
/** Depth gained per section pass along the bur (mm), half the fissure blade. */
const SECTION_PASS_MM = 3;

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
/** Component of v orthogonal to the unit vector n, normalised. */
const reject = (v: Vec3, n: Vec3): Vec3 =>
  unit(sub(v, [n[0] * dot(v, n), n[1] * dot(v, n), n[2] * dot(v, n)]));

function voxelIndex(vol: VoxelVolume, p: Vec3): number {
  const [i, j, k] = vol.worldToVoxel(p);
  return vol.inBounds(i, j, k) ? vol.index(i, j, k) : -1;
}
function isTooth38(vol: VoxelVolume, p: Vec3): boolean {
  const n = voxelIndex(vol, p);
  return (
    n >= 0 && TOOTH38_LABELS[vol.labels[n] as number] === 1 && (vol.density[n] as number) > SOLID
  );
}

/** Smallest signed distance from the bur surface to solid voxels with one of `labels`. */
function clearance(
  vol: VoxelVolume,
  shape: BurShape,
  pose: BurPose,
  labels: number[],
  reach: number,
): number {
  const h = vol.spacing;
  const [ox, oy, oz] = vol.origin;
  const b = burBounds(shape, pose, reach + h);
  const i0 = Math.max(0, Math.floor((b.min[0] - ox) / h));
  const j0 = Math.max(0, Math.floor((b.min[1] - oy) / h));
  const k0 = Math.max(0, Math.floor((b.min[2] - oz) / h));
  const i1 = Math.min(vol.nx - 1, Math.ceil((b.max[0] - ox) / h));
  const j1 = Math.min(vol.ny - 1, Math.ceil((b.max[1] - oy) / h));
  const k1 = Math.min(vol.nz - 1, Math.ceil((b.max[2] - oz) / h));
  let best = Infinity;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const n = vol.index(i, j, k);
        if (!labels.includes(vol.labels[n] as number) || (vol.density[n] as number) <= SOLID)
          continue;
        const d = sdBur(shape, pose, ox + i * h, oy + j * h, oz + k * h);
        if (d < best) best = d;
      }
  return best;
}

export function crownFrame(l: CaseLandmarks): CrownFrame {
  const axis = unit(l.axis38.direction);
  const buccal = reject([0, 0, 1], axis);
  let distal = unit(cross(axis, buccal));
  if (distal[0] < 0) distal = [-distal[0], -distal[1], -distal[2]];
  return { centre: l.axis38.point, axis, buccal, distal };
}

/** Direction at angle θ round the axis: 0 mesial, π/2 buccal, π distal. */
function around(f: CrownFrame, theta: number): Vec3 {
  const c = -Math.cos(theta);
  const s = Math.sin(theta);
  return [
    f.distal[0] * c + f.buccal[0] * s,
    f.distal[1] * c + f.buccal[1] * s,
    f.distal[2] * c + f.buccal[2] * s,
  ];
}

/** Outermost tooth point along `dir` from `from` (null when there is no tooth on that ray). */
function outerSurface(vol: VoxelVolume, from: Vec3, dir: Vec3, maxMm = 15): Vec3 | null {
  let last = -1;
  for (let t = 0; t <= maxMm; t += STEP) if (isTooth38(vol, add(from, dir, t))) last = t;
  return last < 0 ? null : add(from, dir, last);
}

function arcAngles(arc: 'buccal' | 'distal'): number[] {
  const [a0, a1] = arc === 'buccal' ? [0, DISTO_BUCCAL] : [DISTO_BUCCAL, Math.PI];
  const n = Math.max(1, Math.round((a1 - a0) / ARC_STEP));
  return Array.from({ length: n + 1 }, (_, i) => a0 + ((a1 - a0) * i) / n);
}

/** Crown outline at `heightMm` above the cervical plane, mesial to distal along the arc. */
export function crownContour(
  vol: VoxelVolume,
  l: CaseLandmarks,
  heightMm: number,
  arc: 'buccal' | 'distal',
): Vec3[] {
  const f = crownFrame(l);
  const at = add(f.centre, f.axis, heightMm);
  const out: Vec3[] = [];
  for (const theta of arcAngles(arc)) {
    const p = outerSurface(vol, at, around(f, theta));
    if (p) out.push(p);
  }
  return out;
}

/** Height of the crown top above the cervical plane (mm). */
function crownHeight(vol: VoxelVolume, f: CrownFrame): number {
  let top = 0;
  for (let h = 0; h <= 15; h += STEP) {
    for (let theta = 0; theta < 2 * Math.PI; theta += ARC_STEP)
      if (outerSurfaceWithin(vol, add(f.centre, f.axis, h), around(f, theta), 8)) {
        top = h;
        break;
      }
  }
  return top;
}
function outerSurfaceWithin(vol: VoxelVolume, from: Vec3, dir: Vec3, maxMm: number): boolean {
  for (let t = 0; t <= maxMm; t += 0.5) if (isTooth38(vol, add(from, dir, t))) return true;
  return false;
}

/** Split the points into runs, cutting where a point was dropped. */
function runs(points: (PathPoint | null)[]): Pass[] {
  const out: Pass[] = [];
  let cur: PathPoint[] = [];
  for (const p of points) {
    if (p) cur.push(p);
    else if (cur.length) {
      out.push({ points: cur });
      cur = [];
    }
  }
  if (cur.length) out.push({ points: cur });
  return out;
}

const BONE = [Label.Cortical, Label.Cancellous];

/**
 * Trough passes, one per `passDepthMm` from the crown top down to the cervical plane; passes with
 * no bone to remove are left out. `accessAxis` is the direction of advance into the tissue.
 */
export function troughPasses(
  vol: VoxelVolume,
  l: CaseLandmarks,
  o: {
    arc: 'buccal' | 'distal';
    ballRadiusMm: number;
    passDepthMm: number;
    accessAxis: Vec3;
    widenMm?: number;
  },
): Pass[] {
  const f = crownFrame(l);
  const r = o.ballRadiusMm;
  const ball: BurShape = { kind: 'ball', radius: r, length: 2 * r };
  const axis = unit(o.accessAxis);
  const top = crownHeight(vol, f);
  const heights: number[] = [];
  for (let h = top - o.passDepthMm; h > 0; h -= o.passDepthMm) heights.push(h);
  heights.push(0);
  const out: Pass[] = [];
  for (const h of heights) {
    const at = add(f.centre, f.axis, h);
    let bone = false;
    const points = arcAngles(o.arc).map((theta): PathPoint | null => {
      const dir = around(f, theta);
      const surf = outerSurface(vol, at, dir);
      if (!surf) return null;
      const centre = add(surf, dir, r + 0.1 + (o.widenMm ?? 0));
      const pose = { tip: add(centre, axis, r), axis };
      if (clearance(vol, ball, pose, [Label.Tooth37], CLEAR_37) < CLEAR_37 + 0.25) return null;
      if (!bone && clearance(vol, ball, pose, BONE, 0) < 0) bone = true;
      return pose;
    });
    if (bone) out.push(...runs(points));
  }
  return out;
}

interface SectionFrame {
  origin: Vec3;
  normal: Vec3;
  /** Bur axis: the access direction projected into the plane. */
  along: Vec3;
  /** Across the tooth, in the plane. */
  across: Vec3;
}
function sectionFrame(l: CaseLandmarks, plane: 'crown' | 'roots', accessAxis: Vec3): SectionFrame {
  let origin: Vec3;
  let normal: Vec3;
  if (plane === 'crown') {
    origin = l.axis38.point;
    normal = unit(l.axis38.direction);
  } else {
    if (!l.rootSectionPlane) throw new Error('case has no root section plane');
    origin = l.rootSectionPlane.point;
    normal = unit(l.rootSectionPlane.normal);
  }
  const along = reject(unit(accessAxis), normal);
  return { origin, normal, along, across: unit(cross(normal, along)) };
}

/** First and last tooth distances along the line (null when the line misses the tooth). */
function toothSpan(vol: VoxelVolume, from: Vec3, dir: Vec3, half = 15): [number, number] | null {
  let a = Infinity;
  let b = -Infinity;
  for (let t = -half; t <= half; t += STEP)
    if (isTooth38(vol, add(from, dir, t))) {
      if (t < a) a = t;
      b = t;
    }
  return a <= b ? [a, b] : null;
}

/**
 * Section passes: lines along the bur axis, `LINE_STEP` apart across the tooth; each pass goes one
 * step deeper along every line (fractions k/K of its length), sweeping back and forth. With a
 * margin, each line stops `lingualMarginMm` short of the far tooth surface; without, it goes
 * through, just past the surface, kept clear of the canal and the 37.
 */
export function sectionPasses(
  vol: VoxelVolume,
  l: CaseLandmarks,
  o: { plane: 'crown' | 'roots'; burRadiusMm: number; lingualMarginMm?: number; accessAxis: Vec3 },
): Pass[] {
  const f = sectionFrame(l, o.plane, o.accessAxis);
  const shape: BurShape = { kind: 'fissure', radius: o.burRadiusMm, length: 6 };
  const lines: { from: Vec3; entry: number; end: number }[] = [];
  for (let s = -15; s <= 15; s += LINE_STEP) {
    const from = add(f.origin, f.across, s);
    const span = toothSpan(vol, from, f.along);
    if (!span) continue;
    const [entry, exit] = span;
    let end = o.lingualMarginMm ? exit - o.lingualMarginMm : exit + CLEAR_37;
    const pose = (t: number): BurPose => ({ tip: add(from, f.along, t), axis: f.along });
    while (
      end > entry &&
      clearance(vol, shape, pose(end), [Label.Canal], CLEAR_CANAL) < CLEAR_CANAL
    )
      end -= STEP;
    if (end <= entry) continue;
    if (clearance(vol, shape, pose(end), [Label.Tooth37], CLEAR_37) < CLEAR_37 + 0.25) continue;
    lines.push({ from, entry, end });
  }
  if (!lines.length) return [];
  const maxL = Math.max(...lines.map((q) => q.end - q.entry));
  const K = Math.max(1, Math.ceil(maxL / SECTION_PASS_MM));
  const out: Pass[] = [];
  for (let k = 1; k <= K; k++) {
    const row = lines.map((q) => ({
      tip: add(q.from, f.along, q.entry + ((q.end - q.entry) * k) / K),
      axis: f.along,
    }));
    out.push({ points: k % 2 ? row : row.reverse() });
  }
  return out;
}

/**
 * Tooth left at the far end of the section (mm): on each line of the plane, the length of tooth
 * continuous with the far surface; median over the central 80 % of the tooth's width. 0 when the
 * plane is cut through.
 */
export function lingualRemainderMm(
  vol: VoxelVolume,
  l: CaseLandmarks,
  plane: 'crown' | 'roots',
  accessAxis: Vec3,
): number {
  const f = sectionFrame(l, plane, accessAxis);
  // Width of the tooth, read beside the cut (the bur leaves the plane's sides).
  const side = 1.5;
  const ss: number[] = [];
  for (let s = -15; s <= 15; s += LINE_STEP) {
    const from = add(f.origin, f.across, s);
    if (
      toothSpan(vol, add(from, f.normal, side), f.along) ||
      toothSpan(vol, add(from, f.normal, -side), f.along)
    )
      ss.push(s);
  }
  if (!ss.length) return 0;
  const lo = ss[0]!;
  const hi = ss[ss.length - 1]!;
  const rem: number[] = [];
  for (const s of ss) {
    if (s < lo + 0.1 * (hi - lo) || s > hi - 0.1 * (hi - lo)) continue;
    const from = add(f.origin, f.across, s);
    const span = toothSpan(vol, from, f.along);
    if (!span) {
      rem.push(0);
      continue;
    }
    let t = span[1];
    while (t - STEP >= span[0] && isTooth38(vol, add(from, f.along, t - STEP))) t -= STEP;
    rem.push(span[1] - t + STEP);
  }
  rem.sort((a, b) => a - b);
  return rem.length ? (rem[Math.floor(rem.length / 2)] as number) : 0;
}

/**
 * Where a blade goes into the section: on the middle line of the plane, 1 mm into the tooth from
 * its near surface along the bur axis. The tooth is read beside the cut, so the slot can be empty.
 */
export function sectionSlot(
  vol: VoxelVolume,
  l: CaseLandmarks,
  plane: 'crown' | 'roots',
  accessAxis: Vec3,
): PathPoint | null {
  const f = sectionFrame(l, plane, accessAxis);
  const side = 1.5;
  const lines: { s: number; entry: number }[] = [];
  for (let s = -15; s <= 15; s += LINE_STEP) {
    const from = add(f.origin, f.across, s);
    const a = toothSpan(vol, add(from, f.normal, side), f.along);
    const b = toothSpan(vol, add(from, f.normal, -side), f.along);
    if (a || b) lines.push({ s, entry: Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity) });
  }
  const mid = lines[Math.floor(lines.length / 2)];
  if (!mid) return null;
  return { tip: add(add(f.origin, f.across, mid.s), f.along, mid.entry + 1), axis: f.along };
}

/** A point of the trough: the ball at angle `thetaRad` round the crown, `heightMm` above the cervical plane. */
export function troughPoint(
  vol: VoxelVolume,
  l: CaseLandmarks,
  o: { thetaRad: number; heightMm: number; ballRadiusMm: number; accessAxis: Vec3 },
): PathPoint | null {
  const f = crownFrame(l);
  const dir = around(f, o.thetaRad);
  const surf = outerSurface(vol, add(f.centre, f.axis, o.heightMm), dir);
  if (!surf) return null;
  const axis = unit(o.accessAxis);
  const centre = add(surf, dir, o.ballRadiusMm + 0.1);
  return { tip: add(centre, axis, o.ballRadiusMm), axis };
}
