import ui from '../../content/ui.json';
import { LABEL_COLORS, LINGUAL_NERVE_COLOR } from '../render/palette';
import { Label } from '../anatomy/labels';

export interface UiCallbacks {
  onSoftTissue(mode: 'opaque' | 'transparent' | 'hidden'): void;
  onBoneTransparent(on: boolean): void;
  onCanal(on: boolean): void;
  onLandmarks(on: boolean): void;
  onResetView(): void;
  onToggleTray(): void;
  onJoysticks(on: boolean): void;
  /** « Démo du geste »: the reference gesture played with the joysticks. */
  onDemo(): void;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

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

export class Ui {
  readonly status: HTMLElement;
  readonly fps: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly trayBtn: HTMLButtonElement;

  constructor(root: HTMLElement, cb: UiCallbacks, opts: { joysticks: boolean }) {
    const header = el('header', { class: 'topbar' });
    header.append(el('h1', {}, ui.title), el('span', { class: 'milestone' }, ui.milestone));
    // Show / hide the instrument tray (Binya, 7/12/2026: to see the field while testing).
    this.trayBtn = el(
      'button',
      {
        class: 'btn tray-toggle',
        id: 'btn-tray',
        'aria-expanded': 'true',
        'aria-controls': 'tray',
        title: ui.trayToggle.hint,
      },
      ui.trayToggle.hide,
    );
    this.trayBtn.addEventListener('click', cb.onToggleTray);
    header.append(this.trayBtn);
    this.fps = el('span', { class: 'fps', 'aria-live': 'off' }, '');
    header.append(this.fps);

    const toggleBtn = el(
      'button',
      { class: 'btn panel-toggle', 'aria-expanded': 'false', 'aria-controls': 'panel' },
      ui.options,
    );
    header.append(toggleBtn);

    const panel = el('aside', { class: 'panel', id: 'panel' });
    // Open at first on a wide screen (tablet, computer), closed on a phone; the « Options »
    // button hides or shows it everywhere (Binya, 8/12/2026).
    if (typeof matchMedia === 'function' && matchMedia('(min-width: 721px)').matches) {
      panel.classList.add('open');
      toggleBtn.setAttribute('aria-expanded', 'true');
    }
    toggleBtn.addEventListener('click', () => {
      const open = panel.classList.toggle('open');
      toggleBtn.setAttribute('aria-expanded', String(open));
    });

    const mkToggle = (id: string, label: string, checked: boolean, fn: (on: boolean) => void) => {
      const wrap = el('label', { class: 'toggle', for: id });
      const input = el('input', { type: 'checkbox', id });
      input.checked = checked;
      input.addEventListener('change', () => fn(input.checked));
      wrap.append(input, el('span', {}, label));
      return wrap;
    };
    const soft = mkToggle('tg-soft', ui.toggles.softTissue, true, () => updateSoft());
    const softT = mkToggle('tg-soft-transparent', ui.toggles.softTissueTransparent, false, () =>
      updateSoft(),
    );
    const updateSoft = () => {
      const on = (soft.querySelector('input') as HTMLInputElement).checked;
      const tr = (softT.querySelector('input') as HTMLInputElement).checked;
      cb.onSoftTissue(!on ? 'hidden' : tr ? 'transparent' : 'opaque');
    };
    panel.append(
      soft,
      softT,
      mkToggle('tg-bone', ui.toggles.boneTransparent, false, cb.onBoneTransparent),
      mkToggle('tg-canal', ui.toggles.canal, false, cb.onCanal),
      mkToggle('tg-landmarks', ui.toggles.landmarks, false, cb.onLandmarks),
      mkToggle('tg-joysticks', ui.toggles.joysticks, opts.joysticks, cb.onJoysticks),
    );
    const reset = el('button', { class: 'btn', id: 'btn-reset' }, ui.resetView);
    reset.addEventListener('click', cb.onResetView);
    const helpBtn = el('button', { class: 'btn', id: 'btn-help' }, ui.help);
    // « Démo du geste »: shows the operator the reference gesture (Binya, 9/12/2026).
    const demoBtn = el('button', { class: 'btn', id: 'btn-demo' }, ui.demo.button);
    demoBtn.addEventListener('click', cb.onDemo);
    panel.append(reset, helpBtn, demoBtn);

    const legend = el('div', { class: 'legend' });
    legend.append(el('h2', {}, ui.legend.title));
    const items: [string, number][] = [
      [ui.legend.softTissue, LABEL_COLORS[Label.SoftTissue] as number],
      [ui.legend.bone, LABEL_COLORS[Label.Cortical] as number],
      [ui.legend.tooth38, LABEL_COLORS[Label.Dentin38] as number],
      [ui.legend.tooth37, LABEL_COLORS[Label.Tooth37] as number],
      [ui.legend.canal, LABEL_COLORS[Label.Canal] as number],
      [ui.legend.lingualNerve, LINGUAL_NERVE_COLOR],
    ];
    const ul = el('ul');
    for (const [text, color] of items) {
      const li = el('li');
      const sw = el('span', { class: 'swatch', 'aria-hidden': 'true' });
      sw.style.background = hex(color);
      li.append(sw, el('span', {}, text));
      ul.append(li);
    }
    legend.append(ul);
    panel.append(legend, el('p', { class: 'warning' }, ui.caseWarning));

    this.status = el('div', { class: 'status', role: 'status' }, ui.loading);

    // Help dialog
    this.overlay = el('div', {
      class: 'overlay',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'help-title',
      hidden: '',
    });
    const box = el('div', { class: 'dialog' });
    box.append(el('h2', { id: 'help-title' }, ui.help));
    const table = el('table');
    const thead = el('tr');
    for (const h of ui.helpHeaders) thead.append(el('th', { scope: 'col' }, h));
    table.append(thead);
    for (const row of ui.helpText) {
      const tr = el('tr');
      row.forEach((c, i) =>
        tr.append(el(i === 0 ? 'th' : 'td', i === 0 ? { scope: 'row' } : {}, c)),
      );
      table.append(tr);
    }
    const close = el('button', { class: 'btn', id: 'btn-help-close' }, ui.close);
    close.addEventListener('click', () => this.showHelp(false));
    helpBtn.addEventListener('click', () => this.showHelp(true));
    this.overlay.addEventListener(
      'click',
      (e) => e.target === this.overlay && this.showHelp(false),
    );
    box.append(table, close);
    this.overlay.append(box);

    root.append(header, panel, this.status, this.overlay);
  }

  /** Reflect whether the instrument tray is shown on its toggle button. */
  setTrayShown(shown: boolean): void {
    this.trayBtn.textContent = shown ? ui.trayToggle.hide : ui.trayToggle.show;
    this.trayBtn.setAttribute('aria-expanded', String(shown));
  }

  /** Uncheck the gingiva toggle (used when an instrument is selected in M1). */
  setSoftTissueHidden(): void {
    const input = document.getElementById('tg-soft') as HTMLInputElement | null;
    if (input && input.checked) input.click();
  }

  showHelp(on: boolean): void {
    if (on) this.overlay.removeAttribute('hidden');
    else this.overlay.setAttribute('hidden', '');
  }

  setStatus(text: string | null, isError = false): void {
    this.status.textContent = text ?? '';
    this.status.hidden = text === null;
    this.status.classList.toggle('error', isError);
  }
}
