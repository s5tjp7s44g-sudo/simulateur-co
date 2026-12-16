/**
 * Demo player, played as an animation: it holds the instrument in the volume's frame (approach,
 * press, sweep, release), stalls with a reason when the step cannot be done, and widens the
 * trough when the crown is blocked. The host is a fake: the bur goes in along +z, the drawn bur
 * follows the hand at 1 mm/s while pressed.
 */
import { describe, expect, it } from 'vitest';
import {
  DemoPlayer,
  type DemoHost,
  type DemoPaths,
  type DemoInputs,
  type HandPose,
  beaksFor,
} from '../../src/demo/DemoPlayer';
import type { DemoContent, DemoStep } from '../../src/demo/types';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import type { Pass } from '../../src/demo/paths';

const T = { moveMmPerS: 20, tiltRadPerS: 2, turnDegPerS: 60 };
const AX: Vec3 = [0, 0, 1];
const anim = {
  moveMmPerS: { value: 20, source: 'x' },
  tiltDegPerS: { value: 115, source: 'x' },
  turnDegPerS: { value: 60, source: 'x' },
  dwellS: { value: 0, source: 'x' },
};

const step = (over: Partial<DemoStep>): DemoStep => ({
  id: 's',
  kind: 'trough',
  title: 't',
  caption: 'c',
  source: 'x',
  tool: 'ball-2.3',
  irrigation: true,
  view: 'access',
  arc: 'buccal',
  passDepthMm: { value: 1, source: 'x' },
  ...over,
});
const content = (steps: DemoStep[]): DemoContent => ({
  steps,
  stallSeconds: { value: 8, source: 'x' },
  animation: anim,
});
const pass = (...tips: Vec3[]): Pass => ({ points: tips.map((tip) => ({ tip, axis: AX })) });

/** Fake App: the drawn bur rests on the matter (z = surface) hovering, follows the hand pressed. */
class FakeHost implements DemoHost {
  vol = null as never;
  landmarks = {
    focus: [0, 0, 0],
    axis38: { point: [0, 0, 0], direction: [0, 0, 1] },
    flap: { intrasulcular: [], crest: [], release: [], mesialX: 0, hingeY: 0 },
  } as never;
  accessAxis = AX;
  pressed = false;
  hand: HandPose | null = null;
  /** Head stop: the drawn bur cannot go deeper than this (mm). */
  stopMm = Infinity;
  /** Where the drawn bur can get to, pressed (elsewhere it does not move). */
  canReach: (p: Vec3) => boolean = () => true;
  drawn: Vec3 = [10, 10, 0];
  /** Height of the matter's surface (it lies at z above it). */
  surface: (x: number, y: number) => number = () => 0;
  tools: string[] = [];
  extractCount = 0;
  extractResults: ('extracted' | 'bone')[] = [];
  /** Pulls made (one per press of the forceps). */
  pulls: Vec3[] = [];
  /** Lever turns that reached 20° (one per press, as the App). */
  turns = 0;
  private attempted = false;
  burRadiusMm = () => 1;
  burRadiusFor = () => 0.8;
  headFor = () => ({ reachMm: 11, radiusMm: 5.25, backMm: 3, frontMm: 1.5 });
  drawnTip = () => this.drawn;
  toolAxisAt = () => AX;
  reachable = () => true;
  selectTool = (id: string) => void this.tools.push(id);
  setIrrigation = () => {};
  setView = () => {};
  looks: Vec3[] = [];
  centres: (Vec3 | undefined)[] = [];
  lookAlong = (a: Vec3, at?: Vec3) => {
    this.looks.push(a);
    this.centres.push(at);
  };
  fragments = () => 1;
  luxated = () => 0;
  partCentre = (): Vec3 | null => [0, 0, 0];
  pullFor = (): Vec3 | null => [0, -1, 0];
  crownExit = () => ({ sweepMm: 12, blockFraction: 0.01, minBlockVoxels: 8, yieldBoneMm3: 12 });
  currentPart: DemoHost['currentPart'] = () => null;
  extractions = () => ({
    count: this.extractCount,
    last: this.extractCount ? (this.extractResults[this.extractCount - 1] ?? 'extracted') : null,
  });
  errors = () => 0;
  stripMm = 6;
  /** The flap reflected and held by the retractor (the App: retractor placed buccally). */
  ready = false;
  /** Calls of ensureFlapRaised (the App lifts the flap at once). */
  raised = 0;
  flapReady = () => this.ready;
  ensureFlapRaised = () => {
    this.raised++;
    this.ready = true;
  };
  /** One simulation step of the App with what the player holds. */
  apply(i: DemoInputs, dt: number): void {
    this.hand = i.pose;
    this.pressed = i.action;
    if (!i.action) this.attempted = false;
    else if (!this.attempted) {
      if (i.turnDeg >= 20) {
        this.attempted = true;
        this.turns++;
      }
      if (i.pull && this.tools.at(-1)?.startsWith('forceps')) {
        this.attempted = true;
        this.pulls.push(i.pull);
        this.extractCount++;
      }
    }
    if (!this.hand) return;
    const h = this.hand.tip;
    if (!this.pressed) {
      this.drawn = [h[0], h[1], Math.min(h[2], this.surface(h[0], h[1]))];
      return;
    }
    const goal: Vec3 = [h[0], h[1], Math.min(h[2], this.stopMm)];
    const d = goal.map((v, q) => v - this.drawn[q]!) as Vec3;
    const l = Math.hypot(...d);
    const k = Math.min(1, (1 * dt) / (l || 1));
    const next = this.drawn.map((v, q) => v + d[q]! * k) as Vec3;
    if (this.canReach(next)) this.drawn = next;
  }
}

function run(
  host: FakeHost,
  player: DemoPlayer,
  seconds: number,
  dt: number,
  log?: string[],
): void {
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    host.apply(player.update(dt), dt);
    const ph = player.state.phase;
    if (log && log.at(-1) !== ph) log.push(ph);
  }
}

const paths = (troughs: Pass[]): DemoPaths => ({
  trough: () => troughs,
  section: () => [],
  slot: () => null,
  point: () => null,
  remainder: () => 1,
  headRegion: () => [],
  region: () => [],
  bevel: (_v, region) => region,
  lever: () => null,
  rootExit: () => null,
  bridge: () => null,
  crown: () => ({ part: {} as never, vol: {} as never }),
  contact: () => [],
  incision: () => [],
  elevation: () => [],
  retractor: () => ({ tip: [0, 0, 1], axis: AX }),
});

/** The demo's first steps (M3): incision, elevation, retractor; then the drilling. */
const flapSteps = (): DemoStep[] => [
  step({ id: 'cut', kind: 'incise', tool: 'scalpel-15', irrigation: false }),
  step({ id: 'lift', kind: 'elevate', tool: 'molt', irrigation: false }),
  step({ id: 'hold', kind: 'retract', tool: 'minnesota', irrigation: false }),
  step({ id: 'a' }),
  step({ id: 'b' }),
  step({ id: 'c' }),
];

describe('demo player: the flap first (M3)', () => {
  it('skipTo(5) calls ensureFlapRaised', () => {
    const host = new FakeHost();
    const p = new DemoPlayer(host, content(flapSteps()), T, paths([]));
    p.skipTo(5);
    expect(host.raised).toBe(1);
  });

  it('skipTo(1) does not', () => {
    const host = new FakeHost();
    const p = new DemoPlayer(host, content(flapSteps()), T, paths([]));
    p.skipTo(1);
    p.skipTo(2);
    expect(host.raised).toBe(0);
  });

  it('retract stops with a why when flapReady stays false', () => {
    const host = new FakeHost();
    const p = new DemoPlayer(host, content([flapSteps()[2]!]), T, paths([]));
    run(host, p, 10, 1 / 60);
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toMatch(/écarteur/);
  });

  it('retract: one press at the retractor point, done once the flap is held', () => {
    const host = new FakeHost();
    const presses: Vec3[] = [];
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      if (i.action && !host.pressed && i.pose) {
        presses.push(i.pose.tip);
        host.ready = true;
      }
      apply(i, dt);
    };
    const ps = { ...paths([]), retractor: () => ({ tip: [4, 0, 1] as Vec3, axis: AX }) };
    const p = new DemoPlayer(host, content([flapSteps()[2]!]), T, ps);
    run(host, p, 10, 1 / 60);
    expect(p.state.status).toBe('done');
    expect(presses).toEqual([[4, 0, 1]]);
    expect(host.tools).toEqual(['minnesota']);
  });

  it('incise and elevate: the blade sweeps each pass pressed, at the sweep speed', () => {
    const host = new FakeHost();
    const pts: Vec3[] = Array.from({ length: 21 }, (_, k) => [k * 0.5, 0, 1]);
    let planned: number | null = null;
    const ps = {
      ...paths([]),
      incision: () => [{ points: pts.map((tip) => ({ tip, axis: AX })) }],
      elevation: (_v: never, _r: never, strip: number) => {
        planned = strip;
        return [{ points: pts.map((tip) => ({ tip, axis: AX })) }];
      },
    } as unknown as DemoPaths;
    const p = new DemoPlayer(host, content(flapSteps().slice(0, 2)), { ...T, sweepMmPerS: 5 }, ps);
    let prev: Vec3 | null = null;
    let fastest = 0;
    let pressedS = 0;
    for (let t = 0; t < 30 && p.state.status === 'playing'; t += 1 / 60) {
      const i = p.update(1 / 60);
      host.apply(i, 1 / 60);
      if (i.action && i.pose && prev)
        fastest = Math.max(fastest, Math.hypot(...i.pose.tip.map((v, q) => v - prev![q]!)));
      if (i.action) pressedS += 1 / 60;
      prev = i.action && i.pose ? i.pose.tip : null;
    }
    expect(p.state.status).toBe('done');
    expect(host.tools).toEqual(['scalpel-15', 'molt']);
    expect(planned).toBe(6);
    // 10 mm at 5 mm/s, twice: the hand never jumps along the pass.
    expect(fastest).toBeLessThanOrEqual(5 / 60 + 1e-9);
    expect(pressedS).toBeGreaterThan(3.9);
  });
});

describe('demo player', () => {
  it('goes through approach, press, sweep, release for one pass', () => {
    const host = new FakeHost();
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 20, 1 / 60, log);
    expect(log).toEqual(['approach', 'press', 'sweep', 'release', 'done']);
    expect(p.state.status).toBe('done');
  });

  it('travels lifted between two passes: out along the bur, over the next point, then in', () => {
    const host = new FakeHost();
    const p = new DemoPlayer(
      host,
      content([step({})]),
      T,
      paths([pass([0, 0, 1]), pass([10, 0, 1])]),
    );
    let lowestOnTheWay = Infinity;
    for (let t = 0; t < 30 && p.state.status === 'playing'; t += 1 / 60) {
      host.apply(p.update(1 / 60), 1 / 60);
      const h = host.hand?.tip;
      // Halfway between the two points, the hand is out of the matter (z < 0).
      if (h && h[0] > 4 && h[0] < 6) lowestOnTheWay = Math.min(lowestOnTheWay, -h[2]);
    }
    expect(p.state.status).toBe('done');
    expect(lowestOnTheWay).toBeGreaterThan(4);
  });

  it('lever: the blade stays where it went in and turns in degrees until the part moves', () => {
    const host = new FakeHost();
    let lux = 0;
    host.luxated = () => lux;
    const seen: { tip: Vec3; turn: number }[] = [];
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      apply(i, dt);
      if (i.action && i.pose) seen.push({ tip: i.pose.tip, turn: i.turnDeg });
      if (host.turns) lux = 1;
    };
    const ps: DemoPaths = { ...paths([]), slot: () => ({ tip: [1, 2, 3], axis: AX }) };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'luxate', tool: 'elevator-straight', leverAt: 'crown-slot' })]),
      T,
      ps,
    );
    run(host, p, 10, 1 / 60);
    expect(p.state.status).toBe('done');
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.every((x) => x.tip.join() === '1,2,3')).toBe(true);
    const turns = seen.map((x) => x.turn);
    expect(Math.max(...turns)).toBeGreaterThanOrEqual(20);
    expect(turns.every((v, k) => k === 0 || v >= turns[k - 1]!)).toBe(true);
  });

  it('looks along the section bur, the view turned as far as the mouth allows', () => {
    const host = new FakeHost();
    const tilted: Vec3 = [0, Math.sin(1.2), Math.cos(1.2)];
    const ps: DemoPaths = {
      ...paths([]),
      section: () => [{ points: [{ tip: [0, 0, 2], axis: tilted }] }],
    };
    const p = new DemoPlayer(host, content([step({ kind: 'section', tool: 'fissure' })]), T, ps);
    p.update(1 / 60);
    expect(host.looks).toEqual([tilted]);
  });

  it('bevel: takes the bone in the way of the head, the ball held along the section bur', () => {
    const host = new FakeHost();
    const tilted: Vec3 = [0, Math.sin(1.2), Math.cos(1.2)];
    const seen: { region?: number[]; axis?: Vec3; ends?: number } = {};
    const ps: DemoPaths = {
      ...paths([]),
      section: () => [
        { points: [{ tip: [0, 0, 1], axis: tilted }] },
        {
          points: [
            { tip: [0, 0, 5], axis: tilted },
            { tip: [1, 0, 5], axis: tilted },
          ],
        },
      ],
      headRegion: (_v, poses) => ((seen.ends = poses.length), [7, 8]),
      bevel: (_v, region, o) => ((seen.region = region), (seen.axis = o.axis), [...region, 9]),
      region: (_v, region, o) => [
        { points: region.map((n) => ({ tip: [n, 0, 2] as Vec3, axis: o.axis, ball: 1 })) },
      ],
    };
    const steps = [
      step({ kind: 'bevel', forStep: 'cut' }),
      step({ id: 'cut', kind: 'section', tool: 'fissure', plane: 'crown' }),
    ];
    const p = new DemoPlayer(host, content(steps), T, ps);
    p.update(1 / 60);
    expect(seen).toEqual({ ends: 2, region: [7, 8], axis: tilted });
    expect(host.looks).toEqual([tilted]);
    // Centred on the points of the bevel (the handle must stay on screen).
    expect(host.centres).toEqual([[8, 0, 2]]);
    // Held along the section bur: the points keep their own axis (no ball re-aimed by the hand).
    expect(p.plan[0]!.points.map((q) => q.ball)).toEqual([undefined, undefined, undefined]);
    expect(p.plan[0]!.points[2]!.axis).toEqual(tilted);
  });

  it('fracture: looks along the slot before the blade goes in', () => {
    const host = new FakeHost();
    const tilted: Vec3 = [0, Math.sin(1.2), Math.cos(1.2)];
    const ps: DemoPaths = { ...paths([]), slot: () => ({ tip: [1, 2, 3], axis: tilted }) };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'fracture', tool: 'syndesmotome-straight' })]),
      T,
      ps,
    );
    p.update(1 / 60);
    expect(host.looks).toEqual([tilted]);
    expect(host.centres).toEqual([[1, 2, 3]]);
  });

  it('fracture: turns the elevator again where a bridge still holds the crown to a root', () => {
    const host = new FakeHost();
    let frag = 1;
    host.fragments = () => frag;
    // Each turn of 20° breaks one bridge.
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      const before = host.turns;
      apply(i, dt);
      if (host.turns > before) frag++;
    };
    const at: Vec3[] = [
      [0, 0, 1],
      [4, 0, 1],
    ];
    const asked: number[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      slot: () => ({ tip: at[0]!, axis: AX }),
      bridge: () => {
        asked.push(frag);
        return frag <= at.length ? { tip: at[frag - 1]!, axis: AX } : null;
      },
    };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'fracture', tool: 'syndesmotome-straight' })]),
      T,
      ps,
    );
    run(host, p, 60, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(frag).toBe(3);
    // Asked where to go after each turn: the second turn goes where the bridge still holds.
    expect(asked).toContain(2);
    expect(asked).toContain(3);
  });

  it('roots section: nothing cut when the roots are already apart, the step says why', () => {
    let planned = 0;
    const ps: DemoPaths = {
      ...paths([]),
      section: () => {
        planned++;
        return [pass([0, 0, 1])];
      },
      bridge: () => null,
    };
    const host = new FakeHost();
    const p = new DemoPlayer(
      host,
      content([
        step({
          kind: 'section',
          tool: 'fissure',
          plane: 'roots',
          ifSeparated: 'Racines déjà séparées.',
        }),
      ]),
      T,
      ps,
    );
    p.update(1 / 30);
    expect(p.state.note).toBe('Racines déjà séparées.');
    run(host, p, 10, 1 / 30);
    expect(planned).toBe(0);
    expect(p.state.status).toBe('done');
  });

  it('luxate: the lever goes in the crown slot, or on a root, looking along the blade', () => {
    const tilted: Vec3 = [0, Math.sin(1.1), Math.cos(1.1)];
    const asked: string[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      slot: () => ({ tip: [1, 2, 3], axis: tilted }),
      lever: (_v, _l, root, o) => {
        asked.push(root);
        handAxis = o?.axisAt?.([4, 5, 6]);
        return { tip: [4, 5, 6], axis: AX };
      },
    };
    let handAxis: Vec3 | undefined;
    let host = new FakeHost();
    new DemoPlayer(
      host,
      content([step({ kind: 'luxate', tool: 'elevator-straight', leverAt: 'crown-slot' })]),
      T,
      ps,
    ).update(1 / 60);
    expect(host.looks).toEqual([tilted]);
    expect(host.centres).toEqual([[1, 2, 3]]);
    host = new FakeHost();
    new DemoPlayer(
      host,
      content([step({ kind: 'luxate', tool: 'elevator-straight', leverAt: 'distal-root' })]),
      T,
      ps,
    ).update(1 / 60);
    expect(asked[0]).toBe('distal');
    expect(host.centres).toEqual([[4, 5, 6]]);
    // The blade along the root, held as the hand comes there.
    expect(handAxis).toEqual(host.toolAxisAt());
  });

  it('root: takes the bone in its way with the ball, then pulls along its way out', () => {
    const dir: Vec3 = [0.6, 0.8, 0];
    const seen: { region?: number[]; axis?: Vec3 } = {};
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir, bone: [3, 4], lingualCortex: 0 }),
      region: (_v, region, o) => {
        seen.region = region;
        seen.axis = o.axis;
        return [pass([0, 0, 1], [1, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const pulls = host.pulls;
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(seen.region).toEqual([3, 4]);
    // The ball comes down the way the root will leave.
    expect(seen.axis).toEqual([-0.6, -0.8, -0]);
    expect(host.tools).toEqual(['forceps-roots', 'ball-2.3', 'forceps-roots']);
    expect(pulls.length).toBeGreaterThan(0);
    expect(pulls.every((d) => d === dir)).toBe(true);
    expect(p.state.exit).toEqual({ dir, boneVoxels: 2, lingualCortexVoxels: 0 });
  });

  it('crown: pulls along its way out, and clears that way again then pulls when bone holds it', () => {
    const dir: Vec3 = [0, 1, 0];
    let troughs = 0;
    let exits = 0;
    const ps: DemoPaths = {
      ...paths([]),
      trough: () => {
        troughs++;
        return [pass([0, 0, 1])];
      },
      // First no bone seen in the way; held all the same, the way is looked at again.
      rootExit: () => ({ dir, bone: exits++ ? [1, 2] : [], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1])],
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    host.extractResults = ['bone', 'extracted'];
    const pulls = host.pulls;
    const p = new DemoPlayer(
      host,
      content([
        step({
          id: 'crown-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          widenOnBlock: { value: true, source: 'x' },
        }),
      ]),
      T,
      ps,
    );
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(host.tools).toEqual(['forceps-roots', 'ball-2.3', 'forceps-roots']);
    expect(pulls.length).toBeGreaterThan(0);
    expect(pulls.every((d) => d === dir)).toBe(true);
    // Not the distal trough: the way out is cleared again with the ball (question 67).
    expect(troughs).toBe(0);
    expect(exits).toBe(2);
  });

  it('crown: held along its way out after three clearings, stops and says the way out stays blocked', () => {
    const dir: Vec3 = [0, 1, 0];
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir, bone: [1], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1])],
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    host.extractResults = ['bone', 'bone', 'bone', 'bone', 'bone'];
    const p = new DemoPlayer(
      host,
      content([
        step({
          id: 'crown-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          widenOnBlock: { value: true, source: 'x' },
        }),
      ]),
      T,
      ps,
    );
    run(host, p, 300, 1 / 30);
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toMatch(/chemin de sortie/);
  });

  it('root: held along its way out after three clearings, the stop names the root', () => {
    const dir: Vec3 = [0, 1, 0];
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir, bone: [1], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1])],
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    host.extractResults = ['bone', 'bone', 'bone', 'bone', 'bone'];
    const p = new DemoPlayer(
      host,
      content([
        step({
          id: 'mesial-root-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          root: 'mesial',
          widenOnBlock: { value: true, source: 'x' },
        }),
      ]),
      T,
      ps,
    );
    run(host, p, 300, 1 / 30);
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toMatch(/racine reste bloquée.*chemin de sortie/);
  });

  it('crown: takes the bone in its way out with the ball before the pull, and says how much', () => {
    const dir: Vec3 = [0, 1, 0];
    let regionAxis: Vec3 | undefined;
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir, bone: [1, 2, 3], lingualCortex: 0 }),
      region: (_v, _r, o) => {
        regionAxis = o.axis;
        return [pass([0, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([
        step({
          id: 'crown-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          widenOnBlock: { value: true, source: 'x' },
        }),
      ]),
      T,
      ps,
    );
    p.update(1 / 60);
    expect(p.state.exit).toEqual({ dir, boneVoxels: 3, lingualCortexVoxels: 0 });
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(regionAxis).toEqual([-0, -1, -0]);
    expect(host.tools).toEqual(['forceps-roots', 'ball-2.3', 'forceps-roots']);
  });

  it('crown: looks for its way out as far from its axis as the step allows (question 67)', () => {
    const cones: (number | undefined)[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: (_v, _l, _p, _a, _o, _x, o) => {
        cones.push(o?.coneDeg);
        return null;
      },
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    new DemoPlayer(
      host,
      content([
        step({
          id: 'crown-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          exitConeDeg: { value: 90, source: 'x' },
        }),
      ]),
      T,
      ps,
    ).update(1 / 60);
    expect(cones).toEqual([90]);
  });

  it('clearing a way out, leaves a point the instrument cannot get to and goes on', () => {
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1]), pass([60, 0, 1])],
    };
    const host = new FakeHost();
    // Hovering cannot go past x = 30: the second pass is out of reach.
    host.canReach = (q) => q[0] <= 30;
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
  });

  it('clearing a way out, gives up on a point out of reach within a few seconds', () => {
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => [pass([60, 0, 1]), pass([61, 0, 1]), pass([62, 0, 1]), pass([63, 0, 1])],
    };
    const host = new FakeHost();
    host.canReach = (q) => q[0] <= 30;
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    // Four points out of reach: with the 8 s of a stall each, this would take over 30 s.
    run(host, p, 20, 1 / 30);
    expect(p.state.status).toBe('done');
  });

  it('clearing a way out, plans only points the instrument can reach', () => {
    let reach: ((p: { tip: Vec3; axis: Vec3 }) => boolean) | undefined;
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: (_v, _r, o) => {
        reach = o.reachable;
        return [pass([0, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.reachable = ((q: { tip: Vec3 }) => q.tip[0] < 5) as never;
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    run(host, p, 2, 1 / 30);
    expect(reach?.({ tip: [9, 0, 0], axis: AX })).toBe(false);
    expect(reach?.({ tip: [1, 0, 0], axis: AX })).toBe(true);
  });

  it('clearing a way out, takes only the bone in that way (no room made for the head)', () => {
    let widened = false;
    let planned: number[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [5, 6], lingualCortex: 0 }),
      bevel: (_v, region) => {
        widened = true;
        return [...region, 99];
      },
      region: (_v, region) => {
        planned = region;
        return [pass([0, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    run(host, p, 2, 1 / 30);
    expect(widened).toBe(false);
    expect(planned).toEqual([5, 6]);
  });

  it('clearing a way out: no ball when the bone left in it yields to the luxation (question 68)', () => {
    let planned = 0;
    const ps: DemoPaths = {
      ...paths([]),
      // 3 voxels of 0.25 mm: 0.05 mm³, under the 1 mm³ that yields.
      rootExit: () => ({ dir: [0, 1, 0], bone: [5, 6, 7], lingualCortex: 0 }),
      region: () => {
        planned++;
        return [pass([0, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.vol = { spacing: 0.25 } as never;
    host.currentPart = () => ({
      part: {} as never,
      arc: null,
      others: [],
      exit: { sweepMm: 12, blockFraction: 0.01, minBlockVoxels: 8, yieldBoneMm3: 1 },
    });
    const p = new DemoPlayer(
      host,
      content([step({ id: 'crown-extract', kind: 'extract', tool: 'forceps-roots' })]),
      T,
      ps,
    );
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(planned).toBe(0);
    expect(host.tools).toEqual(['forceps-roots']);
  });

  it('clearing a way out: a root takes the ball where it reaches, though more bone yields (question 71)', () => {
    let planned = 0;
    const ps: DemoPaths = {
      ...paths([]),
      // 3 voxels of 1 mm: 3 mm³, under the 30 mm³ a root pushes aside, over the 1 mm³ of a crown.
      rootExit: () => ({ dir: [0, 1, 0], bone: [5, 6, 7], lingualCortex: 0 }),
      region: () => {
        planned++;
        return [pass([0, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.vol = { spacing: 1 } as never;
    host.currentPart = () => ({
      part: {} as never,
      arc: null,
      others: [],
      exit: {
        sweepMm: 12,
        blockFraction: 0.01,
        minBlockVoxels: 8,
        yieldBoneMm3: 30,
        millAboveMm3: 1,
      },
    });
    const p = new DemoPlayer(
      host,
      content([step({ id: 'mesial-root-extract', kind: 'extract', tool: 'forceps-roots' })]),
      T,
      ps,
    );
    run(host, p, 120, 1 / 30);
    expect(planned).toBe(1);
    expect(p.state.status).toBe('done');
  });

  it('clearing a way out again, holds the ball as the hand comes from the mouth', () => {
    const axes: (((p: Vec3) => Vec3) | undefined)[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [5, 6], lingualCortex: 0 }),
      region: (_v, _r, o) => {
        axes.push(o.axisAt);
        return [pass([axes.length, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    host.extractResults = ['bone', 'extracted'];
    const p = new DemoPlayer(
      host,
      content([
        step({
          id: 'crown-extract',
          kind: 'extract',
          tool: 'forceps-roots',
          widenOnBlock: { value: true, source: 'x' },
        }),
      ]),
      T,
      ps,
    );
    run(host, p, 200, 1 / 30);
    // First along the way out; then, the part still held, from the mouth (the ball cuts all round).
    expect(p.state.status).toBe('done');
    expect(axes.length).toBe(2);
    expect(axes[0]).toBeUndefined();
    expect(axes[1]?.([1, 2, 3])).toEqual(host.toolAxisAt());
  });

  it('clearing a way out, leaves the rest of a pass whose point is out of reach', () => {
    const far = pass(...Array.from({ length: 10 }, (_, k) => [60 + k, 0, 1] as Vec3));
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => [far, pass([0, 0, 1])],
    };
    const host = new FakeHost();
    host.canReach = (q) => q[0] <= 30;
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const log: string[] = [];
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    // Ten points out of reach in one pass: one wait, not ten.
    run(host, p, 8, 1 / 30, log);
    expect(log).toContain('press');
  });

  it('crown way: before the section, takes the bone in the way of the crown still in place', () => {
    const dir: Vec3 = [0, 1, 0];
    const seen: { gap?: number; cone?: number; region?: number[]; axis?: Vec3 } = {};
    const ps: DemoPaths = {
      ...paths([]),
      crown: (_v, _l, o) => ((seen.gap = o.gapMm), { part: {} as never, vol: {} as never }),
      rootExit: (_v, _l, _p, _a, _o, _x, o) => (
        (seen.cone = o?.coneDeg),
        { dir, bone: [1, 2, 3], lingualCortex: 0 }
      ),
      region: (_v, region, o) => {
        seen.region = region;
        seen.axis = o.axis;
        return [pass([0, 0, 1], [1, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.vol = { spacing: 1 } as never;
    // 3 mm³ in the way, over the 1 mm³ that yields here.
    host.crownExit = () => ({
      sweepMm: 12,
      blockFraction: 0.01,
      minBlockVoxels: 8,
      yieldBoneMm3: 1,
    });
    const steps = [
      step({ kind: 'clear', exitConeDeg: { value: 90, source: 'x' } }),
      step({ id: 'cut', kind: 'section', tool: 'fissure', plane: 'crown' }),
    ];
    const p = new DemoPlayer(host, content(steps), T, ps);
    const log: string[] = [];
    for (let t = 0; t < 60 && p.state.step === 0; t += 1 / 30) {
      host.apply(p.update(1 / 30), 1 / 30);
      if (log.at(-1) !== p.state.phase) log.push(p.state.phase);
    }
    expect(p.state.step).toBe(1);
    expect(log).toContain('sweep');
    // The crown starts past the slot of the section bur (its radius, 0.8 mm here).
    expect(seen.gap).toBe(0.8);
    expect(seen.cone).toBe(90);
    expect(seen.region).toEqual([1, 2, 3]);
    // The ball comes down the way the crown will leave.
    expect(seen.axis).toEqual([-0, -1, -0]);
    expect(new Set(host.tools)).toEqual(new Set(['ball-2.3']));
  });

  it('crown way: then runs the ball round the crown down to the junction', () => {
    const regions: number[][] = [];
    const seen: { r?: number; reach?: boolean } = {};
    const ps: DemoPaths = {
      ...paths([]),
      crown: () => ({ part: {} as never, vol: {} as never }),
      // The way out yields: only the bone against the crown is taken.
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: (_v, region) => (regions.push(region), []),
      contact: (_v, _l, o) => {
        seen.r = o.ballRadiusMm;
        seen.reach = o.reachable?.({ tip: [0, 0, 0], axis: [0, 0, 1] });
        return [pass([0, 0, 1], [1, 0, 1])];
      },
    };
    const host = new FakeHost();
    host.vol = { spacing: 0.25 } as never;
    const p = new DemoPlayer(host, content([step({ kind: 'clear' })]), T, ps);
    const log: string[] = [];
    run(host, p, 20, 1 / 30, log);
    expect(regions).toEqual([]);
    expect(seen.r).toBe(1);
    expect(seen.reach).toBe(true);
    expect(log).toContain('sweep');
    expect(new Set(host.tools)).toEqual(new Set(['ball-2.3']));
    expect(p.state.status).toBe('done');
  });

  it('crown way: the ball stays at each point round the crown long enough to cut', () => {
    const doneAt = (dwellS: number) => {
      const ps: DemoPaths = {
        ...paths([]),
        crown: () => ({ part: {} as never, vol: {} as never }),
        rootExit: () => null,
        contact: () => [pass([0, 0, 1], [0.2, 0, 1])],
      };
      const host = new FakeHost();
      host.vol = { spacing: 0.25 } as never;
      const p = new DemoPlayer(host, content([step({ kind: 'clear' })]), { ...T, dwellS }, ps);
      let t = 0;
      for (; t < 30 && p.state.status !== 'done'; t += 1 / 60) host.apply(p.update(1 / 60), 1 / 60);
      return t;
    };
    // Two points, each held 1 s once the drawn ball is there.
    expect(doneAt(1) - doneAt(0)).toBeGreaterThan(1.9);
  });

  it('crown way: says so and goes on when the bone in the way yields to the luxation', () => {
    let planned = 0;
    const ps: DemoPaths = {
      ...paths([]),
      crown: () => ({ part: {} as never, vol: {} as never }),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => (planned++, [pass([0, 0, 1])]),
    };
    const host = new FakeHost();
    host.vol = { spacing: 0.25 } as never;
    const p = new DemoPlayer(host, content([step({ kind: 'clear' })]), T, ps);
    p.update(1 / 30);
    expect(p.state.note).toMatch(/céder à la luxation/);
    run(host, p, 10, 1 / 30);
    expect(planned).toBe(0);
    expect(p.state.status).toBe('done');
  });

  it('root: stops with the reason when no way out is free', () => {
    const host = new FakeHost();
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'mesial' })]),
      T,
      paths([]),
    );
    run(host, p, 5, 1 / 30);
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toContain('racine');
  });

  it('bevel: nothing to do when the head has room', () => {
    const host = new FakeHost();
    const steps = [
      step({ kind: 'bevel', forStep: 'cut' }),
      step({ id: 'cut', kind: 'section', tool: 'fissure', plane: 'crown' }),
    ];
    const ps: DemoPaths = { ...paths([]), section: () => [pass([0, 0, 2])] };
    const p = new DemoPlayer(host, content(steps), T, ps);
    run(host, p, 2, 1 / 60);
    expect(p.state.step).toBe(1);
  });

  it('cuts what it can reach, then stops on the head of the contra-angle and says how much is left', () => {
    const host = new FakeHost();
    const ps: DemoPaths = {
      ...paths([]),
      section: (_v, _l, o) => {
        o.onShort?.(3);
        return [pass([0, 0, 2], [3, 0, 2])];
      },
    };
    const p = new DemoPlayer(host, content([step({ kind: 'section', tool: 'fissure' })]), T, ps);
    const log: string[] = [];
    run(host, p, 20, 1 / 60, log);
    expect(log).toContain('sweep');
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toContain('question 60');
    expect(p.state.why).toContain('3,0 mm');
  });

  it('section: goes on to the next pass without lifting when it starts where the last one ended', () => {
    const host = new FakeHost();
    const three = [pass([0, 0, 1], [3, 0, 1]), pass([3, 0, 2], [0, 0, 2]), pass([30, 0, 1])];
    const p = new DemoPlayer(host, content([step({ kind: 'section', tool: 'fissure' })]), T, {
      ...paths([]),
      section: () => three,
    });
    let downs = 0;
    for (let t = 0; t < 60; t += 1 / 60) {
      const was = host.pressed;
      host.apply(p.update(1 / 60), 1 / 60);
      if (host.pressed && !was) downs++;
    }
    expect(p.state.status).toBe('done');
    // Second pass chained (the bur stays down), third far away (put down again).
    expect(downs).toBe(2);
  });

  it('stalls with the head-stop reason when the bur cannot reach the depth', () => {
    const host = new FakeHost();
    host.stopMm = 0;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    run(host, p, 12, 1 / 60);
    expect(p.state.status).toBe('stalled');
    expect(p.state.why).toContain('question 60');
  });

  it('gives the same result whatever the frame rate', () => {
    const go = (dt: number) => {
      const host = new FakeHost();
      const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
      run(host, p, 1, dt);
      return { phase: p.state.phase, hand: host.hand?.tip ?? [0, 0, 0] };
    };
    const a = go(1 / 60);
    const b = go(1 / 6);
    expect(b.phase).toBe(a.phase);
    expect(Math.hypot(...a.hand.map((v, q) => v - b.hand[q]!))).toBeLessThan(0.1);
  });

  it('widens the trough distally when the crown is blocked by bone, at most 3 times', () => {
    const extract = step({
      id: 'crown-extract',
      kind: 'extract',
      tool: 'forceps-third-molar',
      widenOnBlock: { value: true, source: 'x' },
    });
    const widened: number[] = [];
    const ps: DemoPaths = {
      ...paths([]),
      trough: (_v, _l, o) => {
        widened.push(o.widenMm ?? 0);
        return [pass([0, 0, 1])];
      },
      section: () => [],
      slot: () => null,
      point: () => null,
      remainder: () => 1,
    };
    // Blocked twice, then out.
    let host = new FakeHost();
    host.extractResults = ['bone', 'bone', 'extracted'];
    let p = new DemoPlayer(host, content([extract]), T, ps);
    run(host, p, 120, 1 / 30);
    expect(p.state.status).toBe('done');
    expect(widened.length).toBe(2);
    expect(widened.every((w) => w > 0)).toBe(true);
    expect(host.tools.filter((t) => t === 'ball-2.3').length).toBe(2);
    // Always blocked: three widenings, then the step stalls.
    widened.length = 0;
    host = new FakeHost();
    host.extractResults = ['bone', 'bone', 'bone', 'bone', 'bone'];
    p = new DemoPlayer(host, content([extract]), T, ps);
    run(host, p, 200, 1 / 30);
    expect(widened.length).toBe(3);
    expect(p.state.status).toBe('stalled');
  });
});

describe('forceps beaks for a pull (mandibular forceps, question 70)', () => {
  const A: Vec3 = [0, 0, 1]; // access axis (into the mouth)
  const deg = (r: number) => (r * 180) / Math.PI;
  const angle = (a: Vec3, b: Vec3) =>
    deg(Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))));

  it('a way out towards the viewer: the beaks go in against it, the pull follows them', () => {
    const t = (6 * Math.PI) / 180;
    const dir: Vec3 = [Math.sin(t), 0, -Math.cos(t)];
    const b = beaksFor(A, dir);
    expect(angle(b, dir)).toBeCloseTo(180, 5);
  });

  it('a way out across the view: the beaks go in along the access axis, across the way out', () => {
    // The crown out to the buccal side (question 67): the beaks down onto it, pulled sideways.
    const dir: Vec3 = [1, 0, 0];
    const b = beaksFor(A, dir);
    expect(angle(b, A)).toBeCloseTo(0, 5);
    expect(angle(b, dir)).toBeCloseTo(90, 5);
  });
});
