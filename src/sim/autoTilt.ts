/**
 * Automatic angulation of the handpiece (Binya, 8/12/2026): when the head of the handpiece or the
 * shank of the bur stops against bone or tooth, the angulation turns by itself to the nearest one
 * where the instrument is free again, the tip staying where it is. Pure logic, testable without
 * WebGL.
 */
import type { Vec3 } from '../anatomy/caseFormat';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { BurShape } from './bur';
import { burOverlap, type BurBody } from './burProxy';
import { headStop, type InstrumentGeometry } from '../tools/instrumentPose';

/**
 * Whether the parts of the instrument that do not cut are free to go `marginMm` deeper along
 * `axis`: the neck and shank of the bur (out of matter at that depth) and the head of the
 * handpiece (its stop, as `headStop` finds it, at least that far), and whether the neck could
 * still back out along the axis. `backMm`: how far behind the
 * head the stop is looked for (see headStop).
 */
export function instrumentClear(
  vol: VoxelVolume,
  shape: BurShape,
  body: BurBody,
  tip: Vec3,
  axis: Vec3,
  marginMm: number,
  backMm: number,
): boolean {
  const deeper: Vec3 = [
    tip[0] + axis[0] * marginMm,
    tip[1] + axis[1] * marginMm,
    tip[2] + axis[2] * marginMm,
  ];
  const neck = { ...body, headRadiusMm: 0, workingPart: false };
  if (burOverlap(vol, shape, { tip: deeper, axis }, neck, 0) > 0) return false;
  // Turned in a hole, the bur must still come back out along its axis: its neck does not cut,
  // and once wedged it could follow the hand nowhere. Backed out by up to its reach, the neck
  // sweeps its own line behind it: the same as a neck twice as long.
  // Checked without the tolerated contact: a neck that only grazes a wall here can be stuck a
  // little further back.
  const sweep = { ...neck, reachMm: 2 * body.reachMm, toleranceMm: 0 };
  if (burOverlap(vol, shape, { tip, axis }, sweep, 0) > 0) return false;
  const geo: InstrumentGeometry = {
    reachMm: body.reachMm,
    headRadiusMm: body.headRadiusMm,
    handle: 'axial',
    handleRiseRad: 0,
    gripMm: 0,
  };
  return headStop(vol, tip, axis, geo, backMm, marginMm + 1) >= marginMm;
}

/**
 * The tilt (2D vector, rad, see ToolState.tilt) nearest to `current` for which `free` holds:
 * rings of `stepRad` around it, up to `rangeRad`, never past `maxTilt`. `current` itself if it is
 * free; null if none is.
 */
export function nearestFreeTilt(
  current: [number, number],
  maxTilt: number,
  stepRad: number,
  rangeRad: number,
  free: (tilt: [number, number]) => boolean,
): [number, number] | null {
  if (free(current)) return current;
  for (let d = stepRad; d <= rangeRad + 1e-9; d += stepRad) {
    const n = Math.max(8, Math.ceil((2 * Math.PI * d) / stepRad));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI;
      const t: [number, number] = [current[0] + d * Math.cos(a), current[1] + d * Math.sin(a)];
      if (Math.hypot(t[0], t[1]) > maxTilt + 1e-9) continue;
      if (free(t)) return t;
    }
  }
  return null;
}

/** `from` moved towards `to` by at most `maxRad`. */
export function stepTilt(
  from: [number, number],
  to: [number, number],
  maxRad: number,
): [number, number] {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const d = Math.hypot(dx, dy);
  if (d <= maxRad) return [to[0], to[1]];
  return [from[0] + (dx * maxRad) / d, from[1] + (dy * maxRad) / d];
}
