import { describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import { SoftTissue, type SoftTissueParams } from '../../src/app/softTissue';
import { crestZAt } from '../../src/sim/incision';

// Case A (procedural mandible) at the app's resolution: on a 0.5 mm grid the 0.25 mm-wide blade
// misses the gingiva beside the steep wall of the operculum.
const q = structuredClone(params) as unknown as ProceduralParams;
(q.mandible as Record<string, { value: unknown }>).model = { value: 'procedural' };
const { info, volume } = generateProceduralCase(q, { spacingMm: 0.25 });
const ref = info.landmarks.flap!;
const P: SoftTissueParams = {
  cut: { halfWidthMm: 0.25, depthMm: params.softTissue.thicknessMm.value + 1 },
  reachMm: 4,
  stripMm: params.flap.distalLingualStripMm.value,
  envelopeTolMm: 0.5,
  incisionTolMm: 1,
  coverFraction: 0.8,
  lingualMarginMm: params.flap.lingualIncisionMarginMm.value,
};
const fresh = () => {
  const vol = new VoxelVolume({
    ...volume,
    labels: volume.labels.slice(),
    density: volume.density.slice(),
  });
  return { vol, soft: new SoftTissue(vol, ref, P) };
};
/** A solid gingiva voxel's centre buccal of the crest line, in the flap (x between the 37's). */
const buccalGum = (vol: VoxelVolume): Vec3 => {
  const x = (ref.mesialX + ref.crest[0]![0]) / 2;
  for (let k = vol.nz - 1; k >= 0; k--)
    for (let j = 0; j < vol.ny; j++) {
      const [i] = vol.worldToVoxel([x, 0, 0]);
      const idx = vol.index(i, j, k);
      const w = vol.voxelToWorld(i, j, k);
      if (w[1] < ref.hingeY + 2 || w[2] < crestZAt(ref, x)) continue;
      if (vol.labels[idx] === Label.SoftTissue && vol.density[idx]! > 127.5) return w;
    }
  throw new Error('no buccal gingiva');
};

describe('SoftTissue on case A', () => {
  it('liftReference: the three cuts ok, the flap lifted without a tear, held buccally', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    const r = soft.liftReference(vol);
    expect(r.torn).toBe(0);
    expect(r.opened).toBeGreaterThan(0);
    expect(r.lifted).toBeGreaterThan(1000);
    expect(soft.incision(vol)).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    expect(soft.flap.reflected).toBe(true);
    expect(soft.retractor?.side).toBe('buccal');
    expect(soft.retractor?.underLingual).toBe(false);
    // Gingiva no longer stops an instrument on the buccal flap's bone.
    expect(soft.blockedAt(vol, at, 1.15)).toBeNull();
  });

  it('the gingiva in place stops an instrument: lift it first, then place the retractor', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    expect(soft.blockedAt(vol, at, 1.15)).toBe('LIFT_FLAP_FIRST');
    soft.liftReference(vol);
    expect(soft.blockedAt(vol, at, 1.15)).toBeNull();
    // The retractor taken back: the flap falls back onto the bone.
    soft.pickUpRetractor(vol);
    expect(soft.flap.reflected).toBe(false);
    expect(soft.blockedAt(vol, at, 1.15)).toBe('PLACE_RETRACTOR');
    expect(soft.buccalAngle(110)).toBeNull();
  });

  it('the Molt reflects while held; released without the retractor, the flap falls back', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    soft.liftReference(vol);
    soft.pickUpRetractor(vol);
    soft.elevate(vol, at);
    expect(soft.flap.reflected).toBe(true);
    expect(soft.buccalAngle(110)).toBeCloseTo(110 * soft.flap.openFraction());
    soft.releaseMolt(vol);
    expect(soft.flap.reflected).toBe(false);
  });

  it('a retractor pressed on the lingual gingiva holds nothing and is LINGUAL_RETRACTOR', () => {
    const { vol, soft } = fresh();
    const x = ref.crest[ref.crest.length - 1]![0] + 1;
    const z = crestZAt(ref, x) - 7;
    // Resting on the lingual gingiva's surface, pressed down into it.
    let tip: Vec3 | null = null;
    for (let y = 45; y > 10 && !tip; y -= 0.25) {
      const [i, j, k] = vol.worldToVoxel([x, y, z]);
      if (!vol.inBounds(i, j, k)) continue;
      const idx = vol.index(i, j, k);
      if (vol.labels[idx] === Label.SoftTissue && vol.density[idx]! > 127.5) tip = [x, y + 0.25, z];
    }
    expect(tip).not.toBeNull();
    const r = soft.placeRetractor(vol, tip!, [0, -1, 0]);
    expect(r.side).toBe('lingual');
    expect(soft.retractor?.underLingual).toBe(true);
    expect(soft.flap.reflected).toBe(false);
  });
});
