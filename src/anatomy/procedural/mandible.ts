/**
 * Anatomical mandible for the procedural case (Binya, 10/12/2026: « je veux que la mandibule
 * soit réaliste »). Body: buccal and lingual surfaces lofted from measured cross-sections
 * (external oblique line, mylohyoid line, submandibular fossa, rounded inferior border). Ramus:
 * a plate offset buccally, thinner upwards, with a triangular anterior face between the anterior
 * border (lateral) and the temporal crest (medial, behind), the retromolar fossa between them.
 * Shapes follow the osteology course given by Binya (Université Paris Cité); numbers are in
 * content/case-procedural.json with their sources.
 */
import { clamp, smoothMin } from './sdf';

/** One cross-section of the body. Points: [depth below the crest (mm), offset from centerZ (mm,
 * + buccal), weight of the buccal shelf (buccal only)]. Depths ascending. */
export interface BodySection {
  xMm: number;
  buccal: [number, number, number][];
  lingual: [number, number][];
}

export interface RamusShape {
  anteriorBorderXAtCrest: number;
  anteriorBorderSlope: number;
  anteriorBorderCurvature: number;
  thicknessMm: number;
  /** Height at which the ramus has `thicknessMm` (level of the lingula). */
  thicknessLevelY: number;
  /** How far the temporal crest lies behind the anterior border, at the crest. */
  retromolarTriangleLengthMm: number;
  retromolarFossaDepthMm: number;
}

export interface MandibleShape {
  crestY: number;
  inferiorBorderY: number;
  centerZ: number;
  crestRoundMm: number;
  baseRoundMm: number;
  sections: BodySection[];
  ramus: RamusShape;
  /** Extent of the (x, y) table of the body surfaces. */
  xRange: [number, number];
  gridMm: number;
}

export interface Mandible {
  sd(x: number, y: number, z: number): number;
  /** Buccal / lingual surface of the body at (x, y) (without the ramus). */
  buccalZ(x: number, y: number): number;
  lingualZ(x: number, y: number): number;
  /** Lateral face of the ramus (the oblique line behind the 37). */
  ramusLateralZ: number;
}

/** Monotone cubic Hermite interpolation (Fritsch–Carlson): no overshoot between points; the end
 * values are held outside the range. `xs` ascending. */
export function pchip(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= (xs[0] as number)) return ys[0] as number;
  if (x >= (xs[n - 1] as number)) return ys[n - 1] as number;
  let i = 0;
  while (x > (xs[i + 1] as number)) i++;
  const h = (k: number) => (xs[k + 1] as number) - (xs[k] as number);
  const delta = (k: number) => ((ys[k + 1] as number) - (ys[k] as number)) / h(k);
  const slope = (k: number): number => {
    if (n === 2) return delta(0);
    if (k === 0) return endSlope(h(0), h(1), delta(0), delta(1));
    if (k === n - 1) return endSlope(h(n - 2), h(n - 3), delta(n - 2), delta(n - 3));
    const d0 = delta(k - 1);
    const d1 = delta(k);
    if (d0 * d1 <= 0) return 0;
    const w1 = 2 * h(k) + h(k - 1);
    const w2 = h(k) + 2 * h(k - 1);
    return (w1 + w2) / (w1 / d0 + w2 / d1);
  };
  const hk = h(i);
  const t = (x - (xs[i] as number)) / hk;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * (ys[i] as number) +
    (t3 - 2 * t2 + t) * hk * slope(i) +
    (-2 * t3 + 3 * t2) * (ys[i + 1] as number) +
    (t3 - t2) * hk * slope(i + 1)
  );
}
/** Three-point end slope, limited so the end stays monotone. */
function endSlope(h0: number, h1: number, d0: number, d1: number): number {
  let m = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
  if (Math.sign(m) !== Math.sign(d0)) m = 0;
  else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(m) > Math.abs(3 * d0)) m = 3 * d0;
  return m;
}

/** Rounded intersection (hg_sdf fOpIntersectionRound). */
function roundMax(a: number, b: number, r: number): number {
  return Math.min(-r, Math.max(a, b)) + Math.hypot(Math.max(r + a, 0), Math.max(r + b, 0));
}

/** Section control points linearly interpolated along x (held beyond the end sections). */
function sectionAt(sections: BodySection[], x: number): BodySection {
  const first = sections[0] as BodySection;
  const last = sections[sections.length - 1] as BodySection;
  if (x <= first.xMm) return first;
  if (x >= last.xMm) return last;
  let i = 0;
  while (x > (sections[i + 1] as BodySection).xMm) i++;
  const a = sections[i] as BodySection;
  const b = sections[i + 1] as BodySection;
  const t = (x - a.xMm) / (b.xMm - a.xMm);
  const mix = (p: number, q: number) => p + (q - p) * t;
  return {
    xMm: x,
    buccal: a.buccal.map((p, k) => {
      const q = b.buccal[k] as [number, number, number];
      return [mix(p[0], q[0]), mix(p[1], q[1]), mix(p[2], q[2])];
    }),
    lingual: a.lingual.map((p, k) => {
      const q = b.lingual[k] as [number, number];
      return [mix(p[0], q[0]), mix(p[1], q[1])];
    }),
  };
}

export function buildMandible(p: MandibleShape, shelfMm: number): Mandible {
  const { crestY: crest, inferiorBorderY: base, centerZ: cz } = p;
  for (const s of p.sections) {
    if (s.buccal.length !== (p.sections[0] as BodySection).buccal.length)
      throw new Error('Coupes de la mandibule : nombre de points vestibulaires différent');
    if (s.lingual.length !== (p.sections[0] as BodySection).lingual.length)
      throw new Error('Coupes de la mandibule : nombre de points linguaux différent');
  }

  // ---- Body surfaces, tabulated on (x, y) -------------------------------------------------
  const g = p.gridMm;
  const [x0, x1] = p.xRange;
  const y0 = base - 1;
  const y1 = crest + 1;
  const nx = Math.ceil((x1 - x0) / g) + 1;
  const ny = Math.ceil((y1 - y0) / g) + 1;
  const tb = new Float64Array(nx * ny);
  const tl = new Float64Array(nx * ny);
  for (let i = 0; i < nx; i++) {
    const s = sectionAt(p.sections, x0 + i * g);
    // Profiles as functions of y (ascending): depth d -> y = crest - d.
    const by = s.buccal.map((q) => crest - q[0]).reverse();
    const bz = s.buccal.map((q) => cz + q[1] + q[2] * shelfMm).reverse();
    const ly = s.lingual.map((q) => crest - q[0]).reverse();
    const lz = s.lingual.map((q) => cz + q[1]).reverse();
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * g;
      tb[i + nx * j] = pchip(by, bz, y);
      tl[i + nx * j] = pchip(ly, lz, y);
    }
  }
  // Slope normalisation: the distance to a sloped surface is the z gap times cos(slope).
  const nb = new Float64Array(nx * ny);
  const nl = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const ia = Math.max(0, i - 1);
      const ib = Math.min(nx - 1, i + 1);
      const ja = Math.max(0, j - 1);
      const jb = Math.min(ny - 1, j + 1);
      for (const [t, n] of [
        [tb, nb],
        [tl, nl],
      ] as const) {
        const dx = ((t[ib + nx * j] as number) - (t[ia + nx * j] as number)) / ((ib - ia) * g);
        const dy = ((t[i + nx * jb] as number) - (t[i + nx * ja] as number)) / ((jb - ja) * g);
        n[i + nx * j] = Math.hypot(1, dx, dy);
      }
    }
  const lookup = (t: Float64Array, x: number, y: number): number => {
    const fx = clamp((x - x0) / g, 0, nx - 1.000001);
    const fy = clamp((y - y0) / g, 0, ny - 1.000001);
    const i = Math.floor(fx);
    const j = Math.floor(fy);
    const u = fx - i;
    const v = fy - j;
    const k = i + nx * j;
    return (
      (t[k] as number) * (1 - u) * (1 - v) +
      (t[k + 1] as number) * u * (1 - v) +
      (t[k + nx] as number) * (1 - u) * v +
      (t[k + nx + 1] as number) * u * v
    );
  };
  const sdBody = (x: number, y: number, z: number): number => {
    const dB = (z - lookup(tb, x, y)) / lookup(nb, x, y);
    const dL = (lookup(tl, x, y) - z) / lookup(nl, x, y);
    const side = Math.max(dB, dL);
    return roundMax(roundMax(side, y - crest, p.crestRoundMm), base - y, p.baseRoundMm);
  };

  // ---- Ramus ------------------------------------------------------------------------------
  const R = p.ramus;
  const post = p.sections[p.sections.length - 1] as BodySection;
  // Lateral face: in line with the oblique line (most buccal point of the posterior section).
  const zLat = Math.max(...post.buccal.map((q) => cz + q[1] + q[2] * shelfMm));
  // At the crest the anterior face spans the retromolar region, from the lingual alveolar crest
  // (where the temporal crest ends) to the oblique line.
  const zMedCrest = cz + (post.lingual[0] as [number, number])[1];
  const thick0 = zLat - zMedCrest;
  const rise = (y: number): number => {
    const u = clamp((y - crest) / (R.thicknessLevelY - crest), 0, 1);
    // Smoothstep: the medial face leaves the crest vertically, in line with the lingual plate of
    // the 38, and the ramus thins higher up, towards the lingula.
    return u * u * (3 - 2 * u);
  };
  const sdRamus = (x: number, y: number, z: number): number => {
    const dy = y - crest;
    const s = rise(y);
    const thick = thick0 + (R.thicknessMm - thick0) * s;
    const zMed = zLat - thick;
    const xA =
      R.anteriorBorderXAtCrest +
      R.anteriorBorderSlope * dy -
      R.anteriorBorderCurvature * Math.max(dy, 0) * dy;
    // Anterior face: from the anterior border (lateral) back to the temporal crest (medial),
    // hollowed by the retromolar fossa; the two crests meet towards the coronoid process.
    const w = clamp((zLat - z) / thick, 0, 1);
    const back = R.retromolarTriangleLengthMm * (1 - s);
    const fossa = R.retromolarFossaDepthMm * (1 - s) * Math.sin(Math.PI * w);
    const xF = xA + back * w + fossa;
    const dFront = (xF - x) / Math.hypot(1, back / thick);
    const side = Math.max(z - zLat, zMed - z);
    // Below the crest the ramus blends into the body.
    return roundMax(roundMax(side, dFront, 1.5), crest - 3 - y, 1.5);
  };

  return {
    sd: (x, y, z) => smoothMin(sdBody(x, y, z), sdRamus(x, y, z), 2),
    buccalZ: (x, y) => lookup(tb, x, y),
    lingualZ: (x, y) => lookup(tl, x, y),
    ramusLateralZ: zLat,
  };
}
