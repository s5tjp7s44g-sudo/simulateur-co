/**
 * Reference paths of the demo (design 2026-12-07): the trough hugs the crown on its buccal side,
 * then distally up to the middle of the distal face, down to the cervical plane, without touching
 * the 37; the crown section leaves about 1 mm of tooth lingually; the roots are cut through.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import params from '../../content/case-procedural.json';
import tuning from '../../content/tuning.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { CaseInfo, Vec3 } from '../../src/anatomy/caseFormat';
import { buildWatchMask, crownOnly, WATCH_LINGUAL_TOOTH_FACE } from '../../src/sim/lingualMasks';
import { applyDrill, speedTable, type DrillParams } from '../../src/sim/drilling';
import type { BurShape } from '../../src/sim/bur';
import { components, toothBox, toothMask, tryFracture } from '../../src/sim/fragments';
import { SoftTissue, type SoftTissueParams } from '../../src/app/softTissue';
import { incisionGoesLingual, lingualOfCrest } from '../../src/sim/incision';
import { inLingualNerve } from '../../src/sim/softTissueChecks';
import {
  crownFrame,
  elevationPasses,
  incisionPasses,
  retractorPoint,
  lingualRemainderMm,
  sectionBridge,
  sectionPasses,
  sectionSlot,
  troughPasses,
  troughPoint,
  type Pass,
} from '../../src/demo/paths';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let info: CaseInfo;
let base: VoxelVolume;
let baseData: ReturnType<typeof generateProceduralCase>['volume'];
const fresh = () => {
  const g = generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 });
  return new VoxelVolume(g.volume);
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add3 = (a: Vec3, b: Vec3, k: number): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** Direction of advance of the instruments: from the open mouth towards the tooth. */
const into = norm(tuning.camera.accessAxis.value.map((v) => -v) as Vec3);
const BALL_R = 2.3 / 2;
const FISSURE: BurShape = { kind: 'fissure', radius: 0.8, length: 6 };
const centres = (passes: Pass[]) =>
  passes.flatMap((p) =>
    p.points.map((q) => sub(q.tip, q.axis.map((v) => v * BALL_R) as Vec3) as Vec3),
  );

beforeAll(() => {
  const g = generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 });
  info = g.info;
  baseData = g.volume;
  base = new VoxelVolume({
    ...g.volume,
    labels: g.volume.labels.slice(),
    density: g.volume.density.slice(),
  });
});

/** Carve the passes as a bur would sweep them (test helper: not the demo's way of cutting). */
function carve(vol: VoxelVolume, passes: Pass[], shape: BurShape): void {
  const p: DrillParams = {
    baseRate: 1e6,
    speedByLabel: speedTable({ enamel38: 1, dentin38: 1, pulp38: 1, cortical: 1, cancellous: 1 }),
    watchMargin: 0,
  };
  for (const pass of passes)
    for (let i = 0; i < pass.points.length; i++) {
      const a = pass.points[i]!;
      const b = pass.points[Math.min(i + 1, pass.points.length - 1)]!;
      const n = Math.max(1, Math.ceil(Math.hypot(...sub(b.tip, a.tip)) / 0.1));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const tip: Vec3 = [0, 1, 2].map((q) => a.tip[q]! + (b.tip[q]! - a.tip[q]!) * t) as Vec3;
        applyDrill(vol, shape, { tip, axis: a.axis }, 1, 1, p);
      }
    }
}

describe('trough', () => {
  it('stays buccal and distal, and never touches the 37', () => {
    const l = info.landmarks;
    const f = crownFrame(l);
    const passes = [
      ...troughPasses(base, l, {
        arc: 'buccal',
        ballRadiusMm: BALL_R,
        passDepthMm: 1,
        accessAxis: into,
      }),
      ...troughPasses(base, l, {
        arc: 'distal',
        ballRadiusMm: BALL_R,
        passDepthMm: 1,
        accessAxis: into,
      }),
    ];
    expect(passes.length).toBeGreaterThan(2);
    const reach = BALL_R + 0.25;
    for (const c of centres(passes)) {
      // Not lingual to the axis of the 38.
      expect(dot(sub(c, f.centre), f.buccal)).toBeGreaterThan(-0.3);
      // No voxel of the 37 within the ball (plus one voxel).
      for (let x = -reach; x <= reach; x += 0.25)
        for (let y = -reach; y <= reach; y += 0.25)
          for (let z = -reach; z <= reach; z += 0.25) {
            if (Math.hypot(x, y, z) > reach) continue;
            const [i, j, k] = base.worldToVoxel([c[0] + x, c[1] + y, c[2] + z]);
            if (base.inBounds(i, j, k)) expect(base.labelAt(i, j, k)).not.toBe(Label.Tooth37);
          }
    }
  });

  it('keeps the ball clear of the 37 along its plunge, 4 mm back along the axis', () => {
    const l = info.landmarks;
    const passes = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
    });
    const reach = BALL_R + 0.25;
    for (const c0 of centres(passes))
      for (let u = 0; u <= 4; u += 0.5) {
        const c = c0.map((v, q) => v - into[q]! * u) as Vec3;
        for (let x = -reach; x <= reach; x += 0.25)
          for (let y = -reach; y <= reach; y += 0.25)
            for (let z = -reach; z <= reach; z += 0.25) {
              if (Math.hypot(x, y, z) > reach) continue;
              const [i, j, k] = base.worldToVoxel([c[0] + x, c[1] + y, c[2] + z]);
              if (base.inBounds(i, j, k)) expect(base.labelAt(i, j, k)).not.toBe(Label.Tooth37);
            }
      }
  });

  it('leaves out the points the instrument cannot reach', () => {
    const l = info.landmarks;
    const f = crownFrame(l);
    const all = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
    });
    // Say the head of the handpiece stops the bur on the mesial half of the crown.
    const reachable = (p: { tip: Vec3 }) => dot(sub(p.tip, f.centre), f.distal) > 0;
    const some = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
      reachable,
    });
    const n = (ps: Pass[]) => ps.reduce((k, p) => k + p.points.length, 0);
    expect(n(some)).toBeGreaterThan(0);
    expect(n(some)).toBeLessThan(n(all));
    for (const p of some) for (const q of p.points) expect(reachable(q)).toBe(true);
  });

  const shankRoom = (axisAt?: (p: Vec3) => Vec3) => {
    const l = info.landmarks;
    const passes = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
      ...(axisAt ? { axisAt } : {}),
    });
    const polylines = passes.map((p) =>
      p.points.map((q) => sub(q.tip, q.axis.map((v) => v * BALL_R) as Vec3) as Vec3),
    );
    const axes = passes.map((p) => p.points.map((q) => q.axis));
    const segDist = (q: Vec3, a: Vec3, b: Vec3) => {
      const ab = sub(b, a);
      const t = Math.max(0, Math.min(1, dot(sub(q, a), ab) / (dot(ab, ab) || 1)));
      return Math.hypot(...sub(q, a.map((v, i) => v + ab[i]! * t) as Vec3));
    };
    // Cross-section of the shank (radius 0.8 mm) inside the balls swept by the passes.
    const e1 = norm([into[1], -into[0], 0]);
    const e2 = norm([
      into[1] * e1[2] - into[2] * e1[1],
      into[2] * e1[0] - into[0] * e1[2],
      into[0] * e1[1] - into[1] * e1[0],
    ]);
    const inBalls = (q: Vec3) =>
      polylines.some((pl) =>
        pl.some((a, i) => segDist(q, a, pl[Math.min(i + 1, pl.length - 1)]!) <= BALL_R + 0.02),
      );
    const cut = (q: Vec3) =>
      [0, 1, 2, 3, 4, 5, 6, 7].every((k) => {
        const al = (k / 8) * 2 * Math.PI;
        return inBalls(
          q.map((v, i) => v + 0.8 * (Math.cos(al) * e1[i]! + Math.sin(al) * e2[i]!)) as Vec3,
        );
      });
    const hardNear = (q: Vec3) => {
      for (let x = -0.75; x <= 0.75; x += 0.25)
        for (let y = -0.75; y <= 0.75; y += 0.25)
          for (let z = -0.75; z <= 0.75; z += 0.25) {
            if (Math.hypot(x, y, z) > 0.8) continue;
            const [i, j, k] = base.worldToVoxel([q[0] + x, q[1] + y, q[2] + z]);
            const lab = base.labelAt(i, j, k);
            if (
              lab !== Label.Air &&
              lab !== Label.SoftTissue &&
              base.density[base.index(i, j, k)]! > 127
            )
              return true;
          }
      return false;
    };
    let bad = 0;
    const where: Record<string, number> = {};
    polylines.forEach((pl, k) => {
      pl.forEach((c, n) => {
        const ax = axes[k]![n]!;
        for (const sMm of [1, 2, 3]) {
          const q = c.map((v, i) => v - ax[i]! * sMm) as Vec3;
          if (!cut(q) && hardNear(q)) {
            bad++;
            const key = `pass ${k}/${polylines.length} s=${sMm}`;
            where[key] = (where[key] ?? 0) + 1;
          }
        }
      });
    });
    if (bad) console.log('SHANK', JSON.stringify(where));
    return bad;
  };

  it('leaves room for the shank: up the bur axis, each ball is under cut gutter or free space', () => {
    expect(shankRoom()).toBe(0);
  });

  it("leaves room for the shank when the hand's axis varies across the trough", () => {
    const f = crownFrame(info.landmarks);
    // Perspective: the axis turns by 1° per mm across the field (pointer on the handle).
    const axisAt = (p: Vec3): Vec3 => {
      const a = (dot(sub(p, f.centre), f.distal) * Math.PI) / 180;
      const b = f.buccal;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const k = dot(b, into);
      const x: Vec3 = [
        b[1] * into[2] - b[2] * into[1],
        b[2] * into[0] - b[0] * into[2],
        b[0] * into[1] - b[1] * into[0],
      ];
      return norm(into.map((v, i) => v * c + x[i]! * sn + b[i]! * k * (1 - c)) as Vec3);
    };
    expect(shankRoom(axisAt)).toBe(0);
    // Each column is cut with the axis the hand has there (read once per column: this synthetic
    // field varies along a column too, by ~1°; on screen a column barely moves).
    const l = info.landmarks;
    const ps = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
      axisAt,
    });
    for (const p of ps)
      for (const q of p.points) {
        const c = sub(q.tip, q.axis.map((v) => v * BALL_R) as Vec3);
        expect(Math.acos(Math.min(1, dot(q.axis, axisAt(c))))).toBeLessThan((2 * Math.PI) / 180);
      }
  });

  it('reaches the cervical plane and not past it', () => {
    const l = info.landmarks;
    const f = crownFrame(l);
    const passes = troughPasses(base, l, {
      arc: 'buccal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
    });
    const heights = centres(passes).map((c) => dot(sub(c, f.centre), f.axis));
    expect(Math.min(...heights)).toBeGreaterThan(-0.5);
    expect(Math.min(...heights)).toBeLessThan(0.5);
  });

  it('ends distally just buccal of the middle of the distal face, never past it', () => {
    const l = info.landmarks;
    const f = crownFrame(l);
    const passes = troughPasses(base, l, {
      arc: 'distal',
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      accessAxis: into,
    });
    for (const p of passes) {
      const last = p.points[p.points.length - 1]!;
      const c = sub(sub(last.tip, last.axis.map((v) => v * BALL_R) as Vec3), f.centre);
      const ang = Math.atan2(dot(c, f.buccal), dot(c, f.distal));
      // At the middle of the distal face, the ball never past it: it stops where it would reach
      // the lingual side (Binya, 14/12/2026: no lingual bone touched), just buccal of the middle.
      expect(ang).toBeGreaterThan(0);
      expect(ang).toBeLessThan((15 * Math.PI) / 180);
    }
  });
});

describe('sections', () => {
  it('crown section leaves about 1 mm of tooth lingually', () => {
    const vol = fresh();
    const l = info.landmarks;
    carve(
      vol,
      sectionPasses(vol, l, {
        plane: 'crown',
        burRadiusMm: 0.8,
        lingualMarginMm: 1,
        accessAxis: into,
      }),
      FISSURE,
    );
    const r = lingualRemainderMm(vol, l, 'crown', into);
    expect(r).toBeGreaterThan(0.5);
    expect(r).toBeLessThan(1.5);
  });

  it('crown section never cuts the watched lingual face of the crown, even at its ends', () => {
    const vol = fresh();
    const l = info.landmarks;
    const watch = buildWatchMask(vol, 60, crownOnly(l));
    const face: number[] = [];
    for (let n = 0; n < watch.length; n++)
      if ((watch[n]! & WATCH_LINGUAL_TOOTH_FACE) !== 0) face.push(n);
    const before = face.map((n) => vol.density[n]!);
    carve(
      vol,
      sectionPasses(vol, l, {
        plane: 'crown',
        burRadiusMm: 0.8,
        lingualMarginMm: 1,
        accessAxis: into,
      }),
      // The Zekrya: 11 mm of working part (Binya, 8/12/2026).
      { kind: 'fissure', radius: 0.8, length: 11 },
    );
    const cut = face.filter((n, i) => vol.density[n]! < before[i]!);
    expect(cut).toEqual([]);
  });

  it('the fissure neck runs in the slot already cut: passes start at the bone, ≤ 6 mm each', () => {
    const l = info.landmarks;
    for (const plane of ['crown', 'roots'] as const) {
      const passes = sectionPasses(base, l, {
        plane,
        burRadiusMm: 0.8,
        accessAxis: into,
        ...(plane === 'crown' ? { lingualMarginMm: 1 } : {}),
      });
      const hard = (q: Vec3) => {
        const lab = base.labelAt(...base.worldToVoxel(q));
        return lab !== Label.Air && lab !== Label.SoftTissue;
      };
      // Depth of a point under the outermost hard surface met along its axis (mm).
      const depth = (tip: Vec3, axis: Vec3) => {
        let d = 0;
        for (let t = 0; t <= 20; t += 0.25)
          if (hard(tip.map((v, i) => v - axis[i]! * t) as Vec3)) d = t;
        return d;
      };
      // The shank, 10 mm up the bur, keeps clear of the 37.
      for (const p of passes)
        for (const q of p.points)
          for (let t = 6; t <= 10; t += 0.5) {
            const c = q.tip.map((v, i) => v - q.axis[i]! * t) as Vec3;
            expect(base.labelAt(...base.worldToVoxel(c))).not.toBe(Label.Tooth37);
          }
      const lines = passes.map((p, k) => (k % 2 ? [...p.points].reverse() : p.points));
      for (let n = 0; n < lines[0]!.length; n++) {
        let prev = 0;
        for (const line of lines) {
          const q = line[n]!;
          const d = depth(q.tip, q.axis);
          expect(d - prev).toBeLessThanOrEqual(FISSURE.length + 0.25);
          prev = d;
        }
      }
    }
  });

  it('shortens the lines the head of the contra-angle cannot reach, and says by how much', () => {
    const l = info.landmarks;
    const hard = (q: Vec3) => {
      const lab = base.labelAt(...base.worldToVoxel(q));
      return lab !== Label.Air && lab !== Label.SoftTissue;
    };
    const depth = (tip: Vec3, axis: Vec3) => {
      let d = 0;
      for (let t = 0; t <= 20; t += 0.25)
        if (hard(tip.map((v, i) => v - axis[i]! * t) as Vec3)) d = t;
      return d;
    };
    let short = 0;
    const passes = sectionPasses(base, l, {
      plane: 'crown',
      burRadiusMm: 0.8,
      accessAxis: into,
      lingualMarginMm: 1,
      reachable: (p) => depth(p.tip, p.axis) <= 7,
      onShort: (mm) => (short = mm),
    });
    expect(passes[0]!.points.length).toBeGreaterThan(15);
    for (const p of passes)
      for (const q of p.points) expect(depth(q.tip, q.axis)).toBeLessThanOrEqual(7.25);
    expect(short).toBeGreaterThan(1);
  });

  it('says how much is missing when no line is within reach at all (nothing silently skipped)', () => {
    let short = 0;
    const passes = sectionPasses(base, info.landmarks, {
      plane: 'crown',
      burRadiusMm: 0.8,
      accessAxis: into,
      lingualMarginMm: 1,
      reachable: () => false,
      onShort: (mm) => (short = mm),
    });
    expect(passes).toEqual([]);
    expect(short).toBeGreaterThan(5);
  });

  it('crown: the elevator goes where a bridge still holds the crown to a root, until none', () => {
    const vol = fresh();
    const l = info.landmarks;
    const S = tuning.section;
    carve(
      vol,
      sectionPasses(vol, l, {
        plane: 'crown',
        burRadiusMm: 0.8,
        lingualMarginMm: 1,
        accessAxis: into,
      }),
      FISSURE,
    );
    const box = toothBox(vol);
    const min = Math.round(S.minFragmentMm3.value / vol.spacing ** 3);
    const fp = {
      maxBridgeMm: S.maxBridgeMm.value,
      reachMm: S.elevatorReachMm.value,
      minCoreVoxels: min,
    };
    const c = l.axis38.point;
    const a = l.axis38.direction;
    const s = (p: Vec3) => dot(sub(p, c), a);
    let turns = 0;
    for (let t = sectionBridge(vol, l, 'crown', into); t && turns < 4; turns++) {
      expect(Math.abs(s(t.tip))).toBeLessThan(1.5);
      expect(tryFracture(vol, box, t.tip, fp).status).toBe('fractured');
      t = sectionBridge(vol, l, 'crown', into);
    }
    expect(sectionBridge(vol, l, 'crown', into)).toBeNull();
    // No piece holds both crown (above the slot) and root (below it).
    const mask = toothMask(vol, box);
    const sx = box.i1 - box.i0;
    const sy = box.j1 - box.j0;
    const { comp } = components(mask, sx, sy, box.k1 - box.k0);
    const above = new Set<number>();
    const below = new Set<number>();
    for (let n = 0; n < mask.length; n++) {
      if (!comp[n]) continue;
      const p = vol.voxelToWorld(
        box.i0 + (n % sx),
        box.j0 + (Math.floor(n / sx) % sy),
        box.k0 + Math.floor(n / (sx * sy)),
      );
      if (s(p) > 1) above.add(comp[n] as number);
      if (s(p) < -1) below.add(comp[n] as number);
    }
    expect([...above].some((id) => below.has(id))).toBe(false);
    // The first turn breaks the bridge near its tip only: the rest holds the crown to a root.
    expect(turns).toBeGreaterThanOrEqual(2);
  });

  it('roots section cuts through', () => {
    const vol = fresh();
    const l = info.landmarks;
    carve(
      vol,
      sectionPasses(vol, l, { plane: 'roots', burRadiusMm: 0.8, accessAxis: into }),
      FISSURE,
    );
    expect(lingualRemainderMm(vol, l, 'roots', into)).toBe(0);
  });
});

describe('instrument points', () => {
  it('slot: in the crown plane, 1 mm into the tooth from the buccal entry, read beside the cut', () => {
    const vol = fresh();
    const l = info.landmarks;
    carve(
      vol,
      sectionPasses(vol, l, {
        plane: 'crown',
        burRadiusMm: 0.8,
        lingualMarginMm: 1,
        accessAxis: into,
      }),
      FISSURE,
    );
    const s = sectionSlot(vol, l, 'crown', into);
    expect(s).not.toBeNull();
    const f = crownFrame(l);
    // In the plane of the cut.
    expect(Math.abs(dot(sub(s!.tip, f.centre), f.axis))).toBeLessThan(0.3);
    // Inside the outline of the tooth (bur axis in the plane).
    expect(Math.abs(dot(s!.axis, f.axis))).toBeLessThan(1e-6);
    expect(Math.hypot(...sub(s!.tip, f.centre))).toBeLessThan(7);
    // The slot is empty there: the blade goes in.
    const [i, j, k] = vol.worldToVoxel(s!.tip);
    expect(vol.density[vol.index(i, j, k)]! < 128).toBe(true);
  });

  it('trough point: buccal to the crown, on the access axis', () => {
    const l = info.landmarks;
    const f = crownFrame(l);
    const p = troughPoint(base, l, {
      thetaRad: Math.PI / 2,
      heightMm: 2,
      ballRadiusMm: BALL_R,
      accessAxis: into,
    });
    expect(p).not.toBeNull();
    const c = sub(p!.tip, p!.axis.map((v) => v * BALL_R) as Vec3);
    expect(dot(sub(c, f.centre), f.buccal)).toBeGreaterThan(3);
    expect(dot(sub(c, f.centre), f.axis)).toBeCloseTo(2, 5);
    expect(p!.axis).toEqual(into);
  });
});

describe('flap passes (M3)', () => {
  const P = (): SoftTissueParams => ({
    cut: { halfWidthMm: 0.25, depthMm: params.softTissue.thicknessMm.value + 1 },
    reachMm: 4,
    stripMm: params.flap.distalLingualStripMm.value,
    envelopeTolMm: tuning.flap.envelopeTolMm.value,
    incisionTolMm: tuning.flap.incisionTolMm.value,
    coverFraction: tuning.flap.segmentCoverFraction.value,
    lingualMarginMm: params.flap.lingualIncisionMarginMm.value,
    maxStrokeStepMm: tuning.flap.maxStrokeStepMm.value,
  });
  const copy = () =>
    new VoxelVolume({
      ...baseData,
      labels: baseData.labels.slice(),
      density: baseData.density.slice(),
    });
  /**
   * The hand along each pass as the demo holds it (≤ 0.25 mm per simulation step), pressed from
   * its first point to its last, lifted in between: `at(from, to, axis)` at every step.
   */
  const sweepPasses = (
    passes: Pass[],
    at: (a: Vec3, b: Vec3, axis: Vec3) => void,
    lift = () => {},
  ) => {
    for (const pass of passes) {
      const pts = pass.points;
      at(pts[0]!.tip, pts[0]!.tip, pts[0]!.axis);
      for (let n = 1; n < pts.length; n++) {
        const a = pts[n - 1]!.tip;
        const b = pts[n]!.tip;
        const m = Math.max(1, Math.ceil(Math.hypot(...sub(b, a)) / 0.25));
        for (let s = 1; s <= m; s++) {
          const p0 = [0, 1, 2].map((q) => a[q]! + ((b[q]! - a[q]!) * (s - 1)) / m) as Vec3;
          const p1 = [0, 1, 2].map((q) => a[q]! + ((b[q]! - a[q]!) * s) / m) as Vec3;
          at(p0, p1, pts[n]!.axis);
        }
      }
      lift();
    }
  };
  const ref = () => info.landmarks.flap!;
  const incised = () => {
    const vol = copy();
    const soft = new SoftTissue(vol, ref(), P());
    let lingual = false;
    sweepPasses(incisionPasses(ref()), (a, b, axis) => {
      lingual = soft.cut(vol, a, b, axis).lingual || lingual;
    });
    return { vol, soft, lingual };
  };

  it('incision: along each reference line, points every 0.5 mm, the blade straight down', () => {
    const r = ref();
    const passes = incisionPasses(r);
    expect(passes).toHaveLength(3);
    [r.intrasulcular, r.crest, r.release].forEach((line, n) => {
      const pts = passes[n]!.points;
      expect(pts[0]!.tip).toEqual(line[0]);
      expect(pts.at(-1)!.tip).toEqual(line.at(-1));
      for (let k = 1; k < pts.length; k++)
        expect(Math.hypot(...sub(pts[k]!.tip, pts[k - 1]!.tip))).toBeLessThanOrEqual(0.5 + 1e-9);
      // Every point of the reference line is on the pass.
      for (const q of line)
        expect(Math.min(...pts.map((p) => Math.hypot(...sub(p.tip, q))))).toBeLessThan(1e-9);
      for (const p of pts) expect(p.axis).toEqual([0, -1, 0]);
    });
  });

  it('incision: cut as the demo sweeps it, all three segments ok, never lingual', () => {
    const { vol, soft, lingual } = incised();
    expect(soft.incision(vol)).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    expect(lingual).toBe(false);
    const pts = incisionPasses(ref()).flatMap((p) => p.points.map((q) => q.tip));
    expect(incisionGoesLingual(pts, ref(), params.flap.lingualIncisionMarginMm.value)).toBe(false);
  });

  it('elevation: rows over the flap then the strip lift it without a tear, off the lingual nerve', () => {
    const { vol, soft } = incised();
    const passes = elevationPasses(vol, ref(), params.flap.distalLingualStripMm.value);
    expect(passes.length).toBeGreaterThan(1);
    const tips = passes.flatMap((p) => p.points.map((q) => q.tip));
    // Rows 1 mm apart, over the buccal flap down to the hinge, then lingual of the crest.
    expect(Math.min(...tips.map((t) => t[1]))).toBeLessThan(ref().hingeY + 1.5);
    expect(tips.some((t) => lingualOfCrest(ref(), t) > 1)).toBe(true);
    expect(inLingualNerve(info.landmarks.lingualNerve, tips)).toBe(false);
    let torn = 0;
    sweepPasses(
      passes,
      (_a, b) => (torn += soft.elevate(vol, b).torn),
      () => soft.releaseMolt(vol),
    );
    expect(torn).toBe(0);
    // Close to what the reference gesture lifts (liftReference).
    const ref2 = copy();
    const all = new SoftTissue(ref2, ref(), P()).liftReference(ref2);
    expect(soft.lifted).toBeGreaterThan(0.9 * all.lifted);
  });

  it('retractor: placed buccally after the elevation, it holds the flap reflected', () => {
    const { vol, soft } = incised();
    const passes = elevationPasses(vol, ref(), params.flap.distalLingualStripMm.value);
    sweepPasses(
      passes,
      (_a, b) => soft.elevate(vol, b),
      () => soft.releaseMolt(vol),
    );
    expect(soft.flap.reflected).toBe(false);
    const at = retractorPoint(vol, ref());
    expect(at.tip[1]).toBeCloseTo(ref().hingeY + 1, 5);
    // On the bone under the flap: solid matter just in front of it along its blade.
    const [i, j, k] = vol.worldToVoxel(add3(at.tip, at.axis, 0.5));
    expect(vol.density[vol.index(i, j, k)]!).toBeGreaterThan(127.5);
    expect(soft.placeRetractor(vol, at.tip, at.axis).side).toBe('buccal');
    expect(soft.flap.reflected).toBe(true);
    expect(soft.retractor?.underLingual).toBe(false);
  });
});
