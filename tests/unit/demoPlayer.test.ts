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
  landmarks = null as never;
  accessAxis = AX;
  px = 10;
  py = 10;
  pressed = false;
  depth = 0;
  /** Head stop: the hand cannot go deeper than this (mm). */
  stopMm = Infinity;
  drawn: Vec3 = [10, 10, 0];
  tools: string[] = [];
  extractCount = 0;
  extractResults: ('extracted' | 'bone')[] = [];
  private x0 = 0;
  private y0 = 0;
  burRadiusMm = () => 1;
  hand(): Vec3 {
    return [this.px, this.py, this.pressed ? Math.min(this.depth, this.stopMm) : 0];
  }
  handTip = () => this.hand();
  drawnTip = () => this.drawn;
  axis = () => AX;
  depthZero = (): Vec3 | null => (this.pressed ? [this.px, this.py, 0] : null);
  pointer = (): [number, number] => [this.px, this.py];
  project = (p: Vec3): [number, number] => [p[0], p[1]];
  tiltError = (): [number, number] => [0, 0];
  selectTool = (id: string) => void this.tools.push(id);
  setIrrigation = () => {};
  setView = () => {};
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
      [0, 0],
      pad(i.move),
      pad(i.aim),
      dt,
      T,
      bounds,
    );
    if (i.action && !this.pressed) {
      this.x0 = r.x;
      this.y0 = r.y;
    }
    this.px = r.x;
    this.py = r.y;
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
