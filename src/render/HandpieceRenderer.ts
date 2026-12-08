import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';

export interface HandpieceView {
  /** Head centre: where the bur leaves the head (tip − axis × exposed length). */
  head: Vec3;
  /** Bur axis, head → tip. */
  axis: Vec3;
  /** Handle direction from the head. */
  handle: Vec3;
  kind: 'perpendicular' | 'axial';
  headRadiusMm: number;
  headLengthMm: number;
}

const Y = new THREE.Vector3(0, 1, 0);
const HANDLE_LENGTH = 55;

/**
 * Handpiece drawn around the bur (Binya, 6/12/2026: the pointer holds the handle): a head (the
 * depth stop) and a handle, perpendicular to the bur for a contra-angle, behind it for a
 * straight handpiece. Semi-transparent so the field stays visible.
 */
export class HandpieceRenderer {
  readonly root = new THREE.Group();
  private readonly head: THREE.Mesh;
  private readonly handle: THREE.Mesh;
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xb8c0c8,
    metalness: 0.6,
    roughness: 0.4,
    transparent: true,
    depthWrite: false,
  });

  constructor() {
    // Unit cylinders along +Y from 0 to 1, scaled per frame.
    const unit = new THREE.CylinderGeometry(1, 1, 1, 24);
    unit.translate(0, 0.5, 0);
    this.head = new THREE.Mesh(unit, this.material);
    this.handle = new THREE.Mesh(unit, this.material);
    this.root.add(this.head, this.handle);
    this.root.visible = false;
    this.root.renderOrder = 7;
  }

  /** Opacity drawn now (tests). */
  get opacity(): number {
    return this.material.opacity;
  }

  update(v: HandpieceView | null, active: boolean): void {
    if (!v) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    // More opaque than at first (0.4 / 0.22), Binya 8/12/2026: the field stays visible behind.
    this.material.opacity = active ? 0.65 : 0.45;
    const back = new THREE.Vector3(-v.axis[0], -v.axis[1], -v.axis[2]);
    const head = new THREE.Vector3(...v.head);
    // Head: from the bur exit backwards along the bur axis.
    this.head.position.copy(head);
    this.head.quaternion.setFromUnitVectors(Y, back);
    this.head.scale.set(v.headRadiusMm, v.headLengthMm, v.headRadiusMm);
    const h = new THREE.Vector3(...v.handle);
    if (v.kind === 'perpendicular') {
      // Contra-angle: the handle leaves the middle of the head, across the bur.
      this.handle.position.copy(head).addScaledVector(back, v.headLengthMm / 2);
      this.handle.scale.set(v.headRadiusMm * 0.7, HANDLE_LENGTH, v.headRadiusMm * 0.7);
    } else {
      // Straight handpiece: the handle continues the nose.
      this.handle.position.copy(head).addScaledVector(back, v.headLengthMm);
      this.handle.scale.set(v.headRadiusMm * 1.2, HANDLE_LENGTH, v.headRadiusMm * 1.2);
    }
    this.handle.quaternion.setFromUnitVectors(Y, h);
  }
}
