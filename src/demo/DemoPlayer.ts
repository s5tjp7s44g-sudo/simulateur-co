/**
 * Player of the « Démo du geste » (design 2026-12-07, option A): step by step, it works the
 * joypad as a thumb would (move and aim sticks, depth, action button) so the App runs its normal
 * path. It never moves the instrument itself; it only selects the instrument, the irrigation and
 * the view, as the UI buttons do. Called once per simulation step, so the result does not depend
 * on the frame rate.
 */
import ui from '../../content/ui.json';
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import { aimStick, moveStick } from './controller';
import {
  lingualRemainderMm,
  sectionPasses,
  sectionSlot,
  troughPasses,
  troughPoint,
  type Pass,
  type PathPoint,
} from './paths';
import type { DemoContent, DemoStep } from './types';

export interface DemoInputs {
  /** Raw stick deflections (before the dead zone), x right / y down. */
  move: [number, number];
  aim: [number, number];
  action: boolean;
  /** Depth slider (mm below the surface where the bur was put down). */
  depthMm: number;
}

/** What the player reads from the App, and the set-up it may change (as the UI buttons do). */
export interface DemoHost {
  vol: VoxelVolume;
  landmarks: CaseLandmarks;
  /** Direction of advance of the instruments into the tissue. */
  accessAxis: Vec3;
  burRadiusMm(): number | null;
  /** Tip of the instrument held by the hand (the target of the drawn bur). */
  handTip(): Vec3 | null;
  /** Tip of the instrument as drawn (where the bur cuts). */
  drawnTip(): Vec3 | null;
  axis(): Vec3 | null;
  /** While pressed: the tip at depth 0 of the slider. */
  depthZero(): Vec3 | null;
  /** Pointer (client px), for when no instrument is over the matter. */
  pointer(): [number, number];
  project(p: Vec3): [number, number];
  /** Tilt still to give to reach the axis `want` (rad, in the joystick tilt frame). */
  tiltError(want: Vec3): [number, number];
  selectTool(id: string): void;
  setIrrigation(on: boolean): void;
  setView(v: 'access' | 'axis38'): void;
  fragments(): number;
  luxated(): number;
  /** Centre of the first luxated part not extracted. */
  partCentre(): Vec3 | null;
  /** Screen direction of the freest way out of that part. */
  bestPullPx(): [number, number] | null;
  extractions(): { count: number; last: string | null };
  errors(): number;
}

/** The path functions (injected for the tests). */
export interface DemoPaths {
  trough: typeof troughPasses;
  section: typeof sectionPasses;
  slot: typeof sectionSlot;
  point: typeof troughPoint;
  remainder: typeof lingualRemainderMm;
}
export const defaultPaths: DemoPaths = {
  trough: troughPasses,
  section: sectionPasses,
  slot: sectionSlot,
  point: troughPoint,
  remainder: lingualRemainderMm,
};

export type DemoState = {
  step: number;
  phase: string;
  status: 'playing' | 'paused' | 'stalled' | 'done';
  why?: string;
  /** Tooth left lingually in the crown plane as the fracture step starts (mm). */
  bridgeMm?: number;
};

type Action =
  | {
      kind: 'setup';
      tool: string;
      irrigation: boolean;
      view: 'access' | 'axis38';
      then?: () => Action[];
    }
  | { kind: 'pass'; pass: Pass }
  | {
      kind: 'lever';
      target: () => PathPoint | null;
      done: (before: number) => boolean;
      count: () => number;
    }
  | { kind: 'pull'; widen: boolean };

/** Reach tolerances of the approach: 0.25 mm sideways, 2° of tilt. */
const REACH_MM = 0.25;
const REACH_RAD = (2 * Math.PI) / 180;
/** The drawn bur is at a point of the sweep within this distance (mm). */
const AT_POINT_MM = 0.35;
/** Smallest change counted as progress (mm). */
const PROGRESS_MM = 0.02;
/** Most distal widenings of the trough when the crown is blocked by bone (Binya, 7/12/2026). */
const MAX_WIDEN = 3;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

export class DemoPlayer {
  private stepIdx = 0;
  private queue: Action[] = [];
  private phase = 'setup';
  private status: DemoState['status'] = 'playing';
  private why: string | undefined;
  private bridgeMm: number | undefined;
  /** Index of the point targeted in the current pass. */
  private idx = 0;
  private depth = 0;
  private best = Infinity;
  private stillS = 0;
  private before = 0;
  private widenings = 0;
  private started = false;

  constructor(
    private host: DemoHost,
    private content: DemoContent,
    private tuning: {
      movePxPerS: number;
      tiltRadPerS: number;
      deadZone: number;
      depthMaxMm?: number;
    },
    private paths: DemoPaths = defaultPaths,
  ) {}

  get state(): DemoState {
    const s: DemoState = { step: this.stepIdx, phase: this.phase, status: this.status };
    if (this.why) s.why = this.why;
    if (this.bridgeMm !== undefined) s.bridgeMm = this.bridgeMm;
    return s;
  }

  pause(): void {
    if (this.status === 'playing') this.status = 'paused';
  }

  play(): void {
    if (this.status !== 'paused') return;
    this.status = 'playing';
    // Lifted during the pause: put the bur down again where it was.
    if (this.phase === 'press' || this.phase === 'sweep') this.go('approach');
  }

  skipTo(step: number): void {
    this.stepIdx = Math.max(0, Math.min(this.content.steps.length - 1, step));
    this.started = false;
    this.queue = [];
    this.status = 'playing';
    this.why = undefined;
    this.go('setup');
  }

  update(dt: number): DemoInputs {
    if (this.status !== 'playing') return this.idle();
    if (!this.started) this.startStep();
    const a = this.queue[0];
    if (!a) return this.nextStep();
    switch (a.kind) {
      case 'setup':
        // Instant: the approach starts in the same simulation step.
        this.doSetup(a);
        return this.update(dt);
      case 'pass':
        return this.doPass(a, dt);
      case 'lever':
        return this.doLever(a, dt);
      case 'pull':
        return this.doPull(a, dt);
    }
  }

  private get step(): DemoStep {
    return this.content.steps[this.stepIdx] as DemoStep;
  }

  private idle(): DemoInputs {
    return { move: [0, 0], aim: [0, 0], action: false, depthMm: this.depth };
  }

  private go(phase: string): void {
    this.phase = phase;
    this.best = Infinity;
    this.stillS = 0;
  }

  /** No progress of `err` (mm) for stallSeconds: the step is impossible with the controls. */
  private watch(err: number, dt: number, why: () => string): boolean {
    if (err < this.best - PROGRESS_MM) {
      this.best = err;
      this.stillS = 0;
      return false;
    }
    this.stillS += dt;
    if (this.stillS < this.content.stallSeconds.value) return false;
    this.status = 'stalled';
    this.why = why();
    return true;
  }

  private stall(why: string): DemoInputs {
    this.status = 'stalled';
    this.why = why;
    return this.idle();
  }

  private startStep(): void {
    this.started = true;
    this.widenings = 0;
    const s = this.step;
    const h = this.host;
    const setup = (then?: () => Action[]): Action => ({
      kind: 'setup',
      tool: s.tool,
      irrigation: s.irrigation,
      view: s.view,
      ...(then ? { then } : {}),
    });
    const r = () => h.burRadiusMm() ?? 0;
    switch (s.kind) {
      case 'trough':
        this.queue = [
          setup(() =>
            this.paths
              .trough(h.vol, h.landmarks, {
                arc: s.arc ?? 'buccal',
                ballRadiusMm: r(),
                passDepthMm: s.passDepthMm?.value ?? 1,
                accessAxis: h.accessAxis,
              })
              .map((pass): Action => ({ kind: 'pass', pass })),
          ),
        ];
        break;
      case 'section':
        this.queue = [
          setup(() =>
            this.paths
              .section(h.vol, h.landmarks, {
                plane: s.plane ?? 'crown',
                burRadiusMm: r(),
                ...(s.lingualMarginMm ? { lingualMarginMm: s.lingualMarginMm.value } : {}),
                accessAxis: h.accessAxis,
              })
              .map((pass): Action => ({ kind: 'pass', pass })),
          ),
        ];
        break;
      case 'fracture':
        this.bridgeMm = this.paths.remainder(h.vol, h.landmarks, 'crown', h.accessAxis);
        this.queue = [
          setup(),
          {
            kind: 'lever',
            target: () => this.paths.slot(h.vol, h.landmarks, 'crown', h.accessAxis),
            count: () => h.fragments(),
            done: (b) => h.fragments() > b,
          },
        ];
        break;
      case 'luxate':
        this.queue = [
          setup(),
          {
            kind: 'lever',
            target: () =>
              this.paths.point(h.vol, h.landmarks, {
                thetaRad: Math.PI / 2,
                heightMm: 2,
                ballRadiusMm: this.troughRadius(),
                accessAxis: h.accessAxis,
              }),
            count: () => h.luxated(),
            done: (b) => h.luxated() > b,
          },
        ];
        break;
      case 'extract':
        this.queue = [setup(), { kind: 'pull', widen: s.widenOnBlock?.value ?? false }];
        break;
    }
    this.go('setup');
  }

  private nextStep(): DemoInputs {
    if (this.stepIdx >= this.content.steps.length - 1) {
      this.status = 'done';
      this.phase = 'done';
      return this.idle();
    }
    this.stepIdx++;
    this.started = false;
    this.go('setup');
    return this.idle();
  }

  /** The ball bur of the trough steps (the widening uses it too). */
  private troughTool(): string {
    return this.content.steps.find((s) => s.kind === 'trough')?.tool ?? 'ball-2.3';
  }
  private troughRadius(): number {
    // Ø 2.3 mm ball: its radius is read from the instrument when it is selected; until then
    // the trough's own width is that of the default ball.
    return 2.3 / 2;
  }

  private doSetup(a: Extract<Action, { kind: 'setup' }>): void {
    this.go('setup');
    this.host.selectTool(a.tool);
    this.host.setIrrigation(a.irrigation);
    this.host.setView(a.view);
    this.queue.shift();
    if (a.then) this.queue.unshift(...a.then());
    this.idx = 0;
    this.pending = 'approach';
  }
  private pending: string | null = null;

  private takePending(): void {
    if (this.pending) {
      this.go(this.pending);
      this.pending = null;
    }
  }

  /** Bring the instrument over `t`: its axis through the tip, tilted as `t.axis`. */
  private approach(t: PathPoint, dt: number): DemoInputs | 'reached' {
    const h = this.host;
    const hand = h.handTip();
    const axis = h.axis();
    let err: [number, number];
    let side = Infinity;
    if (hand && axis) {
      const q: Vec3 = [0, 1, 2].map(
        (i) => hand[i]! + axis[i]! * dot(sub(t.tip, hand), axis),
      ) as Vec3;
      const pt = h.project(t.tip);
      const pq = h.project(q);
      err = [pt[0] - pq[0], pt[1] - pq[1]];
      side = len(sub(t.tip, q));
    } else {
      const pt = h.project(t.tip);
      const p = h.pointer();
      err = [pt[0] - p[0], pt[1] - p[1]];
    }
    const tilt = h.tiltError(t.axis);
    const tiltErr = Math.hypot(tilt[0], tilt[1]);
    if (side <= REACH_MM && tiltErr <= REACH_RAD) return 'reached';
    const T = this.tuning;
    const move = moveStick(err, { movePxPerS: T.movePxPerS, dt, deadZone: T.deadZone });
    const aim = aimStick(tilt, { tiltRadPerS: T.tiltRadPerS, dt, deadZone: T.deadZone });
    // Progress: sideways distance (mm) and tilt; off the matter, the distance on screen.
    const metric = Number.isFinite(side)
      ? side + tiltErr * 10
      : 100 + Math.hypot(err[0], err[1]) / 100;
    if (this.watch(metric, dt, () => ui.demo.whyNoProgress)) return this.idle();
    return { move, aim, action: false, depthMm: this.depth };
  }

  /** Depth of the slider that puts the hand's tip at `p` along the axis. */
  private depthFor(p: Vec3): number {
    const z = this.host.depthZero();
    const axis = this.host.axis();
    if (!z || !axis) return this.depth;
    return Math.max(0, Math.min(this.tuning.depthMaxMm ?? 10, dot(sub(p, z), axis)));
  }

  /** Why the drawn bur does not reach `p`: the head stop holds the hand short, or it does not cut. */
  private whyShort(p: Vec3): string {
    const hand = this.host.handTip();
    const axis = this.host.axis();
    return hand && axis && dot(sub(p, hand), axis) > REACH_MM
      ? ui.demo.whyHeadStop
      : ui.demo.whyNoProgress;
  }

  private doPass(a: Extract<Action, { kind: 'pass' }>, dt: number): DemoInputs {
    this.takePending();
    const pts = a.pass.points;
    const t = pts[Math.min(this.idx, pts.length - 1)] as PathPoint;
    const h = this.host;
    switch (this.phase) {
      case 'approach': {
        const r = this.approach(t, dt);
        if (r !== 'reached') return r;
        this.go('press');
        this.depth = 0;
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: 0 };
      }
      case 'press': {
        this.depth = this.depthFor(t.tip);
        const d = h.drawnTip();
        const e = d ? len(sub(d, t.tip)) : Infinity;
        if (e <= REACH_MM) {
          this.idx++;
          this.go(this.idx < pts.length ? 'sweep' : 'release');
        } else if (this.watch(e, dt, () => this.whyShort(t.tip))) return this.idle();
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
      }
      case 'sweep': {
        const hand = h.handTip();
        const d = h.drawnTip();
        if (!hand || !d) return this.stall(ui.demo.whyNoProgress);
        this.depth = this.depthFor(t.tip);
        const e = len(sub(d, t.tip));
        if (e <= AT_POINT_MM) {
          this.idx++;
          this.best = Infinity;
          this.stillS = 0;
          if (this.idx >= pts.length) this.go('release');
          return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
        }
        if (this.watch(e, dt, () => this.whyShort(t.tip))) return this.idle();
        const pt = h.project(t.tip);
        const ph = h.project(hand);
        const T = this.tuning;
        const move = moveStick([pt[0] - ph[0], pt[1] - ph[1]], {
          movePxPerS: T.movePxPerS,
          dt,
          deadZone: T.deadZone,
        });
        return { move, aim: [0, 0], action: true, depthMm: this.depth };
      }
      default: {
        // release
        this.queue.shift();
        this.idx = 0;
        this.pending = 'approach';
        return this.idle();
      }
    }
  }

  private doLever(a: Extract<Action, { kind: 'lever' }>, dt: number): DemoInputs {
    this.takePending();
    switch (this.phase) {
      case 'approach': {
        const t = a.target();
        if (!t) return this.stall(ui.demo.whyNoProgress);
        const r = this.approach(t, dt);
        if (r !== 'reached') return r;
        this.before = a.count();
        this.go('lever');
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
      }
      case 'lever': {
        if (a.done(this.before)) {
          this.go('release');
          return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
        }
        this.stillS += dt;
        if (this.stillS >= this.content.stallSeconds.value)
          return this.stall(ui.demo.whyNoProgress);
        // Turn the instrument: the move stick to the right, as the drag of the mouse would.
        return { move: [1, 0], aim: [0, 0], action: true, depthMm: this.depth };
      }
      default:
        this.queue.shift();
        this.pending = 'approach';
        return this.idle();
    }
  }

  private doPull(a: Extract<Action, { kind: 'pull' }>, dt: number): DemoInputs {
    this.takePending();
    const h = this.host;
    switch (this.phase) {
      case 'approach': {
        const c = h.partCentre();
        if (!c) return this.stall(ui.demo.whyNoProgress);
        const r = this.approach({ tip: c, axis: h.axis() ?? h.accessAxis }, dt);
        if (r !== 'reached') return r;
        this.before = h.extractions().count;
        this.go('pull');
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
      }
      case 'pull': {
        const ex = h.extractions();
        if (ex.count > this.before) {
          this.go('release');
          return this.idle();
        }
        this.stillS += dt;
        if (this.stillS >= this.content.stallSeconds.value)
          return this.stall(ui.demo.whyNoProgress);
        const d = h.bestPullPx() ?? [0, -1];
        const l = Math.hypot(d[0], d[1]) || 1;
        return { move: [d[0] / l, d[1] / l], aim: [0, 0], action: true, depthMm: this.depth };
      }
      default: {
        const last = h.extractions().last;
        this.queue.shift();
        this.pending = 'approach';
        if (last === 'extracted') return this.idle();
        if (last === 'bone' && a.widen && this.widenings < MAX_WIDEN) {
          this.widenings++;
          const s = this.step;
          const w = this.widenings;
          this.queue.unshift(
            {
              kind: 'setup',
              tool: this.troughTool(),
              irrigation: true,
              view: s.view,
              then: () =>
                this.paths
                  .trough(h.vol, h.landmarks, {
                    arc: 'distal',
                    ballRadiusMm: h.burRadiusMm() ?? this.troughRadius(),
                    passDepthMm:
                      this.content.steps.find((x) => x.kind === 'trough')?.passDepthMm?.value ?? 1,
                    accessAxis: h.accessAxis,
                    // Each try moves the ball one diameter further out (Binya: widen distally).
                    widenMm: 2 * (h.burRadiusMm() ?? this.troughRadius()) * w,
                  })
                  .map((pass): Action => ({ kind: 'pass', pass })),
            },
            { kind: 'setup', tool: s.tool, irrigation: s.irrigation, view: s.view },
            { kind: 'pull', widen: a.widen },
          );
          return this.idle();
        }
        return this.stall(last === 'bone' ? ui.demo.whyBlocked : ui.demo.whyNoProgress);
      }
    }
  }
}
