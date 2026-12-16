/**
 * Soft-tissue gestures (M3), without WebGL: the scalpel's cuts, the Molt's elevation, the
 * Minnesota retractor that holds the flap, and the gingiva that stops the bur and the elevators
 * while it is in place. The App feeds the instrument's tip and draws the result.
 */
import type { FlapLandmarks, Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { unionBox, type VoxelBox } from '../sim/drilling';
import { FlapState, type ElevateResult } from '../sim/flap';
import {
  crestZAt,
  evaluateIncision,
  incisionGoesLingual,
  type IncisionParams,
  type SegmentId,
  type SegmentStatus,
} from '../sim/incision';
import { gingivaAtTip, retractorIsLingual } from '../sim/softTissueChecks';

const N6 = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;

const SOLID = 127.5;
const DOWN: Vec3 = [0, -1, 0];
/** How far the retractor's edge is pressed into the tissue it rests on (non-clinical). */
const RETRACTOR_PRESS_MM = 0.5;

export interface SoftTissueParams {
  /** Scalpel: half its working width, and a full-thickness depth. */
  cut: IncisionParams;
  /** Molt working width / 2. */
  reachMm: number;
  /** distalLingualStripMm. */
  stripMm: number;
  envelopeTolMm: number;
  incisionTolMm: number;
  coverFraction: number;
  /** lingualIncisionMarginMm. */
  lingualMarginMm: number;
  /** flap.maxStrokeStepMm: a tip farther than this from the stroke's previous tip is a jump. */
  maxStrokeStepMm: number;
}

export type RetractorSide = 'buccal' | 'lingual';
export interface PlacedRetractor {
  tip: Vec3;
  axis: Vec3;
  /** Buccal side of the flap (it holds the flap off; over the 37: buccal of it) or lingual. */
  side: RetractorSide;
  /** Lingual and pressed under the lingual gingiva: LINGUAL_RETRACTOR. */
  underLingual: boolean;
}

/** Reminder raised by gingiva still in place under an instrument. */
export type GingivaReminder = 'LIFT_FLAP_FIRST' | 'PLACE_RETRACTOR';

export class SoftTissue {
  readonly flap: FlapState;
  /** The retractor left on the field, if any. */
  retractor: PlacedRetractor | null = null;
  /** Voxels lifted so far (buccal flap and strip). */
  lifted = 0;
  /** Bumped whenever the lifted set or the reflection changes (the drawn pieces change). */
  version = 0;
  /** The Molt is pressed on the field. */
  private moltHeld = false;

  constructor(
    vol: VoxelVolume,
    readonly ref: FlapLandmarks,
    private readonly p: SoftTissueParams,
  ) {
    this.flap = new FlapState(vol, ref, {
      reachMm: p.reachMm,
      stripMm: p.stripMm,
      envelopeTolMm: p.envelopeTolMm,
      incisionTolMm: p.incisionTolMm,
    });
  }

  /**
   * Where a line of sight (origin, unit dir) first meets an incision, up to maxDist, or null.
   * An incision is a closed line in the tissue, not a gap: an instrument on the gingiva stays
   * on it rather than dropping to the bottom of the slit the cut left in the volume. Only a cut
   * voxel with solid tissue 6-adjacent to it counts: the cuts in gingiva since lifted float in
   * mid-air (above the exposed crown) and are no longer a slit in anything.
   */
  incisionOnRay(vol: VoxelVolume, origin: Vec3, dir: Vec3, maxDist: number): Vec3 | null {
    const step = vol.spacing * 0.5;
    const solidNext = (i: number, j: number, k: number): boolean => {
      for (const [di, dj, dk] of N6) {
        const [a, b, c] = [i + di, j + dj, k + dk];
        if (vol.inBounds(a, b, c) && vol.density[vol.index(a, b, c)]! > SOLID) return true;
      }
      return false;
    };
    for (let t = 0; t <= maxDist; t += step) {
      const p: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
      const [i, j, k] = vol.worldToVoxel(p);
      if (vol.inBounds(i, j, k) && this.flap.cut[vol.index(i, j, k)] && solidNext(i, j, k))
        return p;
    }
    return null;
  }

  /** The retractor holds the flap off the bone. */
  get held(): boolean {
    return this.retractor?.side === 'buccal';
  }

  /** Grade of the operator's cuts against the reference flap. */
  incision(vol: VoxelVolume): Record<SegmentId, SegmentStatus> {
    return evaluateIncision(
      vol,
      this.flap.cut,
      this.ref,
      this.p.incisionTolMm,
      this.p.coverFraction,
    );
  }

  /**
   * One scalpel stroke a → b, `axis` pointing into the tissue. Lingual when it opened gingiva
   * and its course on the surface (a → b, every 0.25 mm) goes lingual of the reference line:
   * the depth reached along an oblique axis (the mouse cuts along the line of sight) is not a
   * course towards the tongue.
   */
  cut(
    vol: VoxelVolume,
    a: Vec3,
    b: Vec3,
    axis: Vec3,
  ): { changed: VoxelBox | null; lingual: boolean } {
    const r = this.flap.incise(vol, a, b, axis, this.p.cut);
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.25));
    const course: Vec3[] = [];
    for (let s = 0; s <= n; s++)
      course.push([
        a[0] + ((b[0] - a[0]) * s) / n,
        a[1] + ((b[1] - a[1]) * s) / n,
        a[2] + ((b[2] - a[2]) * s) / n,
      ]);
    return {
      changed: r.changed,
      lingual: r.opened.length > 0 && incisionGoesLingual(course, this.ref, this.p.lingualMarginMm),
    };
  }

  /**
   * A scalpel sample of a stroke: `prev` is the stroke's previous tip (null on a new press). A
   * jump of the pointer (farther than maxStrokeStepMm) cuts nothing: the stroke restarts at
   * `tip`, as if the pen were lifted and put down again.
   */
  strokeCut(
    vol: VoxelVolume,
    prev: Vec3 | null,
    tip: Vec3,
    axis: Vec3,
  ): { changed: VoxelBox | null; lingual: boolean } {
    if (this.jumped(prev, tip)) return { changed: null, lingual: false };
    return this.cut(vol, prev ?? tip, tip, axis);
  }

  /** A Molt sample of a stroke: after a jump of the pointer, lifts and tears nothing. */
  strokeElevate(vol: VoxelVolume, prev: Vec3 | null, tip: Vec3): ElevateResult {
    if (this.jumped(prev, tip)) return { lifted: 0, torn: 0, tornAt: null, changed: null };
    return this.elevate(vol, tip);
  }

  private jumped(prev: Vec3 | null, tip: Vec3): boolean {
    return (
      !!prev &&
      Math.hypot(tip[0] - prev[0], tip[1] - prev[1], tip[2] - prev[2]) > this.p.maxStrokeStepMm
    );
  }

  /** One step of the Molt pressed at `tip`: elevates, and the flap is reflected while held. */
  elevate(vol: VoxelVolume, tip: Vec3): ElevateResult {
    const wasReflected = this.flap.reflected;
    this.moltHeld = true;
    const r = this.flap.elevate(vol, tip);
    this.lifted += r.lifted;
    if (r.lifted > 0 || r.torn > 0 || wasReflected !== this.flap.reflected) this.version++;
    return r;
  }

  /** The Molt lifted off or put down: the flap falls back unless the retractor holds it. */
  releaseMolt(vol: VoxelVolume): VoxelBox | null {
    if (!this.moltHeld) return null;
    this.moltHeld = false;
    return this.held ? null : this.reflect(vol, false);
  }

  /**
   * A press of the retractor at `tip` (resting on the tissue, `axis` into it): on the flap's
   * buccal side (FlapState.isBuccalSide), it holds the flap off; lingual, it holds nothing,
   * and pressed under the lingual gingiva (retractorIsLingual, its edge pressed in a little)
   * it is LINGUAL_RETRACTOR.
   */
  placeRetractor(
    vol: VoxelVolume,
    tip: Vec3,
    axis: Vec3,
  ): { side: RetractorSide; changed: VoxelBox | null } {
    const side: RetractorSide = this.flap.isBuccalSide(vol, tip) ? 'buccal' : 'lingual';
    const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    const k = RETRACTOR_PRESS_MM / l;
    const edge: Vec3 = [tip[0] + axis[0] * k, tip[1] + axis[1] * k, tip[2] + axis[2] * k];
    const underLingual = side === 'lingual' && retractorIsLingual(vol, this.ref, edge);
    this.retractor = { tip, axis, side, underLingual };
    const changed = this.reflect(vol, side === 'buccal' || this.moltHeld);
    return { side, changed };
  }

  /** The retractor taken back in hand: the flap falls back (unless the Molt holds it). */
  pickUpRetractor(vol: VoxelVolume): VoxelBox | null {
    if (!this.retractor) return null;
    this.retractor = null;
    return this.moltHeld ? null : this.reflect(vol, false);
  }

  /**
   * Gingiva in place within `radiusMm` of `tip`: the reminder to show, or null (the flap
   * lifted but fallen back: « Posez l'écarteur » ; never lifted: « Décollez d'abord le
   * lambeau »).
   */
  blockedAt(vol: VoxelVolume, tip: Vec3, radiusMm: number): GingivaReminder | null {
    const idx = gingivaAtTip(vol, tip, radiusMm);
    if (idx < 0) return null;
    return this.flap.isLifted(idx) ? 'PLACE_RETRACTOR' : 'LIFT_FLAP_FIRST';
  }

  /**
   * Angle at which the buccal piece is drawn, or null when it is back in the volume: fully
   * reflected when the retractor holds it, as far as it is elevated while the Molt holds it.
   */
  buccalAngle(reflectDeg: number): number | null {
    if (!this.flap.reflected) return null;
    return this.held ? reflectDeg : this.flap.openFraction() * reflectDeg;
  }

  /**
   * The reference gesture in one go (e2e tests and the demo's skip), with the gestures'
   * functions: the three reference cuts straight down, the Molt pressed over a 1 mm grid of
   * the flap and of the distal lingual strip, the retractor placed buccally at the hinge's
   * middle. The Molt's tips stay inside the reference flap (FlapState.envelopePart), the
   * strip's distal of the crest's start: the correct gesture tears nothing (the intrasulcular
   * cut frees the 37's collar).
   */
  liftReference(vol: VoxelVolume): {
    opened: number;
    lifted: number;
    torn: number;
    changed: VoxelBox | null;
  } {
    let changed: VoxelBox | null = null;
    let opened = 0;
    for (const poly of [this.ref.intrasulcular, this.ref.crest, this.ref.release])
      for (let n = 1; n < poly.length; n++) {
        const r = this.flap.incise(vol, poly[n - 1]!, poly[n]!, DOWN, this.p.cut);
        opened += r.opened.length;
        changed = unionBox(changed, r.changed);
      }
    let lifted = 0;
    let torn = 0;
    const press = (tips: Vec3[]): number => {
      let n = 0;
      for (const tip of tips) {
        // Already lifted (or torn): nothing left to press on there.
        const [i, j, k] = vol.worldToVoxel(tip);
        if ((vol.density[vol.index(i, j, k)] ?? 0) <= SOLID) continue;
        const r = this.elevate(vol, tip);
        n += r.lifted;
        torn += r.torn;
        changed = unionBox(changed, r.changed);
      }
      lifted += n;
      return n;
    };
    // From the crest down over the 1 mm grid; a second pass picks up what was not yet next to a
    // lifted voxel. Then the tip goes to each voxel still in place (wedges between the grid's
    // points, e.g. against the 38's crown).
    const grid = this.referenceTips(vol, 1);
    for (let pass = 0; pass < 6 && press(grid) > 0; pass++);
    press(this.referenceTips(vol, vol.spacing));
    this.moltHeld = false;
    const { buccal } = this.flap.pieces(vol);
    const hinge = buccal?.hinge.point ?? [
      (this.ref.mesialX + (this.ref.crest[0]?.[0] ?? this.ref.mesialX)) / 2,
      this.ref.hingeY,
      crestZAt(this.ref, this.ref.mesialX),
    ];
    const at: Vec3 = [hinge[0], hinge[1] + 1, hinge[2]];
    changed = unionBox(changed, this.placeRetractor(vol, at, DOWN).changed);
    return { opened, lifted, torn, changed };
  }

  /**
   * Molt tips for liftReference: points of a lattice (`stepMm`) on the solid gingiva of the flap
   * and of the strip.
   */
  private referenceTips(vol: VoxelVolume, stepMm: number): Vec3[] {
    const ref = this.ref;
    const h = vol.spacing;
    const o = vol.origin;
    const step = Math.max(1, Math.round(stepMm / h));
    const crestX0 = ref.crest[0]?.[0] ?? ref.mesialX;
    let maxX = -Infinity;
    for (const q of [...ref.crest, ...ref.release]) if (q[0] > maxX) maxX = q[0];
    const tips: Vec3[] = [];
    for (let k = 0; k < vol.nz; k += step)
      for (let j = 0; j < vol.ny; j += step)
        for (let i = 0; i < vol.nx; i += step) {
          const idx = vol.index(i, j, k);
          if (vol.labels[idx] !== Label.SoftTissue || (vol.density[idx] ?? 0) <= SOLID) continue;
          if (this.flap.cut[idx]) continue;
          const x = o[0] + i * h;
          const y = o[1] + j * h;
          const z = o[2] + k * h;
          if (y < ref.hingeY || x < ref.mesialX || x > maxX) continue;
          const part = this.flap.envelopePart(vol, i, j, k);
          if (!part || (part === 'strip' && x <= crestX0 + h)) continue;
          tips.push([x, y, z]);
        }
    tips.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    return tips;
  }

  private reflect(vol: VoxelVolume, on: boolean): VoxelBox | null {
    if (on === this.flap.reflected) return null;
    this.version++;
    return this.flap.setReflected(vol, on);
  }
}
