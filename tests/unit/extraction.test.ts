import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { toothBox } from '../../src/sim/fragments';
import { luxate, type LuxatedPart } from '../../src/sim/luxation';
import {
  yieldBoneFor,
  boneInPath,
  exitPath,
  partArc,
  partNear,
  pullAcrossHandle,
  toothNear,
} from '../../src/sim/extraction';

const H = 0.25;
const N = 80; // 20 mm cube

/**
 * Bone block (y < 12) holding a 38 block (x in [6, 14], y in [4, 12], z in [6, 14]), with a
 * drilled trench along its mesial face (x in [5, 6], from y = 8). `undercut`: the bone overhangs
 * the distal half of the tooth (x > 11, y in [10, 12]), and the tooth fills under it.
 */
function socket(undercut = false): VoxelVolume {
  const labels = new Uint8Array(N * N * N);
  const density = new Uint8Array(N * N * N);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const inBlock = x >= 6 && x < 14 && y >= 4 && y < 12 && z >= 6 && z < 14;
        const overhang = undercut && x >= 11 && y >= 10;
        const tooth = inBlock && !overhang;
        const trench = x >= 5 && x < 6 && y >= 8 && z >= 6 && z < 14;
        const idx = i + N * (j + N * k);
        if (tooth) {
          labels[idx] = Label.Dentin38;
          density[idx] = 255;
        } else if (y < 12 && !trench) {
          labels[idx] = Label.Cancellous;
          density[idx] = 255;
        }
      }
  return new VoxelVolume({ dims: [N, N, N], spacingMm: H, originMm: [0, 0, 0], labels, density });
}

const down: Vec3 = [0, -1, 0];
const up: Vec3 = [0, 1, 0];
const luxParams = {
  reachMm: 2,
  displacementMm: 1,
  minPartVoxels: 64,
  bladeThicknessMm: 0.5,
  sideGapMm: 0.75,
};
const exitParams = { sweepMm: 10, blockFraction: 0.01, minBlockVoxels: 8 };

function luxated(vol: VoxelVolume): LuxatedPart {
  const r = luxate(vol, toothBox(vol), [5.5, 9, 10], down, [0, 0, 1], luxParams);
  if (r.status !== 'luxated') throw new Error(r.status);
  return r.parts[0] as LuxatedPart;
}

describe('extraction with forceps: exit path of a luxated part', () => {
  it('comes out along the axis of its socket', () => {
    const vol = socket();
    expect(exitPath(vol, luxated(vol), up, [], exitParams)).toEqual({ status: 'free' });
  });

  it('is blocked by bone when pulled sideways', () => {
    const vol = socket();
    const r = exitPath(vol, luxated(vol), [1, 0, 0], [], exitParams);
    expect(r).toMatchObject({ status: 'blocked', by: 'bone' });
  });

  it('is blocked by an undercut of bone when pulled straight out', () => {
    const vol = socket(true);
    const r = exitPath(vol, luxated(vol), up, [], exitParams);
    expect(r.status).toBe('blocked');
    if (r.status === 'blocked') {
      expect(r.by).toBe('bone');
      expect(r.atMm).toBeLessThan(1);
    }
  });

  it('comes out when the little bone in its way yields to the luxation (Binya, question 68)', () => {
    const vol = socket(true);
    const part = luxated(vol);
    const mm3 = boneInPath(vol, part, up, exitParams).bone.length * H ** 3;
    expect(exitPath(vol, part, up, [], { ...exitParams, yieldBoneMm3: mm3 + 0.01 })).toEqual({
      status: 'free',
    });
    // More bone than yields: still held by it.
    const r = exitPath(vol, part, up, [], { ...exitParams, yieldBoneMm3: mm3 / 2 });
    expect(r).toMatchObject({ status: 'blocked', by: 'bone' });
  });

  it('is blocked by another luxated part in the way', () => {
    const vol = socket();
    const part = luxated(vol);
    // The same part, standing 3 mm above the seat: in the way of the pull.
    const other = { part, offset: [0, 3, 0] as Vec3 };
    const r = exitPath(vol, part, up, [other], exitParams);
    expect(r).toMatchObject({ status: 'blocked', by: 'tooth38' });
  });

  it('finds the part between the beaks, and the parts not yet luxated', () => {
    const vol = socket();
    expect(toothNear(vol, [10, 12.2, 10], 1)).toBe(true);
    const part = luxated(vol);
    expect(toothNear(vol, [10, 12.2, 10], 1)).toBe(false);
    const parts = [{ part, offset: part.offset }];
    expect(partNear(parts, [10, 12.5, 10], down, 0, 1.5)).toBe(0);
    expect(partNear(parts, [10, 17, 10], down, 0, 1.5)).toBe(-1);
    // Tip beyond the part (it went through the empty seat): the beaks still hold it.
    expect(partNear(parts, [10, 2, 10], down, 10, 1.5)).toBe(0);
    expect(partNear(parts, [17, 2, 10], down, 10, 1.5)).toBe(-1);
  });
});

/**
 * A curved root in its ligament (0.25 mm) and bone: centreline x = 10 + 2 (s / 12)^2, y = 15.5 - s (s from 0 to 12, from the
 * cervical end down to the apex), radius 1.2 mm; the tooth axis is +Y, its cervical plane y = 15.5.
 * Returns the volume (root removed: luxated) and the root as a part.
 */
function curvedRoot(): { vol: VoxelVolume; part: LuxatedPart } {
  const n = 96; // 24 mm
  const labels = new Uint8Array(n * n * n);
  const density = new Uint8Array(n * n * n);
  const pd = new Uint8Array(n * n * n);
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = i * H;
        const y = j * H;
        const z = k * H;
        const idx = i + n * (j + n * k);
        const s = 15.5 - y;
        const r = Math.hypot(x - (10 + 2 * (s / 12) ** 2), z - 12);
        const inRoot = s >= 0 && s <= 12;
        if (inRoot && r < 1.2) pd[idx] = 255;
        else if (y < 15.5) {
          // Ligament (one voxel) around the root, then bone.
          labels[idx] = inRoot && r < 1.45 ? Label.Pdl38 : Label.Cancellous;
          density[idx] = 255;
        }
      }
  const vol = new VoxelVolume({
    dims: [n, n, n],
    spacingMm: H,
    originMm: [0, 0, 0],
    labels,
    density,
  });
  const part: LuxatedPart = {
    dims: [n, n, n],
    origin: [0, 0, 0],
    spacing: H,
    labels: new Uint8Array(n * n * n).fill(Label.Dentin38),
    density: pd,
    voxels: pd.reduce((a, v) => a + (v ? 1 : 0), 0),
    offset: [0, 0, 0],
  };
  return { vol, part };
}

describe('extraction of a curved root (Binya, question 51: it follows its curve)', () => {
  const cej: Vec3 = [10, 15.5, 12];
  it('finds the curve of the root: radius, way out along the root', () => {
    const { part } = curvedRoot();
    const arc = partArc(part, cej, up);
    expect(arc).not.toBeNull();
    if (!arc) return;
    // Parabola x = 2 (s / 12)^2: curvature 4 / 144 per mm (radius 36 mm).
    expect(1 / arc.k).toBeGreaterThan(27);
    expect(1 / arc.k).toBeLessThan(45);
    expect(arc.exit[1]).toBeGreaterThan(0.99);
  });

  it('is held by its curve when pulled straight, comes out turning along it', () => {
    const { vol, part } = curvedRoot();
    const arc = partArc(part, cej, up);
    expect(exitPath(vol, part, up, [], exitParams).status).toBe('blocked');
    expect(exitPath(vol, part, arc?.exit ?? up, [], { ...exitParams, arc })).toEqual({
      status: 'free',
    });
  });

  it('a crown cut obliquely (a thin edge below the cervical plane) slides straight', () => {
    // A 6 mm crown above the cervical plane, with a 5 mm edge below it on one side, as an
    // oblique section leaves: the edge is not a root to follow.
    const n = 96;
    const pd = new Uint8Array(n * n * n);
    for (let k = 0; k < n; k++)
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const x = i * H;
          const y = j * H;
          const z = k * H;
          const s = 15.5 - y;
          const inCrown = s < 0 && s > -6 && Math.hypot(x - 10, z - 12) < 4;
          const inEdge = s >= 0 && s < 5 && x > 13 && x < 13.75 + s * 0.1 && Math.abs(z - 12) < 2;
          if (inCrown || inEdge) pd[i + n * (j + n * k)] = 255;
        }
    const part: LuxatedPart = {
      dims: [n, n, n],
      origin: [0, 0, 0],
      spacing: H,
      labels: new Uint8Array(pd.length).fill(Label.Dentin38),
      density: pd,
      voxels: pd.reduce((a, v) => a + (v ? 1 : 0), 0),
      offset: [0, 0, 0],
    };
    expect(partArc(part, cej, up)).toBeNull();
  });

  it('a crown fragment (no root below the cervical plane) slides straight', () => {
    const vol = socket();
    const part = luxated(vol);
    // Cervical plane under the part: it is all "crown".
    expect(partArc(part, [10, 3, 10], up)).toBeNull();
  });
});

describe('pull of the forceps: across the handle (Binya, 8/12/2026)', () => {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  it('keeps the part of the drag across the handle', () => {
    const d = pullAcrossHandle([0, 0, 1], [1, 0, 1], [0, 1, 0]);
    expect(d[0]).toBeCloseTo(1, 6);
    expect(d[1]).toBeCloseTo(0, 6);
    expect(d[2]).toBeCloseTo(0, 6);
  });

  it('is always a unit vector at right angles to the handle', () => {
    const handle: Vec3 = [0.6, -0.48, 0.64];
    for (const drag of [
      [1, 0, 0],
      [0.3, 0.9, -0.2],
      [-0.5, 0.1, 0.8],
    ] as Vec3[]) {
      const d = pullAcrossHandle(handle, drag, [0, 1, 0]);
      expect(Math.hypot(...d)).toBeCloseTo(1, 6);
      expect(dot(d, handle)).toBeCloseTo(0, 6);
    }
  });

  it('a drag along the handle pulls the way of the fallback, across the handle', () => {
    const d = pullAcrossHandle([0, 0, 1], [0, 0, 2], [0, 1, 0.5]);
    expect(d[1]).toBeCloseTo(1, 6);
    expect(d[2]).toBeCloseTo(0, 6);
  });

  it('still gives a direction across the handle when nothing else does', () => {
    const d = pullAcrossHandle([0, 0, 1], [0, 0, 1], [0, 0, -1]);
    expect(Math.hypot(...d)).toBeCloseTo(1, 6);
    expect(d[2]).toBeCloseTo(0, 6);
  });
});

describe('bone in the way of a part pulled out (the ostectomy that path needs)', () => {
  it('none along the axis of its socket', () => {
    const vol = socket();
    expect(boneInPath(vol, luxated(vol), up, exitParams).bone.length).toBe(0);
  });

  it('the overhang of an undercut, at most once per voxel', () => {
    const vol = socket(true);
    const r = boneInPath(vol, luxated(vol), up, exitParams);
    // The overhang is x in [11, 14), y in [10, 12), z in [6, 14): 3 x 2 x 8 mm, 3072 voxels.
    expect(r.bone.length).toBeGreaterThan(200);
    expect(r.bone.length).toBeLessThanOrEqual(3072);
    expect(new Set(r.bone).size).toBe(r.bone.length);
    for (const idx of r.bone) {
      const x = (idx % N) * H;
      const y = (Math.floor(idx / N) % N) * H;
      expect(x).toBeGreaterThanOrEqual(10.5);
      expect(y).toBeGreaterThanOrEqual(9.5);
    }
    expect(r.tooth37).toBe(0);
  });

  it('more bone pulled sideways, through the wall of the socket', () => {
    const vol = socket();
    expect(boneInPath(vol, luxated(vol), [1, 0, 0], exitParams).bone.length).toBeGreaterThan(500);
  });
});

describe('bone that yields to the luxation (questions 68, 71)', () => {
  const part = (labels: number[]): LuxatedPart => ({
    dims: [labels.length, 1, 1],
    origin: [0, 0, 0],
    spacing: 0.25,
    labels: Uint8Array.from(labels),
    density: new Uint8Array(labels.length).fill(255),
    voxels: labels.length,
    offset: [0, 0, 0],
  });
  const X = { yieldBoneMm3: { value: 12 }, yieldBoneRootMm3: { value: 30 } };

  it('a crown (enamel in it) yields as little bone as measured on its way out', () => {
    expect(yieldBoneFor(part([Label.Enamel38, Label.Dentin38]), X)).toBe(12);
  });

  it('a root (no enamel) dilates its socket more: more bone yields', () => {
    expect(yieldBoneFor(part([Label.Dentin38, Label.Pulp38]), X)).toBe(30);
  });

  it('enamel left out of the part (density 0) does not make it a crown', () => {
    const p = part([Label.Enamel38, Label.Dentin38]);
    p.density[0] = 0;
    expect(yieldBoneFor(p, X)).toBe(30);
  });
});
