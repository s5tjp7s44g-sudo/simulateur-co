import * as THREE from 'three';
import tuning from '../../content/tuning.json';
import ui from '../../content/ui.json';
import errorsJson from '../../content/errors.json';
import caseJson from '../../content/case-procedural.json';
import { loadCase, type CaseInfo, type Vec3, type VolumeData } from '../anatomy/caseFormat';
import { VoxelVolume } from '../anatomy/VoxelVolume';
import { BONE_TISSUE, HARD_TISSUE, TOOTH38_TISSUE } from '../sim/drilling';
import { LABEL_TO_GROUP, RENDER_GROUP_COUNT, RenderGroup } from '../anatomy/labels';
import { ConstrainedCamera } from '../camera/ConstrainedCamera';
import { PointerInput } from '../input/PointerInput';
import { MeshPool } from '../meshing/MeshPool';
import { VolumeRenderer } from '../render/VolumeRenderer';
import { buildLandmarks } from '../render/LandmarksRenderer';
import { BurRenderer } from '../render/BurRenderer';
import { ElevatorRenderer } from '../render/ElevatorRenderer';
import { ForcepsRenderer } from '../render/ForcepsRenderer';
import { HandpieceRenderer } from '../render/HandpieceRenderer';
import { SoftToolRenderer } from '../render/SoftToolRenderer';
import { FlapRenderer } from '../render/FlapRenderer';
import { SoftTissue } from './softTissue';
import { inLingualNerve } from '../sim/softTissueChecks';
import type { SegmentId, SegmentStatus } from '../sim/incision';
import { FixedStepLoop } from './FixedStepLoop';
import { Ui } from './ui';
import { Tray } from './tray';
import { Joypad } from './joypad';
import { joystickStep, pivotHolds } from '../input/joysticks';
import {
  applyDrill,
  drillToward,
  chunksAffected,
  extractBox,
  speedTable,
  unionBox,
  type DrillParams,
  type VoxelBox,
} from '../sim/drilling';
import {
  axialEntry,
  IGNORE_LIGAMENT,
  IGNORE_SOFT_TISSUE,
  raycastVolume,
  type RayHit,
} from '../sim/raycast';
import { burOverlap, moveBur, settleBur, type BurBody } from '../sim/burProxy';
import { instrumentClear, nearestFreeTilt, stepTilt } from '../sim/autoTilt';
import { shankRadius, type BurPose } from '../sim/bur';
import {
  EventBus,
  type ContactStepEvent,
  type ErrorRecord,
  type FractureEvent,
  type LuxationEvent,
  type ExtractionEvent,
  type ReminderEvent,
  type SimEvents,
} from '../sim/events';
import { fragments, toothBox, tryFracture } from '../sim/fragments';
import { buildWatchMask, crownOnly, WATCH_LINGUAL_BONE } from '../sim/lingualMasks';
import { luxate, type LuxatedPart } from '../sim/luxation';
import {
  exitPath,
  yieldBoneFor,
  boneInPath,
  partArc,
  partNear,
  pullAcrossHandle,
  toothNear,
  type PartArc,
} from '../sim/extraction';
import { meshChunk, MesherScratch } from '../meshing/mesher';
import { CHUNK_SIZE } from '../anatomy/VoxelVolume';
import { RuleEngine, type ErrorDef } from '../rules/RuleEngine';
import { Reminders } from '../rules/Reminders';
import { BURS, ELEVATORS, FORCEPS, SOFT_TOOLS, ToolState } from '../tools/ToolState';
import { bladeFit, headStop, instrumentFrame, mesialOf } from '../tools/instrumentPose';
import demoJson from '../../content/demo.json';
import { DemoBar } from './demoBar';
import { type DemoInputs, DemoPlayer, type DemoHost, type DemoState } from '../demo/DemoPlayer';
import type { DemoContent } from '../demo/types';

const SIM_DT = 1 / 60;
/** Ray-march table that stops at every solid voxel, gingiva included (soft-tissue instruments). */
const IGNORE_NONE = new Uint8Array(256);
const ALL_GROUPS = Array.from({ length: RENDER_GROUP_COUNT }, (_, i) => i);

/** Exposed on window for smoke tests and debugging. */
export interface AppDebug {
  ready: boolean;
  caseInfo?: CaseInfo;
  meshes?: number;
  triangles?: number;
  fps?: number;
  meshingMs?: number;
  camera?: ConstrainedCamera;
  removedMm3?: number;
  /** Of it, bone and tooth 38 (mm³; demo diagnosis). */
  removedBoneMm3?: number;
  /**
   * Drill steps that took matter from bone lingual of the 38's middle (WATCH_LINGUAL_BONE): the
   * demo touches none (Binya, 14/12/2026). A count for the tests, not a rule of free play.
   */
  lingualBoneSteps?: number;
  removedToothMm3?: number;
  errors?: ErrorRecord[];
  reminders?: ReminderEvent[];
  remeshMs?: number;
  tools?: ToolState;
  /** Fragments of the 38 (pieces of at least tuning.section.minFragmentMm3). */
  fragments?: number;
  fractures?: FractureEvent[];
  luxations?: LuxationEvent[];
  extractions?: ExtractionEvent[];
  /** Parts of the 38 extracted with forceps. */
  extracted?: number;
  /** All of the 38 has been extracted. */
  avulsionComplete?: boolean;
  /** Centres (world, drawn position) of the luxated parts not yet extracted. */
  luxatedCentres?: Vec3[];
  /** Pull direction for a drag (dx, dy) with the current instrument (validation scripts). */
  pullDir?: (dx: number, dy: number) => Vec3 | null;
  /** Exit test of luxated part `i` (as in luxatedCentres) along `dir` (validation scripts). */
  exitTest?: (
    i: number,
    dir: Vec3,
    ignoreBone?: boolean,
  ) => { status: string; by?: string; atMm?: number; at?: Vec3 } | null;
  /** Bone in the way of luxated part `i` pulled along `dir`: voxel centres (diagnosis). */
  boneInWay?: (i: number, dir: Vec3) => Vec3[] | null;
  /** Simulated time (s). */
  simTime?: number;
  /** Where the instrument is held on screen (mouse, touch or joysticks). */
  pointer?: { x: number; y: number; inside: boolean; pressed: boolean };
  /** Simulated time of the press that put the bur down, while it is pressed. */
  burPressedAt?: number | null;
  /** Way out along the curve of each luxated part's roots (null: straight part). */
  partExits?: () => (Vec3 | null)[];
  /** Current elevator turn (degrees) while engaged, else null. */
  elevatorTurnDeg?: number | null;
  /** Blade direction of the syndesmotome / elevator drawn, if any. */
  bladeDir?: Vec3 | null;
  /** Current instrument pose (tip and axis), if any. */
  pose?: BurPose | null;
  /** Where the hand puts the bur (the drawn bur lags behind it against intact matter). */
  burTarget?: BurPose | null;
  /** Overlap of the drawn bur with matter, by part (validation scripts). */
  burOverlap?: (pose: BurPose) => number[];
  ballRideUp?: boolean;
  /** Client-space position of a world point (mm), for tests and screenshots. */
  project?: (p: Vec3) => [number, number];
  /**
   * Client-space pointer position (on the handle) that brings the hovering instrument's tip to
   * a world point (mm), for tests and screenshots.
   */
  pointerForTip?: (p: Vec3) => [number, number];
  /**
   * Drill with a bur at a fixed pose for `seconds` (simulated, irrigation on), without the
   * pointer: to prepare validation screenshots (bone window, section) in scripted scenarios.
   */
  drillAt?: (burId: string, tip: Vec3, axis: Vec3, seconds: number) => void;
  /** Label and density of the voxel at a world point (validation scripts). */
  sample?: (p: Vec3) => { label: number; density: number } | null;
  /** Label under a client-space point (soft tissue ignored), or null. */
  pickLabel?: (clientX: number, clientY: number) => number | null;
  /** State of the « Démo du geste », while it runs. */
  demo?: DemoState | null;
  /** Inputs the demo gave at the last simulation step (diagnosis). */
  demoInputs?: DemoInputs;
  /** Where the instrument would rest with the pointer at (x, y) (diagnosis). */
  hoverAt?: (x: number, y: number) => Vec3 | null;
  /** Last tilt about the tip while hovering (diagnosis). */
  pivot?: { tip0: Vec3; hover: Vec3 | null; drawnStart: Vec3 | null; ok: boolean };
  /** Controls of the demo (as its bar's buttons), for tests. */
  demoControl?: {
    pause(): void;
    play(): void;
    quit(): void;
    speed(x: number): void;
    /** Passes planned for the current step. */
    plan(): { points: { tip: Vec3; axis: Vec3 }[] }[];
  };
  /** The flap (M3): voxels lifted, reflected or in place, the retractor, the cuts' grade. */
  flap?: {
    lifted: number;
    reflected: boolean;
    retractor: 'buccal' | 'lingual' | null;
    incision: Record<SegmentId, SegmentStatus>;
  };
  /**
   * E2e and demo skip: reference incision, full elevation, retractor placed buccally. Returns
   * what it did (voxels opened by the cuts, lifted, torn), or null without a reference flap.
   */
  liftFlap?: () => { opened: number; lifted: number; torn: number } | null;
}

/** A luxated part of the 38, out of the volume and drawn on its own. */
interface LuxatedEntry {
  part: LuxatedPart;
  mesh: THREE.Group;
  t0: number;
  /** Curve of its roots, followed when it is pulled out (null: it slides straight). */
  arc: PartArc | null;
  /** Set once the part is pulled out with forceps: start time and pull direction. */
  extracting?: { t0: number; dir: Vec3 };
}

/** How long the pad keeps saying that the angulation was corrected (s), to be read. */
const AUTO_TILT_NOTE_S = 2;

export class App {
  readonly debug: AppDebug = { ready: false };
  readonly bus = new EventBus<SimEvents>();
  readonly tools = new ToolState(tuning.drilling.defaultForce.value);
  readonly input: PointerInput;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera3: THREE.PerspectiveCamera;
  private cam!: ConstrainedCamera;
  private volumeRenderer = new VolumeRenderer();
  private burRenderer = new BurRenderer();
  private elevatorRenderer = new ElevatorRenderer();
  private forcepsRenderer = new ForcepsRenderer();
  private handpieceRenderer = new HandpieceRenderer();
  /** Soft-tissue instrument in hand, and the retractor left on the field. */
  private softRenderer = new SoftToolRenderer();
  private retractorRenderer = new SoftToolRenderer();
  /** The lifted gingiva, drawn turned about its hinges. */
  private flapRenderer: FlapRenderer;
  /** Scalpel, Molt, retractor and the flap (M3); null for a case without a reference flap. */
  private soft: SoftTissue | null = null;
  /** Scalpel: where the blade was at the last step of this stroke. */
  private cutFrom: Vec3 | null = null;
  /** A soft-tissue instrument is pressed (the retractor is placed at the start of a press). */
  private softPressed = false;
  /** Width direction of the soft-tissue instrument drawn, and of the placed retractor. */
  private softWidthDir: Vec3 | null = null;
  private retractorWidthDir: Vec3 | null = null;
  /** Gingiva in place stopped the instrument during this press: its reminder was shown. */
  private gingivaReminded = false;
  /** Version of the flap's pieces drawn, and when they were last meshed (ms). */
  private flapDrawn = -1;
  private flapMeshedAt = -Infinity;
  private landmarks: THREE.Group | null = null;
  private ui: Ui;
  private tray: Tray;
  /** Touch joysticks (Binya, 7/12/2026), on by default on touch screens. */
  private joypad!: Joypad;
  private joyOn = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  /** Action of the joypad at the last step (its press and release drive the pointer's). */
  private joyAction = false;
  /** Tip about which the right stick tilts the instrument, during one push of the stick. */
  /** Joysticks: the point of the bur's axis at depth 0 while drilling (where it was put down). */
  /** The head of the handpiece holds the bur up (it would go deeper). */
  private headStopped = false;
  /**
   * Shift of the hand's tip while pressed, so that the tip stays put when the angulation turns
   * by itself (see autoTilt).
   */
  private tipShift: Vec3 = [0, 0, 0];
  /** The angulation turned by itself at the last step. */
  private autoTilted = false;
  /** Simulated time until which the pad says the angulation was corrected (readable). */
  private autoTiltNoteUntil = -Infinity;
  /** Finger on the field (joysticks): last position, and the move not yet made (px). */
  private fieldFinger: [number, number] | null = null;
  private fieldMove: [number, number] = [0, 0];
  /** The bur removed matter at the last simulation step (the drilling indicator). */
  private cutting = false;
  /** « Démo du geste » (design 2026-12-07): the player drives the joypad. */
  private demo: DemoPlayer | null = null;
  /** What the demo holds at this simulation step (its pose, press, turn, pull). */
  private script: DemoInputs | null = null;
  /** Simulation steps per frame during the demo (×1 or ×4). */
  private demoSpeed = 1;
  /** Joystick option before the demo, given back on exit. */
  private demoJoyWas = false;
  /** Fast-forward in progress: no rendering. */
  private demoFast = false;
  /** Caption banner and controls of the demo. */
  private demoBar: DemoBar | null = null;
  private joyPivot: Vec3 | null = null;
  /** Tip of the drawn instrument at the start of that push. */
  private joyPivotDrawn: Vec3 | null = null;
  /** The reminder to take a finger rest is shown once, at the first drilling (question 59). */
  private restReminded = false;
  private vol: VoxelVolume | null = null;
  private pool: MeshPool | null = null;
  private rules: RuleEngine;
  private reminders: Reminders;
  private drillParams: DrillParams;
  private simTime = 0;
  private loop = new FixedStepLoop(SIM_DT, (dt) => this.simStep(dt));
  private pointer = { x: 0, y: 0, inside: false, pressed: false, pressure: 0.5 };
  private pose: BurPose | null = null;
  /** Simulated time of the press that put the bur down (it cuts only after the start delay). */
  private burPressedAt: number | null = null;
  /** Drawn bur while pressed: follows the hand only through free or drilled space. */
  private burDrawn: BurPose | null = null;
  private settleCache: { key: string; pose: BurPose } | null = null;
  private removedTotal = 0;
  private removedBone = 0;
  private removedTooth = 0;
  private dirtyBox: VoxelBox | null = null;
  private dirtyGroups = new Set<number>();
  private meshing = false;
  private raycaster = new THREE.Raycaster();
  private frames = 0;
  private fpsT0 = performance.now();
  /** Bounding box of the 38 (fragments and fracture work inside it). */
  private tooth: VoxelBox | null = null;
  private minFragmentVoxels = 1;
  private fragmentsDirty = false;
  private fragmentsT = 0;
  private fractures: FractureEvent[] = [];
  private luxations: LuxationEvent[] = [];
  /** Parts of the 38 luxated with the elevator: out of the volume, drawn on their own. */
  private luxatedParts: LuxatedEntry[] = [];
  /** Forceps closed on the pointer press: fixed tip and axis, the part held (if any). */
  private forcepsHold: {
    tip: Vec3;
    axis: Vec3;
    x0: number;
    y0: number;
    part: LuxatedEntry | null;
    attempted: boolean;
    /** Displacement of the part taken out, kept while the button stays pressed. */
    carry?: Vec3;
  } | null = null;
  private extractions: ExtractionEvent[] = [];
  /** Where the last pull was stopped, shown for a moment. */
  private blockMarker = new THREE.Mesh(
    new THREE.SphereGeometry(0.7, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xe0413a,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    }),
  );
  private blockMarkerT = -Infinity;
  private extracted = 0;
  /** Elevator engaged in the groove: fixed tip and axis, turn from the horizontal drag. */
  private elevator: {
    tip: Vec3;
    axis: Vec3;
    bladeDir: Vec3 | null;
    x0: number;
    turnDeg: number;
    attempted: boolean;
  } | null = null;
  /** While pressed: grip depth along the line of sight, and plunge of the bur (mm). */
  private hold: { gripDepth: number; u: number; u0?: number } | null = null;
  /** Handle direction and blade direction of the instrument drawn. */
  private handleDir: Vec3 | null = null;
  private bladeDir: Vec3 | null = null;
  /** Last blade orientation, kept so that the blade does not flicker on a flat surface. */
  private lastBladeDir: Vec3 | null = null;
  private bladeFitCache: { key: string; fit: { dir: Vec3; tip: Vec3 } | null } | null = null;
  /** Counts the edits of the volume other than drilling (fracture, luxation, scripted carving). */
  private volEdits = 0;
  private tiltKey = false;
  private tiltLatched = false;

  constructor(private readonly root: HTMLElement) {
    const canvas = document.createElement('canvas');
    canvas.id = 'viewport';
    canvas.setAttribute('aria-label', 'Champ opératoire 3D');
    root.append(canvas);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
    this.scene.background = new THREE.Color(0x1c2430);
    this.camera3 = new THREE.PerspectiveCamera(tuning.camera.fovDeg.value, 1, 1, 2000);

    // Lighting: soft ambient + a headlight that follows the camera (like an operating light).
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.1));
    const head = new THREE.DirectionalLight(0xffffff, 1.6);
    head.position.set(0.3, 0.5, 1);
    this.camera3.add(head);
    this.scene.add(
      this.camera3,
      this.volumeRenderer.root,
      this.burRenderer.root,
      this.elevatorRenderer.root,
      this.forcepsRenderer.root,
      this.blockMarker,
      this.handpieceRenderer.root,
      this.softRenderer.root,
      this.retractorRenderer.root,
    );
    this.flapRenderer = new FlapRenderer((m, g) => this.volumeRenderer.buildMesh(m, g));
    // In the gingiva's group: the « Gencive » options show, hide or fade it with the rest.
    (this.volumeRenderer.groups[RenderGroup.SoftTissue] as THREE.Group).add(this.flapRenderer.root);

    const d = tuning.drilling;
    this.drillParams = {
      baseRate: d.baseRemovalPerSecond.value,
      speedByLabel: speedTable(d.relativeSpeed.value),
      watchMargin: tuning.rules.ianMarginMm.value + 0.25,
    };
    this.rules = new RuleEngine(
      errorsJson.errors as ErrorDef[],
      {
        ianMarginMm: tuning.rules.ianMarginMm.value,
        noIrrigationSeconds: tuning.rules.noIrrigationSeconds.value,
        cooldownSeconds: tuning.rules.errorCooldownSeconds.value,
        dryGapSeconds: tuning.rules.dryGapSeconds.value,
      },
      (r) => this.bus.emit('error', r),
    );
    this.reminders = new Reminders(
      {
        wrongBurSeconds: tuning.reminders.wrongBurSeconds.value,
        repeatSeconds: tuning.reminders.wrongBurRepeatSeconds.value,
        resetAfterSeconds: tuning.rules.errorCooldownSeconds.value,
      },
      (r) => this.bus.emit('reminder', r),
    );
    this.debug.errors = this.rules.records;
    this.debug.extractions = this.extractions;
    this.debug.extracted = 0;
    this.debug.reminders = this.reminders.records;
    this.debug.pickLabel = (x, y) => {
      if (!this.vol) return null;
      const hit = this.rayFromClient(x, y);
      return hit ? hit.label : null;
    };
    this.debug.hoverAt = (x, y) => this.hoverTip(x, y)?.tip ?? null;
    this.debug.tools = this.tools;
    this.debug.pointer = this.pointer;
    this.debug.fractures = this.fractures;
    this.debug.luxations = this.luxations;
    this.debug.project = (p) => {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera3);
      const rect = this.renderer.domElement.getBoundingClientRect();
      return [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height];
    };

    this.debug.drillAt = (burId, tip, axis, seconds) => {
      const bur = BURS.find((b) => b.id === burId);
      if (!bur || !this.vol) return;
      for (let t = 0; t < seconds; t += SIM_DT) {
        const r = applyDrill(this.vol, bur.shape, { tip, axis }, SIM_DT, 1, this.drillParams);
        this.dirtyBox = unionBox(this.dirtyBox, r.changed);
        this.volEdits++;
        for (const l of r.labelsTouched) {
          const g = LABEL_TO_GROUP[l] as number;
          if (g !== 255) this.dirtyGroups.add(g);
        }
      }
      this.fragmentsDirty = true;
    };
    this.debug.liftFlap = () => this.liftFlap();
    this.debug.pullDir = (dx, dy) =>
      this.pose ? this.pullDirection(this.handleOf(this.pose.axis), dx, dy) : null;
    this.debug.exitTest = (i, dir, ignoreBone = false) => {
      const free = this.luxatedParts.filter((lp) => !lp.extracting);
      const lp = free[i];
      if (!lp || !this.vol) return null;
      const X = tuning.extraction;
      return exitPath(
        this.vol,
        lp.part,
        dir,
        free.filter((o) => o !== lp).map((o) => ({ part: o.part, offset: o.part.offset })),
        {
          sweepMm: X.sweepMm.value,
          blockFraction: X.blockFraction.value,
          minBlockVoxels: X.minBlockVoxels.value,
          yieldBoneMm3: yieldBoneFor(lp.part, X),
          ignoreBone,
          arc: lp.arc,
        },
      );
    };
    this.debug.boneInWay = (i, dir) => {
      const lp = this.luxatedParts.filter((o) => !o.extracting)[i];
      const vol = this.vol;
      if (!lp || !vol) return null;
      const { bone } = boneInPath(vol, lp.part, dir, {
        sweepMm: tuning.extraction.sweepMm.value,
        arc: lp.arc,
      });
      return bone.map((n): Vec3 => {
        const x = n % vol.nx;
        const y = Math.floor(n / vol.nx) % vol.ny;
        const z = Math.floor(n / (vol.nx * vol.ny));
        return [
          vol.origin[0] + x * vol.spacing,
          vol.origin[1] + y * vol.spacing,
          vol.origin[2] + z * vol.spacing,
        ];
      });
    };
    this.debug.partExits = () =>
      this.luxatedParts.filter((lp) => !lp.extracting).map((lp) => lp.arc?.exit ?? null);
    this.debug.sample = (p) => {
      if (!this.vol) return null;
      const [i, j, k] = this.vol.worldToVoxel(p);
      if (!this.vol.inBounds(i, j, k)) return null;
      const idx = this.vol.index(i, j, k);
      return { label: this.vol.labels[idx] as number, density: this.vol.density[idx] as number };
    };
    this.debug.burOverlap = (pose) => {
      const bur = this.tools.bur;
      if (!bur || !this.vol) return [];
      const b = this.burBody();
      return [
        burOverlap(this.vol, bur.shape, pose, b),
        burOverlap(this.vol, bur.shape, pose, { ...b, headRadiusMm: 0 }),
        burOverlap(this.vol, bur.shape, pose, { ...b, headRadiusMm: 0, reachMm: 0 }),
        burOverlap(this.vol, bur.shape, pose, { ...b, workingPart: false }),
      ];
    };
    this.debug.pointerForTip = (p) => {
      const project = this.debug.project as (p: Vec3) => [number, number];
      const target = project(p);
      // First guess: the grip point, one grip-to-tip vector away from the tip.
      const geo = this.tools.geometry;
      let q: [number, number] = [...target];
      if (geo) {
        const ray = this.viewRay(target[0], target[1]);
        const v = instrumentFrame(this.toolAxis(ray.dir), ray.dir, this.handleRef(), geo).gripToTip;
        q = project([p[0] - v[0], p[1] - v[1], p[2] - v[2]]);
      }
      for (let it = 0; it < 6; it++) {
        const h = this.hoverTip(q[0], q[1]);
        if (!h) break;
        const at = project(h.tip);
        q = [q[0] + target[0] - at[0], q[1] + target[1] - at[1]];
      }
      return q;
    };

    this.ui = new Ui(
      root,
      {
        onDemo: () => App.goDemo(0),
        onSoftTissue: (mode) => {
          this.volumeRenderer.setSoftTissue(mode);
          this.volumeRenderer.syncRenderOrder();
        },
        onBoneTransparent: (on) => {
          this.volumeRenderer.setBoneTransparent(on);
          this.volumeRenderer.syncRenderOrder();
        },
        onCanal: (on) => {
          this.volumeRenderer.setCanalXray(on);
          this.volumeRenderer.syncRenderOrder();
        },
        onLandmarks: (on) => {
          if (this.landmarks) this.landmarks.visible = on;
        },
        onResetView: () => this.cam?.reset(),
        onToggleTray: () => this.toggleTray(),
        onJoysticks: (on) => {
          this.joyOn = on;
          this.updateJoypad();
        },
      },
      { joysticks: this.joyOn },
    );
    // While the demo is open the instrument is the demo's: the tray only shows it.
    this.tray = new Tray(root, this.tools, {
      onBur: (id) => {
        if (this.demo) return this.tray.refresh();
        this.selectTool(id);
      },
      onHandpiece: (id) => {
        if (this.demo) return this.tray.refresh();
        this.tools.handpieceId = id;
        this.tools.clampTilt();
        this.tray.refresh();
      },
      onTiltMode: (on) => {
        if (this.demo) return this.tray.refresh();
        this.tiltLatched = on;
        this.syncTiltMode();
      },
      onStraighten: () => {
        if (this.demo) return;
        this.tools.resetTilt();
        this.tray.refresh();
      },
      onForce: (f) => {
        if (this.demo) return this.tray.refresh();
        this.tools.setForce(f);
        this.tray.refresh();
      },
    });
    const J = tuning.input;
    this.joypad = new Joypad(root, {
      radiusPx: J.joystickRadiusPx.value,
      deadZone: J.joystickDeadZone.value,
    });
    this.tray.setRemoved(0);
    this.bus.on('error', (r) => this.tray.addError(r));
    this.bus.on('reminder', (r) => this.tray.addReminder(r.id, r.detail));

    const rot = tuning.input.rotateRadPerPx.value;
    const tiltK = tuning.input.tiltRadPerPx.value;
    this.input = new PointerInput(
      canvas,
      {
        // Up-down reversed at Binya's request (6/12/2026); left-right back to the first sense
        // after trying it (Binya, 6/12/2026).
        orbit: (dx, dy) => !this.demoPlaying && this.cam?.orbit(dx * rot, -dy * rot),
        pan: (dx, dy) => {
          if (!this.cam || this.demoPlaying) return;
          const h = canvas.clientHeight || 1;
          const viewH = 2 * this.cam.distance * Math.tan((this.camera3.fov * Math.PI) / 360);
          this.cam.pan(dx / h, dy / h, viewH);
        },
        zoom: (f) => !this.demoPlaying && this.cam?.zoom(f),
        tilt: (dx, dy) => {
          if (this.demo) return;
          // The handle follows the drag (screen y grows downwards); the tip stays in place.
          const [tx, ty] = this.tools.tilt;
          this.tools.setTilt(tx + dx * tiltK, ty - dy * tiltK);
          this.tray.refresh();
        },
        twist: (a) => !this.demoPlaying && this.cam?.twist(a),
        force: (steps) => {
          this.tools.setForce(this.tools.force + steps * tuning.input.forcePerWheelStep.value);
          this.tray.refresh();
        },
        tool: (phase, x, y, pressure) => {
          if (this.demo) return;
          if (this.joyOn) {
            // Joysticks: a finger on the field moves the instrument by as much as it slides
            // (it need not cover the instrument); « Fraiser » presses it (Binya, 8/12/2026).
            const last = this.fieldFinger;
            if (phase === 'move' && last) {
              this.fieldMove[0] += x - last[0];
              this.fieldMove[1] += y - last[1];
            }
            this.fieldFinger = phase === 'up' ? null : [x, y];
            return;
          }
          this.pointer.x = x;
          this.pointer.y = y;
          this.pointer.pressure = pressure;
          this.pointer.pressed = phase !== 'up';
          this.pointer.inside = true;
        },
      },
      tuning.input.zoomPerWheelStep.value,
    );
    canvas.addEventListener('pointermove', (e) => {
      // While tilting, the tip stays where it was. The demo holds the instrument. With the
      // joysticks, the finger moves the instrument by its slide, not to where it is.
      if (this.input.tilting || this.demo || this.joyOn) return;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.inside = true;
    });
    canvas.addEventListener('pointerleave', () => {
      if (!this.demo && !this.joyOn) this.pointer.inside = false;
    });
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'r' || e.key === 'R') this.cam?.reset();
      if (e.key === 'Escape') this.ui.showHelp(false);
      if (e.key === 'm' || e.key === 'M') this.toggleTray();
      // While the demo is open, the keys below would change the demo's instrument.
      if (this.demo) return;
      if ((e.key === 'a' || e.key === 'A') && !e.repeat) {
        this.tiltKey = true;
        this.syncTiltMode();
      }
      if (e.key === '0') this.selectTool(null);
      // Letters in either case (the soft-tissue instruments: b, d, e).
      const key = e.key.toLowerCase();
      const tool = [...SOFT_TOOLS, ...BURS, ...ELEVATORS, ...FORCEPS].find(
        (b) => b.shortcut === key,
      );
      if (tool) this.selectTool(tool.id);
    });
    const releaseTiltKey = () => {
      this.tiltKey = false;
      this.syncTiltMode();
    };
    window.addEventListener('keyup', (e: KeyboardEvent) => {
      if (e.key === 'a' || e.key === 'A') releaseTiltKey();
    });
    window.addEventListener('blur', releaseTiltKey);
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Load a case from its URL, or from a loader (e.g. the procedural case generated in place). */
  async start(
    source: string | (() => Promise<{ info: CaseInfo; volume: VolumeData }>),
  ): Promise<void> {
    try {
      this.ui.setStatus(ui.loading);
      // Let the status paint before a possibly long synchronous generation.
      await new Promise((r) => setTimeout(r, 0));
      const { info, volume } = typeof source === 'string' ? await loadCase(source) : await source();
      this.debug.caseInfo = info;
      const vol = new VoxelVolume(volume);
      this.vol = vol;

      const c = tuning.camera;
      this.cam = new ConstrainedCamera(info.landmarks.focus as Vec3, c.defaultDistanceMm.value, {
        accessAxis: c.accessAxis.value as Vec3,
        accessConeRad: (c.accessConeDeg.value * Math.PI) / 180,
        minDistance: c.distanceMm.value[0] as number,
        maxDistance: c.distanceMm.value[1] as number,
        panLimit: c.panLimitMm.value,
      });
      this.debug.camera = this.cam;

      // Lingual watch masks and the 38's box, from the intact case (M2a).
      this.drillParams.watch = buildWatchMask(
        vol,
        60,
        crownOnly(info.landmarks),
        info.landmarks.axis38.point[2],
      );
      this.debug.lingualBoneSteps = 0;
      this.tooth = toothBox(vol);
      this.minFragmentVoxels = Math.max(
        1,
        Math.round(tuning.section.minFragmentMm3.value / vol.spacing ** 3),
      );
      this.updateFragments();
      // The gingiva is in place (M3): incised, elevated and held off with the instruments.
      const ref = info.landmarks.flap;
      if (ref) {
        const F = tuning.flap;
        const scalpel = SOFT_TOOLS.find((t) => t.role === 'incision');
        const molt = SOFT_TOOLS.find((t) => t.role === 'elevation');
        this.soft = new SoftTissue(vol, ref, {
          cut: {
            halfWidthMm: (scalpel?.workingWidthMm ?? 0.5) / 2,
            // Non-clinical: full thickness and a millimetre more, so every cut goes through.
            depthMm: caseJson.softTissue.thicknessMm.value + 1,
          },
          reachMm: (molt?.workingWidthMm ?? 8) / 2,
          stripMm: caseJson.flap.distalLingualStripMm.value,
          envelopeTolMm: F.envelopeTolMm.value,
          incisionTolMm: F.incisionTolMm.value,
          coverFraction: F.segmentCoverFraction.value,
          lingualMarginMm: caseJson.flap.lingualIncisionMarginMm.value,
          maxStrokeStepMm: F.maxStrokeStepMm.value,
        });
        this.updateFlapDebug();
      }

      this.landmarks = buildLandmarks(info.landmarks);
      this.landmarks.visible = false;
      this.scene.add(this.landmarks);

      this.ui.setStatus(ui.loadingMeshing);
      const t0 = performance.now();
      this.pool = new MeshPool(vol);
      const chunks = Array.from({ length: vol.chunkCount }, (_, i) => i);
      await this.pool.mesh(chunks, ALL_GROUPS, (r) => {
        this.volumeRenderer.setChunk(r.chunk, r.group, 'empty' in r ? null : r);
      });
      this.debug.meshingMs = Math.round(performance.now() - t0);
      this.volumeRenderer.syncRenderOrder();
      const s = this.volumeRenderer.stats();
      this.debug.meshes = s.meshes;
      this.debug.triangles = s.triangles;
      this.ui.setStatus(null);
      this.debug.ready = true;
      const q = new URLSearchParams(location.search);
      if (q.get('demo') === '1') await this.startDemo(Number(q.get('step')) || 0);
    } catch (err) {
      console.error(err);
      this.ui.setStatus(`${ui.loadError} ${(err as Error).message}`, true);
    }
  }

  /** The demo is playing: the user's hands are off the instrument and the camera. */
  private get demoPlaying(): boolean {
    return this.demo?.state.status === 'playing';
  }

  /**
   * Start the « Démo du geste » at step `step` (0-based). Earlier steps are replayed first,
   * fast, without drawing, so the volume is as the demo leaves it (« Étape précédente »).
   */
  private async startDemo(step: number): Promise<void> {
    if (!this.vol || !this.debug.caseInfo) return;
    this.demoJoyWas = this.joyOn;
    // The demo holds the instrument itself: no joysticks while it plays.
    this.joyOn = false;
    this.updateJoypad();
    const A = (demoJson as DemoContent).animation;
    this.demo = new DemoPlayer(this.demoHost(), demoJson as DemoContent, {
      moveMmPerS: A.moveMmPerS.value,
      tiltRadPerS: (A.tiltDegPerS.value * Math.PI) / 180,
      turnDegPerS: A.turnDegPerS.value,
      dwellS: A.dwellS.value,
      ...(A.sweepMmPerS ? { sweepMmPerS: A.sweepMmPerS.value } : {}),
    });
    this.debug.demo = this.demo.state;
    const steps = (demoJson as DemoContent).steps;
    this.demoBar = new DemoBar(this.root, steps, Math.min(step, steps.length - 1), {
      onPlayPause: () => {
        if (!this.demo) return;
        if (this.demo.state.status === 'playing') this.demo.pause();
        else this.demo.play();
      },
      onStep: (k) => App.goDemo(k),
      onSpeed: (fast) => (this.demoSpeed = fast ? 4 : 1),
      onQuit: () => this.stopDemo(),
    });
    this.debug.demoControl = {
      pause: () => this.demo?.pause(),
      play: () => this.demo?.play(),
      quit: () => this.stopDemo(),
      speed: (x) => (this.demoSpeed = x),
      plan: () => this.demo?.plan ?? [],
    };
    if (step > 0) await this.demoFastForward(step);
  }

  /** Run the simulation without drawing until the demo reaches `step`. */
  private async demoFastForward(step: number): Promise<void> {
    const demo = this.demo;
    if (!demo) return;
    this.demoFast = true;
    this.ui.setStatus(ui.demo.preparing);
    while (demo.state.step < step && demo.state.status === 'playing') {
      const t0 = performance.now();
      // Slices of simulation, so the page stays responsive.
      while (
        performance.now() - t0 < 40 &&
        demo.state.step < step &&
        demo.state.status === 'playing'
      )
        this.simStep(SIM_DT);
      if (this.fragmentsDirty) this.updateFragments();
      await new Promise((r) => setTimeout(r, 0));
    }
    // Stop at the start of the step: instrument lifted.
    if (demo.state.status === 'playing') demo.pause();
    this.script = null;
    this.pointer.pressed = false;
    this.joyAction = false;
    this.ui.setStatus(null);
    this.demoFast = false;
    if (demo.state.status === 'paused') demo.play();
  }

  /** Leave the demo: the hands and the joystick option go back to the user. */
  private stopDemo(): void {
    if (!this.demo) return;
    this.demo = null;
    this.debug.demo = null;
    this.script = null;
    this.pointer.pressed = false;
    this.joyAction = false;
    this.joyOn = this.demoJoyWas;
    this.demoSpeed = 1;
    this.updateJoypad();
    this.demoBar?.remove();
    this.demoBar = null;
    // A reload now opens the simulator, not the demo.
    const q = new URLSearchParams(location.search);
    q.delete('demo');
    q.delete('step');
    const qs = q.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
  }

  /** Open the demo at step `k` (0-based): a reload, so the volume starts from the case. */
  private static goDemo(k: number): void {
    const q = new URLSearchParams(location.search);
    q.set('demo', '1');
    if (k > 0) q.set('step', String(k));
    else q.delete('step');
    location.search = q.toString();
  }

  /** Place the camera as the UI's view buttons do. */
  private setView(v: 'access' | 'axis38'): void {
    void v;
    // Both demo views start from the access view (the only preset view so far).
    this.cam?.reset();
    this.syncCamera();
  }

  private syncCamera(): void {
    if (!this.cam) return;
    const p = this.cam.position();
    const { up } = this.cam.basis();
    this.camera3.position.set(p[0], p[1], p[2]);
    this.camera3.up.set(up[0], up[1], up[2]);
    this.camera3.lookAt(this.cam.target[0], this.cam.target[1], this.cam.target[2]);
    this.camera3.updateMatrixWorld();
  }

  /** What the demo player reads from the App, and the set-up it changes as the UI buttons do. */
  private demoHost(): DemoHost {
    const vol = this.vol as VoxelVolume;
    const landmarks = (this.debug.caseInfo as CaseInfo).landmarks;
    const acc = tuning.camera.accessAxis.value;
    const al = Math.hypot(acc[0] as number, acc[1] as number, acc[2] as number);
    /**
     * Axis of the instrument in hand with its tip over `p`: the pointer holds the handle, so the
     * line of sight is taken where the pointer would be.
     */
    const axisAt = (p: Vec3): Vec3 => {
      const q = (this.debug.pointerForTip as (p: Vec3) => [number, number])(p);
      return this.toolAxis(this.viewRay(q[0], q[1]).dir);
    };
    /** Centre of the first luxated part not extracted, where it lies now. */
    const partCentre = (): Vec3 | null => {
      const lp = this.luxatedParts.find((o) => !o.extracting);
      if (!lp) return null;
      const { origin: o, dims, spacing, offset } = lp.part;
      return [0, 1, 2].map(
        (q) => (o[q] as number) + ((dims[q] as number) * spacing) / 2 + (offset[q] as number),
      ) as Vec3;
    };
    return {
      vol,
      landmarks,
      // The camera's access axis points out of the mouth; the instruments go the other way.
      accessAxis: acc.map((x) => -x / al) as Vec3,
      burRadiusMm: () => this.tools.bur?.shape.radius ?? null,
      burRadiusFor: (id) => {
        const b = BURS.find((x) => x.id === id);
        return b ? b.shape.radius : null;
      },
      headFor: (id) => {
        const b = BURS.find((x) => x.id === id);
        const hp = this.tools.handpiece;
        if (!b || hp.headRadiusMm <= 0) return null;
        // As the head stop of `reachable` sees it, with a quarter millimetre to spare.
        return {
          reachMm: b.exposedLengthMm,
          radiusMm: hp.headRadiusMm + 0.25,
          backMm: tuning.section.axialBackMm.value,
          frontMm: 1.5,
        };
      },
      drawnTip: () => this.pose?.tip ?? null,
      toolAxisAt: (p) => axisAt(p),
      reachable: (p) => {
        const geo = this.tools.geometry;
        if (!geo || !this.tools.bur) return true;
        // 1 mm of margin (the head is ~10 mm back, the hand's axis varies a little).
        return headStop(vol, p.tip, p.axis, geo, tuning.section.axialBackMm.value, 2) >= 1;
      },
      lookAlong: (axis, at) => {
        this.cam?.look([-axis[0], -axis[1], -axis[2]]);
        if (at) this.cam?.centre(at);
        this.syncCamera();
      },
      selectTool: (id) => this.selectTool(id),
      setIrrigation: (on) => this.setIrrigation(on),
      setView: (v) => this.setView(v),
      fragments: () => {
        if (this.fragmentsDirty) this.updateFragments();
        return this.debug.fragments ?? 0;
      },
      luxated: () => this.luxatedParts.filter((lp) => !lp.extracting).length,
      partCentre: () => partCentre(),
      crownExit: () => {
        const X = tuning.extraction;
        return {
          sweepMm: X.sweepMm.value,
          blockFraction: X.blockFraction.value,
          minBlockVoxels: X.minBlockVoxels.value,
          yieldBoneMm3: X.yieldBoneMm3.value,
        };
      },
      pullFor: (axis) => {
        if (!partCentre()) return null;
        // Out along the roots' curve, else towards the viewer: across the handle either way.
        const exit = this.debug.partExits?.()[0];
        const back = this.towardViewer();
        return pullAcrossHandle(this.handleOf(axis), exit ?? back, back);
      },
      currentPart: () => {
        const lp = this.luxatedParts.find((o) => !o.extracting);
        if (!lp) return null;
        const X = tuning.extraction;
        return {
          part: lp.part,
          arc: lp.arc,
          others: this.luxatedParts
            .filter((o) => o !== lp && !o.extracting)
            .map((o) => ({ part: o.part, offset: o.part.offset })),
          exit: {
            sweepMm: X.sweepMm.value,
            blockFraction: X.blockFraction.value,
            minBlockVoxels: X.minBlockVoxels.value,
            yieldBoneMm3: yieldBoneFor(lp.part, X),
            // The ball reduces the bone a crown would not push aside (septum, Binya 8/12/2026).
            millAboveMm3: X.yieldBoneMm3.value,
          },
        };
      },
      extractions: () => {
        const last = this.extractions[this.extractions.length - 1];
        return {
          count: this.extractions.length,
          last: last ? (last.status === 'blocked' ? (last.by ?? 'blocked') : last.status) : null,
        };
      },
      errors: () => this.rules.records.length,
      stripMm: caseJson.flap.distalLingualStripMm.value,
      flapReady: () => this.flapReady(),
      ensureFlapRaised: () => {
        if (!this.flapReady()) this.liftFlap();
      },
    };
  }

  /** Hide or show the instrument tray (the keyboard shortcuts keep working). */
  /** Show the joypad for the instrument in hand, when the joysticks are on. */
  private updateJoypad(): void {
    const t = this.tools;
    const kind = !this.joyOn
      ? null
      : t.bur
        ? 'bur'
        : t.elevator || t.softTool
          ? 'blade'
          : t.forceps
            ? 'forceps'
            : null;
    this.joypad.setTool(kind);
    if (kind && (!this.pointer.inside || !this.pose)) {
      // The instrument appears with its tip on the crown of the 38, ready to be steered (the
      // pointer holds the handle: in the middle of a phone's view, the tip could miss the jaw).
      const ax = this.debug.caseInfo?.landmarks.axis38;
      const place = this.debug.pointerForTip;
      const r = this.renderer.domElement.getBoundingClientRect();
      const q =
        ax && place
          ? place([0, 1, 2].map((i) => ax.point[i]! + ax.direction[i]! * 3) as Vec3)
          : [r.left + r.width / 2, r.top + r.height / 2];
      this.pointer.x = Math.min(r.right, Math.max(r.left, q[0]!));
      this.pointer.y = Math.min(r.bottom, Math.max(r.top, q[1]!));
      this.pointer.inside = true;
    }
  }

  /**
   * Joysticks (one simulation step): the left stick moves the instrument on screen, the right
   * one tilts it, the button presses it. Untouched, they leave the pointer to the screen.
   */
  private joystickStep(dt: number): void {
    if (!this.joyOn || !this.joypad.visible) return;
    const j = this.joypad;
    j.setTiltDeg((this.tools.tiltAngle * 180) / Math.PI);
    const I = tuning.input;
    // A finger on the field: hovering, the instrument follows it at once; drilling, at most as
    // fast as the stick did, the rest waiting (capped) for the bur to cut its way.
    const fm = this.fieldMove;
    const cap = I.fieldMovePendingMaxPx.value;
    const fl = Math.hypot(fm[0], fm[1]);
    if (fl > cap) {
      fm[0] *= cap / fl;
      fm[1] *= cap / fl;
    }
    const stepMax = this.pointer.pressed ? I.joystickMovePxPerS.value * dt : Infinity;
    const k = Math.min(1, stepMax / (Math.hypot(fm[0], fm[1]) || 1));
    const field: [number, number] = [fm[0] * k, fm[1] * k];
    const moving = j.move[0] !== 0 || j.move[1] !== 0 || Math.hypot(field[0], field[1]) > 0.01;
    const aiming = j.aim[0] !== 0 || j.aim[1] !== 0;
    if (!aiming) {
      this.joyPivot = null;
      this.joyPivotDrawn = null;
    }
    if (!moving && !aiming && j.action === this.joyAction) return;
    const r = joystickStep(
      this.pointer,
      this.tools.tilt,
      j.move,
      j.aim,
      dt,
      {
        movePxPerS: I.joystickMovePxPerS.value,
        tiltRadPerS: (I.joystickTiltDegPerS.value * Math.PI) / 180,
      },
      this.renderer.domElement.getBoundingClientRect(),
    );
    if (field[0] || field[1]) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      r.x = Math.min(rect.right, Math.max(rect.left, r.x + field[0]));
      r.y = Math.min(rect.bottom, Math.max(rect.top, r.y + field[1]));
    }
    let made = false;
    // The edge of the jaw stops the instrument, as a wall would: a move or a tilt that would
    // take the tip off the matter is not made (the instrument would vanish from the view).
    // While pressed, the tip stays at its depth and needs no surface under it. Already off the
    // matter (the view turned under it), the stick brings it back.
    const free = this.pointer.pressed;
    const lost = !this.hoverTip(this.pointer.x, this.pointer.y);
    // The demo is not stopped by the edge of the jaw or by walls that depend on the screen: it
    // goes where its plan says, whatever the screen (Binya, 9/12/2026).
    const scripted = this.demo !== null && this.demo !== undefined;
    if (moving && (scripted || free || lost || this.hoverTip(r.x, r.y))) {
      const px = this.pointer.x;
      const py = this.pointer.y;
      this.pointer.x = r.x;
      this.pointer.y = r.y;
      // Drilling: the bur goes sideways only as fast as it cuts. The hand waits for it rather
      // than running ahead (it would jump there once the action is released).
      const before = free && this.tools.bur ? this.lead(this.debug.burTarget) : null;
      if (before !== null) {
        const after = this.lead(this.computePose());
        if (after === null || (after > tuning.input.joystickLeadMm.value && after > before)) {
          this.pointer.x = px;
          this.pointer.y = py;
        } else made = true;
      } else made = true;
    }
    // The finger's move is made, or it went off the jaw (forgotten); drilling, it waits.
    if (made || !free) {
      fm[0] -= field[0];
      fm[1] -= field[1];
    }
    this.pointer.inside = true;
    if (aiming) {
      // The instrument pivots about its tip (Binya, 7/12/2026: with the handle held, the tip
      // jumped across the screen when tilting): the hand moves so that the tip stays put.
      const before = this.tools.tilt;
      // The pivot is taken once per push of the stick (re-reading it every step would let the
      // small errors of each step add up).
      if (!free) {
        this.joyPivot ??= this.hoverTip(this.pointer.x, this.pointer.y)?.tip ?? null;
        this.joyPivotDrawn ??= this.drawnTip();
      }
      const tip0 = free ? null : this.joyPivot;
      this.tools.setTilt(r.tilt[0], r.tilt[1]);
      let ok = free || scripted;
      if (tip0 && this.debug.pointerForTip) {
        const q = this.debug.pointerForTip(tip0);
        const h = this.hoverTip(q[0], q[1]);
        // Matter along the new axis (bone, the 37) would push the bur up onto it: the tilt
        // stops there, as against a stop, rather than letting the tip jump away.
        const tol = tuning.input.joystickPivotToleranceMm.value;
        const near = (a: Vec3 | null, b: Vec3 | null) =>
          !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tol;
        if (h && near(h.tip, tip0)) {
          const px = this.pointer.x;
          const py = this.pointer.y;
          this.pointer.x = q[0];
          this.pointer.y = q[1];
          // The drawn instrument too: the bur's head, neck or the handpiece against the walls of
          // a pit hold it up along its axis, away from the tip (coming back down is fine).
          ok = pivotHolds(tip0, h.tip, this.joyPivotDrawn, this.drawnTip(), tol);
          if (!ok) {
            this.pointer.x = px;
            this.pointer.y = py;
          }
        }
      }
      if (!ok) this.tools.setTilt(before[0], before[1]);
      if (tip0)
        this.debug.pivot = {
          tip0,
          hover: this.debug.pointerForTip
            ? (this.hoverTip(...this.debug.pointerForTip(tip0))?.tip ?? null)
            : null,
          drawnStart: this.joyPivotDrawn,
          ok,
        };
      j.setTiltDeg((this.tools.tiltAngle * 180) / Math.PI, !ok);
      this.tray.refresh();
    }
    if (j.action !== this.joyAction) {
      this.joyAction = j.action;
      this.pointer.pressed = j.action;
      this.pointer.pressure = 0.5;
    }
  }

  /** Tip of the instrument as it would be drawn now, hovering (a bur rests on the matter). */
  private drawnTip(): Vec3 | null {
    const t = this.computePose();
    if (!t) return null;
    const bur = this.tools.bur;
    return bur && this.vol ? settleBur(this.vol, bur.shape, t, this.burBody()).tip : t.tip;
  }

  private toggleTray(): void {
    const shown = !this.tray.shown;
    this.tray.setShown(shown);
    this.ui.setTrayShown(shown);
  }

  private selectTool(id: string | null): void {
    this.tools.toolId = id;
    this.tools.clampTilt();
    this.elevator = null;
    this.forcepsHold = null;
    this.hold = null;
    this.burDrawn = null;
    this.burPressedAt = null;
    this.cutFrom = null;
    this.softPressed = false;
    this.gingivaReminded = false;
    this.input.toolActive = id !== null;
    const soft = this.soft;
    const vol = this.vol;
    if (soft && vol) {
      // The Molt put down: the flap falls back unless the retractor holds it.
      this.markSoftDirty(soft.releaseMolt(vol));
      const role = this.tools.softTool?.role;
      // The retractor taken back in hand: the flap falls back until it is placed again.
      if (role === 'retraction') this.markSoftDirty(soft.pickUpRetractor(vol));
      if (role === 'elevation') {
        const st = soft.incision(vol);
        const names = ui.reminders.segmentNames;
        const missing = (Object.keys(st) as SegmentId[])
          .filter((k) => st[k] !== 'ok')
          .map((k) => names[k]);
        if (missing.length > 0)
          this.reminders.record(
            'INCISION_INCOMPLETE',
            this.simTime,
            this.debug.caseInfo?.landmarks.axis38.point ?? [0, 0, 0],
            missing.join(', '),
          );
      }
      this.updateFlapDebug();
    }
    this.updateJoypad();
    if (
      (this.joyOn || this.demo) &&
      id !== null &&
      this.tray.shown &&
      matchMedia('(max-width: 720px)').matches
    ) {
      // On a phone the tray covers the joysticks or the demo's field: it closes once the instrument is chosen.
      this.toggleTray();
    }
    this.tray.refresh();
  }

  private syncTiltMode(): void {
    this.input.tiltMode = this.tiltKey || this.tiltLatched;
  }

  private updateFragments(): void {
    if (!this.vol || !this.tooth) return;
    // Parts still in the volume, plus the luxated parts (taken out of it) not extracted.
    const k = this.luxatedParts.filter((lp) => !lp.extracting).length;
    const n = fragments(this.vol, this.tooth, this.minFragmentVoxels).length + k;
    this.debug.fragments = n;
    this.tray.setFragments(n, k, this.extracted);
    this.fragmentsDirty = false;
    this.fragmentsT = performance.now();
  }

  /** Volume edited by a soft-tissue gesture: remesh the gingiva there. */
  private markSoftDirty(box: VoxelBox | null): void {
    if (!box) return;
    this.dirtyBox = unionBox(this.dirtyBox, box);
    this.dirtyGroups.add(RenderGroup.SoftTissue);
    this.volEdits++;
  }

  /**
   * The flap as the debug object shows it. The cuts' grade (a scan of the reference lines) is
   * recomputed only when asked: the Molt's steps change the lifted voxels, not the cuts.
   */
  private updateFlapDebug(cuts = true): void {
    const soft = this.soft;
    if (!soft || !this.vol) return;
    const before = this.debug.flap?.incision;
    this.debug.flap = {
      lifted: soft.lifted,
      reflected: soft.flap.reflected,
      retractor: soft.retractor?.side ?? null,
      incision: cuts || !before ? soft.incision(this.vol) : before,
    };
  }

  /** The camera's right, made perpendicular to `axis` (width of a flat instrument). */
  private screenAcross(axis: Vec3): Vec3 {
    const m = this.camera3.matrixWorld.elements;
    const r: Vec3 = [m[0] as number, m[1] as number, m[2] as number];
    const k = r[0] * axis[0] + r[1] * axis[1] + r[2] * axis[2];
    const v: Vec3 = [r[0] - k * axis[0], r[1] - k * axis[1], r[2] - k * axis[2]];
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }

  /**
   * The reference gesture in one go (e2e tests, and the demo skipping past the flap):
   * incision, full elevation, retractor placed buccally. Null for a case without a flap.
   */
  private liftFlap(): { opened: number; lifted: number; torn: number } | null {
    if (!this.soft || !this.vol) return null;
    // Whatever is in hand is put down first (a Molt held, a retractor being placed).
    this.markSoftDirty(this.soft.releaseMolt(this.vol));
    const r = this.soft.liftReference(this.vol);
    this.markSoftDirty(r.changed);
    this.retractorWidthDir = this.flapWidthDir();
    this.updateFlapDebug();
    return { opened: r.opened, lifted: r.lifted, torn: r.torn };
  }

  /** The flap is reflected and held by the retractor placed buccally (or there is no flap). */
  private flapReady(): boolean {
    const soft = this.soft;
    return !soft || (soft.flap.reflected && soft.held);
  }

  /** Mesio-distal direction of the reference flap (the retractor's blade lies along it). */
  private flapWidthDir(): Vec3 | null {
    const ref = this.soft?.ref;
    const a = ref?.intrasulcular[0];
    const b = ref?.release[ref.release.length - 1];
    if (!a || !b) return null;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return [(b[0] - a[0]) / l, 0, (b[2] - a[2]) / l];
  }

  /**
   * Scalpel, Molt or retractor (M3), one simulation step. Pressed and dragged on the field, as
   * for the bur: the scalpel cuts along the way, the Molt elevates where it goes (the flap is
   * reflected while it is held), the retractor is placed where the press begins.
   */
  private softStep(): void {
    const tool = this.tools.softTool;
    const vol = this.vol;
    const soft = this.soft;
    const pose = this.computePose();
    this.pose = pose;
    if (!tool || !vol || !soft) return;
    if (!this.pointer.pressed || !pose) {
      // Lifted off the field: the Molt lets the flap fall back unless the retractor holds it.
      if (tool.role === 'elevation') {
        const box = soft.releaseMolt(vol);
        this.markSoftDirty(box);
        if (box) this.updateFlapDebug(false);
      }
      if (tool.role === 'incision' && this.cutFrom) this.updateFlapDebug();
      this.cutFrom = null;
      this.softPressed = false;
      this.rules.idle(this.simTime);
      return;
    }
    const start = !this.softPressed;
    this.softPressed = true;
    const ev: ContactStepEvent = {
      t: this.simTime,
      position: pose.tip,
      toolId: tool.id,
      lingualNerve: this.inNerve([pose.tip]),
      lingualIncision: false,
      lingualRetractor: false,
      flapTear: false,
    };
    if (tool.role === 'incision') {
      // Into the tissue along the line of sight: the blade cuts what is seen under it. The demo
      // holds the blade in the volume's frame: it cuts along the blade (incisionPasses).
      const into = this.demo ? pose.axis : this.viewRay(this.pointer.x, this.pointer.y).dir;
      const r = soft.strokeCut(vol, this.cutFrom, pose.tip, into);
      this.cutFrom = pose.tip;
      this.markSoftDirty(r.changed);
      ev.lingualIncision = r.lingual;
    } else if (tool.role === 'elevation') {
      const r = soft.strokeElevate(vol, this.cutFrom, pose.tip);
      this.cutFrom = pose.tip;
      this.markSoftDirty(r.changed);
      ev.flapTear = r.torn > 0;
      if (r.lifted > 0 || r.torn > 0 || start) this.updateFlapDebug(false);
    } else if (start) {
      const r = soft.placeRetractor(vol, pose.tip, pose.axis);
      this.retractorWidthDir = this.flapWidthDir() ?? this.softWidthDir;
      this.markSoftDirty(r.changed);
      this.updateFlapDebug(false);
    }
    if (tool.role === 'retraction') ev.lingualRetractor = !!soft.retractor?.underLingual;
    this.bus.emit('contactStep', ev);
    this.rules.onContactStep(ev);
  }

  /** Any of the points in the lingual nerve's tube (M3: every instrument is checked). */
  private inNerve(points: Vec3[]): boolean {
    const nerve = this.debug.caseInfo?.landmarks.lingualNerve;
    return !!nerve && inLingualNerve(nerve, points);
  }

  /** Contact of a bur, elevator or forceps pressed at `tip`: the lingual nerve test only. */
  private contactStep(points: Vec3[]): void {
    const tool = this.tools.toolId;
    if (!tool || !points[0]) return;
    const ev: ContactStepEvent = {
      t: this.simTime,
      position: points[0],
      toolId: tool,
      lingualNerve: this.inNerve(points),
      lingualIncision: false,
      lingualRetractor: false,
      flapTear: false,
    };
    this.bus.emit('contactStep', ev);
    this.rules.onContactStep(ev);
  }

  /**
   * Gingiva in place within `radiusMm` of `tip` stops the instrument: true then, with its
   * reminder shown once per press (« Posez l'écarteur » if that gingiva was lifted, else
   * « Décollez d'abord le lambeau »).
   */
  private gingivaStops(tip: Vec3, radiusMm: number): boolean {
    if (!this.soft || !this.vol) return false;
    const r = this.soft.blockedAt(this.vol, tip, radiusMm);
    if (!r) return false;
    if (!this.gingivaReminded) {
      this.gingivaReminded = true;
      this.reminders.record(r, this.simTime, tip);
    }
    return true;
  }

  /**
   * Luxation with the straight elevator (Binya, 6/12/2026): inserted between the bone and a part
   * of the 38, between two parts, or between the 37 and the mesial part, then turned. The parts
   * touched move about 1 mm and are drawn on their own. No error is detected; the first
   * luxation shows the reminder of the possible errors of this step.
   */
  private attemptLuxation(tip: Vec3, axis: Vec3): void {
    const elev = this.tools.elevator;
    if (!this.vol || !this.tooth || !elev || !this.debug.caseInfo) return;
    const blade = this.elevator?.bladeDir ?? this.bladeDir;
    if (!blade) return;
    const L = tuning.luxation;
    const r = luxate(this.vol, this.tooth, tip, axis, blade, {
      reachMm: L.reachMm.value,
      displacementMm: L.displacementMm.value,
      minPartVoxels: this.minFragmentVoxels,
      bladeThicknessMm: elev.bladeThicknessMm,
      sideGapMm: L.sideGapMm.value,
      cervical: {
        point: this.debug.caseInfo.landmarks.axis38.point,
        axis: this.debug.caseInfo.landmarks.axis38.direction,
      },
    });
    const ev: LuxationEvent = { t: this.simTime, status: r.status, fragments: 0 };
    if (r.status !== 'luxated') {
      this.tray.info(r.status === 'not-inserted' ? ui.luxation.notInserted : ui.luxation.noTooth);
    } else {
      for (const part of r.parts) {
        const mesh = this.meshPart(part);
        this.scene.add(mesh);
        const ax = this.debug.caseInfo.landmarks.axis38;
        this.luxatedParts.push({
          part,
          mesh,
          t0: performance.now(),
          arc: partArc(part, ax.point, ax.direction),
        });
      }
      this.dirtyBox = unionBox(this.dirtyBox, r.changed);
      this.volEdits++;
      this.dirtyGroups.add(RenderGroup.Tooth38);
      this.updateFragments();
      const n = r.parts.length;
      ev.fragments = n;
      if (!this.luxations.some((e) => e.status === 'luxated'))
        this.reminders.record(
          'LUXATION_RISKS',
          this.simTime,
          this.debug.caseInfo.landmarks.axis38.point,
        );
      this.tray.info(
        n === 1 ? ui.luxation.doneOne : ui.luxation.doneMany.replace('{n}', String(n)),
      );
    }
    this.luxations.push(ev);
    this.bus.emit('luxation', ev);
  }

  /** Mesh a luxated part (its own small volume), drawn like the 38. */
  private meshPart(part: LuxatedPart): THREE.Group {
    const v = {
      nx: part.dims[0],
      ny: part.dims[1],
      nz: part.dims[2],
      spacing: part.spacing,
      origin: part.origin,
      labels: part.labels,
      density: part.density,
    };
    const g = new THREE.Group();
    const scratch = new MesherScratch();
    const cs = CHUNK_SIZE;
    for (let cz = 0; cz < Math.ceil(v.nz / cs); cz++)
      for (let cy = 0; cy < Math.ceil(v.ny / cs); cy++)
        for (let cx = 0; cx < Math.ceil(v.nx / cs); cx++) {
          const m = meshChunk(v, cx, cy, cz, RenderGroup.Tooth38, scratch);
          if (m) g.add(this.volumeRenderer.buildMesh(m, RenderGroup.Tooth38));
        }
    return g;
  }

  private setIrrigation(on: boolean): void {
    this.tools.irrigation = on;
    this.tray.refresh();
  }

  /**
   * Instrument axis (handle → tip): the view ray, tilted by the instrument tilt. The tilt
   * vector is the direction the handle moves on screen, so the tip direction goes the other way.
   */
  private toolAxis(view: Vec3, tilt: [number, number] = this.tools.tilt): Vec3 {
    const [tx, ty] = tilt;
    const a = Math.hypot(tx, ty);
    if (a < 1e-6) return view;
    const m = this.camera3.matrixWorld.elements;
    // Handle direction on screen (camera right/up), made perpendicular to this view ray (off the
    // screen centre, the ray is not perpendicular to them), so the angle is exactly |tilt|.
    const side: Vec3 = [0, 0, 0];
    for (let q = 0; q < 3; q++) side[q] = tx * (m[q] as number) + ty * (m[4 + q] as number);
    const k = side[0] * view[0] + side[1] * view[1] + side[2] * view[2];
    for (let q = 0; q < 3; q++) side[q] = (side[q] as number) - k * (view[q] as number);
    const sn = Math.hypot(side[0], side[1], side[2]);
    if (sn < 1e-9) return view;
    const s = Math.sin(a) / sn;
    const c = Math.cos(a);
    return [c * view[0] - s * side[0], c * view[1] - s * side[1], c * view[2] - s * side[2]];
  }

  /**
   * World direction in which the handle leaves the field on screen: towards the bottom, turned
   * towards the right (right-handed operator) so it does not hide the field.
   */
  /**
   * Where the perpendicular handle of the instrument in hand leaves towards: the mesial, out of
   * the mouth, for the mandibular forceps (question 70); the screen's down otherwise.
   */
  private handleRef(): Vec3 {
    const l = this.debug.caseInfo?.landmarks;
    return this.tools.forceps && l ? mesialOf(l) : this.screenDown();
  }

  private screenDown(): Vec3 {
    const m = this.camera3.matrixWorld.elements;
    const a = (tuning.input.handleScreenAngleDeg.value * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [0, 1, 2].map((q) => -c * (m[4 + q] as number) + s * (m[q] as number)) as Vec3;
  }

  /**
   * Hover position of the instrument for a pointer on its handle (Binya, 6/12/2026): the
   * instrument is lowered along the line of sight until its tip meets matter, then it comes in
   * along its own axis from outside (a wall in the way is met first). Returns the tip, before
   * any plunge.
   */
  private hoverTip(x: number, y: number): { tip: Vec3; ray: { origin: Vec3; dir: Vec3 } } | null {
    const geo = this.tools.geometry;
    if (!geo || !this.vol) return null;
    const ray = this.viewRay(x, y);
    const axis = this.toolAxis(ray.dir);
    const v = instrumentFrame(axis, ray.dir, this.handleRef(), geo).gripToTip;
    const k = v[0] * ray.dir[0] + v[1] * ray.dir[1] + v[2] * ray.dir[2];
    const o: Vec3 = [
      ray.origin[0] + v[0] - k * ray.dir[0],
      ray.origin[1] + v[1] - k * ray.dir[1],
      ray.origin[2] + v[2] - k * ray.dir[2],
    ];
    // The forceps beaks go into the virtual ligament space round a root (questions 69, 70).
    // The soft-tissue instruments work on the gingiva: the ray stops at it (M3).
    const ignore = this.tools.softTool
      ? IGNORE_NONE
      : this.tools.forceps
        ? IGNORE_LIGAMENT
        : IGNORE_SOFT_TISSUE;
    const hit = raycastVolume(this.vol, o, ray.dir, 500, ignore);
    if (!hit) return null;
    if (this.tools.softTool) {
      // Scalpel, Molt and retractor rest where the line of sight meets the tissue: they do not
      // slide along their axis into a gap, nor into the slit of an incision (a closed line).
      const onCut = this.soft?.incisionOnRay(this.vol, o, ray.dir, hit.distance) ?? null;
      return { tip: onCut ?? hit.point, ray };
    }
    const tip = axialEntry(this.vol, hit.point, axis, tuning.section.axialBackMm.value, 40, ignore);
    return tip ? { tip, ray } : null;
  }

  /**
   * Instrument pose. The pointer holds the handle; the bur or blade works at the end of the
   * instrument. While pressed, the grip stays at the depth (along the line of sight) where it
   * was pressed and the bur plunges along its axis as the matter goes, and keeps its depth when
   * moved sideways (a fissure bur then cuts with its whole length). The plunge stops when the
   * head of the handpiece meets the surface: the bur works over its exposed length only.
   * Blades slide along their axis into a slot or gap until they meet matter.
   */
  private computePose(): BurPose | null {
    const geo = this.tools.geometry;
    // The demo holds the instrument itself, in the volume's frame (Binya, 9/12/2026: played as
    // an animation, whatever the screen).
    const sp = this.demo ? (this.script?.pose ?? null) : undefined;
    if (!geo || !this.vol || sp === null || (sp === undefined && !this.pointer.inside)) {
      this.hold = null;
      return null;
    }
    const back = tuning.section.axialBackMm.value;
    const ray = sp
      ? { origin: sp.tip, dir: this.fromCamera(sp.tip) }
      : this.viewRay(this.pointer.x, this.pointer.y);
    const axis = sp ? sp.axis : this.toolAxis(ray.dir);
    const frame = instrumentFrame(axis, ray.dir, this.handleRef(), geo);
    const v = frame.gripToTip;
    let tipBase: Vec3;
    if (sp) {
      this.hold = null;
      // A blade not yet held comes in along its axis until it meets matter, as from the hand.
      tipBase =
        this.tools.elevator && !this.elevator
          ? (axialEntry(this.vol, sp.tip, axis, back) ?? sp.tip)
          : sp.tip;
    } else if (this.pointer.pressed && this.hold) {
      const d = this.hold.gripDepth;
      const sh = this.tipShift;
      tipBase = [
        ray.origin[0] + ray.dir[0] * d + v[0] + sh[0],
        ray.origin[1] + ray.dir[1] * d + v[1] + sh[1],
        ray.origin[2] + ray.dir[2] * d + v[2] + sh[2],
      ];
    } else {
      const h = this.hoverTip(this.pointer.x, this.pointer.y);
      if (!h) {
        this.hold = null;
        return null;
      }
      tipBase = h.tip;
      const g: Vec3 = [
        tipBase[0] - v[0] - ray.origin[0],
        tipBase[1] - v[1] - ray.origin[1],
        tipBase[2] - v[2] - ray.origin[2],
      ];
      this.hold = this.pointer.pressed
        ? { gripDepth: g[0] * ray.dir[0] + g[1] * ray.dir[1] + g[2] * ray.dir[2], u: 0 }
        : null;
      this.tipShift = [0, 0, 0];
    }
    const elev = this.tools.elevator;
    let tip: Vec3;
    this.bladeDir = null;
    if (this.tools.softTool) {
      // Scalpel, Molt, retractor: the tip follows the pointer over the gingiva (or what is under
      // it where it is cut or lifted), pressed or not; their width lies across the screen.
      this.hold = null;
      this.handleDir = frame.handle;
      this.softWidthDir = this.screenAcross(axis);
      return { tip: tipBase, axis };
    }
    if (elev) {
      const m = this.camera3.matrixWorld.elements;
      const right: Vec3 = [m[0] as number, m[1] as number, m[2] as number];
      const kr = right[0] * axis[0] + right[1] * axis[1] + right[2] * axis[2];
      const fallback: Vec3 = [
        right[0] - kr * axis[0],
        right[1] - kr * axis[1],
        right[2] - kr * axis[2],
      ];
      const fl = Math.hypot(fallback[0], fallback[1], fallback[2]) || 1;
      const prefer: Vec3 = this.lastBladeDir ?? [
        fallback[0] / fl,
        fallback[1] / fl,
        fallback[2] / fl,
      ];
      // The fit costs ~1-2 ms: reused while the instrument and the volume do not change.
      const r = (v: number) => Math.round(v * 50);
      const key = [
        elev.id,
        ...tipBase.map(r),
        ...axis.map((v) => Math.round(v * 2000)),
        this.removedTotal,
        this.volEdits,
      ].join(',');
      if (key !== this.bladeFitCache?.key)
        this.bladeFitCache = {
          key,
          fit: bladeFit(
            this.vol,
            tipBase,
            axis,
            prefer,
            elev.bladeWidthMm,
            elev.bladeThicknessMm,
            back,
            // The blade goes into the virtual ligament space round the roots (question 69).
            IGNORE_LIGAMENT,
          ),
        };
      const fit = this.bladeFitCache.fit;
      if (!fit) return null;
      tip = fit.tip;
      this.bladeDir = fit.dir;
      this.lastBladeDir = fit.dir;
    } else if (this.tools.forceps) {
      // Forceps: the beaks close where the instrument meets the matter (or the empty seat of a
      // luxated part, which is out of the volume).
      tip = tipBase;
    } else if (sp) {
      // The demo's bur: the hand's point; the App draws it resting on the matter, or cutting
      // its way there.
      tip = tipBase;
    } else {
      const e = axialEntry(this.vol, tipBase, axis, back);
      const uEntry = e
        ? (e[0] - tipBase[0]) * axis[0] +
          (e[1] - tipBase[1]) * axis[1] +
          (e[2] - tipBase[2]) * axis[2]
        : 0;
      const pen = tuning.drilling.penetrationMm.value;
      // While held, the bur follows the matter as it cuts it (it sinks by itself). Moved
      // sideways, the Zekrya (fissure) bur keeps its depth and cuts with its side; the ball bur
      // rides back up onto the matter beside it (Binya, 8/12/2026).
      const keepsDepth = this.tools.bur?.shape.kind !== 'ball';
      let u = keepsDepth ? Math.max(this.hold?.u ?? 0, uEntry + pen) : uEntry + pen;
      const stop = headStop(this.vol, tipBase, axis, geo, back, geo.reachMm + 5);
      // The head of the handpiece stops the plunge: the pad says so while drilling.
      this.headStopped = !!this.hold && u > stop;
      u = Math.min(u, stop);
      if (this.hold) this.hold.u = u;
      tip = [tipBase[0] + axis[0] * u, tipBase[1] + axis[1] * u, tipBase[2] + axis[2] * u];
      // Held where it is, the ball sinks by its tip, which may go in before the rest of the ball
      // touches (Binya, 8/12/2026): only its neck and the head lift it. Moved sideways, the
      // whole bur rides up onto the matter, or its neck, below the surface after a plunge,
      // would rub against the side of the pit and it could not follow the hand.
      if (!keepsDepth && this.hold) {
        const moved = (this.lead({ tip, axis }) ?? 0) > tuning.drilling.ballRideUpLeadMm.value;
        this.debug.ballRideUp = moved;
        tip = this.settled({ tip, axis }, moved).tip;
      }
    }
    this.handleDir = frame.handle;
    return { tip, axis };
  }

  /**
   * While drilling, the head of the handpiece or the shank of the bur against bone or tooth turns
   * the angulation, a little at each step, towards the nearest one where they are free again
   * (Binya, 8/12/2026). The tip stays where it is. True if the angulation turned. Ball burs
   * only: the Zekrya keeps the angulation the operator gives it (Binya, 10/12/2026).
   */
  private autoTilt(dt: number): boolean {
    const bur = this.tools.bur;
    const vol = this.vol;
    const drawn = this.burDrawn;
    if (!bur || bur.shape.kind !== 'ball' || !vol || !drawn || !this.hold)
      return (this.autoTilted = false);
    const T = tuning.input;
    const body = this.burBody();
    const view = this.viewRay(this.pointer.x, this.pointer.y).dir;
    const margin = T.autoTiltMarginMm.value;
    const back = tuning.section.axialBackMm.value;
    const free = (t: [number, number]) =>
      instrumentClear(vol, bur.shape, body, drawn.tip, this.toolAxis(view, t), margin, back);
    const cur = this.tools.tilt;
    const deg = Math.PI / 180;
    const goal = nearestFreeTilt(
      cur,
      this.tools.maxTilt,
      T.autoTiltStepDeg.value * deg,
      T.autoTiltRangeDeg.value * deg,
      free,
    );
    if (!goal || goal === cur) return (this.autoTilted = false);
    const before = this.computePose();
    const next = stepTilt(cur, goal, T.autoTiltDegPerS.value * deg * dt);
    this.tools.setTilt(next[0], next[1]);
    const after = this.computePose();
    if (before && after)
      for (let q = 0; q < 3; q++)
        this.tipShift[q] =
          (this.tipShift[q] as number) + (before.tip[q] as number) - (after.tip[q] as number);
    if (this.joyOn) this.joypad.setTiltDeg((this.tools.tiltAngle * 180) / Math.PI);
    this.tray.refresh();
    return (this.autoTilted = true);
  }

  /**
   * The bur put down on the matter (see settleBur), reused while nothing changes; without its
   * working part, only the neck and the head lift it.
   */
  private settled(pose: BurPose, workingPart = true): BurPose {
    const bur = this.tools.bur;
    if (!bur || !this.vol) return pose;
    const key = [
      bur.id,
      this.tools.handpiece.id,
      ...pose.tip.map((v) => Math.round(v * 100)),
      ...pose.axis.map((v) => Math.round(v * 2000)),
      this.volEdits,
      workingPart,
    ].join(',');
    if (key !== this.settleCache?.key)
      this.settleCache = {
        key,
        pose: settleBur(this.vol, bur.shape, pose, { ...this.burBody(), workingPart }),
      };
    return this.settleCache.pose;
  }

  /** How far the hand's bur is from the drawn bur, sideways (mm); null without either. */
  private lead(target: BurPose | null | undefined): number | null {
    const d = this.burDrawn;
    if (!d || !target) return null;
    const v: Vec3 = [target.tip[0] - d.tip[0], target.tip[1] - d.tip[1], target.tip[2] - d.tip[2]];
    const a = v[0] * d.axis[0] + v[1] * d.axis[1] + v[2] * d.axis[2];
    return Math.hypot(v[0] - a * d.axis[0], v[1] - a * d.axis[1], v[2] - a * d.axis[2]);
  }

  /** The parts of the bur and handpiece that stop against matter (see moveBur). */
  private burBody(): BurBody {
    const bur = this.tools.bur;
    return {
      toleranceMm: tuning.drilling.penetrationMm.value,
      neckRadiusMm: bur ? shankRadius(bur.shape) : 0,
      reachMm: bur?.exposedLengthMm ?? 0,
      headRadiusMm: this.tools.handpiece.headRadiusMm,
    };
  }

  /** View ray through a client-space point. */
  private viewRay(x: number, y: number): { origin: Vec3; dir: Vec3 } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((x - rect.left) / rect.width) * 2 - 1,
      -((y - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera3);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    return { origin: [o.x, o.y, o.z], dir: [d.x, d.y, d.z] };
  }

  /** Ray-march the volume along the view ray through a client-space point. */
  private rayFromClient(x: number, y: number): RayHit | null {
    if (!this.vol) return null;
    const { origin, dir } = this.viewRay(x, y);
    return raycastVolume(this.vol, origin, dir);
  }

  /** One fixed simulation step (deterministic given the inputs of the step). */
  private simStep(dt: number): void {
    this.simTime += dt;
    if (this.demo && this.debug.ready) {
      const i = this.demo.update(dt);
      this.script = i;
      this.pointer.pressed = i.action;
      this.pointer.pressure = 0.5;
      this.debug.demo = this.demo.state;
      this.debug.demoInputs = i;
    } else this.joystickStep(dt);
    const bur = this.tools.bur;
    // No drilling before the initial meshing is done (avoids racing the first full mesh job).
    if (!this.tools.toolId || !this.vol || !this.cam || !this.debug.ready) {
      this.pose = null;
      this.elevator = null;
      this.forcepsHold = null;
      this.rules.idle(this.simTime);
      return;
    }
    if (this.tools.softTool) {
      this.softStep();
      return;
    }
    if (this.tools.elevator) {
      this.elevatorStep();
      this.rules.idle(this.simTime);
      return;
    }
    if (this.tools.forceps) {
      this.forcepsStep();
      this.rules.idle(this.simTime);
      return;
    }
    if (!bur) return;
    let target = this.computePose();
    this.debug.burTarget = target;
    if (!this.pointer.pressed || !target) {
      // Hovering: the bur rests on the matter, never in it.
      if (target) {
        this.pose = this.settled(target);
      } else this.pose = null;
      this.burDrawn = null;
      this.burPressedAt = null;
      // One reminder per press: a press that loses its target for a moment is the same press.
      if (!this.pointer.pressed) this.gingivaReminded = false;
      this.cutting = false;
      this.autoTilted = false;
      this.autoTiltNoteUntil = -Infinity;
      if (this.joyOn) {
        this.joypad.setCutting(false);
        this.joypad.setHeadStop(false);
        this.joypad.setAutoTilt(false);
      }
      this.rules.idle(this.simTime);
      return;
    }
    // Head or shank against bone or tooth: the angulation turns by itself (Binya, 8/12/2026).
    if (this.autoTilt(dt)) target = this.computePose() ?? target;
    // The hand gives the target; the bur goes there only through free or drilled space, and
    // drills where it is drawn.
    this.burDrawn = this.burDrawn
      ? moveBur(this.vol, bur.shape, this.burDrawn, target, this.burBody())
      : settleBur(this.vol, bur.shape, target, this.burBody());
    this.pose = this.burDrawn;
    if (this.autoTilted) this.autoTiltNoteUntil = this.simTime + AUTO_TILT_NOTE_S;
    if (this.joyOn) {
      const note = this.simTime < this.autoTiltNoteUntil;
      this.joypad.setHeadStop(this.headStopped && !note);
      this.joypad.setAutoTilt(note);
    }
    // The bur starts cutting a moment after it is put down (Binya, 7/12/2026): until then it
    // rests on the matter without removing anything.
    if (this.burPressedAt === null) {
      this.burPressedAt = this.simTime;
      if (!this.restReminded) {
        // Question 59 (Binya): the finger rest is only a reminder.
        this.restReminded = true;
        this.reminders.record('REST_POINT', this.simTime, this.pose.tip);
      }
    }
    // The lingual nerve (M3): at the tip, and at the working part's centre.
    const half = bur.shape.kind === 'ball' ? bur.shape.radius : bur.shape.length / 2;
    const tip = this.pose.tip;
    const ax = this.pose.axis;
    this.contactStep([tip, [tip[0] - ax[0] * half, tip[1] - ax[1] * half, tip[2] - ax[2] * half]]);
    if (this.simTime - this.burPressedAt < tuning.drilling.startDelayS.value) {
      this.rules.idle(this.simTime);
      return;
    }
    // Gingiva in place at the tip (not along the shank): nothing is cut (M3).
    if (this.gingivaStops(tip, bur.shape.radius)) {
      this.cutting = false;
      if (this.joyOn) this.joypad.setCutting(false);
      this.rules.idle(this.simTime);
      return;
    }
    const force = this.pointer.pressure !== 0.5 ? this.pointer.pressure : this.tools.force;
    // The matter in the way of the hand is cut ahead of the bur, so it follows smoothly.
    const r = drillToward(
      this.vol,
      bur.shape,
      this.pose,
      target,
      tuning.drilling.pushAheadMm.value,
      dt,
      force,
      this.drillParams,
    );
    let hard = 0;
    let total = 0;
    let bone = 0;
    let tooth = 0;
    r.removedMm3.forEach((v, label) => {
      total += v;
      if (HARD_TISSUE.has(label)) hard += v;
      if (BONE_TISSUE.has(label)) bone += v;
      if (TOOTH38_TISSUE.has(label)) tooth += v;
    });
    this.removedTotal += total;
    this.removedBone += bone;
    this.removedTooth += tooth;
    this.debug.removedBoneMm3 = this.removedBone;
    if (r.watchHits & WATCH_LINGUAL_BONE)
      this.debug.lingualBoneSteps = (this.debug.lingualBoneSteps ?? 0) + 1;
    this.debug.removedToothMm3 = this.removedTooth;
    this.cutting = total > 0;
    if (this.joyOn) this.joypad.setCutting(this.cutting);
    this.dirtyBox = unionBox(this.dirtyBox, r.changed);
    this.volEdits++;
    for (const l of r.labelsTouched) {
      const g = LABEL_TO_GROUP[l] as number;
      if (g !== 255) this.dirtyGroups.add(g);
    }
    const ev = {
      t: this.simTime,
      position: this.pose.tip,
      burId: bur.id,
      handpieceId: this.tools.handpieceId,
      irrigation: this.tools.irrigation,
      force,
      hardRemovedMm3: hard,
      boneRemovedMm3: bone,
      toothRemovedMm3: tooth,
      burTissue: bur.tissue,
      minDist37: r.minDist37,
      minDistCanal: r.minDistCanal,
      watchHits: r.watchHits,
    };
    if (tooth > 0) this.fragmentsDirty = true;
    this.bus.emit('drillStep', ev);
    this.rules.onDrillStep(ev, dt);
    this.reminders.onDrillStep(ev, dt);
  }

  /**
   * Elevator (M2a): pressed on the groove, it stays where it was engaged; the horizontal drag
   * turns it. Past the fracture angle, one attempt per press to break the lingual bridge.
   */
  private elevatorStep(): void {
    if (!this.pointer.pressed) {
      this.elevator = null;
      this.gingivaReminded = false;
      this.pose = this.computePose();
      return;
    }
    if (!this.elevator) {
      const pose = this.computePose();
      this.pose = pose;
      if (!pose) return;
      this.elevator = {
        tip: pose.tip,
        axis: pose.axis,
        bladeDir: this.bladeDir,
        x0: this.pointer.x,
        turnDeg: 0,
        attempted: false,
      };
    }
    const e = this.elevator;
    const S = tuning.section;
    const turn = this.demo
      ? (this.script?.turnDeg ?? 0)
      : (this.pointer.x - e.x0) * S.elevatorTurnDegPerPx.value;
    e.turnDeg = Math.max(-90, Math.min(90, turn));
    this.pose = { tip: e.tip, axis: e.axis };
    this.bladeDir = e.bladeDir;
    this.contactStep([e.tip]);
    if (!e.attempted && Math.abs(e.turnDeg) >= S.fractureTurnDeg.value) {
      e.attempted = true;
      // Gingiva in place at the blade: it neither splits nor luxates (M3).
      const blade = this.tools.elevator;
      if (blade && this.gingivaStops(e.tip, blade.bladeWidthMm / 2)) return;
      if (blade?.role === 'luxation') this.attemptLuxation(e.tip, e.axis);
      else this.attemptFracture(e.tip);
    }
  }

  /**
   * Forceps (M2c): the press closes the beaks on the luxated part under the tip; dragging the
   * pointer (pullPx) pulls at right angles to the handle (question 47), the way of the drag.
   * The beaks being at right angles to the handle (question 70), the pull may follow them.
   */
  private forcepsStep(): void {
    if (!this.pointer.pressed) {
      this.forcepsHold = null;
      this.pose = this.computePose();
      return;
    }
    if (!this.forcepsHold) {
      const pose = this.computePose();
      this.pose = pose;
      if (!pose) return;
      const free = this.luxatedParts.filter((lp) => !lp.extracting);
      const n = partNear(
        free.map((lp) => ({ part: lp.part, offset: lp.part.offset })),
        pose.tip,
        pose.axis,
        this.tools.forceps?.beakLengthMm ?? 0,
        tuning.extraction.graspMm.value,
      );
      this.forcepsHold = {
        tip: pose.tip,
        axis: pose.axis,
        x0: this.pointer.x,
        y0: this.pointer.y,
        part: n >= 0 ? (free[n] as LuxatedEntry) : null,
        attempted: false,
      };
    }
    const h = this.forcepsHold;
    this.pose = { tip: h.tip, axis: h.axis };
    this.contactStep([h.tip]);
    const pulled = this.demo
      ? this.script?.pull
        ? Infinity
        : 0
      : Math.hypot(this.pointer.x - h.x0, this.pointer.y - h.y0);
    if (!h.attempted && pulled >= tuning.extraction.pullPx.value) {
      h.attempted = true;
      this.attemptExtraction(h);
    }
  }

  /**
   * Pull of the forceps: at right angles to the handle (Binya, 8/12/2026), the way of the drag
   * (dx, dy) on screen. A drag along the handle pulls towards the viewer, across the handle.
   */
  private pullDirection(handle: Vec3, dx: number, dy: number): Vec3 {
    const m = this.camera3.matrixWorld.elements;
    const drag = [0, 1, 2].map((q) => (m[q] as number) * dx - (m[4 + q] as number) * dy) as Vec3;
    return pullAcrossHandle(handle, drag, this.towardViewer());
  }

  /**
   * Direction of the handle of the instrument in hand, its tip along `axis`: across the beaks
   * for the mandibular forceps (question 70), behind the tip for a straight instrument.
   */
  private handleOf(axis: Vec3): Vec3 {
    const geo = this.tools.geometry;
    if (!geo) return axis;
    const v = this.towardViewer();
    return instrumentFrame(axis, [-v[0], -v[1], -v[2]], this.handleRef(), geo).handle;
  }

  /** Unit vector from the camera to `p`. */
  private fromCamera(p: Vec3): Vec3 {
    const c = this.camera3.position;
    const d: Vec3 = [p[0] - c.x, p[1] - c.y, p[2] - c.z];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  }

  /** Unit vector from the scene towards the viewer (the camera's back). */
  private towardViewer(): Vec3 {
    const m = this.camera3.matrixWorld.elements;
    return [m[8] as number, m[9] as number, m[10] as number];
  }

  private attemptExtraction(h: NonNullable<App['forcepsHold']>): void {
    const f = this.tools.forceps;
    if (!f || !this.vol || !this.tooth) return;
    const X = tuning.extraction;
    const ev: ExtractionEvent = {
      t: this.simTime,
      status: 'nothing',
      forcepsId: f.id,
      complete: false,
    };
    const lp = h.part;
    if (!lp) {
      ev.status = toothNear(this.vol, h.tip, X.graspMm.value) ? 'not-luxated' : 'nothing';
      this.tray.info(
        ev.status === 'not-luxated' ? ui.extraction.notLuxated : ui.extraction.nothing,
      );
    } else {
      // Davier for a wisdom tooth on the whole tooth, root forceps on the parts of a sectioned
      // one (Binya): the other one is allowed, with a reminder.
      if (this.fragmentsDirty) this.updateFragments();
      const sectioned = (this.debug.fragments ?? 0) + this.extracted > 1;
      if ((f.meantFor === 'whole') === sectioned)
        this.reminders.record('WRONG_FORCEPS', this.simTime, h.tip);
      // Pull: out along the handle, steered by the drag on screen (Binya's simplification of
      // the forceps movements: the student chooses the way out).
      const dir =
        (this.demo ? this.script?.pull : null) ??
        this.pullDirection(this.handleOf(h.axis), this.pointer.x - h.x0, this.pointer.y - h.y0);
      ev.dir = dir;
      const others = this.luxatedParts
        .filter((o) => o !== lp && !o.extracting)
        .map((o) => ({ part: o.part, offset: o.part.offset }));
      const r = exitPath(this.vol, lp.part, dir, others, {
        sweepMm: X.sweepMm.value,
        blockFraction: X.blockFraction.value,
        minBlockVoxels: X.minBlockVoxels.value,
        yieldBoneMm3: yieldBoneFor(lp.part, X),
        arc: lp.arc,
      });
      if (r.status === 'blocked') {
        ev.status = 'blocked';
        ev.by = r.by;
        this.blockMarker.position.set(r.at[0], r.at[1], r.at[2]);
        this.blockMarkerT = performance.now();
        this.tray.info(ui.extraction.blocked[r.by]);
      } else {
        ev.status = 'extracted';
        lp.extracting = { t0: performance.now(), dir };
        this.extracted++;
        this.debug.extracted = this.extracted;
        this.updateFragments();
        ev.complete = (this.debug.fragments ?? 0) === 0;
        if (ev.complete) {
          this.debug.avulsionComplete = true;
          this.tray.info(ui.extraction.complete);
        } else this.tray.info(ui.extraction.extractedOne);
      }
    }
    this.extractions.push(ev);
    this.bus.emit('extraction', ev);
  }

  private attemptFracture(tip: Vec3): void {
    if (!this.vol || !this.tooth) return;
    const S = tuning.section;
    // Count before the attempt, refreshed if drilling changed the tooth since the last count.
    if (this.fragmentsDirty) this.updateFragments();
    const before = this.debug.fragments ?? 1;
    const r = tryFracture(this.vol, this.tooth, tip, {
      maxBridgeMm: S.maxBridgeMm.value,
      reachMm: S.elevatorReachMm.value,
      minCoreVoxels: this.minFragmentVoxels,
    });
    if (r.status === 'fractured') {
      this.dirtyBox = unionBox(this.dirtyBox, r.changed);
      this.volEdits++;
      this.dirtyGroups.add(RenderGroup.Tooth38);
      this.updateFragments();
      const n = this.debug.fragments ?? 0;
      // Safety net: a crack that only chips off debris is not announced as a fracture.
      this.tray.info(
        n > before ? ui.section.fractured.replace('{n}', String(n)) : ui.section.tooThick,
      );
    } else {
      this.tray.info(r.status === 'too-thick' ? ui.section.tooThick : ui.section.noTooth);
    }
    const ev: FractureEvent = {
      t: this.simTime,
      position: tip,
      status: r.status,
      fragments: this.debug.fragments ?? 0,
    };
    this.fractures.push(ev);
    this.bus.emit('fracture', ev);
  }

  /** The soft-tissue instrument in hand, the retractor left on the field, the lifted flap. */
  private drawSoftTissue(): void {
    const st = this.tools.softTool;
    // The retractor left on the field is not in the hand as well (a new press moves it).
    const inHand = st?.role === 'retraction' && this.soft?.retractor ? null : st;
    this.softRenderer.update(
      inHand,
      this.pose?.tip ?? null,
      this.pose?.axis ?? null,
      this.softWidthDir,
      this.pointer.pressed,
    );
    const soft = this.soft;
    const placed = soft?.retractor ?? null;
    // Left on the field, it stands upright against the reflected flap, its blade along it.
    this.retractorRenderer.update(
      placed ? (SOFT_TOOLS.find((t) => t.role === 'retraction') ?? null) : null,
      placed?.tip ?? null,
      placed ? [0, -1, 0] : null,
      this.retractorWidthDir,
      false,
    );
    if (!soft || !this.vol) return;
    // The pieces are meshed again only when the lifted voxels or the reflection changed, at
    // most every remeshMs (~11 ms each time on the full case).
    const now = performance.now();
    if (soft.version !== this.flapDrawn && now - this.flapMeshedAt >= tuning.flap.remeshMs.value) {
      this.flapDrawn = soft.version;
      this.flapMeshedAt = now;
      this.flapRenderer.setPieces(soft.flap.pieces(this.vol));
    }
    const F = tuning.flap;
    const order = (this.volumeRenderer.groups[RenderGroup.SoftTissue] as THREE.Group).renderOrder;
    // Fallen back, the flap is in place again: the strip (lifted for good) is drawn in place too.
    const stripDeg = soft.flap.reflected ? F.stripReflectDeg.value : 0;
    this.flapRenderer.update(soft.buccalAngle(F.reflectDeg.value), stripDeg, order);
  }

  /** Send edited voxels to the workers and remesh the affected chunks (one job at a time). */
  private flushRemesh(): void {
    if (this.meshing || !this.debug.ready || !this.dirtyBox || !this.vol || !this.pool) return;
    const box = this.dirtyBox;
    const groups = [...this.dirtyGroups];
    this.dirtyBox = null;
    this.dirtyGroups.clear();
    const { labels, density } = extractBox(this.vol, box);
    this.pool.patch(box, labels, density);
    const chunks = chunksAffected(this.vol, box);
    this.meshing = true;
    const t0 = performance.now();
    void this.pool
      .mesh(chunks, groups, (res) => {
        this.volumeRenderer.setChunk(res.chunk, res.group, 'empty' in res ? null : res);
      })
      .then(() => {
        this.volumeRenderer.syncRenderOrder();
        this.debug.remeshMs = Math.round(performance.now() - t0);
      })
      .catch((err: unknown) => console.error('Remaillage impossible', err))
      .finally(() => {
        this.meshing = false;
      });
  }

  private resize(): void {
    const w = this.root.clientWidth || innerWidth;
    const h = this.root.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera3.aspect = w / h;
    // Keep the whole field in view in portrait (phones): widen the vertical FOV.
    const fov = tuning.camera.fovDeg.value;
    this.camera3.fov =
      w < h
        ? (2 * Math.atan(Math.tan((fov * Math.PI) / 360) / (w / h) ** 0.75) * 180) / Math.PI
        : fov;
    this.camera3.updateProjectionMatrix();
  }

  private frame(tMs: number): void {
    // Fast-forward of the demo: the simulation runs on its own, nothing is drawn.
    if (this.demoFast) return;
    this.syncCamera();
    this.loop.advance(tMs / 1000, this.demo ? this.demoSpeed : 1);
    if (this.demo) this.demoBar?.update(this.demo.state);
    this.flushRemesh();
    // Fragment count after drilling the 38: a full pass over the tooth box, so not every frame
    // (once a second while drilling, soon after release).
    if (
      this.fragmentsDirty &&
      performance.now() - this.fragmentsT >= (this.pointer.pressed ? 1000 : 200)
    )
      this.updateFragments();
    const elev = this.tools.elevator;
    const bur = elev ? null : this.tools.bur;
    this.burRenderer.update(
      bur?.shape ?? null,
      this.pose,
      this.pointer.pressed,
      bur?.exposedLengthMm,
      this.pointer.pressed && this.cutting,
    );
    const hp = this.tools.handpiece;
    this.handpieceRenderer.update(
      bur && this.pose && this.handleDir
        ? {
            head: [
              this.pose.tip[0] - this.pose.axis[0] * bur.exposedLengthMm,
              this.pose.tip[1] - this.pose.axis[1] * bur.exposedLengthMm,
              this.pose.tip[2] - this.pose.axis[2] * bur.exposedLengthMm,
            ],
            axis: this.pose.axis,
            handle: this.handleDir,
            kind: hp.handle,
            headRadiusMm: hp.headRadiusMm,
            headLengthMm: hp.headLengthMm,
          }
        : null,
      this.pointer.pressed,
    );
    this.elevatorRenderer.update(
      elev
        ? {
            widthMm: elev.bladeWidthMm,
            thicknessMm: elev.bladeThicknessMm,
            bladeLengthMm: elev.bladeLengthMm,
            shaftLengthMm: elev.shaftLengthMm,
          }
        : null,
      this.pose?.tip ?? null,
      this.pose?.axis ?? null,
      this.bladeDir,
      ((this.elevator?.turnDeg ?? 0) * Math.PI) / 180,
      this.elevator !== null,
    );
    this.drawSoftTissue();
    this.debug.elevatorTurnDeg = this.elevator ? this.elevator.turnDeg : null;
    this.debug.bladeDir = this.bladeDir;
    this.debug.pose = this.pose;
    this.tray.setElevatorTurn(this.elevator ? this.elevator.turnDeg : null);
    // Luxated parts: move to their displaced position; extracted parts leave the wound along
    // the pull, then disappear.
    const T = tuning.luxation.animationSeconds.value * 1000;
    const TX = tuning.extraction.animationSeconds.value * 1000;
    const exitMm = tuning.extraction.exitMm.value;
    const smooth = (f: number) => f * f * (3 - 2 * f);
    let held: Vec3 = this.forcepsHold?.carry ?? [0, 0, 0];
    for (const lp of [...this.luxatedParts]) {
      const e = smooth(Math.min(1, (performance.now() - lp.t0) / T));
      const o = lp.part.offset;
      let out: Vec3 = [0, 0, 0];
      lp.mesh.quaternion.identity();
      if (lp.extracting) {
        const fx = (performance.now() - lp.extracting.t0) / TX;
        const d = lp.extracting.dir;
        const k = smooth(Math.min(1, fx)) * exitMm;
        out = [d[0] * k, d[1] * k, d[2] * k];
        if (lp.arc) {
          // Turning with the curve of its roots, about their centre of curvature (see arcMove).
          const a = lp.arc;
          lp.mesh.quaternion.setFromAxisAngle(new THREE.Vector3(...a.axis), a.k * k);
          const c = new THREE.Vector3(...a.centre);
          const r = c.clone().applyQuaternion(lp.mesh.quaternion);
          out = [
            c.x - r.x + (d[0] - a.exit[0]) * k,
            c.y - r.y + (d[1] - a.exit[1]) * k,
            c.z - r.z + (d[2] - a.exit[2]) * k,
          ];
        }
        if (fx >= 1) {
          this.scene.remove(lp.mesh);
          lp.mesh.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
          this.luxatedParts.splice(this.luxatedParts.indexOf(lp), 1);
          if (this.forcepsHold?.part === lp) {
            this.forcepsHold.part = null;
            this.forcepsHold.carry = out;
          }
          continue;
        }
      }
      if (this.forcepsHold?.part === lp) held = out;
      lp.mesh.position.set(o[0] * e + out[0], o[1] * e + out[1], o[2] * e + out[2]);
    }
    this.debug.luxatedCentres = this.luxatedParts
      .filter((lp) => !lp.extracting)
      .map(({ part: p, mesh }) => [
        p.origin[0] + (p.dims[0] * p.spacing) / 2 + mesh.position.x,
        p.origin[1] + (p.dims[1] * p.spacing) / 2 + mesh.position.y,
        p.origin[2] + (p.dims[2] * p.spacing) / 2 + mesh.position.z,
      ]);
    this.blockMarker.visible = performance.now() - this.blockMarkerT < 3000;
    this.blockMarker.renderOrder = 21;
    const fc = this.tools.forceps;
    let spread: Vec3 | null = null;
    if (fc && this.pose) {
      const m = this.camera3.matrixWorld.elements;
      const a = this.pose.axis;
      const r: Vec3 = [m[0] as number, m[1] as number, m[2] as number];
      const k = r[0] * a[0] + r[1] * a[1] + r[2] * a[2];
      spread = [r[0] - k * a[0], r[1] - k * a[1], r[2] - k * a[2]];
    }
    const ft = this.pose?.tip;
    this.forcepsRenderer.update(
      fc
        ? {
            beakLengthMm: fc.beakLengthMm,
            beakWidthMm: fc.beakWidthMm,
            beakGapMm: fc.beakGapMm,
            shaftLengthMm: fc.shaftLengthMm,
            jointMm: fc.jointMm,
          }
        : null,
      ft ? [ft[0] + held[0], ft[1] + held[1], ft[2] + held[2]] : null,
      this.pose?.axis ?? null,
      spread,
      !!this.forcepsHold?.part || !!this.forcepsHold?.carry,
      fc && this.pose ? this.handleOf(this.pose.axis) : null,
    );
    this.debug.removedMm3 = this.removedTotal;
    this.debug.simTime = this.simTime;
    this.debug.burPressedAt = this.burPressedAt;
    this.tray.setRemoved(this.removedTotal);
    this.renderer.render(this.scene, this.camera3);
    this.frames++;
    const now = performance.now();
    if (now - this.fpsT0 > 1000) {
      const fps = Math.round((this.frames * 1000) / (now - this.fpsT0));
      this.debug.fps = fps;
      this.ui.fps.textContent = `${fps} ${ui.fps}`;
      this.frames = 0;
      this.fpsT0 = now;
    }
  }
}
