/**
 * Instrument held by its handle (Binya, 6/12/2026): the pointer is on the handle, the bur or
 * blade works at the end of the instrument, away from the pointer. Pure geometry against the
 * voxel volume, testable without WebGL.
 *
 * Instrument frame: `axis` points from the head towards the tip. The tip is `reachMm` in front
 * of the head centre (bur: working part + shank out of the head). The handle leaves the head
 * along `handle`: perpendicular to the axis for a contra-angle, behind it (-axis) for a straight
 * handpiece or a straight elevator. The pointer holds the handle `gripMm` from the head centre.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { isSolidAt, raycastVolume } from '../sim/raycast';

export interface InstrumentGeometry {
  /** Tip -> head centre along the axis (mm). */
  reachMm: number;
  handle: 'perpendicular' | 'axial';
  /** Perpendicular handle: lift towards the viewer (rad), the handle coming out of the mouth. */
  handleRiseRad: number;
  /** Head centre -> grip point along the handle (mm). */
  gripMm: number;
  /** Radius of the head that stops the plunge (mm); 0 = no stop. */
  headRadiusMm: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Unit vectors perpendicular to `axis` (any pair). */
export function perpendicularBasis(axis: Vec3): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = norm(cross(axis, ref));
  return [e1, cross(axis, e1)];
}

/**
 * Handle direction and the vector from the grip point to the tip.
 * `view` = direction of the line of sight, `screenDown` = world direction of the screen's down.
 */
export function instrumentFrame(
  axis: Vec3,
  view: Vec3,
  screenDown: Vec3,
  g: InstrumentGeometry,
): { handle: Vec3; gripToTip: Vec3 } {
  let handle: Vec3;
  if (g.handle === 'axial') {
    handle = scale(axis, -1);
  } else {
    // Towards the bottom of the screen and the viewer, then made perpendicular to the axis.
    const c = Math.cos(g.handleRiseRad);
    const s = Math.sin(g.handleRiseRad);
    let h: Vec3 = add(scale(screenDown, c), scale(view, -s));
    h = add(h, scale(axis, -dot(h, axis)));
    if (Math.hypot(h[0], h[1], h[2]) < 1e-6) h = add(scale(view, -1), scale(axis, dot(view, axis)));
    handle = norm(h);
  }
  // tip = head + axis * reach ; grip = head + handle * grip.
  return {
    handle,
    gripToTip: add(scale(axis, g.reachMm), scale(handle, -g.gripMm)),
  };
}

/**
 * Head stop: largest advance `u` (mm, along the axis) of an instrument whose tip would be at
 * `tipBase + axis * u`, before its head (a disc of radius `headRadiusMm`, `reachMm` behind the
 * tip) touches hard matter. Sampled on two rings around the axis (the centre is the bur's own
 * path). Infinity when there is no stop.
 */
export function headStop(
  vol: VoxelVolume,
  tipBase: Vec3,
  axis: Vec3,
  g: InstrumentGeometry,
  backMm: number,
  maxMm = 40,
): number {
  if (g.headRadiusMm <= 0) return Infinity;
  const [e1, e2] = perpendicularBasis(axis);
  const head0 = add(tipBase, scale(axis, -g.reachMm - backMm));
  let best = Infinity;
  for (const r of [g.headRadiusMm, g.headRadiusMm * 0.6])
    for (let q = 0; q < 12; q++) {
      const a = (q / 12) * 2 * Math.PI + (r === g.headRadiusMm ? 0 : Math.PI / 12);
      const start = add(head0, add(scale(e1, r * Math.cos(a)), scale(e2, r * Math.sin(a))));
      const hit = raycastVolume(vol, start, axis, backMm + maxMm);
      if (hit) best = Math.min(best, hit.distance - backMm);
    }
  return best;
}

const REMOVED = 64;

/**
 * Direction of a slot or gap around `centre`, in the plane perpendicular to `axis`: principal
 * direction of the drilled-away voxels (bone or 38 label, little density left) within
 * `radiusMm`. Null when too few are found.
 */
export function slotDirection(
  vol: VoxelVolume,
  centre: Vec3,
  axis: Vec3,
  radiusMm: number,
): Vec3 | null {
  const [e1, e2] = perpendicularBasis(axis);
  const h = vol.spacing;
  const [ci, cj, ck] = vol.worldToVoxel(centre);
  const rv = Math.ceil(radiusMm / h);
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = ck - rv; k <= ck + rv; k++)
    for (let j = cj - rv; j <= cj + rv; j++)
      for (let i = ci - rv; i <= ci + rv; i++) {
        if (!vol.inBounds(i, j, k)) continue;
        const idx = vol.index(i, j, k);
        const l = vol.labels[idx] as number;
        if (!DRILLABLE[l] || (vol.density[idx] as number) >= REMOVED) continue;
        const p: Vec3 = [
          vol.origin[0] + i * h - centre[0],
          vol.origin[1] + j * h - centre[1],
          vol.origin[2] + k * h - centre[2],
        ];
        if (dot(p, p) > radiusMm * radiusMm) continue;
        const x = dot(p, e1);
        const y = dot(p, e2);
        n++;
        sx += x;
        sy += y;
        sxx += x * x;
        syy += y * y;
        sxy += x * y;
      }
  if (n < 8) return null;
  const mx = sx / n;
  const my = sy / n;
  const cxx = sxx / n - mx * mx;
  const cyy = syy / n - my * my;
  const cxy = sxy / n - mx * my;
  // Principal axis of the 2x2 covariance.
  const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  return norm(add(scale(e1, Math.cos(ang)), scale(e2, Math.sin(ang))));
}

const DRILLABLE: Uint8Array = (() => {
  const t = new Uint8Array(256);
  for (const l of [
    Label.Cortical,
    Label.Cancellous,
    Label.Enamel38,
    Label.Dentin38,
    Label.Pulp38,
    Label.Pdl38,
  ])
    t[l] = 1;
  return t;
})();

/**
 * Where a flat blade moving along `axis` stops, on the line through `p`: the blade (width
 * along `bladeDir`, `thicknessMm` across) comes from outside the matter and slides in until one
 * of its sample lines meets hard matter. Returns the tip position, or null.
 */
export function bladeEntry(
  vol: VoxelVolume,
  p: Vec3,
  axis: Vec3,
  bladeDir: Vec3,
  widthMm: number,
  thicknessMm: number,
  minBackMm: number,
  maxBackMm = 40,
): Vec3 | null {
  const across = norm(cross(axis, bladeDir));
  const offsets: Vec3[] = [];
  const nw = Math.max(1, Math.round(widthMm / vol.spacing));
  for (let a = 0; a <= nw; a++)
    for (const b of [-0.5, 0.5]) {
      const w = (a / nw - 0.5) * widthMm;
      offsets.push(add(scale(bladeDir, w), scale(across, b * thicknessMm)));
    }
  let back = minBackMm;
  const free = (d: number) =>
    offsets.every((o) => !isSolidAt(vol, add(add(p, o), scale(axis, -d))));
  while (!free(back)) {
    back += vol.spacing;
    if (back > maxBackMm) return null;
  }
  let best = Infinity;
  for (const o of offsets) {
    const hit = raycastVolume(vol, add(add(p, o), scale(axis, -back)), axis, back + maxBackMm);
    if (hit) best = Math.min(best, hit.distance);
  }
  if (!Number.isFinite(best)) return null;
  return add(p, scale(axis, best - back));
}
