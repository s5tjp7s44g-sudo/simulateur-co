import { describe, expect, it, vi } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { partArc } from '../../src/sim/extraction';
import { crownFrame } from '../../src/demo/paths';
import { rootExit, rootLeverPoint } from '../../src/demo/roots';
import { axis, cej, exitParams, info, rootsOut, volume } from './rootsCase';

vi.setConfig({ testTimeout: 120_000 });

const l = info.landmarks;
const f = crownFrame(l);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const label = (vol: VoxelVolume, p: Vec3) => vol.labelAt(...vol.worldToVoxel(p));

describe('elevator point for a root', () => {
  const vol = new VoxelVolume(volume);
  it('distal root: just off its distal face, bone behind, below the cervical plane', () => {
    const p = rootLeverPoint(vol, l, 'distal')!;
    expect(p).not.toBeNull();
    expect(dot(sub(p.tip, f.centre), f.axis)).toBeLessThan(-1); // below the cervical plane
    expect(dot(sub(p.tip, f.centre), f.distal)).toBeGreaterThan(2); // on the distal side
    expect(dot(p.axis, f.axis)).toBeCloseTo(-1); // down along the tooth
    // Tooth just mesial of it, bone within 1.5 mm distally.
    const back = label(vol, p.tip.map((v, q) => v - f.distal[q]! * 0.5) as Vec3);
    expect([Label.Dentin38, Label.Enamel38, Label.Pulp38]).toContain(back);
    let bone = false;
    for (let t = 0; t <= 1.5; t += 0.125) {
      const b = label(vol, p.tip.map((v, q) => v + f.distal[q]! * t) as Vec3);
      if (b === Label.Cortical || b === Label.Cancellous) bone = true;
    }
    expect(bone).toBe(true);
  });

  it('the blade lies along the root face, held as the hand comes (not tilted to the root)', () => {
    const hand: Vec3 = [0.59, -0.73, -0.32];
    for (const root of ['distal', 'mesial'] as const) {
      const p = rootLeverPoint(vol, l, root, { axisAt: () => hand })!;
      const face = root === 'distal' ? f.distal : f.buccal;
      expect(Math.abs(dot(p.axis, face))).toBeLessThan(1e-6); // along the face
      expect(dot(p.axis, f.axis)).toBeLessThan(0); // into the socket
      // As near the hand's own axis as the face allows.
      const k = dot(hand, face);
      const along = hand.map((v, q) => v - k * face[q]!) as Vec3;
      const n = Math.hypot(...along);
      expect(dot(p.axis, along) / n).toBeCloseTo(1, 5);
    }
  });

  it('mesial root: off its buccal face, on the mesial side (away from the 37)', () => {
    const p = rootLeverPoint(vol, l, 'mesial')!;
    expect(p).not.toBeNull();
    expect(dot(sub(p.tip, f.centre), f.distal)).toBeLessThan(0);
    expect(dot(sub(p.tip, f.centre), f.buccal)).toBeGreaterThan(1);
  });
});

describe('way out of a root', () => {
  it('distal root (mesial one in place): out without the lingual cortex, the 37 clear', () => {
    const { vol, part } = rootsOut(1);
    const other = rootsOut(-1).part;
    for (let i = 0; i < other.density.length; i++)
      if (other.density[i]) {
        vol.labels[i] = volume.labels[i] as number;
        vol.density[i] = volume.density[i] as number;
      }
    const r = rootExit(vol, l, part, partArc(part, cej, axis), [], exitParams)!;
    expect(r).not.toBeNull();
    // Practically none: under 0.1 mm³ (a few voxels where the way out grazes the crest).
    expect(r.lingualCortex * vol.spacing ** 3).toBeLessThan(0.1);
  });

  it('mesial root (distal one out): tipped distally into the free socket, no lingual cortex', () => {
    const { vol, part } = rootsOut(-1);
    const arc = partArc(part, cej, axis);
    const r = rootExit(vol, l, part, arc, [], exitParams)!;
    expect(r).not.toBeNull();
    expect(r.lingualCortex * vol.spacing ** 3).toBeLessThan(0.1);
    // Tipped towards the distal side of its own way out (the 37 is mesial).
    expect(dot(sub(r.dir, arc!.exit), f.distal)).toBeGreaterThan(0.1);
  });
});
