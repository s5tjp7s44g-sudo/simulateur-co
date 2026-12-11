import { Label } from '../labels';
import type { FlapLandmarks, Vec3 } from '../caseFormat';

/** What the flap landmarks need to know about the finished case. */
export interface FlapContext {
  dims: Vec3;
  origin: Vec3;
  spacing: number;
  labels: Uint8Array;
  density: Uint8Array;
  /** Mesial and distal extent of the 37 crown (x, mm). */
  mesialX37: number;
  distalX37: number;
  /** Cervical line of the 37 (y) and gingival margin above it (mm). */
  cejY37: number;
  marginAboveCejMm: number;
  /** Distal extent of the 38 crown (x). */
  distalX38: number;
  /** Alveolar crest (y) and depth of the represented vestibule below it (mm). */
  crestY: number;
  extentBelowCrestMm: number;
  hingeBandMm: number;
  obliqueLineBelowCrestMm: number;
  /** Wanted length of crest + release (mm). */
  distalIncisionMm: number;
}

const STEP = 0.25;
/** Largest sideways move of the ridge line between two samples (mm). */
const RIDGE_REACH_MM = 1;
/** Shortest release (mm): the crest line stops early rather than leave less. */
const MIN_RELEASE_MM = 4;

/**
 * Reference flap (Binya, question 15; Kumar 2014): polylines on the outer gingiva surface,
 * measured on the finished volume so that they are on the gingiva of whichever mandible model
 * built it.
 */
export function computeFlapLandmarks(c: FlapContext): FlapLandmarks {
  const [nx, ny, nz] = c.dims;
  const h = c.spacing;
  const idx = (x: number, y: number, z: number): number => {
    const i = Math.round((x - c.origin[0]) / h);
    const j = Math.round((y - c.origin[1]) / h);
    const k = Math.round((z - c.origin[2]) / h);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return -1;
    return i + nx * (j + ny * k);
  };
  const soft = (x: number, y: number, z: number): boolean => {
    const n = idx(x, y, z);
    return n >= 0 && c.labels[n] === Label.SoftTissue && (c.density[n] as number) > 127.5;
  };
  const zMax = c.origin[2] + (nz - 1) * h;
  const zMin = c.origin[2];
  const yMax = c.origin[1] + (ny - 1) * h;
  const yMin = c.origin[1];

  /** Outermost (most buccal) gingiva at (x, y). */
  const outerZ = (x: number, y: number): number => {
    for (let z = zMax; z >= zMin; z -= h / 2) if (soft(x, y, z)) return z;
    return NaN;
  };
  /** Highest gingiva at (x, z). */
  const topY = (x: number, z: number): number => {
    for (let y = yMax; y >= yMin; y -= h / 2) if (soft(x, y, z)) return y;
    return NaN;
  };

  const yMargin = c.cejY37 + c.marginAboveCejMm;
  const intrasulcular: Vec3[] = [];
  for (let x = c.mesialX37; x <= c.distalX37 + 1e-6; x += STEP) {
    intrasulcular.push([x, yMargin, outerZ(x, yMargin)]);
  }

  const length = (pts: Vec3[]): number =>
    pts
      .slice(1)
      .reduce(
        (s, p, i) =>
          s +
          Math.hypot(
            p[0] - (pts[i] as Vec3)[0],
            p[1] - (pts[i] as Vec3)[1],
            p[2] - (pts[i] as Vec3)[2],
          ),
        0,
      );

  // Ridge: at each x, the highest gingiva within RIDGE_REACH of the previous point (so that the
  // line starts where the intrasulcular line ends and stays one continuous line); on a flat
  // ridge the point nearest the previous one. It stops over the distal of the 38 crown, or
  // earlier when the release would be left with less than MIN_RELEASE_MM.
  const crest: Vec3[] = [];
  let prevZ = (intrasulcular[intrasulcular.length - 1] as Vec3)[2];
  for (let x = c.distalX37; x <= c.distalX38 + 1e-6; x += STEP) {
    let best = -Infinity;
    let bestZ = prevZ;
    for (let z = prevZ - RIDGE_REACH_MM; z <= prevZ + RIDGE_REACH_MM + 1e-6; z += h / 2) {
      const y = topY(x, z);
      if (Number.isNaN(y)) continue;
      if (
        y > best + 1e-6 ||
        (Math.abs(y - best) <= 1e-6 && Math.abs(z - prevZ) < Math.abs(bestZ - prevZ))
      ) {
        best = y;
        bestZ = z;
      }
    }
    const p: Vec3 = [x, best, bestZ];
    if (crest.length > 0 && length([...crest, p]) > c.distalIncisionMm - MIN_RELEASE_MM) break;
    crest.push(p);
    prevZ = bestZ;
  }
  const crestEnd = crest[crest.length - 1] as Vec3;

  // Release: straight (in plan) from the end of the crest to the external oblique line, lifted
  // onto the gingiva. The oblique line is the buccal bulge of the body, which
  // the gingiva follows: the outermost gingiva at the height of the line.
  const yOblique = crestEnd[1] - c.obliqueLineBelowCrestMm;
  const releaseTo = (x: number): Vec3[] => {
    const zEnd = outerZ(x, yOblique);
    const pts: Vec3[] = [crestEnd];
    const n = 8;
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const px = crestEnd[0] + (x - crestEnd[0]) * t;
      const pz = crestEnd[2] + (zEnd - crestEnd[2]) * t;
      pts.push([px, topY(px, pz), pz]);
    }
    return pts;
  };
  // Choose the end of the release so that crest + release is the middle of the published range.
  const wanted = c.distalIncisionMm - length(crest);
  let release = releaseTo(crestEnd[0]);
  let bestGap = Infinity;
  for (let x = crestEnd[0] - 8; x <= crestEnd[0] + 8; x += 0.1) {
    const r = releaseTo(x);
    if (r.some((p) => Number.isNaN(p[1]) || Number.isNaN(p[2]))) continue;
    const gap = Math.abs(length(r) - wanted);
    if (gap < bestGap) {
      bestGap = gap;
      release = r;
    }
  }

  return {
    intrasulcular,
    crest,
    release,
    mesialX: c.mesialX37,
    hingeY: c.crestY - c.extentBelowCrestMm + c.hingeBandMm,
  };
}
