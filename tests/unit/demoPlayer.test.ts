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
  /** Where the instrument posed as `p` would rest on the matter (its entry). */
  restTip = (p: { tip: Vec3 }): Vec3 | null => p.tip;
  tools: string[] = [];
  extractCount = 0;
  extractResults: ('extracted' | 'bone')[] = [];
  private x0 = 0;
  private y0 = 0;
  /** Sideways kick of the hand when the bur is put down (mm along x), e.g. a tilt corrected. */
  pressKick = 0;
  burRadiusMm = () => 1;
  hand(): Vec3 {
    const rest = this.surface(this.px, this.py);
    return [this.px, this.py, this.pressed ? this.z0 + Math.min(this.depth, this.stopMm) : rest];
  }
  handTip = () => this.hand();
  drawnTip = () => this.drawn;
  axis = () => AX;
  toolAxisAt = () => AX;
  reachable = () => true;
  depthZero = (): Vec3 | null => (this.pressed ? [this.px, this.py, this.z0] : null);
  pointer = (): [number, number] => [this.px, this.py];
  project = (p: Vec3): [number, number] => [p[0], p[1]];
  tiltError = (): [number, number] => [
    this.wantTilt[0] - this.tilt[0],
    this.wantTilt[1] - this.tilt[1],
  ];
  selectTool = (id: string) => void this.tools.push(id);
  setIrrigation = () => {};
  setView = () => {};
  looks: Vec3[] = [];
  lookAlong = (a: Vec3) => void this.looks.push(a);
  fragments = () => 1;
  luxated = () => 0;
  partCentre = (): Vec3 | null => [0, 0, 0];
  bestPullPx = (): [number, number] | null => [0, -1];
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
    this.px = r.x;
    this.py = r.y;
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
