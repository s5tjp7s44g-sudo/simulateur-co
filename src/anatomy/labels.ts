/** Voxel label ids (Spec §4.4). Structural constants, not clinical values. */
export const Label = {
  Air: 0,
  Cortical: 1,
  Cancellous: 2,
  Enamel38: 3,
  Dentin38: 4,
  Pulp38: 5,
  Pdl38: 6,
  Follicle: 7,
  Tooth37: 8,
  Canal: 9,
  /** Gingiva / mucosa (static in M0; becomes the PBD soft-tissue model in M3). */
  SoftTissue: 10,
} as const;
export type LabelId = (typeof Label)[keyof typeof Label];

/** Render groups: each group is meshed separately (Spec §8.1). */
export const RenderGroup = {
  Bone: 0,
  Tooth38: 1,
  Tooth37: 2,
  Canal: 3,
  SoftTissue: 4,
} as const;
export type RenderGroupId = (typeof RenderGroup)[keyof typeof RenderGroup];

export const RENDER_GROUP_LABELS: Record<RenderGroupId, readonly number[]> = {
  // The periodontal ligament layer is drawn with the bone: no visible gap around the roots.
  [RenderGroup.Bone]: [Label.Cortical, Label.Cancellous, Label.Pdl38],
  [RenderGroup.Tooth38]: [Label.Enamel38, Label.Dentin38, Label.Pulp38],
  [RenderGroup.Tooth37]: [Label.Tooth37],
  [RenderGroup.Canal]: [Label.Canal],
  [RenderGroup.SoftTissue]: [Label.SoftTissue],
};

export const RENDER_GROUP_COUNT = 5;

/** Lookup table label -> render group (255 = not rendered). */
export const LABEL_TO_GROUP: Uint8Array = (() => {
  const t = new Uint8Array(256).fill(255);
  for (const [g, labels] of Object.entries(RENDER_GROUP_LABELS)) {
    for (const l of labels) t[l] = Number(g);
  }
  return t;
})();
