import { describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import atlasGrid from '../../content/atlas-mandible.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import {
  packVolume,
  unpackVolume,
  type FlapLandmarks,
  type Vec3,
} from '../../src/anatomy/caseFormat';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';

// Coarser grid keeps the test fast; geometry is resolution-independent.
const { info, volume } = generateProceduralCase(params as unknown as ProceduralParams, {
  spacingMm: 0.5,
});
const vol = new VoxelVolume(volume);
const P = params as unknown as ProceduralParams;
// Approach A (procedural mandible, content: mandible.model = "procedural") stays available and
// keeps its own tests; the case in content may use approach B (atlas mandible).
const withModel = (model: string): ProceduralParams => {
  const q = structuredClone(params) as unknown as ProceduralParams;
  (q.mandible as Record<string, { value: unknown }>).model = { value: model };
  return q;
};
const caseA = generateProceduralCase(withModel('procedural'), { spacingMm: 0.5 });
const caseB =
  (P.mandible as Record<string, { value: unknown }>).model?.value === 'atlas'
    ? { info, volume }
    : generateProceduralCase(withModel('atlas'), { spacingMm: 0.5 });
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

  it('has the literature buccal bone over the 38 at its junction (Zambrano-De la Peña 2020)', () => {
    expect(info.measurements.buccalPlateCejMm).toBeCloseTo(
      value('mandible', 'buccalPlateOver38CejMm'),
      0,
    );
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

/** No wall climbing inside the crest: between two points, |dy| <= plan distance + 0.5 mm. */
const crestIsOnTheRidge = (flap: FlapLandmarks | undefined): void => {
  if (!flap) throw new Error('no flap');
  for (let i = 1; i < flap.crest.length; i++) {
    const a = flap.crest[i - 1] as Vec3;
    const b = flap.crest[i] as Vec3;
    expect(Math.abs(b[1] - a[1])).toBeLessThanOrEqual(Math.hypot(b[0] - a[0], b[2] - a[2]) + 0.5);
  }
};

describe('procedural mandible (approach A)', () => {
  const infoA = caseA.info;
  const volA = new VoxelVolume(caseA.volume);
  it('has a thin lingual plate at mid-root (mesio-angulated, Gumber 2023)', () => {
    expect(infoA.measurements.lingualPlateMidRootMm).toBeGreaterThan(0.5);
    expect(infoA.measurements.lingualPlateMidRootMm).toBeLessThan(3);
  });

  it('reference flap: intrasulcular, crest and release polylines on the gingiva', () => {
    const f = infoA.landmarks.flap;
    expect(f).toBeDefined();
    if (!f) return;
    const x37 = infoA.landmarks.axis37.point[0];
    const half = (P.tooth37.crownRadiiMm as unknown as { value: number[] }).value[0] as number;
    const first = f.intrasulcular[0] as Vec3;
    const last = f.intrasulcular.at(-1) as Vec3;
    expect(first[0]).toBeLessThanOrEqual(x37 - half + 1);
    expect(last[0]).toBeGreaterThanOrEqual(x37 + half - 1);
    for (const p of f.intrasulcular)
      expect(p[2] - infoA.landmarks.axis37.point[2]).toBeGreaterThan(3);
    const c0 = f.crest[0] as Vec3;
    expect(Math.hypot(c0[0] - last[0], c0[1] - last[1], c0[2] - last[2])).toBeLessThan(1.5);
    const len = (pts: Vec3[]) =>
      pts.slice(1).reduce((s, p, i) => {
        const q = pts[i] as Vec3;
        return s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }, 0);
    // Not clamped to Kumar's 15-19 mm on this case: the crest goes to the 38's distal (controller
    // ruling, 11/12/2026); the generator reports the total.
    expect(infoA.measurements.distalIncisionMm).toBeCloseTo(len(f.crest) + len(f.release), 6);
    const crestEnd = f.crest.at(-1) as Vec3;
    for (const p of f.release) expect(p[2]).toBeGreaterThanOrEqual(crestEnd[2]);
    const near = (p: Vec3): boolean => {
      const R = 0.75;
      const s = volA.spacing;
      const i0 = Math.round(((p[0] as number) - volA.origin[0]) / s);
      const j0 = Math.round(((p[1] as number) - volA.origin[1]) / s);
      const k0 = Math.round(((p[2] as number) - volA.origin[2]) / s);
      const n = Math.ceil(R / s) + 1;
      for (let k = k0 - n; k <= k0 + n; k++)
        for (let j = j0 - n; j <= j0 + n; j++)
          for (let i = i0 - n; i <= i0 + n; i++) {
            if (i < 0 || j < 0 || k < 0 || i >= volA.nx || j >= volA.ny || k >= volA.nz) continue;
            const d = Math.hypot(
              volA.origin[0] + i * s - p[0],
              volA.origin[1] + j * s - p[1],
              volA.origin[2] + k * s - p[2],
            );
            if (
              d <= R &&
              volA.labelAt(i, j, k) === Label.SoftTissue &&
              (volA.density[volA.index(i, j, k)] as number) > 127.5
            )
              return true;
          }
      return false;
    };
    // Case A's distal trait (Binya, 14/12/2026) crosses the top of the ramus, which the volume
    // cuts off bare: there it lies on the bone, at the top of the volume.
    const bareTop = (p: Vec3): boolean => {
      const [i, j, k] = volA.worldToVoxel([
        p[0],
        volA.origin[1] + (volA.ny - 1) * volA.spacing,
        p[2],
      ]);
      const l = volA.labelAt(i, j, k);
      return (
        p[1] >= volA.origin[1] + (volA.ny - 1.5) * volA.spacing &&
        (l === Label.Cortical || l === Label.Cancellous)
      );
    };
    for (const line of [f.intrasulcular, f.crest, f.release])
      for (const p of line)
        expect(near(p) || (line === f.release && bareTop(p)), `point ${p}`).toBe(true);
    const flapP = P as unknown as { flap: Record<string, { value: number }> };
    expect(f.hingeY).toBeCloseTo(
      value('mandible', 'crestY') -
        value('softTissue', 'extentBelowCrestMm') +
        (flapP.flap.hingeBandMm as { value: number }).value,
      6,
    );
  });

  it('reference flap: crest on the 38 crown, release up the ramus border, smooth', () => {
    const f = infoA.landmarks.flap;
    if (!f) throw new Error('no flap');
    const axisZ = infoA.landmarks.axis38.point[2];
    const halfWidth = (P.tooth38.crownRadiiMm as unknown as { value: number[] }).value[2] as number;
    const d3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const len = (pts: Vec3[]) => pts.slice(1).reduce((s, p, i) => s + d3(p, pts[i] as Vec3), 0);
    const x0 = (f.crest[0] as Vec3)[0];
    for (const p of f.crest)
      if (p[0] - x0 >= 2) expect(Math.abs(p[2] - axisZ)).toBeLessThanOrEqual(halfWidth);
    crestIsOnTheRidge(f);
    const crestEnd = f.crest.at(-1) as Vec3;
    expect(f.release[0]).toEqual(crestEnd);
    expect(len(f.release)).toBeGreaterThanOrEqual(4);
    for (const p of f.release) expect(p[2]).toBeGreaterThanOrEqual(crestEnd[2]);
    // Distal, never back; no stair-steps (at most 1 mm of height per 0.5 mm step).
    for (const line of [f.crest, f.release])
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1] as Vec3;
        const b = line[i] as Vec3;
        expect(b[0]).toBeGreaterThanOrEqual(a[0]);
        expect(d3(a, b)).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(Math.abs(b[1] - a[1])).toBeLessThanOrEqual(2 * d3(a, b) + 1e-6);
      }
  });

  it('reference flap: the crest goes on over the 38 crown to its distal (operculum)', () => {
    // Exposing the 38 crown outranks Kumar's 15-19 mm on this case (controller ruling,
    // 11/12/2026): the crest stops at the 38's distal or where the bone climbs (here later).
    const f = infoA.landmarks.flap;
    if (!f) throw new Error('no flap');
    const d3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const len = (pts: Vec3[]) => pts.slice(1).reduce((s, p, i) => s + d3(p, pts[i] as Vec3), 0);
    const s = volA.spacing;
    // Distal of the crown: 38 enamel or dentin above its cervical plane (the roots run distally).
    const c = infoA.landmarks.axis38.point;
    const u = infoA.landmarks.axis38.direction;
    let distalX38 = -Infinity;
    for (let k = 0; k < volA.nz; k++)
      for (let j = 0; j < volA.ny; j++)
        for (let i = 0; i < volA.nx; i++) {
          const l = volA.labelAt(i, j, k);
          if (l !== Label.Enamel38 && l !== Label.Dentin38) continue;
          const p = [volA.origin[0] + i * s, volA.origin[1] + j * s, volA.origin[2] + k * s];
          const up = (p[0]! - c[0]) * u[0] + (p[1]! - c[1]) * u[1] + (p[2]! - c[2]) * u[2];
          if (up >= 0) distalX38 = Math.max(distalX38, p[0]!);
        }
    const end = f.crest.at(-1) as Vec3;
    const i = Math.round((end[0] - volA.origin[0]) / s);
    const k = Math.round((end[2] - volA.origin[2]) / s);
    let crownBelow = false;
    for (let j = Math.round((end[1] - volA.origin[1]) / s); j >= 0; j--) {
      const l = volA.labelAt(i, j, k);
      if (l === Label.Enamel38 || l === Label.Dentin38) crownBelow = true;
    }
    expect(crownBelow, `crest end ${end}`).toBe(true);
    expect(end[1]).toBeGreaterThan(30); // up on the operculum, not stopped at its foot
    expect(end[0]).toBeGreaterThanOrEqual(distalX38 - 1);
    expect(end[0]).toBeLessThanOrEqual(distalX38 + 0.5);
    expect(len(f.release)).toBeGreaterThanOrEqual(4);
  });

  it('flares buccally behind the 37 (Binya, 10/12/2026), lingual face unchanged', () => {
    const y = value('mandible', 'crestY') - 2;
    const surfaces = (x: number) => {
      const i = Math.round((x - volA.origin[0]) / volA.spacing);
      const j = Math.round((y - volA.origin[1]) / volA.spacing);
      const bone = (k: number) => {
        const l = volA.labelAt(i, j, k);
        return l === Label.Cortical || l === Label.Cancellous;
      };
      let kb = volA.nz - 1;
      while (kb > 0 && !bone(kb)) kb--;
      let kl = 0;
      while (kl < volA.nz - 1 && !bone(kl)) kl++;
      return { buccal: kb * volA.spacing, lingual: kl * volA.spacing };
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
        const m = infoA.measurements[key] as number;
        expect(m, key).toBeGreaterThanOrEqual(mean - sd);
        expect(m, key).toBeLessThanOrEqual(mean + sd);
      });
    }
  });

  it('has a salient external oblique line that rises towards the ramus (course, Paris Cité)', () => {
    const m = infoA.measurements;
    // The buccal surface is most buccal at the oblique line, then turns in towards the base.
    expect(m.obliqueLineProminence37Mm).toBeGreaterThan(2);
    // Low in front, high behind (it continues the anterior border of the ramus).
    expect(m.obliqueLineDepth36Mm).toBeGreaterThan(m.obliqueLineDepth37Mm as number);
    expect(m.obliqueLineDepth37Mm).toBeGreaterThan(m.obliqueLineDepth38Mm as number);
  });

  it('has the ramus offset buccally, with a retromolar fossa (course, Paris Cité)', () => {
    const m = infoA.measurements;
    const cz = value('mandible', 'centerZ');
    // The ramus is not in line with the tooth row: its mid-plane is buccal to it.
    expect(m.ramusMidZ).toBeGreaterThan(cz + 3);
    // Anterior face: the temporal crest (medial) lies behind the anterior border (lateral),
    // with the retromolar fossa between them.
    expect(m.retromolarFossaMm).toBeGreaterThan(0.5);
    expect(m.temporalCrestBehindBorderMm).toBeGreaterThan(2);
  });
});

// Approach B (Binya, 10/12/2026): bone of a scanned dry mandible (Kızılay et al. 2026, Zenodo,
// CC BY 4.0). Its own shape is not held to the published means (it is one real mandible); the
// values the case is built on still are.
describe('atlas mandible (approach B)', () => {
  const m = caseB.info.measurements;
  const volB = new VoxelVolume(caseB.volume);
  it('has a reference flap too', () => {
    expect(caseB.info.landmarks.flap).toBeDefined();
    crestIsOnTheRidge(caseB.info.landmarks.flap);
  });
  it('keeps the sourced distances of the case', () => {
    expect(m.apexToCanalRoofMm).toBeCloseTo(value('canal', 'apexToCanalRoofMm'), 2);
    expect(m.lingualCortexToCanalMm).toBeCloseTo(value('canal', 'lingualCortexToCanalMm'), 1);
    expect(m.buccalCortexToCanal37Mm).toBeCloseTo(
      value('canal', 'atlasBuccalCortexToCanal37Mm'),
      1,
    );
    expect(m.buccalPlateCejMm).toBeCloseTo(value('mandible', 'buccalPlateOver38CejMm'), 0);
  });

  it('keeps bone lingual to the roots of the 38', () => {
    expect(m.lingualPlateMidRootMm).toBeGreaterThan(0.5);
  });

  it('keeps the canal inside the bone', () => {
    let exposed = 0;
    for (let k = 1; k < volB.nz - 1; k++)
      for (let j = 1; j < volB.ny - 1; j++)
        for (let i = 1; i < volB.nx - 1; i++) {
          if (volB.labelAt(i, j, k) !== Label.Canal) continue;
          for (const [di, dj, dk] of [
            [1, 0, 0],
            [-1, 0, 0],
            [0, 1, 0],
            [0, -1, 0],
            [0, 0, 1],
            [0, 0, -1],
          ] as const)
            if (volB.labelAt(i + di, j + dj, k + dk) === Label.Air) exposed++;
        }
    expect(exposed).toBe(0);
  });

  it('cites its source and licence', () => {
    expect(atlasGrid.source).toMatch(/10\.5281\/zenodo\.21361756/);
    expect(atlasGrid.source).toMatch(/CC BY 4\.0/);
  });
});
