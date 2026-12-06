import * as THREE from 'three';
import tuning from '../../content/tuning.json';
import ui from '../../content/ui.json';
import errorsJson from '../../content/errors.json';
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
import { HandpieceRenderer } from '../render/HandpieceRenderer';
import { FixedStepLoop } from './FixedStepLoop';
import { Ui } from './ui';
import { Tray } from './tray';
import {
  applyDrill,
  chunksAffected,
  extractBox,
  speedTable,
  unionBox,
  type DrillParams,
  type VoxelBox,
} from '../sim/drilling';
import { axialEntry, raycastVolume, type RayHit } from '../sim/raycast';
import type { BurPose } from '../sim/bur';
import {
  EventBus,
  type ErrorRecord,
  type FractureEvent,
  type LuxationEvent,
  type ReminderEvent,
  type SimEvents,
} from '../sim/events';
import { fragments, toothBox, tryFracture } from '../sim/fragments';
import { buildWatchMask } from '../sim/lingualMasks';
import { luxate, type LuxatedPart } from '../sim/luxation';
import { meshChunk, MesherScratch } from '../meshing/mesher';
import { CHUNK_SIZE } from '../anatomy/VoxelVolume';
import { RuleEngine, type ErrorDef } from '../rules/RuleEngine';
import { Reminders } from '../rules/Reminders';
import { BURS, ELEVATORS, ToolState } from '../tools/ToolState';
import { bladeFit, headStop, instrumentFrame } from '../tools/instrumentPose';

const SIM_DT = 1 / 60;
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
  errors?: ErrorRecord[];
  reminders?: ReminderEvent[];
  remeshMs?: number;
  tools?: ToolState;
  /** Fragments of the 38 (pieces of at least tuning.section.minFragmentMm3). */
  fragments?: number;
  fractures?: FractureEvent[];
  luxations?: LuxationEvent[];
  /** Current elevator turn (degrees) while engaged, else null. */
  elevatorTurnDeg?: number | null;
  /** Blade direction of the syndesmotome / elevator drawn, if any. */
  bladeDir?: Vec3 | null;
  /** Current instrument pose (tip and axis), if any. */
  pose?: BurPose | null;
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
}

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
  private handpieceRenderer = new HandpieceRenderer();
  private landmarks: THREE.Group | null = null;
  private ui: Ui;
  private tray: Tray;
  private vol: VoxelVolume | null = null;
  private pool: MeshPool | null = null;
  private rules: RuleEngine;
  private reminders: Reminders;
  private drillParams: DrillParams;
  private simTime = 0;
  private loop = new FixedStepLoop(SIM_DT, (dt) => this.simStep(dt));
  private pointer = { x: 0, y: 0, inside: false, pressed: false, pressure: 0.5 };
  private pose: BurPose | null = null;
  private removedTotal = 0;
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
  private luxatedParts: { part: LuxatedPart; mesh: THREE.Group; t0: number }[] = [];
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
  private hold: { gripDepth: number; u: number } | null = null;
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
      this.handpieceRenderer.root,
    );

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
    this.debug.reminders = this.reminders.records;
    this.debug.pickLabel = (x, y) => {
      if (!this.vol) return null;
      const hit = this.rayFromClient(x, y);
      return hit ? hit.label : null;
    };
    this.debug.tools = this.tools;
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
    this.debug.sample = (p) => {
      if (!this.vol) return null;
      const [i, j, k] = this.vol.worldToVoxel(p);
      if (!this.vol.inBounds(i, j, k)) return null;
      const idx = this.vol.index(i, j, k);
      return { label: this.vol.labels[idx] as number, density: this.vol.density[idx] as number };
    };
    this.debug.pointerForTip = (p) => {
      const project = this.debug.project as (p: Vec3) => [number, number];
      const target = project(p);
      // First guess: the grip point, one grip-to-tip vector away from the tip.
      const geo = this.tools.geometry;
      let q: [number, number] = [...target];
      if (geo) {
        const ray = this.viewRay(target[0], target[1]);
        const v = instrumentFrame(
          this.toolAxis(ray.dir),
          ray.dir,
          this.screenDown(),
          geo,
        ).gripToTip;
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

    this.ui = new Ui(root, {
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
    });
    this.tray = new Tray(root, this.tools, {
      onBur: (id) => this.selectTool(id),
      onHandpiece: (id) => {
        this.tools.handpieceId = id;
        this.tools.clampTilt();
        this.tray.refresh();
      },
      onTiltMode: (on) => {
        this.tiltLatched = on;
        this.syncTiltMode();
      },
      onStraighten: () => {
        this.tools.resetTilt();
        this.tray.refresh();
      },
      onIrrigation: (on) => this.setIrrigation(on),
      onForce: (f) => {
        this.tools.setForce(f);
        this.tray.refresh();
      },
    });
    this.tray.setRemoved(0);
    this.bus.on('error', (r) => this.tray.addError(r));
    this.bus.on('reminder', (r) => this.tray.addReminder(r.id));

    const rot = tuning.input.rotateRadPerPx.value;
    const tiltK = tuning.input.tiltRadPerPx.value;
    this.input = new PointerInput(
      canvas,
      {
        // Both directions reversed at Binya's request (6/12/2026).
        orbit: (dx, dy) => this.cam?.orbit(-dx * rot, -dy * rot),
        pan: (dx, dy) => {
          if (!this.cam) return;
          const h = canvas.clientHeight || 1;
          const viewH = 2 * this.cam.distance * Math.tan((this.camera3.fov * Math.PI) / 360);
          this.cam.pan(dx / h, dy / h, viewH);
        },
        zoom: (f) => this.cam?.zoom(f),
        tilt: (dx, dy) => {
          // The handle follows the drag (screen y grows downwards); the tip stays in place.
          const [tx, ty] = this.tools.tilt;
          this.tools.setTilt(tx + dx * tiltK, ty - dy * tiltK);
          this.tray.refresh();
        },
        twist: (a) => this.cam?.twist(a),
        force: (steps) => {
          this.tools.setForce(this.tools.force + steps * tuning.input.forcePerWheelStep.value);
          this.tray.refresh();
        },
        tool: (phase, x, y, pressure) => {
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
      // While tilting, the tip stays where it was.
      if (this.input.tilting) return;
      this.pointer.x = e.clientX;
      this.pointer.y = e.clientY;
      this.pointer.inside = true;
    });
    canvas.addEventListener('pointerleave', () => (this.pointer.inside = false));
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'r' || e.key === 'R') this.cam?.reset();
      if (e.key === 'Escape') this.ui.showHelp(false);
      if (e.key === 'i' || e.key === 'I') this.setIrrigation(!this.tools.irrigation);
      if ((e.key === 'a' || e.key === 'A') && !e.repeat) {
        this.tiltKey = true;
        this.syncTiltMode();
      }
      if (e.key === '0') this.selectTool(null);
      const tool = [...BURS, ...ELEVATORS].find((b) => b.shortcut === e.key);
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
      this.drillParams.watch = buildWatchMask(vol);
      this.tooth = toothBox(vol);
      this.minFragmentVoxels = Math.max(
        1,
        Math.round(tuning.section.minFragmentMm3.value / vol.spacing ** 3),
      );
      this.updateFragments();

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
    } catch (err) {
      console.error(err);
      this.ui.setStatus(`${ui.loadError} ${(err as Error).message}`, true);
    }
  }

  private selectTool(id: string | null): void {
    this.tools.toolId = id;
    this.tools.clampTilt();
    this.elevator = null;
    this.hold = null;
    this.input.toolActive = id !== null;
    if (id !== null) {
      // M1: the flap is simulated: hide the gingiva (soft tissue arrives in M3).
      this.ui.setSoftTissueHidden();
    }
    this.tray.refresh();
  }

  private syncTiltMode(): void {
    this.input.tiltMode = this.tiltKey || this.tiltLatched;
  }

  private updateFragments(): void {
    if (!this.vol || !this.tooth) return;
    // Parts still in the volume, plus the luxated parts (taken out of it).
    const k = this.luxatedParts.length;
    const n = fragments(this.vol, this.tooth, this.minFragmentVoxels).length + k;
    this.debug.fragments = n;
    this.tray.setFragments(n, k);
    this.fragmentsDirty = false;
    this.fragmentsT = performance.now();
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
    });
    const ev: LuxationEvent = { t: this.simTime, status: r.status, fragments: 0 };
    if (r.status !== 'luxated') {
      this.tray.info(r.status === 'not-inserted' ? ui.luxation.notInserted : ui.luxation.noTooth);
    } else {
      for (const part of r.parts) {
        const mesh = this.meshPart(part);
        this.scene.add(mesh);
        this.luxatedParts.push({ part, mesh, t0: performance.now() });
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
  private toolAxis(view: Vec3): Vec3 {
    const [tx, ty] = this.tools.tilt;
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
    const v = instrumentFrame(axis, ray.dir, this.screenDown(), geo).gripToTip;
    const k = v[0] * ray.dir[0] + v[1] * ray.dir[1] + v[2] * ray.dir[2];
    const o: Vec3 = [
      ray.origin[0] + v[0] - k * ray.dir[0],
      ray.origin[1] + v[1] - k * ray.dir[1],
      ray.origin[2] + v[2] - k * ray.dir[2],
    ];
    const hit = raycastVolume(this.vol, o, ray.dir);
    if (!hit) return null;
    const tip = axialEntry(this.vol, hit.point, axis, tuning.section.axialBackMm.value);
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
    if (!geo || !this.vol || !this.pointer.inside) {
      this.hold = null;
      return null;
    }
    const back = tuning.section.axialBackMm.value;
    const ray = this.viewRay(this.pointer.x, this.pointer.y);
    const axis = this.toolAxis(ray.dir);
    const frame = instrumentFrame(axis, ray.dir, this.screenDown(), geo);
    const v = frame.gripToTip;
    let tipBase: Vec3;
    if (this.pointer.pressed && this.hold) {
      const d = this.hold.gripDepth;
      tipBase = [
        ray.origin[0] + ray.dir[0] * d + v[0],
        ray.origin[1] + ray.dir[1] * d + v[1],
        ray.origin[2] + ray.dir[2] * d + v[2],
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
    }
    const elev = this.tools.elevator;
    let tip: Vec3;
    this.bladeDir = null;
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
          ),
        };
      const fit = this.bladeFitCache.fit;
      if (!fit) return null;
      tip = fit.tip;
      this.bladeDir = fit.dir;
      this.lastBladeDir = fit.dir;
    } else {
      const e = axialEntry(this.vol, tipBase, axis, back);
      const uEntry = e
        ? (e[0] - tipBase[0]) * axis[0] +
          (e[1] - tipBase[1]) * axis[1] +
          (e[2] - tipBase[2]) * axis[2]
        : 0;
      let u = Math.max(this.hold?.u ?? 0, uEntry + tuning.drilling.penetrationMm.value);
      u = Math.min(u, headStop(this.vol, tipBase, axis, geo, back, geo.reachMm + 5));
      if (this.hold) this.hold.u = u;
      tip = [tipBase[0] + axis[0] * u, tipBase[1] + axis[1] * u, tipBase[2] + axis[2] * u];
    }
    this.handleDir = frame.handle;
    return { tip, axis };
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
    const bur = this.tools.bur;
    // No drilling before the initial meshing is done (avoids racing the first full mesh job).
    if (!this.tools.toolId || !this.vol || !this.cam || !this.debug.ready) {
      this.pose = null;
      this.elevator = null;
      this.rules.idle(this.simTime);
      return;
    }
    if (this.tools.elevator) {
      this.elevatorStep();
      this.rules.idle(this.simTime);
      return;
    }
    if (!bur) return;
    this.pose = this.computePose();
    if (!this.pointer.pressed || !this.pose) {
      this.rules.idle(this.simTime);
      return;
    }
    const force = this.pointer.pressure !== 0.5 ? this.pointer.pressure : this.tools.force;
    const r = applyDrill(this.vol, bur.shape, this.pose, dt, force, this.drillParams);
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
    const turn = (this.pointer.x - e.x0) * S.elevatorTurnDegPerPx.value;
    e.turnDeg = Math.max(-90, Math.min(90, turn));
    this.pose = { tip: e.tip, axis: e.axis };
    this.bladeDir = e.bladeDir;
    if (!e.attempted && Math.abs(e.turnDeg) >= S.fractureTurnDeg.value) {
      e.attempted = true;
      if (this.tools.elevator?.role === 'luxation') this.attemptLuxation(e.tip, e.axis);
      else this.attemptFracture(e.tip);
    }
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
    if (this.cam) {
      const p = this.cam.position();
      const { up } = this.cam.basis();
      this.camera3.position.set(p[0], p[1], p[2]);
      this.camera3.up.set(up[0], up[1], up[2]);
      this.camera3.lookAt(this.cam.target[0], this.cam.target[1], this.cam.target[2]);
      this.camera3.updateMatrixWorld();
    }
    this.loop.advance(tMs / 1000);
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
    this.debug.elevatorTurnDeg = this.elevator ? this.elevator.turnDeg : null;
    this.debug.bladeDir = this.bladeDir;
    this.debug.pose = this.pose;
    this.tray.setElevatorTurn(this.elevator ? this.elevator.turnDeg : null);
    // Luxated parts: move to their displaced position.
    const T = tuning.luxation.animationSeconds.value * 1000;
    for (const lp of this.luxatedParts) {
      const f = Math.min(1, (performance.now() - lp.t0) / T);
      const e = f * f * (3 - 2 * f);
      lp.mesh.position.set(lp.part.offset[0] * e, lp.part.offset[1] * e, lp.part.offset[2] * e);
    }
    this.debug.removedMm3 = this.removedTotal;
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
