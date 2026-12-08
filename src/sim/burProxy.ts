/**
 * The drawn bur cannot go through intact matter (feedback of Binya, 6/12/2026: "the only bone I
 * can cross is the bone I have drilled"). The hand gives a target pose; the drawn bur (a proxy,
 * as in haptic drilling simulators) follows it only through free or drilled space. Against
 * intact matter it stops at the contact, sunk at most `toleranceMm` into it, and goes on only
 * as fast as its working part removes the matter (drilling happens at the drawn pose). The neck,
 * the shank and the head of the handpiece do not cut: they never sink deeper than the same
 * tolerance. Pure geometry, testable without WebGL.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { BurPose, BurShape } from './bur';
import { sampleDensity } from './raycast';

const ISO = 127.5;

/** Matter that stops the bur: soft tissue, follicle, ligament, pulp and canal content do not. */
const SOFT: Uint8Array = (() => {
  const t = new Uint8Array(256);
  for (const l of [Label.SoftTissue, Label.Follicle, Label.Pdl38, Label.Pulp38, Label.Canal])
    t[l] = 1;
  return t;
})();

export interface BurBody {
  /** How deep the drawn instrument may sink into matter (mm): the contact. */
  toleranceMm: number;
  /** Radius of the neck and shank behind the working part (mm). */
  neckRadiusMm: number;
  /** Tip -> front of the head of the handpiece, along the axis (mm). */
  reachMm: number;
  /** Radius of the head (mm); 0 = no head. */
  headRadiusMm: number;
  /**
   * Whether the working part counts (default true). Without it only the neck and the head stop
   * the bur: the ball bur is put down by its tip, which may sink before the rest of the ball
   * touches (Binya, 8/12/2026).
   */
  workingPart?: boolean;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));

function basis(axis: Vec3): [Vec3, Vec3] {
  const t: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(sub(t, scale(axis, dot(t, axis))));
  const e2: Vec3 = [
    axis[1] * e1[2] - axis[2] * e1[1],
    axis[2] * e1[0] - axis[0] * e1[2],
    axis[0] * e1[1] - axis[1] * e1[0],
  ];
  return [e1, e2];
}

/**
 * Sample points in the instrument frame: [along (from the tip, backwards), radius, angle, neck].
 * Neck points (neck = 1) are moved, in `burOverlap`, to fixed places along the line of the axis.
 */
type Sample = [number, number, number, number?];

/** Spacing of the rings of the neck (mm). */
const NECK_STEP_MM = 0.5;

const sampleCache = new Map<string, Sample[]>();

function ring(out: Sample[], along: number, r: number, n: number, phase = 0, neck = 0): void {
  if (r <= 1e-6) {
    out.push([along, 0, 0, neck]);
    return;
  }
  for (let q = 0; q < n; q++) out.push([along, r, phase + (q / n) * 2 * Math.PI, neck]);
}

/**
 * Points that must stay out of matter: the working part shrunk by the tolerance (so it may sink
 * that deep), the neck and shank on their axis and a ring, the front of the head.
 */
function samples(shape: BurShape, body: BurBody): Sample[] {
  const working = body.workingPart !== false;
  const key = `${shape.kind}-${shape.radius}-${shape.length}-${body.toleranceMm}-${body.neckRadiusMm}-${body.reachMm}-${body.headRadiusMm}-${working}`;
  const cached = sampleCache.get(key);
  if (cached) return cached;
  const tol = body.toleranceMm;
  const out: Sample[] = [];
  const ri = Math.max(0, shape.radius - tol);
  let back: number;
  if (!working) {
    back = shape.kind === 'ball' ? 2 * shape.radius : shape.length;
  } else if (shape.kind === 'ball') {
    const c = shape.radius;
    out.push([c, 0, 0]);
    // Shrunk sphere: poles and 3 latitude rings.
    out.push([c - ri, 0, 0], [c + ri, 0, 0]);
    for (const lat of [-Math.PI / 4, 0, Math.PI / 4])
      ring(out, c + ri * Math.sin(lat), ri * Math.cos(lat), 8, lat === 0 ? Math.PI / 8 : 0);
    back = 2 * shape.radius;
  } else {
    for (let a = tol; a <= shape.length + 1e-6; a += 0.5) {
      ring(out, a, ri, 8);
      if (ri > 0) out.push([a, 0, 0]);
    }
    back = shape.length;
  }
  const rn = Math.max(0, body.neckRadiusMm - tol);
  // Every 0.5 mm: coarser, a neck turned in a hole could sit in matter between two rings. Each
  // ring is moved by up to half a step, in `burOverlap`: from back + 0.25 + [-0.25, 0.25).
  for (let a = back + 0.25; a < body.reachMm; a += NECK_STEP_MM) ring(out, a, rn, 6, 0, 1);
  if (body.headRadiusMm > 0) {
    const rh = Math.max(0, body.headRadiusMm - tol);
    out.push([body.reachMm + tol, 0, 0]);
    ring(out, body.reachMm + tol, rh, 16);
    ring(out, body.reachMm + tol, rh * 0.6, 10, Math.PI / 10);
  }
  sampleCache.set(key, out);
  return out;
}

/**
 * Number of sample points of the drawn instrument inside matter (0 = in contact at most).
 * Stops counting past `cap`.
 */
export function burOverlap(
  vol: VoxelVolume,
  shape: BurShape,
  pose: BurPose,
  body: BurBody,
  cap = Infinity,
): number {
  const [e1, e2] = basis(pose.axis);
  const [ax, ay, az] = pose.axis;
  const [tx, ty, tz] = pose.tip;
  // The rings of the neck sit at fixed places along the line of the axis, not at fixed distances
  // from the tip: moved along its own line (a plunge, a back-out), the neck meets only what is
  // at those places, whatever the step. Fixed to the tip, a neck crossing matter between two
  // rings would find it after a step of a quarter ring and could not back out of its hole.
  const t = tx * ax + ty * ay + tz * az;
  const shift = t - NECK_STEP_MM * Math.round(t / NECK_STEP_MM);
  let n = 0;
  for (const [a, r, ang, neck] of samples(shape, body)) {
    const along = neck ? a + shift : a;
    const c = r * Math.cos(ang);
    const s = r * Math.sin(ang);
    const x = tx - ax * along + e1[0] * c + e2[0] * s;
    const y = ty - ay * along + e1[1] * c + e2[1] * s;
    const z = tz - az * along + e1[2] * c + e2[2] * s;
    if (sampleDensity(vol, x, y, z, SOFT) > ISO && ++n > cap) return n;
  }
  return n;
}

/**
 * The bur put down on the matter: backed out along its axis until it overlaps nothing (the hand
 * puts the tip at a depth along the axis; on a slope the flank of the bur would sink deeper).
 * Unchanged if no free pose is found within `maxBackMm`.
 */
export function settleBur(
  vol: VoxelVolume,
  shape: BurShape,
  pose: BurPose,
  body: BurBody,
  maxBackMm = 10,
  stepMm = 0.125,
): BurPose {
  for (let u = 0; u <= maxBackMm + 1e-9; u += stepMm) {
    const p: BurPose = { tip: add(pose.tip, scale(pose.axis, -u)), axis: pose.axis };
    if (burOverlap(vol, shape, p, body, 0) === 0) return p;
  }
  return pose;
}

/** Rotate unit vector `a` towards unit vector `b` by the fraction `t` of the angle between them. */
function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const c = Math.max(-1, Math.min(1, dot(a, b)));
  const ang = Math.acos(c);
  if (ang < 1e-6) return b;
  const s = Math.sin(ang);
  return norm(add(scale(a, Math.sin((1 - t) * ang) / s), scale(b, Math.sin(t * ang) / s)));
}

/**
 * Move the drawn bur from `from` towards the hand's `target`, in steps of at most `stepMm` (for
 * any point of the instrument, up to its head), as far as the matter allows. A blocked step is
 * tried again along the axis only, then sideways only, so the bur slides along a wall. A bur
 * already overlapping matter (it never should) may still move where it overlaps less, or back
 * out along its axis.
 */
export function moveBur(
  vol: VoxelVolume,
  shape: BurShape,
  from: BurPose,
  target: BurPose,
  body: BurBody,
  stepMm = 0.125,
  maxSteps = 32,
): BurPose {
  let cur = from;
  let overlap = burOverlap(vol, shape, cur, body);
  for (let s = 0; s < maxSteps; s++) {
    const d = sub(target.tip, cur.tip);
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(cur.axis, target.axis))));
    const dist = Math.max(len(d), turn * (body.reachMm + body.headRadiusMm));
    if (dist < 1e-4) return target;
    const f = Math.min(1, stepMm / dist);
    const axis = slerp(cur.axis, target.axis, f);
    const move = scale(d, f);
    const along = scale(cur.axis, dot(move, cur.axis));
    const tries: BurPose[] = [
      { tip: add(cur.tip, move), axis },
      { tip: add(cur.tip, along), axis: cur.axis },
      { tip: add(cur.tip, sub(move, along)), axis: cur.axis },
    ];
    let next: BurPose | null = null;
    for (const p of tries) {
      const m = sub(p.tip, cur.tip);
      if (len(m) < 1e-6 && p.axis === cur.axis) continue;
      // Backing out along the axis, the way it came in, never makes an overlap worse.
      const out = overlap > 0 && dot(m, cur.axis) < -0.9 * len(m);
      const o = burOverlap(vol, shape, p, body, overlap === 0 ? 0 : out ? overlap : overlap - 1);
      if (o === 0 || o < overlap || (out && o <= overlap)) {
        next = p;
        overlap = o;
        break;
      }
    }
    if (!next) return cur;
    cur = next;
  }
  return cur;
}
