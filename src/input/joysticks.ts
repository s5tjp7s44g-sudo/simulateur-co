/**
 * Touch joysticks (Binya, 7/12/2026, option 3: steering the instrument on a phone like in a
 * game). Pure part: the value of a stick from the thumb's offset, and one step of the
 * instrument driven by the sticks.
 */

export interface StickParams {
  /** Offset of the thumb (px) that gives a full deflection. */
  radiusPx: number;
  /** Fraction of the radius ignored around the centre. */
  deadZone: number;
}

/**
 * Deflection of a stick, in screen orientation (x right, y down), of length 0 to 1. The thumb's
 * offset (dx, dy) from the centre of the stick, in px.
 */
export function stickValue(dx: number, dy: number, p: StickParams): [number, number] {
  const r = Math.hypot(dx, dy);
  if (r === 0) return [0, 0];
  const m = Math.min(1, r / p.radiusPx);
  if (m <= p.deadZone) return [0, 0];
  const s = (m - p.deadZone) / (1 - p.deadZone);
  return [(dx / r) * s, (dy / r) * s];
}

export interface JoystickParams {
  /** Speed of the instrument on screen at full deflection of the left stick (px/s). */
  movePxPerS: number;
  /** Tilt speed at full deflection of the right stick (rad/s). */
  tiltRadPerS: number;
}

/**
 * One step: the left stick moves the instrument on screen (left / right, up / down, i.e.
 * forwards / backwards in the field), the right stick tilts it as dragging the handle with the
 * mouse would (key A). The instrument stays inside `bounds` (client px).
 */
export function joystickStep(
  pointer: { x: number; y: number },
  tilt: [number, number],
  move: [number, number],
  aim: [number, number],
  dt: number,
  p: JoystickParams,
  bounds: { left: number; top: number; right: number; bottom: number },
): { x: number; y: number; tilt: [number, number] } {
  const x = pointer.x + move[0] * p.movePxPerS * dt;
  const y = pointer.y + move[1] * p.movePxPerS * dt;
  return {
    x: Math.min(bounds.right, Math.max(bounds.left, x)),
    y: Math.min(bounds.bottom, Math.max(bounds.top, y)),
    tilt: [tilt[0] + aim[0] * p.tiltRadPerS * dt, tilt[1] - aim[1] * p.tiltRadPerS * dt],
  };
}

type P3 = [number, number, number];
const dist3 = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * A tilt about the tip `pivot` (hovering, the action released) holds when the instrument, tilted,
 * still rests at the pivot (`hover`), and the drawn instrument is no farther from the pivot than
 * at the start of the push (`drawnStart`): walls that hold the bur up along its axis stop the
 * tilt, but a bur that comes back down onto the pivot as it turns does not. Within `tolMm`.
 */
export function pivotHolds(
  pivot: P3,
  hover: P3 | null,
  drawnStart: P3 | null,
  drawnNow: P3 | null,
  tolMm: number,
): boolean {
  if (!hover || dist3(hover, pivot) > tolMm) return false;
  if (!drawnStart || !drawnNow) return false;
  return dist3(drawnNow, pivot) <= Math.max(tolMm, dist3(drawnStart, pivot) + tolMm / 2);
}
