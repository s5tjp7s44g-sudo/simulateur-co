import { describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { exitPath, partArc } from '../../src/sim/extraction';
import { TOOTH38_LABELS } from '../../src/sim/fragments';
import type { LuxatedPart } from '../../src/sim/luxation';

const { info, volume } = generateProceduralCase(params as unknown as ProceduralParams, {
  spacingMm: 0.25,
});
const cej = info.landmarks.axis38.point;
const axis = info.landmarks.axis38.direction;
const exitParams = { sweepMm: 12, blockFraction: 0.01, minBlockVoxels: 8 };

/**
 * The case after the crown is sectioned at the cervical line and taken out: the root part (the
 * 38 below the cervical plane, one root or both) is cut out of the volume, as the luxation does.
 * `side`: 0 both roots, -1 the mesial root, 1 the distal root (split along the furcation).
 */
function rootsOut(side: -1 | 0 | 1): { vol: VoxelVolume; part: LuxatedPart } {
  const vol = new VoxelVolume({
    ...volume,
    labels: volume.labels.slice(),
    density: volume.density.slice(),
  });
  const h = vol.spacing;
  const a: Vec3 = [-axis[0], -axis[1], -axis[2]];
  const m: Vec3 = [axis[1], -axis[0], 0]; // mesio-distal direction of the 38 (distal +)
  const pd = new Uint8Array(vol.labels.length);
  for (let k = 0; k < vol.nz; k++)
    for (let j = 0; j < vol.ny; j++)
      for (let i = 0; i < vol.nx; i++) {
        const idx = vol.index(i, j, k);
        if (!TOOTH38_LABELS[vol.labels[idx] as number] || !vol.density[idx]) continue;
        const d = [0, 1, 2].map((c) => [i, j, k][c]! * h + vol.origin[c]! - cej[c]!);
        const s = d[0]! * a[0] + d[1]! * a[1] + d[2]! * a[2];
        const x = d[0]! * m[0] + d[1]! * m[1];
        // Furcation midline: the roots curve distally together (1.5 mm at the apex).
        const t = Math.min(1, s / 13);
        const mid = 1.5 * t * t;
        if (s >= 0.25 && (side === 0 || (side < 0 ? x < mid : x >= mid))) pd[idx] = 255;
        vol.labels[idx] = Label.Air;
        vol.density[idx] = 0;
      }
  const part: LuxatedPart = {
    dims: [vol.nx, vol.ny, vol.nz],
    origin: vol.origin,
    spacing: h,
    labels: new Uint8Array(pd.length).fill(Label.Dentin38),
    density: pd,
    voxels: pd.reduce((n, v) => n + (v ? 1 : 0), 0),
    offset: [0, 0, 0],
  };
  return { vol, part };
}

describe('procedural case: the roots can come out', () => {
  it('no undercut at the neck: the roots slide 4 mm out along the tooth axis', () => {
    // The ellipsoid crown narrows below its equator; without the cervical collar the tooth was
    // narrower at its neck than its roots, and the bone there held them (blocked at 2.4 mm).
    const { vol, part } = rootsOut(0);
    const r = exitPath(vol, part, axis, [], { ...exitParams, sweepMm: 4 });
    expect(r).toEqual({ status: 'free' });
  });

  it('the distal root follows its distal curve out; pulled straight, the curve holds it', () => {
    const { vol, part } = rootsOut(1);
    const arc = partArc(part, cej, axis);
    expect(arc).not.toBeNull();
    // Radius of curvature of the root (1.5 mm of distal curve over 12.5 mm): tens of mm.
    expect(1 / (arc?.k ?? 1)).toBeGreaterThan(30);
    expect(1 / (arc?.k ?? 1)).toBeLessThan(120);
    // Pulled along the long axis of the tooth (the way out along the curve itself heads for
    // the 37, a few degrees more mesial).
    const dir = axis;
    expect(exitPath(vol, part, dir, [], exitParams).status).toBe('blocked');
    const r = exitPath(vol, part, dir, [], { ...exitParams, arc });
    // Only the bone over the crown is left in the way (removed by the ostectomy), if anything.
    if (r.status === 'blocked') expect(r.by).toBe('bone');
    const free = exitPath(vol, part, dir, [], { ...exitParams, arc, ignoreBone: true });
    expect(free).toEqual({ status: 'free' });
  });

  it('the mesial root: the 37 holds it on the tooth axis, a pull tilted 20° distally frees it', () => {
    const { vol, part } = rootsOut(-1);
    const arc = partArc(part, cej, axis);
    const m: Vec3 = [axis[1], -axis[0], 0];
    const tilted = (deg: number): Vec3 => {
      const r = (deg * Math.PI) / 180;
      return [0, 1, 2].map((q) => Math.cos(r) * axis[q]! + Math.sin(r) * m[q]!) as Vec3;
    };
    const bone = { ...exitParams, arc, ignoreBone: true };
    const straight = exitPath(vol, part, tilted(0), [], bone);
    expect(straight.status === 'blocked' && straight.by).toBe('tooth37');
    expect(exitPath(vol, part, tilted(20), [], bone)).toEqual({ status: 'free' });
  });
});
