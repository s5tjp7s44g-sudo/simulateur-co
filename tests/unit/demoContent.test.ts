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
  it('lists the steps of the reference gesture in order', () => {
    expect(demo.steps.map((s) => s.id)).toEqual([
      'flap-incision',
      'flap-elevation',
      'flap-retractor',
      'trough-buccal',
      'trough-distal',
      'buccal-bevel',
      'crown-way',
      'crown-section',
      'crown-fracture',
      'crown-luxation',
      'crown-extract',
      'roots-section',
      'distal-root-luxation',
      'distal-root-extract',
      'mesial-root-luxation',
      'mesial-root-extract',
    ]);
  });

  it('starts with the flap: incision, elevation, retractor (M3)', () => {
    const [cut, lift, hold] = demo.steps;
    expect([cut?.kind, lift?.kind, hold?.kind]).toEqual(['incise', 'elevate', 'retract']);
    expect([cut?.tool, lift?.tool, hold?.tool]).toEqual(['scalpel-15', 'molt', 'minnesota']);
    for (const s of [cut, lift, hold]) {
      // French captions: accented words, no English left in them.
      expect(s?.caption).toMatch(/[éèàç]/);
      expect(s?.source.trim()).not.toBe('');
      expect(s?.irrigation).toBe(false);
    }
    expect(cut?.source).toContain('Kumar 2014');
    expect(cut?.source).toContain('question 15');
    expect(lift?.source).toContain('10/12/2026');
    expect(lift?.source).toContain('décoller un peu en distal');
    expect(hold?.source).toContain('Pichler 2001');
    // The drilling starts after them, as before.
    expect(demo.steps[3]?.id).toBe('trough-buccal');
  });

  it('sources every clinical value', () => {
    const sourced: (Sourced<unknown> | undefined)[] = [
      demo.stallSeconds,
      ...Object.values(demo.animation),
    ];
    for (const s of demo.steps) {
      expect(s.source.trim()).not.toBe('');
      expect(s.title.trim()).not.toBe('');
      expect(s.caption.trim()).not.toBe('');
      sourced.push(s.lingualMarginMm, s.passDepthMm, s.widenOnBlock, s.exitConeDeg);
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
    expect(step('buccal-bevel').tool).toBe('ball-2.3');
    expect(step('buccal-bevel').forStep).toBe('crown-section');
    // The bone in the crown's way out is taken before the section (Binya, 9/12/2026), as wide
    // a cone as the crown's extraction looks in.
    expect(step('crown-way').kind).toBe('clear');
    expect(step('crown-way').tool).toBe('ball-2.3');
    expect(step('crown-way').exitConeDeg?.value).toBe(step('crown-extract').exitConeDeg?.value);
    expect(step('crown-section').tool).toBe('fissure');
    expect(step('roots-section').tool).toBe('fissure');
    expect(step('crown-fracture').tool).toBe('syndesmotome-straight');
    expect(step('crown-luxation').tool).toBe('elevator-straight');
    // The crown is already separated: forceps with fine beaks (question 49).
    expect(step('crown-extract').tool).toBe('forceps-roots');
    expect(step('crown-luxation').leverAt).toBe('crown-slot');
    // Held under the 37: the crown goes out buccally (question 67).
    expect(step('crown-extract').exitConeDeg?.value).toBe(90);
  });

  it('numbers the titles in order', () => {
    demo.steps.forEach((s, k) => expect(s.title.startsWith(`${k + 1}. `)).toBe(true));
    // The crown's extraction names the step that cleared its way out by its number.
    const way = demo.steps.indexOf(step('crown-way')) + 1;
    expect(step('crown-extract').caption).toContain(`à l'étape ${way}`);
    expect(step('crown-extract').source).toContain(`(étape ${way})`);
  });

  it('takes the distal root out first, then the mesial one (question 66)', () => {
    expect(step('distal-root-luxation').leverAt).toBe('distal-root');
    expect(step('distal-root-extract').root).toBe('distal');
    expect(step('mesial-root-luxation').leverAt).toBe('mesial-root');
    expect(step('mesial-root-extract').root).toBe('mesial');
    for (const id of ['distal-root-extract', 'mesial-root-extract'])
      expect(step(id).tool).toBe('forceps-roots');
  });
});
