import type { Vec3 } from '../anatomy/caseFormat';

export type ToWorker =
  | {
      type: 'init';
      dims: Vec3;
      spacing: number;
      origin: Vec3;
      labels: Uint8Array;
      density: Uint8Array;
    }
  | { type: 'mesh'; jobId: number; chunks: number[]; groups: number[] };

export interface ChunkResult {
  chunk: number;
  group: number;
  positions: Float32Array;
  normals: Float32Array;
  vertexLabels: Uint8Array;
}

export type FromWorker =
  | { type: 'chunk'; jobId: number; result: ChunkResult }
  | { type: 'empty'; jobId: number; chunk: number; group: number }
  | { type: 'done'; jobId: number };
