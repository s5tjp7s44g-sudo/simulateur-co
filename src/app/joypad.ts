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
 * On-screen touch controls (Binya, 7/12/2026, option 3): left stick = position of the
 * instrument, right stick = angulation, slider = depth, button = action (drill, engage, grasp).
 * Each control follows its own finger, so the thumbs can work together.
 */
export class Joypad {
  /** Left stick (screen orientation, length 0 to 1). */
  move: [number, number] = [0, 0];
  /** Right stick. */
  aim: [number, number] = [0, 0];
  /** Action held. */
  action = false;
  /** The demo drives the pad: the user's fingers are ignored (Review Focus 3 of the demo). */
  locked = false;
  /** Depth set by the demo (mm), finer than the slider's steps; null: the slider's. */
  private driven: number | null = null;
  private readonly knobs: Record<'move' | 'aim', HTMLElement> = {} as never;
  private readonly stick: StickParams;
  private readonly root: HTMLElement;
  private readonly actionBtn: HTMLButtonElement;
  private readonly depthInput: HTMLInputElement;
  private readonly depthOut: HTMLOutputElement;
  private readonly depthBox: HTMLElement;
  private readonly info: HTMLElement;
  private readonly depthStop: HTMLElement;
  private stopShown: number | null = null;
  private readonly reached: HTMLElement;
  private reachedShown: number | null = null;
  private tiltShown = -1;
  private blockedShown = false;

  constructor(parent: HTMLElement, stick: StickParams, depth: { max: number; initial: number }) {
    this.stick = stick;
    this.root = el('div', { class: 'joypad', id: 'joypad', hidden: '' });
    const mkStick = (side: 'move' | 'aim', label: string) => {
      const base = el('div', {
        class: `stick stick-${side}`,
        id: `joy-${side}`,
        role: 'application',
        'aria-label': label,
      });
      const knob = el('div', { class: 'knob' });
      this.knobs[side] = knob;
      base.append(knob, el('span', { class: 'stick-label' }, label));
      let id: number | null = null;
      let cx = 0;
      let cy = 0;
      const set = (dx: number, dy: number) => {
        const v = stickValue(dx, dy, stick);
        this[side] = v;
        const r = Math.min(stick.radiusPx, Math.hypot(dx, dy));
        const l = Math.hypot(dx, dy) || 1;
        knob.style.transform = `translate(${(dx / l) * r}px, ${(dy / l) * r}px)`;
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
        this[side] = [0, 0];
        knob.style.transform = '';
      };
      base.addEventListener('pointerup', end);
      base.addEventListener('pointercancel', end);
      return base;
    };

    this.actionBtn = el('button', { class: 'btn joy-action', id: 'joy-action' }, '');
    let actionId: number | null = null;
    this.actionBtn.addEventListener('pointerdown', (e) => {
      if (this.locked) return;
      actionId = e.pointerId;
      try {
        this.actionBtn.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events (tests).
      }
      this.action = true;
      this.actionBtn.classList.add('active');
      e.preventDefault();
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== actionId) return;
      actionId = null;
      if (this.locked) return;
      this.action = false;
      this.actionBtn.classList.remove('active');
    };
    this.actionBtn.addEventListener('pointerup', release);
    this.actionBtn.addEventListener('pointercancel', release);

    this.depthBox = el('label', { class: 'joy-depth', for: 'joy-depth' });
    this.depthStop = el('span', { class: 'joy-stop', id: 'joy-stop' });
    this.reached = el('span', { class: 'joy-reached', id: 'joy-reached' });
    this.reached.hidden = true;
    this.depthStop.hidden = true;
    this.depthOut = el('output', { for: 'joy-depth' });
    this.depthInput = el('input', {
      type: 'range',
      id: 'joy-depth',
      min: '0',
      max: String(depth.max),
      step: '0.5',
      'aria-label': ui.joypad.depth,
    });
    this.depthInput.value = String(depth.initial);
    this.depthInput.addEventListener('input', () => this.showDepth());
    const depthHead = el('span', { class: 'joy-depth-head' });
    depthHead.append(el('span', {}, ui.joypad.depth), this.depthOut);
    this.depthBox.append(
      depthHead,
      this.depthInput,
      this.reached,
      el('span', { class: 'joy-hint' }, ui.joypad.depthHint),
      this.depthStop,
    );
    this.info = el('div', { class: 'joy-info', id: 'joy-info', 'aria-live': 'off' });
    this.showDepth();

    const right = el('div', { class: 'joy-right' });
    right.append(this.info, this.depthBox, this.actionBtn, mkStick('aim', ui.joypad.aim));
    this.root.append(mkStick('move', ui.joypad.move), right);
    parent.append(this.root);
  }

  /** Depth asked below the surface where the action began (mm). */
  get depthMm(): number {
    return this.driven ?? Number(this.depthInput.value);
  }

  /**
   * The demo works the pad as a thumb would: raw stick deflections (before the dead zone, as a
   * finger's offset over the radius), the depth and the action button.
   */
  drive(i: {
    move: [number, number];
    aim: [number, number];
    action: boolean;
    depthMm: number;
  }): void {
    const R = this.stick.radiusPx;
    for (const side of ['move', 'aim'] as const) {
      const [x, y] = i[side];
      this[side] = stickValue(x * R, y * R, this.stick);
      this.knobs[side].style.transform = x || y ? `translate(${x * R}px, ${y * R}px)` : '';
    }
    this.action = i.action;
    this.actionBtn.classList.toggle('active', i.action);
    this.driven = i.depthMm;
    this.depthInput.value = String(Math.round(i.depthMm * 2) / 2);
    this.showDepth();
  }

  /** Lock the pad for the demo, or give it back to the user (sticks centred, action released). */
  setLocked(on: boolean): void {
    this.locked = on;
    this.depthInput.disabled = on;
    this.root.classList.toggle('driven', on);
    if (!on) {
      this.driven = null;
      this.move = [0, 0];
      this.aim = [0, 0];
      this.action = false;
      this.actionBtn.classList.remove('active');
      this.knobs.move.style.transform = '';
      this.knobs.aim.style.transform = '';
      this.showDepth();
    }
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  /** Show the pad for an instrument (null: hidden). Depth applies to burs only. */
  setTool(kind: 'bur' | 'blade' | 'forceps' | null): void {
    this.root.hidden = kind === null;
    if (kind === null) {
      this.move = [0, 0];
      this.aim = [0, 0];
      this.action = false;
      return;
    }
    this.actionBtn.textContent =
      kind === 'bur' ? ui.joypad.drill : kind === 'blade' ? ui.joypad.engage : ui.joypad.grasp;
    this.depthBox.hidden = kind !== 'bur';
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

  /**
   * The head of the handpiece stops the bur short of the depth asked: show where (mm below the
   * surface), or hide the line (null).
   */
  setDepthStop(mm: number | null): void {
    const shown = mm === null ? null : Math.max(0, Math.floor(mm * 2) / 2);
    if (shown === this.stopShown) return;
    this.stopShown = shown;
    this.depthStop.hidden = shown === null;
    if (shown !== null)
      this.depthStop.textContent = ui.joypad.depthStop.replace(
        '{mm}',
        shown.toFixed(1).replace('.', ','),
      );
  }

  /** Depth the bur has reached below where the action began (mm), or null when not drilling. */
  setDepthReached(mm: number | null): void {
    const shown = mm === null ? null : Math.max(0, Math.round(mm * 10) / 10);
    if (shown === this.reachedShown) return;
    this.reachedShown = shown;
    this.reached.hidden = shown === null;
    if (shown !== null)
      this.reached.textContent = ui.joypad.depthReached.replace(
        '{mm}',
        shown.toFixed(1).replace('.', ','),
      );
  }

  private showDepth(): void {
    this.depthOut.textContent = `${this.depthMm.toFixed(1).replace('.', ',')} mm`;
  }
}
