/**
 * Reference paths of the « Démo du geste » (design 2026-12-07), computed from the case:
 * - trough: ball bur hugging the crown of the 38 on its buccal side, then distally up to the
 *   middle of the distal face, from the bone crest down to the cervical plane, clear of the 37;
 * - sections: fissure bur in the crown plane (leaving a lingual margin) or in the root plane
 *   (through), its axis the access direction projected into the plane, sweeping across the tooth.
 * Pure functions: they read the volume, never change it.
 */
import type { CaseLandmarks, FlapLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { Label } from '../anatomy/labels';
import { burBounds, sdBur, type BurShape, type BurPose } from '../sim/bur';
import { components, TOOTH38_LABELS, toothBox, toothMask } from '../sim/fragments';
import { crestZAt, lingualOfCrest } from '../sim/incision';

/** Bur pose: `tip` is the deepest point, `axis` the unit direction of advance (into tissue). */
export interface PathPoint {
  tip: Vec3;
  axis: Vec3;
  /**
   * Ball bur: radius (mm). Any axis will do, only the ball's centre matters: the tip is then
   * the centre plus the instrument's own axis times this radius.
   */
  ball?: number;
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
export const CLEAR_37 = 0.25;
/** Clearance kept between the bur surface and the canal (mm): the IAN_CONTACT rule fires at 0.5. */
export const CLEAR_CANAL = 0.6;
/**
 * Gap between the ball and the crown (mm): beyond the bur's contact tolerance (0.35 mm), so the
 * ball runs in bone along the crown without rubbing the enamel.
 */
const TOOTH_GAP_MM = 0.5;
/** Path of the ball down to its place, checked clear of the 37 (mm along the axis). */
export const PLUNGE_MM = 4;
/** Angular step of the trough (rad). */
const ARC_STEP = Math.PI / 36;
/** The buccal arc ends, and the distal arc starts, at the disto-buccal angle. */
const DISTO_BUCCAL = (3 * Math.PI) / 4;
/** Spacing of the section lines across the tooth (mm). */
const LINE_STEP = 0.4;
/** Depth gained per section pass along the bur (mm), half the fissure blade. */
const SECTION_PASS_MM = 3;
/** Tip of the bur to the head of the contra-angle (mm): the shank in between. */
const SHANK_MM = 10;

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
/** Bone or tooth: what the neck of a bur cannot go through (soft tissues are pushed aside). */
const HARD = new Set<number>([
  Label.Cortical,
  Label.Cancellous,
  Label.Pdl38,
  Label.Enamel38,
  Label.Dentin38,
  Label.Tooth37,
]);
function isHard(vol: VoxelVolume, p: Vec3): boolean {
  const n = voxelIndex(vol, p);
  return n >= 0 && HARD.has(vol.labels[n] as number) && (vol.density[n] as number) > SOLID;
}

function isTooth38(vol: VoxelVolume, p: Vec3): boolean {
  const n = voxelIndex(vol, p);
  return (
    n >= 0 && TOOTH38_LABELS[vol.labels[n] as number] === 1 && (vol.density[n] as number) > SOLID
  );
}

/**
 * The bur at `pose` would cut bone, or reach soft tissue, lingual of the 38's bucco-lingual middle
 * (z below `zMid`): the drilling does not touch the lingual side (Binya, 14/12/2026: « On n'est
 * même pas censé toucher l'os lingual lors du fraisage »; 7/12/2026: the trough stops at the
 * middle of the distal face, the lingual nerve passes lingually). The tooth itself does not count.
 */
export function reachesLingual(
  vol: VoxelVolume,
  shape: BurShape,
  pose: BurPose,
  zMid: number,
): boolean {
  const h = vol.spacing;
  const [ox, oy, oz] = vol.origin;
  // Soft tissue as the App stops the bur on it: within its radius of the tip, too.
  const r2 = shape.radius * shape.radius;
  const b = burBounds(shape, pose, shape.radius + h);
  if (b.min[2] >= zMid) return false;
  const i0 = Math.max(0, Math.floor((b.min[0] - ox) / h));
  const j0 = Math.max(0, Math.floor((b.min[1] - oy) / h));
  const k0 = Math.max(0, Math.floor((b.min[2] - oz) / h));
  const i1 = Math.min(vol.nx - 1, Math.ceil((b.max[0] - ox) / h));
  const j1 = Math.min(vol.ny - 1, Math.ceil((b.max[1] - oy) / h));
  const k1 = Math.min(vol.nz - 1, Math.ceil((zMid - oz) / h) - 1, Math.ceil((b.max[2] - oz) / h));
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const n = vol.index(i, j, k);
        const l = vol.labels[n];
        if (l !== Label.Cortical && l !== Label.Cancellous && l !== Label.SoftTissue) continue;
        if ((vol.density[n] as number) <= SOLID) continue;
        const x = ox + i * h;
        const y = oy + j * h;
        const z = oz + k * h;
        if (sdBur(shape, pose, x, y, z) <= 0) return true;
        const d2 = (x - pose.tip[0]) ** 2 + (y - pose.tip[1]) ** 2 + (z - pose.tip[2]) ** 2;
        if (l === Label.SoftTissue && d2 <= r2) return true;
      }
  return false;
}

/** Smallest signed distance from the bur surface to solid voxels with one of `labels`. */
export function clearance(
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

// The virtual ligament space (question 69) is drawn as bone: cleared as bone.
const BONE = [Label.Cortical, Label.Cancellous, Label.Pdl38];

/**
 * Trough passes. A bur digs along its own axis and cannot undercut the crown: the trough is cut
 * in slices across the bur axis, `passDepthMm` apart, from the top of the crown down to the
 * cervical plane, each slice at least as wide as those above it (the shank goes down the gutter
 * already cut). The arc is measured round the axis of the 38: mesial (0) to disto-buccal (3π/4)
 * for `buccal`, on to the middle of the distal face (π) for `distal`. Points too close to the 37
 * (the ball, all the way down its plunge), points the instrument cannot reach, and passes with
 * no bone to remove are left out. `accessAxis` is the bur axis (direction of advance).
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
    /** Points the instrument can work at (the App's head stop); absent: all. */
    reachable?: (p: PathPoint) => boolean;
    /**
     * Axis the hand has with the ball at `p` (it varies across the field with the perspective);
     * absent: `accessAxis` everywhere. Each column of the trough is cut along its own axis.
     */
    axisAt?: (p: Vec3) => Vec3;
  },
): Pass[] {
  const f = crownFrame(l);
  const r = o.ballRadiusMm;
  const ball: BurShape = { kind: 'ball', radius: r, length: 2 * r };
  const u0 = unit(o.accessAxis);
  const phis: number[] = [];
  for (let p = -0.3; p <= Math.PI + 0.6; p += Math.PI / 60) phis.push(p);
  /** Directions across the axis u, oriented as the tooth: 0 mesial, π/2 buccal, π distal. */
  const across = (u: Vec3, p: number): Vec3 => {
    const d2 = reject(f.distal, u);
    const k = dot(f.buccal, d2);
    const b2 = reject(sub(f.buccal, [d2[0] * k, d2[1] * k, d2[2] * k]), u);
    const c = -Math.cos(p);
    const sn = Math.sin(p);
    return [d2[0] * c + b2[0] * sn, d2[1] * c + b2[1] * sn, d2[2] * c + b2[2] * sn];
  };
  /** Outer tooth surface across u at advance d (from the cervical centre), along direction p. */
  const rho = (u: Vec3, d: number, p: number): number | null => {
    const dir = across(u, p);
    const from = add(f.centre, u, d);
    let last: number | null = null;
    for (let t = -12; t <= 15; t += STEP) if (isTooth38(vol, add(from, dir, t))) last = t;
    return last;
  };
  // Top of the crown along the bur axis.
  let dTop = -25;
  for (; dTop < 10; dTop += 0.5)
    if (phis.some((p, i) => i % 6 === 0 && rho(u0, dTop, p) !== null)) break;
  const [a0, a1] = o.arc === 'buccal' ? [0, DISTO_BUCCAL] : [DISTO_BUCCAL, Math.PI];
  const offset = r + TOOTH_GAP_MM + (o.widenMm ?? 0);
  // From well above the crown: the first passes with bone start at the bone's surface (the
  // shank stays in air or in the gutter already cut).
  const depths: number[] = [];
  for (let d = dTop - 10; d < dTop + 30; d += o.passDepthMm) depths.push(d);
  type Ball = { c: Vec3; h: number; th: number };
  /**
   * One column of the trough (direction p, bur axis u): a ball per slice down to the cervical
   * plane, at the widest outline of the crown down to it (a straight bur cannot undercut the
   * crown), then the floor at height 0.
   */
  const column = (u: Vec3, p: number): (Ball | null)[] => {
    const dir = across(u, p);
    const at = (d: number, w: number): Ball => {
      const c = add(add(f.centre, u, d), dir, w + offset);
      const v = sub(c, f.centre);
      return { c, h: dot(v, f.axis), th: Math.atan2(dot(v, f.buccal), -dot(v, f.distal)) };
    };
    let w = -Infinity;
    for (const d of depths) {
      const q = rho(u, d, p);
      if (q !== null) w = Math.max(w, q);
      if (Number.isFinite(w) && at(d, w).h < 0) break;
    }
    const out: (Ball | null)[] = depths.map(() => null);
    if (!Number.isFinite(w)) return [...out, null];
    let floor: Ball | null = null;
    for (let k = 0; k < depths.length; k++) {
      const b = at(depths[k]!, w);
      if (b.h >= 0) out[k] = b;
      else {
        const before = k > 0 ? at(depths[k - 1]!, w) : null;
        if (before && before.h >= 0) {
          const dz = depths[k - 1]! + ((depths[k]! - depths[k - 1]!) * before.h) / (before.h - b.h);
          floor = at(dz, w);
        }
        break;
      }
    }
    return [...out, floor];
  };
  // Each column along the hand's axis there (read at the column's floor, or deepest ball).
  const axes: Vec3[] = [];
  const cols = phis.map((p) => {
    let col = column(u0, p);
    let u = u0;
    const ref = [...col].reverse().find((b) => b);
    if (o.axisAt && ref) {
      u = unit(o.axisAt(ref.c));
      col = column(u, p);
    }
    axes.push(u);
    return col;
  });
  const inArc = (th: number) => th >= a0 - 1e-9 && th <= a1 + 1e-9;
  const nRows = depths.length + 1;
  const toPose = (c: Vec3, u: Vec3): PathPoint | null => {
    const pose = { tip: add(c, u, r), axis: u, ball: r };
    // The ball comes down along the axis to its place: clear of the 37 all the way.
    for (let s = 0; s <= PLUNGE_MM; s += 0.5) {
      const back = { tip: add(pose.tip, u, -s), axis: u };
      if (clearance(vol, ball, back, [Label.Tooth37], CLEAR_37) < CLEAR_37 + 0.25) return null;
    }
    if (o.reachable && !o.reachable(pose)) return null;
    if (reachesLingual(vol, ball, pose, l.axis38.point[2])) return null;
    return pose;
  };
  // A ball kept deep down needs the gutter above it for its shank: bottom-up, a direction in the
  // arc at some depth is kept at every depth above.
  const keep = cols.map((col) => {
    const kp = col.map(() => false);
    let need = false;
    for (let k = nRows - 1; k >= 0; k--) {
      const b = col[k];
      if (b && (inArc(b.th) || need)) kp[k] = need = true;
    }
    return kp;
  });
  // Top-down: a direction the instrument cannot work at (the 37, the head stop) stays out below.
  const blocked = phis.map(() => false);
  const slices: (PathPoint | null)[][] = [];
  for (let k = 0; k < nRows; k++)
    slices.push(
      phis.map((_, i): PathPoint | null => {
        const b = cols[i]![k];
        if (!b || !keep[i]![k] || blocked[i]) return null;
        const pose = toPose(b.c, axes[i]!);
        if (!pose) blocked[i] = true;
        return pose;
      }),
    );
  const out: Pass[] = [];
  for (const row of slices) {
    const bone = row.some((p) => p && clearance(vol, ball, p, BONE, 0) < 0);
    if (bone) out.push(...runs(row));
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
  o: {
    plane: 'crown' | 'roots';
    burRadiusMm: number;
    lingualMarginMm?: number;
    accessAxis: Vec3;
    /** Poses the instrument can take (the head of the contra-angle stops short elsewhere). */
    reachable?: (p: PathPoint) => boolean;
    /** Called with the most a line had to be shortened to stay within reach (mm), if any. */
    onShort?: (mm: number) => void;
  },
): Pass[] {
  const f0 = sectionFrame(l, o.plane, o.accessAxis);
  const shape: BurShape = { kind: 'fissure', radius: o.burRadiusMm, length: 6 };
  type Line = { from: Vec3; entry: number; end: number };
  const linesAlong = (along: Vec3, across: Vec3) => {
    const lines: Line[] = [];
    let total = 0;
    let short = 0;
    for (let s = -15; s <= 15; s += LINE_STEP) {
      const from = add(f0.origin, across, s);
      const span = toothSpan(vol, from, along);
      if (!span) continue;
      const [entry, exit] = span;
      let end = o.lingualMarginMm ? exit - o.lingualMarginMm : exit + CLEAR_37;
      // The margin holds for the whole width of the bur: where the far face is oblique (the ends
      // of the crown), its rim would reach the face before its axis does.
      if (o.lingualMarginMm)
        for (let q = 0; q < 8; q++) {
          const a = (q / 8) * 2 * Math.PI;
          const rim = add(
            add(from, across, o.burRadiusMm * Math.cos(a)),
            f0.normal,
            o.burRadiusMm * Math.sin(a),
          );
          const sp = toothSpan(vol, rim, along);
          if (sp) end = Math.min(end, sp[1] - o.lingualMarginMm);
        }
      const pose = (t: number): BurPose => ({ tip: add(from, along, t), axis: along });
      // Never the lingual side's bone or soft tissue (the tooth is cut through, not them).
      if (o.plane === 'crown')
        for (let t = entry; t <= end; t += STEP)
          if (reachesLingual(vol, shape, pose(t), l.axis38.point[2])) {
            end = t - STEP;
            break;
          }
      while (
        end > entry &&
        clearance(vol, shape, pose(end), [Label.Canal], CLEAR_CANAL) < CLEAR_CANAL
      )
        end -= STEP;
      if (end <= entry) continue;
      if (clearance(vol, shape, pose(end), [Label.Tooth37], CLEAR_37) < CLEAR_37 + 0.25) continue;
      total++;
      // The bur goes in from the outermost bone or tooth met along the line: the passes count
      // from there, so each one cuts the slot that the neck of the next one runs in.
      let start = entry;
      for (let t = entry; t >= -15; t -= STEP) if (isHard(vol, add(from, along, t))) start = t;
      // The shank, up to the head (10 mm), keeps clear of the 37 at every depth of the line.
      const first = Math.min(end, start + SECTION_PASS_MM);
      let clear = true;
      for (let t = first - SHANK_MM; t <= end - shape.length && clear; t += 0.5)
        for (let q = 0; q <= 8 && clear; q++) {
          const a = (q / 8) * 2 * Math.PI;
          const r = q === 8 ? 0 : o.burRadiusMm + 0.5;
          const c = add(
            add(add(from, along, t), across, r * Math.cos(a)),
            f0.normal,
            r * Math.sin(a),
          );
          const n = voxelIndex(vol, c);
          if (n >= 0 && vol.labels[n] === Label.Tooth37) clear = false;
        }
      if (!clear) continue;
      // Within reach: the head of the contra-angle stops the bur short of the far end.
      let reach = end;
      if (o.reachable) while (reach > start && !o.reachable(pose(reach))) reach -= STEP;
      short = Math.max(short, end - reach);
      if (reach <= start) continue;
      lines.push({ from, entry: start, end: reach });
    }
    return { lines, total, short };
  };
  // The in-plane direction closest to the access whose lines all keep the shank off the 37 and
  // within reach (the access direction itself may run through the 37, e.g. for the roots).
  // The direction closest to the access with all its lines clear (most lines otherwise). Reach
  // does not move it: lines are shortened to it, and the shortfall reported.
  let best: { lines: Line[]; along: Vec3; short: number } | null = null;
  for (let deg = 0; deg <= 60; deg += 6)
    for (const sgn of deg ? [1, -1] : [1]) {
      const th = (sgn * deg * Math.PI) / 180;
      const along = unit(add(add(f0.along, f0.along, Math.cos(th) - 1), f0.across, Math.sin(th)));
      const across = unit(cross(f0.normal, along));
      const r = linesAlong(along, across);
      if (!best || r.lines.length > best.lines.length)
        best = { lines: r.lines, along, short: r.short };
      if (r.total > 0 && r.lines.length === r.total) {
        deg = Infinity;
        break;
      }
    }
  if (best && best.short > 0) o.onShort?.(best.short);
  if (!best || !best.lines.length) return [];
  const { lines, along } = best;
  const maxL = Math.max(...lines.map((q) => q.end - q.entry));
  const K = Math.max(1, Math.ceil(maxL / SECTION_PASS_MM));
  const out: Pass[] = [];
  for (let k = 1; k <= K; k++) {
    const row = lines.map((q) => ({
      tip: add(q.from, along, q.entry + ((q.end - q.entry) * k) / K),
      axis: along,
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
 * Where the elevator goes next into the section: at the line of the plane nearest the tooth
 * still bridging it, in a piece that holds tooth on both sides (more than 1 mm off the plane),
 * 1 mm into the tooth from its near surface along the bur axis. Null once no piece crosses the
 * plane. A turn of the elevator breaks the bridge near its tip only: where the bridge is long
 * (the whole width of the crown), it is turned again where the bridge still holds.
 */
export function sectionBridge(
  vol: VoxelVolume,
  l: CaseLandmarks,
  plane: 'crown' | 'roots',
  accessAxis: Vec3,
): PathPoint | null {
  const f = sectionFrame(l, plane, accessAxis);
  const box = toothBox(vol);
  const mask = toothMask(vol, box);
  const sx = box.i1 - box.i0;
  const sy = box.j1 - box.j0;
  const { comp } = components(mask, sx, sy, box.k1 - box.k0);
  const h = vol.spacing;
  const off = (n: number): number => {
    const p: Vec3 = [
      vol.origin[0] + (box.i0 + (n % sx)) * h,
      vol.origin[1] + (box.j0 + (Math.floor(n / sx) % sy)) * h,
      vol.origin[2] + (box.k0 + Math.floor(n / (sx * sy))) * h,
    ];
    return dot(sub(p, f.origin), f.normal);
  };
  const above = new Set<number>();
  const below = new Set<number>();
  for (let n = 0; n < mask.length; n++) {
    const c = comp[n] as number;
    if (!c) continue;
    const s = off(n);
    if (s > 1) above.add(c);
    else if (s < -1) below.add(c);
  }
  let across = 0;
  let count = 0;
  for (let n = 0; n < mask.length; n++) {
    const c = comp[n] as number;
    if (!c || !above.has(c) || !below.has(c) || Math.abs(off(n)) > 1) continue;
    const p: Vec3 = [
      vol.origin[0] + (box.i0 + (n % sx)) * h,
      vol.origin[1] + (box.j0 + (Math.floor(n / sx) % sy)) * h,
      vol.origin[2] + (box.k0 + Math.floor(n / (sx * sy))) * h,
    ];
    across += dot(sub(p, f.origin), f.across);
    count++;
  }
  if (!count) return null;
  const at = across / count;
  let best: { s: number; entry: number } | null = null;
  for (let s = -15; s <= 15; s += LINE_STEP) {
    const from = add(f.origin, f.across, s);
    const a = toothSpan(vol, add(from, f.normal, 1.5), f.along);
    const b = toothSpan(vol, add(from, f.normal, -1.5), f.along);
    if (!a && !b) continue;
    const entry = Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity);
    if (!best || Math.abs(s - at) < Math.abs(best.s - at)) best = { s, entry };
  }
  if (!best) return null;
  return { tip: add(add(f.origin, f.across, best.s), f.along, best.entry + 1), axis: f.along };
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
  const centre = add(surf, dir, o.ballRadiusMm + TOOTH_GAP_MM);
  return { tip: add(centre, axis, o.ballRadiusMm), axis };
}

// --- Flap (M3): scalpel, Molt and retractor ---------------------------------------------------

const DOWN: Vec3 = [0, -1, 0];
/** Spacing of the points along a scalpel or Molt pass (mm). */
const SOFT_POINT_MM = 0.5;
/** Spacing of the Molt's rows (mm). */
const ROW_MM = 1;
/**
 * Ergonomics (not clinical): kept this far inside the reference flap's lines (mm), so that the
 * Molt never presses on the gingiva beyond them (a tear).
 */
const INSIDE_MM = 0.5;
/**
 * Ergonomics (not clinical): seen from above, gingiva thicker than this (mm; over the crown) is
 * worked in two rows, the first SURFACE_MM under its surface, the second against the tooth or
 * bone, so that the Molt's reach takes it all.
 */
const THICK_MM = 3;
const SURFACE_MM = 1;
/** The Molt's first row runs this far buccal of the crest cut (mm). */
const CREST_SIDE_MM = 0.75;
/** Two rows whose ends are this close (mm) are swept as one, the Molt kept down between them. */
const LINK_MM = 2.5;
/**
 * The Molt held on the buccal side, its handle out towards the cheek and up, its end down and in
 * under the buccal flap. Over the crest and the strip it is held straight down.
 */
const BUCCAL_HOLD: Vec3 = [0, -Math.SQRT1_2, -Math.SQRT1_2];

/** Points every `stepMm` (at most) along the polyline, its own points included. */
function resample(poly: Vec3[], stepMm: number): Vec3[] {
  if (!poly.length) return [];
  const out: Vec3[] = [poly[0]!];
  for (let n = 1; n < poly.length; n++) {
    const a = poly[n - 1]!;
    const b = poly[n]!;
    const m = Math.max(1, Math.ceil(Math.hypot(...sub(b, a)) / stepMm - 1e-9));
    for (let s = 1; s < m; s++) out.push(add(a, sub(b, a), s / m));
    out.push(b);
  }
  return out;
}

/**
 * Scalpel passes along the three reference polylines (intrasulcular, crest, release), points
 * every 0.5 mm, the blade's axis straight down into the gingiva (as liftReference cuts).
 */
export function incisionPasses(ref: FlapLandmarks): Pass[] {
  return [ref.intrasulcular, ref.crest, ref.release]
    .filter((poly) => poly.length >= 2)
    .map((poly) => ({
      points: resample(poly, SOFT_POINT_MM).map((tip) => ({ tip, axis: DOWN })),
    }));
}

/** The gingiva met first along a line of voxels: its two ends (centres), outer and inner. */
type GumColumn = { outer: Vec3; inner: Vec3 } | null;

/**
 * The gingiva met first along `cells` (voxel indices, from outside in) while `keep` holds; null
 * when the first solid matter met is not gingiva.
 */
function gumColumn(
  vol: VoxelVolume,
  cells: Iterable<[number, number, number]>,
  keep: (p: Vec3) => boolean,
): GumColumn {
  let outer: Vec3 | null = null;
  let inner: Vec3 | null = null;
  for (const [i, j, k] of cells) {
    if (!vol.inBounds(i, j, k)) continue;
    const n = vol.index(i, j, k);
    if ((vol.density[n] as number) <= SOLID) {
      if (inner) break;
      continue;
    }
    const w = vol.voxelToWorld(i, j, k);
    if (vol.labels[n] !== Label.SoftTissue || !keep(w)) break;
    outer ??= w;
    inner = w;
  }
  return outer && inner ? { outer, inner } : null;
}

/**
 * The Molt's rows over a line of columns: against the bone or tooth under the gingiva (its inner
 * end: the Molt lifts the flap off them, from beneath); with `layers`, where the gingiva is
 * thicker than THICK_MM, first a row near its surface.
 */
function moltRows(cols: GumColumn[], layers: boolean): (Vec3 | null)[][] {
  const inner = cols.map((c) => c?.inner ?? null);
  if (!layers) return [inner];
  const thick = cols.map((c) =>
    c && Math.hypot(...sub(c.outer, c.inner)) > THICK_MM
      ? add(c.outer, unit(sub(c.inner, c.outer)), SURFACE_MM)
      : null,
  );
  return thick.some((p) => p) ? [thick, inner] : [inner];
}

/**
 * Rows (lists of points, null where there is nothing to press) into passes, row after row: each
 * row split where a point is missing; the next run is the nearest end of a run left in this row
 * or the next (swept from that end), joined to the last pass when it starts within LINK_MM of
 * its end (the Molt kept down in between).
 */
function sweep(rows: (Vec3 | null)[][], axis: Vec3): Pass[] {
  const left: { row: number; pts: Vec3[] }[] = [];
  rows.forEach((row, r) => {
    let cur: Vec3[] = [];
    for (const p of [...row, null]) {
      if (p) cur.push(p);
      else if (cur.length) {
        left.push({ row: r, pts: cur });
        cur = [];
      }
    }
  });
  const out: Pass[] = [];
  let end: Vec3 | null = null;
  while (left.length) {
    const first = left[0]!.row;
    let best = 0;
    let flip = false;
    let bestD = Infinity;
    if (end)
      left.forEach((run, n) => {
        if (run.row > first + 1) return;
        const ds = Math.hypot(...sub(run.pts[0]!, end!));
        const de = Math.hypot(...sub(run.pts[run.pts.length - 1]!, end!));
        if (Math.min(ds, de) < bestD) {
          bestD = Math.min(ds, de);
          best = n;
          flip = de < ds;
        }
      });
    const run = left.splice(best, 1)[0]!;
    const pts = (flip ? [...run.pts].reverse() : run.pts).map((tip) => ({ tip, axis }));
    if (end && bestD <= LINK_MM) out[out.length - 1]!.points.push(...pts);
    else out.push({ points: pts });
    end = pts[pts.length - 1]!.tip;
  }
  return out;
}

/** `n` + 1 values from a to b, evenly spaced at most `step` apart. */
function spaced(a: number, b: number, step: number): number[] {
  const n = Math.max(1, Math.ceil((b - a) / step - 1e-9));
  return Array.from({ length: n + 1 }, (_, q) => a + ((b - a) * q) / n);
}

/**
 * Molt passes, points every 0.5 mm, from the cuts outwards:
 * 1. along the crest cut, CREST_SIDE_MM buccal of it, seen from above (over the crown, the
 *    gingiva between the cut and the buccal bone, which the cheek rows do not see);
 * 2. the buccal flap seen from the cheek, rows every 1 mm from the top of the crest and release
 *    cuts down to hingeY, from INSIDE_MM distal of the 37's mesial contact to the flap's distal
 *    end;
 * 3. the lingual strip seen from above, rows every 1 mm from the crest cut out to
 *    stripMm − INSIDE_MM lingually (across the crest alone), distal of the crest's start.
 * Buccal points stay INSIDE_MM buccal of the reference line (mesially, of the 37's gingival
 * margin), strip points INSIDE_MM lingual of the crest: the Molt never presses beyond the flap's
 * edges. Each point is in the gingiva first met, against the bone or tooth (moltRows), read on
 * the volume as it is when planned (the cuts made). Rows that start where the last one ended are
 * swept as one (sweep).
 */
export function elevationPasses(vol: VoxelVolume, ref: FlapLandmarks, stripMm: number): Pass[] {
  const h = vol.spacing;
  const first = ref.crest[0];
  if (!first) return [];
  const x0 = first[0];
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const q of [...ref.crest, ...ref.release]) {
    maxX = Math.max(maxX, q[0]);
    maxY = Math.max(maxY, q[1]);
  }
  const crestOnly: FlapLandmarks = { ...ref, release: [] };
  let cEnd = -Infinity;
  let zHi = -Infinity;
  let zLo = Infinity;
  for (const q of ref.crest) {
    cEnd = Math.max(cEnd, q[0]);
    zHi = Math.max(zHi, q[2]);
    zLo = Math.min(zLo, q[2]);
  }
  /** The column at (x, z), from above down. */
  const fromAbove = (x: number, z: number, keep: (p: Vec3) => boolean): GumColumn => {
    const [i, , k] = vol.worldToVoxel([x, 0, z]);
    function* cells(): Generator<[number, number, number]> {
      for (let j = vol.ny - 1; j >= 0; j--) yield [i, j, k];
    }
    return gumColumn(vol, cells(), keep);
  };
  const xs = spaced(x0 + h, cEnd, SOFT_POINT_MM);
  const buccalOf = (p: Vec3) => lingualOfCrest(ref, p) <= -INSIDE_MM;

  // 1. Along the crest cut, just buccal of it (over the crown, where the cheek rows do not see
  // the gingiva between the cut and the buccal bone).
  const crest = resample(ref.crest, SOFT_POINT_MM).filter((q) => q[0] > x0 + h);
  const beside = crest.map((q, n) => {
    const a = crest[Math.max(0, n - 1)]!;
    const b = crest[Math.min(crest.length - 1, n + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    // Buccal: right of the mesio-distal direction (+z for a segment heading +x).
    const k = CREST_SIDE_MM / l;
    const at: Vec3 = [q[0] - (b[2] - a[2]) * k, 0, q[2] + (b[0] - a[0]) * k];
    return buccalOf(at) ? fromAbove(at[0], at[2], buccalOf) : null;
  });
  const crestRows = moltRows(beside, true);

  // 2. The buccal flap, from the cheek inwards: mesial of the crest, buccal of the 37's gingival
  // margin; behind it, buccal of the crest and release.
  const cheekRows: (Vec3 | null)[][] = [];
  for (let y = Math.floor(maxY / ROW_MM) * ROW_MM; y >= ref.hingeY + ROW_MM / 2; y -= ROW_MM)
    cheekRows.push(
      ...moltRows(
        spaced(ref.mesialX + INSIDE_MM, maxX, SOFT_POINT_MM).map((x) => {
          const [i, j] = vol.worldToVoxel([x, y, 0]);
          const keep = (p: Vec3) => (x <= x0 ? p[2] >= crestZAt(ref, x) - INSIDE_MM : buccalOf(p));
          function* cells(): Generator<[number, number, number]> {
            for (let k = vol.nz - 1; k >= 0; k--) yield [i, j, k];
          }
          return gumColumn(vol, cells(), keep);
        }),
        false,
      ),
    );

  // 3. Lingual strip: across the crest alone (not the release), z falling from the crest out.
  const stripRows: (Vec3 | null)[][] = [];
  for (let z = Math.floor(zHi / ROW_MM) * ROW_MM; z >= zLo - stripMm; z -= ROW_MM)
    stripRows.push(
      ...moltRows(
        xs.map((x) => {
          const l = lingualOfCrest(crestOnly, [x, 0, z]);
          return l >= INSIDE_MM && l <= stripMm - INSIDE_MM ? fromAbove(x, z, () => true) : null;
        }),
        true,
      ),
    );
  return [...sweep(crestRows, DOWN), ...sweep(cheekRows, BUCCAL_HOLD), ...sweep(stripRows, DOWN)];
}

/**
 * Where the retractor goes: buccal, in the middle of the flap mesio-distally, hingeY + 1 mm up,
 * resting on the bone or tooth under the flap (the first of them met from the cheek, gingiva
 * passed through), upright (as the App draws it once placed).
 */
export function retractorPoint(vol: VoxelVolume, ref: FlapLandmarks): PathPoint {
  let maxX = -Infinity;
  for (const q of [...ref.crest, ...ref.release]) maxX = Math.max(maxX, q[0]);
  const x = (ref.mesialX + maxX) / 2;
  const y = ref.hingeY + 1;
  const [i, j] = vol.worldToVoxel([x, y, 0]);
  let z = crestZAt(ref, x);
  for (let k = vol.nz - 1; k >= 0; k--) {
    if (!vol.inBounds(i, j, k)) continue;
    const n = vol.index(i, j, k);
    if (HARD.has(vol.labels[n] as number) && (vol.density[n] as number) > SOLID) {
      z = vol.origin[2] + (k + 1) * vol.spacing;
      break;
    }
  }
  return { tip: [x, y, z], axis: DOWN };
}
