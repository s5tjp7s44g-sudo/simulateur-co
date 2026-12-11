import { describe, expect, it } from 'vitest';
import errors from '../../content/errors.json';
import { RuleEngine, type ErrorDef } from '../../src/rules/RuleEngine';
import type { ContactStepEvent, DrillStepEvent } from '../../src/sim/events';
import { Reminders } from '../../src/rules/Reminders';

const base: DrillStepEvent = {
  t: 0,
  position: [0, 0, 0],
  burId: 'ball-2.3',
  handpieceId: 'contra-angle',
  irrigation: true,
  force: 0.5,
  hardRemovedMm3: 0.01,
  boneRemovedMm3: 0.01,
  toothRemovedMm3: 0,
  burTissue: 'os',
  minDist37: 5,
  minDistCanal: 5,
  watchHits: 0,
};
const make = () =>
  new RuleEngine(errors.errors as ErrorDef[], {
    ianMarginMm: 0.5,
    noIrrigationSeconds: 1,
    cooldownSeconds: 2,
    dryGapSeconds: 0.3,
  });
const run = (eng: RuleEngine, ev: Partial<DrillStepEvent>, seconds: number, t0 = 0) => {
  for (let t = t0; t < t0 + seconds; t += 1 / 60) eng.onDrillStep({ ...base, ...ev, t }, 1 / 60);
};
const ids = (eng: RuleEngine) => eng.records.map((r) => r.id);

describe('RuleEngine (M1 errors)', () => {
  it('records nothing for a safe, irrigated gesture', () => {
    const eng = make();
    run(eng, {}, 5);
    expect(eng.records).toHaveLength(0);
  });
  it('IAN_CONTACT within the margin, once per episode', () => {
    const eng = make();
    run(eng, { minDistCanal: 0.3 }, 1);
    expect(ids(eng)).toEqual(['IAN_CONTACT']);
    run(eng, {}, 3, 1); // episode ends
    run(eng, { minDistCanal: -0.1 }, 0.5, 4);
    expect(ids(eng)).toEqual(['IAN_CONTACT', 'IAN_CONTACT']);
    expect(eng.records[0]!.severity).toBe('critique');
  });
  it('ADJACENT_TOOTH on contact with the 37', () => {
    const eng = make();
    run(eng, { minDist37: -0.05 }, 0.2);
    expect(ids(eng)).toEqual(['ADJACENT_TOOTH']);
  });
  it('no irrigation error any more: irrigation is always on (Binya, 8/12/2026)', () => {
    const eng = make();
    run(eng, { irrigation: false }, 5);
    expect(eng.records).toHaveLength(0);
  });
  it('LINGUAL_PLATE_PERFORATION when the bur cuts the outer lingual cortex', () => {
    const eng = make();
    run(eng, { watchHits: 1 }, 0.1);
    expect(ids(eng)).toEqual(['LINGUAL_PLATE_PERFORATION']);
  });
  it('LINGUAL_SECTION_THROUGH when the section reaches the lingual face of the 38', () => {
    const eng = make();
    run(eng, { watchHits: 2 }, 0.1);
    expect(ids(eng)).toEqual(['LINGUAL_SECTION_THROUGH']);
  });
  it('IAN_COMPRESSION is not an error any more (removed by Binya)', () => {
    const def = (errors.errors as ErrorDef[]).find((d) => d.id === 'IAN_COMPRESSION');
    expect(def?.active).toBe(false);
  });
  it('drilling the wrong tissue is never recorded as an error', () => {
    const eng = make();
    run(eng, { boneRemovedMm3: 0, toothRemovedMm3: 0.02 }, 5);
    expect(eng.records).toHaveLength(0);
  });
});

describe('Reminders (wrong bur: reminder, not an error)', () => {
  const mk = () => new Reminders({ wrongBurSeconds: 2, repeatSeconds: 30, resetAfterSeconds: 2 });
  const go = (r: Reminders, ev: Partial<DrillStepEvent>, seconds: number, t0 = 0) => {
    for (let t = t0; t < t0 + seconds; t += 1 / 60) r.onDrillStep({ ...base, ...ev, t }, 1 / 60);
  };
  const ballInTooth = { boneRemovedMm3: 0, toothRemovedMm3: 0.01 };
  it('ball bur in the tooth: reminder after the drilling time', () => {
    const r = mk();
    go(r, ballInTooth, 1.9);
    expect(r.records).toHaveLength(0);
    go(r, ballInTooth, 0.3, 1.9);
    expect(r.records.map((x) => x.id)).toEqual(['WRONG_BUR']);
  });
  it('fissure bur in bone: reminder; fissure in tooth: none', () => {
    const r = mk();
    go(r, { burTissue: 'dent', boneRemovedMm3: 0, toothRemovedMm3: 0.01 }, 5);
    expect(r.records).toHaveLength(0);
    go(r, { burTissue: 'dent', boneRemovedMm3: 0.01 }, 2.5, 5);
    expect(r.records).toHaveLength(1);
  });
  it('grazing the tooth during ostectomy does not count', () => {
    const r = mk();
    go(r, { boneRemovedMm3: 0.02, toothRemovedMm3: 0.005 }, 10);
    expect(r.records).toHaveLength(0);
  });
  it('short bursts separated by pauses restart the count', () => {
    const r = mk();
    for (let k = 0; k < 5; k++) go(r, ballInTooth, 1, k * 4);
    expect(r.records).toHaveLength(0);
  });
  it('not repeated before the minimal delay', () => {
    const r = mk();
    go(r, ballInTooth, 20);
    expect(r.records).toHaveLength(1);
    go(r, ballInTooth, 15, 20);
    expect(r.records).toHaveLength(2);
  });
});

describe('Luxation reminder (M2b)', () => {
  it('is recorded as a reminder, never as an error', () => {
    const seen: string[] = [];
    const rem = new Reminders(
      { wrongBurSeconds: 10, repeatSeconds: 30, resetAfterSeconds: 2 },
      (r) => seen.push(r.id),
    );
    rem.record('LUXATION_RISKS', 12, [0, 0, 0]);
    expect(seen).toEqual(['LUXATION_RISKS']);
    expect(rem.records[0]).toMatchObject({ id: 'LUXATION_RISKS', t: 12 });
  });
  it('the luxation errors are not detected (simplified luxation, Binya)', () => {
    for (const id of ['DISPLACEMENT_SUBMANDIBULAR', 'ROOT_FRACTURE', 'IAN_COMPRESSION']) {
      expect((errors.errors as ErrorDef[]).find((d) => d.id === id)?.active).toBe(false);
    }
  });
});

describe('RuleEngine (M3 soft-tissue errors)', () => {
  const contact: ContactStepEvent = {
    t: 0,
    position: [0, 0, 0],
    toolId: 'scalpel',
    lingualNerve: false,
    lingualIncision: false,
    lingualRetractor: false,
    flapTear: false,
  };
  const runContact = (eng: RuleEngine, ev: Partial<ContactStepEvent>, n: number, t0 = 0) => {
    for (let i = 0; i < n; i++) eng.onContactStep({ ...contact, ...ev, t: t0 + i / 60 });
  };
  it.each([
    ['lingualNerve', 'LINGUAL_NERVE'],
    ['lingualIncision', 'LINGUAL_INCISION'],
    ['lingualRetractor', 'LINGUAL_RETRACTOR'],
    ['flapTear', 'FLAP_TEAR'],
  ] as const)('each soft-tissue error once per episode: %s', (flag, id) => {
    const eng = make();
    runContact(eng, { [flag]: true }, 60);
    expect(ids(eng)).toEqual([id]);
  });
  it('records nothing when no flag is set', () => {
    const eng = make();
    runContact(eng, {}, 60);
    expect(eng.records).toHaveLength(0);
  });
  it('LINGUAL_NERVE and LINGUAL_PLATE_PERFORATION can both be recorded', () => {
    const eng = make();
    run(eng, { watchHits: 1 }, 0.1);
    runContact(eng, { lingualNerve: true }, 5, 0.2);
    expect(ids(eng)).toEqual(['LINGUAL_PLATE_PERFORATION', 'LINGUAL_NERVE']);
  });
});
