import { describe, expect, it } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import { squaredEdt } from '../../src/sim/edt';
import { components, fragments, toothBox, tryFracture } from '../../src/sim/fragments';
import {
  buildWatchMask,
  WATCH_LINGUAL_CORTEX,
  WATCH_LINGUAL_TOOTH_FACE,
} from '../../src/sim/lingualMasks';
import type { Vec3 } from '../../src/anatomy/caseFormat';

const H = 0.25;

/** n³ empty volume; `fill(x, y, z)` (mm) returns a label (0 = empty). */
function volumeOf(n: number, fill: (x: number, y: number, z: number) => number): VoxelVolume {
  const labels = new Uint8Array(n * n * n);
  const density = new Uint8Array(n * n * n);
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const l = fill(i * H, j * H, k * H);
        if (!l) continue;
        const idx = i + n * (j + n * k);
        labels[idx] = l;
        density[idx] = 255;
      }
  return new VoxelVolume({
    dims: [n, n, n],
    spacingMm: H,
    originMm: [0, 0, 0],
    labels,
    density,
  });
}

/**
 * A 10 × 4 × 6 mm "tooth" block (x in [2,12], y in [2,6], z in [2,8]) with a groove across it
 * at x in [6.5, 7.5], cut from the buccal side (+z) down to z = 2 + bridgeMm.
 */
function groovedTooth(bridgeMm: number): VoxelVolume {
  return volumeOf(56, (x, y, z) => {
    const inBlock = x >= 2 && x < 12 && y >= 2 && y < 6 && z >= 2 && z < 8;
    if (!inBlock) return 0;
    const inGroove = x >= 6.5 && x < 7.5 && z >= 2 + bridgeMm;
    return inGroove ? 0 : Label.Dentin38;
  });
}

const fracture = { maxBridgeMm: 2, reachMm: 2.5, minCoreVoxels: 64 };

describe('squaredEdt', () => {
  it('matches brute force on a random mask', () => {
    const [sx, sy, sz] = [7, 5, 6];
    const mask = new Uint8Array(sx * sy * sz);
    let seed = 7;
    for (let n = 0; n < mask.length; n++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      mask[n] = seed % 10 < 7 ? 1 : 0;
    }
    const d2 = squaredEdt(mask, sx, sy, sz);
    for (let z = 0; z < sz; z++)
      for (let y = 0; y < sy; y++)
        for (let x = 0; x < sx; x++) {
          const n = x + sx * (y + sy * z);
          if (!mask[n]) {
            expect(d2[n]).toBe(0);
            continue;
          }
          // Background includes everything outside the grid.
          let best = Math.min(x + 1, sx - x, y + 1, sy - y, z + 1, sz - z) ** 2;
          for (let c = 0; c < sz; c++)
            for (let b = 0; b < sy; b++)
              for (let a = 0; a < sx; a++)
                if (!mask[a + sx * (b + sy * c)])
                  best = Math.min(best, (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2);
          expect(d2[n]).toBe(best);
        }
  });
});

describe('fragments', () => {
  it('counts 6-connected components', () => {
    const m = new Uint8Array(27);
    m[0] = 1; // (0,0,0)
    m[1 + 3 * 1] = 1; // (1,1,0): diagonal only, separate
    m[26] = 1;
    expect(components(m, 3, 3, 3).sizes.length - 1).toBe(3);
  });

  it('a groove that leaves a lingual bridge keeps the tooth in one piece', () => {
    const vol = groovedTooth(1);
    expect(fragments(vol, toothBox(vol), 64)).toHaveLength(1);
  });
});

describe('tryFracture (controlled fracture at the elevator)', () => {
  const tipInGroove: Vec3 = [7, 4, 3.3];

  it('breaks a 1 mm bridge into two fragments', () => {
    const vol = groovedTooth(1);
    const box = toothBox(vol);
    const before = fragments(vol, box, 64)[0]!.volumeMm3;
    const r = tryFracture(vol, box, tipInGroove, fracture);
    expect(r.status).toBe('fractured');
    const after = fragments(vol, box, 64);
    expect(after).toHaveLength(2);
    // The crack removes only a thin layer (two voxels across the bridge).
    const lost = before - after.reduce((s, f) => s + f.volumeMm3, 0);
    expect(lost).toBeLessThan(2 * H * 4 * 1 + 0.5);
  });

  it('does not break a 3 mm bridge (groove not deep enough)', () => {
    const vol = groovedTooth(3);
    const r = tryFracture(vol, toothBox(vol), [7, 4, 5.3], fracture);
    expect(r.status).toBe('too-thick');
    expect(fragments(vol, toothBox(vol), 64)).toHaveLength(1);
  });

  it('reports when the elevator is not on the tooth', () => {
    const vol = groovedTooth(1);
    expect(tryFracture(vol, toothBox(vol), [7, 12, 12], fracture).status).toBe('no-tooth');
  });
});

describe('buildWatchMask', () => {
  it('marks the outer lingual cortex and the lingual face of the first tooth run', () => {
    // Cortex slab at z in [3, 5); tooth with a "fossa": two runs along z at y in [8, 9).
    const vol = volumeOf(48, (_x, y, z) => {
      if (y < 4 && z >= 3 && z < 5) return Label.Cortical;
      if (y >= 6 && y < 10 && z >= 2 && z < 9) {
        const fossa = y >= 8 && z >= 4.5 && z < 6;
        return fossa ? 0 : Label.Enamel38;
      }
      return 0;
    });
    const w = buildWatchMask(vol);
    const at = (x: number, y: number, z: number) =>
      w[vol.index(Math.round(x / H), Math.round(y / H), Math.round(z / H))] as number;
    expect(at(5, 2, 3) & WATCH_LINGUAL_CORTEX).toBeTruthy();
    expect(at(5, 2, 4) & WATCH_LINGUAL_CORTEX).toBe(0);
    expect(at(5, 7, 2) & WATCH_LINGUAL_TOOTH_FACE).toBeTruthy();
    expect(at(5, 7, 3) & WATCH_LINGUAL_TOOTH_FACE).toBe(0);
    // Buccal slope of the fossa: start of a second run, not the lingual face.
    expect(at(5, 8.5, 6) & WATCH_LINGUAL_TOOTH_FACE).toBe(0);
  });

  it('leaves out surfaces that do not face the lingual side (crest top, crown top)', () => {
    // Lingual surface z(y): gentle slope (≈ 27° from -Z) up to y = 5, then steep (≈ 72°).
    const zl = (y: number) => (y < 5 ? 3 + 0.5 * (y - 2) : 4.5 + 3 * (y - 5));
    const vol = volumeOf(48, (_x, y, z) =>
      y >= 2 && y < 6.5 && z >= zl(y) && z < 10 ? Label.Cortical : 0,
    );
    const w = buildWatchMask(vol);
    const at = (x: number, y: number, z: number) =>
      w[vol.index(Math.round(x / H), Math.round(y / H), Math.round(z / H))] as number;
    expect(at(5, 4, zl(4)) & WATCH_LINGUAL_CORTEX).toBeTruthy();
    expect(at(5, 5.5, zl(5.5)) & WATCH_LINGUAL_CORTEX).toBe(0);
  });
});

describe('buildWatchMask: buccal plate above a lower lingual crest', () => {
  it('the inner face of the buccal plate is not the lingual cortex', () => {
    // Lingual plate z in [2,3) up to y = 4; buccal plate z in [9,10) up to y = 8; tooth between.
    const vol = volumeOf(48, (_x, y, z) => {
      if (z >= 2 && z < 3 && y < 4) return Label.Cortical;
      if (z >= 9 && z < 10 && y < 8) return Label.Cortical;
      if (z >= 4 && z < 8 && y >= 1 && y < 6) return Label.Dentin38;
      return 0;
    });
    const w = buildWatchMask(vol);
    const at = (x: number, y: number, z: number) =>
      w[vol.index(Math.round(x / H), Math.round(y / H), Math.round(z / H))] as number;
    expect(at(5, 2, 2) & WATCH_LINGUAL_CORTEX).toBeTruthy();
    // Above the lingual crest, the first bone met from the lingual side is the buccal plate.
    expect(at(5, 7, 9) & WATCH_LINGUAL_CORTEX).toBe(0);
  });
});

describe('axialEntry (tilted instrument comes from outside)', () => {
  it('backs off out of a wall before marching forward', async () => {
    const { axialEntry } = await import('../../src/sim/raycast');
    // Slab of bone z in [4, 8); a point on its far face, instrument moving along -z.
    const vol = volumeOf(48, (_x, _y, z) => (z >= 4 && z < 8 ? Label.Cortical : 0));
    const p: Vec3 = [5, 5, 4.1];
    const e = axialEntry(vol, p, [0, 0, -1], 3)!;
    // Entry is the near face (z ≈ 8), not the point under the pointer.
    expect(e[2]).toBeGreaterThan(7.5);
  });

  it('keeps advancing along the axis well past the point fixed at the press', async () => {
    const { axialEntry } = await import('../../src/sim/raycast');
    // Bone left only at z in [4, 6) (the bur has already gone 2.5 mm past the press point).
    const vol = volumeOf(48, (_x, _y, z) => (z >= 4 && z < 6 ? Label.Cortical : 0));
    const e = axialEntry(vol, [5, 5, 8.5], [0, 0, -1], 3)!;
    expect(e[2]).toBeLessThan(6.2);
  });
});
