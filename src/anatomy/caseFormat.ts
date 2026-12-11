/**
 * On-disk case format shared by the procedural generator and the (future) ToothFairy2 pipeline
 * (Spec §4.2 step 8). The rest of the app must not know which one produced a case.
 *
 * volume.bin = labels (Uint8, nx*ny*nz) followed by density (Uint8, nx*ny*nz), x fastest.
 */
export type Vec3 = [number, number, number];

/** Reference flap (Binya, question 15; Kumar 2014). Polylines on the outer gingiva surface. */
export interface FlapLandmarks {
  /** Buccal gingival margin of the 37, mesial → distal. */
  intrasulcular: Vec3[];
  /** Along the crest, from the distal of the 37 to over the distal of the 38 crown. */
  crest: Vec3[];
  /** Buccal, from the crest's end along the external oblique line. */
  release: Vec3[];
  /** Mesial contact of the 37 (x, mm): the flap stops there, without a tear. */
  mesialX: number;
  /** Vestibule fold (y, mm): gingiva below it does not lift (the flap's hinge). */
  hingeY: number;
}

export interface CaseLandmarks {
  /** Point on the occlusal plane of the 37 and its normal. */
  occlusalPlane: { point: Vec3; normal: Vec3 };
  /** Long axes (point at CEJ centre, unit direction towards the occlusal surface). */
  axis37: { point: Vec3; direction: Vec3 };
  axis38: { point: Vec3; direction: Vec3 };
  /**
   * Proposed plane separating the roots of the 38 (after the crown), with its size along the
   * roots and bucco-lingually. Absent in cases without it.
   */
  rootSectionPlane?: { point: Vec3; normal: Vec3; sizeMm: [number, number] };
  /** Apices of the 38 roots. */
  apices38: Vec3[];
  canalCenterline: Vec3[];
  canalRadiusMm: number;
  lingualNerve: { points: Vec3[]; radiusMm: number };
  lingualCrest: Vec3[];
  /** Suggested camera target (centre of the 38 crown). */
  focus: Vec3;
  /** Reference flap; absent in cases without it. */
  flap?: FlapLandmarks;
}

export interface CaseInfo {
  formatVersion: 1;
  id: string;
  label: string;
  dims: Vec3;
  spacingMm: number;
  originMm: Vec3;
  frame: string;
  landmarks: CaseLandmarks;
  /** Measured values, useful for checking the case against its parameters. */
  measurements: Record<string, number>;
  attribution: string;
  licence: string;
}

export interface VolumeData {
  dims: Vec3;
  spacingMm: number;
  originMm: Vec3;
  labels: Uint8Array;
  density: Uint8Array;
}

export function packVolume(v: VolumeData): Uint8Array {
  const n = v.labels.length;
  const out = new Uint8Array(n * 2);
  out.set(v.labels, 0);
  out.set(v.density, n);
  return out;
}

export function unpackVolume(info: CaseInfo, buffer: ArrayBuffer): VolumeData {
  const n = info.dims[0] * info.dims[1] * info.dims[2];
  if (buffer.byteLength !== n * 2) {
    throw new Error(`volume.bin: taille ${buffer.byteLength} inattendue (attendu ${n * 2})`);
  }
  return {
    dims: info.dims,
    spacingMm: info.spacingMm,
    originMm: info.originMm,
    labels: new Uint8Array(buffer, 0, n),
    density: new Uint8Array(buffer, n, n),
  };
}

export async function loadCase(baseUrl: string): Promise<{ info: CaseInfo; volume: VolumeData }> {
  const [infoRes, binRes] = await Promise.all([
    fetch(`${baseUrl}/case.json`),
    fetch(`${baseUrl}/volume.bin`),
  ]);
  if (!infoRes.ok || !binRes.ok) throw new Error(`Cas introuvable : ${baseUrl}`);
  const info = (await infoRes.json()) as CaseInfo;
  const volume = unpackVolume(info, await binRes.arrayBuffer());
  return { info, volume };
}
