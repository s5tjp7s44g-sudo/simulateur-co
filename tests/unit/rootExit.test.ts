import { describe, expect, it } from 'vitest';
import { exitPath, partArc } from '../../src/sim/extraction';
import { axis, cej, exitParams, rootsOut } from './rootsCase';
import type { Vec3 } from '../../src/anatomy/caseFormat';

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
