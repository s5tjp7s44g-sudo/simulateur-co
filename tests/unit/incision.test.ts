import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { FlapLandmarks, Vec3 } from '../../src/anatomy/caseFormat';
import {
  crestZAt,
  evaluateIncision,
  incise,
  incisionGoesLingual,
  type CutMask,
} from '../../src/sim/incision';
import caseParams from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';

const H = 0.25;
const NX = 80; // 20 mm
const NY = 32; // 8 mm
const NZ = 60; // 15 mm
const GUM_TOP = 4.5;
const BONE_TOP = 2;
const down: Vec3 = [0, -1, 0];
const params = { halfWidthMm: 0.3, depthMm: 3 };

/** Bone slab (y < 2), 2.5 mm of gingiva above it, and a tooth block standing through it. */
function makeVolume(): VoxelVolume {
  const labels = new Uint8Array(NX * NY * NZ);
  const density = new Uint8Array(NX * NY * NZ);
  for (let k = 0; k < NZ; k++)
    for (let j = 0; j < NY; j++)
      for (let i = 0; i < NX; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const idx = i + NX * (j + NY * k);
        const tooth = x >= 14 && x < 17 && z >= 4 && z < 6.9 && y < 6;
        if (tooth) {
          labels[idx] = Label.Enamel38;
          density[idx] = 255;
        } else if (y < BONE_TOP) {
          labels[idx] = Label.Cortical;
          density[idx] = 255;
        } else if (y < GUM_TOP) {
          labels[idx] = Label.SoftTissue;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({
    dims: [NX, NY, NZ],
    spacingMm: H,
    originMm: [0, 0, 0],
    labels,
    density,
  });
}

const line = (from: Vec3, to: Vec3, step = 0.5): Vec3[] => {
  const n = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / step);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
      from[2] + (to[2] - from[2]) * t,
    ] as Vec3;
  });
};

const ref: FlapLandmarks = {
  intrasulcular: line([4, GUM_TOP, 7], [11, GUM_TOP, 7]),
  crest: line([11, GUM_TOP, 7], [17, GUM_TOP, 7]),
  release: line([17, GUM_TOP, 7], [17, GUM_TOP, 13]),
  mesialX: 4,
  hingeY: 2.5,
};

function stroke(vol: VoxelVolume, cut: CutMask, pts: Vec3[]): void {
  for (let i = 1; i < pts.length; i++) incise(vol, cut, pts[i - 1]!, pts[i]!, down, params);
}

describe('incise', () => {
  it('opens the gingiva along the stroke down to the bone, and nothing else', () => {
    const vol = makeVolume();
    const labels = vol.labels.slice();
    const before = vol.density.slice();
    const cut: CutMask = new Uint8Array(vol.density.length);
    const a: Vec3 = [4, GUM_TOP, 7];
    const b: Vec3 = [11, GUM_TOP, 7];
    const r = incise(vol, cut, a, b, down, params);
    expect(r.opened.length).toBeGreaterThan(0);
    expect(r.changed).not.toBeNull();
    for (const idx of r.opened) {
      expect(labels[idx]).toBe(Label.SoftTissue);
      expect(vol.density[idx]).toBe(0);
      expect(cut[idx]).toBe(1);
    }
    // Only soft tissue changed.
    for (let idx = 0; idx < before.length; idx++) {
      if (vol.density[idx] !== before[idx]) expect(labels[idx]).toBe(Label.SoftTissue);
      else if (labels[idx] !== Label.SoftTissue) expect(cut[idx]).toBe(0);
    }
    // Down to the bone: the column under the stroke is open from top to bone.
    const [i, , k] = vol.worldToVoxel([7, 0, 7]);
    for (let j = Math.round(BONE_TOP / H); j < Math.round(GUM_TOP / H); j++)
      expect(vol.density[vol.index(i, j, k)]).toBe(0);
    // Bone below is intact.
    expect(vol.density[vol.index(i, Math.round(BONE_TOP / H) - 1, k)]).toBe(255);
    // 1 mm from the stroke: untouched.
    const [i2, j2, k2] = vol.worldToVoxel([7, 3.5, 8]);
    expect(vol.density[vol.index(i2, j2, k2)]).toBe(255);
    expect(cut[vol.index(i2, j2, k2)]).toBe(0);
  });

  it('a tap (a === b) cuts a dot without throwing', () => {
    const vol = makeVolume();
    const cut: CutMask = new Uint8Array(vol.density.length);
    const p: Vec3 = [8, GUM_TOP, 7];
    const r = incise(vol, cut, p, p, down, { halfWidthMm: 0.25, depthMm: 3 });
    expect(r.opened.length).toBeGreaterThan(0);
    expect(r.opened.length).toBeLessThanOrEqual(10);
  });
});

describe('evaluateIncision', () => {
  it('ok for cut segments, missing for an uncut one, incomplete for a half-cut release', () => {
    const vol = makeVolume();
    const cut: CutMask = new Uint8Array(vol.density.length);
    stroke(vol, cut, ref.intrasulcular);
    stroke(vol, cut, ref.crest);
    expect(evaluateIncision(vol, cut, ref, 0.5, 0.8)).toEqual({
      intrasulcular: 'ok',
      crest: 'ok',
      release: 'missing',
    });
    stroke(vol, cut, ref.release.slice(0, Math.floor(ref.release.length * 0.6)));
    expect(evaluateIncision(vol, cut, ref, 0.5, 0.8).release).toBe('incomplete');
    stroke(vol, cut, ref.release);
    expect(evaluateIncision(vol, cut, ref, 0.5, 0.8).release).toBe('ok');
  });

  it('does not grade a sample with no gingiva within the tolerance: nothing to cut there', () => {
    // Case A (Binya, 14/12/2026): the distal trait crosses the top of the ramus, which the
    // volume cuts off bare. Here the release's distal half runs over bare bone.
    const vol = makeVolume();
    const [i0, , k0] = vol.worldToVoxel([17, 0, 10]);
    for (let k = k0; k < NZ; k++)
      for (let j = Math.round(BONE_TOP / H); j < NY; j++)
        for (let i = i0 - 4; i <= i0 + 4; i++) {
          const n = vol.index(i, j, k);
          if (vol.labels[n] === Label.SoftTissue) vol.labels[n] = Label.Cortical;
        }
    const cut: CutMask = new Uint8Array(vol.density.length);
    stroke(vol, cut, ref.intrasulcular);
    stroke(vol, cut, ref.crest);
    stroke(vol, cut, ref.release);
    expect(evaluateIncision(vol, cut, ref, 0.5, 0.8).release).toBe('ok');
    // Uncut, the gingiva that is there still counts: missing.
    const cut2: CutMask = new Uint8Array(vol.density.length);
    expect(evaluateIncision(vol, cut2, ref, 0.5, 0.8).release).toBe('missing');
  });

  it('cuts in several strokes and in any order give the same evaluation', () => {
    const volA = makeVolume();
    const volB = makeVolume();
    const cutA: CutMask = new Uint8Array(volA.density.length);
    const cutB: CutMask = new Uint8Array(volB.density.length);
    const segs = [ref.release, ref.intrasulcular, ref.crest];
    for (const s of segs) stroke(volA, cutA, s);
    for (const s of [...segs].reverse())
      stroke(
        volB,
        cutB,
        [...s].reverse().filter((_, i) => i % 2 === 0 || i === s.length - 1),
      );
    const ea = evaluateIncision(volA, cutA, ref, 0.5, 0.8);
    const eb = evaluateIncision(volB, cutB, ref, 0.5, 0.8);
    expect(ea).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    expect(eb).toEqual(ea);
  });
});

describe('incisionGoesLingual', () => {
  const r: FlapLandmarks = { ...ref, crest: line([11, GUM_TOP, 7], [17, GUM_TOP, 7]) };
  it('crestZAt clamps before and after the crest polyline', () => {
    expect(crestZAt(r, 0)).toBeCloseTo(7);
    expect(crestZAt(r, 14)).toBeCloseTo(7);
    expect(crestZAt(r, 30)).toBeCloseTo(7);
  });
  it('is true 2.5 mm lingual of the crest line behind the 37', () => {
    expect(incisionGoesLingual([[14, GUM_TOP, 7 - 2.5]], r, 2)).toBe(true);
  });
  it('is false at 1.5 mm', () => {
    expect(incisionGoesLingual([[14, GUM_TOP, 7 - 1.5]], r, 2)).toBe(false);
  });
  it('is false lingual but mesial of crest[0]', () => {
    expect(incisionGoesLingual([[8, GUM_TOP, 7 - 3]], r, 2)).toBe(false);
  });
});

describe('incisionGoesLingual on case A (crest turning lingually behind the 37)', () => {
  const q = structuredClone(caseParams) as unknown as ProceduralParams;
  (q.mandible as Record<string, { value: unknown }>).model = { value: 'procedural' };
  const A = generateProceduralCase(q, { spacingMm: 0.5 }).info.landmarks.flap!;
  const margin = caseParams.flap.lingualIncisionMarginMm.value;
  /** Points every 0.1 mm along `pts`, widened by the blade's half-width (0.25 mm) in x and z. */
  const stroke = (pts: Vec3[]): Vec3[] => {
    const out: Vec3[] = [];
    for (let n = 1; n < pts.length; n++) {
      const a = pts[n - 1]!;
      const b = pts[n]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.1));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p: Vec3 = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ];
        for (const [dx, dz] of [
          [0, 0],
          [0.25, 0],
          [-0.25, 0],
          [0, 0.25],
          [0, -0.25],
        ] as const)
          out.push([p[0] + dx, p[1], p[2] + dz]);
      }
    }
    return out;
  };
  it.each([0.3, 0.5, 0.8])('is false for the crest stroke shifted %s mm mesially', (d) => {
    const pts = A.crest.slice(0, 12).map((p) => [p[0] - d, p[1], p[2]] as Vec3);
    expect(incisionGoesLingual(stroke(pts), A, margin)).toBe(false);
  });
  it('is true 3 mm lingual (perpendicular) of the straight part of the crest', () => {
    // The crest's last 4 mm in x (over the 38's crown, past the turn and the operculum's rise).
    const endX = A.crest.at(-1)![0];
    const straight = A.crest.filter((p) => p[0] >= endX - 4);
    expect(straight.length).toBeGreaterThanOrEqual(3);
    const a = straight[0]!;
    const b = straight.at(-1)!;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    expect((b[0] - a[0]) / l).toBeGreaterThan(0.7);
    // Left of the mesio-distal direction (dx, dz): (dz, -dx).
    const n = [(b[2] - a[2]) / l, -(b[0] - a[0]) / l] as const;
    // Only points behind the 37 (the rule does not look mesial of crest[0]).
    const qs = straight
      .map((p): Vec3 => [p[0] + 3 * n[0], p[1], p[2] + 3 * n[1]])
      .filter((q) => q[0] > A.crest[0]![0] + 0.5);
    expect(qs.length).toBeGreaterThanOrEqual(3);
    for (const q of qs) expect(incisionGoesLingual([q], A, margin), `point ${q}`).toBe(true);
  });
});
