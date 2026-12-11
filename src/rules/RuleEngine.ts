/**
 * Error rules (Spec §9). M1 covers IAN_CONTACT, ADJACENT_TOOTH, NO_IRRIGATION; M2a adds
 * LINGUAL_PLATE_PERFORATION and LINGUAL_SECTION_THROUGH (lingual watch masks).
 * (IAN_COMPRESSION is not checked: removed by Binya.)
 * (AIR_TURBINE is not checked: the air turbine is not offered, Binya's choice.)
 * Texts and severities come from content/errors.json; thresholds from content/tuning.json.
 * An error is recorded once per "episode": the condition must be absent for `cooldown`
 * seconds before the same error can be recorded again.
 */
import type { ContactStepEvent, DrillStepEvent, ErrorRecord } from '../sim/events';
import type { Vec3 } from '../anatomy/caseFormat';
import { WATCH_LINGUAL_CORTEX, WATCH_LINGUAL_TOOTH_FACE } from '../sim/lingualMasks';

export interface ErrorDef {
  id: string;
  active: boolean;
  name: string;
  severity: string;
  consequence?: string;
  explanation?: string;
  sources: string[];
}

export interface RuleParams {
  ianMarginMm: number;
  noIrrigationSeconds: number;
  cooldownSeconds: number;
  /** A gap longer than this (s) without dry cutting ends a "continuous" dry-drilling run. */
  dryGapSeconds: number;
}

export class RuleEngine {
  readonly records: ErrorRecord[] = [];
  private lastTrue = new Map<string, number>();
  private active = new Set<string>();
  private dryDrillingSeconds = 0;
  private lastDryT = -Infinity;
  private readonly defs: Map<string, ErrorDef>;

  constructor(
    defs: ErrorDef[],
    private readonly p: RuleParams,
    private readonly onError: (r: ErrorRecord) => void = () => {},
  ) {
    this.defs = new Map(defs.map((d) => [d.id, d]));
  }

  onDrillStep(e: DrillStepEvent, dt: number): void {
    const cutting = e.hardRemovedMm3 > 0;
    this.check('IAN_CONTACT', e.minDistCanal <= this.p.ianMarginMm, e);
    this.check('ADJACENT_TOOTH', e.minDist37 <= 0, e);
    // Continuous dry drilling (question 25): short gaps are tolerated, longer ones restart the count.
    const dry = cutting && !e.irrigation;
    if (dry) {
      if (e.t - this.lastDryT > this.p.dryGapSeconds) this.dryDrillingSeconds = 0;
      this.dryDrillingSeconds += dt;
      this.lastDryT = e.t;
    }
    this.check('NO_IRRIGATION', dry && this.dryDrillingSeconds >= this.p.noIrrigationSeconds, e);
    this.check('LINGUAL_PLATE_PERFORATION', (e.watchHits & WATCH_LINGUAL_CORTEX) !== 0, e);
    this.check('LINGUAL_SECTION_THROUGH', (e.watchHits & WATCH_LINGUAL_TOOTH_FACE) !== 0, e);
  }

  /** Soft-tissue contact of a flap tool (M3). */
  onContactStep(e: ContactStepEvent): void {
    this.check('LINGUAL_NERVE', e.lingualNerve, e);
    this.check('LINGUAL_INCISION', e.lingualIncision, e);
    this.check('LINGUAL_RETRACTOR', e.lingualRetractor, e);
    this.check('FLAP_TEAR', e.flapTear, e);
  }

  /** Time passes without drilling: lets episodes end. */
  idle(t: number): void {
    for (const id of [...this.active]) {
      if (t - (this.lastTrue.get(id) ?? -Infinity) > this.p.cooldownSeconds) this.active.delete(id);
    }
  }

  private check(id: string, condition: boolean, e: { t: number; position: Vec3 }): void {
    const def = this.defs.get(id);
    if (!def || !def.active) return;
    if (!condition) {
      this.idle(e.t);
      return;
    }
    this.lastTrue.set(id, e.t);
    if (this.active.has(id)) return;
    this.active.add(id);
    const r: ErrorRecord = {
      id,
      t: e.t,
      position: e.position,
      severity: def.severity,
      name: def.name,
      consequence: def.consequence ?? '',
    };
    this.records.push(r);
    this.onError(r);
  }
}
