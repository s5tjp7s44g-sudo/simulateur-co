import { describe, expect, it } from 'vitest';
import errors from '../../content/errors.json';
import { RuleEngine, type ErrorDef } from '../../src/rules/RuleEngine';
import type { DrillStepEvent } from '../../src/sim/events';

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
};
const make = () =>
  new RuleEngine(errors.errors as ErrorDef[], {
    ianMarginMm: 0.5,
    noIrrigationSeconds: 1,
    cooldownSeconds: 2,
    wrongBurMinMm3: 0.3,
    forbiddenHandpieces: new Set(['turbine']),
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
  it('AIR_TURBINE only when cutting with the turbine', () => {
    const eng = make();
    run(eng, { handpieceId: 'turbine', hardRemovedMm3: 0 }, 1);
    expect(eng.records).toHaveLength(0);
    run(eng, { handpieceId: 'turbine' }, 0.1, 1);
    expect(ids(eng)).toEqual(['AIR_TURBINE']);
  });
  it('NO_IRRIGATION after the dry-drilling threshold', () => {
    const eng = make();
    run(eng, { irrigation: false }, 0.9);
    expect(eng.records).toHaveLength(0);
    run(eng, { irrigation: false }, 0.2, 0.9);
    expect(ids(eng)).toEqual(['NO_IRRIGATION']);
  });
  it('WRONG_BUR: ball bur in the tooth, after the volume threshold', () => {
    const eng = make();
    // 0.005 mm³ per step: 0.25 mm³ in 50 steps, under the threshold.
    run(eng, { boneRemovedMm3: 0, toothRemovedMm3: 0.005 }, 50 / 60);
    expect(ids(eng)).toEqual([]);
    run(eng, { boneRemovedMm3: 0, toothRemovedMm3: 0.005 }, 0.5, 1);
    expect(ids(eng)).toEqual(['WRONG_BUR']);
  });
  it('WRONG_BUR: fissure bur in bone; fissure in tooth is fine', () => {
    const eng = make();
    run(eng, { burId: 'fissure', burTissue: 'dent', boneRemovedMm3: 0, toothRemovedMm3: 0.02 }, 2);
    expect(ids(eng)).toEqual([]);
    run(eng, { burId: 'fissure', burTissue: 'dent', boneRemovedMm3: 0.02 }, 1, 2);
    expect(ids(eng)).toEqual(['WRONG_BUR']);
  });
  it('WRONG_BUR: brief grazes separated by pauses do not add up', () => {
    const eng = make();
    for (let k = 0; k < 5; k++) {
      run(eng, { boneRemovedMm3: 0, toothRemovedMm3: 0.01 }, 0.1, k * 3);
      run(eng, {}, 2.5, k * 3 + 0.1);
    }
    expect(ids(eng)).toEqual([]);
  });
});
