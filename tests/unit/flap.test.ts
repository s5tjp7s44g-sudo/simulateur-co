import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { FlapLandmarks, Vec3 } from '../../src/anatomy/caseFormat';
import { crestZAt } from '../../src/sim/incision';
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
/** The app's reach is the Molt's half width, 4 mm; 1.5 mm checks a finer elevator. */
const paramsAt = (reachMm: number): FlapParams => ({ reachMm, stripMm: 3, envelopeTolMm: 0.5 });
const params = paramsAt(1.5);
/** Envelope's distal bound: the reference release's x + envelopeTolMm. */
const DISTAL_END = RELEASE_X + params.envelopeTolMm;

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
    flap.incise(vol, a, b, wall ? [0, 0, -1] : [0, -1, 0], cutParams);
  }
}

type Cut = 'intrasulcular' | 'crest' | 'release' | 'shortRelease';
/** The release cut only down to y = 4.5, well short of the reference release's end (y = 1.5). */
const shortRelease = ref.release.filter((q) => q[1] >= 4.5);
function setup(
  cuts: Cut[],
  reach = params.reachMm,
): { vol: VoxelVolume; flap: FlapState; before: Uint8Array; cutBefore: Uint8Array } {
  const vol = makeVolume();
  const flap = new FlapState(vol, ref, paramsAt(reach));
  for (const c of cuts) cutAlong(vol, flap, c === 'shortRelease' ? shortRelease : ref[c]);
  return { vol, flap, before: vol.density.slice(), cutBefore: flap.cut.slice() };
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
 * Tips reach mm lingual of the crest line, at every voxel along x and across the gingiva,
 * so that the ball reaches exactly stripMm lingual (for reach ≤ stripMm) and never beyond.
 */
const stripTips = (x0: number, x1: number, reach = params.reachMm): Vec3[] =>
  range(x0, x1, H).flatMap((x) =>
    range(BONE_TOP, GUM_TOP - H, H).map((y) => [x, y, ZC - reach] as Vec3),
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
/** The 37's buccal collar, and the buccal flap swept with the tip kept 1 mm off it. */
const collar: Vec3 = [3, 5.75, T37.z1];
const offCollarGrid: Vec3[] = range(1, 11.5)
  .reverse()
  .flatMap((x) => [...range(10.5, 11.5).map((z) => [x, 5.75, z] as Vec3), ...wallTips(x)]);
const centre = (vol: VoxelVolume, idx: number): Vec3 =>
  vol.voxelToWorld(idx % NX, Math.floor(idx / NX) % NY, Math.floor(idx / (NX * NY)));
/** Centres of the lifted voxels. */
const liftedAt = (vol: VoxelVolume, flap: FlapState): Vec3[] => {
  const out: Vec3[] = [];
  for (let idx = 0; idx < vol.density.length; idx++)
    if (flap.isLifted(idx)) out.push(centre(vol, idx));
  return out;
};
/** Lowest y of the lifted voxels lingual of the crest (the strip), and their least z there. */
const stripFold = (vol: VoxelVolume, flap: FlapState): { y: number; z: number } => {
  const strip = liftedAt(vol, flap).filter((p) => p[2] < ZC);
  const y = Math.min(...strip.map((p) => p[1]));
  const z = Math.min(...strip.filter((p) => p[1] <= y + 1).map((p) => p[2]));
  return { y, z };
};
/** Centres of the voxels torn since the cuts (marked in `cut` by elevate). */
const tornAt = (vol: VoxelVolume, flap: FlapState, cutBefore: Uint8Array): Vec3[] => {
  const out: Vec3[] = [];
  for (let idx = 0; idx < vol.density.length; idx++)
    if (flap.cut[idx] && !cutBefore[idx]) out.push(centre(vol, idx));
  return out;
};
const touches37 = (vol: VoxelVolume, p: Vec3): boolean => {
  const [i, j, k] = vol.worldToVoxel(p);
  return [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ].some(([di, dj, dk]) => vol.labelAt(i + di!, j + dj!, k + dk!) === Label.Tooth37);
};

describe.each([1.5, 4])('FlapState at reach %s mm', (reach) => {
  it('with the three reference cuts, elevating along the flap lifts it without a tear', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'crest', 'release'], reach);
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
    // Nothing lingual of the crest, distal of the release, mesial of the 37 or below the hinge.
    for (const p of liftedAt(vol, flap)) {
      expect(lingualDist(p)).toBeLessThanOrEqual(0);
      expect(p[0]).toBeLessThan(RELEASE_X);
      expect(p[0]).toBeGreaterThanOrEqual(ref.mesialX);
      expect(p[1]).toBeGreaterThanOrEqual(ref.hingeY);
    }
  });

  it('without the crest cut, elevation reaching the lingual side tears (FLAP_TEAR case)', () => {
    const { vol, flap, cutBefore } = setup(['intrasulcular', 'release'], reach);
    // Buccal elevation, the tip kept buccal: no tear.
    expect(sweep(vol, flap, buccalGrid(range(1, 11.5))).torn).toBe(0);
    // The tip goes over the ridge onto the lingual side, beyond stripMm.
    const across = range(7.75, 11.5).flatMap((x) => range(4, 9).map((z) => [x, 5.75, z] as Vec3));
    const r = sweep(vol, flap, across.reverse());
    expect(r.torn).toBeGreaterThan(0);
    expect(lingualDist(r.tornAt!)).toBeGreaterThan(params.stripMm);
    expect(tornAt(vol, flap, cutBefore).some((p) => lingualDist(p) > 0)).toBe(true);
  });

  it("without the release, elevating beyond the reference flap's distal end tears", () => {
    const { vol, flap } = setup(['intrasulcular', 'crest'], reach);
    expect(sweep(vol, flap, buccalGrid(range(1, DISTAL_END - reach - 0.25))).torn).toBe(0);
    const r = sweep(vol, flap, buccalGrid(range(1, DISTAL_END + 2)));
    expect(r.torn).toBeGreaterThan(0);
    expect(r.tornAt![0]).toBeGreaterThan(DISTAL_END);
  });

  it('with a release cut too short, the tissue beyond the reference flap stays until the tip is pushed there, then tears', () => {
    const { vol, flap, before, cutBefore } = setup(
      ['intrasulcular', 'crest', 'shortRelease'],
      reach,
    );
    // Tip kept inside the reference flap: no tear, the tissue beyond stays in place.
    expect(sweep(vol, flap, buccalGrid(range(1, 11.5))).torn).toBe(0);
    let beyond = 0;
    for (let idx = 0; idx < before.length; idx++) {
      if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
      if (centre(vol, idx)[0] <= DISTAL_END) continue;
      expect(flap.isLifted(idx)).toBe(false);
      expect(vol.density[idx]).toBe(before[idx]);
      beyond++;
    }
    expect(beyond).toBeGreaterThan(1000);
    // Tip pushed beyond the reference flap's distal extent: tear.
    const r = sweep(vol, flap, wallTips(DISTAL_END + 1));
    expect(r.torn).toBeGreaterThan(0);
    expect(r.tornAt![0]).toBeGreaterThan(DISTAL_END);
    for (const p of tornAt(vol, flap, cutBefore)) expect(p[0]).toBeGreaterThan(DISTAL_END);
  });

  it("without the intrasulcular cut, pressing at the 37's collar tears", () => {
    const { vol, flap } = setup(['crest', 'release'], reach);
    // The buccal flap, the tip kept off the collar: no tear, the attached gingiva stays.
    expect(sweep(vol, flap, offCollarGrid).torn).toBe(0);
    const [ci, cj, ck] = vol.worldToVoxel(collar);
    expect(vol.density[vol.index(ci, cj, ck)]).toBe(255);
    const r = flap.elevate(vol, collar);
    expect(r.torn).toBeGreaterThan(0);
    expect(touches37(vol, r.tornAt!)).toBe(true);
  });

  it("with the intrasulcular cut, pressing at the 37's collar tears nothing", () => {
    const { vol, flap } = setup(['intrasulcular', 'crest', 'release'], reach);
    expect(sweep(vol, flap, offCollarGrid).torn).toBe(0);
    expect(flap.elevate(vol, collar).torn).toBe(0);
  });

  it('the intrasulcular cut made after presses near the collar still frees it', () => {
    // severedAt remembers "not cut here" only until the cut mask changes.
    const { vol, flap } = setup(['crest', 'release'], reach);
    expect(sweep(vol, flap, offCollarGrid).torn).toBe(0);
    cutAlong(vol, flap, ref.intrasulcular);
    expect(flap.elevate(vol, collar).torn).toBe(0);
  });

  it('nothing lifts from untouched gingiva without a cut: no seed', () => {
    const { vol, flap, before } = setup([], reach);
    const r = sweep(vol, flap, [...buccalGrid(range(1, 17)), ...stripTips(7.75, 12, reach)]);
    expect(r.lifted).toBe(0);
    expect(r.torn).toBe(0);
    expect(vol.density).toEqual(before);
    expect(flap.openFraction()).toBe(0);
  });

  it('setReflected(false) after bone under the flap was drilled restores only flap voxels', () => {
    const vol = makeVolume();
    const original = vol.density.slice();
    const flap = new FlapState(vol, ref, paramsAt(reach));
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
    flap.incise(vol, p, p, [0, -1, 0], { halfWidthMm: 0.2, depthMm: 0.1 });
    expect(vol.density[idx]).toBe(0);
    flap.setReflected(vol, true);
    flap.setReflected(vol, false);
    expect(vol.density[idx]).toBe(0);
  });
});

describe('FlapState: single presses at reach 4 mm', () => {
  it('one buccal press 2 mm buccal of the crest cut lifts no lingual voxel and tears nothing', () => {
    const { vol, flap } = setup(['intrasulcular', 'crest', 'release'], 4);
    const tip: Vec3 = [9, 5.75, ZC + 2];
    const r = flap.elevate(vol, tip);
    expect(r.lifted).toBeGreaterThan(0);
    expect(r.torn).toBe(0);
    // Pressing again where the flap is already lifted stays on the buccal side too.
    const again = flap.elevate(vol, tip);
    expect(again.torn).toBe(0);
    const lifted = liftedAt(vol, flap);
    expect(lifted.length).toBeGreaterThan(0);
    for (const p of lifted) {
      expect(lingualDist(p)).toBeLessThanOrEqual(0);
      expect(p[0]).toBeLessThan(RELEASE_X);
    }
  });

  it('without the crest cut, a buccal press whose tip stays buccal tears nothing and leaves the lingual tissue beyond stripMm', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'release'], 4);
    const tip: Vec3 = [9, 5.75, ZC + 0.5];
    const r = flap.elevate(vol, tip);
    expect(r.lifted).toBeGreaterThan(0);
    expect(r.torn).toBe(0);
    let reachedBeyond = 0;
    for (let idx = 0; idx < before.length; idx++) {
      if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
      const p = centre(vol, idx);
      if (Math.hypot(p[0] - tip[0], p[1] - tip[1], p[2] - tip[2]) > 4) continue;
      if (lingualDist(p) <= params.stripMm) continue;
      expect(flap.isLifted(idx)).toBe(false);
      expect(vol.density[idx]).toBe(before[idx]);
      reachedBeyond++;
    }
    expect(reachedBeyond).toBeGreaterThan(50);
  });

  it('a press lingual of the crest cut lifts the strip up to stripMm without a tear, not the buccal flap; pushed beyond stripMm it tears', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'crest', 'release'], 4);
    const r = flap.elevate(vol, [9, 5.75, ZC - 1]);
    expect(r.lifted).toBeGreaterThan(0);
    expect(r.torn).toBe(0);
    for (const p of liftedAt(vol, flap)) {
      expect(lingualDist(p)).toBeLessThanOrEqual(params.stripMm);
      // Nothing of the buccal flap; only gingiva joined to the strip round the crest's end.
      if (lingualDist(p) <= 0) expect(p[0]).toBeGreaterThan(RELEASE_X);
    }
    let checked = 0;
    let leftBeyond = 0;
    for (let k = 0; k < NZ; k++)
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const idx = vol.index(i, j, k);
          const p = vol.voxelToWorld(i, j, k);
          if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
          if (p[0] < 8 || p[0] > 10 || p[1] < BONE_TOP) continue;
          const d = lingualDist(p);
          if (d > params.stripMm) {
            expect(vol.density[idx]).toBe(before[idx]);
            leftBeyond++;
          } else if (d > 0) {
            expect(flap.isLifted(idx)).toBe(true);
            checked++;
          }
        }
    expect(checked).toBeGreaterThan(100);
    expect(leftBeyond).toBeGreaterThan(50);
    const beyond = flap.elevate(vol, [9, 5.75, ZC - params.stripMm - 0.5]);
    expect(beyond.torn).toBeGreaterThan(0);
    expect(lingualDist(beyond.tornAt!)).toBeGreaterThan(params.stripMm);
  });
});

describe('FlapState strip and drawing (reach 1.5 mm)', () => {
  it('the lingual strip lifts up to stripMm without a tear, and tears beyond', () => {
    const { vol, flap, before } = setup(['intrasulcular', 'crest', 'release']);
    // Tips lingual of the crest, away from the 37 and the distal end, never beyond stripMm.
    const r = sweep(vol, flap, stripTips(7.75, DISTAL_END - params.reachMm));
    expect(r.lifted).toBeGreaterThan(0);
    expect(r.torn).toBe(0);
    let checked = 0;
    for (let k = 0; k < NZ; k++)
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const idx = vol.index(i, j, k);
          const p = vol.voxelToWorld(i, j, k);
          if (vol.labels[idx] !== Label.SoftTissue || before[idx]! <= 127.5) continue;
          if (p[0] < 8 || p[0] > DISTAL_END - params.reachMm || p[1] < BONE_TOP) continue;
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
    // Tip pushed further lingual than stripMm: tear.
    const beyond = sweep(vol, flap, [[10, 5.75, ZC - params.stripMm - 0.5]]);
    expect(beyond.torn).toBeGreaterThan(0);
    expect(lingualDist(beyond.tornAt!)).toBeGreaterThan(params.stripMm);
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

  it('gives the buccal flap and the strip as pieces with their hinges', () => {
    const { vol, flap } = setup(['intrasulcular', 'crest', 'release']);
    expect(flap.pieces(vol)).toEqual({ buccal: null, strip: null });
    sweep(vol, flap, buccalGrid(range(1, 11.5)));
    const buccalCount = liftedAt(vol, flap).length;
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

    sweep(vol, flap, stripTips(7.75, DISTAL_END - params.reachMm));
    const s = flap.pieces(vol).strip;
    expect(s).not.toBeNull();
    // At the strip's fold: its lowest row, its most lingual voxels there.
    const fold = stripFold(vol, flap);
    expect(s!.hinge.point[1]).toBeCloseTo(fold.y);
    // (a line fitted through each column's most lingual voxel: within half a mm of the least z)
    expect(s!.hinge.point[2]).toBeGreaterThanOrEqual(fold.z - 1e-6);
    expect(s!.hinge.point[2]).toBeLessThanOrEqual(fold.z + 0.5);
    // Pointing mesially: a positive turn folds the strip lingually.
    expect(s!.hinge.dir[0]).toBeCloseTo(-1);

    // Back in place: the buccal flap is in the volume again, not a piece.
    flap.setReflected(vol, false);
    expect(flap.pieces(vol).buccal).toBeNull();
    expect(flap.pieces(vol).strip).not.toBeNull();
  });
});

describe('FlapState hinges with a crest that turns lingually behind the 37', () => {
  // The crest leaves the 37's distal at its buccal face and turns lingually over 1 mm, then runs
  // distally; the vestibule's fold (the buccal wall) stays straight along x.
  const turning: FlapLandmarks = {
    ...ref,
    intrasulcular: line([T37.x0, GUM_TOP, T37.z1], [T37.x1, GUM_TOP, T37.z1]),
    crest: [
      ...line([T37.x1, GUM_TOP, T37.z1], [T37.x1 + 1, GUM_TOP, ZC], 0.25),
      ...line([T37.x1 + 1, GUM_TOP, ZC], [RELEASE_X, GUM_TOP, ZC]).slice(1),
    ],
  };
  it('hinges the buccal flap along the vestibule fold and the strip along its own fold', () => {
    const vol = makeVolume();
    const flap = new FlapState(vol, turning, paramsAt(1.5));
    for (const c of ['intrasulcular', 'crest', 'release'] as const) cutAlong(vol, flap, turning[c]);
    sweep(vol, flap, buccalGrid(range(1, 11.5)));
    sweep(vol, flap, stripTips(7.75, DISTAL_END - 1.5));
    const { buccal, strip } = flap.pieces(vol);
    expect(buccal).not.toBeNull();
    expect(strip).not.toBeNull();
    // Buccal: along x (the fold), at the fold's z; a positive turn about it folds the top (+y)
    // toward the vestibule (+z).
    expect(buccal!.hinge.dir[0]).toBeCloseTo(1, 2);
    expect(buccal!.hinge.dir[2]).toBeCloseTo(0, 2);
    expect(buccal!.hinge.point[2]).toBeCloseTo(11.75, 1);
    // Strip: along its own fold (its most lingual voxels in its lowest rows, straight along x
    // here, not the crest's turn), pointing mesially so that a positive turn folds it lingually.
    expect(strip!.hinge.dir[0]).toBeCloseTo(-1, 2);
    expect(strip!.hinge.dir[2]).toBeCloseTo(0, 2);
    const fold = stripFold(vol, flap);
    expect(strip!.hinge.point[2]).toBeGreaterThanOrEqual(fold.z - 1e-6);
    expect(strip!.hinge.point[2]).toBeLessThanOrEqual(fold.z + 0.5);
  });
});
