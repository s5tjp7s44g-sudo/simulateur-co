/**
 * Volumetric drilling (Spec §8.2): density decreases inside the bur according to the
 * relative speed of each tissue. Pure logic, testable without WebGL.
 */
import { Label } from '../anatomy/labels';
import { CHUNK_SIZE, type VoxelVolume } from '../anatomy/VoxelVolume';
import { burBounds, sdBur, type BurPose, type BurShape } from './bur';

export interface DrillParams {
  /** Density units removed per second at the bur centre, at force 1. */
  baseRate: number;
  /** Relative removal speed per label id (0 = not drilled). */
  speedByLabel: Float32Array;
  /** Distance (mm) around the bur within which protected structures are reported. */
  watchMargin: number;
  /** Optional per-voxel flags (see lingualMasks.ts): OR-ed into `watchHits` when cut. */
  watch?: Uint8Array;
}

export interface VoxelBox {
  i0: number;
  j0: number;
  k0: number;
  /** Exclusive upper bounds. */
  i1: number;
  j1: number;
  k1: number;
}

export interface DrillResult {
  /** Volume removed per label, mm³. */
  removedMm3: Float64Array;
  /** Box of modified voxels, or null if nothing changed. */
  changed: VoxelBox | null;
  /**
   * Minimum distance (mm) from the bur to the surface of the 37 and of the canal, taken
   * half a voxel outside solid voxel centres. <= 0 exactly when the bur starts removing
   * matter from that structure (removal happens for d < 0.5 voxel).
   */
  minDist37: number;
  minDistCanal: number;
  /** Labels of the voxels that were modified (to remesh only the affected render groups). */
  labelsTouched: Set<number>;
  /** OR of the `watch` flags of the voxels that lost matter. */
  watchHits: number;
}

const SOLID = 127.5;

/** Bone labels (ostectomy). */
export const BONE_TISSUE = new Set<number>([Label.Cortical, Label.Cancellous]);
/** Tooth 38 labels (odontosection). */
export const TOOTH38_TISSUE = new Set<number>([Label.Enamel38, Label.Dentin38, Label.Pulp38]);

/** Labels the bur counts as "hard tissue" (bone or teeth). */
export const HARD_TISSUE = new Set<number>([
  Label.Cortical,
  Label.Cancellous,
  Label.Enamel38,
  Label.Dentin38,
  Label.Tooth37,
]);

export function speedTable(byName: Record<string, number>): Float32Array {
  const names: Record<string, number> = {
    cortical: Label.Cortical,
    cancellous: Label.Cancellous,
    enamel38: Label.Enamel38,
    dentin38: Label.Dentin38,
    pulp38: Label.Pulp38,
    pdl38: Label.Pdl38,
    follicle: Label.Follicle,
    tooth37: Label.Tooth37,
    canal: Label.Canal,
    softTissue: Label.SoftTissue,
  };
  const t = new Float32Array(256);
  for (const [k, v] of Object.entries(byName)) {
    const id = names[k];
    if (id === undefined)
      throw new Error(`Tissu inconnu dans tuning.drilling.relativeSpeed : ${k}`);
    t[id] = v;
  }
  return t;
}

export function applyDrill(
  vol: VoxelVolume,
  shape: BurShape,
  pose: BurPose,
  dt: number,
  force: number,
  p: DrillParams,
): DrillResult {
  const h = vol.spacing;
  const [ox, oy, oz] = vol.origin;
  const b = burBounds(shape, pose, p.watchMargin + h);
  const i0 = Math.max(0, Math.floor((b.min[0] - ox) / h));
  const j0 = Math.max(0, Math.floor((b.min[1] - oy) / h));
  const k0 = Math.max(0, Math.floor((b.min[2] - oz) / h));
  const i1 = Math.min(vol.nx, Math.ceil((b.max[0] - ox) / h) + 1);
  const j1 = Math.min(vol.ny, Math.ceil((b.max[1] - oy) / h) + 1);
  const k1 = Math.min(vol.nz, Math.ceil((b.max[2] - oz) / h) + 1);

  const removedMm3 = new Float64Array(256);
  const voxMm3 = h * h * h;
  let minDist37 = Infinity;
  let minDistCanal = Infinity;
  let ci0 = Infinity;
  let cj0 = Infinity;
  let ck0 = Infinity;
  let ci1 = -Infinity;
  let cj1 = -Infinity;
  let ck1 = -Infinity;
  const amount = p.baseRate * force * dt;
  const labelsTouched = new Set<number>();
  const watch = p.watch;
  let watchHits = 0;

  for (let k = k0; k < k1; k++) {
    const z = oz + k * h;
    for (let j = j0; j < j1; j++) {
      const y = oy + j * h;
      let idx = vol.index(i0, j, k);
      for (let i = i0; i < i1; i++, idx++) {
        const dens = vol.density[idx] as number;
        if (dens === 0) continue;
        const label = vol.labels[idx] as number;
        const d = sdBur(shape, pose, ox + i * h, y, z);
        if (dens > SOLID) {
          if (label === Label.Tooth37 && d < minDist37) minDist37 = d;
          else if (label === Label.Canal && d < minDistCanal) minDistCanal = d;
        }
        if (d >= 0.5 * h) continue;
        const speed = p.speedByLabel[label] as number;
        if (speed <= 0) continue;
        const w = Math.min(1, 0.5 - d / h);
        const remove = Math.min(dens, amount * speed * w);
        if (remove <= 0) continue;
        const next = dens - remove;
        const nextByte = next < 1 ? 0 : Math.round(next);
        if (nextByte === dens) continue;
        vol.density[idx] = nextByte;
        if (nextByte === 0) vol.labels[idx] = Label.Air;
        removedMm3[label] = (removedMm3[label] as number) + ((dens - nextByte) / 255) * voxMm3;
        labelsTouched.add(label);
        if (watch) watchHits |= watch[idx] as number;
        if (i < ci0) ci0 = i;
        if (j < cj0) cj0 = j;
        if (k < ck0) ck0 = k;
        if (i > ci1) ci1 = i;
        if (j > cj1) cj1 = j;
        if (k > ck1) ck1 = k;
      }
    }
  }
  const changed =
    ci1 >= ci0 ? { i0: ci0, j0: cj0, k0: ck0, i1: ci1 + 1, j1: cj1 + 1, k1: ck1 + 1 } : null;
  const half = 0.5 * h;
  return {
    removedMm3,
    changed,
    minDist37: minDist37 - half,
    minDistCanal: minDistCanal - half,
    labelsTouched,
    watchHits,
  };
}

/** Labels the push of the hand never cuts: only the bur where it is drawn cuts them. */
const PUSH_PROTECTED = [Label.Tooth37, Label.Canal];
const tableCache = new WeakMap<Float32Array, [Float32Array, Float32Array]>();

/** The speed table split in two: without the protected labels, and with only them. */
function splitTable(t: Float32Array): [Float32Array, Float32Array] {
  let pair = tableCache.get(t);
  if (!pair) {
    const free = t.slice();
    const prot = new Float32Array(t.length);
    for (const l of PUSH_PROTECTED) {
      free[l] = 0;
      prot[l] = t[l] as number;
    }
    pair = [free, prot];
    tableCache.set(t, pair);
  }
  return pair;
}

/**
 * Drill while the hand pushes the bur: the matter in the way of the hand is cut at the pose moved
 * from `drawn` towards `target` by at most `aheadMm`, so the bur advances at the cutting rate
 * instead of creeping through its contact skin (smooth moves while drilling, Binya 8/12/2026).
 * The 37 and the canal are cut only where the bur is drawn, as by `applyDrill`: pushing against
 * them never cuts them faster. Same result as `applyDrill` when `target` is `drawn`.
 */
export function drillToward(
  vol: VoxelVolume,
  shape: BurShape,
  drawn: BurPose,
  target: BurPose,
  aheadMm: number,
  dt: number,
  force: number,
  p: DrillParams,
): DrillResult {
  const d: [number, number, number] = [
    target.tip[0] - drawn.tip[0],
    target.tip[1] - drawn.tip[1],
    target.tip[2] - drawn.tip[2],
  ];
  const dist = Math.hypot(d[0], d[1], d[2]);
  if (dist < 1e-6) return applyDrill(vol, shape, drawn, dt, force, p);
  const f = Math.min(1, aheadMm / dist);
  const ahead: BurPose = {
    tip: [drawn.tip[0] + d[0] * f, drawn.tip[1] + d[1] * f, drawn.tip[2] + d[2] * f],
    axis: drawn.axis,
  };
  const [free, prot] = splitTable(p.speedByLabel);
  const a = applyDrill(vol, shape, drawn, dt, force, { ...p, speedByLabel: prot });
  const b = applyDrill(vol, shape, ahead, dt, force, { ...p, speedByLabel: free });
  const removedMm3 = a.removedMm3.map((v, i) => v + (b.removedMm3[i] as number));
  return {
    removedMm3,
    changed: unionBox(a.changed, b.changed),
    minDist37: a.minDist37,
    minDistCanal: a.minDistCanal,
    labelsTouched: new Set([...a.labelsTouched, ...b.labelsTouched]),
    watchHits: a.watchHits | b.watchHits,
  };
}

export function unionBox(a: VoxelBox | null, b: VoxelBox | null): VoxelBox | null {
  if (!a) return b;
  if (!b) return a;
  return {
    i0: Math.min(a.i0, b.i0),
    j0: Math.min(a.j0, b.j0),
    k0: Math.min(a.k0, b.k0),
    i1: Math.max(a.i1, b.i1),
    j1: Math.max(a.j1, b.j1),
    k1: Math.max(a.k1, b.k1),
  };
}

/**
 * Chunks whose meshes depend on the voxels in `box`. A voxel influences cells up to 4 voxels
 * below and 3 above it (5-tap blur radius 2 + gradient radius 1, cells c-1 and c per corner).
 */
export function chunksAffected(vol: VoxelVolume, box: VoxelBox): number[] {
  const range = (a: number, b: number, nChunks: number): [number, number] => {
    const lo = Math.max(0, Math.floor((a - 4 + 1) / CHUNK_SIZE));
    const hi = Math.min(nChunks - 1, Math.floor((b - 1 + 3 + 1) / CHUNK_SIZE));
    return [lo, hi];
  };
  const [x0, x1] = range(box.i0, box.i1, vol.chunksX);
  const [y0, y1] = range(box.j0, box.j1, vol.chunksY);
  const [z0, z1] = range(box.k0, box.k1, vol.chunksZ);
  const out: number[] = [];
  for (let z = z0; z <= z1; z++)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(vol.chunkIndex(x, y, z));
  return out;
}

/** Copy the voxels of `box` into contiguous arrays (for the meshing workers). */
export function extractBox(
  vol: VoxelVolume,
  box: VoxelBox,
): { labels: Uint8Array; density: Uint8Array } {
  const sx = box.i1 - box.i0;
  const sy = box.j1 - box.j0;
  const sz = box.k1 - box.k0;
  const labels = new Uint8Array(sx * sy * sz);
  const density = new Uint8Array(sx * sy * sz);
  let o = 0;
  for (let k = box.k0; k < box.k1; k++)
    for (let j = box.j0; j < box.j1; j++) {
      const start = vol.index(box.i0, j, k);
      labels.set(vol.labels.subarray(start, start + sx), o);
      density.set(vol.density.subarray(start, start + sx), o);
      o += sx;
    }
  return { labels, density };
}
