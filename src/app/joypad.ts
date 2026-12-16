import ui from '../../content/ui.json';
import { stickValue, type StickParams } from '../input/joysticks';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

/**
 * On-screen touch controls (Binya, 7/12/2026, option 3; simplified 8/12/2026): a stick for the
 * angulation and a button for the action (drill, engage, grasp). A finger on the field moves the
 * instrument; the bur sinks by itself while it drills (no position stick, no depth slider).
 * « Fraiser » is a switch (Binya, 8/12/2026): one tap starts drilling, another stops it; the
 * other actions last as long as the button is held. Each control follows its own finger, so the
 * thumbs can work together.
 */
export class Joypad {
  /** Position: only the demo (on hold) drives it; the user moves the instrument on the field. */
  move: [number, number] = [0, 0];
  /** Angulation stick (screen orientation, length 0 to 1). */
  aim: [number, number] = [0, 0];
  /** Action held. */
  action = false;
  /** The demo drives the pad: the user's fingers are ignored. */
  locked = false;
  /** Depth set by the demo (mm); the user's bur sinks by itself. */
  private driven: number | null = null;
  private readonly aimKnob: HTMLElement;
  private readonly stick: StickParams;
  private readonly root: HTMLElement;
  private readonly actionBtn: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly cutting: HTMLElement;
  private readonly headStop: HTMLElement;
  private readonly autoTilt: HTMLElement;
  private readonly info: HTMLElement;
  private kind: 'bur' | 'blade' | 'forceps' | null = null;
  private tiltShown = -1;
  private blockedShown = false;

  constructor(parent: HTMLElement, stick: StickParams) {
    this.stick = stick;
    this.root = el('div', { class: 'joypad', id: 'joypad', hidden: '' });
    const base = el('div', {
      class: 'stick stick-aim',
      id: 'joy-aim',
      role: 'application',
      'aria-label': ui.joypad.aim,
    });
    this.aimKnob = el('div', { class: 'knob' });
    base.append(this.aimKnob, el('span', { class: 'stick-label' }, ui.joypad.aim));
    let id: number | null = null;
    let cx = 0;
    let cy = 0;
    const set = (dx: number, dy: number) => {
      this.aim = stickValue(dx, dy, stick);
      const r = Math.min(stick.radiusPx, Math.hypot(dx, dy));
      const l = Math.hypot(dx, dy) || 1;
      this.aimKnob.style.transform = `translate(${(dx / l) * r}px, ${(dy / l) * r}px)`;
    };
    base.addEventListener('pointerdown', (e) => {
      if (id !== null || this.locked) return;
      id = e.pointerId;
      const b = base.getBoundingClientRect();
      cx = b.left + b.width / 2;
      cy = b.top + b.height / 2;
      try {
        base.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events (tests) have no capturable pointer.
      }
      set(e.clientX - cx, e.clientY - cy);
      e.preventDefault();
    });
    base.addEventListener('pointermove', (e) => {
      if (e.pointerId === id && !this.locked) set(e.clientX - cx, e.clientY - cy);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      if (this.locked) return;
      this.aim = [0, 0];
      this.aimKnob.style.transform = '';
    };
    base.addEventListener('pointerup', end);
    base.addEventListener('pointercancel', end);

    this.actionBtn = el('button', { class: 'btn joy-action', id: 'joy-action' }, '');
    let actionId: number | null = null;
    this.actionBtn.addEventListener('pointerdown', (e) => {
      if (this.locked) return;
      e.preventDefault();
      // Drilling: each tap switches it on or off.
      if (this.kind === 'bur') return this.setAction(!this.action);
      actionId = e.pointerId;
      try {
        this.actionBtn.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events (tests).
      }
      this.setAction(true);
    });
    // The keyboard works the switch too (Enter, Space); pointer taps are handled above.
    this.actionBtn.addEventListener('click', (e) => {
      if (e.detail === 0 && this.kind === 'bur' && !this.locked) this.setAction(!this.action);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== actionId) return;
      actionId = null;
      if (this.locked || this.kind === 'bur') return;
      this.setAction(false);
    };
    this.actionBtn.addEventListener('pointerup', release);
    this.actionBtn.addEventListener('pointercancel', release);

    this.status = el('div', { class: 'joy-status', 'aria-live': 'polite' });
    this.cutting = el('span', { class: 'joy-cutting', id: 'joy-cutting' }, ui.joypad.cutting);
    this.cutting.hidden = true;
    this.headStop = el('span', { class: 'joy-stop', id: 'joy-stop' }, ui.joypad.headStop);
    this.headStop.hidden = true;
    this.autoTilt = el('span', { class: 'joy-autotilt', id: 'joy-autotilt' }, ui.joypad.autoTilt);
    this.autoTilt.hidden = true;
    this.status.append(this.cutting, this.autoTilt, this.headStop);
    this.info = el('div', { class: 'joy-info', id: 'joy-info', 'aria-live': 'off' });

    const right = el('div', { class: 'joy-right' });
    right.append(this.info, this.status, this.actionBtn, base);
    this.root.append(el('p', { class: 'joy-hint' }, ui.joypad.moveHint), right);
    parent.append(this.root);
  }

  /** Depth the demo asks below where the action began (mm); 0 when the user drills. */
  get depthMm(): number {
    return this.driven ?? 0;
  }

  /** The demo works the pad as a thumb would (raw stick deflections, before the dead zone). */
  drive(i: {
    move: [number, number];
    aim: [number, number];
    action: boolean;
    depthMm: number;
  }): void {
    const R = this.stick.radiusPx;
    this.move = stickValue(i.move[0] * R, i.move[1] * R, this.stick);
    const [x, y] = i.aim;
    this.aim = stickValue(x * R, y * R, this.stick);
    this.aimKnob.style.transform = x || y ? `translate(${x * R}px, ${y * R}px)` : '';
    this.setAction(i.action);
    this.driven = i.depthMm;
  }

  /** Lock the pad for the demo, or give it back to the user (stick centred, action released). */
  setLocked(on: boolean): void {
    this.locked = on;
    this.root.classList.toggle('driven', on);
    if (!on) {
      this.driven = null;
      this.move = [0, 0];
      this.aim = [0, 0];
      this.setAction(false);
      this.aimKnob.style.transform = '';
    }
  }

  /** Switch the action on or off, and show it on the button. */
  private setAction(on: boolean): void {
    this.action = on;
    this.actionBtn.classList.toggle('active', on);
    if (this.kind === 'bur') {
      this.actionBtn.setAttribute('aria-pressed', String(on));
      this.actionBtn.textContent = on ? ui.joypad.stopDrill : ui.joypad.drill;
    }
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  /** Show the pad for an instrument (null: hidden). */
  setTool(kind: 'bur' | 'blade' | 'forceps' | null): void {
    this.root.hidden = kind === null;
    // A new instrument starts at rest: drilling switched on does not carry over.
    if (kind !== this.kind && !this.locked) this.setAction(false);
    this.kind = kind;
    if (kind === null) {
      this.move = [0, 0];
      this.aim = [0, 0];
      this.action = false;
      this.setCutting(false);
      this.setHeadStop(false);
      this.setAutoTilt(false);
      return;
    }
    if (kind === 'bur') {
      this.actionBtn.setAttribute('aria-pressed', String(this.action));
      this.actionBtn.textContent = this.action ? ui.joypad.stopDrill : ui.joypad.drill;
    } else {
      this.actionBtn.removeAttribute('aria-pressed');
      this.actionBtn.textContent = kind === 'blade' ? ui.joypad.engage : ui.joypad.grasp;
    }
  }

  /** Show the tilt of the instrument (degrees from the line of sight). */
  setTiltDeg(deg: number, blocked = false): void {
    const d = Math.round(deg);
    if (d === this.tiltShown && blocked === this.blockedShown) return;
    this.tiltShown = d;
    this.blockedShown = blocked;
    this.info.textContent =
      ui.joypad.tilt.replace('{deg}', String(d)) + (blocked ? ` ${ui.joypad.tiltBlocked}` : '');
    this.info.classList.toggle('blocked', blocked);
  }

  /** The bur is cutting matter right now (Binya, 8/12/2026: show whether I am drilling). */
  setCutting(on: boolean): void {
    if (this.cutting.hidden === !on) return;
    this.cutting.hidden = !on;
    this.actionBtn.classList.toggle('cutting', on);
  }

  /** The angulation turns by itself: the head or the shank touched bone or tooth. */
  setAutoTilt(on: boolean): void {
    if (this.autoTilt.hidden === !on) return;
    this.autoTilt.hidden = !on;
  }

  /** The head of the handpiece stops the bur: it cannot go deeper at this angulation. */
  setHeadStop(on: boolean): void {
    if (this.headStop.hidden === !on) return;
    this.headStop.hidden = !on;
  }
}
