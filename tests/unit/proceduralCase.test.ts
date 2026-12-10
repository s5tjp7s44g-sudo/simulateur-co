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
      // No follicular space any more (Binya, 6/12/2026): the bone is in contact with the tooth.
      if (l === Label.Follicle) continue;
      expect(h[l], `label ${l}`).toBeGreaterThan(0);
    }
  });

  it('has the bone in contact with the crown below the crest, lingual side included', () => {
    const crest = value('mandible', 'crestY');
    const tooth = new Set<number>([Label.Enamel38, Label.Dentin38, Label.Pulp38]);
    const empty = new Set<number>([Label.Air, Label.SoftTissue, Label.Follicle]);
    let exposed = 0;
    let lingualContacts = 0;
    for (let k = 1; k < vol.nz - 1; k++)
      for (let j = 1; j < vol.ny - 1; j++) {
        // Half a voxel below the crest, so the crest line itself is not counted.
        if (vol.origin[1] + j * vol.spacing > crest - 1) continue;
        for (let i = 1; i < vol.nx - 1; i++) {
          if (!tooth.has(vol.labelAt(i, j, k))) continue;
          for (const [di, dj, dk] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ] as const) {
            const l = vol.labelAt(i + di, j + dj, k + dk);
            if (empty.has(l)) exposed++;
            if (dk === -1 && l === Label.Cortical) lingualContacts++;
          }
        }
      }
    expect(exposed).toBe(0);
    expect(lingualContacts).toBeGreaterThan(0);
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

  it('has the literature buccal bone over the 38 at its junction (Zambrano-De la Peña 2020)', () => {
    expect(info.measurements.buccalPlateCejMm).toBeCloseTo(
      value('mandible', 'buccalPlateOver38CejMm'),
      0,
    );
  });

  it('flares buccally behind the 37 (Binya, 10/12/2026), lingual face unchanged', () => {
    const y = value('mandible', 'crestY') - 2;
    const surfaces = (x: number) => {
      const i = Math.round((x - vol.origin[0]) / vol.spacing);
      const j = Math.round((y - vol.origin[1]) / vol.spacing);
      const bone = (k: number) => {
        const l = vol.labelAt(i, j, k);
        return l === Label.Cortical || l === Label.Cancellous;
      };
      let kb = vol.nz - 1;
      while (kb > 0 && !bone(kb)) kb--;
      let kl = 0;
      while (kl < vol.nz - 1 && !bone(kl)) kl++;
      return { buccal: kb * vol.spacing, lingual: kl * vol.spacing };
    };
    const front = surfaces(6);
    const back = surfaces(36);
    expect(back.buccal - front.buccal).toBeGreaterThan(2);
    expect(Math.abs(back.lingual - front.lingual)).toBeLessThan(1.01);
  });

  // Realistic mandible (Binya, 10/12/2026): measurements of the model against the published
  // means, within one standard deviation (content/case-procedural.json, mandibleChecks).
  describe('realistic mandible (published means ± 1 SD)', () => {
    const checks = (P as unknown as { mandibleChecks: Record<string, { value: [number, number] }> })
      .mandibleChecks;
    const keys = [
      'crestWidth37Mm',
      'alveolarBaseWidth37Mm',
      'lingualConcavity37Mm',
      'crestToCanal37Mm',
      'canalToInferiorBorder37Mm',
      'canalToInferiorBorder38Mm',
      'buccalCortexToCanal37Mm',
      'buccalBone37DistalRootMm',
      'ramusThicknessMm',
    ];
    for (const key of keys) {
      it(key, () => {
        const ref = checks?.[key]?.value;
        expect(ref, `mandibleChecks.${key}`).toBeDefined();
        const [mean, sd] = ref as [number, number];
        const m = info.measurements[key] as number;
        expect(m, key).toBeGreaterThanOrEqual(mean - sd);
        expect(m, key).toBeLessThanOrEqual(mean + sd);
      });
    }
  });

  it('has a salient external oblique line that rises towards the ramus (course, Paris Cité)', () => {
    const m = info.measurements;
    // The buccal surface is most buccal at the oblique line, then turns in towards the base.
    expect(m.obliqueLineProminence37Mm).toBeGreaterThan(2);
    // Low in front, high behind (it continues the anterior border of the ramus).
    expect(m.obliqueLineDepth36Mm).toBeGreaterThan(m.obliqueLineDepth37Mm as number);
    expect(m.obliqueLineDepth37Mm).toBeGreaterThan(m.obliqueLineDepth38Mm as number);
  });

  it('has the ramus offset buccally, with a retromolar fossa (course, Paris Cité)', () => {
    const m = info.measurements;
    const cz = value('mandible', 'centerZ');
    // The ramus is not in line with the tooth row: its mid-plane is buccal to it.
    expect(m.ramusMidZ).toBeGreaterThan(cz + 3);
    // Anterior face: the temporal crest (medial) lies behind the anterior border (lateral),
    // with the retromolar fossa between them.
    expect(m.retromolarFossaMm).toBeGreaterThan(0.5);
    expect(m.temporalCrestBehindBorderMm).toBeGreaterThan(2);
  });

  it('keeps the whole mandible inside the volume (inferior border visible)', () => {
    let lowest = Infinity;
    for (let k = 0; k < vol.nz; k++)
      for (let j = 0; j < vol.ny; j++)
        for (let i = 0; i < vol.nx; i++) {
          const l = vol.labels[vol.index(i, j, k)];
          if (l === Label.Cortical || l === Label.Cancellous) {
            lowest = Math.min(lowest, j);
            break;
          }
        }
    expect(lowest).toBeGreaterThan(2);
  });

  it('round-trips through the volume.bin format', () => {
    const packed = packVolume(volume);
    const back = unpackVolume(info, packed.buffer as ArrayBuffer);
    expect(back.labels).toEqual(volume.labels);
    expect(back.density).toEqual(volume.density);
  });
});
