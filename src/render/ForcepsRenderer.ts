import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';

export interface ForcepsView {
  beakLengthMm: number;
  beakWidthMm: number;
  beakGapMm: number;
  shaftLengthMm: number;
  /** Base of the beaks -> centre of the joint (mm). */
  jointMm: number;
}

/**
 * Forceps (M2c): two beaks on either side of the tip, along the instrument axis, then a joint
 * and two handles. Mandibular forceps (Binya, question 70): the handles leave the joint at right
 * angles to the beaks. Drawn see-through so the part held stays visible; the beaks close a
 * little while a part is held.
 */
export class ForcepsRenderer {
  readonly root = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xc9ced6,
    metalness: 0.8,
    roughness: 0.35,
    transparent: true,
    depthWrite: false,
  });
  private beaks: THREE.Mesh[] = [];
  /** The handles, turned about the joint to their direction. */
  private readonly handles = new THREE.Group();
  private key = '';
  private gap = 0;

  constructor() {
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /**
   * `axis` points along the beaks towards the tip; `spread` = direction of the beak opening;
   * `handle` = direction of the handles from the joint (null: behind the beaks).
   */
  update(
    view: ForcepsView | null,
    tip: Vec3 | null,
    axis: Vec3 | null,
    spread: Vec3 | null,
    holding: boolean,
    handle: Vec3 | null = null,
  ): void {
    if (!view || !tip || !axis) {
      this.root.visible = false;
      return;
    }
    const key = `${view.beakLengthMm}-${view.beakWidthMm}-${view.beakGapMm}-${view.shaftLengthMm}-${view.jointMm}`;
    if (key !== this.key) {
      this.key = key;
      for (const c of [...this.root.children, ...this.handles.children]) {
        if (c instanceof THREE.Mesh) c.geometry.dispose();
        c.removeFromParent();
      }
      const L = view.beakLengthMm;
      const beak = new THREE.BoxGeometry(0.8, L, view.beakWidthMm);
      beak.translate(0, L / 2, 0);
      this.beaks = [new THREE.Mesh(beak, this.material), new THREE.Mesh(beak, this.material)];
      const J = view.jointMm;
      const joint = new THREE.CylinderGeometry(1.6, 1.6, 2 * J, 16);
      joint.translate(0, L + J, 0);
      // The handles from the joint along the group's +Y, turned to their direction below.
      const handle = new THREE.BoxGeometry(2.2, view.shaftLengthMm + 30, 1.6);
      handle.translate(0, J + (view.shaftLengthMm + 30) / 2, 0);
      const h1 = new THREE.Mesh(handle, this.material);
      const h2 = new THREE.Mesh(handle, this.material);
      h1.position.x = -1.4;
      h2.position.x = 1.4;
      this.handles.add(h1, h2);
      this.handles.position.set(0, L + J, 0);
      this.root.add(...this.beaks, new THREE.Mesh(joint, this.material), this.handles);
    }
    this.gap = holding ? view.beakGapMm * 0.6 : view.beakGapMm;
    const [b1, b2] = this.beaks as [THREE.Mesh, THREE.Mesh];
    b1.position.x = -this.gap / 2 - 0.4;
    b2.position.x = this.gap / 2 + 0.4;
    this.material.opacity = holding ? 0.6 : 0.4;
    this.root.visible = true;
    this.root.position.set(tip[0], tip[1], tip[2]);
    // Local +Y from the tip towards the handle (-axis), local +X along the opening.
    const y = new THREE.Vector3(-axis[0], -axis[1], -axis[2]);
    const x = spread
      ? new THREE.Vector3(...spread)
      : new THREE.Vector3(1, 0, 0).cross(y).cross(y).negate();
    x.addScaledVector(y, -x.dot(y)).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    this.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    // Handles: their direction in the forceps' own frame (+Y behind the beaks by default).
    const hl = handle
      ? new THREE.Vector3(...handle).applyQuaternion(this.root.quaternion.clone().invert())
      : new THREE.Vector3(0, 1, 0);
    this.handles.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hl.normalize());
  }
}
