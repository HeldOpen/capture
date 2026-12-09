import { createWidgetHost } from '../../shared/ui/host';
import { BLOCK_ATTR, ROOT_ATTR } from '../../shared/attrs';
import { mountOnTop } from '../../shared/top-layer';
import type { Strings } from '../strings';
import css from './styles.css?inline';
import type { WidgetPosition } from '../../types';

export type UiHandlers = {
  onClose(): void;
  onSubmit(note: string, includeBuffer: boolean): void;
  onStartRepro(): void;
  onStopRepro(): void;
};

export type UiView = 'closed' | 'form' | 'recording' | 'submitting' | 'sent' | 'error' | 'failed';
type ViewDetail = { message?: string; hasRepro?: boolean; elapsedMs?: number };

/** The server answers 413 to a longer note and fails the whole capture, so the field stops it. */
const MAX_NOTE_LENGTH = 10000;

const formatElapsedTime = (elapsedMs: number) => {
  const seconds = Math.floor(elapsedMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * Capture form and recording pill, inside one shadow root.
 * Owns DOM state, draft fields and focus. The capture controller owns recording
 * and submission state and chooses the view; handlers report user intent.
 */
export class CaptureUi {
  readonly host: HTMLElement;
  private mounted = false;
  private releaseTopLayer: (() => void) | null = null;
  // Unmount detaches the host while preserving its shadow tree for remounts.
  private built = false;
  private hasRepro = false;
  private view: UiView = 'closed';
  /** Where focus was before the form opened. */
  private returnFocus: Element | null = null;
  private elements!: {
    panel: HTMLElement;
    note: HTMLTextAreaElement;
    include: HTMLInputElement;
    record: HTMLButtonElement;
    submit: HTMLButtonElement;
    cancel: HTMLButtonElement;
    status: HTMLElement;
    pill: HTMLElement;
    pillTime: HTMLElement;
    stop: HTMLButtonElement;
  };

  constructor(
    private readonly options: {
      position: WidgetPosition;
      bottomOffset?: number;
      strings: Strings;
    },
    private readonly handlers: UiHandlers,
  ) {
    this.host = createWidgetHost();
    this.host.setAttribute(ROOT_ATTR, '');
    this.host.setAttribute(BLOCK_ATTR, ''); // the recorder never records the widget itself
    this.host.setAttribute('data-position', options.position);
    // Inline, not in the shadow stylesheet: a host page's own `div { ... }` rule
    // beats :host rules but not inline styles, and these decide where the widget sits.
    this.host.style.cssText += `position:fixed;bottom:${options.bottomOffset ?? 16}px;${options.position === 'bottom-right' ? 'right' : 'left'}:16px;z-index:2147483000;`;
  }

  mount(): void {
    if (this.mounted) {
      return;
    }
    this.mounted = true;
    if (this.built) {
      // Remount after unmount(): the shadow tree is intact, only the host was detached.
      this.releaseTopLayer = mountOnTop(this.host);
      this.setView('closed');
      return;
    }
    this.built = true;
    const strings = this.options.strings;
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);

    const createElement = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      role: string,
      text = '',
    ): HTMLElementTagNameMap[K] => {
      const el = document.createElement(tag);
      el.setAttribute('data-role', role);
      if (text) {
        el.textContent = text;
      }
      return el;
    };

    const panel = createElement('section', 'panel');
    panel.className = 'panel';
    panel.setAttribute('part', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', strings.title);
    const title = document.createElement('h2');
    title.textContent = strings.title;
    const note = createElement('textarea', 'note');
    note.placeholder = strings.notePlaceholder;
    note.setAttribute('aria-label', strings.notePlaceholder);
    note.maxLength = MAX_NOTE_LENGTH;
    const checkLabel = document.createElement('label');
    checkLabel.className = 'check';
    const include = createElement('input', 'include');
    include.type = 'checkbox';
    include.checked = true;
    checkLabel.append(include, document.createTextNode(strings.include));
    const record = createElement('button', 'record', strings.record);
    record.type = 'button';
    record.addEventListener('click', () => this.handlers.onStartRepro());
    const status = createElement('div', 'status');
    status.className = 'status';
    status.setAttribute('aria-live', 'polite');
    const cancel = createElement('button', 'cancel', strings.cancel);
    cancel.type = 'button';
    cancel.addEventListener('click', () => this.handlers.onClose());
    const submit = createElement('button', 'submit', strings.submit);
    submit.type = 'button';
    submit.setAttribute('data-variant', 'primary');
    submit.addEventListener('click', () => this.submit());
    const actions = document.createElement('div');
    actions.className = 'row';
    const formActions = document.createElement('div');
    formActions.className = 'row';
    formActions.append(cancel, submit);
    actions.append(record, formActions);
    panel.append(title, note, checkLabel, status, actions);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.view !== 'submitting') {
        this.handlers.onClose();
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        this.submit();
      }
    });

    const pill = createElement('div', 'pill');
    pill.className = 'pill';
    pill.setAttribute('role', 'group');
    pill.setAttribute('aria-label', strings.recording);
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('aria-hidden', 'true');
    const pillTime = document.createElement('span');
    const stop = createElement('button', 'stop', strings.stop);
    stop.type = 'button';
    stop.addEventListener('click', () => this.handlers.onStopRepro());
    pill.append(dot, document.createTextNode(strings.recording + ' '), pillTime, stop);

    // The shadow boundary retargets key events to the host <div>, so a host
    // page's hotkey handler (which skips inputs and textareas) would fire on
    // every letter typed into the note. Keep typing inside the widget.
    for (const el of [panel, pill]) {
      for (const type of ['keydown', 'keyup', 'keypress']) {
        el.addEventListener(type, (event) => event.stopPropagation());
      }
    }

    root.append(panel, pill);
    this.elements = {
      panel,
      note,
      include,
      record,
      submit,
      cancel,
      status,
      pill,
      pillTime,
      stop,
    };
    this.releaseTopLayer = mountOnTop(this.host);
    this.setView('closed');
  }

  unmount(): void {
    if (!this.mounted) {
      return;
    }
    this.mounted = false;
    this.returnFocus = null;
    this.view = 'closed';
    this.releaseTopLayer?.();
    this.host.remove();
  }

  /** Hides the capture panel while another mode is active. */
  setHidden(hidden: boolean): void {
    this.host.style.display = hidden ? 'none' : '';
  }

  setView(view: UiView, detail: ViewDetail = {}): void {
    if (!this.mounted) {
      return;
    }
    const elements = this.elements;
    const strings = this.options.strings;
    const viewChanged = view !== this.view;
    const previousView = this.view;
    this.view = view;
    if (detail.hasRepro !== undefined) {
      this.hasRepro = detail.hasRepro;
    }

    if (viewChanged && previousView === 'closed') {
      this.returnFocus = this.activeElement();
    }

    const showPanel =
      view === 'form' ||
      view === 'submitting' ||
      view === 'sent' ||
      view === 'error' ||
      view === 'failed';
    elements.panel.hidden = !showPanel;
    elements.pill.hidden = view !== 'recording';

    const submitting = view === 'submitting';
    const sent = view === 'sent';
    // "failed": the server rejected the report for a reason retrying cannot fix.
    const rejected = view === 'failed';
    elements.submit.disabled = submitting || sent || rejected;
    elements.record.disabled = submitting || sent || rejected;
    elements.note.disabled = submitting || sent;
    elements.cancel.disabled = submitting;
    elements.submit.textContent = view === 'error' ? strings.retry : strings.submit;
    elements.record.textContent = this.hasRepro ? strings.recordAgain : strings.record;
    elements.status.removeAttribute('data-tone');
    elements.status.setAttribute(
      'aria-live',
      view === 'error' || rejected ? 'assertive' : 'polite',
    );

    switch (view) {
      case 'closed':
        elements.note.value = '';
        elements.include.checked = true;
        elements.status.textContent = '';
        this.hasRepro = false;
        if (viewChanged) {
          this.restoreFocus();
        }
        break;
      case 'form':
        elements.status.textContent =
          detail.message ?? (this.hasRepro ? strings.reproAttached : '');
        if (viewChanged) {
          elements.note.focus();
        }
        break;
      case 'recording':
        elements.pillTime.textContent = formatElapsedTime(detail.elapsedMs ?? 0);
        // The Record button that was just clicked is now hidden; keep keyboard users in the widget.
        if (viewChanged) {
          elements.stop.focus();
        }
        break;
      case 'submitting':
        elements.status.textContent = strings.sending;
        break;
      case 'sent':
        elements.status.textContent = detail.message ?? strings.sent;
        break;
      case 'failed':
        elements.status.textContent = detail.message ?? strings.errorRejected;
        elements.status.setAttribute('data-tone', 'error');
        if (viewChanged) {
          elements.cancel.focus();
        }
        break;
      case 'error':
        elements.status.textContent = detail.message ?? strings.errorGeneric;
        elements.status.setAttribute('data-tone', 'error');
        // The button that was just clicked was disabled while sending, which drops focus.
        if (viewChanged) {
          elements.submit.focus();
        }
        break;
    }
  }

  /** Save an outside focus target; an already focused widget stays its own target. */
  private activeElement(): Element | null {
    const inside = this.host.shadowRoot?.activeElement;
    if (inside) {
      return this.host;
    }
    const focused = document.activeElement;
    return focused && focused !== document.body ? focused : null;
  }

  private restoreFocus(): void {
    if (!this.mounted) {
      return;
    }
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target instanceof HTMLElement && target.isConnected) {
      target.focus();
    }
  }

  private submit(): void {
    if (this.view === 'submitting' || this.view === 'sent' || this.view === 'failed') {
      return;
    }
    const note = this.elements.note.value.trim();
    if (!note && !this.hasRepro) {
      this.elements.status.textContent = this.options.strings.noteRequired;
      this.elements.status.setAttribute('data-tone', 'error');
      this.elements.note.focus();
      return;
    }
    this.handlers.onSubmit(note, this.elements.include.checked);
  }
}
