import type { Vec3 } from '../anatomy/caseFormat';

/** One simulation step of active drilling (Spec §11: typed events for rules, score, recorder). */
export interface DrillStepEvent {
  t: number;
  position: Vec3;
  burId: string;
  handpieceId: string;
  irrigation: boolean;
  force: number;
  /** Hard tissue (bone/teeth) removed during this step, mm³. */
  hardRemovedMm3: number;
  /** Bone removed during this step, mm³. */
  boneRemovedMm3: number;
  /** Tooth 38 (enamel, dentin, pulp) removed during this step, mm³. */
  toothRemovedMm3: number;
  /** Tissue the current bur is meant for. */
  burTissue: 'os' | 'dent';
  minDist37: number;
  minDistCanal: number;
  /** OR of the lingual watch flags (lingualMasks.ts) of the voxels cut during this step. */
  watchHits: number;
}

/** Result of turning the elevator in the section groove (M2a). */
export interface FractureEvent {
  t: number;
  position: Vec3;
  status: 'fractured' | 'too-thick' | 'no-tooth';
  /** Fragments of the 38 after the attempt. */
  fragments: number;
}

export interface ErrorRecord {
  id: string;
  t: number;
  position: Vec3;
  severity: string;
  name: string;
  consequence: string;
}

/** Teaching reminder (not an error, not scored as one). */
export interface ReminderEvent {
  id: string;
  t: number;
  position: Vec3;
  /** Fills the reminder's placeholder, if it has one (e.g. the segments of an incision). */
  detail?: string;
}

/** Luxation with the straight elevator (M2b; no error detected). */
export interface LuxationEvent {
  t: number;
  status: 'luxated' | 'not-inserted' | 'no-tooth';
  /** Parts of the 38 luxated by this turn of the elevator. */
  fragments: number;
}

/** Pull with the forceps (M2c; no error detected, a wrong forceps gives a reminder). */
export interface ExtractionEvent {
  t: number;
  status: 'extracted' | 'blocked' | 'not-luxated' | 'nothing';
  /** What stopped the part, when blocked. */
  by?: 'bone' | 'tooth37' | 'tooth38';
  forcepsId: string;
  /** Direction of the pull (world, unit), when a part was held. */
  dir?: Vec3;
  /** All of the 38 is out after this pull. */
  complete: boolean;
}

/** One step of soft-tissue contact with a flap tool (M3); the flags come from softTissueChecks. */
export interface ContactStepEvent {
  t: number;
  position: Vec3;
  toolId: string;
  lingualNerve: boolean;
  lingualIncision: boolean;
  lingualRetractor: boolean;
  flapTear: boolean;
}

export interface SimEvents {
  drillStep: DrillStepEvent;
  contactStep: ContactStepEvent;
  error: ErrorRecord;
  reminder: ReminderEvent;
  fracture: FractureEvent;
  luxation: LuxationEvent;
  extraction: ExtractionEvent;
}

type Handler<T> = (e: T) => void;

export class EventBus<E extends object> {
  private handlers = new Map<keyof E, Handler<never>[]>();
  on<K extends keyof E>(type: K, h: Handler<E[K]>): () => void {
    const list = this.handlers.get(type) ?? [];
    list.push(h as Handler<never>);
    this.handlers.set(type, list);
    return () => {
      const l = this.handlers.get(type) ?? [];
      this.handlers.set(
        type,
        l.filter((x) => x !== (h as Handler<never>)),
      );
    };
  }
  emit<K extends keyof E>(type: K, e: E[K]): void {
    for (const h of this.handlers.get(type) ?? []) (h as Handler<E[K]>)(e);
  }
}
