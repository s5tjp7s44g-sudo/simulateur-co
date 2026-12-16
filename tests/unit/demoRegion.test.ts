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
  sectionPasses,
  troughPasses,
  type Pass,
  type PathPoint,
} from '../../src/demo/paths';
import {
  bevelForBall,
  crownContactBone,
  crownContactPasses,
  headRegion,
  regionPasses,
} from '../../src/demo/region';
import { headStop } from '../../src/tools/instrumentPose';
import { SoftTissue } from '../../src/app/softTissue';
import {
  buildWatchMask,
  crownOnly,
  WATCH_LINGUAL_BONE,
  WATCH_LINGUAL_CORTEX,
} from '../../src/sim/lingualMasks';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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

// Binya, 14/12/2026: the reflected flap uncovers the bone the demo drills; the distal trait runs
// on along the buccal side (content/case-procedural.json `flap.ridgeTraitPast38Mm`), and the
// drilling never cuts lingual bone.
describe('the reference flap uncovers the bone the demo drills (M3)', () => {
  it('after the reference gesture, no point of the trough, bevel or crown section plans meets gingiva, and no lingual bone is cut', () => {
    const vol = fresh();
    const l = info.landmarks;
    // Lingual bone (Binya, 14/12/2026: « On n'est même pas censé toucher l'os lingual lors du
    // fraisage »): lingual of the 38's bucco-lingual middle, or the lingual cortex the app watches.
    const watch = buildWatchMask(vol, 60, crownOnly(l), l.axis38.point[2]);
    const lingual = (n: number) => (watch[n]! & (WATCH_LINGUAL_BONE | WATCH_LINGUAL_CORTEX)) !== 0;
    const solidLingual = () => {
      let n = 0;
      for (let i = 0; i < vol.labels.length; i++)
        if (lingual(i) && (vol.density[i] as number) > 127.5) n++;
      return n;
    };
    const lingual0 = solidLingual();
    expect(lingual0).toBeGreaterThan(1000);
    const soft = new SoftTissue(vol, l.flap!, {
      cut: { halfWidthMm: 0.25, depthMm: params.softTissue.thicknessMm.value + 1 },
      reachMm: 4,
      stripMm: params.flap.distalLingualStripMm.value,
      envelopeTolMm: tuning.flap.envelopeTolMm.value,
      incisionTolMm: tuning.flap.incisionTolMm.value,
      coverFraction: tuning.flap.segmentCoverFraction.value,
      lingualMarginMm: params.flap.lingualIncisionMarginMm.value,
      maxStrokeStepMm: tuning.flap.maxStrokeStepMm.value,
    });
    expect(soft.liftReference(vol).torn).toBe(0);
    expect(soft.incision(vol)).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    const blocked: string[] = [];
    // The app's own check: gingiva at the bur's tip, within its radius.
    const check = (passes: Pass[], radiusMm: number, what: string) => {
      for (const p of passes)
        for (const q of p.points)
          if (soft.blockedAt(vol, q.tip, radiusMm))
            blocked.push(`${what} ${q.tip.map((v) => v.toFixed(2)).join(', ')}`);
    };
    // As the demo goes: the trough (buccal, then distal), the bevel for the head of the
    // contra-angle, then the crown section, each planned on the bone the one before left.
    for (const arc of ['buccal', 'distal'] as const) {
      const passes = troughPasses(vol, l, {
        arc,
        ballRadiusMm: BALL_R,
        passDepthMm: 1,
        accessAxis: into,
        reachable: reach(vol, ballGeo),
      });
      check(passes, BALL_R, `trough-${arc}`);
      carve(vol, passes, BALL);
    }
    const sect = {
      plane: 'crown' as const,
      burRadiusMm: 0.8,
      accessAxis: into,
      lingualMarginMm: 1,
    };
    const full = sectionPasses(vol, l, sect);
    const ends = full[full.length - 1]!.points;
    const along = ends[0]!.axis;
    const region = headRegion(vol, ends, {
      reachMm: 11,
      radiusMm: 5.25,
      backMm: BACK,
      frontMm: 1.5,
    });
    const bevel = regionPasses(
      vol,
      bevelForBall(vol, region, {
        ballRadiusMm: BALL_R,
        passDepthMm: 1,
        axis: along,
        head: { reachMm: 10, radiusMm: 5, backMm: BACK, frontMm: 1 },
      }),
      { ballRadiusMm: BALL_R, passDepthMm: 1, axis: along },
    );
    expect(bevel.length).toBeGreaterThan(0);
    check(bevel, BALL_R, 'bevel');
    carve(vol, bevel, BALL);
    const section = sectionPasses(vol, l, { ...sect, reachable: reach(vol, zekrya) });
    check(section, 0.8, 'section');
    carve(vol, section, { kind: 'fissure', radius: 0.8, length: 6 });
    expect(blocked.slice(0, 10)).toEqual([]);
    expect(lingual0 - solidLingual()).toBe(0);
  });
});

describe('ball passes over a region', () => {
  it('take away a buried block of bone and the bone above it, little else', () => {
    const vol = fresh();
    // A block 3 mm under the bone surface, below the crest of the ramus side: pick bone voxels
    // in a 4 mm cube centred 3 mm deeper than the first bone met from the crown centre outwards.
    // The search line runs 3 mm buccal to the crown: the ramus lies buccal to the tooth row
    // (realistic mandible, 10/12/2026), so straight above the crown the line meets the 38.
    const l = info.landmarks;
    const c0 = l.axis38.point as Vec3;
    let start: Vec3 | null = null;
    for (let s = 0; s < 30 && !start; s += 0.25) {
      const p = c0.map((v, q) => v + -into[q]! * 0 + [6, 0, 3][q]! + into[q]! * (s - 10)) as Vec3;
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

describe('bone against the crown above the enamel-cement junction', () => {
  const touchesCrown = (vol: VoxelVolume, n: number) => {
    const l = info.landmarks;
    const a = norm(l.axis38.direction as Vec3);
    const i = n % vol.nx;
    const j = Math.floor(n / vol.nx) % vol.ny;
    const k = Math.floor(n / (vol.nx * vol.ny));
    for (const [di, dj, dk] of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ] as const) {
      if (!vol.inBounds(i + di, j + dj, k + dk)) continue;
      const m = vol.index(i + di, j + dj, k + dk);
      const lab = vol.labels[m];
      if (lab !== Label.Enamel38 && lab !== Label.Dentin38 && lab !== Label.Pulp38) continue;
      const w = vol.voxelToWorld(i + di, j + dj, k + dk);
      const c = l.axis38.point as Vec3;
      if ((w[0] - c[0]) * a[0] + (w[1] - c[1]) * a[1] + (w[2] - c[2]) * a[2] >= 0) return true;
    }
    return false;
  };
  it('lists every bone or ligament voxel that touches the crown, and only those', () => {
    const vol = fresh();
    const got = crownContactBone(vol, info.landmarks);
    expect(got.length).toBeGreaterThan(500);
    const bone = new Set([Label.Cortical, Label.Cancellous, Label.Pdl38] as number[]);
    for (const n of got) {
      expect(bone.has(vol.labels[n] as number)).toBe(true);
      expect(touchesCrown(vol, n)).toBe(true);
    }
    let all = 0;
    for (let n = 0; n < vol.labels.length; n++)
      if (
        bone.has(vol.labels[n] as number) &&
        (vol.density[n] as number) > 127.5 &&
        touchesCrown(vol, n)
      )
        all++;
    expect(got.length).toBe(all);
  });
});

describe('ball passes round the crown down to the enamel-cement junction', () => {
  it('leave almost no bone against the crown on the buccal and distal sides, skim the crown, never touch the 37', () => {
    const vol = fresh();
    const l = info.landmarks;
    const f = crownFrame(l);
    /** Contact voxels on the buccal half, mesio-buccal corner aside (the 37). */
    const bd = (ns: number[]) =>
      ns.filter((n) => {
        const i = n % vol.nx;
        const j = Math.floor(n / vol.nx) % vol.ny;
        const k = Math.floor(n / (vol.nx * vol.ny));
        const w = vol.voxelToWorld(i, j, k);
        const v = [0, 1, 2].map((q) => w[q]! - f.centre[q]!) as Vec3;
        // The buccal half, distal included; mesial is left to the 37 (see below).
        return dot3(v, f.buccal) >= 0 && dot3(v, f.distal) > -Math.abs(dot3(v, f.buccal));
      }).length;
    const all0 = crownContactBone(vol, l);
    const before = bd(all0);
    const tooth = () =>
      count(vol, Label.Enamel38) + count(vol, Label.Dentin38) + count(vol, Label.Pulp38);
    const t0 = tooth();
    const t37 = count(vol, Label.Tooth37);
    const passes = crownContactPasses(vol, l, { ballRadiusMm: BALL_R });
    expect(passes.length).toBeGreaterThan(0);
    carve(vol, passes, BALL);
    const left = bd(crownContactBone(vol, l));
    // Buccal and distal: down to the junction. Mesial (the 37) and lingual (the head of the
    // contra-angle on the crown and the lingual plate) are out of reach (reported to Binya).
    expect(left / before).toBeLessThan(0.1);
    // The ball runs along the crown: a skin of it (under 0.5 mm over its 140 mm² against the
    // bone), not a bite (mm³). This carving cuts all the ball grazes, more than the App does.
    expect((t0 - tooth()) * vol.spacing ** 3).toBeLessThan(65);
    expect(count(vol, Label.Tooth37)).toBe(t37);
  });

  it('tilt the bur, head away from the crown, where the head of the contra-angle stops it', () => {
    const vol = fresh();
    const l = info.landmarks;
    const a = norm(l.axis38.direction as Vec3);
    const down: Vec3 = [-a[0], -a[1], -a[2]];
    const off = (u: Vec3) => (Math.acos(Math.min(1, Math.abs(dot3(u, down)))) * 180) / Math.PI;
    // A hand that cannot hold the bur straight down.
    const passes = crownContactPasses(vol, l, {
      ballRadiusMm: BALL_R,
      reachable: (p) => off(p.axis) > 10,
    });
    const pts = passes.flatMap((p) => p.points);
    expect(pts.length).toBeGreaterThan(50);
    // 30° away from the crown and 15° along it at most: atan(√(tan²30° + tan²15°)) ≈ 32.4°.
    for (const p of pts) expect(off(p.axis)).toBeLessThanOrEqual(32.5);
  });

  it('keep the neck of the bur off the teeth (it does not cut, it would stop the bur)', () => {
    const vol = fresh();
    const passes = crownContactPasses(vol, info.landmarks, { ballRadiusMm: BALL_R });
    const tooth = new Set([
      Label.Enamel38,
      Label.Dentin38,
      Label.Pulp38,
      Label.Tooth37,
    ] as number[]);
    // Neck (0.8 mm, src/sim/bur.ts) less the contact the drawn bur may have (0.35 mm).
    const rn = 0.8 - 0.35;
    let hits = 0;
    for (const q of passes.flatMap((p) => p.points)) {
      const u = q.axis;
      const e1 = norm(Math.abs(u[0]) < 0.9 ? [0, -u[2], u[1]] : [u[2], 0, -u[0]]);
      const e2: Vec3 = [
        u[1] * e1[2] - u[2] * e1[1],
        u[2] * e1[0] - u[0] * e1[2],
        u[0] * e1[1] - u[1] * e1[0],
      ];
      for (let s = 2 * BALL_R + 0.25; s <= 10; s += 0.25)
        for (let k = 0; k < 8; k++) {
          const c = Math.cos((k * Math.PI) / 4) * rn;
          const d = Math.sin((k * Math.PI) / 4) * rn;
          const p = [0, 1, 2].map((i) => q.tip[i]! - u[i]! * s + e1[i]! * c + e2[i]! * d) as Vec3;
          const [i, j, kk] = vol.worldToVoxel(p);
          if (vol.inBounds(i, j, kk) && tooth.has(vol.labels[vol.index(i, j, kk)] as number))
            hits++;
        }
    }
    expect(hits).toBe(0);
  });

  it('let each ball come down its axis to its point without cutting into the crown', () => {
    const vol = fresh();
    const passes = crownContactPasses(vol, info.landmarks, { ballRadiusMm: BALL_R });
    const crown = new Set([Label.Enamel38, Label.Dentin38, Label.Pulp38] as number[]);
    const h = vol.spacing;
    // The hand comes in 6 mm along the axis (DemoPlayer, LIFT_MM); the drawn ball may touch.
    const rr = BALL_R - 0.35;
    const m = Math.ceil(rr / h);
    let hits = 0;
    for (const q of passes.flatMap((p) => p.points))
      for (let s = 0; s <= 6; s += 0.5) {
        const c = [0, 1, 2].map((i) => q.tip[i]! - q.axis[i]! * (BALL_R + s)) as Vec3;
        for (let z = -m; z <= m; z++)
          for (let y = -m; y <= m; y++)
            for (let x = -m; x <= m; x++) {
              if (Math.hypot(x, y, z) * h > rr) continue;
              const [i, j, k] = vol.worldToVoxel([c[0] + x * h, c[1] + y * h, c[2] + z * h]);
              if (vol.inBounds(i, j, k) && crown.has(vol.labels[vol.index(i, j, k)] as number))
                hits++;
            }
      }
    expect(hits).toBe(0);
  });

  it('stay on the buccal half of the crown, distal included (lingual plate, lingual nerve)', () => {
    const vol = fresh();
    const f = crownFrame(info.landmarks);
    const passes = crownContactPasses(vol, info.landmarks, { ballRadiusMm: BALL_R });
    for (const q of passes.flatMap((p) => p.points)) {
      const c = [0, 1, 2].map((i) => q.tip[i]! - q.axis[i]! * BALL_R - f.centre[i]!) as Vec3;
      // Not even the disto-lingual corner: the demo touched the lingual plate there.
      expect(dot3(c, f.buccal)).toBeGreaterThanOrEqual(-1e-6);
    }
  });
});
