import * as THREE from 'three';
import tuning from '../../content/tuning.json';
import ui from '../../content/ui.json';
import errorsJson from '../../content/errors.json';
import { loadCase, type CaseInfo, type Vec3 } from '../anatomy/caseFormat';
import { VoxelVolume } from '../anatomy/VoxelVolume';
import { BONE_TISSUE, HARD_TISSUE, TOOTH38_TISSUE } from '../sim/drilling';
import { LABEL_TO_GROUP, RENDER_GROUP_COUNT } from '../anatomy/labels';
import { ConstrainedCamera } from '../camera/ConstrainedCamera';
import { PointerInput } from '../input/PointerInput';
import { MeshPool } from '../meshing/MeshPool';
import { VolumeRenderer } from '../render/VolumeRenderer';
import { buildLandmarks } from '../render/LandmarksRenderer';
import { BurRenderer } from '../render/BurRenderer';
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
import { raycastVolume, type RayHit } from '../sim/raycast';
import type { BurPose } from '../sim/bur';
import { EventBus, type ErrorRecord, type ReminderEvent, type SimEvents } from '../sim/events';
import { RuleEngine, type ErrorDef } from '../rules/RuleEngine';
import { Reminders } from '../rules/Reminders';
import { BURS, ToolState } from '../tools/ToolState';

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
    this.scene.add(this.camera3, this.volumeRenderer.root, this.burRenderer.root);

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
      onBur: (id) => this.selectBur(id),
      onHandpiece: (id) => {
        this.tools.handpieceId = id;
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
    this.input = new PointerInput(
      canvas,
      {
        orbit: (dx, dy) => this.cam?.orbit(dx * rot, dy * rot),
        pan: (dx, dy) => {
          if (!this.cam) return;
          const h = canvas.clientHeight || 1;
          const viewH = 2 * this.cam.distance * Math.tan((this.camera3.fov * Math.PI) / 360);
          this.cam.pan(dx / h, dy / h, viewH);
        },
        zoom: (f) => this.cam?.zoom(f),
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
      if (e.key === '0') this.selectBur(null);
      const bur = BURS.find((b) => b.shortcut === e.key);
      if (bur) this.selectBur(bur.id);
    });
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  async start(caseUrl: string): Promise<void> {
    try {
      this.ui.setStatus(ui.loading);
      const { info, volume } = await loadCase(caseUrl);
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

  private selectBur(id: string | null): void {
    this.tools.burId = id;
    this.input.toolActive = id !== null;
    if (id !== null) {
      // M1: the flap is simulated: hide the gingiva (soft tissue arrives in M3).
      this.ui.setSoftTissueHidden();
    }
    this.tray.refresh();
  }

  private setIrrigation(on: boolean): void {
    this.tools.irrigation = on;
    this.tray.refresh();
  }

  /** Bur pose under the pointer: tip on the first hard surface, axis along the view ray. */
  private computePose(): BurPose | null {
    const bur = this.tools.bur;
    if (!bur || !this.vol || !this.pointer.inside) return null;
    const hit = this.rayFromClient(this.pointer.x, this.pointer.y);
    if (!hit) return null;
    const dir = hit.dir;
    const pen = tuning.drilling.penetrationMm.value;
    return {
      tip: [hit.point[0] + dir[0] * pen, hit.point[1] + dir[1] * pen, hit.point[2] + dir[2] * pen],
      axis: dir,
    };
  }

  /** Ray-march the volume along the view ray through a client-space point. */
  private rayFromClient(x: number, y: number): (RayHit & { dir: Vec3 }) | null {
    if (!this.vol) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((x - rect.left) / rect.width) * 2 - 1,
      -((y - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera3);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    const dir: Vec3 = [d.x, d.y, d.z];
    const hit = raycastVolume(this.vol, [o.x, o.y, o.z], dir);
    return hit ? { ...hit, dir } : null;
  }

  /** One fixed simulation step (deterministic given the inputs of the step). */
  private simStep(dt: number): void {
    this.simTime += dt;
    const bur = this.tools.bur;
    // No drilling before the initial meshing is done (avoids racing the first full mesh job).
    if (!bur || !this.vol || !this.cam || !this.debug.ready) {
      this.pose = null;
      this.rules.idle(this.simTime);
      return;
    }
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
    };
    this.bus.emit('drillStep', ev);
    this.rules.onDrillStep(ev, dt);
    this.reminders.onDrillStep(ev, dt);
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
    this.burRenderer.update(this.tools.bur?.shape ?? null, this.pose, this.pointer.pressed);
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
