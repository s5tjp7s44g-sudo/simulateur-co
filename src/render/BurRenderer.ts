import * as THREE from 'three';
import { SHANK_RADIUS_MM, shankRadius, type BurPose, type BurShape } from '../sim/bur';

/** Visual bur: working part + shank, oriented along the instrument axis. */
export class BurRenderer {
  readonly root = new THREE.Group();
  private head: THREE.Mesh | null = null;
  private readonly shank: THREE.Mesh;
  private readonly metal = new THREE.MeshStandardMaterial({
    color: 0xc9ced6,
    metalness: 0.85,
    roughness: 0.3,
    transparent: true,
  });
  private shapeKey = '';
  private static readonly STEEL = 0xc9ced6;
  /** The bur is cutting matter (Binya, 8/12/2026: show whether I am drilling). */
  private static readonly CUTTING = 0xff8a1f;

  /** Colour shown now (tests). */
  get colorHex(): number {
    return this.metal.color.getHex();
  }

  constructor() {
    // Unit length, scaled to reach the head of the handpiece.
    const shankGeom = new THREE.CylinderGeometry(SHANK_RADIUS_MM, SHANK_RADIUS_MM, 1, 16);
    shankGeom.translate(0, 0.5, 0);
    this.shank = new THREE.Mesh(shankGeom, this.metal);
    this.root.add(this.shank);
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /**
   * Show the bur at `pose`. `active` = currently cutting (opaque), else preview.
   * `exposedMm` = bur out of the head (the shank ends there). `cutting` = it removes matter now:
   * drawn orange and glowing.
   */
  update(
    shape: BurShape | null,
    pose: BurPose | null,
    active: boolean,
    exposedMm = 22,
    cutting = false,
  ): void {
    if (!shape || !pose) {
      this.root.visible = false;
      return;
    }
    const key = `${shape.kind}-${shape.radius}-${shape.length}`;
    if (key !== this.shapeKey) {
      this.shapeKey = key;
      if (this.head) {
        this.head.geometry.dispose();
        this.root.remove(this.head);
      }
      let g: THREE.BufferGeometry;
      if (shape.kind === 'ball') {
        g = new THREE.SphereGeometry(shape.radius, 24, 16);
        g.translate(0, shape.radius, 0);
        this.shank.position.y = shape.radius * 1.6;
      } else {
        g = new THREE.CylinderGeometry(shape.radius, shape.radius, shape.length, 20);
        g.translate(0, shape.length / 2, 0);
        this.shank.position.y = shape.length;
      }
      const r = shankRadius(shape) / SHANK_RADIUS_MM;
      this.shank.scale.x = r;
      this.shank.scale.z = r;
      this.head = new THREE.Mesh(g, this.metal);
      this.root.add(this.head);
    }
    this.shank.scale.y = Math.max(0.1, exposedMm - this.shank.position.y);
    this.metal.opacity = active ? 1 : 0.55;
    this.metal.color.setHex(cutting ? BurRenderer.CUTTING : BurRenderer.STEEL);
    this.metal.emissive.setHex(cutting ? 0x7a3000 : 0x000000);
    this.root.visible = true;
    // Local +Y points from the tip towards the handpiece, i.e. -axis.
    this.root.position.set(pose.tip[0], pose.tip[1], pose.tip[2]);
    this.root.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-pose.axis[0], -pose.axis[1], -pose.axis[2]),
    );
  }
}
