import { describe, expect, it, vi } from 'vitest';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { partArc } from '../../src/sim/extraction';
import { crownFrame } from '../../src/demo/paths';
import { crownBeforeSection, rootExit, rootLeverPoint } from '../../src/demo/roots';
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

  it('the blade lies along the root face, held as the hand comes where nothing stands over it', () => {
    // Over the mesial root stands the 37: the blade is tilted past it (next tests).
    const hand: Vec3 = [0.59, -0.73, -0.32];
    for (const root of ['distal'] as const) {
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

  it('mesial root (crown and distal root out): the blade comes in past the 37 over it', () => {
    // The 38 is tipped mesially: straight up from the mesial root stands the 37's distal bulge.
    const { vol } = rootsOut(1);
    const mesial = rootsOut(-1).part;
    for (let i = 0; i < mesial.density.length; i++)
      if (mesial.density[i]) {
        vol.labels[i] = volume.labels[i] as number;
        vol.density[i] = volume.density[i] as number;
      }
    const p = rootLeverPoint(vol, l, 'mesial')!;
    expect(p).not.toBeNull();
    expect(Math.abs(dot(p.axis, f.buccal))).toBeLessThan(1e-6); // along the buccal face
    expect(-dot(p.axis, f.axis)).toBeGreaterThan(Math.cos((30 * Math.PI) / 180)); // into the socket
    // Back along the blade, out of the wound: no 37 and no bone in the way.
    for (let s = 0; s <= 30; s += 0.25) {
      const q = p.tip.map((v, i) => v - p.axis[i]! * s) as Vec3;
      const [i, j, k] = vol.worldToVoxel(q);
      if (!vol.inBounds(i, j, k)) break;
      expect([Label.Tooth37, Label.Cortical, Label.Cancellous]).not.toContain(vol.labelAt(i, j, k));
    }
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

describe('the crown before its section', () => {
  it('is the 38 above the cervical plane, taken out of a copy of the volume', () => {
    const vol = new VoxelVolume(volume);
    const before = vol.density.slice();
    const c = crownBeforeSection(vol, l, { gapMm: 0.5 });
    expect(c.part.voxels).toBeGreaterThan(1000);
    // The volume itself is not changed.
    expect(vol.density).toEqual(before);
    let above = 0;
    let crownLeft = 0;
    const [nx, ny] = c.part.dims;
    for (let n = 0; n < c.part.density.length; n++) {
      if (!c.part.density[n]) continue;
      const i = n % nx;
      const j = Math.floor(n / nx) % ny;
      const k = Math.floor(n / (nx * ny));
      const w: Vec3 = [0, 1, 2].map(
        (q) => c.part.origin[q]! + [i, j, k][q]! * c.part.spacing,
      ) as Vec3;
      if (dot(sub(w, f.centre), f.axis) > 0.5 - 1e-9) above++;
      // Its seat in the copy is empty, the tooth there taken out.
      const idx = c.vol.index(...vol.worldToVoxel(w));
      if (c.vol.density[idx]) crownLeft++;
      expect([Label.Enamel38, Label.Dentin38, Label.Pulp38]).toContain(vol.labels[idx]);
    }
    expect(above).toBe(c.part.voxels);
    expect(crownLeft).toBe(0);
  });

  it('has a way out the 37 leaves free, before the section is cut (Binya, 9/12/2026)', () => {
    const vol = new VoxelVolume(volume);
    const c = crownBeforeSection(vol, l, { gapMm: 0.5 });
    const r = rootExit(c.vol, l, c.part, null, [], exitParams, { coneDeg: 90 });
    expect(r).not.toBeNull();
    expect(r!.lingualCortex * vol.spacing ** 3).toBeLessThan(0.1);
  });
});
