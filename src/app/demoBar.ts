import ui from '../../content/ui.json';
import type { DemoStep } from '../demo/types';
import type { DemoState } from '../demo/DemoPlayer';

export interface DemoBarCallbacks {
  onPlayPause(): void;
  /** Go to step `k` (0-based): the page reloads with `?demo=1&step=k`. */
  onStep(k: number): void;
  onSpeed(fast: boolean): void;
  onQuit(): void;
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

/**
 * Caption banner of the « Démo du geste »: the step's title, caption and source, the controls
 * (play / pause, previous / next step, speed ×4, quit) and the reason when a step stalls.
 */
export class DemoBar {
  readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly caption: HTMLElement;
  private readonly source: HTMLElement;
  private readonly note: HTMLElement;
  private readonly play: HTMLButtonElement;
  private readonly prev: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly speed: HTMLButtonElement;
  private shown = '';

  constructor(
    parent: HTMLElement,
    private readonly steps: DemoStep[],
    /** Step the demo was opened at (the buttons count from it, also during the replay). */
    private readonly start: number,
    cb: DemoBarCallbacks,
  ) {
    this.root = el('section', { class: 'demo-bar', id: 'demo-bar', 'aria-live': 'polite' });
    this.title = el('h2', { id: 'demo-title' });
    this.caption = el('p', { id: 'demo-caption' });
    this.source = el('p', { class: 'demo-source', id: 'demo-source' });
    this.note = el('p', { class: 'demo-note', id: 'demo-note', hidden: '' });
    const row = el('div', { class: 'demo-controls' });
    // On phones the buttons show a short label (CSS), so that the field stays visible.
    const btn = (id: string, long: string, short: string) => {
      const b = el('button', { class: 'btn', id, 'aria-label': long, title: long });
      b.append(el('span', { class: 'long' }, long), el('span', { class: 'short' }, short));
      return b;
    };
    this.prev = btn('demo-prev', ui.demo.previous, ui.demo.short.previous);
    this.play = el('button', { class: 'btn', id: 'demo-play' }, ui.demo.pause);
    this.next = btn('demo-next', ui.demo.next, ui.demo.short.next);
    this.speed = btn('demo-speed', ui.demo.speed, ui.demo.short.speed);
    this.speed.setAttribute('aria-pressed', 'false');
    const quit = btn('demo-quit', ui.demo.quit, ui.demo.short.quit);
    this.prev.addEventListener('click', () => cb.onStep(this.start - 1));
    this.next.addEventListener('click', () => cb.onStep(this.start + 1));
    this.play.addEventListener('click', cb.onPlayPause);
    this.speed.addEventListener('click', () => {
      const fast = this.speed.getAttribute('aria-pressed') !== 'true';
      this.speed.setAttribute('aria-pressed', String(fast));
      cb.onSpeed(fast);
    });
    quit.addEventListener('click', cb.onQuit);
    row.append(this.prev, this.play, this.next, this.speed, quit);
    this.root.append(this.title, this.caption, this.source, this.note, row);
    parent.append(this.root);
    this.showStep(start);
    this.prev.disabled = start <= 0;
    this.next.disabled = start >= steps.length - 1;
  }

  /** Reflect the player's state (called every frame; touches the DOM only on change). */
  update(s: DemoState): void {
    const key = `${s.step}|${s.status}|${s.why ?? ''}|${s.note ?? ''}`;
    if (key === this.shown) return;
    this.shown = key;
    this.showStep(s.step, s.note);
    this.play.textContent = s.status === 'playing' ? ui.demo.pause : ui.demo.play;
    this.play.disabled = s.status === 'done' || s.status === 'stalled';
    const note =
      s.status === 'stalled'
        ? ui.demo.stalled.replace('{why}', s.why ?? '')
        : s.status === 'done'
          ? ui.demo.done
          : '';
    this.note.textContent = note;
    this.note.hidden = !note;
    this.note.classList.toggle('warn', s.status === 'stalled');
  }

  remove(): void {
    this.root.remove();
  }

  /** `note`: why the step had nothing to do, shown in place of its caption. */
  private showStep(k: number, note?: string): void {
    const st = this.steps[Math.min(k, this.steps.length - 1)];
    if (!st) return;
    this.title.textContent = st.title;
    this.caption.textContent = note ?? st.caption;
    this.source.textContent = `Source : ${st.source}`;
  }
}
