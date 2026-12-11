/**
 * Unified Pointer Events layer (mouse, touch, pen) — Spec §7.
 * - Primary pointer (left mouse, one finger, pen): uses the current instrument; with no
 *   instrument selected it orbits the view.
 * - Right mouse: orbit; Shift + right or middle mouse: pan; wheel: zoom.
 * - Two fingers: drag = pan, pinch = zoom, twist = rotate. Three fingers: orbit.
 */
import { twoFingerDelta, type Pt } from './gestures';

export interface InputHandlers {
  orbit(dxPx: number, dyPx: number): void;
  pan(dxPx: number, dyPx: number): void;
  zoom(factor: number): void;
  twist(angle: number): void;
  /** Primary pointer drag in tilt mode: tilt the instrument (pixels). */
  tilt?(dxPx: number, dyPx: number): void;
  /** Wheel while using an instrument: change the force (steps, positive = more). */
  force?(steps: number): void;
  /** Tool usage with the primary pointer; pressure in [0,1] when available. */
  tool?(phase: 'down' | 'move' | 'up', x: number, y: number, pressure: number): void;
}

type Mode = 'none' | 'tool' | 'orbit' | 'pan' | 'tilt';

export class PointerInput {
  /** When false, the primary pointer orbits instead of using an instrument. */
  toolActive = false;
  /** When true (key A held, or the tray "Incliner" button), the primary pointer tilts the instrument. */
  tiltMode = false;
  private pointers = new Map<number, Pt & { type: string }>();
  private mode: Mode = 'none';

  constructor(
    private readonly el: HTMLElement,
    private readonly h: InputHandlers,
    private readonly wheelStep = 1.1,
  ) {
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private onDown = (e: PointerEvent): void => {
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone (or a synthetic event): nothing to capture.
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (e.pointerType === 'mouse') {
      if (e.button === 1 || (e.button === 2 && e.shiftKey)) this.mode = 'pan';
      else if (e.button === 2) this.mode = 'orbit';
      else if (e.button === 0) this.mode = this.primaryMode();
    } else if (this.pointers.size === 1) {
      this.mode = this.primaryMode();
    } else {
      // A second finger cancels any one-finger action.
      if (this.mode === 'tool') this.h.tool?.('up', e.clientX, e.clientY, 0);
      this.mode = 'none';
    }
    if (this.mode === 'tool') this.h.tool?.('down', e.clientX, e.clientY, pressureOf(e));
  };

  private onMove = (e: PointerEvent): void => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY, type: e.pointerType };
    const n = this.pointers.size;
    if (n === 2) {
      const [idA, idB] = [...this.pointers.keys()] as [number, number];
      const a0 = this.pointers.get(idA) as Pt;
      const b0 = this.pointers.get(idB) as Pt;
      const a1 = e.pointerId === idA ? cur : a0;
      const b1 = e.pointerId === idB ? cur : b0;
      const d = twoFingerDelta(a0, b0, a1, b1);
      this.h.pan(d.panX, d.panY);
      if (Math.abs(d.pinch - 1) > 1e-4) this.h.zoom(1 / d.pinch);
      if (Math.abs(d.twist) > 1e-4) this.h.twist(d.twist);
    } else if (n >= 3) {
      this.h.orbit((cur.x - prev.x) / n, (cur.y - prev.y) / n);
    } else if (this.mode === 'orbit') {
      this.h.orbit(cur.x - prev.x, cur.y - prev.y);
    } else if (this.mode === 'pan') {
      this.h.pan(cur.x - prev.x, cur.y - prev.y);
    } else if (this.mode === 'tilt') {
      this.h.tilt?.(cur.x - prev.x, cur.y - prev.y);
    } else if (this.mode === 'tool') {
      this.h.tool?.('move', cur.x, cur.y, pressureOf(e));
    }
    this.pointers.set(e.pointerId, cur);
  };

  private primaryMode(): Mode {
    if (!this.toolActive) return 'orbit';
    return this.tiltMode ? 'tilt' : 'tool';
  }

  /** A tilt drag is in progress (decided at press, even if key A is released meanwhile). */
  get tilting(): boolean {
    return this.mode === 'tilt';
  }

  private onUp = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    if (this.mode === 'tool') this.h.tool?.('up', e.clientX, e.clientY, 0);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.mode = 'none';
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const steps = Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 100 || 1);
    if (this.mode === 'tool' && this.h.force) this.h.force(-steps);
    else this.h.zoom(Math.pow(this.wheelStep, steps));
  };
}

function pressureOf(e: PointerEvent): number {
  // Mice report 0.5 while pressed; only pens give meaningful pressure.
  return e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
}
