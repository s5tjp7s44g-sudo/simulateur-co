/**
 * Error rules (Spec §9). M1 covers IAN_CONTACT, ADJACENT_TOOTH, AIR_TURBINE, NO_IRRIGATION.
 * Texts and severities come from content/errors.json; thresholds from content/tuning.json.
 * An error is recorded once per "episode": the condition must be absent for `cooldown`
 * seconds before the same error can be recorded again.
 */
import type { DrillStepEvent, ErrorRecord } from '../sim/events';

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
  /** Handpiece ids that are an error for bone/tooth drilling. */
  forbiddenHandpieces: Set<string>;
}

export class RuleEngine {
  readonly records: ErrorRecord[] = [];
  private lastTrue = new Map<string, number>();
  private active = new Set<string>();
  private dryDrillingSeconds = 0;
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
    this.check('AIR_TURBINE', cutting && this.p.forbiddenHandpieces.has(e.handpieceId), e);
    if (cutting && !e.irrigation) this.dryDrillingSeconds += dt;
    if (e.irrigation) this.dryDrillingSeconds = 0;
    this.check('NO_IRRIGATION', this.dryDrillingSeconds >= this.p.noIrrigationSeconds, e);
  }

  /** Time passes without drilling: lets episodes end. */
  idle(t: number): void {
    for (const id of [...this.active]) {
      if (t - (this.lastTrue.get(id) ?? -Infinity) > this.p.cooldownSeconds) this.active.delete(id);
    }
  }

  private check(id: string, condition: boolean, e: DrillStepEvent): void {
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
