import toolsJson from '../../content/tools.json';
import type { BurShape } from '../sim/bur';

export interface BurDef {
  id: string;
  name: string;
  shortcut: string;
  shape: BurShape;
  /** Tissue the bur is meant for: "os" (bone) or "dent" (tooth 38). */
  tissue: BurTissue;
}
export type BurTissue = 'os' | 'dent';
export interface HandpieceDef {
  id: string;
  name: string;
  correct: boolean;
}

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
export const HANDPIECES: HandpieceDef[] = toolsJson.handpieces;

/** Current instrument settings chosen by the student. */
export class ToolState {
  /** null = navigation (no instrument). */
  burId: string | null = null;
  handpieceId: string = toolsJson.defaultHandpiece;
  irrigation = false;
  force: number;

  constructor(defaultForce: number) {
    this.force = defaultForce;
  }

  get bur(): BurDef | null {
    return BURS.find((b) => b.id === this.burId) ?? null;
  }

  setForce(f: number): void {
    this.force = Math.max(0.05, Math.min(1, f));
  }
}
