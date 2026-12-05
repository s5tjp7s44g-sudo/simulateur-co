/**
 * Per-chunk marching cubes on a smoothed per-render-group field (Spec §8.1).
 * Pure function, no DOM/WebGL: runs in workers and in unit tests.
 *
 * Cells: per axis, cell c spans corners c and c+1 for c in [-1, n-1]; samples outside the
 * volume are empty, so surfaces close at the volume boundary. Chunk k owns cells
 * [k*16-1, k*16+15) and the last chunk also owns the final cell.
 */
import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';
import { CHUNK_SIZE } from '../anatomy/VoxelVolume';
import { LABEL_TO_GROUP } from '../anatomy/labels';

export interface MeshableVolume {
  nx: number;
  ny: number;
  nz: number;
  spacing: number;
  origin: readonly [number, number, number];
  labels: Uint8Array;
  density: Uint8Array;
}

export interface ChunkMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** Voxel label per vertex (for colouring by tissue). */
  vertexLabels: Uint8Array;
}

export const ISO = 127.5;

/** Range of cells owned by chunk `c` along an axis of `n` voxels. */
export function chunkCellRange(c: number, n: number): [number, number] {
  const start = c * CHUNK_SIZE - 1;
  const last = Math.ceil(n / CHUNK_SIZE) - 1;
  const end = c === last ? n : c * CHUNK_SIZE + CHUNK_SIZE - 1;
  return [start, end];
}

// Corner offsets in Bourke order, edge endpoints.
const CORNERS = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
] as const;
const EDGES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
] as const;

/** Reusable scratch buffers (one set per worker). */
export class MesherScratch {
  raw = new Float32Array(0);
  tmp = new Float32Array(0);
  field = new Float32Array(0);
  ensure(n: number): void {
    if (this.raw.length < n) {
      this.raw = new Float32Array(n);
      this.tmp = new Float32Array(n);
      this.field = new Float32Array(n);
    }
  }
}

export function meshChunk(
  vol: MeshableVolume,
  cx: number,
  cy: number,
  cz: number,
  group: number,
  scratch: MesherScratch = new MesherScratch(),
): ChunkMesh | null {
  const { nx, ny, nz, labels, density } = vol;
  const [ci0, ci1] = chunkCellRange(cx, nx);
  const [cj0, cj1] = chunkCellRange(cy, ny);
  const [ck0, ck1] = chunkCellRange(cz, nz);
  // Corners needed: [c0, c1]; field with gradient margin: [c0-1, c1+1]; raw with blur: [c0-3, c1+3].
  const ox = ci0 - 3;
  const oy = cj0 - 3;
  const oz = ck0 - 3;
  const sx = ci1 - ci0 + 7;
  const sy = cj1 - cj0 + 7;
  const sz = ck1 - ck0 + 7;
  const total = sx * sy * sz;
  scratch.ensure(total);
  const raw = scratch.raw;
  const tmp = scratch.tmp;
  const field = scratch.field;

  // 1. Raw group field (density inside the group, 0 elsewhere) + early out.
  let anyIn = false;
  let anyOut = false;
  for (let k = 0; k < sz; k++) {
    const vk = k + oz;
    for (let j = 0; j < sy; j++) {
      const vj = j + oy;
      let o = sx * (j + sy * k);
      const rowOk = vk >= 0 && vk < nz && vj >= 0 && vj < ny;
      const base = nx * (vj + ny * vk);
      for (let i = 0; i < sx; i++, o++) {
        const vi = i + ox;
        let v = 0;
        if (rowOk && vi >= 0 && vi < nx) {
          const idx = base + vi;
          if (LABEL_TO_GROUP[labels[idx] as number] === group) v = density[idx] as number;
        }
        raw[o] = v;
        if (v > ISO) anyIn = true;
        else anyOut = true;
      }
    }
  }
  if (!anyIn || !anyOut) return null;

  // 2. Separable binomial [1 4 6 4 1]/16 blur (smooths label interfaces): raw -> field (x), field -> tmp (y), tmp -> field (z).
  blurAxis(raw, field, sx, sy, sz, 1);
  blurAxis(field, tmp, sx, sy, sz, sx);
  blurAxis(tmp, field, sx, sy, sz, sx * sy);

  // 3. Marching cubes over owned cells.
  const s = vol.spacing;
  const [x0, y0, z0] = vol.origin;
  const pos: number[] = [];
  const nrm: number[] = [];
  const lab: number[] = [];
  const cornerVal = new Float64Array(8);
  const cornerIdx = new Int32Array(8);
  const sxy = sx * sy;

  const grad = (o: number, out: number[]): void => {
    // Outward normal = -gradient (field is high inside).
    out[0] = (field[o - 1] as number) - (field[o + 1] as number);
    out[1] = (field[o - sx] as number) - (field[o + sx] as number);
    out[2] = (field[o - sxy] as number) - (field[o + sxy] as number);
  };
  const ga = [0, 0, 0];
  const gb = [0, 0, 0];

  for (let ck = ck0; ck < ck1; ck++) {
    for (let cj = cj0; cj < cj1; cj++) {
      for (let ci = ci0; ci < ci1; ci++) {
        let cubeIndex = 0;
        for (let c = 0; c < 8; c++) {
          const off = CORNERS[c] as readonly [number, number, number];
          const o = ci + off[0] - ox + sx * (cj + off[1] - oy + sy * (ck + off[2] - oz));
          cornerIdx[c] = o;
          const v = field[o] as number;
          cornerVal[c] = v;
          if (v < ISO) cubeIndex |= 1 << c;
        }
        const bits = edgeTable[cubeIndex] as number;
        if (bits === 0) continue;
        const t0 = cubeIndex * 16;
        for (let t = 0; (triTable[t0 + t] as number) !== -1; t += 3) {
          // Bits are set for corners outside the surface, so table order is CCW from outside.
          for (let tv = 0; tv < 3; tv++) {
            const e = triTable[t0 + t + tv] as number;
            const [a, b] = EDGES[e] as readonly [number, number];
            const va = cornerVal[a] as number;
            const vb = cornerVal[b] as number;
            const mu = Math.abs(vb - va) < 1e-6 ? 0.5 : (ISO - va) / (vb - va);
            const A = CORNERS[a] as readonly [number, number, number];
            const B = CORNERS[b] as readonly [number, number, number];
            pos.push(
              x0 + (ci + A[0] + mu * (B[0] - A[0])) * s,
              y0 + (cj + A[1] + mu * (B[1] - A[1])) * s,
              z0 + (ck + A[2] + mu * (B[2] - A[2])) * s,
            );
            grad(cornerIdx[a] as number, ga);
            grad(cornerIdx[b] as number, gb);
            const gx = (ga[0] as number) + mu * ((gb[0] as number) - (ga[0] as number));
            const gy = (ga[1] as number) + mu * ((gb[1] as number) - (ga[1] as number));
            const gz = (ga[2] as number) + mu * ((gb[2] as number) - (ga[2] as number));
            const gl = Math.hypot(gx, gy, gz) || 1;
            nrm.push(gx / gl, gy / gl, gz / gl);
            // Label of the inside corner (or nearest in-group voxel).
            const inside = va >= vb ? A : B;
            lab.push(groupLabelNear(vol, ci + inside[0], cj + inside[1], ck + inside[2], group));
          }
        }
      }
    }
  }
  if (pos.length === 0) return null;
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    vertexLabels: new Uint8Array(lab),
  };
}

function blurAxis(
  src: Float32Array,
  dst: Float32Array,
  sx: number,
  sy: number,
  sz: number,
  stride: number,
): void {
  const total = sx * sy * sz;
  const dimAlong = stride === 1 ? sx : stride === sx ? sy : sz;
  for (let o = 0; o < total; o++) {
    const coord =
      stride === 1 ? o % sx : stride === sx ? Math.floor(o / sx) % sy : Math.floor(o / (sx * sy));
    const c = src[o] as number;
    const l1 = coord > 0 ? (src[o - stride] as number) : c;
    const l2 = coord > 1 ? (src[o - 2 * stride] as number) : l1;
    const r1 = coord < dimAlong - 1 ? (src[o + stride] as number) : c;
    const r2 = coord < dimAlong - 2 ? (src[o + 2 * stride] as number) : r1;
    dst[o] = (l2 + 4 * l1 + 6 * c + 4 * r1 + r2) / 16;
  }
}

function groupLabelNear(vol: MeshableVolume, i: number, j: number, k: number, group: number) {
  let fallback = 0;
  for (let r = 0; r <= 2; r++) {
    for (let dk = -r; dk <= r; dk++)
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          const a = i + di;
          const b = j + dj;
          const c = k + dk;
          if (a < 0 || b < 0 || c < 0 || a >= vol.nx || b >= vol.ny || c >= vol.nz) continue;
          const l = vol.labels[a + vol.nx * (b + vol.ny * c)] as number;
          if (LABEL_TO_GROUP[l] === group) return l;
          if (!fallback) fallback = l;
        }
  }
  return fallback;
}
