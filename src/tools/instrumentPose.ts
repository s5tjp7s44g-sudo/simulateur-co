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
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { IGNORE_SOFT_TISSUE, isSolidAt, raycastVolume } from '../sim/raycast';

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
 * Mesial direction of the arch at the 38 (towards the 37), level with the occlusal plane: where
 * the handle of the mandibular forceps leaves the mouth (Binya, question 70).
 */
export function mesialOf(l: Pick<CaseLandmarks, 'occlusalPlane' | 'axis37' | 'axis38'>): Vec3 {
  const n = l.occlusalPlane.normal;
  const d: Vec3 = [0, 1, 2].map((q) => l.axis37.point[q]! - l.axis38.point[q]!) as Vec3;
  return norm(add(d, scale(n, -dot(d, n))));
}

/**
 * Handle direction and the vector from the grip point to the tip.
 * `view` = direction of the line of sight, `screenDown` = world direction the perpendicular
 * handle leaves towards, before being lifted towards the viewer: the screen's down for a
 * contra-angle, the mesial for the mandibular forceps (`mesialOf`, question 70).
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

/**
 * Orientation of a flat blade (width along the returned direction, perpendicular to `axis`) that
 * goes deepest along `axis` from `p`: the blade turns itself into a slot or a gap, as the hand
 * does when it feels for the section line. Drilled voxels lose their label, so the gap is found
 * by where the blade can go, not by the labels around it. Ties (an intact surface) keep the
 * orientation closest to `prefer`, so the blade does not flicker. The blade may also shift up to
 * 1 mm sideways into a slot it would just miss (on screen, the depth of a point is hard to see).
 */
export function bladeFit(
  vol: VoxelVolume,
  p: Vec3,
  axis: Vec3,
  prefer: Vec3,
  widthMm: number,
  thicknessMm: number,
  minBackMm: number,
  ignore: Uint8Array = IGNORE_SOFT_TISSUE,
): { dir: Vec3; tip: Vec3 } | null {
  const [e1, e2] = perpendicularBasis(axis);
  type Fit = { dir: Vec3; tip: Vec3; d: number };
  const fitAt = (ang: number, side: number): Fit | null => {
    const dir = add(scale(e1, Math.cos(ang)), scale(e2, Math.sin(ang)));
    const q = add(p, scale(cross(axis, dir), side));
    const tip = bladeEntry(vol, q, axis, dir, widthMm, thicknessMm, minBackMm, 20, ignore);
    return tip ? { dir, tip, d: dot(add(tip, scale(p, -1)), axis) } : null;
  };
  const maxOf = (fits: (Fit | null)[]) => {
    let m = -Infinity;
    for (const f of fits) if (f) m = Math.max(m, f.d);
    return m;
  };
  // Coarse turn over half a circle (a blade and its reverse are the same), and feel sideways for
  // a slot (the rim of a bone window also stops some orientations: all sides are tried); the
  // nearest of the deepest positions wins.
  const step = Math.PI / STEPS;
  let coarse: (Fit | null)[] = [];
  let side = 0;
  let max = -Infinity;
  for (const s of SIDES) {
    const f = Array.from({ length: STEPS }, (_, q) => fitAt(q * step, s));
    const m = maxOf(f);
    if (m > max + SLOT_MM) {
      max = m;
      coarse = f;
      side = s;
    }
  }
  if (!Number.isFinite(max)) return null;
  const deep = coarse.map((f) => !!f && f.d > max - TIE_MM);
  if (coarse.every((f) => !!f && f.d > max - SLOT_MM)) {
    // No slot (a flat or gently curved surface): keep the orientation closest to the preferred
    // one, so that the blade neither turns nor slides on a slope.
    let best = coarse[0]!;
    for (const f of coarse)
      if (Math.abs(dot(f!.dir, prefer)) > Math.abs(dot(best.dir, prefer))) best = f!;
    return { dir: best.dir, tip: best.tip };
  }
  // Widest run of deepest orientations (circular), then the same at a finer step around it:
  // the blade is centred in the slot.
  let start = 0;
  let len = 0;
  for (let q = 0; q < STEPS; q++) {
    if (!deep[q] || deep[(q + STEPS - 1) % STEPS]) continue;
    let n = 0;
    while (n < STEPS && deep[(q + n) % STEPS]) n++;
    if (n > len) {
      len = n;
      start = q;
    }
  }
  const fine: (Fit | null)[] = [];
  for (let a = (start - 1) * step + step / FINE; a < (start + len) * step; a += step / FINE)
    fine.push(fitAt(a, side));
  const fmax = maxOf(fine);
  let fs = 0;
  let fl = 0;
  for (let q = 0; q < fine.length; q++) {
    const ok = (x: Fit | null) => !!x && x.d > fmax - TIE_MM;
    if (!ok(fine[q] ?? null) || (q > 0 && ok(fine[q - 1] ?? null))) continue;
    let n = 0;
    while (q + n < fine.length && ok(fine[q + n] ?? null)) n++;
    if (n > fl) {
      fl = n;
      fs = q;
    }
  }
  const f = fl > 0 ? fine[fs + Math.floor((fl - 1) / 2)] : coarse[start];
  return f ? { dir: f.dir, tip: f.tip } : null;
}

/** Sideways search for a slot (mm), nearest first. */
const SIDES = [0, -0.5, 0.5, -1, 1];
const FINE = 3;
/** Depth gain that makes a slot (mm): less than a fissure groove, more than a gentle slope. */
const SLOT_MM = 0.5;
const STEPS = 12;
const TIE_MM = 0.1;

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
  maxBackMm = 20,
  ignore: Uint8Array = IGNORE_SOFT_TISSUE,
): Vec3 | null {
  const across = norm(cross(axis, bladeDir));
  const offsets: Vec3[] = [];
  const nw = Math.max(1, Math.round(widthMm / (3 * vol.spacing)));
  for (let a = 0; a <= nw; a++)
    for (const b of [-0.5, 0.5]) {
      const w = (a / nw - 0.5) * widthMm;
      offsets.push(add(scale(bladeDir, w), scale(across, b * thicknessMm)));
    }
  let back = minBackMm;
  const free = (d: number) =>
    offsets.every((o) => !isSolidAt(vol, add(add(p, o), scale(axis, -d)), ignore));
  while (!free(back)) {
    back += vol.spacing;
    if (back > maxBackMm) return null;
  }
  let best = Infinity;
  for (const o of offsets) {
    const hit = raycastVolume(
      vol,
      add(add(p, o), scale(axis, -back)),
      axis,
      back + maxBackMm,
      ignore,
    );
    if (hit) best = Math.min(best, hit.distance);
  }
  if (!Number.isFinite(best)) return null;
  return add(p, scale(axis, best - back));
}
