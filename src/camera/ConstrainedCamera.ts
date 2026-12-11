/**
 * Orbit camera constrained by an oral access cone (Spec §7). Pure math (no Three.js) so it can
 * be unit-tested; the renderer copies `position()` and `target` into a PerspectiveCamera.
 */
import type { Vec3 } from '../anatomy/caseFormat';

export interface CameraLimits {
  accessAxis: Vec3;
  accessConeRad: number;
  minDistance: number;
  maxDistance: number;
  panLimit: number;
}

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Rodrigues rotation of v around unit axis k by angle a. */
export function rotateAround(v: Vec3, k: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const kxv = cross(k, v);
  const kd = dot(k, v) * (1 - c);
  return [
    v[0] * c + kxv[0] * s + k[0] * kd,
    v[1] * c + kxv[1] * s + k[1] * kd,
    v[2] * c + kxv[2] * s + k[2] * kd,
  ];
}

/** Bring unit vector `dir` inside the cone of half-angle `maxAngle` around unit `axis`. */
export function clampToCone(dir: Vec3, axis: Vec3, maxAngle: number): Vec3 {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot(dir, axis))));
  if (angle <= maxAngle) return dir;
  let k = cross(axis, dir);
  if (Math.hypot(k[0], k[1], k[2]) < 1e-9)
    k = cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  return norm(rotateAround(axis, norm(k), maxAngle));
}

export class ConstrainedCamera {
  target: Vec3;
  /** Unit vector from target to camera. */
  dir: Vec3;
  distance: number;
  readonly limits: CameraLimits;
  private readonly home: { target: Vec3; distance: number };

  constructor(focus: Vec3, distance: number, limits: CameraLimits) {
    this.limits = { ...limits, accessAxis: norm(limits.accessAxis) };
    this.target = [...focus];
    this.dir = this.limits.accessAxis;
    this.distance = distance;
    this.home = { target: [...focus], distance };
  }

  reset(): void {
    this.target = [...this.home.target];
    this.dir = this.limits.accessAxis;
    this.distance = this.home.distance;
  }

  /** Look at the target from the direction `dir` (camera side), as far as the access cone allows. */
  look(dir: Vec3): void {
    this.dir = clampToCone(norm(dir), this.limits.accessAxis, this.limits.accessConeRad);
  }

  position(): Vec3 {
    return [
      this.target[0] + this.dir[0] * this.distance,
      this.target[1] + this.dir[1] * this.distance,
      this.target[2] + this.dir[2] * this.distance,
    ];
  }

  /** Screen-aligned right/up vectors. */
  basis(): { right: Vec3; up: Vec3 } {
    const worldUp: Vec3 = [0, 1, 0];
    let right = cross(worldUp, this.dir);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
    right = norm(right);
    const up = norm(cross(this.dir, right));
    return { right, up };
  }

  /** Orbit: yaw around world up, pitch around the screen right axis (radians). */
  orbit(yaw: number, pitch: number): void {
    let d = rotateAround(this.dir, [0, 1, 0], -yaw);
    const { right } = this.basisFor(d);
    const pitched = rotateAround(d, right, pitch);
    if (Math.abs(pitched[1]) < 0.995) d = pitched;
    this.dir = clampToCone(norm(d), this.limits.accessAxis, this.limits.accessConeRad);
  }

  /** Twist gesture: rotate around the access axis. */
  twist(angle: number): void {
    this.dir = clampToCone(
      norm(rotateAround(this.dir, this.limits.accessAxis, angle)),
      this.limits.accessAxis,
      this.limits.accessConeRad,
    );
  }

  /** Pan in screen units, `dx`/`dy` as fractions of the view height. */
  pan(dx: number, dy: number, viewHeightAtTarget: number): void {
    const { right, up } = this.basis();
    const sx = -dx * viewHeightAtTarget;
    const sy = dy * viewHeightAtTarget;
    const t: Vec3 = [
      this.target[0] + right[0] * sx + up[0] * sy,
      this.target[1] + right[1] * sx + up[1] * sy,
      this.target[2] + right[2] * sx + up[2] * sy,
    ];
    const h = this.home.target;
    const L = this.limits.panLimit;
    this.target = [
      Math.max(h[0] - L, Math.min(h[0] + L, t[0])),
      Math.max(h[1] - L, Math.min(h[1] + L, t[1])),
      Math.max(h[2] - L, Math.min(h[2] + L, t[2])),
    ];
  }

  /** Centre the view on `p`, as far as the pan limit allows. */
  centre(p: Vec3): void {
    const h = this.home.target;
    const L = this.limits.panLimit;
    this.target = [0, 1, 2].map((q) => Math.max(h[q]! - L, Math.min(h[q]! + L, p[q]!))) as Vec3;
  }

  zoom(factor: number): void {
    this.distance = Math.max(
      this.limits.minDistance,
      Math.min(this.limits.maxDistance, this.distance * factor),
    );
  }

  private basisFor(d: Vec3): { right: Vec3 } {
    let right = cross([0, 1, 0], d);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
    return { right: norm(right) };
  }
}
