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
import { sectionPasses, troughPasses, type Pass, type PathPoint } from '../../src/demo/paths';
import { bevelForBall, headRegion, regionPasses } from '../../src/demo/region';
import { headStop } from '../../src/tools/instrumentPose';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const into = norm(tuning.camera.accessAxis.value.map((v) => -v) as Vec3);
const BALL_R = 2.3 / 2;
const BALL: BurShape = { kind: 'ball', radius: BALL_R, length: 2 * BALL_R };
// Contra-angle (tools.json): head of radius 5 mm; Zekrya 11 mm out of it, ball 10 mm.
const zekrya = {
  reachMm: 11,
  handle: 'axial' as const,
  handleRiseRad: 0,
  gripMm: 10,
  headRadiusMm: 5,
};
const ballGeo = { ...zekrya, reachMm: 10 };
const BACK = tuning.section.axialBackMm.value;
const reach = (vol: VoxelVolume, geo: typeof zekrya) => (p: PathPoint) =>
  headStop(vol, p.tip, p.axis, geo, BACK, 2) >= 1;

let info: CaseInfo;
const fresh = () =>
  new VoxelVolume(
    generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 }).volume,
  );
beforeAll(() => {
  info = generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 }).info;
});

function carve(vol: VoxelVolume, passes: Pass[], shape: BurShape): void {
  const p: DrillParams = {
    baseRate: 1e6,
    speedByLabel: speedTable({
      enamel38: 1,
      dentin38: 1,
      pulp38: 1,
      cortical: 1,
      cancellous: 1,
      pdl38: 1, // the bur cuts the ligament too (content/tuning.json)
    }),
    watchMargin: 0,
  };
  for (const pass of passes)
    for (let i = 0; i < pass.points.length; i++) {
      const a = pass.points[i]!;
      const b = pass.points[Math.min(i + 1, pass.points.length - 1)]!;
      const n = Math.max(1, Math.ceil(Math.hypot(...a.tip.map((v, q) => b.tip[q]! - v)) / 0.1));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const tip = [0, 1, 2].map((q) => a.tip[q]! + (b.tip[q]! - a.tip[q]!) * t) as Vec3;
        applyDrill(vol, shape, { tip, axis: a.axis }, 1, 1, p);
      }
    }
}
const count = (vol: VoxelVolume, label: number) => {
  let n = 0;
  for (let i = 0; i < vol.labels.length; i++)
    if (vol.labels[i] === label && (vol.density[i] as number) > 127.5) n++;
  return n;
};

describe('lowering the buccal cortex for the head of the contra-angle', () => {
  it('after the bone in its way is taken with the ball, the crown section goes all the way', () => {
    const vol = fresh();
    const l = info.landmarks;
    for (const arc of ['buccal', 'distal'] as const)
      carve(
        vol,
        troughPasses(vol, l, {
          arc,
          ballRadiusMm: BALL_R,
          passDepthMm: 1,
          accessAxis: into,
          reachable: reach(vol, ballGeo),
        }),
        BALL,
      );
    const sect = {
      plane: 'crown' as const,
      burRadiusMm: 0.8,
      accessAxis: into,
      lingualMarginMm: 1,
    };
    let short = 0;
    sectionPasses(vol, l, {
      ...sect,
      reachable: reach(vol, zekrya),
      onShort: (mm) => (short = mm),
    });
    expect(short).toBeGreaterThan(1); // the head stops the bur before the end (question 60)
    const full = sectionPasses(vol, l, sect);
    const ends = full[full.length - 1]!.points;
    const region = headRegion(vol, ends, {
      reachMm: 11,
      radiusMm: 5.25,
      backMm: BACK,
      frontMm: 1.5,
    });
    expect(region.length).toBeGreaterThan(0);
    const t37 = count(vol, Label.Tooth37);
    const bone0 = count(vol, Label.Cortical) + count(vol, Label.Cancellous);
    const along = ends[0]!.axis;
    const bevel = bevelForBall(vol, region, {
      ballRadiusMm: BALL_R,
      passDepthMm: 1,
      axis: along,
      head: { reachMm: 10, radiusMm: 5, backMm: BACK, frontMm: 1 },
    });
    const passes = regionPasses(vol, bevel, { ballRadiusMm: BALL_R, passDepthMm: 1, axis: along });
    // Top-down: the first pass is the shallowest.
    const depth = (p: Pass) =>
      p.points.reduce((s, q) => s + q.tip.reduce((a, v, i) => a + v * along[i]!, 0), 0) /
      p.points.length;
    expect(depth(passes[0]!)).toBeLessThan(depth(passes[passes.length - 1]!));
    // The ball reaches every point as the passes are cut, top-down (the App's head stop).
    let blocked = 0;
    for (const p of passes) {
      for (const q of p.points) if (!reach(vol, ballGeo)(q)) blocked++;
      carve(vol, [p], BALL);
    }
    // The ball's rim takes a little more than the head's room (405 mm³ for 232 when written).
    const removed = bone0 - count(vol, Label.Cortical) - count(vol, Label.Cancellous);
    expect(removed).toBeLessThan(2 * region.length);
    expect(blocked).toBe(0);
    short = 0;
    sectionPasses(vol, l, {
      ...sect,
      reachable: reach(vol, zekrya),
      onShort: (mm) => (short = mm),
    });
    expect(short).toBeLessThanOrEqual(0.5);
    expect(count(vol, Label.Tooth37)).toBe(t37);
  });
});

describe('ball passes over a region', () => {
  it('take away a buried block of bone and the bone above it, little else', () => {
    const vol = fresh();
    // A block 3 mm under the bone surface, below the crest of the ramus side: pick bone voxels
    // in a 4 mm cube centred 3 mm deeper than the first bone met from the crown centre outwards.
    const l = info.landmarks;
    const c0 = l.axis38.point as Vec3;
    let start: Vec3 | null = null;
    for (let s = 0; s < 30 && !start; s += 0.25) {
      const p = c0.map((v, q) => v + -into[q]! * 0 + [6, 0, 0][q]! + into[q]! * (s - 10)) as Vec3;
      const [i, j, k] = vol.worldToVoxel(p);
      const lab = vol.inBounds(i, j, k) ? vol.labels[vol.index(i, j, k)] : 0;
      if (lab === Label.Cortical) start = p;
    }
    expect(start).not.toBeNull();
    const centre = start!.map((v, q) => v + into[q]! * 3) as Vec3;
    const region: number[] = [];
    const h = vol.spacing;
    for (let dz = -2; dz <= 2; dz += h)
      for (let dy = -2; dy <= 2; dy += h)
        for (let dx = -2; dx <= 2; dx += h) {
          const [i, j, k] = vol.worldToVoxel([centre[0] + dx, centre[1] + dy, centre[2] + dz]);
          const n = vol.index(i, j, k);
          const lab = vol.labels[n];
          // Bone as drawn: the virtual ligament space (question 69) with it.
          if (lab === Label.Cortical || lab === Label.Cancellous || lab === Label.Pdl38)
            region.push(n);
        }
    expect(region.length).toBeGreaterThan(500);
    const passes = regionPasses(vol, region, { ballRadiusMm: BALL_R, passDepthMm: 1, axis: into });
    const bone = () =>
      count(vol, Label.Cortical) + count(vol, Label.Cancellous) + count(vol, Label.Pdl38);
    const before = bone();
    carve(vol, passes, BALL);
    const left = region.filter((n) => (vol.density[n] as number) > 127.5).length;
    expect(left / region.length).toBeLessThan(0.05);
    const removed = before - bone();
    // The block, the bone above it (3 mm), and the rim the ball leaves around: under 5 times the block.
    expect(removed).toBeLessThan(5 * region.length);
  });
});
