/**
 * Teaching reminders: shown to the student, never counted as errors.
 * WRONG_BUR (rule given by Binya): ball bur for bone, fissure bur for tooth. Using the other
 * bur is allowed; after some drilling time on the "wrong" tissue a reminder asks the student
 * to check the choice.
 */
import type { DrillStepEvent, ReminderEvent } from '../sim/events';

export interface ReminderParams {
  /** Drilling time on the wrong tissue before the reminder, s. */
  wrongBurSeconds: number;
  /** Minimal delay between two identical reminders, s. */
  repeatSeconds: number;
  /** A pause longer than this restarts the time count, s. */
  resetAfterSeconds: number;
}

export class Reminders {
  readonly records: ReminderEvent[] = [];
  private wrongSeconds = 0;
  private lastWrongT = -Infinity;
  private lastShownT = -Infinity;

  constructor(
    private readonly p: ReminderParams,
    private readonly onReminder: (r: ReminderEvent) => void = () => {},
  ) {}

  /** Record and show a reminder raised by a step of the procedure (e.g. at the luxation). */
  record(id: string, t: number, position: ReminderEvent['position'], detail?: string): void {
    const r: ReminderEvent =
      detail === undefined ? { id, t, position } : { id, t, position, detail };
    this.records.push(r);
    this.onReminder(r);
  }

  onDrillStep(e: DrillStepEvent, dt: number): void {
    const wrong = e.burTissue === 'os' ? e.toothRemovedMm3 : e.boneRemovedMm3;
    const right = e.burTissue === 'os' ? e.boneRemovedMm3 : e.toothRemovedMm3;
    // Only when the wrong tissue dominates the step: grazing the bone/tooth limit does not count.
    if (wrong <= 0 || wrong <= right) return;
    if (e.t - this.lastWrongT > this.p.resetAfterSeconds) this.wrongSeconds = 0;
    this.lastWrongT = e.t;
    this.wrongSeconds += dt;
    if (this.wrongSeconds < this.p.wrongBurSeconds) return;
    if (e.t - this.lastShownT < this.p.repeatSeconds) return;
    this.lastShownT = e.t;
    this.wrongSeconds = 0;
    const r: ReminderEvent = { id: 'WRONG_BUR', t: e.t, position: e.position };
    this.records.push(r);
    this.onReminder(r);
  }
}
