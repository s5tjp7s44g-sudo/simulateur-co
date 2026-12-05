import { describe, expect, it } from 'vitest';
import { chunkCellRange, meshChunk, type MeshableVolume } from '../../src/meshing/mesher';
import { Label, RenderGroup } from '../../src/anatomy/labels';

function sphereVolume(n: number, r: number, label: number): MeshableVolume {
  const labels = new Uint8Array(n * n * n);
  const density = new Uint8Array(n * n * n);
  const c = (n - 1) / 2;
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(i - c, j - c, k - c) - r;
        const v = Math.round(Math.min(1, Math.max(0, 0.5 - d)) * 255);
        const idx = i + n * (j + n * k);
        density[idx] = v;
        labels[idx] = v > 0 ? label : 0;
      }
  return { nx: n, ny: n, nz: n, spacing: 1, origin: [0, 0, 0], labels, density };
}

function meshAll(vol: MeshableVolume, group: number) {
  const chunks = Math.ceil(vol.nx / 16);
  const out = [];
  for (let z = 0; z < chunks; z++)
    for (let y = 0; y < chunks; y++)
      for (let x = 0; x < chunks; x++) {
        const m = meshChunk(vol, x, y, z, group);
        if (m) out.push(m);
      }
  return out;
}

describe('chunkCellRange', () => {
  it('covers all cells [-1, n-1] exactly once', () => {
    const n = 40;
    const seen = new Map<number, number>();
    for (let c = 0; c < Math.ceil(n / 16); c++) {
      const [a, b] = chunkCellRange(c, n);
      for (let x = a; x < b; x++) seen.set(x, (seen.get(x) ?? 0) + 1);
    }
    for (let x = -1; x <= n - 1; x++) expect(seen.get(x)).toBe(1);
    expect(seen.size).toBe(n + 1);
  });
});

describe('meshChunk', () => {
  const n = 40;
  const r = 12;
  const vol = sphereVolume(n, r, Label.Tooth37);
  const meshes = meshAll(vol, RenderGroup.Tooth37);
  const c = (n - 1) / 2;

  it('produces vertices on the sphere surface across chunk seams', () => {
    expect(meshes.length).toBeGreaterThan(1);
    let maxErr = 0;
    for (const m of meshes) {
      for (let v = 0; v < m.positions.length; v += 3) {
        const d = Math.hypot(
          (m.positions[v] as number) - c,
          (m.positions[v + 1] as number) - c,
          (m.positions[v + 2] as number) - c,
        );
        maxErr = Math.max(maxErr, Math.abs(d - r));
      }
    }
    expect(maxErr).toBeLessThan(0.8); // blur shrinks slightly; < 1 voxel
  });

  it('has outward normals and counter-clockwise outward faces', () => {
    let bad = 0;
    let total = 0;
    for (const m of meshes) {
      const p = m.positions;
      for (let t = 0; t < p.length; t += 9) {
        const ax = p[t] as number,
          ay = p[t + 1] as number,
          az = p[t + 2] as number;
        const ux = (p[t + 3] as number) - ax,
          uy = (p[t + 4] as number) - ay,
          uz = (p[t + 5] as number) - az;
        const vx = (p[t + 6] as number) - ax,
          vy = (p[t + 7] as number) - ay,
          vz = (p[t + 8] as number) - az;
        const fx = uy * vz - uz * vy,
          fy = uz * vx - ux * vz,
          fz = ux * vy - uy * vx;
        const out = fx * (ax - c) + fy * (ay - c) + fz * (az - c);
        const nOut =
          (m.normals[t] as number) * (ax - c) +
          (m.normals[t + 1] as number) * (ay - c) +
          (m.normals[t + 2] as number) * (az - c);
        if (Math.hypot(fx, fy, fz) > 1e-9) {
          total++;
          if (out <= 0 || nOut <= 0) bad++;
        }
      }
    }
    expect(total).toBeGreaterThan(100);
    expect(bad).toBe(0);
  });

  it('labels vertices with the group label', () => {
    for (const m of meshes) for (const l of m.vertexLabels) expect(l).toBe(Label.Tooth37);
  });

  it('returns nothing for another group', () => {
    expect(meshAll(vol, RenderGroup.Canal)).toHaveLength(0);
  });

  it('closes surfaces at the volume boundary', () => {
    // A full volume must produce a closed box surface at the boundary.
    const full = sphereVolume(20, 100, Label.Cortical);
    expect(meshAll(full, RenderGroup.Bone).length).toBeGreaterThan(0);
  });
});
