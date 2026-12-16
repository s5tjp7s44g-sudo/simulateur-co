import { describe, expect, it } from 'vitest';
import { BurRenderer } from '../../src/render/BurRenderer';
import { HandpieceRenderer } from '../../src/render/HandpieceRenderer';

const ball = { kind: 'ball', radius: 1.15, length: 0 } as const;
const pose = { tip: [0, 0, 0], axis: [0, 0, -1] } as {
  tip: [number, number, number];
  axis: [number, number, number];
};

describe('drilling indicator (Binya, 8/12/2026)', () => {
  it('turns the bur orange only while it cuts', () => {
    const r = new BurRenderer();
    r.update(ball, pose, true, 10, false);
    const idle = r.colorHex;
    r.update(ball, pose, true, 10, true);
    expect(r.colorHex).not.toBe(idle);
    expect(r.colorHex).toBe(0xff8a1f);
    r.update(ball, pose, true, 10, false);
    expect(r.colorHex).toBe(idle);
  });

  it('draws the contra-angle more opaque than before (0.4 held, 0.22 resting)', () => {
    const h = new HandpieceRenderer();
    const v = {
      head: [0, 0, 10] as [number, number, number],
      axis: [0, 0, -1] as [number, number, number],
      handle: [0, 1, 0] as [number, number, number],
      kind: 'perpendicular' as const,
      headRadiusMm: 5,
      headLengthMm: 10,
    };
    h.update(v, true);
    expect(h.opacity).toBeGreaterThanOrEqual(0.6);
    h.update(v, false);
    expect(h.opacity).toBeGreaterThanOrEqual(0.4);
  });
});
