/** Content of the reference-gesture demo (`content/demo.json`). */
export type DemoStepKind = 'trough' | 'section' | 'fracture' | 'luxate' | 'extract';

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
  /** Trough steps. */
  arc?: 'buccal' | 'distal';
  /** Trough: depth gained at each pass (mm). */
  passDepthMm?: Sourced<number>;
  /** Extraction: widen the trough distally when the crown is blocked by bone. */
  widenOnBlock?: Sourced<boolean>;
}

export interface DemoContent {
  steps: DemoStep[];
  /** No progress for this long (s): the step is impossible with the controls. */
  stallSeconds: Sourced<number>;
}
