/// <reference lib="webworker" />
import { CHUNK_SIZE } from '../anatomy/VoxelVolume';
import { meshChunk, MesherScratch, type MeshableVolume } from './mesher';
import type { FromWorker, ToWorker } from './protocol';

let vol: MeshableVolume | null = null;
const scratch = new MesherScratch();
const post = (m: FromWorker, transfer: Transferable[] = []): void =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    const [nx, ny, nz] = msg.dims;
    vol = {
      nx,
      ny,
      nz,
      spacing: msg.spacing,
      origin: msg.origin,
      labels: msg.labels,
      density: msg.density,
    };
    return;
  }
  if (msg.type === 'patch' && vol) {
    const [i0, j0, k0, i1, j1, k1] = msg.box;
    const sx = i1 - i0;
    let o = 0;
    for (let k = k0; k < k1; k++)
      for (let j = j0; j < j1; j++) {
        const start = i0 + vol.nx * (j + vol.ny * k);
        vol.labels.set(msg.labels.subarray(o, o + sx), start);
        vol.density.set(msg.density.subarray(o, o + sx), start);
        o += sx;
      }
    return;
  }
  if (msg.type === 'mesh' && vol) {
    const cxN = Math.ceil(vol.nx / CHUNK_SIZE);
    const cyN = Math.ceil(vol.ny / CHUNK_SIZE);
    for (const chunk of msg.chunks) {
      const cx = chunk % cxN;
      const cy = Math.floor(chunk / cxN) % cyN;
      const cz = Math.floor(chunk / (cxN * cyN));
      for (const group of msg.groups) {
        const m = meshChunk(vol, cx, cy, cz, group, scratch);
        if (!m) {
          post({ type: 'empty', jobId: msg.jobId, chunk, group });
          continue;
        }
        post({ type: 'chunk', jobId: msg.jobId, result: { chunk, group, ...m } }, [
          m.positions.buffer,
          m.normals.buffer,
          m.vertexLabels.buffer,
        ]);
      }
    }
    post({ type: 'done', jobId: msg.jobId });
  }
};
