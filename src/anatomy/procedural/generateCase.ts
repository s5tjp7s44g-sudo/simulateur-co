/**
 * Procedural fallback case (Spec §4.3): signed-distance functions -> voxel labels + density,
 * written in exactly the same format as the real-data pipeline. All parameters come from
 * content/case-procedural.json.
 */
import { Label } from '../labels';
import type { CaseInfo, Vec3, VolumeData } from '../caseFormat';
import {
  add,
  catmullRom,
  clamp,
  dot,
  normalize,
  scale,
  sdEllipsoid,
  sdTaperedPolyline,
  smoothMin,
  sub,
} from './sdf';

type Sourced<T> = { value: T; source: string };
type Section = Record<string, Sourced<unknown>>;
export interface ProceduralParams {
  id: string;
  label: string;
  volume: Section;
  mandible: Section;
  tooth37: Section;
  tooth38: Section;
  canal: Section;
  lingualNerve: Section;
  softTissue: Section;
}

function num(s: Section, key: string): number {
  const e = s[key];
  if (!e || typeof e.value !== 'number') throw new Error(`Paramètre manquant : ${key}`);
  return e.value;
}
function arr<T>(s: Section, key: string): T {
  const e = s[key];
  if (!e || !Array.isArray(e.value)) throw new Error(`Paramètre manquant : ${key}`);
  return e.value as T;
}

interface Box {
  min: Vec3;
  max: Vec3;
}
const inBox = (b: Box, x: number, y: number, z: number): boolean =>
  x >= b.min[0] &&
  y >= b.min[1] &&
  z >= b.min[2] &&
  x <= b.max[0] &&
  y <= b.max[1] &&
  z <= b.max[2];
function boxOf(points: Vec3[], margin: number): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k] as number, (p[k] as number) - margin);
      max[k] = Math.max(max[k] as number, (p[k] as number) + margin);
    }
  }
  return { min, max };
}

/** A tooth expressed in its own frame: m (mesio-distal, +distal), u (long axis, +occlusal), w (+buccal). */
interface ToothModel {
  /** Fill the neck between the root trunk and the crown's equator (see sdRoots). */
  cervicalCollar?: boolean;
  cej: Vec3;
  m: Vec3;
  u: Vec3;
  w: Vec3;
  crownRadii: Vec3;
  crownCenterU: number;
  roots: Vec3[][]; // root centre paths in local coords (m,u,w)
  rootR0: number;
  rootR1: number;
  rootFusion: number;
  /** Roots are wider bucco-lingually than mesio-distally. */
  rootBlScale: number;
  /** Depth of the occlusal fossa and grooves (procedural morphology). */
  occlusalRelief: number;
}

function toLocal(t: ToothModel, x: number, y: number, z: number): Vec3 {
  const d: Vec3 = [x - t.cej[0], y - t.cej[1], z - t.cej[2]];
  return [dot(d, t.m), dot(d, t.u), dot(d, t.w)];
}
function toWorld(t: ToothModel, l: Vec3): Vec3 {
  return add(t.cej, add(scale(t.m, l[0]), add(scale(t.u, l[1]), scale(t.w, l[2]))));
}
function sdCrown(t: ToothModel, l: Vec3): number {
  const [rx, ry, rz] = t.crownRadii;
  const d = sdEllipsoid(l[0], l[1] - t.crownCenterU, l[2], rx, ry, rz);
  // Occlusal relief: central fossa + mesio-distal and bucco-lingual grooves -> four cusps.
  const top = clamp((l[1] - t.crownCenterU) / ry, 0, 1);
  if (top <= 0 || t.occlusalRelief <= 0) return d;
  const fossa = Math.exp(-((l[0] / (0.45 * rx)) ** 2 + (l[2] / (0.45 * rz)) ** 2));
  const grooves = Math.max(Math.exp(-((l[2] / 0.9) ** 2)), Math.exp(-((l[0] / 0.9) ** 2)));
  return d + t.occlusalRelief * top * top * Math.max(fossa, 0.6 * grooves);
}
function sdRoots(t: ToothModel, l: Vec3): number {
  const d = sdRootsRaw(t, l);
  if (!t.cervicalCollar || l[1] <= 0) return d;
  // Root trunk carried up to the height of contour of the crown: the ellipsoid crown narrows
  // below its equator, and the tooth would otherwise be narrower at its neck than its roots
  // (an undercut that no real tooth has, which held the roots in the bone at extraction).
  return Math.min(d, Math.max(sdRootsRaw(t, [l[0], 0, l[2]]), l[1] - t.crownCenterU));
}
function sdRootsRaw(t: ToothModel, l: Vec3): number {
  let d = Infinity;
  const q: Vec3 = [l[0], l[1], l[2] / t.rootBlScale];
  for (const path of t.roots) {
    const r = sdTaperedPolyline(q, path, t.rootR0, t.rootR1);
    d = d === Infinity ? r : smoothMin(d, r, t.rootFusion);
  }
  return d;
}
function sdTooth(t: ToothModel, l: Vec3): number {
  return smoothMin(sdCrown(t, l), sdRoots(t, l), 1.0);
}
function rootPath(x0: number, length_: number, curvature: number): Vec3[] {
  const pts: Vec3[] = [];
  const n = 6;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([x0 + curvature * t * t, 0.5 - (length_ + 0.5) * t, 0]);
  }
  return pts;
}
/** Apex tip in world coordinates (end of path + apical radius along the path). */
function apexOf(t: ToothModel, path: Vec3[]): Vec3 {
  const a = path[path.length - 2] as Vec3;
  const b = path[path.length - 1] as Vec3;
  const dir = normalize(sub(b, a));
  return toWorld(t, add(b, scale(dir, t.rootR1)));
}
function toothBox(t: ToothModel, margin: number): Box {
  const pts: Vec3[] = [];
  const [rx, ry, rz] = t.crownRadii;
  for (const sm of [-1, 1])
    for (const sw of [-1, 1]) {
      pts.push(toWorld(t, [sm * rx, t.crownCenterU + ry, sw * rz]));
      pts.push(toWorld(t, [sm * rx, t.crownCenterU - ry, sw * rz]));
    }
  for (const p of t.roots) for (const q of p) pts.push(toWorld(t, q));
  return boxOf(pts, margin + t.rootR0);
}

export interface GeneratedCase {
  info: CaseInfo;
  volume: VolumeData;
}

export function generateProceduralCase(
  params: ProceduralParams,
  opts: { spacingMm?: number } = {},
): GeneratedCase {
  const P = params;
  const size = arr<Vec3>(P.volume, 'sizeMm');
  const h = opts.spacingMm ?? num(P.volume, 'spacingMm');
  const dims: Vec3 = [Math.round(size[0] / h), Math.round(size[1] / h), Math.round(size[2] / h)];
  const origin: Vec3 = [0, 0, 0];

  // ---- Mandible ---------------------------------------------------------------------------
  const M = P.mandible;
  const inf = num(M, 'inferiorBorderY');
  const crest = num(M, 'crestY');
  const cz = num(M, 'centerZ');
  const hwBase = num(M, 'bodyHalfWidthBaseMm');
  const hwLingualBase = num(M, 'bodyLingualHalfWidthBaseMm');
  const hwCrest = num(M, 'bodyHalfWidthCrestMm');
  const ramusX = num(M, 'ramusAnteriorBorderXAtCrest');
  const ramusSlope = num(M, 'ramusAnteriorBorderSlope');
  const ramusHw = num(M, 'ramusHalfWidthMm');
  const ramusCz = num(M, 'ramusCenterZ');
  const tBuccal = num(M, 'buccalCorticalThicknessMm');
  const tLingual = num(M, 'lingualCorticalThicknessMm');
  const tBasal = num(M, 'basalCorticalThicknessMm');
  const flareX0 = num(M, 'buccalFlareStartXMm');
  const flareX1 = num(M, 'buccalFlareEndXMm');
  /** Buccal widening behind the 37 (Binya, 10/12/2026), solved once the 38 is placed. */
  let flareMm = 0;
  const flare = (x: number): number => {
    const t = clamp((x - flareX0) / (flareX1 - flareX0), 0, 1);
    return flareMm * t * t * (3 - 2 * t);
  };

  const sdBody = (x: number, y: number, z: number): number => {
    const t = clamp((y - inf) / (crest - inf), 0, 1);
    // Lingual side narrower at the base (submandibular fossa); the buccal side widens behind
    // the 37, the lingual side does not move.
    const buccal = z >= cz;
    const hw = (buccal ? hwBase : hwLingualBase) * (1 - t) + hwCrest * t + (buccal ? flare(x) : 0);
    const r = 3;
    const qz = Math.abs(z - cz) - hw + r;
    const qy = Math.max(inf - y, y - crest) + r;
    return Math.hypot(Math.max(qz, 0), Math.max(qy, 0)) + Math.min(Math.max(qz, qy), 0) - r;
  };
  const sdRamus = (x: number, y: number, z: number): number => {
    const qx = ramusX + ramusSlope * (y - crest) - x;
    const qy = inf - y;
    // Only the buccal face follows the flare: the lingual face stays where it was.
    const f = flare(x);
    const qz = Math.abs(z - ramusCz - f / 2) - ramusHw - f / 2;
    return (
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
      Math.min(Math.max(qx, qy, qz), 0)
    );
  };
  const sdBone = (x: number, y: number, z: number): number =>
    smoothMin(sdBody(x, y, z), sdRamus(x, y, z), 3);
  /** Bone of the case: the mandible, plus the bone over the crown once the 38 is placed. */
  let caseBone = sdBone;
  /** z of the lingual bone surface at (x, y), marching from the lingual side. */
  const lingualSurfaceZ = (x: number, y: number): number => {
    let z = 0;
    while (z < cz && caseBone(x, y, z) > 0) z += 0.02;
    return z;
  };
  const buccalSurfaceZ = (x: number, y: number): number => {
    let z = size[2];
    while (z > cz && caseBone(x, y, z) > 0) z -= 0.02;
    return z;
  };

  // ---- 37 -----------------------------------------------------------------------------------
  const T7 = P.tooth37;
  const t37: ToothModel = {
    cej: [num(T7, 'centerX'), num(T7, 'cejY'), cz],
    m: [1, 0, 0],
    u: [0, 1, 0],
    w: [0, 0, 1],
    crownRadii: arr<Vec3>(T7, 'crownRadiiMm'),
    crownCenterU: num(T7, 'crownCenterAboveCejMm'),
    roots: [-1, 1].map((s) => rootPath(s * num(T7, 'rootSpacingMm'), num(T7, 'rootLengthMm'), 0.8)),
    rootR0: num(T7, 'rootRadiusCervicalMm'),
    rootR1: num(T7, 'rootRadiusApicalMm'),
    rootFusion: 0.5,
    rootBlScale: num(T7, 'rootBuccoLingualScale'),
    occlusalRelief: num(T7, 'occlusalReliefMm'),
  };

  // ---- 38: orientation, then position from the contact with the 37 --------------------------
  const T8 = P.tooth38;
  const ang = (num(T8, 'angulationDeg') * Math.PI) / 180;
  // Mesio-angulated: the occlusal axis tips towards mesial (-X).
  const u38: Vec3 = [-Math.sin(ang), Math.cos(ang), 0];
  const m38: Vec3 = [Math.cos(ang), Math.sin(ang), 0];
  const t38: ToothModel = {
    cervicalCollar: true,
    cej: [0, 0, 0],
    m: m38,
    u: u38,
    w: [0, 0, 1],
    crownRadii: arr<Vec3>(T8, 'crownRadiiMm'),
    crownCenterU: num(T8, 'crownCenterAboveCejMm'),
    roots: [-1, 1].map((s) =>
      rootPath(
        s * num(T8, 'rootSpacingMm'),
        num(T8, 'rootLengthMm'),
        num(T8, 'rootDistalCurvatureMm'),
      ),
    ),
    rootR0: num(T8, 'rootRadiusCervicalMm'),
    rootR1: num(T8, 'rootRadiusApicalMm'),
    rootFusion: num(T8, 'rootFusionMm'),
    rootBlScale: num(T8, 'rootBuccoLingualScale'),
    occlusalRelief: num(T8, 'occlusalReliefMm'),
  };
  // Most mesial point of the crown (support in -X), relative to the CEJ centre.
  const crownSupport = (dir: Vec3): Vec3 => {
    const [rx, ry, rz] = t38.crownRadii;
    const dl: Vec3 = [dot(dir, t38.m), dot(dir, t38.u), dot(dir, t38.w)];
    const rd = Math.hypot(rx * dl[0], ry * dl[1], rz * dl[2]);
    const l: Vec3 = [
      (rx * rx * dl[0]) / rd,
      t38.crownCenterU + (ry * ry * dl[1]) / rd,
      (rz * rz * dl[2]) / rd,
    ];
    return toWorld(t38, l); // cej is still the origin here
  };
  // Height: Pell & Gregory depth of the highest point between the occlusal plane (0) and the
  // cervical line (1) of the 37. Mesio-distal position: slide towards the 37 until the crown is
  // `contactGapMm` away from it.
  const occlusalY = t37.cej[1] + t37.crownCenterU + t37.crownRadii[1];
  const depth = num(T8, 'pellGregoryDepthFraction');
  const targetTop = occlusalY - depth * (occlusalY - t37.cej[1]);
  const cejY = targetTop - crownSupport([0, 1, 0])[1];
  const cejZ = cz + num(T8, 'buccoLingualOffsetMm');
  const crownSamples: Vec3[] = [];
  {
    const [rx, ry, rz] = t38.crownRadii;
    for (let a = 0; a < 48; a++)
      for (let b = 1; b < 24; b++) {
        const th = (b / 24) * Math.PI;
        const ph = (a / 48) * 2 * Math.PI;
        crownSamples.push([
          rx * Math.sin(th) * Math.cos(ph),
          t38.crownCenterU + ry * Math.cos(th),
          rz * Math.sin(th) * Math.sin(ph),
        ]);
      }
  }
  const gapAt = (x: number): { d: number; p: Vec3 } => {
    t38.cej = [x, cejY, cejZ];
    let best = { d: Infinity, p: [0, 0, 0] as Vec3 };
    for (const sLocal of crownSamples) {
      const w = toWorld(t38, sLocal);
      const d = sdTooth(t37, toLocal(t37, w[0], w[1], w[2]));
      if (d < best.d) best = { d, p: w };
    }
    return best;
  };
  const gapTarget = num(T8, 'contactGapMm');
  let lo = t37.cej[0];
  let hi = t37.cej[0] + 30;
  for (let it = 0; it < 40; it++) {
    const mid = 0.5 * (lo + hi);
    if (gapAt(mid).d < gapTarget) lo = mid;
    else hi = mid;
  }
  const contact = gapAt(hi);
  const contactX = contact.p[0];
  const contactY = contact.p[1];

  const enamelT = num(T8, 'enamelThicknessMm');
  const pulpR = arr<Vec3>(T8, 'pulpChamberRadiiMm');
  const pulpU = num(T8, 'pulpChamberAboveCejMm');
  const canalR38 = num(T8, 'rootCanalRadiusMm');
  const follicleT = num(T8, 'follicleSpaceMm');
  const crownCover = num(T8, 'crownBoneCoverMm');
  const pdlT = num(T8, 'pdlThicknessMm');
  // Virtual space for the elevator (Binya, 9/12/2026, question 69): the ligament around the
  // cervical part of the roots is as thick as the blade, drawn with the bone (not seen). Not
  // between the roots: the septum stays, to be milled (question 66).
  const spaceT = num(T8, 'elevatorSpaceMm');
  const spaceDepth = num(T8, 'elevatorSpaceDepthMm');
  const rootSpacing38 = num(T8, 'rootSpacingMm');
  const rootR038 = num(T8, 'rootRadiusCervicalMm');
  const inSpace = (l: Vec3): boolean =>
    l[1] >= -spaceDepth && (Math.abs(l[0]) >= rootSpacing38 || Math.abs(l[2]) >= rootR038);
  // The space opens up to the height of contour of the crown (the root trunk carried up), so
  // that the blade reaches it from above once the crown is out.
  const isLigament = (l: Vec3, dRoots: number): boolean =>
    inSpace(l) ? dRoots <= spaceT && l[1] <= t38.crownCenterU : dRoots <= pdlT && l[1] <= 0.5;
  const ST = P.softTissue;
  const softT = num(ST, 'thicknessMm');
  const softBottom = crest - num(ST, 'extentBelowCrestMm');
  const softTopAt37 = t37.cej[1] + num(ST, 'marginAboveCej37Mm');
  const apices38 = t38.roots.map((p) => apexOf(t38, p));

  // Buccal flare (Binya, 10/12/2026): widen the buccal side behind the 37 until the bone over
  // the 38, at the height of its junction, is the literature thickness (Zambrano-De la Peña 2020).
  /** Thinnest horizontal bone over the buccal face of the 38 at the height of its junction. */
  const buccalPlateAtCej = (bone: (x: number, y: number, z: number) => number): number => {
    const y = t38.cej[1];
    let thinnest = Infinity;
    for (let x = t38.cej[0] - 8; x <= t38.cej[0] + 8; x += 0.25) {
      let zt = cz + 12;
      while (zt > cz - 12 && sdTooth(t38, toLocal(t38, x, y, zt)) > 0) zt -= 0.02;
      if (zt <= cz - 12) continue;
      let zb = size[2];
      while (zb > zt && bone(x, y, zb) > 0) zb -= 0.02;
      thinnest = Math.min(thinnest, zb - zt);
    }
    return thinnest;
  };
  const plateTarget = num(M, 'buccalPlateOver38CejMm');
  for (let it = 0; it < 6; it++) {
    const miss = plateTarget - buccalPlateAtCej(sdBone);
    if (Math.abs(miss) < 0.02) break;
    flareMm = Math.max(0, flareMm + miss);
  }

  // Bone around the crown below the crest (Binya, 6/12/2026): at least `crownCover` mm of bone
  // over the crown, lingual side included, where the mandible contour alone would leave it bare.
  const boxCover = toothBox(t38, crownCover + 1);
  caseBone = (x: number, y: number, z: number): number => {
    const d = sdBone(x, y, z);
    if (crownCover <= 0 || !inBox(boxCover, x, y, z)) return d;
    const shell = Math.max(sdCrown(t38, toLocal(t38, x, y, z)) - crownCover, y - crest);
    return Math.min(d, shell);
  };

  // ---- Mandibular canal: shape from params, height adjusted to the apex distance -------------
  const C = P.canal;
  const canalR = num(C, 'radiusMm');
  const targetGap = num(C, 'apexToCanalRoofMm');
  const shape = arr<Vec3[]>(C, 'centerlineShape');
  const toLingualCortex = num(C, 'lingualCortexToCanalMm');
  let dy = 0;
  let dz = 0;
  let canalLine: Vec3[] = [];
  const apexGap = (line: Vec3[]): number =>
    Math.min(...apices38.map((a) => sdTaperedPolyline(a, line, canalR, canalR)));
  /** Canal point under the deepest apex, and the lingual cortex -> canal distance there. */
  const deepestApex = apices38.reduce((a, b) => (b[1] < a[1] ? b : a));
  const lingualGap = (line: Vec3[]): number => {
    const q = line.reduce((a, b) =>
      Math.abs(b[0] - deepestApex[0]) < Math.abs(a[0] - deepestApex[0]) ? b : a,
    );
    return q[2] - canalR - lingualSurfaceZ(q[0], q[1]);
  };
  const buccalGap = (line: Vec3[]): number => {
    const q = line.reduce((a, b) =>
      Math.abs(b[0] - deepestApex[0]) < Math.abs(a[0] - deepestApex[0]) ? b : a,
    );
    return buccalSurfaceZ(q[0], q[1]) - (q[2] + canalR);
  };
  for (let it = 0; it < 40; it++) {
    canalLine = catmullRom(
      shape.map((p) => [p[0], p[1] + dy, p[2] + dz] as Vec3),
      12,
    );
    const g = apexGap(canalLine);
    const l = lingualGap(canalLine);
    if (Math.abs(g - targetGap) < 1e-3 && Math.abs(l - toLingualCortex) < 0.03) break;
    dy += g - targetGap;
    dz -= l - toLingualCortex;
  }

  // ---- Bounding boxes for fast evaluation --------------------------------------------------
  const box37 = toothBox(t37, 1);
  const box38 = toothBox(t38, follicleT + 1);
  const boxCanal = boxOf(canalLine, canalR + 1);

  // ---- Voxelisation ------------------------------------------------------------------------
  const [nx, ny, nz] = dims;
  const n = nx * ny * nz;
  const labels = new Uint8Array(n);
  const density = new Uint8Array(n);
  const half = 0.5 * h;

  for (let k = 0; k < nz; k++) {
    const z = origin[2] + k * h;
    for (let j = 0; j < ny; j++) {
      const y = origin[1] + j * h;
      for (let i = 0; i < nx; i++) {
        const x = origin[0] + i * h;
        const dBone = caseBone(x, y, z);
        let d37 = Infinity;
        if (inBox(box37, x, y, z)) d37 = sdTooth(t37, toLocal(t37, x, y, z));
        let d38 = Infinity;
        let dCrown = Infinity;
        let dRoots = Infinity;
        let l38: Vec3 = [0, 0, 0];
        if (inBox(box38, x, y, z)) {
          l38 = toLocal(t38, x, y, z);
          dCrown = sdCrown(t38, l38);
          dRoots = sdRoots(t38, l38);
          d38 = smoothMin(dCrown, dRoots, 1.0);
        }
        const dFollicle = l38[1] > 0 ? dCrown - follicleT : Infinity;
        // Gingiva / mucosa: a layer over the bone and the follicle, stopping at the 37 margin.
        let dSoft = Infinity;
        if (y > softBottom && !(d37 < softT + 1 && y > softTopAt37)) {
          dSoft = Math.min(dBone, dFollicle) - softT;
        }
        const dUnion = Math.min(dBone, d37, d38, dFollicle, dSoft);
        const dens = Math.round(clamp(0.5 - dUnion / h, 0, 1) * 255);
        const idx = i + nx * (j + ny * k);
        density[idx] = dens;
        if (dens === 0) continue;

        let label: number;
        if (d37 <= 0 || (dUnion > 0 && d37 === dUnion)) {
          label = Label.Tooth37;
        } else if (d38 <= 0 || (dUnion > 0 && d38 === dUnion)) {
          // Enamel shell on the crown, pulp chamber + root canals inside.
          const dPulp = Math.min(
            sdEllipsoid(l38[0], l38[1] - pulpU, l38[2], pulpR[0], pulpR[1], pulpR[2]),
            ...t38.roots.map((p) =>
              sdTaperedPolyline(l38, p.slice(0, -1), canalR38, canalR38 * 0.6),
            ),
          );
          if (dPulp <= 0) label = Label.Pulp38;
          else if (l38[1] > 0.3 && dCrown > -enamelT && dCrown <= half) label = Label.Enamel38;
          else label = Label.Dentin38;
        } else if (
          inBox(boxCanal, x, y, z) &&
          sdTaperedPolyline([x, y, z], canalLine, canalR, canalR) <= 0
        ) {
          label = Label.Canal;
        } else if (dFollicle <= 0 || (dUnion > 0 && dFollicle === dUnion)) {
          label = Label.Follicle;
        } else if (dRoots > 0 && isLigament(l38, dRoots) && dBone <= 0) {
          label = Label.Pdl38;
        } else if (dBone <= 0 || (dUnion > 0 && dBone === dUnion)) {
          // Cortical layer: lingual / buccal / basal thickness.
          const t = y < inf + 4 ? tBasal : z < cz ? tLingual : tBuccal;
          label = -dBone < t ? Label.Cortical : Label.Cancellous;
        } else {
          label = Label.SoftTissue;
        }
        labels[idx] = label;
      }
    }
  }

  // ---- Landmarks ---------------------------------------------------------------------------
  const LN = P.lingualNerve;
  const below = num(LN, 'belowLingualCrestMm');
  const fromCortex = num(LN, 'fromLingualCortexMm');
  const [x0, x1] = arr<[number, number]>(LN, 'xRangeMm');
  const rise = num(LN, 'posteriorRiseSlope');
  const descent = num(LN, 'anteriorDescentSlope');
  const medial = num(LN, 'anteriorMedialSlope');
  const nervePts: Vec3[] = [];
  const crestPts: Vec3[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += 2) {
    // Procedural choice: the nerve rises gently towards the ramus behind the 38 (à valider).
    // Behind the 38 the nerve rises towards the infratemporal region (medial to the ramus);
    // in front of it, it descends to the floor of the mouth and moves medially, away from the
    // lingual plate, towards the tongue. Slopes from content (à valider).
    const behind = Math.max(0, x - ramusX);
    const ahead = Math.max(0, contactX - x);
    const yN = crest - below + behind * rise - ahead * descent;
    nervePts.push([x, yN, lingualSurfaceZ(x, yN) - fromCortex - ahead * medial]);
    crestPts.push([x, crest, lingualSurfaceZ(x, crest - 0.5)]);
  }

  const highest38 = crownSupport([0, 1, 0])[1];
  const crownCentre38 = toWorld(t38, [0, t38.crownCenterU, 0]);
  // Bone thickness between the root surface and the outer bone surface at mid-root, measured
  // like Parhiz 2019 (tooth surface -> external bone border, horizontal line).
  let lingualPlate = Infinity;
  let buccalPlate = Infinity;
  for (const path of t38.roots) {
    const mid = toWorld(t38, path[Math.floor(path.length / 2)] as Vec3);
    let zl = mid[2];
    while (sdRoots(t38, toLocal(t38, mid[0], mid[1], zl)) < 0) zl -= 0.01;
    lingualPlate = Math.min(lingualPlate, zl - lingualSurfaceZ(mid[0], mid[1]));
    let zb = mid[2];
    while (sdRoots(t38, toLocal(t38, mid[0], mid[1], zb)) < 0) zb += 0.01;
    buccalPlate = Math.min(buccalPlate, buccalSurfaceZ(mid[0], mid[1]) - zb);
  }
  // Pell & Gregory class: space between the distal of the 37 and the ramus at the occlusal plane.
  let distal37 = t37.cej[0];
  for (let yy = t37.cej[1]; yy < occlusalY; yy += 0.1) {
    let x = t37.cej[0];
    while (sdTooth(t37, toLocal(t37, x, yy, cz)) < 0) x += 0.01;
    distal37 = Math.max(distal37, x);
  }
  let ramusFront = distal37;
  while (sdBone(ramusFront, occlusalY, ramusCz) > 0 && ramusFront < size[0]) ramusFront += 0.02;

  // Plane between the two roots (Binya, question 50: the roots are separated from each other
  // after the crown): through the middle of the furcation, along the shared distal curve.
  const rootL = num(T8, 'rootLengthMm');
  const curve = num(T8, 'rootDistalCurvatureMm');
  const splitPoint = toWorld(t38, [curve * 0.25, 0.5 - (rootL + 0.5) * 0.5, 0]);
  const splitNormal = normalize(add(scale(t38.m, rootL + 0.5), scale(t38.u, curve)));

  const info: CaseInfo = {
    formatVersion: 1,
    id: P.id,
    label: P.label,
    dims,
    spacingMm: h,
    originMm: origin,
    frame: '+X distal, +Y occlusal, +Z vestibulaire (mandibule gauche) ; unités mm',
    landmarks: {
      occlusalPlane: { point: [t37.cej[0], occlusalY, cz], normal: [0, 1, 0] },
      axis37: { point: t37.cej, direction: t37.u },
      axis38: { point: t38.cej, direction: t38.u },
      rootSectionPlane: {
        point: splitPoint,
        normal: splitNormal,
        sizeMm: [rootL + 1, 2 * t38.rootR0 * t38.rootBlScale + 1],
      },
      apices38,
      canalCenterline: canalLine,
      canalRadiusMm: canalR,
      lingualNerve: { points: nervePts, radiusMm: num(LN, 'radiusMm') },
      lingualCrest: crestPts,
      focus: crownCentre38,
    },
    measurements: {
      angulation38to37Deg: (Math.acos(clamp(dot(t37.u, t38.u), -1, 1)) * 180) / Math.PI,
      apexToCanalRoofMm: apexGap(canalLine),
      occlusalPlaneY: occlusalY,
      cervicalLine37Y: t37.cej[1],
      highestPoint38Y: highest38,
      lingualPlateMidRootMm: lingualPlate,
      buccalPlateMidRootMm: buccalPlate,
      buccalPlateCejMm: buccalPlateAtCej(caseBone),
      buccalFlareMm: flareMm,
      lingualCortexToCanalMm: lingualGap(canalLine),
      buccalCortexToCanalMm: buccalGap(canalLine),
      ramusSpaceAtOcclusalPlaneMm: ramusFront - distal37,
      crownWidth38Mm: 2 * (t38.crownRadii[0] as number),
      contactHeightVsCej37Mm: contactY - t37.cej[1],
      contactX: contactX,
      contactY: contactY,
    },
    attribution: 'Cas procédural généré par le simulateur (pas de données de patient).',
    licence: 'Généré par le code du projet ; aucune donnée tierce.',
  };
  return { info, volume: { dims, spacingMm: h, originMm: origin, labels, density } };
}
