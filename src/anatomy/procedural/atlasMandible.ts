/**
 * Atlas mandible (approach B, Binya 10/12/2026): the bone of a scanned dry mandible, as a signed
 * distance grid built offline by scripts/atlas/build_mandible_sdf.py (source and licence in
 * content/atlas-mandible.json). Trilinear interpolation; outside the grid the nearest grid value
 * plus the distance to the grid.
 */
import type { Mandible } from './mandible';

export interface AtlasGrid {
  source: string;
  originMm: [number, number, number];
  spacingMm: number;
  dims: [number, number, number];
  unitMm: number;
  sdf: string;
}

function decodeBase64(s: string): Int8Array {
  const bin = atob(s);
  const out = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = (bin.charCodeAt(i) << 24) >> 24;
  return out;
}

/** Trilinear interpolation of a grid (x fastest); outside, the nearest value plus the distance. */
function trilinear(
  data: ArrayLike<number>,
  g: Pick<AtlasGrid, 'originMm' | 'spacingMm' | 'dims'>,
  unit = 1,
): (x: number, y: number, z: number) => number {
  const [nx, ny, nz] = g.dims;
  const [ox, oy, oz] = g.originMm;
  const s = g.spacingMm;
  const at = (i: number, j: number, k: number): number =>
    (data[i + nx * (j + ny * k)] as number) * unit;
  return (x, y, z) => {
    const fx = (x - ox) / s;
    const fy = (y - oy) / s;
    const fz = (z - oz) / s;
    const cx = Math.min(Math.max(fx, 0), nx - 1);
    const cy = Math.min(Math.max(fy, 0), ny - 1);
    const cz = Math.min(Math.max(fz, 0), nz - 1);
    const outside = Math.hypot(fx - cx, fy - cy, fz - cz) * s;
    const i = Math.min(Math.floor(cx), nx - 2);
    const j = Math.min(Math.floor(cy), ny - 2);
    const k = Math.min(Math.floor(cz), nz - 2);
    const tx = cx - i;
    const ty = cy - j;
    const tz = cz - k;
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    const c00 = lerp(at(i, j, k), at(i + 1, j, k), tx);
    const c10 = lerp(at(i, j + 1, k), at(i + 1, j + 1, k), tx);
    const c01 = lerp(at(i, j, k + 1), at(i + 1, j, k + 1), tx);
    const c11 = lerp(at(i, j + 1, k + 1), at(i + 1, j + 1, k + 1), tx);
    return lerp(lerp(c00, c10, ty), lerp(c01, c11, ty), tz) + outside;
  };
}

export function atlasMandible(g: AtlasGrid, zRange: [number, number]): Mandible {
  const data = decodeBase64(g.sdf);
  const [nx, ny, nz] = g.dims;
  if (data.length !== nx * ny * nz) throw new Error('atlas grid: size mismatch');
  return fromSd(trilinear(data, g, g.unitMm), zRange);
}

/** A mandible from its signed distance; surfaces found by marching across `zRange`. */
function fromSd(
  sd: (x: number, y: number, z: number) => number,
  zRange: [number, number],
): Mandible {
  const march = (x: number, y: number, from: number, to: number): number => {
    const step = from < to ? 0.05 : -0.05;
    let z = from;
    while ((step > 0 ? z < to : z > to) && sd(x, y, z) > 0) z += step;
    return z;
  };
  return {
    sd,
    buccalZ: (x, y) => march(x, y, zRange[1], zRange[0]),
    lingualZ: (x, y) => march(x, y, zRange[0], zRange[1]),
    ramusLateralZ: NaN,
  };
}

export interface BuccalWidening {
  /** Buccal surfaces are pushed buccally (+z) by `shiftMm`; lingual surfaces stay. */
  shiftMm: number;
  /** The push grows from 0 at x = xStart to full at x = xFull (smoothstep), and stays full. */
  xStart: number;
  xFull: number;
  /** Full push up to y = yFull, none above y = yEnd (smoothstep): the ramus above keeps its
   * thickness. */
  yFull: number;
  yEnd: number;
}

/**
 * The scanned mandible had no 38: the bone distal to the 37 is narrower than around an impacted
 * 38. Widen it buccally (as approach A's shelf) until the buccal bone over the 38 is the published
 * thickness: the bone is swept along +z over the shift (union of its translates, so it stays a
 * distance to the union), computed once on the grid.
 */
export function widenedAtlasMandible(
  g: AtlasGrid,
  w: BuccalWidening,
  zRange: [number, number],
): Mandible {
  const base = atlasMandible(g, zRange);
  if (w.shiftMm <= 0) return base;
  const [nx, ny, nz] = g.dims;
  const [ox, oy, oz] = g.originMm;
  const s = g.spacingMm;
  const smooth = (t: number): number => {
    const u = Math.min(Math.max(t, 0), 1);
    return u * u * (3 - 2 * u);
  };
  const step = g.spacingMm;
  const out = new Float32Array(nx * ny * nz);
  for (let i = 0; i < nx; i++) {
    const x = ox + i * s;
    const shiftX = w.shiftMm * smooth((x - w.xStart) / (w.xFull - w.xStart));
    for (let j = 0; j < ny; j++) {
      const y = oy + j * s;
      const shift = shiftX * (1 - smooth((y - w.yFull) / (w.yEnd - w.yFull)));
      const n = Math.ceil(shift / step);
      for (let k = 0; k < nz; k++) {
        const z = oz + k * s;
        let d = base.sd(x, y, z);
        for (let t = 1; t <= n; t++) d = Math.min(d, base.sd(x, y, z - (shift * t) / n));
        out[i + nx * (j + ny * k)] = d;
      }
    }
  }
  return fromSd(trilinear(out, g), zRange);
}
