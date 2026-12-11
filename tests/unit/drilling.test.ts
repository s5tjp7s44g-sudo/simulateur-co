import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import {
  applyDrill,
  chunksAffected,
  drillToward,
  extractBox,
  speedTable,
  type DrillParams,
} from '../../src/sim/drilling';
import { sdBur } from '../../src/sim/bur';
import { raycastVolume } from '../../src/sim/raycast';
import type { Vec3 } from '../../src/anatomy/caseFormat';

/** n³ volume (spacing h) filled with `label` below plane y = level. */
function slab(n: number, h: number, level: number, label: number): VoxelVolume {
  const labels = new Uint8Array(n * n * n);
  const density = new Uint8Array(n * n * n);
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const d = j * h - level;
        const v = Math.round(Math.min(1, Math.max(0, 0.5 - d / h)) * 255);
        const idx = i + n * (j + n * k);
        density[idx] = v;
        labels[idx] = v > 0 ? label : 0;
      }
  return new VoxelVolume({ dims: [n, n, n], spacingMm: h, originMm: [0, 0, 0], labels, density });
}

const params: DrillParams = {
  baseRate: 1500,
  speedByLabel: speedTable({
    cortical: 0.3,
    cancellous: 1,
    enamel38: 0.12,
    tooth37: 0.25,
    canal: 1.5,
  }),
  watchMargin: 0.5,
};
const ball = { kind: 'ball' as const, radius: 1.15, length: 0 };
const down: Vec3 = [0, -1, 0];

function drillFor(vol: VoxelVolume, seconds: number, tip: Vec3) {
  let removed = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    const r = applyDrill(vol, ball, { tip, axis: down }, 1 / 60, 1, params);
    removed += r.removedMm3.reduce((a, b) => a + b, 0);
  }
  return removed;
}

describe('bur SDF', () => {
  it('ball: tip is on the surface, centre is one radius behind', () => {
    const pose = { tip: [0, 0, 0] as Vec3, axis: down };
    expect(sdBur(ball, pose, 0, 0, 0)).toBeCloseTo(0, 6);
    expect(sdBur(ball, pose, 0, 1.15, 0)).toBeCloseTo(-1.15, 6);
  });
  it('fissure: cylinder of given radius and length behind the tip', () => {
    const f = { kind: 'fissure' as const, radius: 0.8, length: 6 };
    const pose = { tip: [0, 0, 0] as Vec3, axis: down };
    expect(sdBur(f, pose, 0, 3, 0)).toBeCloseTo(-0.8, 6);
    expect(sdBur(f, pose, 0.8, 3, 0)).toBeCloseTo(0, 6);
    expect(sdBur(f, pose, 0, -1, 0)).toBeCloseTo(1, 6);
    expect(sdBur(f, pose, 0, 7, 0)).toBeCloseTo(1, 6);
  });
});

describe('applyDrill', () => {
  it('removes about the ball volume when held long enough', () => {
    const vol = slab(40, 0.25, 6, Label.Cancellous);
    const removed = drillFor(vol, 2, [5, 6 - 1.15, 5]); // ball centre on the surface
    const halfBall = (2 / 3) * Math.PI * 1.15 ** 3;
    expect(removed).toBeGreaterThan(halfBall * 0.8);
    expect(removed).toBeLessThan(halfBall * 1.6);
  });

  it('cuts enamel more slowly than cancellous bone', () => {
    const a = drillFor(slab(40, 0.25, 6, Label.Cancellous), 0.1, [5, 5.5, 5]);
    const b = drillFor(slab(40, 0.25, 6, Label.Enamel38), 0.1, [5, 5.5, 5]);
    expect(b).toBeLessThan(a * 0.3);
  });

  it('reports distance to protected structures and the changed box', () => {
    const vol = slab(40, 0.25, 6, Label.Canal);
    const r = applyDrill(vol, ball, { tip: [5, 6.3, 5], axis: down }, 1 / 60, 1, params);
    expect(r.minDistCanal).toBeGreaterThan(0);
    expect(r.minDistCanal).toBeLessThan(0.5);
    expect(r.changed).toBeNull();
    const r2 = applyDrill(vol, ball, { tip: [5, 5.5, 5], axis: down }, 1 / 60, 1, params);
    expect(r2.minDistCanal).toBeLessThan(0);
    expect(r2.changed).not.toBeNull();
  });

  it('any matter removed from the 37 is reported as contact (distance <= 0)', () => {
    let cuts = 0;
    for (let y = 6.6; y > 5.6; y -= 0.01) {
      const vol = slab(40, 0.25, 6, Label.Tooth37);
      const r = applyDrill(vol, ball, { tip: [5, y, 5], axis: down }, 1 / 60, 1, params);
      if ((r.removedMm3[Label.Tooth37] as number) > 0) {
        cuts++;
        expect(r.minDist37).toBeLessThanOrEqual(0);
      }
    }
    expect(cuts).toBeGreaterThan(10);
  });

  it('turns emptied voxels into air', () => {
    const vol = slab(40, 0.25, 6, Label.Cancellous);
    drillFor(vol, 2, [5, 5.5, 5]);
    const [i, j, k] = vol.worldToVoxel([5, 5.7, 5]);
    expect(vol.density[vol.index(i, j, k)]).toBe(0);
    expect(vol.labels[vol.index(i, j, k)]).toBe(Label.Air);
  });
});

describe('chunksAffected / extractBox', () => {
  it('includes neighbour chunks near a chunk border', () => {
    const vol = slab(64, 0.25, 6, Label.Cancellous);
    const inner = chunksAffected(vol, { i0: 24, j0: 24, k0: 24, i1: 25, j1: 25, k1: 25 });
    expect(inner).toHaveLength(1);
    const border = chunksAffected(vol, { i0: 16, j0: 24, k0: 24, i1: 17, j1: 25, k1: 25 });
    expect(border.length).toBe(2);
  });
  it('copies a box of voxels', () => {
    const vol = slab(20, 0.25, 2, Label.Cortical);
    const b = extractBox(vol, { i0: 2, j0: 0, k0: 3, i1: 5, j1: 4, k1: 5 });
    expect(b.labels.length).toBe(3 * 4 * 2);
    expect(b.labels[0]).toBe(vol.labels[vol.index(2, 0, 3)]);
  });
});

describe('raycastVolume', () => {
  it('hits a horizontal surface at the right height', () => {
    const vol = slab(40, 0.25, 6, Label.Cortical);
    const hit = raycastVolume(vol, [5, 50, 5], [0, -1, 0]);
    expect(hit).not.toBeNull();
    expect(hit!.point[1]).toBeCloseTo(6, 1);
    expect(hit!.label).toBe(Label.Cortical);
  });
  it('ignores soft tissue', () => {
    const vol = slab(40, 0.25, 6, Label.SoftTissue);
    expect(raycastVolume(vol, [5, 50, 5], [0, -1, 0])).toBeNull();
  });
});

describe('drilling towards the hand (smooth moves while cutting)', () => {
  const surface: Vec3 = [5, 5, 5];
  const pushed: Vec3 = [5, 4.5, 5]; // the hand is 0.5 mm into the matter
  const total = (r: { removedMm3: Float64Array }) => r.removedMm3.reduce((a, b) => a + b, 0);

  it('cuts the matter the hand pushes the bur into faster than the bur at rest', () => {
    const a = slab(40, 0.25, 5, Label.Cancellous);
    const b = slab(40, 0.25, 5, Label.Cancellous);
    let rest = 0;
    let toward = 0;
    for (let i = 0; i < 6; i++) {
      rest += total(applyDrill(a, ball, { tip: surface, axis: down }, 1 / 60, 1, params));
      toward += total(
        drillToward(
          b,
          ball,
          { tip: surface, axis: down },
          { tip: pushed, axis: down },
          0.25,
          1 / 60,
          1,
          params,
        ),
      );
    }
    expect(toward).toBeGreaterThan(1.5 * rest);
  });

  it('is the plain drill when the hand is where the bur is', () => {
    const a = slab(40, 0.25, 5, Label.Cancellous);
    const b = slab(40, 0.25, 5, Label.Cancellous);
    const pose = { tip: surface, axis: down };
    const r1 = applyDrill(a, ball, pose, 1 / 60, 1, params);
    const r2 = drillToward(b, ball, pose, pose, 0.25, 1 / 60, 1, params);
    expect(total(r2)).toBeCloseTo(total(r1), 9);
    expect(r2.minDist37).toBe(r1.minDist37);
  });

  it('never cuts the 37 or the canal more because the hand pushes', () => {
    for (const label of [Label.Tooth37, Label.Canal]) {
      const a = slab(40, 0.25, 5, label);
      const b = slab(40, 0.25, 5, label);
      const r1 = applyDrill(a, ball, { tip: surface, axis: down }, 1 / 60, 1, params);
      const r2 = drillToward(
        b,
        ball,
        { tip: surface, axis: down },
        { tip: pushed, axis: down },
        0.25,
        1 / 60,
        1,
        params,
      );
      expect(total(r2)).toBeCloseTo(total(r1), 9);
      expect(r2.minDist37).toBe(r1.minDist37);
      expect(r2.minDistCanal).toBe(r1.minDistCanal);
    }
  });
});
