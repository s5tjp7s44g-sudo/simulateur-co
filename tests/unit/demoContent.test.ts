import { describe, expect, it } from 'vitest';
import demoJson from '../../content/demo.json';
import toolsJson from '../../content/tools.json';
import type { DemoContent, Sourced } from '../../src/demo/types';

const demo = demoJson as DemoContent;
const step = (id: string) => demo.steps.find((s) => s.id === id)!;

/** Every id of an instrument in content/tools.json, whatever its family. */
function toolIds(): Set<string> {
  const ids = new Set<string>();
  for (const list of Object.values(toolsJson as Record<string, unknown>))
    if (Array.isArray(list))
      for (const t of list) if (t && typeof t === 'object' && 'id' in t) ids.add(String(t.id));
  return ids;
}

describe('demo content', () => {
  it('lists the seven steps of the reference gesture in order', () => {
    expect(demo.steps.map((s) => s.id)).toEqual([
      'trough-buccal',
      'trough-distal',
      'crown-section',
      'crown-fracture',
      'crown-luxation',
      'crown-extract',
      'roots-section',
    ]);
  });

  it('sources every clinical value', () => {
    const sourced: (Sourced<unknown> | undefined)[] = [demo.stallSeconds];
    for (const s of demo.steps) {
      expect(s.source.trim()).not.toBe('');
      expect(s.title.trim()).not.toBe('');
      expect(s.caption.trim()).not.toBe('');
      sourced.push(s.lingualMarginMm, s.passDepthMm, s.widenOnBlock);
    }
    for (const v of sourced) if (v) expect(v.source.trim()).not.toBe('');
  });

  it('keeps 1 mm on the crown and cuts the roots through', () => {
    expect(step('crown-section').lingualMarginMm?.value).toBe(1);
    expect(step('roots-section').lingualMarginMm).toBeUndefined();
  });

  it('uses only known instruments', () => {
    const ids = toolIds();
    for (const s of demo.steps) expect(ids.has(s.tool)).toBe(true);
    expect(step('trough-buccal').tool).toBe('ball-2.3');
    expect(step('trough-distal').tool).toBe('ball-2.3');
    expect(step('crown-section').tool).toBe('fissure');
    expect(step('roots-section').tool).toBe('fissure');
    expect(step('crown-fracture').tool).toBe('syndesmotome-straight');
    expect(step('crown-luxation').tool).toBe('elevator-straight');
    expect(step('crown-extract').tool).toBe('forceps-third-molar');
  });
});
