/**
 * Player of the « Démo du geste » (design 2026-12-07; played as an animation, Binya 9/12/2026):
 * step by step, it holds the instrument where the plan says, in the volume's own frame (tip,
 * axis, turn of a lever, pull of the forceps), and the App runs its normal drilling, luxation
 * and extraction on that pose. Nothing goes through the screen, so the demo plays the same on
 * any screen. It selects the instrument, the irrigation and the view as the UI buttons do.
 * Called once per simulation step, so the result does not depend on the frame rate.
 */
import ui from '../../content/ui.json';
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import {
  elevationPasses,
  incisionPasses,
  lingualRemainderMm,
  retractorPoint,
  sectionBridge,
  sectionPasses,
  sectionSlot,
  troughPasses,
  troughPoint,
  type Pass,
  type PathPoint,
} from './paths';
import {
  bevelForBall,
  crownContactPasses,
  headRegion,
  regionPasses,
  type HeadShape,
} from './region';
import { crownBeforeSection, rootExit, rootLeverPoint } from './roots';
import type { LuxatedPart } from '../sim/luxation';
import type { PartArc } from '../sim/extraction';
import type { DemoContent, DemoStep } from './types';

/** The instrument as the hand holds it, in the volume's frame (mm). */
export interface HandPose {
  tip: Vec3;
  /** Handle to tip. */
  axis: Vec3;
}

export interface DemoInputs {
  /** Where the hand holds the instrument; null: not over the field yet. */
  pose: HandPose | null;
  /** Pressed: the bur cuts, the blade is held in place, the beaks close. */
  action: boolean;
  /** Turn of a lever, pressed (degrees). */
  turnDeg: number;
  /** Pull of the forceps, pressed (unit direction); null: not pulling. */
  pull: Vec3 | null;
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
  /** Tip of the instrument as drawn (where the bur cuts). */
  drawnTip(): Vec3 | null;
  /** Axis the instrument in hand has when held over `p` from the mouth (the trough's tilt). */
  toolAxisAt(p: Vec3): Vec3;
  /** The instrument in hand can work at `p` (its head clear of the teeth and bone). */
  reachable(p: PathPoint): boolean;
  selectTool(id: string): void;
  setIrrigation(on: boolean): void;
  setView(v: 'access' | 'axis38'): void;
  /** Turn the view to look along `axis` (direction of advance), within the access cone. */
  lookAlong(axis: Vec3, at?: Vec3): void;
  fragments(): number;
  luxated(): number;
  /** Centre of the first luxated part not extracted. */
  partCentre(): Vec3 | null;
  /** The extraction's settings for the crown (what yields to its luxation, question 68). */
  crownExit(): {
    sweepMm: number;
    blockFraction: number;
    minBlockVoxels: number;
    yieldBoneMm3?: number;
  };
  /** The freest way out of that part for forceps held along `axis` (across their handle). */
  pullFor(axis: Vec3): Vec3 | null;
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
  extractions(): { count: number; last: string | null };
  errors(): number;
  /** Width of the lingual strip the Molt lifts behind the 37 (distalLingualStripMm, mm). */
  stripMm: number;
  /** The flap is reflected and held by the retractor, placed buccally. */
  flapReady(): boolean;
  /** Raise the flap at once (the reference gesture) unless flapReady(): skipping past it. */
  ensureFlapRaised(): void;
}

/** Speeds of the hand in the animation (ergonomics, not clinical). */
export interface DemoSpeeds {
  /** Hand moving over the field (mm/s). */
  moveMmPerS: number;
  /** Hand turning the instrument's axis over the field (rad/s). */
  tiltRadPerS: number;
  /** Lever turned (degrees/s). */
  turnDegPerS: number;
  /** Time the ball stays at each point of a pass that skims a surface (s; default 0). */
  dwellS?: number;
  /** Hand along a pass of the scalpel or the Molt (mm/s; default moveMmPerS). */
  sweepMmPerS?: number;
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
  crown: typeof crownBeforeSection;
  contact: typeof crownContactPasses;
  incision: typeof incisionPasses;
  elevation: typeof elevationPasses;
  retractor: typeof retractorPoint;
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
  crown: crownBeforeSection,
  contact: crownContactPasses,
  incision: incisionPasses,
  elevation: elevationPasses,
  retractor: retractorPoint,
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
  /** `skipStuck`: a point the bur cannot get to is left (clearing a way out). */
  /**
   * `dwell`: the bur stays at each point (DemoSpeeds.dwellS) once there: what it skims at the
   * edge of the ball, which does not hold it back, is cut at half speed or less.
   */
  | { kind: 'pass'; pass: Pass; skipStuck?: boolean; dwell?: boolean }
  | {
      kind: 'lever';
      target: () => PathPoint | null;
      done: (before: number) => boolean;
      count: () => number;
      /** Done, but to be done again (another turn, elsewhere: `target` says where). */
      again?: () => boolean;
    }
  /** `dir`: the way out chosen (roots); else the part's own way out, as the App finds it. */
  | { kind: 'pull'; widen: boolean; dir?: Vec3 }
  /** The step cannot be finished with the controls: stop there and say why. */
  | { kind: 'stop'; why: string }
  /** Nothing to do: hold the step `seconds`, long enough to read why. */
  | { kind: 'wait'; seconds: number }
  /** Done if `ok()`; otherwise the step cannot be finished: stop there and say why. */
  | { kind: 'check'; ok: () => boolean; why: string };

/** The flap's steps (M3): the instrument goes where the hand holds it, nothing stops it. */
const FLAP_KINDS = new Set<DemoStep['kind']>(['incise', 'elevate', 'retract']);

/** The drawn bur is at a point within this distance (mm). */
const AT_POINT_MM = 0.25;
/** Ball clearing a way out: time without progress after which a point is left (s). */
const SKIP_STUCK_S = 2;
/** A pass that starts this close to where the last one ended is swept on, the bur kept down. */
const CHAIN_MM = 4;
/** Smallest change counted as progress (mm). */
const PROGRESS_MM = 0.02;
/** The hand travels this far back along the instrument's axis, out of the field (mm). */
const LIFT_MM = 6;
/** Scalpel, Molt: lifted just off the gingiva between two passes (mm; ergonomics). */
const SOFT_LIFT_MM = 3;
/** Turn of a lever beyond which nothing more breaks or moves (degrees; the App caps it at 90). */
const MAX_TURN_DEG = 90;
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
const along = (p: Vec3, d: Vec3, k: number): Vec3 => [
  p[0] + d[0] * k,
  p[1] + d[1] * k,
  p[2] + d[2] * k,
];
/** `a` turned towards `b` by at most `maxRad`; both unit vectors. */
function turnToward(a: Vec3, b: Vec3, maxRad: number): Vec3 {
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (ang <= maxRad || ang < 1e-9) return b;
  const k = maxRad / ang;
  return unit([0, 1, 2].map((q) => a[q]! * (1 - k) + b[q]! * k) as Vec3);
}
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
  private best = Infinity;
  private stillS = 0;
  private before = 0;
  /** Where the hand holds the instrument (null: not over the field yet). */
  private hand: HandPose | null = null;
  /** Turn of the lever held now (degrees). */
  private turn = 0;
  /** Waypoints of the hand's travel to the next point: out along the axis, over, in. */
  private route: HandPose[] = [];
  private widenings = 0;
  private started = false;

  constructor(
    private host: DemoHost,
    private content: DemoContent,
    private speeds: DemoSpeeds,
    private paths: DemoPaths = defaultPaths,
  ) {}

  get state(): DemoState {
    const s: DemoState = { step: this.stepIdx, phase: this.phase, status: this.status };
    if (this.why) s.why = this.why;
    if (this.bridgeMm !== undefined) s.bridgeMm = this.bridgeMm;
    if (this.target) s.target = this.target;
    if (this.stallAt) s.stallAt = this.stallAt;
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
    // Past the flap's steps: the flap is raised at once, so that no bur stops on the gingiva.
    const flapEnd = this.content.steps.reduce((m, s, k) => (FLAP_KINDS.has(s.kind) ? k : m), -1);
    if (flapEnd >= 0 && this.stepIdx > flapEnd) this.host.ensureFlapRaised();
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
      case 'check':
        if (!a.ok()) return this.stall(a.why);
        this.queue.shift();
        return this.update(dt);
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

  /** The hand where it is, lifted off (nothing pressed). */
  private idle(): DemoInputs {
    this.turn = 0;
    return { pose: this.hand, action: false, turnDeg: 0, pull: null };
  }

  /** The hand where it is, pressed. */
  private held(turnDeg = 0, pull: Vec3 | null = null): DemoInputs {
    return { pose: this.hand, action: true, turnDeg, pull };
  }

  private go(phase: string): void {
    this.phase = phase;
    this.route = [];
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
    this.stallAt = { hand: this.hand?.tip ?? null, drawn: this.host.drawnTip() };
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
    const flap = h.landmarks.flap;
    const passes = (list: Pass[]): Action[] => list.map((pass): Action => ({ kind: 'pass', pass }));
    switch (s.kind) {
      // The flap (M3), with the gestures' own instruments: a case without a reference flap has
      // nothing to cut, lift or hold.
      case 'incise':
        this.queue = flap ? [setup(() => passes(this.paths.incision(flap)))] : [];
        break;
      case 'elevate':
        // Planned on the volume as the incision left it.
        this.queue = flap
          ? [setup(() => passes(this.paths.elevation(h.vol, flap, h.stripMm)))]
          : [];
        break;
      case 'retract':
        this.queue = flap
          ? [
              setup(() => passes([{ points: [this.paths.retractor(h.vol, flap)] }])),
              { kind: 'check', ok: () => h.flapReady(), why: ui.demo.whyFlapNotHeld },
            ]
          : [];
        break;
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
      case 'clear':
        this.queue = [setup(() => this.crownWay(s))];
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
    if (r.bone.length > yields)
      out.push(this.millWay(r, s.view, again), {
        kind: 'setup',
        tool: s.tool,
        irrigation: s.irrigation,
        view: s.view,
      });
    out.push({ kind: 'pull', widen, dir: r.dir });
    return out;
  }
  /**
   * The bone in a way out `r`, taken with the ball held against the way out (it comes down the
   * way the part will leave). Only that bone: room made for the head of the contra-angle would
   * more than double it; a point where the head stops is not planned (reachable). Taken again
   * (`again`, the part still held), the ball is held as the hand comes from the mouth: it cuts
   * all round, and what is left is where the tilt toward the cheek cannot get.
   */
  private millWay(
    r: { dir: Vec3; bone: number[] },
    view: DemoStep['view'],
    again: boolean,
  ): Action {
    const h = this.host;
    const down: Vec3 = [-r.dir[0], -r.dir[1], -r.dir[2]];
    return {
      kind: 'setup',
      tool: this.troughTool(),
      irrigation: true,
      view,
      then: () => {
        const radius = h.burRadiusMm() ?? this.troughRadius();
        const o = { ballRadiusMm: radius, passDepthMm: 1, axis: down };
        const passes = this.paths.region(h.vol, r.bone, {
          ...o,
          ...(again ? { axisAt: (p: Vec3) => h.toolAxisAt(p) } : {}),
          reachable: (p) => h.reachable(p),
        });
        return this.ballPasses(passes, down);
      },
    };
  }

  /**
   * The view turned down the bur over the passes, then the passes; a point the ball cannot get to
   * is left (the pull says whether the bone left still holds the part).
   */
  private ballPasses(passes: Pass[], down?: Vec3, dwell = false): Action[] {
    const pts = passes.flatMap((p) => p.points);
    if (pts.length)
      this.host.lookAlong(
        down ?? pts[0]!.axis,
        [0, 1, 2].map((q) => pts.reduce((a, p) => a + p.tip[q]!, 0) / pts.length) as Vec3,
      );
    return passes.map((pass): Action => ({
      kind: 'pass',
      pass: { points: pass.points.map((q) => ({ tip: q.tip, axis: q.axis })) },
      skipStuck: true,
      ...(dwell ? { dwell } : {}),
    }));
  }

  /**
   * Before the section (Binya, 9/12/2026): the way out of the crown still in place is chosen as
   * for its extraction (question 67), and the bone in it taken with the ball now, so that the
   * crown, once apart, comes out without more drilling. Bone that yields to the luxation is left
   * (question 68).
   */
  private crownWay(s: DemoStep): Action[] {
    const h = this.host;
    const sec = this.content.steps.find((x) => x.kind === 'section' && x.plane !== 'roots');
    const gap = (sec && h.burRadiusFor(sec.tool)) ?? 0.5;
    const c = this.paths.crown(h.vol, h.landmarks, { gapMm: gap });
    const ex = h.crownExit();
    const r = this.paths.rootExit(
      c.vol,
      h.landmarks,
      c.part,
      null,
      [],
      ex,
      s.exitConeDeg ? { coneDeg: s.exitConeDeg.value } : {},
    );
    if (r)
      this.exit = { dir: r.dir, boneVoxels: r.bone.length, lingualCortexVoxels: r.lingualCortex };
    const yields = (ex.yieldBoneMm3 ?? 0) / h.vol.spacing ** 3;
    // Then the bone still against the crown: the ball runs round it down to the enamel-cement
    // junction (Binya, 9/12/2026), none left touching the crown. Planned once the way out is
    // milled, on the volume as it is then.
    const contact: Action = {
      kind: 'setup',
      tool: this.troughTool(),
      irrigation: true,
      view: s.view,
      then: () =>
        this.ballPasses(
          this.paths.contact(h.vol, h.landmarks, {
            ballRadiusMm: h.burRadiusMm() ?? this.troughRadius(),
            axisAt: (p) => h.toolAxisAt(p),
            reachable: (p) => h.reachable(p),
          }),
          undefined,
          true,
        ),
    };
    if (!r || r.bone.length <= yields) {
      this.note = r ? ui.demo.crownWayYields : ui.demo.crownWayNone;
      return [contact];
    }
    const m = this.millWay(r, s.view, false);
    return [...(m.kind === 'setup' && m.then ? m.then() : []), contact];
  }

  /** Shown instead of the step's caption (the step had nothing to do). */
  private note: string | undefined;
  /** The view has been turned along the handle for this pull. */
  private pullLooked = false;
  /** Way the forceps pull the part held. */
  private pullDir: Vec3 = [0, 0, 1];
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
  /** Time spent at the current point (dwelling passes). */
  private dwelt = 0;

  private takePending(): void {
    if (this.pending) {
      this.go(this.pending);
      this.pending = null;
    }
  }

  /**
   * Bring the hand, lifted off, to `t`: back out along the instrument's axis, over the point,
   * then in along the point's axis (a straight move would go through the teeth). Over the
   * matter the App draws the instrument resting on it. True once there.
   */
  private travel(t: PathPoint, dt: number): boolean {
    this.target = t;
    const h = this.hand;
    const lift = FLAP_KINDS.has(this.step.kind) ? SOFT_LIFT_MM : LIFT_MM;
    if (!h) {
      // First appearance: above the point, along its axis.
      this.hand = { tip: along(t.tip, t.axis, -lift), axis: t.axis };
      this.route = [{ tip: t.tip, axis: t.axis }];
    } else if (!this.route.length) {
      const near = len(sub(t.tip, h.tip)) <= AT_POINT_MM && dot(h.axis, t.axis) > 0.9998;
      if (near) return true;
      this.route = [
        { tip: along(h.tip, h.axis, -lift), axis: h.axis },
        { tip: along(t.tip, t.axis, -lift), axis: t.axis },
        { tip: t.tip, axis: t.axis },
      ];
    }
    const S = this.speeds;
    let step = S.moveMmPerS * dt;
    let turn = S.tiltRadPerS * dt;
    while (this.route.length && this.hand) {
      const w = this.route[0] as HandPose;
      const cur = this.hand;
      const d = sub(w.tip, cur.tip);
      const l = len(d);
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(cur.axis, w.axis))));
      const tip = l <= step ? w.tip : along(cur.tip, d, step / l);
      const axis = turnToward(cur.axis, w.axis, turn);
      this.hand = { tip, axis };
      if (l > step || ang > turn) return false;
      step -= l;
      turn -= ang;
      this.route.shift();
    }
    return true;
  }

  /** Why the drawn bur does not reach `p`: short along the axis (the head stops it), or not cutting. */
  private whyShort(p: Vec3, axis: Vec3): string {
    const d = this.host.drawnTip();
    return d && dot(sub(p, d), axis) > AT_POINT_MM ? ui.demo.whyHeadStop : ui.demo.whyNoProgress;
  }

  /**
   * A point the bur cannot get to, while clearing a way out: it is left (the pull says whether
   * the bone left still holds the part) and the bur is lifted to go to the next one.
   */
  private skipPoint(pts: readonly PathPoint[]): DemoInputs {
    this.status = 'playing';
    this.why = undefined;
    this.stallAt = undefined;
    this.idx++;
    this.dwelt = 0;
    if (this.idx >= pts.length) this.go('release');
    else this.go('approach');
    return this.idle();
  }

  private doPass(a: Extract<Action, { kind: 'pass' }>, dt: number): DemoInputs {
    this.takePending();
    const pts = a.pass.points;
    const t = pts[Math.min(this.idx, pts.length - 1)] as PathPoint;
    const h = this.host;
    switch (this.phase) {
      case 'approach': {
        if (!this.travel(t, dt)) return this.idle();
        this.go('press');
        return this.held();
      }
      case 'press':
      case 'sweep': {
        if (FLAP_KINDS.has(this.step.kind)) return this.softSweep(pts, dt);
        // The hand holds the bur at the point; the App lets the drawn bur follow only as fast as
        // it cuts its way there.
        this.target = t;
        this.hand = { tip: t.tip, axis: t.axis };
        const d = h.drawnTip();
        const e = d ? shortOf(d, t.tip, t.axis) : Infinity;
        if (e <= AT_POINT_MM) {
          if (a.dwell && this.dwelt < (this.speeds.dwellS ?? 0)) {
            this.dwelt += dt;
            return this.held();
          }
          this.dwelt = 0;
          this.idx++;
          this.best = Infinity;
          this.stillS = 0;
          if (this.idx >= pts.length) this.go('release');
          else this.phase = 'sweep';
          return this.held();
        }
        if (a.skipStuck && this.stillS >= SKIP_STUCK_S) return this.skipPoint(pts);
        if (this.watch(e, dt, () => this.whyShort(t.tip, t.axis)))
          return a.skipStuck ? this.skipPoint(pts) : this.idle();
        return this.held();
      }
      default: {
        // release
        this.queue.shift();
        this.idx = 0;
        // Section: the next pass starts where this one ended (back and forth along the lines, one
        // step deeper): the bur stays down and sweeps on, rather than being lifted.
        const next = this.queue[0];
        const d = h.drawnTip();
        if (this.step.kind === 'section' && next?.kind === 'pass' && d && next.pass.points[0]) {
          if (len(sub(next.pass.points[0].tip, d)) <= CHAIN_MM) {
            this.pending = 'sweep';
            return this.held();
          }
        }
        this.pending = 'approach';
        return this.idle();
      }
    }
  }

  /**
   * Scalpel, Molt, retractor: the hand carries the instrument along the pass, pressed, at the
   * sweep speed; the App cuts, lifts or places it where the hand is (nothing holds it back).
   */
  private softSweep(pts: readonly PathPoint[], dt: number): DemoInputs {
    let budget = (this.speeds.sweepMmPerS ?? this.speeds.moveMmPerS) * dt;
    let tip = this.hand?.tip ?? (pts[0] as PathPoint).tip;
    while (this.idx < pts.length) {
      const p = (pts[this.idx] as PathPoint).tip;
      const d = len(sub(p, tip));
      if (d > budget) {
        tip = along(tip, sub(p, tip), budget / d);
        break;
      }
      tip = p;
      budget -= d;
      this.idx++;
    }
    const t = pts[Math.min(this.idx, pts.length - 1)] as PathPoint;
    this.target = t;
    this.hand = { tip, axis: t.axis };
    if (this.idx >= pts.length) this.go('release');
    else this.phase = 'sweep';
    return this.held();
  }

  private doLever(a: Extract<Action, { kind: 'lever' }>, dt: number): DemoInputs {
    this.takePending();
    switch (this.phase) {
      case 'approach': {
        const t = a.target();
        if (!t) return this.stall(ui.demo.whyNoProgress);
        if (!this.travel(t, dt)) return this.idle();
        this.before = a.count();
        this.turn = 0;
        this.go('lever');
        return this.held();
      }
      case 'lever': {
        if (a.done(this.before)) {
          this.go('release');
          return this.held(this.turn);
        }
        if (this.turn >= MAX_TURN_DEG) return this.stall(ui.demo.whyNoProgress);
        // The blade held where it went in, turned about its axis.
        this.turn = Math.min(MAX_TURN_DEG, this.turn + this.speeds.turnDegPerS * dt);
        return this.held(this.turn);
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
        // A chosen way out: the beaks at right angles to the handle (question 70) go in against
        // it, and the pull goes at right angles to the handle (Binya, 8/12/2026); the view looks
        // along the beaks, centred on the part.
        const axis = a.dir ? beaksFor(h.accessAxis, a.dir) : h.accessAxis;
        if (!this.pullLooked) {
          this.pullLooked = true;
          if (a.dir) h.lookAlong(axis, c);
        }
        if (!this.travel({ tip: c, axis }, dt)) return this.idle();
        this.before = h.extractions().count;
        this.pullDir = a.dir ?? h.pullFor(axis) ?? [-axis[0], -axis[1], -axis[2]];
        this.go('grip');
        return this.held();
      }
      case 'grip':
        // The beaks closed on the part, then the pull.
        this.go('pull');
        return this.held();
      case 'pull': {
        const ex = h.extractions();
        if (ex.count > this.before) {
          this.go('release');
          return this.idle();
        }
        this.stillS += dt;
        if (this.stillS >= this.content.stallSeconds.value)
          return this.stall(ui.demo.whyNoProgress);
        return this.held(0, this.pullDir);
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
