import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { VoxelBox } from '../sim/drilling';
import type { ChunkResult, FromWorker, ToWorker } from './protocol';

/**
 * Pool of meshing workers (Spec §8.1). Each worker holds its own copy of the volume
 * (SharedArrayBuffer would need COOP/COEP headers, unavailable on GitHub Pages).
 */
export class MeshPool {
  private workers: Worker[] = [];
  private nextJob = 1;

  constructor(volume: VoxelVolume, size = MeshPool.defaultSize()) {
    for (let w = 0; w < size; w++) {
      const worker = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });
      const init: ToWorker = {
        type: 'init',
        dims: [volume.nx, volume.ny, volume.nz],
        spacing: volume.spacing,
        origin: volume.origin,
        labels: volume.labels.slice(),
        density: volume.density.slice(),
      };
      worker.postMessage(init, [init.labels.buffer, init.density.buffer]);
      this.workers.push(worker);
    }
  }

  static defaultSize(): number {
    const hc = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    return Math.max(1, Math.min(4, hc - 1));
  }

  get size(): number {
    return this.workers.length;
  }

  /** Mesh the given chunks for the given groups; `onResult` is called as results arrive. */
  mesh(
    chunks: number[],
    groups: number[],
    onResult: (r: ChunkResult | { chunk: number; group: number; empty: true }) => void,
  ): Promise<void> {
    const jobId = this.nextJob++;
    const parts: number[][] = this.workers.map(() => []);
    // Interleave so each worker gets a spatially mixed share of the work.
    chunks.forEach((c, i) => parts[i % parts.length]?.push(c));
    const pending = parts.map((part, w) => {
      const worker = this.workers[w] as Worker;
      return new Promise<void>((resolve, reject) => {
        const onError = (ev: ErrorEvent) => {
          worker.removeEventListener('message', handler);
          worker.removeEventListener('error', onError);
          reject(new Error(ev.message || 'mesh worker error'));
        };
        const handler = (ev: MessageEvent<FromWorker>) => {
          const m = ev.data;
          if (m.jobId !== jobId) return;
          if (m.type === 'chunk') onResult(m.result);
          else if (m.type === 'empty') onResult({ chunk: m.chunk, group: m.group, empty: true });
          else {
            worker.removeEventListener('message', handler);
            worker.removeEventListener('error', onError);
            resolve();
          }
        };
        worker.addEventListener('message', handler);
        worker.addEventListener('error', onError);
        const msg: ToWorker = { type: 'mesh', jobId, chunks: part, groups };
        worker.postMessage(msg);
      });
    });
    return Promise.all(pending).then(() => undefined);
  }

  /** Send edited voxels to every worker (messages are processed in order, before later meshing). */
  patch(box: VoxelBox, labels: Uint8Array, density: Uint8Array): void {
    for (const w of this.workers) {
      const msg: ToWorker = {
        type: 'patch',
        box: [box.i0, box.j0, box.k0, box.i1, box.j1, box.k1],
        labels: labels.slice(),
        density: density.slice(),
      };
      w.postMessage(msg, [msg.labels.buffer, msg.density.buffer]);
    }
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}
