import toolsJson from '../../content/tools.json';
import type { BurShape } from '../sim/bur';
import type { InstrumentGeometry } from './instrumentPose';

export type BurTissue = 'os' | 'dent';
export interface BurDef {
  id: string;
  name: string;
  shortcut: string;
  shape: BurShape;
  /** Tissue the bur is meant for: "os" (bone) or "dent" (tooth 38). */
  tissue: BurTissue;
  /** Bur out of the head: working part + shank (mm); the head stops the plunge there. */
  exposedLengthMm: number;
}
export interface HandpieceDef {
  id: string;
  name: string;
  /** Largest tilt of the bur away from the line of sight (rad). */
  maxTilt: number;
  defaultTilt: number;
  handle: InstrumentGeometry['handle'];
  handleRiseRad: number;
  gripMm: number;
  headRadiusMm: number;
  headLengthMm: number;
}
export interface ElevatorDef {
  id: string;
  name: string;
  shortcut: string;
  /** "section": splits the 38 (syndesmotome); "luxation": luxates its parts (elevator). */
  role: 'section' | 'luxation';
  bladeWidthMm: number;
  bladeThicknessMm: number;
  bladeLengthMm: number;
  shaftLengthMm: number;
  gripMm: number;
  maxTilt: number;
  defaultTilt: number;
}

export type SoftToolRole = 'incision' | 'elevation' | 'retraction';
/** Soft-tissue instrument (M3): scalpel, periosteal elevator, retractor. */
export interface SoftToolDef {
  id: string;
  name: string;
  shortcut: string;
  role: SoftToolRole;
  /** Width of the working end (mm): cut width (blade), reach (elevator), blade (retractor). */
  workingWidthMm: number;
  bladeLengthMm: number;
  shaftLengthMm: number;
  gripMm: number;
  maxTilt: number;
  defaultTilt: number;
}

/**
 * Forceps (M2c): grasp a luxated part and pull it out, at right angles to the handle (question
 * 47); mandibular forceps, the beaks at right angles to the handle (question 70).
 */
export interface ForcepsDef {
  id: string;
  name: string;
  shortcut: string;
  /** What the forceps is meant for: the whole tooth, or the parts of a sectioned tooth. */
  meantFor: 'whole' | 'fragments';
  beakLengthMm: number;
  beakWidthMm: number;
  beakGapMm: number;
  shaftLengthMm: number;
  /** Base of the beaks -> centre of the joint, where the handle leaves (mm). */
  jointMm: number;
  /** Mandibular forceps (Binya, question 70): the handle leaves the joint at right angles to the
   * beaks, lifted this much towards the viewer (rad). */
  handleRiseRad: number;
  gripMm: number;
  maxTilt: number;
  defaultTilt: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

export const BURS: BurDef[] = toolsJson.burs.map((b) => ({
  id: b.id,
  name: b.name,
  shortcut: b.shortcut,
  tissue: b.tissue.value as BurTissue,
  shape: {
    kind: b.kind as BurShape['kind'],
    radius: b.diameterMm.value / 2,
    length: 'lengthMm' in b && b.lengthMm ? b.lengthMm.value : 0,
  },
  exposedLengthMm: b.exposedLengthMm.value,
}));
export const HANDPIECES: HandpieceDef[] = toolsJson.handpieces.map((h) => ({
  id: h.id,
  name: h.name,
  maxTilt: rad(h.maxTiltDeg.value),
  defaultTilt: rad(h.defaultTiltDeg.value),
  handle: h.handle as InstrumentGeometry['handle'],
  handleRiseRad: rad('handleRiseDeg' in h && h.handleRiseDeg ? h.handleRiseDeg.value : 0),
  gripMm: h.gripMm.value,
  headRadiusMm: h.headRadiusMm.value,
  headLengthMm: h.headLengthMm.value,
}));
export const ELEVATORS: ElevatorDef[] = toolsJson.elevators.map((e) => ({
  id: e.id,
  name: e.name,
  shortcut: e.shortcut,
  role: e.role as ElevatorDef['role'],
  bladeWidthMm: e.bladeWidthMm.value,
  bladeThicknessMm: e.bladeThicknessMm.value,
  bladeLengthMm: e.bladeLengthMm.value,
  shaftLengthMm: e.shaftLengthMm.value,
  gripMm: e.gripMm.value,
  maxTilt: rad(e.maxTiltDeg.value),
  defaultTilt: rad(e.defaultTiltDeg.value),
}));

export const SOFT_TOOLS: SoftToolDef[] = toolsJson.softTissue.map((t) => ({
  id: t.id,
  name: t.name,
  shortcut: t.shortcut,
  role: t.role as SoftToolRole,
  workingWidthMm: t.workingWidthMm.value,
  bladeLengthMm: t.bladeLengthMm.value,
  shaftLengthMm: t.shaftLengthMm.value,
  gripMm: t.gripMm.value,
  maxTilt: rad(t.maxTiltDeg.value),
  defaultTilt: rad(t.defaultTiltDeg.value),
}));

export const FORCEPS: ForcepsDef[] = toolsJson.forceps.map((f) => ({
  id: f.id,
  name: f.name,
  shortcut: f.shortcut,
  meantFor: f.for.value === 'dent entière' ? 'whole' : 'fragments',
  beakLengthMm: f.beakLengthMm.value,
  beakWidthMm: f.beakWidthMm.value,
  beakGapMm: f.beakGapMm.value,
  shaftLengthMm: f.shaftLengthMm.value,
  jointMm: f.jointMm.value,
  handleRiseRad: rad(f.handleRiseDeg.value),
  gripMm: f.gripMm.value,
  maxTilt: rad(f.maxTiltDeg.value),
  defaultTilt: rad(f.defaultTiltDeg.value),
}));

/** Current instrument settings chosen by the student. */
export class ToolState {
  /** Selected instrument (bur, elevator, soft-tissue instrument or forceps id); null = navigation. */
  toolId: string | null = null;
  handpieceId: string = toolsJson.defaultHandpiece;
  /** Always on: no irrigation control any more (Binya, 8/12/2026). */
  irrigation = true;
  force: number;
  /** Tilt of each instrument (kept when switching instruments). */
  private tilts = new Map<string, [number, number]>();

  constructor(defaultForce: number) {
    this.force = defaultForce;
  }

  get bur(): BurDef | null {
    return BURS.find((b) => b.id === this.toolId) ?? null;
  }

  get elevator(): ElevatorDef | null {
    return ELEVATORS.find((e) => e.id === this.toolId) ?? null;
  }

  get softTool(): SoftToolDef | null {
    return SOFT_TOOLS.find((t) => t.id === this.toolId) ?? null;
  }

  get forceps(): ForcepsDef | null {
    return FORCEPS.find((f) => f.id === this.toolId) ?? null;
  }

  get handpiece(): HandpieceDef {
    return (HANDPIECES.find((h) => h.id === this.handpieceId) ?? HANDPIECES[0]) as HandpieceDef;
  }

  /** Tilt limit of the current instrument (rad). */
  get maxTilt(): number {
    return (this.elevator ?? this.softTool ?? this.forceps ?? this.handpiece).maxTilt;
  }

  /**
   * Tilt of the current instrument away from the line of sight, as a 2D vector in the screen
   * plane (rad): the direction in which the handle is moved (x = screen right, y = screen up),
   * the tip staying in place. Its length is the tilt angle.
   */
  get tilt(): [number, number] {
    return this.tilts.get(this.tiltKey) ?? [0, -this.defaultTilt];
  }

  /**
   * Default tilt (rad), handle towards the bottom of the screen: a straight instrument is held
   * slightly inclined so that its tip is not hidden under the pointer.
   */
  get defaultTilt(): number {
    return Math.min(
      this.maxTilt,
      (this.elevator ?? this.softTool ?? this.forceps ?? this.handpiece).defaultTilt,
    );
  }

  /** Back to the default tilt ("Redresser"). */
  resetTilt(): void {
    this.tilts.delete(this.tiltKey);
  }

  /** Tilts are kept per instrument. */
  private get tiltKey(): string {
    return this.toolId ?? '';
  }

  /** Geometry of the instrument in hand (see instrumentPose.ts), or null in navigation. */
  get geometry(): InstrumentGeometry | null {
    const e = this.elevator;
    if (e)
      return {
        reachMm: e.bladeLengthMm + e.shaftLengthMm,
        handle: 'axial',
        handleRiseRad: 0,
        gripMm: e.gripMm,
        headRadiusMm: 0,
      };
    const t = this.softTool;
    if (t)
      return {
        // Held at the neck of the working end: with the long drawn shaft, the pointer would be
        // off the screen for the near side of the field.
        reachMm: t.bladeLengthMm,
        handle: 'axial',
        handleRiseRad: 0,
        gripMm: t.gripMm,
        headRadiusMm: 0,
      };
    const f = this.forceps;
    if (f)
      return {
        // Mandibular forceps (question 70): the beaks along the axis, the handle across.
        reachMm: f.beakLengthMm + f.jointMm,
        handle: 'perpendicular',
        handleRiseRad: f.handleRiseRad,
        gripMm: f.gripMm,
        headRadiusMm: 0,
      };
    const b = this.bur;
    if (!b) return null;
    const h = this.handpiece;
    return {
      reachMm: b.exposedLengthMm,
      handle: h.handle,
      handleRiseRad: h.handleRiseRad,
      gripMm: h.gripMm,
      headRadiusMm: h.headRadiusMm,
    };
  }

  get tiltAngle(): number {
    return Math.hypot(this.tilt[0], this.tilt[1]);
  }

  setForce(f: number): void {
    this.force = Math.max(0.05, Math.min(1, f));
  }

  setTilt(x: number, y: number): void {
    const a = Math.hypot(x, y);
    const max = this.maxTilt;
    const s = a > max ? max / a : 1;
    this.tilts.set(this.tiltKey, [x * s, y * s]);
  }

  /** Re-apply the limit (after a change of instrument or handpiece). */
  clampTilt(): void {
    this.setTilt(this.tilt[0], this.tilt[1]);
  }
}
