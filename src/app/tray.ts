import errorsJson from '../../content/errors.json';
import ui from '../../content/ui.json';
import {
  BURS,
  ELEVATORS,
  FORCEPS,
  HANDPIECES,
  SOFT_TOOLS,
  type ToolState,
} from '../tools/ToolState';
import type { ErrorRecord } from '../sim/events';

export interface TrayCallbacks {
  onBur(id: string | null): void;
  onHandpiece(id: string): void;
  onForce(f: number): void;
  /** Toggle the latched tilt mode (touch: "Incliner" then drag). */
  onTiltMode(on: boolean): void;
  onStraighten(): void;
}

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

/** Instrument tray (Spec §7) + error log and alerts. */
export class Tray {
  private burButtons = new Map<string, HTMLButtonElement>();
  private hpButtons = new Map<string, HTMLButtonElement>();
  private forceInput: HTMLInputElement;
  private forceValue: HTMLElement;
  private tiltBtn: HTMLButtonElement;
  private tiltValue: HTMLElement;
  private fragmentsLine: HTMLElement;
  private elevatorLine: HTMLElement;
  private tiltLatched = false;
  private errorList: HTMLElement;
  private toasts: HTMLElement;
  readonly removed: HTMLElement;
  private readonly nav: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly state: ToolState,
    cb: TrayCallbacks,
  ) {
    const tray = el('nav', { class: 'tray', id: 'tray', 'aria-label': ui.tray.title });
    this.nav = tray;
    tray.append(el('h2', {}, ui.tray.title));
    // Soft-tissue instruments first (M3): the flap comes before the drilling.
    const soft = el('div', { class: 'group', role: 'group', 'aria-label': ui.tray.softTissue });
    const burs = el('div', { class: 'group', role: 'group', 'aria-label': ui.tray.rotary });
    const mk = (id: string | null, label: string, key: string, group = burs) => {
      const b = el('button', {
        class: 'btn tool',
        'data-tool': id ?? 'none',
        'aria-pressed': 'false',
        title: `${label} (${key})`,
      });
      b.append(el('kbd', {}, key), el('span', {}, label));
      b.addEventListener('click', () => cb.onBur(id));
      this.burButtons.set(id ?? 'none', b);
      group.append(b);
    };
    const nav = el('div', { class: 'group', role: 'group', 'aria-label': ui.tray.navigation });
    mk(null, ui.tray.navigation, '0', nav);
    for (const t of SOFT_TOOLS) mk(t.id, t.name, t.shortcut.toUpperCase(), soft);
    for (const b of BURS) mk(b.id, b.name, b.shortcut);
    for (const e of ELEVATORS) mk(e.id, e.name, e.shortcut);
    for (const f of FORCEPS) mk(f.id, f.name, f.shortcut);
    tray.append(nav, el('h3', {}, ui.tray.softTissue), soft, el('h3', {}, ui.tray.rotary), burs);

    // Instrument tilt (Spec §7: key A + drag, or "Incliner" button + drag on touch screens).
    const tilt = el('div', { class: 'group tilt', role: 'group', 'aria-label': ui.tray.tilt });
    this.tiltBtn = el('button', {
      class: 'btn tool small',
      id: 'btn-tilt',
      'aria-pressed': 'false',
      title: ui.tray.tiltHint,
    });
    this.tiltBtn.append(el('kbd', {}, 'A'), el('span', {}, ui.tray.tilt));
    this.tiltBtn.addEventListener('click', () => {
      this.tiltLatched = !this.tiltLatched;
      cb.onTiltMode(this.tiltLatched);
      this.refresh();
    });
    const straighten = el(
      'button',
      { class: 'btn tool small', id: 'btn-straighten' },
      ui.tray.straighten,
    );
    straighten.addEventListener('click', () => cb.onStraighten());
    tilt.append(this.tiltBtn, straighten);
    this.tiltValue = el('p', { class: 'removed', id: 'tilt-value' });
    tray.append(tilt, this.tiltValue);

    tray.append(el('h3', {}, ui.tray.handpiece));
    const hp = el('div', { class: 'group', role: 'group', 'aria-label': ui.tray.handpiece });
    for (const h of HANDPIECES) {
      const b = el(
        'button',
        { class: 'btn tool small', 'data-handpiece': h.id, 'aria-pressed': 'false' },
        h.name,
      );
      b.addEventListener('click', () => cb.onHandpiece(h.id));
      this.hpButtons.set(h.id, b);
      hp.append(b);
    }
    tray.append(hp);

    const forceLabel = el('label', { class: 'force', for: 'force' });
    this.forceValue = el('span', { class: 'force-value' });
    forceLabel.append(el('span', {}, ui.tray.force), this.forceValue);
    this.forceInput = el('input', { type: 'range', id: 'force', min: '5', max: '100', step: '5' });
    this.forceInput.addEventListener('input', () =>
      cb.onForce(Number(this.forceInput.value) / 100),
    );
    tray.append(forceLabel, this.forceInput);
    this.removed = el('p', { class: 'removed', 'aria-live': 'off' });
    this.fragmentsLine = el('p', { class: 'removed', id: 'fragments' });
    this.elevatorLine = el('p', { class: 'removed', id: 'elevator-turn', hidden: '' });
    tray.append(this.removed, this.fragmentsLine, this.elevatorLine);

    const log = el('section', { class: 'errors', 'aria-label': ui.errorsPanel.title });
    log.append(el('h2', {}, ui.errorsPanel.title));
    this.errorList = el('ol', { id: 'error-list' });
    this.errorList.append(el('li', { class: 'empty' }, ui.errorsPanel.none));
    log.append(this.errorList);
    // Errors the simulator does not detect, kept in mind (Binya, 9/12/2026).
    const names = new Map(errorsJson.errors.map((e) => [e.id, e.name]));
    const box = el('aside', { class: 'not-simulated', id: 'not-simulated' });
    const list = el('ul', {});
    for (const id of ui.errorsPanel.notSimulated) list.append(el('li', {}, names.get(id) ?? id));
    box.append(el('strong', {}, ui.errorsPanel.notSimulatedTitle), list);
    log.append(box);
    tray.append(log);

    this.toasts = el('div', { class: 'toasts', role: 'alert', 'aria-live': 'assertive' });
    root.append(tray, this.toasts);
    this.refresh();
  }

  /** Whether the tray is shown (it can be hidden to see the whole field). */
  get shown(): boolean {
    return !this.nav.hidden;
  }

  setShown(shown: boolean): void {
    this.nav.hidden = !shown;
  }

  refresh(): void {
    const s = this.state;
    for (const [id, b] of this.burButtons)
      b.setAttribute('aria-pressed', String((s.toolId ?? 'none') === id));
    for (const [id, b] of this.hpButtons)
      b.setAttribute('aria-pressed', String(s.handpieceId === id));
    this.forceInput.value = String(Math.round(s.force * 100));
    this.forceValue.textContent = `${Math.round(s.force * 100)} %`;
    this.tiltBtn.setAttribute('aria-pressed', String(this.tiltLatched));
    this.tiltValue.textContent = `${ui.tray.tiltValue} : ${Math.round((s.tiltAngle * 180) / Math.PI)}°`;
  }

  /** Parts of the 38 still in place, of which `luxated` are luxated; `extracted` taken out. */
  setFragments(n: number, luxated = 0, extracted = 0): void {
    this.fragmentsLine.textContent =
      `${ui.tray.fragments} : ${n}` +
      (luxated > 0 ? ` (${ui.tray.luxatedParts} : ${luxated})` : '') +
      (extracted > 0 ? `, ${ui.tray.extracted} : ${extracted}` : '');
  }

  /** Elevator rotation while engaged (null = hide). */
  setElevatorTurn(deg: number | null): void {
    this.elevatorLine.hidden = deg === null;
    if (deg !== null)
      this.elevatorLine.textContent = `${ui.tray.elevatorTurn} : ${Math.round(deg)}°`;
  }

  /** Neutral information (not an error). */
  info(text: string): void {
    const toast = el('div', { class: 'toast reminder info' });
    toast.append(el('strong', {}, text));
    this.toasts.append(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  setRemoved(mm3: number): void {
    this.removed.textContent = `${ui.tray.removed} : ${mm3.toFixed(1)} mm³`;
  }

  /** Teaching reminder: a toast only, not listed with the errors. */
  addReminder(id: string, detail?: string): void {
    if (id === 'LUXATION_RISKS') {
      // Longer list: kept on screen longer.
      const toast = el('div', { class: 'toast reminder', 'data-reminder': id });
      const list = el('ul', {});
      for (const item of ui.luxation.reminderItems) list.append(el('li', {}, item));
      toast.append(el('strong', {}, ui.luxation.reminderTitle), list);
      this.toasts.append(toast);
      setTimeout(() => toast.remove(), 15000);
      return;
    }
    const R = ui.reminders;
    const texts: Record<string, string> = {
      WRONG_BUR: R.wrongBur,
      WRONG_FORCEPS: R.wrongForceps,
      REST_POINT: R.restPoint,
      LIFT_FLAP_FIRST: R.liftFlapFirst,
      PLACE_RETRACTOR: R.placeRetractor,
      INCISION_INCOMPLETE: R.incisionIncomplete.replace('{segments}', detail ?? ''),
    };
    const text = texts[id];
    if (!text) return;
    const toast = el('div', { class: 'toast reminder', 'data-reminder': id });
    toast.append(el('strong', {}, `${ui.reminders.title} : ${text}`));
    this.toasts.append(toast);
    setTimeout(() => toast.remove(), 5000);
  }

  addError(r: ErrorRecord): void {
    this.errorList.querySelector('.empty')?.remove();
    const sev = (ui.errorsPanel.severity as Record<string, string>)[r.severity] ?? r.severity;
    const li = el('li', { class: `err sev-${r.severity}`, 'data-error': r.id });
    li.append(
      el('strong', {}, `${sev} — ${r.name}`),
      el('span', { class: 'time' }, ` (${formatTime(r.t)})`),
      el('div', {}, r.consequence),
    );
    this.errorList.append(li);
    // Keep the newest error visible when the tray scrolls.
    li.scrollIntoView({ block: 'nearest' });
    const toast = el('div', { class: `toast sev-${r.severity}` });
    toast.append(el('strong', {}, `${sev} : ${r.name}`), el('div', {}, r.consequence));
    this.toasts.append(toast);
    setTimeout(() => toast.remove(), 6000);
  }
}

function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
