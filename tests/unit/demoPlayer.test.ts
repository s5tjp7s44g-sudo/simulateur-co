/**
 * Demo player: drives the joypad step by step (approach, press, sweep, release), stalls with a
 * reason when the controls cannot do the step, and widens the trough when the crown is blocked.
 * The host is a fake: the screen is the x/y plane (1 px = 1 mm), the bur goes in along +z.
 */
import { describe, expect, it } from 'vitest';
import { joystickStep, stickValue } from '../../src/input/joysticks';
import {
  DemoPlayer,
  type DemoHost,
  type DemoPaths,
  type DemoInputs,
  beaksFor,
} from '../../src/demo/DemoPlayer';
import type { DemoContent, DemoStep } from '../../src/demo/types';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import type { Pass } from '../../src/demo/paths';

const T = { movePxPerS: 240, tiltRadPerS: 0.5, deadZone: 0.15 };
const R = 60;
const pad = (raw: [number, number]) =>
  stickValue(raw[0] * R, raw[1] * R, { radiusPx: R, deadZone: T.deadZone });
const bounds = { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 };
const AX: Vec3 = [0, 0, 1];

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
});
const pass = (...tips: Vec3[]): Pass => ({ points: tips.map((tip) => ({ tip, axis: AX })) });

/** Fake App: pointer on the x/y plane, depth along z, the drawn bur follows the hand at 1 mm/s. */
class FakeHost implements DemoHost {
  vol = null as never;
  landmarks = { focus: [0, 0, 0] } as never;
  accessAxis = AX;
  px = 10;
  py = 10;
  pressed = false;
  depth = 0;
  /** Head stop: the hand cannot go deeper than this (mm). */
  stopMm = Infinity;
  drawn: Vec3 = [10, 10, 0];
  /** Height where the bur rests when not pressed (the matter's surface under the pointer). */
  surface: (x: number, y: number) => number = () => 0;
  /** Where the depth counts from: the rest height when the press began. */
  private z0 = 0;
  /** Joystick tilt, the tilt the step wants, and where tilting is possible (walls elsewhere). */
  tilt: [number, number] = [0, 0];
  wantTilt: [number, number] = [0, 0];
  canTilt: (x: number, y: number) => boolean = () => true;
  /** Hovering, the instrument can be there (off the jaw, the App refuses the move). */
  canHover: (x: number, y: number) => boolean = () => true;
  /** Where the instrument posed as `p` would rest on the matter (its entry). */
  restTip = (p: { tip: Vec3 }): Vec3 | null => p.tip;
  tools: string[] = [];
  /** Side of the turn of a lever (+1 right): where the screen leaves room. */
  turnSign?: () => 1 | -1;
  extractCount = 0;
  extractResults: ('extracted' | 'bone')[] = [];
  private x0 = 0;
  private y0 = 0;
  /** Sideways kick of the hand when the bur is put down (mm along x), e.g. a tilt corrected. */
  pressKick = 0;
  burRadiusMm = () => 1;
  burRadiusFor = () => 0.8;
  headFor = () => ({ reachMm: 11, radiusMm: 5.25, backMm: 3, frontMm: 1.5 });
  hand(): Vec3 {
    const rest = this.surface(this.px, this.py);
    return [this.px, this.py, this.pressed ? this.z0 + Math.min(this.depth, this.stopMm) : rest];
  }
  handTip: DemoHost['handTip'] = () => this.hand();
  drawnTip = () => this.drawn;
  axis = () => AX;
  toolAxisAt = () => AX;
  reachable = () => true;
  depthZero = (): Vec3 | null => (this.pressed ? [this.px, this.py, this.z0] : null);
  pointer = (): [number, number] => [this.px, this.py];
  gripAt: DemoHost['gripAt'] = () => null;
  project = (p: Vec3): [number, number] => [p[0], p[1]];
  tiltError = (): [number, number] => [
    this.wantTilt[0] - this.tilt[0],
    this.wantTilt[1] - this.tilt[1],
  ];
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
  bestPullPx = (): [number, number] | null => [0, -1];
  pullPx = (d: Vec3): [number, number] | null => [d[0], d[1]];
  currentPart: DemoHost['currentPart'] = () => null;
  extractions = () => ({
    count: this.extractCount,
    last: this.extractCount ? (this.extractResults[this.extractCount - 1] ?? 'extracted') : null,
  });
  errors = () => 0;
  /** One simulation step of the App with the inputs of the player. */
  apply(i: DemoInputs, dt: number): void {
    const r = joystickStep(
      { x: this.px, y: this.py },
      this.tilt,
      pad(i.move),
      pad(i.aim),
      dt,
      T,
      bounds,
    );
    if (i.action && !this.pressed) {
      r.x += this.pressKick;
      this.x0 = r.x;
      this.y0 = r.y;
      this.z0 = this.surface(r.x, r.y);
    }
    if (this.pressed || i.action || this.canHover(r.x, r.y)) {
      this.px = r.x;
      this.py = r.y;
    }
    if (this.canTilt(r.x, r.y)) this.tilt = r.tilt;
    this.pressed = i.action;
    this.depth = i.depthMm;
    if (
      this.pressed &&
      this.tools.at(-1)?.startsWith('forceps') &&
      Math.hypot(this.px - this.x0, this.py - this.y0) >= 30
    ) {
      this.extractCount++;
      this.x0 = Infinity;
    }
    const h = this.hand();
    const d = h.map((v, q) => v - this.drawn[q]!) as Vec3;
    const l = Math.hypot(...d);
    const k = Math.min(1, (1 * dt) / (l || 1));
    this.drawn = this.pressed ? (this.drawn.map((v, q) => v + d[q]! * k) as Vec3) : h;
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

  it('brings the bur back over the point when it slid sideways as it was put down', () => {
    const host = new FakeHost();
    host.pressKick = 0.3;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    run(host, p, 30, 1 / 60);
    expect(p.state.status).toBe('done');
  });

  it('takes a point above the surface as reached when the bur rests below it', () => {
    const host = new FakeHost();
    // Bur put down at z = 0; the point is 1 mm above (in the gingiva hidden by the flap).
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, -1], [3, 0, -1])]));
    run(host, p, 20, 1 / 60);
    expect(p.state.status).toBe('done');
  });

  it('lifts and puts the bur down again for a point higher than where the press began', () => {
    const host = new FakeHost();
    // A pit 2 mm deep at x < 10.5; the next point is 1 mm up, beside it.
    host.surface = (x) => (x < 10.5 ? 2 : 0);
    const B: Vec3 = [11, 10, 1];
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([10, 10, 3], B)]));
    let closest = Infinity;
    for (let t = 0; t < 30; t += 1 / 60) {
      host.apply(p.update(1 / 60), 1 / 60);
      if (host.pressed)
        closest = Math.min(closest, Math.hypot(...host.drawn.map((v, q) => v - B[q]!)));
    }
    expect(p.state.status).toBe('done');
    expect(closest).toBeLessThanOrEqual(0.3);
  });

  it('puts the bur down a little off the point when hovering cannot go closer, and steers there', () => {
    const host = new FakeHost();
    // Off the jaw past x = 0.3 (hovering): the last few tenths to the point are made pressed.
    host.canHover = (x) => x >= 0.3;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 30, 1 / 60, log);
    expect(log).toContain('press');
    expect(p.state.status).toBe('done');
  });

  it('takes the part with the forceps a millimetre off its centre when hovering cannot go closer', () => {
    const host = new FakeHost();
    // The beaks rest on the part 0.8 mm short of its centre (hovering stops there).
    host.canHover = (x) => x >= 0.8;
    host.px = 5;
    host.py = 0;
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots' })]),
      T,
      paths([]),
    );
    run(host, p, 30, 1 / 60);
    expect(p.state.status).toBe('done');
  });

  it('puts the instrument down when the walls stop the last few degrees of tilt', () => {
    const host = new FakeHost();
    host.wantTilt = [0.3, 0];
    // Tilting stops at 0.25 rad (3° short), over the point.
    host.canTilt = () => host.tilt[0] < 0.25;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 30, 1 / 60, log);
    expect(log).toContain('press');
  });

  it('takes the part with the handle a little off the right angle when the walls stop the tilt', () => {
    const host = new FakeHost();
    host.wantTilt = [0.3, 0];
    // The beaks stop tilting 0.2 rad (11°) short: still well across the way out.
    host.canTilt = () => host.tilt[0] < 0.1;
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots' })]),
      T,
      paths([]),
    );
    run(host, p, 30, 1 / 60);
    expect(p.state.status).toBe('done');
  });

  it('moves over the point first when the tilt is blocked where the bur is', () => {
    const host = new FakeHost();
    // Tilt 0.5 rad wanted; walls stop any tilt away from the point (x = 0).
    host.wantTilt = [0.5, 0];
    host.canTilt = (x) => Math.abs(x) < 1;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 30, 1 / 60, log);
    expect(log).toContain('press');
    expect(p.state.status).toBe('done');
  });

  it('moving over the point first, tilts there when hovering stops a few tenths short of it', () => {
    const host = new FakeHost();
    // Tilt blocked away from the point; hovering stops some 0.35 mm short of it (the blade on
    // the ligament round a root, the target inside it).
    host.wantTilt = [0.5, 0];
    host.canTilt = (x) => Math.abs(x) < 1;
    host.canHover = (x) => x >= 0.25;
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 30, 1 / 60, log);
    expect(log).toContain('press');
    expect(p.state.status).toBe('done');
  });

  it('tilts where the instrument will rest when the point itself is walled in', () => {
    const host = new FakeHost();
    // The point is in a groove (no tilt there); the instrument tilted as wanted rests at x = 5.
    host.wantTilt = [0.5, 0];
    host.canTilt = (x) => Math.abs(x - 5) < 1;
    host.restTip = () => [5, 0, 0];
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
    const log: string[] = [];
    run(host, p, 40, 1 / 60, log);
    expect(log).toContain('press');
    expect(p.state.status).toBe('done');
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
    // Each half second of turning breaks one bridge.
    let turning = 0;
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      apply(i, dt);
      turning = i.action && i.move[0] > 0 ? turning + dt : 0;
      if (turning > 0.5) {
        frag++;
        turning = 0;
      }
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

  it('turns the instrument to the side where the screen leaves room (narrow screens)', () => {
    const host = new FakeHost();
    // The pointer is near the right edge: the turn goes left (the sign does not matter to the
    // fracture, which counts the angle turned).
    host.turnSign = () => -1;
    let turned = 0;
    let fragments = 1;
    host.fragments = () => fragments;
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      apply(i, dt);
      if (i.action && i.move[0] < 0) turned += dt;
      if (turned > 0.5) fragments = 2;
    };
    const ps: DemoPaths = {
      ...paths([]),
      slot: () => ({ tip: [0, 0, 1], axis: AX }),
      bridge: () => null,
    };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'fracture', tool: 'syndesmotome-straight' })]),
      T,
      ps,
    );
    run(host, p, 30, 1 / 30);
    expect(p.state.status).toBe('done');
  });

  it('keeps the side of a turn once chosen, though the pointer crosses the middle of the screen', () => {
    const host = new FakeHost();
    // The side is where the pointer has room: it flips as the pointer goes over the middle.
    host.turnSign = () => (host.px > 5 ? -1 : 1);
    host.px = 8;
    let fragments = 1;
    host.fragments = () => fragments;
    let moved = 0;
    const apply = host.apply.bind(host);
    host.apply = (i, dt) => {
      apply(i, dt);
      if (i.action) moved = Math.max(moved, Math.abs(host.px - 8));
      if (moved > 60) fragments = 2;
    };
    const ps: DemoPaths = {
      ...paths([]),
      slot: () => ({ tip: [8, 0, 1], axis: AX }),
      bridge: () => null,
    };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'fracture', tool: 'syndesmotome-straight' })]),
      T,
      ps,
    );
    run(host, p, 30, 1 / 30);
    expect(p.state.status).toBe('done');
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

  it('luxate: on a root where hovering cannot tilt, aims the blade once it is in, then turns', () => {
    const host = new FakeHost();
    // Hovering, the blade rests on the ligament a few tenths off the point and cannot tilt
    // there; in (pressed), it tilts freely. The root comes loose with the blade as wanted.
    host.wantTilt = [0.5, 0];
    host.canTilt = () => host.pressed;
    host.canHover = (x) => x >= 0.25;
    host.luxated = () => (host.pressed && Math.abs(host.tilt[0] - 0.5) < 0.05 ? 1 : 0);
    const ps: DemoPaths = { ...paths([]), lever: () => ({ tip: [0, 0, 2], axis: AX }) };
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'luxate', tool: 'elevator-straight', leverAt: 'mesial-root' })]),
      T,
      ps,
    );
    run(host, p, 30, 1 / 60);
    expect(p.state.status).toBe('done');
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
    const pulls: Vec3[] = [];
    const px = host.pullPx;
    host.pullPx = (d: Vec3) => {
      pulls.push(d);
      return px(d);
    };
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
    const pulls: Vec3[] = [];
    const px = host.pullPx;
    host.pullPx = (d: Vec3) => {
      pulls.push(d);
      return px(d);
    };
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

  it('clears the way out with the ball even when the walls stop its tilt 11° short', () => {
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1], [1, 0, 1])],
    };
    const host = new FakeHost();
    host.wantTilt = [0.3, 0];
    host.canTilt = () => host.tilt[0] < 0.1;
    host.currentPart = () => ({ part: {} as never, arc: null, others: [], exit: {} as never });
    const log: string[] = [];
    const p = new DemoPlayer(
      host,
      content([step({ kind: 'extract', tool: 'forceps-roots', root: 'distal' })]),
      T,
      ps,
    );
    run(host, p, 30, 1 / 60, log);
    expect(log).toContain('sweep');
  });

  it('clearing a way out, leaves a point the instrument cannot get to and goes on', () => {
    const ps: DemoPaths = {
      ...paths([]),
      rootExit: () => ({ dir: [0, 1, 0], bone: [1], lingualCortex: 0 }),
      region: () => [pass([0, 0, 1]), pass([60, 0, 1])],
    };
    const host = new FakeHost();
    // Hovering cannot go past x = 30: the second pass is out of reach.
    host.canHover = (x) => x <= 30;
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
    host.canHover = (x) => x <= 30;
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
    host.canHover = (x) => x <= 30;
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

  it('off the matter, brings the pointer where it holds the handle over the point, not the tip', () => {
    // The pointer holds the handle: the tip is 20 px to its left on screen.
    const host = new FakeHost();
    host.px = 300;
    host.py = 300;
    host.handTip = () => null;
    host.gripAt = (tip: Vec3): [number, number] => [tip[0] + 20, tip[1]];
    const p = new DemoPlayer(host, content([step({})]), T, paths([pass([5, 5, 0])]));
    run(host, p, 4, 1 / 60);
    expect(Math.hypot(host.px - 25, host.py - 5)).toBeLessThan(2);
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
      host.px = 400;
      const p = new DemoPlayer(host, content([step({})]), T, paths([pass([0, 0, 2], [3, 0, 2])]));
      run(host, p, 1, dt);
      return { phase: p.state.phase, hand: host.hand() };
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
