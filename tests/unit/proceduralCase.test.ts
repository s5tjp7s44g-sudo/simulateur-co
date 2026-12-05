import { describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import { packVolume, unpackVolume } from '../../src/anatomy/caseFormat';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';

// Coarser grid keeps the test fast; geometry is resolution-independent.
const { info, volume } = generateProceduralCase(params as unknown as ProceduralParams, {
  spacingMm: 0.5,
});
const vol = new VoxelVolume(volume);
const P = params as unknown as ProceduralParams;
const value = (s: keyof ProceduralParams, k: string) =>
  ((P[s] as Record<string, { value: number }>)[k] as { value: number }).value;

describe('procedural case', () => {
  it('contains every structure of Spec §4.4', () => {
    const h = vol.histogram();
    for (const l of Object.values(Label)) {
      if (l === Label.Air) continue;
      expect(h[l], `label ${l}`).toBeGreaterThan(0);
    }
  });

  it('matches the case parameters (angulation, apex–canal distance)', () => {
    expect(info.measurements.angulation38to37Deg).toBeCloseTo(value('tooth38', 'angulationDeg'), 3);
    expect(info.measurements.apexToCanalRoofMm).toBeCloseTo(value('canal', 'apexToCanalRoofMm'), 2);
  });

  it('is Pell & Gregory position B (highest point between cervical line and occlusal plane)', () => {
    const m = info.measurements;
    expect(m.highestPoint38Y).toBeGreaterThan(m.cervicalLine37Y as number);
    expect(m.highestPoint38Y).toBeLessThan(m.occlusalPlaneY as number);
  });

  it('is Pell & Gregory class II (ramus space smaller than the 38 crown width)', () => {
    const m = info.measurements;
    expect(m.ramusSpaceAtOcclusalPlaneMm).toBeLessThan(m.crownWidth38Mm as number);
    expect(m.ramusSpaceAtOcclusalPlaneMm).toBeGreaterThan(0);
  });

  it('matches literature-sourced distances', () => {
    expect(info.measurements.lingualCortexToCanalMm).toBeCloseTo(
      value('canal', 'lingualCortexToCanalMm'),
      1,
    );
    expect(info.landmarks.lingualNerve.radiusMm).toBe(value('lingualNerve', 'radiusMm'));
  });

  it('keeps a bone/soft-tissue gap between apices and canal in the voxels', () => {
    const r = info.landmarks.canalRadiusMm;
    // No 38 voxel closer than (gap - 1 voxel) to the canal centreline.
    const gap = value('canal', 'apexToCanalRoofMm');
    let minD = Infinity;
    for (let k = 0; k < vol.nz; k++)
      for (let j = 0; j < vol.ny; j++)
        for (let i = 0; i < vol.nx; i++) {
          const l = vol.labels[vol.index(i, j, k)];
          if (l !== Label.Dentin38 && l !== Label.Enamel38 && l !== Label.Pulp38) continue;
          const p = vol.voxelToWorld(i, j, k);
          for (const c of info.landmarks.canalCenterline) {
            minD = Math.min(minD, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r);
          }
        }
    expect(minD).toBeGreaterThan(gap - 2 * vol.spacing);
    expect(minD).toBeLessThan(gap + 2 * vol.spacing);
  });

  it('places the lingual nerve outside the bone (in soft tissue), on the lingual side', () => {
    for (const p of info.landmarks.lingualNerve.points) {
      const [i, j, k] = vol.worldToVoxel(p);
      // The lingual nerve runs in the lingual soft tissues, never inside bone.
      expect([Label.Air, Label.SoftTissue]).toContain(vol.labelAt(i, j, k));
      expect(p[2]).toBeLessThan(info.landmarks.axis38.point[2]);
    }
  });

  it('has a thin lingual plate at mid-root (mesio-angulated, Gumber 2023)', () => {
    expect(info.measurements.lingualPlateMidRootMm).toBeGreaterThan(0.5);
    expect(info.measurements.lingualPlateMidRootMm).toBeLessThan(3);
  });

  it('round-trips through the volume.bin format', () => {
    const packed = packVolume(volume);
    const back = unpackVolume(info, packed.buffer as ArrayBuffer);
    expect(back.labels).toEqual(volume.labels);
    expect(back.density).toEqual(volume.density);
  });
});
