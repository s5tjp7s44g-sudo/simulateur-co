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
  /** Gingiva thickness (mm). */
  softThicknessMm: number;
  /** Alveolar crest (y) and depth of the represented vestibule below it (mm). */
  crestY: number;
  extentBelowCrestMm: number;
  hingeBandMm: number;
  /** Half-width (bucco-lingual) of the 38 crown: the crest stays within it of the centre. */
  crownHalfWidth38: number;
  /** Bucco-lingual centre of the 38 crown (z of its axis, mm). */
  axis38Z: number;
  /** Most buccal bone point at (x, y). */
  buccalBoneZ: (x: number, y: number) => number;
  /**
   * Wanted length of crest + release (mm): the release makes up the rest when the crest is short.
   * Not a clamp: the crest goes to the 38's distal (controller ruling, 11/12/2026).
   */
  distalIncisionMm: number;
}

const STEP = 0.25;
/** Distance over which the crest joins the centre of the 38 crown (mm). */
const BLEND_MM = 2;
/** Spacing of the points of the polylines (mm). */
/** How far above the previous point the surface may be taken (mm). */
const CLIMB_REACH_MM = 1.5;
const RESAMPLE_MM = 0.5;
/** Passes of the moving average on heights (kept low: the line must stay on the surface). */
const SMOOTH_PASSES = 2;
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Shortest release (mm). */
const MIN_RELEASE_MM = 4;
/**
 * The crest stops where the bone under the gingiva climbs faster than this (dy/dx): the anterior
 * border of the ramus. The gingiva may rise sooner (operculum over the 38's crown): not a stop.
 */
const CLIMB_SLOPE = 1;
/** Length in x over which the bone climb is measured (mm). */
const CLIMB_BASE_MM = 1;
/** Sideways drift of the release towards the oblique ridge (mm of z per mm of x). */
const RELEASE_DRIFT = 1;

/**
 * Reference flap (Binya, question 15; Kumar 2014): polylines on the outer gingiva surface,
 * measured on the finished volume so that they are on the gingiva of whichever mandible model
 * built it.
 */
export function computeFlapLandmarks(c: FlapContext): FlapLandmarks {
  const [nx, ny, nz] = c.dims;
  const h = c.spacing;
  const softSolid = (n: number): boolean =>
    c.labels[n] === Label.SoftTissue && (c.density[n] as number) > 127.5;
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  const ii = (x: number): number => Math.round((x - c.origin[0]) / h);
  const jj = (y: number): number => Math.round((y - c.origin[1]) / h);
  const kk = (z: number): number => Math.round((z - c.origin[2]) / h);

  /**
   * Outermost gingiva along z at (x, y), from voxel k0 upwards; the iso-surface (density 127.5)
   * is interpolated between voxel centres.
   */
  const outerZFrom = (x: number, y: number, z0: number): number => {
    const i = ii(x);
    const j = jj(y);
    if (i < 0 || j < 0 || i >= nx || j >= ny) return NaN;
    let k = Math.max(0, kk(z0));
    while (k < nz && !softSolid(at(i, j, k))) k++;
    if (k >= nz) return NaN;
    while (k + 1 < nz && softSolid(at(i, j, k + 1))) k++;
    const d0 = c.density[at(i, j, k)] as number;
    const d1 = k + 1 < nz ? (c.density[at(i, j, k + 1)] as number) : 0;
    const t = d0 > d1 ? Math.min(1, Math.max(0, (d0 - 127.5) / (d0 - d1))) : 0.5;
    return c.origin[2] + (k + t) * h;
  };
  // Outermost gingiva at (x, y), looking from the buccal edge.
  const outerZBuccal = (x: number, y: number): number => {
    const i = ii(x);
    const j = jj(y);
    if (i < 0 || j < 0 || i >= nx || j >= ny) return NaN;
    for (let k = nz - 1; k >= 0; k--)
      if (softSolid(at(i, j, k))) return outerZFrom(x, y, c.origin[2] + k * h);
    return NaN;
  };

  /** Sub-voxel height of the top of the gingiva in one voxel column. */
  const columnTop = (i: number, k: number, hint: number): number => {
    if (i < 0 || k < 0 || i >= nx || k >= nz) return NaN;
    for (let j = ny - 1; j >= 0; j--) {
      if (!softSolid(at(i, j, k))) continue;
      // A gingiva layer far above the line (overhang of the ramus) is not the surface it is on.
      if (c.origin[1] + j * h > hint + CLIMB_REACH_MM) continue;
      const d0 = c.density[at(i, j, k)] as number;
      let d1 = 0;
      if (j + 1 < ny) {
        const n = at(i, j + 1, k);
        if (c.labels[n] === Label.Air || c.labels[n] === Label.SoftTissue)
          d1 = c.density[n] as number;
      }
      const t = d0 > d1 ? Math.min(1, Math.max(0, (d0 - 127.5) / (d0 - d1))) : 0.5;
      return c.origin[1] + (j + t) * h;
    }
    return NaN;
  };
  /** Gingiva height at (x, z): bilinear between the four nearest columns. */
  const surfaceY = (x: number, z: number, hint: number): number => {
    const fi = (x - c.origin[0]) / h;
    const fk = (z - c.origin[2]) / h;
    const i0 = Math.floor(fi);
    const k0 = Math.floor(fk);
    let sum = 0;
    let wsum = 0;
    for (const [di, dk] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ] as const) {
      const y = columnTop(i0 + di, k0 + dk, hint);
      if (Number.isNaN(y)) continue;
      const w = (di ? fi - i0 : 1 - (fi - i0)) * (dk ? fk - k0 : 1 - (fk - k0));
      sum += w * y;
      wsum += w;
    }
    return wsum > 0 ? sum / wsum : NaN;
  };

  /**
   * Gingiva at (x, z); where the crown comes through (no gingiva in that column), the nearest
   * gingiva sideways within the crown's half-width, so the line stays on the gingiva. At equal
   * distance the side of `prefer` (the previous point) wins: the line does not jump across the
   * crown.
   */
  const surfaceNear = (x: number, z: number, hint: number, prefer = z): [number, number] => {
    const first = prefer < z ? -1 : 1;
    for (let d = 0; d <= c.crownHalfWidth38 + 1e-6; d += h / 2)
      for (const sgn of d === 0 ? [0] : [first, -first]) {
        const y = surfaceY(x, z + sgn * d, hint);
        if (!Number.isNaN(y)) return [y, z + sgn * d];
      }
    return [NaN, z];
  };

  /** Moving average of y along a polyline (ends kept), `passes` times. */
  const smoothY = (pts: Vec3[], passes: number): void => {
    for (let r = 0; r < passes; r++) {
      const ys = pts.map((p) => p[1]);
      for (let i = 1; i < pts.length - 1; i++)
        (pts[i] as Vec3)[1] =
          ((ys[i - 1] as number) + (ys[i] as number) + (ys[i + 1] as number)) / 3;
    }
  };
  const length = (pts: Vec3[]): number =>
    pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i] as Vec3), 0);

  /** Points every RESAMPLE_MM of arclength along `pts`, over at most `maxLen`; ends included. */
  const resample = (pts: Vec3[], maxLen: number): Vec3[] => {
    const total = Math.min(length(pts), maxLen);
    const at = (d: number): Vec3 => {
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1] as Vec3;
        const b = pts[i] as Vec3;
        const seg = dist(a, b);
        if (acc + seg >= d - 1e-9 || i === pts.length - 1) {
          const t = seg > 0 ? Math.min(1, (d - acc) / seg) : 0;
          return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        }
        acc += seg;
      }
      return pts[pts.length - 1] as Vec3;
    };
    const out: Vec3[] = [pts[0] as Vec3];
    for (let d = RESAMPLE_MM; d < total - 1e-6; d += RESAMPLE_MM) out.push(at(d));
    out.push(at(total));
    return out;
  };

  const yMargin = c.cejY37 + c.marginAboveCejMm;
  const intrasulcular: Vec3[] = [];
  for (let x = c.mesialX37; x <= c.distalX37 + 1e-6; x += STEP) {
    intrasulcular.push([x, yMargin, outerZBuccal(x, yMargin)]);
  }

  // Crest: from the end of the intrasulcular line, z blended to the centre of the 38 crown over
  // BLEND_MM, then distally at that z on the gingiva surface (never more than the blend's rate
  // sideways per step). It stops at the distal of the 38 crown, at the anterior border of the
  // ramus (bone under the gingiva climbing faster than CLIMB_SLOPE), whichever comes first: the
  // flap must uncover the 38, so its length is not clamped (controller ruling, 11/12/2026).
  // Release: on from there, distally up the anterior border of the ramus, drifting buccally
  // towards the external oblique ridge (most buccal bone point of the face, lifted onto the
  // gingiva), MIN_RELEASE_MM long at least, or up to distalIncisionMm with the crest.
  const fail = (why: string): never => {
    throw new Error(`Lambeau de référence introuvable : ${why}`);
  };
  const zStart = (intrasulcular[intrasulcular.length - 1] as Vec3)[2];
  if (Number.isNaN(zStart)) fail('gencive vestibulaire de la 37 absente');
  const line: Vec3[] = [];
  let zPrev = zStart;
  for (let x = c.distalX37; x <= c.origin[0] + (nx - 1) * h - 1; x += STEP) {
    const inCrest = x <= c.distalX38 + 1e-6;
    let z: number;
    if (x - c.distalX37 < BLEND_MM || inCrest) {
      const t = Math.min(1, (x - c.distalX37) / BLEND_MM);
      z = zStart + (c.axis38Z - zStart) * t;
    } else {
      z = zPrev;
    }
    line.push([x, NaN, z]);
    zPrev = z;
  }
  // Heights (the crown coming through moves the point sideways within its half-width).
  let hint = yMargin;
  let zLast = zStart;
  // Sideways move per step: at most the blend's own rate (no jump across an exposed crown).
  const maxDz = Math.max(STEP, (Math.abs(c.axis38Z - zStart) / BLEND_MM) * STEP);
  for (const p of line) {
    const zWant = zLast + Math.min(maxDz, Math.max(-maxDz, p[2] - zLast));
    const [y, z] = surfaceNear(p[0], zWant, hint, zLast);
    if (!Number.isNaN(y)) hint = y;
    p[1] = y;
    p[2] = z;
    zLast = z;
  }
  if (line.some((p) => Number.isNaN(p[1]))) fail('surface de la gencive absente sur la crête');
  line[0] = [line[0]![0], yMargin, zStart];
  /** Top of the bone under the gingiva at a line point (y), NaN if none. */
  const boneTopUnder = (p: Vec3): number => {
    const i = ii(p[0]);
    const k = kk(p[2]);
    if (i < 0 || k < 0 || i >= nx || k >= nz) return NaN;
    for (let j = Math.min(ny - 1, jj(p[1])); j >= 0; j--) {
      const l = c.labels[at(i, j, k)];
      if (l === Label.Cortical || l === Label.Cancellous) return c.origin[1] + j * h;
    }
    return NaN;
  };
  const probe = line.map((p) => [...p] as Vec3);
  smoothY(probe, SMOOTH_PASSES);
  // Where the crest stops: index of its last point.
  let end = 1; // at least one step: the crest leaves the end of the intrasulcular line
  while (end + 1 < probe.length) {
    const b = probe[end + 1] as Vec3;
    if (b[0] > c.distalX38 + 1e-6) break;
    // The gingiva rising over the 38's crown (operculum) is not a stop: only the bone is.
    // Both at b's z: the climb along x, not the line moving sideways onto the ridge; over
    // CLIMB_BASE_MM (one voxel step of the bone is not a climb), never back over the 37.
    const x0 = Math.max(b[0] - CLIMB_BASE_MM, c.distalX37 + STEP);
    const rise = boneTopUnder(b) - boneTopUnder([x0, b[1], b[2]]);
    if (b[0] > x0 && rise / (b[0] - x0) > CLIMB_SLOPE) break;
    end++;
  }
  if (end < 1) fail('crête vide');

  // Release: z follows the external oblique ridge, never going back lingually.
  const bodyY = (p: Vec3): number => p[1] - c.softThicknessMm;
  let zRel = (line[end] as Vec3)[2];
  hint = (line[end] as Vec3)[1];
  for (let i = end + 1; i < line.length; i++) {
    const p = line[i] as Vec3;
    const yq = bodyY(p);
    const zBone = c.buccalBoneZ(p[0], yq);
    const zOut = Number.isNaN(zBone) ? NaN : outerZFrom(p[0], yq, zBone);
    const target = Number.isNaN(zOut) ? zRel : zOut;
    zRel = Math.max(zRel, Math.min(target, zRel + RELEASE_DRIFT * STEP));
    const [y, z] = surfaceNear(p[0], zRel, hint);
    if (!Number.isNaN(y)) hint = y;
    p[1] = y;
    p[2] = Math.max(z, zRel);
    zRel = p[2];
  }
  // The line stops where the gingiva ends (volume edge).
  const gone = line.findIndex((p, i) => i > end && Number.isNaN(p[1]));
  if (gone >= 0) line.length = gone;
  if (line.length < end + 2) fail('surface de la gencive absente sur la décharge');
  smoothY(line, SMOOTH_PASSES);
  // Points every RESAMPLE_MM along the line (3D), so that no step is a stair-step.
  const crest = resample(line.slice(0, end + 1), Infinity);
  const crestLen = length(crest);
  const wanted = Math.max(MIN_RELEASE_MM, c.distalIncisionMm - crestLen) + 1e-3;
  let release = resample(line.slice(end), wanted);
  // The chords of the resampled line are a little shorter than the arc: make up the difference.
  for (let r = 0; r < 3 && length(release) < wanted - 1e-6; r++)
    release = resample(line.slice(end), 2 * wanted - length(release));
  if (release.length < 2 || length(release) < MIN_RELEASE_MM)
    fail(
      `décharge trop courte (${length(release).toFixed(1)} mm depuis x = ` +
        `${(line[end] as Vec3)[0].toFixed(2)} ; relief sans montée de la branche montante)`,
    );

  return {
    intrasulcular,
    crest,
    release,
    mesialX: c.mesialX37,
    hingeY: c.crestY - c.extentBelowCrestMm + c.hingeBandMm,
  };
}
