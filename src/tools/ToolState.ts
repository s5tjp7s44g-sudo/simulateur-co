import toolsJson from '../../content/tools.json';
import type { BurShape } from '../sim/bur';

export type BurTissue = 'os' | 'dent';
export interface BurDef {
  id: string;
  name: string;
  shortcut: string;
  shape: BurShape;
  /** Tissue the bur is meant for: "os" (bone) or "dent" (tooth 38). */
  tissue: BurTissue;
}
export interface HandpieceDef {
  id: string;
  name: string;
  /** Largest tilt of the bur away from the line of sight (rad). */
  maxTilt: number;
}
export interface ElevatorDef {
  id: string;
  name: string;
  shortcut: string;
  bladeWidthMm: number;
  maxTilt: number;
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
}));
export const HANDPIECES: HandpieceDef[] = toolsJson.handpieces.map((h) => ({
  id: h.id,
  name: h.name,
  maxTilt: rad(h.maxTiltDeg.value),
}));
export const ELEVATORS: ElevatorDef[] = toolsJson.elevators.map((e) => ({
  id: e.id,
  name: e.name,
  shortcut: e.shortcut,
  bladeWidthMm: e.bladeWidthMm.value,
  maxTilt: rad(e.maxTiltDeg.value),
}));

/** Current instrument settings chosen by the student. */
export class ToolState {
  /** Selected instrument (bur or elevator id); null = navigation. */
  toolId: string | null = null;
  handpieceId: string = toolsJson.defaultHandpiece;
  irrigation = false;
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

  get handpiece(): HandpieceDef {
    return (HANDPIECES.find((h) => h.id === this.handpieceId) ?? HANDPIECES[0]) as HandpieceDef;
  }

  /** Tilt limit of the current instrument (rad). */
  get maxTilt(): number {
    return this.elevator ? this.elevator.maxTilt : this.handpiece.maxTilt;
  }

  /**
   * Tilt of the current instrument away from the line of sight, as a 2D vector in the screen
   * plane (rad): the direction in which the handle is moved (x = screen right, y = screen up),
   * the tip staying in place. Its length is the tilt angle.
   */
  get tilt(): [number, number] {
    return this.tilts.get(this.toolId ?? '') ?? [0, 0];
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
    this.tilts.set(this.toolId ?? '', [x * s, y * s]);
  }

  /** Re-apply the limit (after a change of instrument or handpiece). */
  clampTilt(): void {
    this.setTilt(this.tilt[0], this.tilt[1]);
  }
}
