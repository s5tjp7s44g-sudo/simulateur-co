import ui from '../../content/ui.json';
import { BURS, HANDPIECES, type ToolState } from '../tools/ToolState';
import type { ErrorRecord } from '../sim/events';

export interface TrayCallbacks {
  onBur(id: string | null): void;
  onHandpiece(id: string): void;
  onIrrigation(on: boolean): void;
  onForce(f: number): void;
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
  private irrigationBtn: HTMLButtonElement;
  private forceInput: HTMLInputElement;
  private forceValue: HTMLElement;
  private note: HTMLElement;
  private errorList: HTMLElement;
  private toasts: HTMLElement;
  readonly removed: HTMLElement;

  constructor(
    root: HTMLElement,
    private readonly state: ToolState,
    cb: TrayCallbacks,
  ) {
    const tray = el('nav', { class: 'tray', 'aria-label': ui.tray.title });
    tray.append(el('h2', {}, ui.tray.title));
    const burs = el('div', { class: 'group', role: 'group', 'aria-label': ui.tray.title });
    const mk = (id: string | null, label: string, key: string) => {
      const b = el('button', {
        class: 'btn tool',
        'data-tool': id ?? 'none',
        'aria-pressed': 'false',
        title: `${label} (${key})`,
      });
      b.append(el('kbd', {}, key), el('span', {}, label));
      b.addEventListener('click', () => cb.onBur(id));
      this.burButtons.set(id ?? 'none', b);
      burs.append(b);
    };
    mk(null, ui.tray.navigation, '0');
    for (const b of BURS) mk(b.id, b.name, b.shortcut);
    tray.append(burs);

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

    this.irrigationBtn = el('button', {
      class: 'btn tool',
      id: 'btn-irrigation',
      'aria-pressed': 'false',
    });
    this.irrigationBtn.addEventListener('click', () => cb.onIrrigation(!this.state.irrigation));
    tray.append(this.irrigationBtn);

    const forceLabel = el('label', { class: 'force', for: 'force' });
    this.forceValue = el('span', { class: 'force-value' });
    forceLabel.append(el('span', {}, ui.tray.force), this.forceValue);
    this.forceInput = el('input', { type: 'range', id: 'force', min: '5', max: '100', step: '5' });
    this.forceInput.addEventListener('input', () =>
      cb.onForce(Number(this.forceInput.value) / 100),
    );
    tray.append(forceLabel, this.forceInput);
    this.removed = el('p', { class: 'removed', 'aria-live': 'off' });
    this.note = el('p', { class: 'note', hidden: '' }, ui.tray.flapNote);
    tray.append(this.removed, this.note);

    const log = el('section', { class: 'errors', 'aria-label': ui.errorsPanel.title });
    log.append(el('h2', {}, ui.errorsPanel.title));
    this.errorList = el('ol', { id: 'error-list' });
    this.errorList.append(el('li', { class: 'empty' }, ui.errorsPanel.none));
    log.append(this.errorList);
    tray.append(log);

    this.toasts = el('div', { class: 'toasts', role: 'alert', 'aria-live': 'assertive' });
    root.append(tray, this.toasts);
    this.refresh();
  }

  refresh(): void {
    const s = this.state;
    for (const [id, b] of this.burButtons)
      b.setAttribute('aria-pressed', String((s.burId ?? 'none') === id));
    for (const [id, b] of this.hpButtons)
      b.setAttribute('aria-pressed', String(s.handpieceId === id));
    this.irrigationBtn.textContent = s.irrigation ? ui.tray.irrigationOn : ui.tray.irrigationOff;
    this.irrigationBtn.setAttribute('aria-pressed', String(s.irrigation));
    this.forceInput.value = String(Math.round(s.force * 100));
    this.forceValue.textContent = `${Math.round(s.force * 100)} %`;
    this.note.hidden = s.burId === null;
  }

  setRemoved(mm3: number): void {
    this.removed.textContent = `${ui.tray.removed} : ${mm3.toFixed(1)} mm³`;
  }

  /** Teaching reminder: a toast only, not listed with the errors. */
  addReminder(id: string): void {
    const text = (ui.reminders as Record<string, string>)[id === 'WRONG_BUR' ? 'wrongBur' : id];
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
