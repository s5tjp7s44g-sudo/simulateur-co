/**
 * Tooth fragments (Spec §8.3) and controlled fracture of the lingual bridge (M2a).
 *
 * Fragments are the 6-connected components of solid 38 voxels (enamel, dentin, pulp).
 * The odontosection groove stops short of the lingual face (Binya's rule): the tooth stays one
 * piece, joined by a thin bridge. An elevator turned in the groove breaks the bridge if it is
 * thin enough. The test: erode the tooth by half the maximal bridge thickness (distance
 * transform); thin bridges vanish, so the parts on either side become separate "cores". The
 * fracture assigns every tooth voxel to its nearest core (geodesic growth) and opens a
 * two-voxel crack along the interface between the two cores next to the elevator.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { VoxelBox } from './drilling';
import { squaredEdt } from './edt';

const SOLID = 127.5;

/** Labels of the 38 counted as tooth matter for fragments. */
export const TOOTH38_LABELS: Uint8Array = (() => {
  const t = new Uint8Array(256);
  t[Label.Enamel38] = 1;
  t[Label.Dentin38] = 1;
  t[Label.Pulp38] = 1;
  return t;
})();

/** Bounding box of the 38 and its ligament, plus `margin` voxels (clamped to the volume). */
export function toothBox(vol: VoxelVolume, margin = 2): VoxelBox {
  let i0 = Infinity;
  let j0 = Infinity;
  let k0 = Infinity;
  let i1 = -Infinity;
  let j1 = -Infinity;
  let k1 = -Infinity;
  for (let k = 0; k < vol.nz; k++)
    for (let j = 0; j < vol.ny; j++) {
      let idx = vol.index(0, j, k);
      for (let i = 0; i < vol.nx; i++, idx++) {
        const l = vol.labels[idx] as number;
        if (!TOOTH38_LABELS[l] && l !== Label.Pdl38) continue;
        if (i < i0) i0 = i;
        if (j < j0) j0 = j;
        if (k < k0) k0 = k;
        if (i > i1) i1 = i;
        if (j > j1) j1 = j;
        if (k > k1) k1 = k;
      }
    }
  if (i1 < i0) return { i0: 0, j0: 0, k0: 0, i1: 0, j1: 0, k1: 0 };
  return {
    i0: Math.max(0, i0 - margin),
    j0: Math.max(0, j0 - margin),
    k0: Math.max(0, k0 - margin),
    i1: Math.min(vol.nx, i1 + 1 + margin),
    j1: Math.min(vol.ny, j1 + 1 + margin),
    k1: Math.min(vol.nz, k1 + 1 + margin),
  };
}

interface Grid {
  sx: number;
  sy: number;
  sz: number;
}
const gridOf = (b: VoxelBox): Grid => ({ sx: b.i1 - b.i0, sy: b.j1 - b.j0, sz: b.k1 - b.k0 });

/** 1 where the voxel of `box` is solid 38 matter. */
export function toothMask(vol: VoxelVolume, box: VoxelBox): Uint8Array {
  const { sx, sy, sz } = gridOf(box);
  const m = new Uint8Array(sx * sy * sz);
  let o = 0;
  for (let k = box.k0; k < box.k1; k++)
    for (let j = box.j0; j < box.j1; j++) {
      let idx = vol.index(box.i0, j, k);
      for (let i = 0; i < sx; i++, idx++, o++) {
        if (TOOTH38_LABELS[vol.labels[idx] as number] && (vol.density[idx] as number) > SOLID)
          m[o] = 1;
      }
    }
  return m;
}

/** 6-connected components of `mask`: ids 1..n (0 = background); sizes[id] = voxel count. */
export function components(
  mask: Uint8Array,
  sx: number,
  sy: number,
  sz: number,
): { comp: Int32Array; sizes: number[] } {
  const n = sx * sy * sz;
  const comp = new Int32Array(n);
  const queue = new Int32Array(n);
  const sizes = [0];
  const sxy = sx * sy;
  for (let seed = 0; seed < n; seed++) {
    if (!mask[seed] || comp[seed]) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    comp[seed] = id;
    while (head < tail) {
      const c = queue[head++] as number;
      const x = c % sx;
      const y = Math.floor(c / sx) % sy;
      const z = Math.floor(c / sxy);
      const visit = (nb: number): void => {
        if (mask[nb] && !comp[nb]) {
          comp[nb] = id;
          queue[tail++] = nb;
        }
      };
      if (x > 0) visit(c - 1);
      if (x < sx - 1) visit(c + 1);
      if (y > 0) visit(c - sx);
      if (y < sy - 1) visit(c + sx);
      if (z > 0) visit(c - sxy);
      if (z < sz - 1) visit(c + sxy);
    }
    sizes.push(tail);
  }
  return { comp, sizes };
}

export interface FragmentInfo {
  voxels: number;
  volumeMm3: number;
}

/** Fragments of the 38 at least `minVoxels` large, largest first (smaller pieces are debris). */
export function fragments(vol: VoxelVolume, box: VoxelBox, minVoxels: number): FragmentInfo[] {
  const { sx, sy, sz } = gridOf(box);
  const { sizes } = components(toothMask(vol, box), sx, sy, sz);
  const v = vol.spacing ** 3;
  return sizes
    .slice(1)
    .filter((s) => s >= minVoxels)
    .sort((a, b) => b - a)
    .map((s) => ({ voxels: s, volumeMm3: s * v }));
}

export interface FractureParams {
  /** Thickest bridge (mm) the elevator can break. */
  maxBridgeMm: number;
  /** Search radius (mm) around the elevator tip for the parts on either side of the groove. */
  reachMm: number;
  /** Smallest part (voxels) taken into account. */
  minCoreVoxels: number;
}

export type FractureResult =
  | { status: 'fractured'; changed: VoxelBox; crackVoxels: number }
  /** Tooth near the tip, but no thin bridge there: the groove is not deep enough. */
  | { status: 'too-thick' }
  /** No tooth within reach of the tip. */
  | { status: 'no-tooth' };

/** Try to break the bridge next to `tip` (world mm). Edits `vol` on success. */
export function tryFracture(
  vol: VoxelVolume,
  box: VoxelBox,
  tip: Vec3,
  p: FractureParams,
): FractureResult {
  const { sx, sy, sz } = gridOf(box);
  const sxy = sx * sy;
  const h = vol.spacing;
  const mask = toothMask(vol, box);
  const { comp } = components(mask, sx, sy, sz);

  // Cores: tooth voxels farther than half the maximal bridge from the tooth surface.
  // A bridge T voxels thick has interior distances up to (T + 1) / 2 voxels.
  const d2 = squaredEdt(mask, sx, sy, sz);
  const rCore = (p.maxBridgeMm / h + 1) / 2;
  const core = new Uint8Array(mask.length);
  for (let n = 0; n < mask.length; n++) if ((d2[n] as number) > rCore * rCore) core[n] = 1;
  const cores = components(core, sx, sy, sz);
  const coreOk = (id: number) => id > 0 && (cores.sizes[id] as number) >= p.minCoreVoxels;

  // Tooth voxels within reach of the tip, and the piece of tooth they belong to.
  const [ti, tj, tk] = vol.worldToVoxel(tip);
  const r = Math.ceil(p.reachMm / h);
  const nearVoxels: number[] = [];
  const pieceVotes = new Map<number, number>();
  for (let k = Math.max(box.k0, tk - r); k < Math.min(box.k1, tk + r + 1); k++)
    for (let j = Math.max(box.j0, tj - r); j < Math.min(box.j1, tj + r + 1); j++)
      for (let i = Math.max(box.i0, ti - r); i < Math.min(box.i1, ti + r + 1); i++) {
        if ((i - ti) ** 2 + (j - tj) ** 2 + (k - tk) ** 2 > r * r) continue;
        const o = i - box.i0 + sx * (j - box.j0 + sy * (k - box.k0));
        if (!mask[o]) continue;
        nearVoxels.push(o);
        const c = comp[o] as number;
        pieceVotes.set(c, (pieceVotes.get(c) ?? 0) + 1);
      }
  if (nearVoxels.length === 0) return { status: 'no-tooth' };
  const piece = [...pieceVotes.entries()].sort((x, y) => y[1] - x[1])[0]![0];

  // Geodesic growth from every core of that piece: each tooth voxel goes to its nearest core.
  const owner = new Int32Array(mask.length);
  const queue = new Int32Array(mask.length);
  let head = 0;
  let tail = 0;
  for (let n = 0; n < mask.length; n++) {
    const c = cores.comp[n] as number;
    if (comp[n] === piece && coreOk(c)) {
      owner[n] = c;
      queue[tail++] = n;
    }
  }
  const neighbours = (c: number, f: (nb: number) => void): void => {
    const x = c % sx;
    const y = Math.floor(c / sx) % sy;
    const z = Math.floor(c / sxy);
    if (x > 0) f(c - 1);
    if (x < sx - 1) f(c + 1);
    if (y > 0) f(c - sx);
    if (y < sy - 1) f(c + sx);
    if (z > 0) f(c - sxy);
    if (z < sz - 1) f(c + sxy);
  };
  while (head < tail) {
    const c = queue[head++] as number;
    const o = owner[c] as number;
    neighbours(c, (nb) => {
      if (mask[nb] && comp[nb] === piece && !owner[nb]) {
        owner[nb] = o;
        queue[tail++] = nb;
      }
    });
  }

  // Regions present near the tip: the parts that meet at the bridge.
  const nearOwners = new Map<number, number>();
  for (const o of nearVoxels) {
    const w = owner[o] as number;
    if (w) nearOwners.set(w, (nearOwners.get(w) ?? 0) + 1);
  }
  const regions = [...nearOwners.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 4)
    .map(([w]) => w);
  if (regions.length < 2) return { status: 'too-thick' };

  // Try every split of these regions into two sides; keep the one that really separates the
  // tooth through thin matter only, with the crack closest to the elevator.
  const maxD2 = (rCore + 1) * (rCore + 1);
  let best: { crack: number[]; score: number } | null = null;
  const first = regions[0] as number;
  const rest = regions.slice(1);
  for (let bits = 0; bits < 1 << rest.length; bits++) {
    if (bits === (1 << rest.length) - 1) continue; // other side must not be empty
    const sideA = new Set([first, ...rest.filter((_, q) => bits & (1 << q))]);
    const sideB = new Set(rest.filter((_, q) => !(bits & (1 << q))));
    const crack: number[] = [];
    let thick = false;
    let dist = 0;
    for (let n = 0; n < mask.length && !thick; n++) {
      const w = owner[n] as number;
      if (!w || (!sideA.has(w) && !sideB.has(w))) continue;
      const other = sideA.has(w) ? sideB : sideA;
      let touches = false;
      neighbours(n, (nb) => {
        if (other.has(owner[nb] as number)) touches = true;
      });
      if (!touches) continue;
      if ((d2[n] as number) > maxD2) thick = true;
      crack.push(n);
      const x = n % sx;
      const y = Math.floor(n / sx) % sy;
      const z = Math.floor(n / sxy);
      dist += Math.hypot(box.i0 + x - ti, box.j0 + y - tj, box.k0 + z - tk);
    }
    if (thick || crack.length === 0) continue;
    // Separation check: no path between the two sides once the crack is open.
    const opened = mask.slice();
    for (const n of crack) opened[n] = 0;
    const cut = components(opened, sx, sy, sz).comp;
    // Compare the pieces of every remaining voxel of each side (not one seed per region:
    // a seed may lie in the crack itself).
    const piecesA = new Set<number>();
    for (let n = 0; n < mask.length; n++)
      if (cut[n] && sideA.has(owner[n] as number)) piecesA.add(cut[n] as number);
    let separated = true;
    for (let n = 0; n < mask.length && separated; n++)
      if (cut[n] && sideB.has(owner[n] as number) && piecesA.has(cut[n] as number))
        separated = false;
    if (!separated) continue;
    const score = dist / crack.length;
    if (!best || score < best.score) best = { crack, score };
  }
  if (!best) return { status: 'too-thick' };
  const crack = best.crack;

  let ci0 = Infinity;
  let cj0 = Infinity;
  let ck0 = Infinity;
  let ci1 = -Infinity;
  let cj1 = -Infinity;
  let ck1 = -Infinity;
  for (const n of crack) {
    const x = n % sx;
    const y = Math.floor(n / sx) % sy;
    const z = Math.floor(n / sxy);
    const i = box.i0 + x;
    const j = box.j0 + y;
    const k = box.k0 + z;
    const idx = vol.index(i, j, k);
    vol.density[idx] = 0;
    vol.labels[idx] = Label.Air;
    if (i < ci0) ci0 = i;
    if (j < cj0) cj0 = j;
    if (k < ck0) ck0 = k;
    if (i > ci1) ci1 = i;
    if (j > cj1) cj1 = j;
    if (k > ck1) ck1 = k;
  }
  return {
    status: 'fractured',
    changed: { i0: ci0, j0: cj0, k0: ck0, i1: ci1 + 1, j1: cj1 + 1, k1: ck1 + 1 },
    crackVoxels: crack.length,
  };
}
