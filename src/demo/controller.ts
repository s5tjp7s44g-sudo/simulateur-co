/**
 * Virtual thumb of the « Démo du geste »: it deflects the touch sticks as a person would, so the
 * demo drives the instrument through the same joystick step as the user (option A). Outputs are
 * raw deflections, before the dead zone of the joypad: each stick is pushed so that one step
 * covers the error, at most at full deflection.
 */

/** Raw deflection whose dead-zone-mapped value is `need` (a vector of length ≤ 1 after capping). */
function lift(need: [number, number], deadZone: number): [number, number] {
  const m = Math.hypot(need[0], need[1]);
  if (m === 0) return [0, 0];
  const s = Math.min(1, m);
  const raw = deadZone + s * (1 - deadZone);
  return [(need[0] / m) * raw, (need[1] / m) * raw];
}

/** Left stick (x right, y down) for a pointer error in screen px. */
export function moveStick(
  errPx: [number, number],
  o: { movePxPerS: number; dt: number; deadZone: number },
): [number, number] {
  const k = o.movePxPerS * o.dt;
  return lift([errPx[0] / k, errPx[1] / k], o.deadZone);
}

/** Right stick for a tilt error (rad): stick x adds to tilt[0], stick y subtracts from tilt[1]. */
export function aimStick(
  errTiltRad: [number, number],
  o: { tiltRadPerS: number; dt: number; deadZone: number },
): [number, number] {
  const k = o.tiltRadPerS * o.dt;
  return lift([errTiltRad[0] / k, -errTiltRad[1] / k], o.deadZone);
}

export function reached(
  errPx: [number, number],
  errTiltRad: [number, number],
  tol: { px: number; rad: number },
): boolean {
  return (
    Math.hypot(errPx[0], errPx[1]) <= tol.px && Math.hypot(errTiltRad[0], errTiltRad[1]) <= tol.rad
  );
}
