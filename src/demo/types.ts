/** Content of the reference-gesture demo (`content/demo.json`). */
/**
 * `clear`: the bone in the way out of the crown, still in place, is taken with the ball before
 * the section (Binya, 9/12/2026). `incise`, `elevate`, `retract` (M3): the flap, before any
 * drilling — the three reference cuts with the scalpel, the Molt over the flap and the lingual
 * strip, the retractor placed buccally.
 */
export type DemoStepKind =
  | 'incise'
  | 'elevate'
  | 'retract'
  | 'trough'
  | 'bevel'
  | 'clear'
  | 'section'
  | 'fracture'
  | 'luxate'
  | 'extract';

export interface Sourced<T> {
  value: T;
  source: string;
}

export interface DemoStep {
  id: string;
  kind: DemoStepKind;
  /** French, shown in the caption banner. */
  title: string;
  /** French, one or two sentences. */
  caption: string;
  /** Shown under the caption. */
  source: string;
  /** Instrument id from content/tools.json. */
  tool: string;
  irrigation: boolean;
  view: 'access' | 'axis38';
  /** Section steps: the crown (cervical plane) or the roots (rootSectionPlane). */
  plane?: 'crown' | 'roots';
  /** Tooth left on the lingual side (mm); absent = cut through. */
  lingualMarginMm?: Sourced<number>;
  /** Bevel: id of the section step whose contra-angle head needs the room. */
  forStep?: string;
  /** Trough steps. */
  arc?: 'buccal' | 'distal';
  /** Trough and bevel: depth gained at each pass (mm). */
  passDepthMm?: Sourced<number>;
  /**
   * Luxation: where the elevator goes in. `trough`: the buccal trough, beside the crown;
   * `crown-slot`: the crown section, between the crown and the roots; `distal-root` /
   * `mesial-root`: beside that root, between it and the bone.
   */
  leverAt?: 'trough' | 'crown-slot' | 'distal-root' | 'mesial-root';
  /**
   * Extraction of a root: the way out is chosen (the 37 clear, the least bone, no lingual cortex)
   * and the bone in its way is taken with the ball bur first.
   */
  root?: 'distal' | 'mesial';
  /** Extraction: widen the trough distally when the crown is blocked by bone. */
  widenOnBlock?: Sourced<boolean>;
  /**
   * Extract, clear: how far from its own way out the part may be pulled (degrees; default 50).
   */
  exitConeDeg?: Sourced<number>;
  /**
   * Roots section: shown instead of the caption when no piece of tooth crosses the plane (the
   * crown section already parted the roots): nothing is cut.
   */
  ifSeparated?: string;
}

export interface DemoContent {
  steps: DemoStep[];
  /** No progress for this long (s): the step is impossible with the controls. */
  stallSeconds: Sourced<number>;
  /** Speeds of the hand in the animation (ergonomics, not clinical). */
  animation: {
    moveMmPerS: Sourced<number>;
    tiltDegPerS: Sourced<number>;
    turnDegPerS: Sourced<number>;
    dwellS: Sourced<number>;
    /** Hand along a pass of the scalpel or the Molt (mm/s); absent: moveMmPerS. */
    sweepMmPerS?: Sourced<number>;
  };
}
