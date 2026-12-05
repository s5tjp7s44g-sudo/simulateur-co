import * as THREE from 'three';
import tuning from '../../content/tuning.json';
import ui from '../../content/ui.json';
import { loadCase, type CaseInfo, type Vec3 } from '../anatomy/caseFormat';
import { VoxelVolume } from '../anatomy/VoxelVolume';
import { RENDER_GROUP_COUNT } from '../anatomy/labels';
import { ConstrainedCamera } from '../camera/ConstrainedCamera';
import { PointerInput } from '../input/PointerInput';
import { MeshPool } from '../meshing/MeshPool';
import { VolumeRenderer } from '../render/VolumeRenderer';
import { buildLandmarks } from '../render/LandmarksRenderer';
import { FixedStepLoop } from './FixedStepLoop';
import { Ui } from './ui';

const SIM_DT = 1 / 60;

/** Exposed on window for smoke tests and debugging. */
export interface AppDebug {
  ready: boolean;
  caseInfo?: CaseInfo;
  meshes?: number;
  triangles?: number;
  fps?: number;
  meshingMs?: number;
  camera?: ConstrainedCamera;
}

export class App {
  readonly debug: AppDebug = { ready: false };
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera3: THREE.PerspectiveCamera;
  private cam!: ConstrainedCamera;
  private volumeRenderer = new VolumeRenderer();
  private landmarks: THREE.Group | null = null;
  private ui: Ui;
  readonly input: PointerInput;
  private loop = new FixedStepLoop(SIM_DT, () => {
    /* Simulation steps arrive in later milestones. */
  });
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
    this.scene.add(this.camera3, this.volumeRenderer.root);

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
        this.volumeRenderer.groups[3]!.visible = true;
        this.volumeRenderer.setCanalXray(on);
        this.volumeRenderer.syncRenderOrder();
      },
      onLandmarks: (on) => {
        if (this.landmarks) this.landmarks.visible = on;
      },
      onResetView: () => this.cam?.reset(),
    });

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
      },
      tuning.input.zoomPerWheelStep.value,
    );
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'r' || e.key === 'R') this.cam?.reset();
      if (e.key === 'Escape') this.ui.showHelp(false);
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
      const pool = new MeshPool(vol);
      const chunks = Array.from({ length: vol.chunkCount }, (_, i) => i);
      const groups = Array.from({ length: RENDER_GROUP_COUNT }, (_, i) => i);
      await pool.mesh(chunks, groups, (r) => {
        this.volumeRenderer.setChunk(r.chunk, r.group, 'empty' in r ? null : r);
      });
      this.debug.meshingMs = Math.round(performance.now() - t0);
      // Kept alive: M1 remeshes edited chunks with the same pool.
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
    this.loop.advance(tMs / 1000);
    if (this.cam) {
      const p = this.cam.position();
      const { up } = this.cam.basis();
      this.camera3.position.set(p[0], p[1], p[2]);
      this.camera3.up.set(up[0], up[1], up[2]);
      this.camera3.lookAt(this.cam.target[0], this.cam.target[1], this.cam.target[2]);
    }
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
