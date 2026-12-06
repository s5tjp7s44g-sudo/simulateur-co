import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';

/**
 * Visual straight elevator: a flat blade (concave side ignored at this stage) on a handle,
 * along the instrument axis, rotated about that axis by the current turn angle.
 */
export class ElevatorRenderer {
  readonly root = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly metal = new THREE.MeshStandardMaterial({
    color: 0xc9ced6,
    metalness: 0.85,
    roughness: 0.3,
    transparent: true,
  });
  private width = 0;
  private blade: THREE.Mesh | null = null;

  constructor() {
    const shaft = new THREE.CylinderGeometry(0.8, 0.8, 12, 16);
    shaft.translate(0, 6 + 6, 0);
    const handle = new THREE.CylinderGeometry(1.8, 1.8, 18, 20);
    handle.translate(0, 6 + 12 + 9, 0);
    this.spin.add(new THREE.Mesh(shaft, this.metal), new THREE.Mesh(handle, this.metal));
    this.root.add(this.spin);
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /** `axis` points from the handle towards the tip; `turnRad` = rotation about the axis. */
  update(
    widthMm: number | null,
    tip: Vec3 | null,
    axis: Vec3 | null,
    turnRad: number,
    active: boolean,
  ): void {
    if (widthMm === null || !tip || !axis) {
      this.root.visible = false;
      return;
    }
    if (widthMm !== this.width) {
      this.width = widthMm;
      if (this.blade) {
        this.blade.geometry.dispose();
        this.spin.remove(this.blade);
      }
      const g = new THREE.BoxGeometry(widthMm, 6, 0.5);
      g.translate(0, 3, 0);
      this.blade = new THREE.Mesh(g, this.metal);
      this.spin.add(this.blade);
    }
    this.metal.opacity = active ? 1 : 0.55;
    this.root.visible = true;
    this.root.position.set(tip[0], tip[1], tip[2]);
    // Local +Y points from the tip towards the handle, i.e. -axis.
    this.root.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-axis[0], -axis[1], -axis[2]),
    );
    this.spin.rotation.y = turnRad;
  }
}
