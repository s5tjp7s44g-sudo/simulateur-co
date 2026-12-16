import { describe, expect, it } from 'vitest';
import toolsJson from '../../content/tools.json';
import { BURS, ELEVATORS, FORCEPS, SOFT_TOOLS, ToolState } from '../../src/tools/ToolState';

const deg = (r: number) => (r * 180) / Math.PI;

describe('ToolState tilt', () => {
  it('is limited by the instrument, and each instrument keeps its own tilt', () => {
    const t = new ToolState(0.6);
    t.toolId = 'fissure';
    t.setTilt(1.2, 0); // ≈ 69°, allowed on the contra-angle (90°)
    expect(deg(t.tiltAngle)).toBeCloseTo(68.75, 1);
    t.toolId = 'elevator-straight';
    t.clampTilt();
    // Straight instruments are held inclined by default (handle towards the bottom of the screen).
    expect(deg(t.tiltAngle)).toBeCloseTo(20, 5);
    expect(t.tilt[1]).toBeLessThan(0);
    t.setTilt(1.2, 0);
    expect(deg(t.tiltAngle)).toBeCloseTo(30, 5);
    t.toolId = 'fissure';
    expect(deg(t.tiltAngle)).toBeCloseTo(68.75, 1);
    // Straight handpiece: 30° at most.
    t.handpieceId = 'straight';
    t.clampTilt();
    expect(deg(t.tiltAngle)).toBeCloseTo(30, 5);
  });

  it('goes back to the default tilt with "Redresser"', () => {
    const t = new ToolState(0.6);
    t.toolId = 'ball-1.4';
    expect(t.tiltAngle).toBe(0); // contra-angle: no default tilt
    t.setTilt(0.3, 0.2);
    t.resetTilt();
    expect(t.tiltAngle).toBe(0);
    t.handpieceId = 'straight';
    expect(deg(t.tiltAngle)).toBeCloseTo(20, 5);
  });

  it('gives the instrument geometry: bur out of the head, or blade + shaft', () => {
    const t = new ToolState(0.6);
    expect(t.geometry).toBeNull();
    t.toolId = 'fissure';
    expect(t.geometry).toMatchObject({ reachMm: 11, handle: 'perpendicular', headRadiusMm: 5 });
    t.handpieceId = 'straight';
    expect(t.geometry).toMatchObject({ handle: 'axial', headRadiusMm: 4 });
    t.toolId = 'syndesmotome-straight';
    expect(t.geometry).toMatchObject({ reachMm: 20, handle: 'axial', headRadiusMm: 0 });
  });

  it('mandibular forceps: the handle at right angles to the beaks (Binya, question 70)', () => {
    const t = new ToolState(0.6);
    t.toolId = 'forceps-roots';
    // Beaks (10 mm) along the axis up to the joint (2 mm on), the handle leaves it sideways.
    expect(t.geometry).toMatchObject({ reachMm: 12, handle: 'perpendicular', headRadiusMm: 0 });
    expect(t.geometry!.handleRiseRad).toBeGreaterThan(0);
  });
});

describe('soft-tissue instruments', () => {
  it('three soft-tissue instruments, each sourced, with free shortcuts', () => {
    expect(SOFT_TOOLS.map((t) => [t.id, t.role, t.shortcut])).toEqual([
      ['scalpel-15', 'incision', 'b'],
      ['molt', 'elevation', 'd'],
      ['minnesota', 'retraction', 'e'],
    ]);
    const all = [...BURS, ...ELEVATORS, ...FORCEPS, ...SOFT_TOOLS].map((t) => t.shortcut);
    expect(new Set(all).size).toBe(all.length);
    for (const t of toolsJson.softTissue)
      for (const v of Object.values(t))
        if (v && typeof v === 'object' && 'value' in v) expect(v.source).toMatch(/\S/);
  });

  it('is exposed as ToolState.softTool', () => {
    const t = new ToolState(0.6);
    expect(t.softTool).toBeNull();
    t.toolId = 'molt';
    expect(t.softTool?.role).toBe('elevation');
  });
});
