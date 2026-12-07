/**
 * Odontosection on the procedural case (M2a): a section at the cervical level of the 38,
 * perpendicular to its long axis, cut from the buccal side and leaving a lingual bridge, then a
 * controlled fracture at the elevator. Also: the lingual watch masks exist where expected.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import tuning from '../../content/tuning.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { CaseInfo, Vec3 } from '../../src/anatomy/caseFormat';
import { fragments, toothBox, tryFracture, TOOTH38_LABELS } from '../../src/sim/fragments';
import {
  buildWatchMask,
  WATCH_LINGUAL_CORTEX,
  WATCH_LINGUAL_TOOTH_FACE,
  crownOnly,
} from '../../src/sim/lingualMasks';
import type { VoxelBox } from '../../src/sim/drilling';

let info: CaseInfo;
let vol: VoxelVolume;
let box: VoxelBox;
const S = tuning.section;
const minVoxels = (mm3: number) => Math.round(mm3 / vol.spacing ** 3);

beforeAll(() => {
  const g = generateProceduralCase(params as unknown as ProceduralParams, { spacingMm: 0.25 });
  info = g.info;
  vol = new VoxelVolume(g.volume);
  box = toothBox(vol);
});

/**
 * Remove tooth voxels in the slab |(p - c)·axis| < halfWidth, keeping, in each Z column, the
 * `bridgeMm` most lingual millimetres of tooth. Returns the centroid of the kept bridge.
 */
function cutSection(halfWidthMm: number, bridgeMm: number): Vec3 {
  const { point: c, direction: a } = info.landmarks.axis38;
  const keep = Math.round(bridgeMm / vol.spacing);
  const bridge: Vec3 = [0, 0, 0];
  let nb = 0;
  for (let j = box.j0; j < box.j1; j++)
    for (let i = box.i0; i < box.i1; i++) {
      const [x, y] = vol.voxelToWorld(i, j, 0);
      const along = (x - c[0]) * a[0] + (y - c[1]) * a[1];
      if (Math.abs(along) >= halfWidthMm) continue;
      let first = -1;
      for (let k = box.k0; k < box.k1; k++) {
        const idx = vol.index(i, j, k);
        if (!TOOTH38_LABELS[vol.labels[idx] as number]) continue;
        if (first < 0) first = k;
        if (k - first < keep) {
          const p = vol.voxelToWorld(i, j, k);
          bridge[0] += p[0];
          bridge[1] += p[1];
          bridge[2] += p[2];
          nb++;
          continue;
        }
        vol.density[idx] = 0;
        vol.labels[idx] = Label.Air;
      }
    }
  return [bridge[0] / nb, bridge[1] / nb, bridge[2] / nb];
}

describe('odontosection of the procedural 38', () => {
  it('has lingual watch masks on the 38 and on the lingual cortex', () => {
    const w = buildWatchMask(vol);
    let face = 0;
    let cortex = 0;
    for (let n = 0; n < w.length; n++) {
      if ((w[n] as number) & WATCH_LINGUAL_TOOTH_FACE) face++;
      if ((w[n] as number) & WATCH_LINGUAL_CORTEX) cortex++;
    }
    expect(face).toBeGreaterThan(500);
    expect(cortex).toBeGreaterThan(5000);
  });

  it('watches the lingual face of the crown only, so the roots can be cut through', () => {
    // Binya 7/12/2026: the roots are split lengthwise, the lingual nerve is not at stake there.
    const { point: c, direction: a } = info.landmarks.axis38;
    const along = (p: Vec3) => (p[0] - c[0]) * a[0] + (p[1] - c[1]) * a[1] + (p[2] - c[2]) * a[2];
    const w = buildWatchMask(vol, 60, crownOnly(info.landmarks));
    let crown = 0;
    let root = 0;
    for (let n = 0; n < w.length; n++) {
      if (!((w[n] as number) & WATCH_LINGUAL_TOOTH_FACE)) continue;
      const k = Math.floor(n / (vol.nx * vol.ny));
      const j = Math.floor((n - k * vol.nx * vol.ny) / vol.nx);
      const i = n - k * vol.nx * vol.ny - j * vol.nx;
      if (along(vol.voxelToWorld(i, j, k)) < -0.5) root++;
      else crown++;
    }
    expect(root).toBe(0);
    expect(crown).toBeGreaterThan(200);
  });

  it('a cervical section leaving 1 mm lingually keeps one piece; the elevator splits it', () => {
    const min = minVoxels(S.minFragmentMm3.value);
    expect(fragments(vol, box, min)).toHaveLength(1);
    const tip = cutSection(0.8, 1.0);
    expect(fragments(vol, box, min)).toHaveLength(1);

    const r = tryFracture(vol, box, tip, {
      maxBridgeMm: S.maxBridgeMm.value,
      reachMm: S.elevatorReachMm.value,
      minCoreVoxels: min,
    });
    expect(r.status).toBe('fractured');
    const parts = fragments(vol, box, min);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    // Crown and roots are both substantial pieces.
    expect(parts[1]!.volumeMm3).toBeGreaterThan(50);
  });
});
