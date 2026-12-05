/** Pure gesture maths, unit-tested. */
export interface Pt {
  x: number;
  y: number;
}

export interface TwoFingerDelta {
  /** Centroid movement in px. */
  panX: number;
  panY: number;
  /** >1 when fingers spread apart (zoom in). */
  pinch: number;
  /** Rotation of the finger pair, radians (counter-clockwise on screen positive). */
  twist: number;
}

export function twoFingerDelta(a0: Pt, b0: Pt, a1: Pt, b1: Pt): TwoFingerDelta {
  const c0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const c1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1;
  let twist = Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
  if (twist > Math.PI) twist -= 2 * Math.PI;
  if (twist < -Math.PI) twist += 2 * Math.PI;
  // Screen y points down: negate so counter-clockwise is positive.
  return { panX: c1.x - c0.x, panY: c1.y - c0.y, pinch: d1 / d0, twist: -twist };
}
