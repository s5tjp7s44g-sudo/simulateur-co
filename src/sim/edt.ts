/**
 * Exact squared Euclidean distance transform (Felzenszwalb & Huttenlocher, separable).
 * Input: a mask over an sx*sy*sz grid (x fastest), 1 = foreground.
 * Output: squared distance (in voxels²) from each foreground voxel to the nearest background
 * voxel; 0 on background. Voxels outside the grid count as background.
 */
const INF = 1e20;

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  const inter = (q: number, p: number): number =>
    ((f[q] as number) + q * q - ((f[p] as number) + p * p)) / (2 * q - 2 * p);
  for (let q = 1; q < n; q++) {
    let s = inter(q, v[k] as number);
    while (s <= (z[k] as number)) {
      k--;
      s = inter(q, v[k] as number);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while ((z[k + 1] as number) < q) k++;
    const vk = v[k] as number;
    d[q] = (q - vk) * (q - vk) + (f[vk] as number);
  }
}

export function squaredEdt(mask: Uint8Array, sx: number, sy: number, sz: number): Float64Array {
  const n = sx * sy * sz;
  const out = new Float64Array(n);
  // Pad each line with one background sample on both ends so the grid border counts as background.
  const maxLen = Math.max(sx, sy, sz) + 2;
  const f = new Float64Array(maxLen);
  const d = new Float64Array(maxLen);
  const v = new Int32Array(maxLen);
  const z = new Float64Array(maxLen + 1);
  for (let i = 0; i < n; i++) out[i] = mask[i] ? INF : 0;

  const pass = (len: number, count: number, idx: (line: number, t: number) => number): void => {
    for (let line = 0; line < count; line++) {
      f[0] = 0;
      f[len + 1] = 0;
      for (let t = 0; t < len; t++) f[t + 1] = out[idx(line, t)] as number;
      edt1d(f, len + 2, d, v, z);
      for (let t = 0; t < len; t++) out[idx(line, t)] = d[t + 1] as number;
    }
  };
  pass(sx, sy * sz, (line, t) => line * sx + t);
  pass(sy, sx * sz, (line, t) => {
    const x = line % sx;
    const zz = Math.floor(line / sx);
    return x + sx * (t + sy * zz);
  });
  pass(sz, sx * sy, (line, t) => line + sx * sy * t);
  return out;
}
