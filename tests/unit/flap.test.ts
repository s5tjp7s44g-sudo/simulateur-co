import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { FlapLandmarks, Vec3 } from '../../src/anatomy/caseFormat';
import { crestZAt, incise } from '../../src/sim/incision';
import { FlapState, type FlapParams } from '../../src/sim/flap';

/*
 * Synthetic ridge, cross-section in z (frame: +x distal, y up, +z buccal):
 * - bone ridge z ∈ [4.5, 10.5), y < 5;
 * - gingiva 1.5 mm thick over its top (y ∈ [5, 6.5)) and down both sides to the fold (y = 1);
 * - a tooth-37 block x ∈ [1, 6), z ∈ [5.5, 9.5), standing through the gingiva.
 * Crest line z = 7.5 from the 37's distal (x = 6) to x = 12; release at x = 12 down the buccal side.
 */
const H = 0.25;
const NX = 80; // 20 mm
const NY = 32; // 8 mm
const NZ = 60; // 15 mm
const GUM_TOP = 6.5;
const BONE_TOP = 5;
const FOLD = 1;
const ZC = 7.5;
const BUCCAL_OUT = 12; // outer surface of the buccal gingiva
const LINGUAL_OUT = 3;
const RELEASE_X = 12;
const T37 = { x0: 1, x1: 6, z0: 5.5, z1: 9.5 };
const cutParams = { halfWidthMm: 0.3, depthMm: 3 };
const params: FlapParams = { reachMm: 1.5, distalLimitMm: 9, stripMm: 3, envelopeTolMm: 0.5 };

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
        const tooth = x >= T37.x0 && x < T37.x1 && z >= T37.z0 && z < T37.z1 && y >= 1;
        const bone = z >= 4.5 && z < 10.5 && y < BONE_TOP;
        const top = y >= BONE_TOP && y < GUM_TOP && z >= LINGUAL_OUT && z < BUCCAL_OUT;
        const sides =
          y >= FOLD && y < GUM_TOP && ((z >= LINGUAL_OUT && z < 4.5) || (z >= 10.5 && z < 12));
        if (tooth) {
          labels[idx] = Label.Tooth37;
          density[idx] = 255;
        } else if (bone) {
          labels[idx] = Label.Cortical;
          density[idx] = 255;
        } else if (top || sides) {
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
  intrasulcular: [
    ...line([T37.x0, GUM_TOP, T37.z1], [T37.x1, GUM_TOP, T37.z1]),
    ...line([T37.x1, GUM_TOP, T37.z1], [T37.x1, GUM_TOP, ZC]).slice(1),
  ],
  crest: line([T37.x1, GUM_TOP, ZC], [RELEASE_X, GUM_TOP, ZC]),
  release: [
    ...line([RELEASE_X, GUM_TOP, ZC], [RELEASE_X, GUM_TOP, BUCCAL_OUT]),
    ...line([RELEASE_X, GUM_TOP, BUCCAL_OUT], [RELEASE_X, 1.5, BUCCAL_OUT]).slice(1),
  ],
  mesialX: T37.x0,
  hingeY: 2,
};

/** Cuts along a polyline: straight down on the ridge top, lingually down the buccal wall. */
function cutAlong(vol: VoxelVolume, flap: FlapState, pts: Vec3[]): void {
  for (let n = 1; n < pts.length; n++) {
    const a = pts[n - 1]!;
    const b = pts[n]!;
    const wall = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) + Math.abs(b[2] - a[2]);
    incise(vol, flap.cut, a, b, wall ? [0, 0, -1] : [0, -1, 0], cutParams);
  }
}

type Cut = 'intrasulcular' | 'crest' | 'release';
function setup(cuts: Cut[]): { vol: VoxelVolume; flap: FlapState; before: Uint8Array } {
  const vol = makeVolume();
  const flap = new FlapState(vol, ref, params);
  for (const c of cuts) cutAlong(vol, flap, ref[c]);
  return { vol, flap, before: vol.density.slice() };
}

const range = (from: number, to: number, step = 0.5): number[] => {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-9; v += step) out.push(v);
  return out;
};

/** Tips over the buccal flap at x: mid-thickness of the ridge top, then down the buccal wall. */
const topTips = (x: number): Vec3[] => range(9, 11.5).map((z) => [x, 5.75, z] as Vec3);
const wallTips = (x: number): Vec3[] =>
  range(2, 5.5)
    .reverse()
    .map((y) => [x, y, 11.25] as Vec3);
const buccalGrid = (xs: number[]): Vec3[] => xs.flatMap((x) => [...topTips(x), ...wallTips(x)]);
/**
 * Tips reachMm lingual of the crest line, at every voxel along x and across the gingiva,
 * so that the ball reaches exactly stripMm lingual and never beyond.
 */
const stripTips = (x0: number, x1: number): Vec3[] =>
  range(x0, x1, H).flatMap((x) =>
    range(BONE_TOP, GUM_TOP - H, H).map((y) => [x, y, ZC - params.reachMm] as Vec3),
  );

function sweep(vol: VoxelVolume, flap: FlapState, tips: Vec3[]) {
  let lifted = 0;
  let torn = 0;
  let tornAt: Vec3 | null = null;
  for (const tip of tips) {
    const r = flap.elevate(vol, tip);
    lifted += r.lifted;
    torn += r.torn;
    tornAt ??= r.tornAt;
  }
  return { lifted, torn, tornAt };
}

const lingualDist = (p: Vec3) => crestZAt(ref, p[0]) - p[2];

describe('FlapState.elevate', () => {
  it('with the three reference cuts, elevating along the flap lifts it without a tear', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'crest', 'release']);
    const first = flap.elevate(vol, topTips(8)[0]!);
    expect(first.lifted).toBeGreaterThan(0);
    expect(first.changed).not.toBeNull();
    const r = sweep(vol, flap, buccalGrid(range(1, 11.5)));
    expect(first.torn + r.torn).toBe(0);
    expect(flap.reflected).toBe(true);
    let checked = 0;
    for (let k = 0; k < NZ; k++)
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const idx = vol.index(i, j, k);
          const [x, y, z] = vol.voxelToWorld(i, j, k);
          if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
          if (y < ref.hingeY || x < ref.mesialX || x > RELEASE_X - 0.5) continue;
          if (lingualDist([x, y, z]) > 0) continue;
          expect(flap.isLifted(idx)).toBe(true);
          // Reflected: the buccal flap is out of the volume.
          expect(vol.density[idx]).toBe(0);
          checked++;
        }
    expect(checked).toBeGreaterThan(1000);
    // Nothing lingual of the crest was touched, nor mesial of the 37's mesial contact.
    for (let idx = 0; idx < before.length; idx++) {
      if (!flap.isLifted(idx)) continue;
      const [i, j, k] = [idx % NX, Math.floor(idx / NX) % NY, Math.floor(idx / (NX * NY))];
      const p = vol.voxelToWorld(i, j, k);
      expect(lingualDist(p)).toBeLessThanOrEqual(0);
      expect(p[0]).toBeGreaterThanOrEqual(ref.mesialX);
      expect(p[1]).toBeGreaterThanOrEqual(ref.hingeY);
    }
  });

  it('without the crest cut, elevation reaching the lingual side tears (FLAP_TEAR case)', () => {
    const { vol, flap } = setup(['intrasulcular', 'release']);
    expect(sweep(vol, flap, buccalGrid(range(1, 11.5))).torn).toBe(0);
    const across = range(7.75, 11.5).flatMap((x) => range(4, 9).map((z) => [x, 5.75, z] as Vec3));
    const r = sweep(vol, flap, across.reverse());
    expect(r.torn).toBeGreaterThan(0);
    expect(r.tornAt).not.toBeNull();
    expect(lingualDist(r.tornAt!)).toBeGreaterThan(0);
  });

  it('without the release, elevating beyond distalLimitMm tears', () => {
    const { vol, flap } = setup(['intrasulcular', 'crest']);
    expect(sweep(vol, flap, buccalGrid(range(1, 11.5))).torn).toBe(0);
    const r = sweep(vol, flap, buccalGrid(range(12, 17)));
    expect(r.torn).toBeGreaterThan(0);
    expect(r.tornAt![0]).toBeGreaterThan(ref.crest[0]![0] + params.distalLimitMm);
  });

  it("without the intrasulcular cut, lifting at the 37's collar tears", () => {
    const { vol, flap } = setup(['crest', 'release']);
    // Away from the 37: no tear.
    expect(sweep(vol, flap, buccalGrid(range(8, 11.5).reverse())).torn).toBe(0);
    const r = sweep(vol, flap, buccalGrid(range(1, 7.5).reverse()));
    expect(r.torn).toBeGreaterThan(0);
    const [i, j, k] = vol.worldToVoxel(r.tornAt!);
    const touches37 = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ].some(([di, dj, dk]) => vol.labelAt(i + di!, j + dj!, k + dk!) === Label.Tooth37);
    expect(touches37).toBe(true);
  });

  it('the lingual strip lifts up to stripMm without a tear, and tears beyond', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'crest', 'release']);
    // Tips lingual of the crest, far enough from the 37 and never reaching beyond stripMm.
    const r = sweep(vol, flap, stripTips(7.75, 12));
    expect(r.lifted).toBeGreaterThan(0);
    expect(r.torn).toBe(0);
    let checked = 0;
    for (let k = 0; k < NZ; k++)
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const idx = vol.index(i, j, k);
          const p = vol.voxelToWorld(i, j, k);
          if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
          if (p[0] < 8 || p[0] > 11.5 || p[1] < BONE_TOP) continue;
          const d = lingualDist(p);
          if (d <= 0 || d > params.stripMm) continue;
          expect(flap.isLifted(idx)).toBe(true);
          expect(vol.density[idx]).toBe(0);
          checked++;
        }
    expect(checked).toBeGreaterThan(300);
    // The strip stays removed when the buccal flap is put back.
    flap.setReflected(vol, false);
    const [si, sj, sk] = vol.worldToVoxel([10, 5.75, 6]);
    expect(vol.density[vol.index(si, sj, sk)]).toBe(0);
    // Further lingual: tear.
    const beyond = sweep(vol, flap, [[10, 5.75, ZC - params.stripMm]]);
    expect(beyond.torn).toBeGreaterThan(0);
    expect(lingualDist(beyond.tornAt!)).toBeGreaterThan(params.stripMm);
  });

  it('nothing lifts from untouched gingiva without a cut: no seed', () => {
    const { vol, flap, before } = setup([]);
    const r = sweep(vol, flap, [...buccalGrid(range(1, 17)), ...stripTips(7.75, 12)]);
    expect(r.lifted).toBe(0);
    expect(r.torn).toBe(0);
    expect(vol.density).toEqual(before);
    expect(flap.openFraction()).toBe(0);
  });
});

describe('FlapState.setReflected', () => {
  it('setReflected(false) after bone under the flap was drilled restores only flap voxels', () => {
    const vol = makeVolume();
    const original = vol.density.slice();
    const flap = new FlapState(vol, ref, params);
    for (const c of ['intrasulcular', 'crest', 'release'] as const) cutAlong(vol, flap, ref[c]);
    sweep(vol, flap, buccalGrid(range(1, 11.5)));
    expect(flap.reflected).toBe(true);
    // Drill some bone under the flap.
    const drilled: number[] = [];
    for (const x of range(8, 10, H))
      for (const y of range(4, 4.75, H))
        for (const z of range(9, 10, H)) {
          const [i, j, k] = vol.worldToVoxel([x, y, z]);
          const idx = vol.index(i, j, k);
          expect(vol.labels[idx]).toBe(Label.Cortical);
          vol.density[idx] = 0;
          drilled.push(idx);
        }
    const changed = flap.setReflected(vol, false);
    expect(changed).not.toBeNull();
    expect(flap.reflected).toBe(false);
    for (const idx of drilled) {
      expect(vol.labels[idx]).toBe(Label.Cortical);
      expect(vol.density[idx]).toBe(0);
    }
    const drilledSet = new Set(drilled);
    let lifted = 0;
    for (let idx = 0; idx < original.length; idx++) {
      if (flap.isLifted(idx)) {
        lifted++;
        expect(vol.density[idx]).toBe(original[idx]);
      } else if (!flap.cut[idx] && !drilledSet.has(idx)) {
        expect(vol.density[idx]).toBe(original[idx]);
      }
    }
    expect(lifted).toBeGreaterThan(1000);
    // Elevating again reflects the whole flap.
    flap.elevate(vol, [6, 5.75, 11]);
    expect(flap.reflected).toBe(true);
    for (let idx = 0; idx < original.length; idx++)
      if (flap.isLifted(idx)) expect(vol.density[idx]).toBe(0);
    // A flap voxel cut while the flap was back in place is not restored the next time.
    flap.setReflected(vol, false);
    const p: Vec3 = [9, 5.75, 11];
    const [i, j, k] = vol.worldToVoxel(p);
    const idx = vol.index(i, j, k);
    expect(flap.isLifted(idx)).toBe(true);
    incise(vol, flap.cut, p, p, [0, -1, 0], { halfWidthMm: 0.2, depthMm: 0.1 });
    expect(vol.density[idx]).toBe(0);
    flap.setReflected(vol, true);
    flap.setReflected(vol, false);
    expect(vol.density[idx]).toBe(0);
  });

  it('openFraction grows from 0 to 1 as elevation goes down to the hinge', () => {
    const { vol, flap } = setup(['intrasulcular', 'crest', 'release']);
    expect(flap.openFraction()).toBe(0);
    sweep(
      vol,
      flap,
      range(1, 11.5).flatMap((x) => topTips(x)),
    );
    const afterTop = flap.openFraction();
    expect(afterTop).toBeGreaterThan(0);
    expect(afterTop).toBeLessThan(1);
    let last = afterTop;
    for (const y of range(2, 5.5).reverse()) {
      sweep(
        vol,
        flap,
        range(1, 11.5).map((x) => [x, y, 11.25] as Vec3),
      );
      const f = flap.openFraction();
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
    expect(last).toBeCloseTo(1, 6);
  });
});

describe('FlapState.pieces', () => {
  it('gives the buccal flap and the strip as pieces with their hinges', () => {
    const { vol, flap } = setup(['intrasulcular', 'crest', 'release']);
    expect(flap.pieces(vol)).toEqual({ buccal: null, strip: null });
    sweep(vol, flap, buccalGrid(range(1, 11.5)));
    let buccalCount = 0;
    for (let idx = 0; idx < vol.density.length; idx++) if (flap.isLifted(idx)) buccalCount++;
    const { buccal, strip } = flap.pieces(vol);
    expect(strip).toBeNull();
    expect(buccal).not.toBeNull();
    const part = buccal!.part;
    expect(part.voxels).toBe(buccalCount);
    expect(part.offset).toEqual([0, 0, 0]);
    expect(part.labels.length).toBe(part.dims[0] * part.dims[1] * part.dims[2]);
    let inPart = 0;
    for (let n = 0; n < part.labels.length; n++)
      if (part.labels[n] === Label.SoftTissue) {
        inPart++;
        expect(part.density[n]).toBe(255);
      }
    expect(inPart).toBe(buccalCount);
    expect(buccal!.hinge.point[1]).toBeCloseTo(ref.hingeY);
    expect(buccal!.hinge.point[2]).toBeCloseTo(11.75);
    expect(buccal!.hinge.dir[0]).toBeCloseTo(1);

    sweep(vol, flap, stripTips(7.75, 12));
    const s = flap.pieces(vol).strip;
    expect(s).not.toBeNull();
    expect(s!.hinge.point[2]).toBeCloseTo(ZC - params.stripMm);
    expect(s!.hinge.point[1]).toBeCloseTo(GUM_TOP, 0);
    // Pointing mesially: a positive turn folds the strip lingually.
    expect(s!.hinge.dir[0]).toBeCloseTo(-1);

    // Back in place: the buccal flap is in the volume again, not a piece.
    flap.setReflected(vol, false);
    expect(flap.pieces(vol).buccal).toBeNull();
    expect(flap.pieces(vol).strip).not.toBeNull();
  });
});
