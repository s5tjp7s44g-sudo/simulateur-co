import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';

export interface BladeInstrumentView {
  widthMm: number;
  thicknessMm: number;
  bladeLengthMm: number;
  shaftLengthMm: number;
}

/**
 * Visual straight elevator or syndesmotome: a flat blade on a shaft and a handle, along the
 * instrument axis. The blade's width lies along `bladeDir` (the slot it is inserted into), and
 * turns about the axis by the current turn angle.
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
  private key = '';

  constructor() {
    this.root.add(this.spin);
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /** `axis` points from the handle towards the tip; `turnRad` = rotation about the axis. */
  update(
    view: BladeInstrumentView | null,
    tip: Vec3 | null,
    axis: Vec3 | null,
    bladeDir: Vec3 | null,
    turnRad: number,
    active: boolean,
  ): void {
    if (view === null || !tip || !axis) {
      this.root.visible = false;
      return;
    }
    const key = `${view.widthMm}-${view.thicknessMm}-${view.bladeLengthMm}-${view.shaftLengthMm}`;
    if (key !== this.key) {
      this.key = key;
      for (const c of [...this.spin.children]) {
        (c as THREE.Mesh).geometry.dispose();
        this.spin.remove(c);
      }
      const L = view.bladeLengthMm;
      const blade = new THREE.BoxGeometry(view.widthMm, L, view.thicknessMm);
      blade.translate(0, L / 2, 0);
      const shaft = new THREE.CylinderGeometry(0.8, 0.8, view.shaftLengthMm, 16);
      shaft.translate(0, L + view.shaftLengthMm / 2, 0);
      const handle = new THREE.CylinderGeometry(1.8, 1.8, 30, 20);
      handle.translate(0, L + view.shaftLengthMm + 15, 0);
      for (const g of [blade, shaft, handle]) this.spin.add(new THREE.Mesh(g, this.metal));
    }
    this.metal.opacity = active ? 1 : 0.55;
    this.root.visible = true;
    this.root.position.set(tip[0], tip[1], tip[2]);
    // Local +Y from the tip towards the handle (-axis), local +X along the blade width.
    const y = new THREE.Vector3(-axis[0], -axis[1], -axis[2]);
    const x = bladeDir
      ? new THREE.Vector3(...bladeDir)
      : new THREE.Vector3(1, 0, 0).cross(y).cross(y).negate();
    x.addScaledVector(y, -x.dot(y)).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    this.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    this.spin.rotation.y = turnRad;
  }
}
