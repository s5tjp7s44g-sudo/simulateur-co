import type { Vec3 } from '../anatomy/caseFormat';

/** Bur geometry (Spec §8.2): a ball, or a flat-ended cylinder (fissure / Lindemann). */
export interface BurShape {
  kind: 'ball' | 'fissure';
  radius: number;
  /** Working length (fissure only). */
  length: number;
}

/** Radius of the drawn shank (mm, drawing only). */
export const SHANK_RADIUS_MM = 0.8;

/**
 * Radius of the neck and shank behind the working part: never wider than the working part, so
 * the bur fits in the channel it cuts (the neck of a small round bur is thinner than its head).
 */
export function shankRadius(shape: BurShape): number {
  return Math.min(SHANK_RADIUS_MM, shape.radius);
}

/** `tip` is the deepest point of the bur; `axis` is the unit direction of advance (into tissue). */
export interface BurPose {
  tip: Vec3;
  axis: Vec3;
}

/** Signed distance from point (x,y,z) to the bur surface (negative inside). */
export function sdBur(shape: BurShape, pose: BurPose, x: number, y: number, z: number): number {
  const [tx, ty, tz] = pose.tip;
  const [ax, ay, az] = pose.axis;
  if (shape.kind === 'ball') {
    const cx = tx - ax * shape.radius;
    const cy = ty - ay * shape.radius;
    const cz = tz - az * shape.radius;
    return Math.hypot(x - cx, y - cy, z - cz) - shape.radius;
  }
  // Capped cylinder from the tip back along -axis over `length`.
  const px = x - tx;
  const py = y - ty;
  const pz = z - tz;
  const along = -(px * ax + py * ay + pz * az); // 0 at tip, positive towards the handpiece
  const rx = px + along * ax;
  const ry = py + along * ay;
  const rz = pz + along * az;
  const radial = Math.hypot(rx, ry, rz) - shape.radius;
  const axial = Math.abs(along - shape.length / 2) - shape.length / 2;
  return Math.min(Math.max(radial, axial), 0) + Math.hypot(Math.max(radial, 0), Math.max(axial, 0));
}

/** Axis-aligned bounding box of the bur (mm), expanded by `margin`. */
export function burBounds(
  shape: BurShape,
  pose: BurPose,
  margin: number,
): { min: Vec3; max: Vec3 } {
  const r = shape.radius + margin;
  const back = shape.kind === 'ball' ? 2 * shape.radius : shape.length;
  const a = pose.tip;
  const b: Vec3 = [
    a[0] - pose.axis[0] * back,
    a[1] - pose.axis[1] * back,
    a[2] - pose.axis[2] * back,
  ];
  return {
    min: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r],
    max: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r],
  };
}
