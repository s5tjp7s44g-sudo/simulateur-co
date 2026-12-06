import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';

export interface ForcepsView {
  beakLengthMm: number;
  beakWidthMm: number;
  beakGapMm: number;
  shaftLengthMm: number;
}

/**
 * Forceps (M2c): two beaks on either side of the tip, along the instrument axis, then a joint
 * and two handles. Drawn see-through so the part held stays visible; the beaks close a little
 * while a part is held.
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
  private key = '';
  private gap = 0;

  constructor() {
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /** `axis` points from the handle towards the tip; `spread` = direction of the beak opening. */
  update(
    view: ForcepsView | null,
    tip: Vec3 | null,
    axis: Vec3 | null,
    spread: Vec3 | null,
    holding: boolean,
  ): void {
    if (!view || !tip || !axis) {
      this.root.visible = false;
      return;
    }
    const key = `${view.beakLengthMm}-${view.beakWidthMm}-${view.beakGapMm}-${view.shaftLengthMm}`;
    if (key !== this.key) {
      this.key = key;
      for (const c of [...this.root.children]) {
        (c as THREE.Mesh).geometry.dispose();
        this.root.remove(c);
      }
      const L = view.beakLengthMm;
      const beak = new THREE.BoxGeometry(0.8, L, view.beakWidthMm);
      beak.translate(0, L / 2, 0);
      this.beaks = [new THREE.Mesh(beak, this.material), new THREE.Mesh(beak, this.material)];
      const joint = new THREE.CylinderGeometry(1.6, 1.6, 4, 16);
      joint.translate(0, L + 2, 0);
      const handle = new THREE.BoxGeometry(2.2, view.shaftLengthMm + 30, 1.6);
      handle.translate(0, L + 4 + (view.shaftLengthMm + 30) / 2, 0);
      const h1 = new THREE.Mesh(handle, this.material);
      const h2 = new THREE.Mesh(handle, this.material);
      h1.position.x = -1.4;
      h2.position.x = 1.4;
      this.root.add(...this.beaks, new THREE.Mesh(joint, this.material), h1, h2);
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
  }
}
