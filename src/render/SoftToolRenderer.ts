import * as THREE from 'three';
import type { Vec3 } from '../anatomy/caseFormat';
import type { SoftToolDef } from '../tools/ToolState';

/** Drawn width of the scalpel blade n° 15 (mm, drawing only): its cut is workingWidthMm wide. */
const SCALPEL_BLADE_MM = 2.5;

/**
 * Visual soft-tissue instrument (M3), along the instrument axis like the elevators: the
 * scalpel's curved blade, the Molt's rounded end, the Minnesota retractor's flat blade. Each
 * on a shaft and a handle, see-through so the field stays visible; the working end is drawn
 * faintly through the tissues.
 */
export class SoftToolRenderer {
  readonly root = new THREE.Group();
  private readonly metal = new THREE.MeshStandardMaterial({
    color: 0xc9ced6,
    metalness: 0.85,
    roughness: 0.3,
    transparent: true,
    side: THREE.DoubleSide,
  });
  private readonly handleMetal = new THREE.MeshStandardMaterial({
    color: 0xb8c0c8,
    metalness: 0.6,
    roughness: 0.4,
    transparent: true,
    depthWrite: false,
  });
  /** Working end seen through the tissues: no depth test, faint. */
  private readonly ghost = new THREE.MeshBasicMaterial({
    color: 0xdde6f0,
    transparent: true,
    opacity: 0.3,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private key = '';

  constructor() {
    this.root.visible = false;
    this.root.renderOrder = 6;
  }

  /**
   * `axis` points from the handle towards the tip; the working end's width lies along
   * `widthDir` (made perpendicular to the axis).
   */
  update(
    tool: SoftToolDef | null,
    tip: Vec3 | null,
    axis: Vec3 | null,
    widthDir: Vec3 | null,
    active: boolean,
  ): void {
    if (!tool || !tip || !axis) {
      this.root.visible = false;
      return;
    }
    if (tool.id !== this.key) {
      this.key = tool.id;
      this.build(tool);
    }
    const retractor = tool.role === 'retraction';
    this.metal.opacity = active ? 1 : retractor ? 0.45 : 0.7;
    this.handleMetal.opacity = active ? 0.4 : 0.25;
    this.root.visible = true;
    this.root.position.set(tip[0], tip[1], tip[2]);
    // Local +Y from the tip towards the handle (-axis), local +X along the working end's width.
    const y = new THREE.Vector3(-axis[0], -axis[1], -axis[2]).normalize();
    const x = widthDir
      ? new THREE.Vector3(...widthDir)
      : new THREE.Vector3(1, 0, 0).cross(y).cross(y).negate();
    x.addScaledVector(y, -x.dot(y));
    if (x.lengthSq() < 1e-9) x.set(0, 0, 1).addScaledVector(y, -y.z);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    this.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  private build(tool: SoftToolDef): void {
    for (const c of [...this.root.children]) {
      (c as THREE.Mesh).geometry.dispose();
      this.root.remove(c);
    }
    const L = tool.bladeLengthMm;
    let end: THREE.BufferGeometry;
    if (tool.role === 'incision') {
      // Blade n° 15: a straight back, a curved belly ending in the point (at the origin).
      const w = SCALPEL_BLADE_MM;
      const s = new THREE.Shape();
      s.moveTo(0, 0);
      s.quadraticCurveTo(w, 0.6, w, L * 0.45);
      s.lineTo(w * 0.7, L);
      s.lineTo(-0.3, L);
      s.lineTo(-0.3, L * 0.3);
      s.lineTo(0, 0);
      end = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false });
      end.translate(0, 0, -0.15);
    } else if (tool.role === 'elevation') {
      // Molt: a rounded spoon at the end of a narrower neck.
      const w = tool.workingWidthMm;
      const s = new THREE.Shape();
      s.absarc(0, w / 2, w / 2, Math.PI, 2 * Math.PI, false);
      s.lineTo(w * 0.2, L);
      s.lineTo(-w * 0.2, L);
      s.lineTo(-w / 2, w / 2);
      end = new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: false });
      end.translate(0, 0, -0.4);
    } else {
      // Minnesota: a flat blade, its rounded edge holding the flap.
      const w = tool.workingWidthMm;
      const s = new THREE.Shape();
      s.moveTo(-w / 2, w * 0.15);
      s.quadraticCurveTo(0, -w * 0.1, w / 2, w * 0.15);
      s.lineTo(w / 2, L);
      s.lineTo(-w / 2, L);
      s.lineTo(-w / 2, w * 0.15);
      end = new THREE.ExtrudeGeometry(s, { depth: 1.2, bevelEnabled: false });
      end.translate(0, 0, -0.6);
    }
    const shaft = new THREE.CylinderGeometry(0.8, 0.8, tool.shaftLengthMm, 16);
    shaft.translate(0, L + tool.shaftLengthMm / 2, 0);
    const handle = new THREE.CylinderGeometry(1.8, 1.8, 30, 20);
    handle.translate(0, L + tool.shaftLengthMm + 15, 0);
    const ghost = new THREE.Mesh(end, this.ghost);
    ghost.renderOrder = 20;
    this.root.add(
      new THREE.Mesh(end, this.metal),
      ghost,
      new THREE.Mesh(shaft, this.handleMetal),
      new THREE.Mesh(handle, this.handleMetal),
    );
  }
}
