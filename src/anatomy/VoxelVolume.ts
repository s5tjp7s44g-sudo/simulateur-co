import type { VolumeData, Vec3 } from './caseFormat';

export const CHUNK_SIZE = 16;

/** Voxel volume (label + density) split into 16³ chunks (Spec §8.1). */
export class VoxelVolume {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly spacing: number;
  readonly origin: Vec3;
  readonly labels: Uint8Array;
  readonly density: Uint8Array;
  readonly chunksX: number;
  readonly chunksY: number;
  readonly chunksZ: number;

  constructor(data: VolumeData) {
    [this.nx, this.ny, this.nz] = data.dims;
    this.spacing = data.spacingMm;
    this.origin = data.originMm;
    this.labels = data.labels;
    this.density = data.density;
    this.chunksX = Math.ceil(this.nx / CHUNK_SIZE);
    this.chunksY = Math.ceil(this.ny / CHUNK_SIZE);
    this.chunksZ = Math.ceil(this.nz / CHUNK_SIZE);
  }

  get chunkCount(): number {
    return this.chunksX * this.chunksY * this.chunksZ;
  }

  index(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k);
  }

  inBounds(i: number, j: number, k: number): boolean {
    return i >= 0 && j >= 0 && k >= 0 && i < this.nx && j < this.ny && k < this.nz;
  }

  labelAt(i: number, j: number, k: number): number {
    return this.inBounds(i, j, k) ? (this.labels[this.index(i, j, k)] ?? 0) : 0;
  }

  /** World position (mm) of a voxel centre. */
  voxelToWorld(i: number, j: number, k: number): Vec3 {
    const s = this.spacing;
    return [this.origin[0] + i * s, this.origin[1] + j * s, this.origin[2] + k * s];
  }

  worldToVoxel(p: Vec3): Vec3 {
    const s = this.spacing;
    return [
      Math.round((p[0] - this.origin[0]) / s),
      Math.round((p[1] - this.origin[1]) / s),
      Math.round((p[2] - this.origin[2]) / s),
    ];
  }

  chunkIndex(cx: number, cy: number, cz: number): number {
    return cx + this.chunksX * (cy + this.chunksY * cz);
  }

  chunkCoords(index: number): Vec3 {
    const cx = index % this.chunksX;
    const cy = Math.floor(index / this.chunksX) % this.chunksY;
    const cz = Math.floor(index / (this.chunksX * this.chunksY));
    return [cx, cy, cz];
  }

  /** Count voxels per label (debug / tests). */
  histogram(): Uint32Array {
    const h = new Uint32Array(256);
    for (let n = 0; n < this.labels.length; n++) {
      const l = this.labels[n] ?? 0;
      h[l] = (h[l] ?? 0) + 1;
    }
    return h;
  }
}
