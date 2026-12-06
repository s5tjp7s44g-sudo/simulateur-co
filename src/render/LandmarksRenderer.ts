import * as THREE from 'three';
import type { CaseLandmarks, Vec3 } from '../anatomy/caseFormat';
import { LINGUAL_NERVE_COLOR } from './palette';

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

/** Teaching landmarks: lingual nerve, tooth axes, lingual crest, proposed section plane. */
export function buildLandmarks(l: CaseLandmarks): THREE.Group {
  const g = new THREE.Group();
  g.name = 'landmarks';
  const nerveCurve = new THREE.CatmullRomCurve3(l.lingualNerve.points.map(v3));
  const nerve = new THREE.Mesh(
    new THREE.TubeGeometry(nerveCurve, 64, l.lingualNerve.radiusMm, 12, false),
    new THREE.MeshStandardMaterial({
      color: LINGUAL_NERVE_COLOR,
      transparent: true,
      opacity: 0.7,
      depthTest: false,
      depthWrite: false,
    }),
  );
  nerve.name = 'lingual-nerve';
  nerve.renderOrder = 4;
  g.add(nerve);

  const axisMat = new THREE.LineBasicMaterial({ color: 0x40c0ff, depthTest: false });
  for (const a of [l.axis37, l.axis38]) {
    const p = v3(a.point);
    const d = v3(a.direction);
    const geom = new THREE.BufferGeometry().setFromPoints([
      p.clone().addScaledVector(d, -14),
      p.clone().addScaledVector(d, 12),
    ]);
    const line = new THREE.Line(geom, axisMat);
    line.renderOrder = 5;
    g.add(line);
  }
  const crest = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(l.lingualCrest.map(v3)),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }),
  );
  crest.renderOrder = 5;
  g.add(crest);

  // Proposed section plane (M2a, to be validated by Binya): through the cervical line of the 38,
  // perpendicular to its long axis (crown above, roots below).
  const plane = new THREE.Mesh(
    new THREE.CircleGeometry(6.5, 48),
    new THREE.MeshBasicMaterial({
      color: 0xd070ff,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  plane.name = 'section-plane';
  plane.position.copy(v3(l.axis38.point));
  plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v3(l.axis38.direction));
  plane.renderOrder = 5;
  g.add(plane);
  return g;
}
