/**
 * The virtual periodontal space where the straight elevator goes in (Binya, 9/12/2026, question
 * 69): around the cervical part of the roots, as thick as the blade, drawn with the bone.
 */
import { describe, expect, it } from 'vitest';
import params from '../../content/case-procedural.json';
import tools from '../../content/tools.json';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label, RENDER_GROUP_LABELS, RenderGroup } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { TOOTH38_LABELS } from '../../src/sim/fragments';
import { rootLeverPoint } from '../../src/demo/roots';
import { bladeSides } from '../../src/sim/luxation';
import { IGNORE_LIGAMENT } from '../../src/sim/raycast';
import { bladeFit } from '../../src/tools/instrumentPose';
import { axis, cej, info, volume } from './rootsCase';

const T8 = (params as unknown as Record<string, Record<string, { value: number }>>).tooth38!;
const space = T8.elevatorSpaceMm!.value;
const depth = T8.elevatorSpaceDepthMm!.value;
const spacing = T8.rootSpacingMm!.value;
const elevator = tools.elevators.find((e) => e.role === 'luxation')!;

const vol = new VoxelVolume(volume);
const h = vol.spacing;
const down: Vec3 = [-axis[0], -axis[1], -axis[2]];
const distal: Vec3 = [axis[1], -axis[0], 0];
const buccal: Vec3 = [0, 0, 1];
const at = (s: number, x: number, z = 0): Vec3 => [
  cej[0] + down[0] * s + distal[0] * x + buccal[0] * z,
  cej[1] + down[1] * s + distal[1] * x + buccal[1] * z,
  cej[2] + down[2] * s + distal[2] * x + buccal[2] * z,
];
const labelAt = (p: Vec3) => {
  const [i, j, k] = vol.worldToVoxel(p);
  return vol.labelAt(i, j, k);
};
/** Ligament crossed going distally from the distal face of the distal root, `s` mm down. */
function ligamentOutside(v: VoxelVolume, s: number): number {
  let last = -1;
  for (let x = spacing; x <= spacing + 6; x += h / 2)
    if (TOOTH38_LABELS[labelAt(at(s, x))]) last = x;
  let n = 0;
  for (let x = last + h / 2; x <= last + 3; x += h / 2) {
    const [i, j, k] = v.worldToVoxel(at(s, x));
    if (v.labelAt(i, j, k) === Label.Pdl38) n++;
  }
  return (n * h) / 2;
}

describe('virtual space for the elevator around the roots', () => {
  it('is as thick as the blade around the cervical part of the roots', () => {
    expect(space).toBeGreaterThanOrEqual(elevator.bladeThicknessMm.value);
    for (const s of [1, 3, depth - 1])
      expect(ligamentOutside(vol, s)).toBeGreaterThanOrEqual(space - h);
  });

  it('stays a thin ligament deeper down, towards the apex', () => {
    expect(ligamentOutside(vol, depth + 2.5)).toBeLessThanOrEqual(2 * h);
  });

  it('leaves the bone of the septum between the roots', () => {
    let bone = 0;
    for (let x = -spacing; x <= spacing; x += h / 2) {
      const l = labelAt(at(depth - 0.5, x));
      if (l === Label.Cortical || l === Label.Cancellous) bone++;
    }
    expect(bone).toBeGreaterThan(0);
  });

  it('is not seen: drawn with the bone', () => {
    expect(RENDER_GROUP_LABELS[RenderGroup.Bone]).toContain(Label.Pdl38);
  });

  it('lets the blade slide down beside the distal root, between the root and the bone', () => {
    // Crown taken out, and the bone over it milled (as in the demo): the distal root, in its
    // socket, is open above.
    const open = new VoxelVolume({
      ...volume,
      labels: volume.labels.slice(),
      density: volume.density.slice(),
    });
    for (let n = 0; n < open.labels.length; n++) {
      const l = open.labels[n] as number;
      const i = n % open.nx;
      const j = Math.floor(n / open.nx) % open.ny;
      const k = Math.floor(n / (open.nx * open.ny));
      const p = [i, j, k].map((c, q) => c * h + open.origin[q]! - cej[q]!);
      const s = p[0]! * down[0] + p[1]! * down[1] + p[2]! * down[2];
      const bone = l === Label.Cortical || l === Label.Cancellous;
      if ((TOOTH38_LABELS[l] && s < 0.5) || (bone && s < -1)) {
        open.labels[n] = Label.Air;
        open.density[n] = 0;
      }
    }
    const lever = rootLeverPoint(open, info.landmarks, 'distal');
    expect(lever).not.toBeNull();
    const w = elevator.bladeWidthMm.value;
    const t = elevator.bladeThicknessMm.value;
    const p = lever!.tip;
    const hard = bladeFit(open, p, down, buccal, w, t, 3);
    const fit = bladeFit(open, p, down, buccal, w, t, 3, IGNORE_LIGAMENT);
    expect(fit).not.toBeNull();
    const sunk = (q: Vec3) => (q[0] - cej[0]) * down[0] + (q[1] - cej[1]) * down[1];
    // Without the space, the blade rests on the crest; in it, it goes down along the root.
    expect(sunk(fit!.tip)).toBeGreaterThan(sunk(hard!.tip) + 2);
    expect(sunk(fit!.tip)).toBeGreaterThan(3);
    const sides = bladeSides(open, fit!.tip, down, fit!.dir, t, 1.25);
    expect(sides).toContain('tooth38');
    expect(sides).toContain('bone');
  });
});
