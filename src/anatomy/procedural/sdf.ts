/** Minimal signed-distance helpers (mm). Approximate SDFs are acceptable: only the sign and
 * the distance near the surface matter (density ramp, cortical layer). */
import type { Vec3 } from '../caseFormat';

export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

export function smoothMin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function normalize(a: Vec3): Vec3 {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Approximate ellipsoid SDF (Inigo Quilez's bound), centred at origin. */
export function sdEllipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  if (k1 === 0) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}

/** Distance to a tapered capsule from a (radius ra) to b (radius rb). */
export function sdTaperedCapsule(p: Vec3, a: Vec3, b: Vec3, ra: number, rb: number): number {
  const pa = sub(p, a);
  const ba = sub(b, a);
  const t = clamp(dot(pa, ba) / dot(ba, ba), 0, 1);
  const r = ra + (rb - ra) * t;
  return length(sub(pa, scale(ba, t))) - r;
}

/** Distance to a polyline tube with linearly varying radius along its length. */
export function sdTaperedPolyline(p: Vec3, pts: Vec3[], r0: number, r1: number): number {
  let total = 0;
  const segLen: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = length(sub(pts[i + 1] as Vec3, pts[i] as Vec3));
    segLen.push(l);
    total += l;
  }
  let acc = 0;
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = segLen[i] as number;
    const ra = r0 + ((r1 - r0) * acc) / total;
    const rb = r0 + ((r1 - r0) * (acc + l)) / total;
    best = Math.min(best, sdTaperedCapsule(p, pts[i] as Vec3, pts[i + 1] as Vec3, ra, rb));
    acc += l;
  }
  return best;
}

/** Catmull-Rom sampling of a polyline (open curve), `perSegment` samples per segment. */
export function catmullRom(pts: Vec3[], perSegment: number): Vec3[] {
  const out: Vec3[] = [];
  const n = pts.length;
  const at = (i: number): Vec3 => pts[clamp(i, 0, n - 1)] as Vec3;
  for (let i = 0; i < n - 1; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    for (let s = 0; s < perSegment; s++) {
      const t = s / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (k: 0 | 1 | 2): number =>
        0.5 *
        (2 * p1[k] +
          (-p0[k] + p2[k]) * t +
          (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
          (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
      out.push([c(0), c(1), c(2)]);
    }
  }
  out.push(at(n - 1));
  return out;
}
