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
import { applyDrill, speedTable, type DrillParams } from '../../src/sim/drilling';
import type { BurShape } from '../../src/sim/bur';
import {
  crownFrame,
  lingualRemainderMm,
  sectionPasses,
  sectionSlot,
  troughPasses,
  troughPoint,
  type Pass,
} from '../../src/demo/paths';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let info: CaseInfo;
let base: VoxelVolume;
const fresh = () => {
  const g = generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 });
  return new VoxelVolume(g.volume);
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
  base = new VoxelVolume(g.volume);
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

  it('ends distally at the middle of the distal face', () => {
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
      expect(Math.abs(ang)).toBeLessThan((10 * Math.PI) / 180);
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
