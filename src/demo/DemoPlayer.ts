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
  sectionBridge,
  sectionPasses,
  sectionSlot,
  troughPasses,
  troughPoint,
  type Pass,
  type PathPoint,
} from './paths';
import { bevelForBall, headRegion, regionPasses, type HeadShape } from './region';
import { rootExit, rootLeverPoint } from './roots';
import type { LuxatedPart } from '../sim/luxation';
import type { PartArc } from '../sim/extraction';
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
  /** Radius of the bur `toolId` (mm), whatever the instrument in hand; null if not a bur. */
  burRadiusFor(toolId: string): number | null;
  /** Head of the contra-angle holding the bur `toolId` (null: not a bur, or no head). */
  headFor(toolId: string): HeadShape | null;
  /** Tip of the instrument held by the hand (the target of the drawn bur). */
  handTip(): Vec3 | null;
  /** Tip of the instrument as drawn (where the bur cuts). */
  drawnTip(): Vec3 | null;
  axis(): Vec3 | null;
  /** Axis the instrument in hand has when held over `p` (its tilt unchanged). */
  toolAxisAt(p: Vec3): Vec3;
  /** The instrument in hand can work at `p` (its head clear of the teeth and bone). */
  reachable(p: PathPoint): boolean;
  /** While pressed: the tip at depth 0 of the slider. */
  depthZero(): Vec3 | null;
  /** Where the instrument posed as `p` would rest on the matter (hovering): its entry. */
  restTip(p: PathPoint): Vec3 | null;
  /** Pointer (client px), for when no instrument is over the matter. */
  pointer(): [number, number];
  /**
   * Where the pointer goes so that the instrument, tilted as it is, has its tip at `tip`: the
   * pointer holds the handle, off the tip on screen.
   */
  gripAt(tip: Vec3): [number, number] | null;
  project(p: Vec3): [number, number];
  /** Tilt still to give to reach the axis `want` (rad, in the joystick tilt frame). */
  tiltError(want: Vec3): [number, number];
  selectTool(id: string): void;
  setIrrigation(on: boolean): void;
  setView(v: 'access' | 'axis38'): void;
  /** Turn the view to look along `axis` (direction of advance), within the access cone. */
  lookAlong(axis: Vec3, at?: Vec3): void;
  fragments(): number;
  luxated(): number;
  /** Centre of the first luxated part not extracted. */
  partCentre(): Vec3 | null;
  /** Screen direction of the freest way out of that part. */
  bestPullPx(): [number, number] | null;
  /** Screen drag that pulls that part along `dir` (at right angles to the handle). */
  pullPx(dir: Vec3): [number, number] | null;
  /** That part, its curve, the other luxated parts, and the extraction's settings. */
  currentPart(): {
    part: LuxatedPart;
    arc: PartArc | null;
    others: { part: LuxatedPart; offset: Vec3 }[];
    exit: {
      sweepMm: number;
      blockFraction: number;
      minBlockVoxels: number;
      yieldBoneMm3?: number;
      /**
       * Bone (mm³) over which the ball takes what it reaches first; absent: `yieldBoneMm3`. A
       * root pushes more bone aside than a crown (question 71), the septum is still reduced.
       */
      millAboveMm3?: number;
    };
  } | null;
  /**
   * Side (+1 right, -1 left) a lever turns to, the one where the screen leaves room: the turn is
   * a drag of the pointer, which the edge of the screen stops. Absent: right.
   */
  turnSign?(): 1 | -1;
  extractions(): { count: number; last: string | null };
  errors(): number;
}

/** The path functions (injected for the tests). */
export interface DemoPaths {
  trough: typeof troughPasses;
  section: typeof sectionPasses;
  slot: typeof sectionSlot;
  bridge: typeof sectionBridge;
  point: typeof troughPoint;
  remainder: typeof lingualRemainderMm;
  headRegion: typeof headRegion;
  region: typeof regionPasses;
  bevel: typeof bevelForBall;
  lever: typeof rootLeverPoint;
  rootExit: typeof rootExit;
}
export const defaultPaths: DemoPaths = {
  trough: troughPasses,
  section: sectionPasses,
  slot: sectionSlot,
  bridge: sectionBridge,
  point: troughPoint,
  remainder: lingualRemainderMm,
  headRegion,
  region: regionPasses,
  bevel: bevelForBall,
  lever: rootLeverPoint,
  rootExit,
};

export type DemoState = {
  step: number;
  phase: string;
  status: 'playing' | 'paused' | 'stalled' | 'done';
  why?: string;
  /** Tooth left lingually in the crown plane as the fracture step starts (mm). */
  bridgeMm?: number;
  /** Pose the instrument is being brought to (debugging, screenshots). */
  target?: PathPoint;
  /** Hand and drawn tips when the step stalled (diagnosis). */
  stallAt?: { hand: Vec3 | null; drawn: Vec3 | null };
  /** Approach: where the instrument is brought to tilt, the walls stopping it elsewhere. */
  entry?: Vec3 | null;
  /** The way out chosen for the part being taken out, and the bone in it (voxels). */
  exit?: { dir: Vec3; boneVoxels: number; lingualCortexVoxels: number };
  /** Shown instead of the step's caption: why the step had nothing to do. */
  note?: string;
};

type Action =
  | {
      kind: 'setup';
      tool: string;
      irrigation: boolean;
      view: 'access' | 'axis38';
      then?: () => Action[];
    }
  /** `nearRad`: tilt short of the point's that will do when the walls stop the rest. */
  | { kind: 'pass'; pass: Pass; nearRad?: number; skipStuck?: boolean }
  | {
      kind: 'lever';
      target: () => PathPoint | null;
      done: (before: number) => boolean;
      count: () => number;
      /** Done, but to be done again (another turn, elsewhere: `target` says where). */
      again?: () => boolean;
      /** Aimed once in, where hovering refuses the tilt (a blade on the ligament of a root). */
      aimIn?: boolean;
    }
  /** `dir`: the way out chosen (roots); else the part's own way out, as the App finds it. */
  | { kind: 'pull'; widen: boolean; dir?: Vec3 }
  /** The step cannot be finished with the controls: stop there and say why. */
  | { kind: 'stop'; why: string }
  /** Nothing to do: hold the step `seconds`, long enough to read why. */
  | { kind: 'wait'; seconds: number };

/** Reach tolerances of the approach: 0.25 mm sideways, 2° of tilt. */
const REACH_MM = 0.25;
const REACH_RAD = (2 * Math.PI) / 180;
/**
 * No closer to be had (the edge of the jaw stops a hovering move, the walls of a slot the last
 * degrees of tilt): the instrument is put down within this distance (mm) and tilt.
 */
const NEAR_MM = 0.5;
/** The forceps take the part they rest on: their beaks need not be over its very centre. */
const GRIP_NEAR_MM = 1.5;
/** Ball clearing a way out: tilt short of the way-out axis that will do (only the centre cuts). */
const CLEAR_NEAR_RAD = (15 * Math.PI) / 180;
/** Ball clearing a way out: time without progress after which a point is left (s). */
const SKIP_STUCK_S = 2;
/**
 * The forceps pull across their handle: beaks a little off the way out still pull within this
 * angle of it (the App drags along the way out, less its handle part).
 */
const GRIP_NEAR_RAD = (15 * Math.PI) / 180;
const NEAR_RAD = (5 * Math.PI) / 180;
/** Aiming without progress for this long (s): the walls stop the tilt here. */
const AIM_STUCK_S = 0.5;
/** The drawn bur is at a point of the sweep within this distance (mm). */
const AT_POINT_MM = 0.25;
/** A pass that starts this close to where the last one ended is swept on, the bur kept down. */
const CHAIN_MM = 4;
/** Smallest change counted as progress (mm). */
const PROGRESS_MM = 0.02;
/** Most distal widenings of the trough when the crown is blocked by bone (Binya, 7/12/2026). */
const MAX_WIDEN = 3;
/** Ergonomics (not clinical): a step with nothing to do is held this long, to read why (s). */
const NOTE_S = 4;
/** Turns of the elevator in the slot, each where the bridge still holds (fracture). */
const MAX_TURNS = 4;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** A way out within this angle of the line of sight (towards the viewer) is pulled along the beaks. */
const ALONG_BEAKS_RAD = (45 * Math.PI) / 180;

/**
 * Forceps beaks for a pull along `dir`. Mandibular forceps (Binya, question 70): the beaks at
 * right angles to the handle, the pull at right angles to the handle (question 47).
 * - A way out towards the viewer (within 45° of the access axis `A`, reversed): the pull follows
 *   the beaks, which go in against it.
 * - Otherwise (the crown out to the buccal side, question 67): the beaks go in at right angles
 *   to the way out, as near the access axis as can be, and the pull goes sideways.
 */
export function beaksFor(A: Vec3, dir: Vec3): Vec3 {
  const b: Vec3 = [-dir[0], -dir[1], -dir[2]];
  if (dot(b, A) >= Math.cos(ALONG_BEAKS_RAD)) return b;
  const k = dot(A, dir);
  return unit([0, 1, 2].map((q) => A[q]! - k * dir[q]!) as Vec3);
}

/**
 * How far the drawn tip `d` is from the point `p` (mm): sideways, plus what it is short of it
 * along the axis. Deeper than `p` counts as there: above the bone (in the hidden gingiva) there
 * is nothing to cut and the bur rests on the bone just below.
 */
function shortOf(d: Vec3, p: Vec3, axis: Vec3 | null): number {
  const e = sub(p, d);
  if (!axis) return len(e);
  const along = dot(e, axis);
  const side = Math.sqrt(Math.max(0, dot(e, e) - along * along));
  return Math.hypot(side, Math.max(0, along));
}

export class DemoPlayer {
  private stepIdx = 0;
  private queue: Action[] = [];
  private phase = 'setup';
  private status: DemoState['status'] = 'playing';
  private why: string | undefined;
  private bridgeMm: number | undefined;
  private target: PathPoint | undefined;
  private stallAt: DemoState['stallAt'];
  /** Index of the point targeted in the current pass. */
  private idx = 0;
  private depth = 0;
  private best = Infinity;
  private stillS = 0;
  private before = 0;
  /** Side of the turn, chosen once when the blade is in place (the pointer crossing the screen middle must not flip it). */
  private turnDir: 1 | -1 = 1;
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
    if (this.target) s.target = this.target;
    if (this.stallAt) s.stallAt = this.stallAt;
    if (this.moveFirst) s.entry = this.entry;
    if (this.exit) s.exit = this.exit;
    if (this.note) s.note = this.note;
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
    this.note = undefined;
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
      case 'stop':
        return this.stall(a.why);
      case 'wait':
        this.stillS += dt;
        if (this.stillS >= a.seconds) {
          this.queue.shift();
          this.stillS = 0;
        }
        return this.idle();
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
    this.aimBest = Infinity;
    this.aimStuckS = 0;
    this.moveFirst = false;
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
    this.stall(why());
    return true;
  }

  private stall(why: string): DemoInputs {
    this.status = 'stalled';
    this.why = why;
    this.stallAt = { hand: this.host.handTip(), drawn: this.host.drawnTip() };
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
                // A ball works with any axis: the hand keeps its own.
                accessAxis: h.toolAxisAt(h.landmarks.focus),
                reachable: (p) => h.reachable(p),
                axisAt: (p) => h.toolAxisAt(p),
              })
              .map((pass): Action => ({ kind: 'pass', pass })),
          ),
        ];
        break;
      case 'bevel':
        this.queue = [setup(() => this.bevelPasses(s))];
        break;
      case 'section':
        // The roots already apart (the crown section went through the furcation): say so.
        if (
          s.plane === 'roots' &&
          s.ifSeparated &&
          !this.paths.bridge(h.vol, h.landmarks, 'roots', h.accessAxis)
        ) {
          this.note = s.ifSeparated;
          this.queue = [{ kind: 'wait', seconds: NOTE_S }];
          break;
        }
        this.queue = [
          setup(() => {
            let short = 0;
            const passes = this.paths.section(h.vol, h.landmarks, {
              plane: s.plane ?? 'crown',
              burRadiusMm: r(),
              ...(s.lingualMarginMm ? { lingualMarginMm: s.lingualMarginMm.value } : {}),
              accessAxis: h.accessAxis,
              reachable: (p) => h.reachable(p),
              onShort: (mm) => (short = mm),
            });
            // The bur lies in the plane, far from the access axis: seen from the access view it
            // would rest on surfaces met at a grazing angle. Look along it, as far as the mouth
            // opening allows (a user may orbit there too).
            const a = passes[0]?.points[0]?.axis;
            if (a) h.lookAlong(a);
            const out = passes.map((pass): Action => ({ kind: 'pass', pass }));
            // Cut what is within reach, then say how much the head of the contra-angle left.
            if (short > 0.5)
              out.push({
                kind: 'stop',
                why: ui.demo.whyShortReach.replace('{mm}', short.toFixed(1).replace('.', ',')),
              });
            return out;
          }),
        ];
        break;
      case 'fracture': {
        let turns = 0;
        this.bridgeMm = this.paths.remainder(h.vol, h.landmarks, 'crown', h.accessAxis);
        this.queue = [
          setup(() => {
            // The blade goes into the slot along the section bur: look along it, as the section
            // did (the access view leaves it out of the blade's tilt).
            const t = this.paths.slot(h.vol, h.landmarks, 'crown', h.accessAxis);
            if (t) h.lookAlong(t.axis, t.tip);
            return [];
          }),
          {
            kind: 'lever',
            // Where the bridge still holds the crown to a root: a turn breaks it near the tip
            // only, and the crown is free once no piece crosses the slot.
            target: () =>
              this.paths.bridge(h.vol, h.landmarks, 'crown', h.accessAxis) ??
              this.paths.slot(h.vol, h.landmarks, 'crown', h.accessAxis),
            count: () => h.fragments(),
            done: (b) => h.fragments() > b,
            again: () =>
              ++turns < MAX_TURNS &&
              this.paths.bridge(h.vol, h.landmarks, 'crown', h.accessAxis) !== null,
          },
        ];
        break;
      }
      case 'luxate': {
        const at = s.leverAt ?? 'trough';
        const target = (): PathPoint | null =>
          at === 'trough'
            ? this.paths.point(h.vol, h.landmarks, {
                thetaRad: Math.PI / 2,
                heightMm: 2,
                ballRadiusMm: this.troughRadius(),
                accessAxis: h.accessAxis,
              })
            : at === 'crown-slot'
              ? this.paths.slot(h.vol, h.landmarks, 'crown', h.accessAxis)
              : this.paths.lever(h.vol, h.landmarks, at === 'distal-root' ? 'distal' : 'mesial', {
                  axisAt: (p) => h.toolAxisAt(p),
                });
        this.queue = [
          setup(() => {
            // Off the access axis (the slot, along a root): look along the blade, centred on it.
            if (at !== 'trough') {
              const t = target();
              if (t) h.lookAlong(t.axis, t.tip);
            }
            return [];
          }),
          {
            kind: 'lever',
            target,
            count: () => h.luxated(),
            done: (b) => h.luxated() > b,
            aimIn: at === 'distal-root' || at === 'mesial-root',
          },
        ];
        break;
      }
      case 'extract':
        this.queue = [setup(() => this.exitActions(s))];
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
    this.exit = null;
    this.note = undefined;
    this.go('setup');
    return this.idle();
  }

  /**
   * Bevel (Binya, 8/12/2026, question 62): the bone that stops the head of the contra-angle before
   * the end of the section `forStep` is taken with the ball, held along the section bur and
   * coming from its side (held along the access axis, the ball's own head would stop it).
   */
  private bevelPasses(s: DemoStep): Action[] {
    const h = this.host;
    const sec = this.content.steps.find((x) => x.id === s.forStep);
    const head = sec ? h.headFor(sec.tool) : null;
    const br = sec ? h.burRadiusFor(sec.tool) : null;
    const ballHead = h.headFor(s.tool);
    const r = h.burRadiusMm();
    if (!sec || !head || br === null || !ballHead || r === null) return [];
    const plan = this.paths.section(h.vol, h.landmarks, {
      plane: sec.plane ?? 'crown',
      burRadiusMm: br,
      ...(sec.lingualMarginMm ? { lingualMarginMm: sec.lingualMarginMm.value } : {}),
      accessAxis: h.accessAxis,
    });
    const ends = plan[plan.length - 1]?.points ?? [];
    const along = ends[0]?.axis;
    if (!along) return [];
    const region = this.paths.headRegion(h.vol, ends, head);
    if (!region.length) return [];
    const o = { ballRadiusMm: r, passDepthMm: s.passDepthMm?.value ?? 1, axis: along };
    const bevel = this.paths.bevel(h.vol, region, { ...o, head: ballHead });
    const passes = this.paths.region(h.vol, bevel, o);
    // Centred on the region: held this far from the access axis, the handle is well off the tip
    // on screen, and the pointer that holds it must stay on a phone's screen.
    const pts = passes.flatMap((p) => p.points);
    const mid = pts.length
      ? ([0, 1, 2].map((q) => pts.reduce((a, p) => a + p.tip[q]!, 0) / pts.length) as Vec3)
      : undefined;
    h.lookAlong(along, mid);
    return passes.map((pass): Action => ({
      kind: 'pass',
      // Held along the section bur: each point keeps its axis (no `ball` re-aimed by the hand).
      pass: { points: pass.points.map((q) => ({ tip: q.tip, axis: q.axis })) },
    }));
  }

  /**
   * A part taken out with the forceps (Binya, 8/12/2026, question 66): its way out is chosen
   * (the 37 clear, the least bone, no lingual cortex); the bone in that way is taken with the
   * ball, held against the way out (it comes down the way the part will leave), then the forceps
   * pull along it, at right angles to their handle. A crown still held by bone is then freed by
   * widening the trough distally (Binya, 7/12/2026); a root stops with the reason.
   */
  private exitActions(s: DemoStep, again = false): Action[] {
    const h = this.host;
    const widen = s.widenOnBlock?.value ?? false;
    const cp = h.currentPart();
    const r =
      cp &&
      this.paths.rootExit(
        h.vol,
        h.landmarks,
        cp.part,
        cp.arc,
        cp.others,
        cp.exit,
        s.exitConeDeg ? { coneDeg: s.exitConeDeg.value } : {},
      );
    if (!r) {
      if (s.root)
        return [{ kind: 'stop', why: cp ? ui.demo.whyRootBlocked : ui.demo.whyNoProgress }];
      return [{ kind: 'pull', widen }];
    }
    this.exit = { dir: r.dir, boneVoxels: r.bone.length, lingualCortexVoxels: r.lingualCortex };
    const out: Action[] = [];
    // So little bone that the luxation pushes it aside (question 68): nothing to clear.
    const y = cp.exit.millAboveMm3 ?? cp.exit.yieldBoneMm3;
    const yields = y ? y / h.vol.spacing ** 3 : 0;
    if (r.bone.length > yields) {
      const down: Vec3 = [-r.dir[0], -r.dir[1], -r.dir[2]];
      out.push(
        {
          kind: 'setup',
          tool: this.troughTool(),
          irrigation: true,
          view: s.view,
          then: () => {
            const radius = h.burRadiusMm() ?? this.troughRadius();
            const o = { ballRadiusMm: radius, passDepthMm: 1, axis: down };
            // Only the bone in the way: room made for the head of the contra-angle would more
            // than double it; a point where the head stops is not planned (reachable). Taken
            // again (the part still held), the ball is held as the hand comes from the mouth: it
            // cuts all round, and what is left is where the tilt toward the cheek cannot get.
            const passes = this.paths.region(h.vol, r.bone, {
              ...o,
              ...(again ? { axisAt: (p: Vec3) => h.toolAxisAt(p) } : {}),
              reachable: (p) => h.reachable(p),
            });
            const pts = passes.flatMap((p) => p.points);
            if (pts.length)
              h.lookAlong(
                down,
                [0, 1, 2].map((q) => pts.reduce((a, p) => a + p.tip[q]!, 0) / pts.length) as Vec3,
              );
            // Only the ball's centre cuts: deep in the way out, the walls may stop its last
            // degrees of tilt, and the point is taken a little off the way-out axis.
            return passes.map((pass): Action => ({
              kind: 'pass',
              pass: { points: pass.points.map((q) => ({ tip: q.tip, axis: q.axis })) },
              nearRad: CLEAR_NEAR_RAD,
              skipStuck: true,
            }));
          },
        },
        { kind: 'setup', tool: s.tool, irrigation: s.irrigation, view: s.view },
      );
    }
    out.push({ kind: 'pull', widen, dir: r.dir });
    return out;
  }
  /** Shown instead of the step's caption (the step had nothing to do). */
  private note: string | undefined;
  /** The view has been turned along the handle for this pull. */
  private pullLooked = false;
  /** The way out chosen for the current part (state, diagnosis). */
  private exit: DemoState['exit'] | null = null;

  /** The ball bur of the trough steps (the widening uses it too). */
  private troughTool(): string {
    return this.content.steps.find((s) => s.kind === 'trough')?.tool ?? 'ball-2.3';
  }
  private troughRadius(): number {
    // Ø 2.3 mm ball: its radius is read from the instrument when it is selected; until then
    // the trough's own width is that of the default ball.
    return 2.3 / 2;
  }

  /** Approach: best tilt error so far, time without aim progress, and moving before aiming. */
  private aimBest = Infinity;
  private aimStuckS = 0;
  private moveFirst = false;
  private entry: Vec3 | null = null;

  /** Passes planned for the current step (diagnosis, screenshots). */
  plan: Pass[] = [];

  private doSetup(a: Extract<Action, { kind: 'setup' }>): void {
    this.go('setup');
    this.host.selectTool(a.tool);
    this.host.setIrrigation(a.irrigation);
    this.host.setView(a.view);
    this.queue.shift();
    if (a.then) {
      const next = a.then();
      this.plan = next.flatMap((x) => (x.kind === 'pass' ? [x.pass] : []));
      this.queue.unshift(...next);
    }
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

  /** A ball bur's point taken with the instrument's own axis (only the centre matters). */
  private resolve(t: PathPoint): PathPoint {
    const axis = this.host.axis();
    if (!t.ball || !axis) return t;
    const r = t.ball;
    const c: Vec3 = [0, 1, 2].map((q) => t.tip[q]! - t.axis[q]! * r) as Vec3;
    return { tip: [0, 1, 2].map((q) => c[q]! + axis[q]! * r) as Vec3, axis, ball: r };
  }

  /** Bring the instrument over `t`: its axis through the tip, tilted as `t.axis`. */
  private approach(
    t0: PathPoint,
    dt: number,
    nearMm = NEAR_MM,
    nearRad = NEAR_RAD,
    aimIn = false,
  ): DemoInputs | 'reached' {
    const t = this.resolve(t0);
    this.target = t;
    const h = this.host;
    const hand = h.handTip();
    const axis = h.axis();
    // Walled in where it is, the instrument tilts where it will rest once tilted: go there first.
    const goal = this.moveFirst ? (this.entry ?? t.tip) : t.tip;
    let err: [number, number];
    let side = Infinity;
    if (hand && axis) {
      const q: Vec3 = [0, 1, 2].map(
        (i) => hand[i]! + axis[i]! * dot(sub(goal, hand), axis),
      ) as Vec3;
      const pt = h.project(goal);
      const pq = h.project(q);
      err = [pt[0] - pq[0], pt[1] - pq[1]];
      side = len(sub(goal, q));
    } else {
      // Off the matter: the pointer holds the handle, so it goes where the tip lands on `goal`.
      const pt = h.gripAt(goal) ?? h.project(goal);
      const p = h.pointer();
      err = [pt[0] - p[0], pt[1] - p[1]];
    }
    const tilt = h.tiltError(t.axis);
    const tiltErr = Math.hypot(tilt[0], tilt[1]);
    if (!this.moveFirst && side <= REACH_MM && tiltErr <= REACH_RAD) return 'reached';
    // Hovering, the App refuses a move that takes the tip off the jaw: a point at the edge of the
    // matter, seen from the side, may be out of reach by a few tenths; in a slot, its walls stop
    // the last degrees of tilt. Put the instrument down there: the press steers the rest of the
    // way, the instrument held (the App lets it move pressed).
    if (hand && axis && tiltErr <= nearRad && this.stillS >= AIM_STUCK_S) {
      const q: Vec3 = [0, 1, 2].map(
        (i) => hand[i]! + axis[i]! * dot(sub(t.tip, hand), axis),
      ) as Vec3;
      if (len(sub(t.tip, q)) <= nearMm) {
        this.moveFirst = false;
        return 'reached';
      }
    }
    // A blade that aims once in (`aimIn`): over the point as near as hovering goes, the tilt
    // that hovering refuses there is made with the blade in.
    if (aimIn && hand && axis && this.stillS >= AIM_STUCK_S) {
      const q: Vec3 = [0, 1, 2].map(
        (i) => hand[i]! + axis[i]! * dot(sub(t.tip, hand), axis),
      ) as Vec3;
      if (len(sub(t.tip, q)) <= nearMm) {
        this.moveFirst = false;
        return 'reached';
      }
    }
    const T = this.tuning;
    // Aim first, then move: while the aim stick is pushed the App pivots the instrument about
    // its tip and holds the tip in place (a move at the same time would be undone). Where the
    // walls stop the tilt, move over the point first and aim there.
    if (tiltErr < this.aimBest - 1e-3) {
      this.aimBest = tiltErr;
      this.aimStuckS = 0;
    } else this.aimStuckS += dt;
    // Over the point, or as near as hovering goes (the edge of the matter a few tenths short):
    // tilt there.
    if (this.moveFirst && (side <= REACH_MM || (side <= nearMm && this.stillS >= AIM_STUCK_S))) {
      this.moveFirst = false;
      this.aimStuckS = 0;
    } else if (!this.moveFirst && this.aimStuckS > AIM_STUCK_S) {
      this.entry = h.restTip(t);
      const there = this.entry && hand && axis ? len(sub(this.entry, hand)) : 0;
      this.moveFirst = there > REACH_MM || side > REACH_MM;
    }
    if (!this.moveFirst && this.aimStuckS > AIM_STUCK_S) this.aimStuckS = AIM_STUCK_S / 2;
    const aiming = tiltErr > REACH_RAD / 2 && !this.moveFirst;
    // A move refused (the edge of the jaw) is tried again shorter: halved every 0.2 s without
    // progress, so the hand creeps up to the edge.
    const creep = 0.5 ** Math.min(4, Math.floor(this.stillS / 0.2));
    const move: [number, number] = aiming
      ? [0, 0]
      : moveStick([err[0] * creep, err[1] * creep], {
          movePxPerS: T.movePxPerS,
          dt,
          deadZone: T.deadZone,
        });
    const aim: [number, number] = aiming
      ? aimStick(tilt, { tiltRadPerS: T.tiltRadPerS, dt, deadZone: T.deadZone })
      : [0, 0];
    // Progress: sideways distance (mm) and tilt; off the matter, the distance on screen.
    const metric = Number.isFinite(side)
      ? side + tiltErr * 10
      : 100 + Math.hypot(err[0], err[1]) / 100;
    if (this.watch(metric, dt, () => ui.demo.whyNoProgress)) return this.idle();
    return { move, aim, action: false, depthMm: this.depth };
  }

  /** The move stick that puts the hand's axis through the point `t` (the depth does the rest). */
  private steer(t: PathPoint, dt: number): [number, number] {
    const h = this.host;
    const hand = h.handTip();
    if (!hand) return [0, 0];
    const ax = h.axis() ?? t.axis;
    const q: Vec3 = [0, 1, 2].map((i) => hand[i]! + ax[i]! * dot(sub(t.tip, hand), ax)) as Vec3;
    const pt = h.project(t.tip);
    const ph = h.project(q);
    const T = this.tuning;
    return moveStick([pt[0] - ph[0], pt[1] - ph[1]], {
      movePxPerS: T.movePxPerS,
      dt,
      deadZone: T.deadZone,
    });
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

  /**
   * A point the instrument cannot get to, while clearing a way out: it is left (the pull says
   * whether the bone left still holds the part) and the bur is lifted to go to the next one.
   * Not got to while hovering, the rest of its pass is left too: its points lie next to it,
   * behind the same walls (a wait for each would hold the demo for minutes).
   */
  private skipPoint(pts: readonly PathPoint[]): DemoInputs {
    const hovering = this.phase === 'approach';
    this.status = 'playing';
    this.why = undefined;
    this.stallAt = undefined;
    this.best = Infinity;
    this.stillS = 0;
    this.idx = hovering ? pts.length : this.idx + 1;
    this.depth = 0;
    if (this.idx >= pts.length) this.go('release');
    else this.pending = 'approach';
    return this.idle();
  }

  private doPass(a: Extract<Action, { kind: 'pass' }>, dt: number): DemoInputs {
    this.takePending();
    const pts = a.pass.points;
    const t = this.resolve(pts[Math.min(this.idx, pts.length - 1)] as PathPoint);
    const h = this.host;
    if (a.skipStuck && this.phase !== 'release' && this.stillS >= SKIP_STUCK_S)
      return this.skipPoint(pts);
    switch (this.phase) {
      case 'approach': {
        const r = this.approach(t, dt, NEAR_MM, a.nearRad ?? NEAR_RAD);
        if (r !== 'reached')
          return a.skipStuck && this.status === 'stalled' ? this.skipPoint(pts) : r;
        this.go('press');
        this.depth = 0;
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: 0 };
      }
      case 'press': {
        this.depth = this.depthFor(t.tip);
        const d = h.drawnTip();
        const e = d ? shortOf(d, t.tip, h.axis()) : Infinity;
        if (e <= REACH_MM) {
          this.idx++;
          this.go(this.idx < pts.length ? 'sweep' : 'release');
        } else if (this.watch(e, dt, () => this.whyShort(t.tip)))
          return a.skipStuck ? this.skipPoint(pts) : this.idle();
        // Put down, the bur may slide a little sideways off the point (a slope, the angulation
        // corrected by itself): bring it back over the point while it sinks.
        return { move: this.steer(t, dt), aim: [0, 0], action: true, depthMm: this.depth };
      }
      case 'sweep': {
        const hand = h.handTip();
        const d = h.drawnTip();
        if (!hand || !d) return this.stall(ui.demo.whyNoProgress);
        this.depth = this.depthFor(t.tip);
        this.target = t;
        // Higher than where the press began: the depth cannot go below 0, so lift and put the bur
        // down again at the point (its new depth zero).
        const z = h.depthZero();
        if (z && dot(sub(t.tip, z), h.axis() ?? t.axis) < -AT_POINT_MM) {
          this.pending = 'approach';
          this.depth = 0;
          return this.idle();
        }
        const e = shortOf(d, t.tip, h.axis());
        if (e <= AT_POINT_MM) {
          this.idx++;
          this.best = Infinity;
          this.stillS = 0;
          if (this.idx >= pts.length) this.go('release');
          return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
        }
        if (this.watch(e, dt, () => this.whyShort(t.tip)))
          return a.skipStuck ? this.skipPoint(pts) : this.idle();
        return { move: this.steer(t, dt), aim: [0, 0], action: true, depthMm: this.depth };
      }
      default: {
        // release
        this.queue.shift();
        this.idx = 0;
        // Section: the next pass starts where this one ended (back and forth along the lines, one
        // step deeper): the bur stays down and sweeps on, rather than being lifted and put down
        // again (in the trough, a new run needs a new depth zero).
        const next = this.queue[0];
        const d = h.drawnTip();
        if (this.step.kind === 'section' && next?.kind === 'pass' && d && next.pass.points[0]) {
          const p0 = this.resolve(next.pass.points[0]).tip;
          if (len(sub(p0, d)) <= CHAIN_MM) {
            this.pending = 'sweep';
            return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
          }
        }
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
        // On a root, the blade rests on the ligament round it where hovering may not tilt: it
        // is aimed once in (the App lets an instrument pressed in tilt).
        const r = this.approach(t, dt, NEAR_MM, NEAR_RAD, a.aimIn === true);
        if (r !== 'reached') return r;
        this.before = a.count();
        this.turnDir = this.host.turnSign?.() ?? 1;
        this.go('lever');
        return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
      }
      case 'lever': {
        if (a.done(this.before)) {
          this.go('release');
          return { move: [0, 0], aim: [0, 0], action: true, depthMm: this.depth };
        }
        const t = a.aimIn ? a.target() : null;
        if (t) {
          const tilt = this.host.tiltError(t.axis);
          const err = Math.hypot(tilt[0], tilt[1]);
          if (err < this.aimBest - 1e-3) {
            this.aimBest = err;
            this.aimStuckS = 0;
          } else this.aimStuckS += dt;
          if (err > REACH_RAD && this.aimStuckS <= AIM_STUCK_S) {
            const T = this.tuning;
            const aim = aimStick(tilt, { tiltRadPerS: T.tiltRadPerS, dt, deadZone: T.deadZone });
            return { move: [0, 0], aim, action: true, depthMm: this.depth };
          }
        }
        this.stillS += dt;
        if (this.stillS >= this.content.stallSeconds.value)
          return this.stall(ui.demo.whyNoProgress);
        // Turn the instrument: the move stick to the right, as the drag of the mouse would.
        return {
          move: [this.turnDir, 0],
          aim: [0, 0],
          action: true,
          depthMm: this.depth,
        };
      }
      default:
        if (!a.again?.()) this.queue.shift();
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
        // A chosen way out: the pull goes at right angles to the handle (Binya, 8/12/2026), the
        // beaks at right angles to the handle (question 70): the beaks go in against the way
        // out, and the view looks along them, centred on the part.
        let axis = h.axis() ?? h.accessAxis;
        if (a.dir) {
          axis = beaksFor(h.accessAxis, a.dir);
          if (!this.pullLooked) {
            this.pullLooked = true;
            h.lookAlong(axis, c);
          }
        }
        const r = this.approach({ tip: c, axis }, dt, GRIP_NEAR_MM, GRIP_NEAR_RAD);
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
        const d = (a.dir ? h.pullPx(a.dir) : h.bestPullPx()) ?? [0, -1];
        const l = Math.hypot(d[0], d[1]) || 1;
        return { move: [d[0] / l, d[1] / l], aim: [0, 0], action: true, depthMm: this.depth };
      }
      default: {
        const last = h.extractions().last;
        this.queue.shift();
        this.pending = 'approach';
        this.pullLooked = false;
        if (last === 'extracted') return this.idle();
        if (a.dir && !a.widen)
          return this.stall(last === 'bone' ? ui.demo.whyRootBlocked : ui.demo.whyNoProgress);
        // Held by bone along a chosen way out: that way is looked at again and the bone still in
        // it taken with the ball (Binya, 9/12/2026, question 67), not the distal trough.
        if (last === 'bone' && a.dir && this.widenings < MAX_WIDEN) {
          this.widenings++;
          this.queue.unshift(...this.exitActions(this.step, true));
          return this.idle();
        }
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
                    accessAxis: h.toolAxisAt(h.landmarks.focus),
                    reachable: (p) => h.reachable(p),
                    axisAt: (p) => h.toolAxisAt(p),
                    // Each try moves the ball one diameter further out (Binya: widen distally).
                    widenMm: 2 * (h.burRadiusMm() ?? this.troughRadius()) * w,
                  })
                  .map((pass): Action => ({ kind: 'pass', pass })),
            },
            { kind: 'setup', tool: s.tool, irrigation: s.irrigation, view: s.view },
            a.dir ? { kind: 'pull', widen: a.widen, dir: a.dir } : { kind: 'pull', widen: a.widen },
          );
          return this.idle();
        }
        return this.stall(
          last !== 'bone'
            ? ui.demo.whyNoProgress
            : a.dir
              ? this.step.root
                ? ui.demo.whyRootExitBlocked
                : ui.demo.whyExitBlocked
              : ui.demo.whyBlocked,
        );
      }
    }
  }
}
