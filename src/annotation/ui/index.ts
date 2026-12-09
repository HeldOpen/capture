import { createWidgetHost } from '../../shared/ui/host';
import fieldCss from './field.css?inline';
import { BLOCK_ATTR, ROOT_ATTR } from '../../shared/attrs';
import { mountOnTop } from '../../shared/top-layer';
import type { WidgetPosition } from '../../types';
import { fmt, type AnnotationStrings } from '../pins/strings';
import overlayCss from './overlay.css?inline';
import toolbarCss from './toolbar.css?inline';

export type Tone = 'queued' | 'sent' | 'resolved' | 'wontfix';
export type MarkerView = {
  key: string;
  label: string;
  x: number;
  y: number;
  tone: Tone;
};
export type ListItem = {
  key: string;
  number: string;
  comment: string;
  status: string;
  tone: Tone;
  other?: { path: string; url: string };
};
export type ListGroup = { page: string; items: ListItem[] };
export type Box = { x: number; y: number; w: number; h: number };
export type AnnotationUiHandlers = {
  onPick(): void;
  onSend(): void;
  onToggleList(): void;
  onExit(): void;
  onEndReview(): void;
  onEscape(): void;
  onSave(key: string, comment: string): void;
  onDelete(key: string): void;
  onCancel(): void;
  onMarker(key: string): void;
  onNavigate(url: string): void;
};
export type PopoverView = {
  key: string;
  rect: Box;
  comment: string;
  editable: boolean;
  deletable: boolean;
  status?: string;
};

/** capture.MaxCommentChars: the server refuses a longer comment. */
const MAX_COMMENT_LENGTH = 4000;
const POPOVER_HEIGHT = 180;

function makeHost(position: WidgetPosition | null, zIndex: number, bottomOffset = 16): HTMLElement {
  const element = createWidgetHost();
  element.setAttribute(ROOT_ATTR, '');
  element.setAttribute(BLOCK_ATTR, ''); // never recorded, screenshotted or pinned
  if (position) {
    element.setAttribute('data-position', position);
  }
  // Inline: a host page's `div { … }` beats :host rules, not inline styles.
  element.style.cssText += position
    ? `position:fixed;bottom:${bottomOffset}px;${position === 'bottom-right' ? 'right' : 'left'}:16px;z-index:${zIndex};`
    : `position:fixed;inset:0;pointer-events:none;z-index:${zIndex};`;
  return element;
}

function button(role: string, text: string, onClick: () => void): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.setAttribute('data-role', role);
  control.textContent = text;
  control.addEventListener('click', onClick);
  return control;
}

/** Keys typed in the widget must not reach the host's hotkeys. */
function stopKeys(element: HTMLElement): void {
  for (const type of ['keydown', 'keyup', 'keypress']) {
    element.addEventListener(type, (event) => event.stopPropagation());
  }
}

/** Keeps a badge's centre MARKER_EDGE px inside the viewport; one far off screen stays where it is. */
const MARKER_EDGE = 18;
function clampIn(coordinate: number, size: number): number {
  if (coordinate < -60 || coordinate > size + 60) {
    return coordinate;
  }
  return Math.min(Math.max(coordinate, MARKER_EDGE), Math.max(MARKER_EDGE, size - MARKER_EDGE));
}

const plainKey = (event: KeyboardEvent, key: string) =>
  !event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === key;

/**
 * Annotation mode's DOM: a toolbar host and a
 * full-viewport overlay host whose only pointer targets are markers and the
 * popover. Holds no review state: the controller tells it what to show.
 */
export class AnnotationUi {
  readonly toolbarHost: HTMLElement;
  readonly overlayHost: HTMLElement;
  popoverOpen = false;
  private mounted = false;
  private releaseTopLayer: (() => void)[] = [];
  private returnFocus: Element | null = null;
  private elements!: {
    pick: HTMLButtonElement;
    send: HTMLButtonElement;
    list: HTMLButtonElement;
    status: HTMLElement;
    panel: HTMLElement;
    highlightBox: HTMLElement;
    highlightLabel: HTMLElement;
    markers: HTMLElement;
    popover: HTMLElement;
  };

  constructor(
    private readonly options: {
      position: WidgetPosition;
      bottomOffset?: number;
      strings: AnnotationStrings;
    },
    private readonly handlers: AnnotationUiHandlers,
  ) {
    this.toolbarHost = makeHost(options.position, 2147483001, options.bottomOffset);
    this.overlayHost = makeHost(null, 2147483000);
  }

  mount(): void {
    if (this.mounted) {
      return;
    }
    this.mounted = true;
    const strings = this.options.strings;

    const toolbarRoot = this.toolbarHost.attachShadow({ mode: 'open' });
    const toolbarStyle = document.createElement('style');
    toolbarStyle.textContent = toolbarCss;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('part', 'toolbar');
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', strings.toolbar);
    const pick = button('pick', strings.pick, () => this.handlers.onPick());
    pick.setAttribute('aria-pressed', 'false');
    const send = button('send', fmt(strings.send, { n: 0 }), () => this.handlers.onSend());
    send.setAttribute('data-variant', 'primary');
    send.disabled = true;
    const list = button('toggle-list', strings.list, () => this.handlers.onToggleList());
    list.setAttribute('aria-expanded', 'false');
    const exit = button('exit', '×', () => this.handlers.onExit());
    exit.setAttribute('aria-label', strings.exit);
    exit.title = strings.exit;
    const status = document.createElement('div');
    status.className = 'status';
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('data-role', 'status');
    const panel = document.createElement('section');
    panel.className = 'list';
    panel.setAttribute('data-role', 'list');
    panel.setAttribute('aria-label', strings.list);
    panel.id = 'ho-annotation-list';
    list.setAttribute('aria-controls', panel.id);
    panel.hidden = true;
    bar.append(pick, send, list, exit);
    const wrap = document.createElement('div');
    wrap.style.position = 'relative';
    wrap.append(panel, bar, status);
    wrap.addEventListener('keydown', (event) => {
      if ((event.target as HTMLElement).localName === 'textarea') {
        return;
      }
      if (event.key === 'Escape') {
        this.handlers.onEscape();
      } else if (event.key === 'Enter' && event.shiftKey && (event.metaKey || event.ctrlKey)) {
        this.handlers.onSend();
      } else if (plainKey(event, 'p')) {
        this.handlers.onPick();
      } else if (plainKey(event, 'l')) {
        this.handlers.onToggleList();
      }
    });
    stopKeys(wrap);
    toolbarRoot.append(toolbarStyle, wrap);

    const overlayRoot = this.overlayHost.attachShadow({ mode: 'open' });
    const overlayStyle = document.createElement('style');
    overlayStyle.textContent = overlayCss;
    const highlightBox = document.createElement('div');
    highlightBox.className = 'hl';
    highlightBox.hidden = true;
    const highlightLabel = document.createElement('div');
    highlightLabel.className = 'hl-label';
    highlightLabel.hidden = true;
    const markers = document.createElement('div');
    const popover = document.createElement('section');
    popover.className = 'pop';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', strings.comment);
    popover.hidden = true;
    stopKeys(popover);
    // The comment field lives in the page's light DOM (slotted here): a host's window-level
    // hotkeys (j/k, vim-style) skip text fields by event.target, and a textarea inside a
    // shadow root is retargeted to its host, which looks like a non-field.
    const slot = document.createElement('slot');
    slot.name = 'comment';
    popover.append(slot);
    overlayRoot.append(overlayStyle, highlightBox, highlightLabel, markers, popover);

    this.elements = {
      pick,
      send,
      list,
      status,
      panel,
      highlightBox,
      highlightLabel,
      markers,
      popover,
    };
    this.attach();
  }

  /** Detaches both hosts, keeping their state, until resume(). */
  suspend(): void {
    this.detach();
  }

  resume(): void {
    this.attach();
  }

  unmount(): void {
    if (!this.mounted) {
      return;
    }
    this.mounted = false;
    this.detach();
  }

  private attach(): void {
    this.releaseTopLayer = [this.overlayHost, this.toolbarHost].map(mountOnTop);
  }

  private detach(): void {
    for (const release of this.releaseTopLayer) {
      release();
    }
    this.releaseTopLayer = [];
    this.toolbarHost.remove();
    this.overlayHost.remove();
  }

  private field(): HTMLTextAreaElement | null {
    return this.overlayHost.querySelector('textarea');
  }

  private removeField(): void {
    this.field()?.remove();
  }

  /** True for anything inside either host, through shadow boundaries. */
  isOwn(target: EventTarget | null): boolean {
    let node = target as Node | null;
    while (node) {
      if (node === this.toolbarHost || node === this.overlayHost) {
        return true;
      }
      node = node.parentNode ?? (node as ShadowRoot).host ?? null;
    }
    return false;
  }

  setPicking(on: boolean): void {
    this.elements.pick.setAttribute('aria-pressed', String(on));
    if (on) {
      this.setStatus(this.options.strings.pickHint, 'info');
    } else {
      this.highlight(null, '', false);
    }
  }

  highlight(rect: Box | null, label: string, refused: boolean): void {
    const { highlightBox, highlightLabel } = this.elements;
    highlightBox.hidden = highlightLabel.hidden = !rect;
    if (!rect) {
      return;
    }
    highlightBox.toggleAttribute('data-refused', refused);
    Object.assign(highlightBox.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.w}px`,
      height: `${rect.h}px`,
    });
    highlightLabel.textContent = label;
    const below = rect.y + rect.h + 4;
    Object.assign(highlightLabel.style, {
      left: `${Math.max(4, rect.x)}px`,
      top: `${below + 20 > window.innerHeight ? Math.max(4, rect.y - 22) : below}px`,
    });
  }

  setCounts(queued: number, sending: boolean): void {
    const strings = this.options.strings;
    this.elements.send.textContent = sending ? strings.sending : fmt(strings.send, { n: queued });
    this.elements.send.disabled = sending || queued === 0;
  }

  setStatus(text: string, tone: 'info' | 'error'): void {
    const element = this.elements.status;
    element.textContent = text;
    element.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
    if (tone === 'error') {
      element.setAttribute('data-tone', 'error');
    } else {
      element.removeAttribute('data-tone');
    }
  }

  setMarkers(markers: MarkerView[]): void {
    const strings = this.options.strings;
    this.elements.markers.replaceChildren(
      ...markers.map((marker) => {
        const control = button('marker', marker.label, () => this.handlers.onMarker(marker.key));
        control.className = 'marker';
        control.setAttribute('data-tone', marker.tone);
        control.setAttribute(
          'aria-label',
          marker.tone === 'queued' ? strings.queuedPin : fmt(strings.pinLabel, { n: marker.label }),
        );
        control.style.left = `${clampIn(marker.x, document.documentElement.clientWidth)}px`;
        control.style.top = `${clampIn(marker.y, window.innerHeight)}px`;
        return control;
      }),
    );
  }

  openPopover(view: PopoverView): void {
    const strings = this.options.strings;
    const popover = this.elements.popover;
    if (!this.popoverOpen) {
      this.returnFocus = this.activeElement();
    }
    popover.replaceChildren(...Array.from(popover.querySelectorAll('slot')));
    this.removeField();
    if (view.editable) {
      const commentField = document.createElement('textarea');
      commentField.slot = 'comment';
      // Keep this light-DOM field inline so host textarea rules cannot override it.
      const fieldSheet = new CSSStyleSheet();
      fieldSheet.insertRule(fieldCss);
      commentField.style.cssText = (fieldSheet.cssRules[0] as CSSStyleRule).style.cssText;
      commentField.setAttribute('aria-label', strings.comment);
      commentField.placeholder = strings.commentPlaceholder;
      commentField.maxLength = MAX_COMMENT_LENGTH;
      commentField.value = view.comment;
      const save = () => {
        const text = commentField.value.trim();
        if (text) {
          this.handlers.onSave(view.key, text);
        } else {
          commentField.focus();
        }
      };
      stopKeys(commentField);
      commentField.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          save();
        } else if (event.key === 'Escape') {
          this.handlers.onCancel();
        }
      });
      const row = document.createElement('div');
      row.className = 'row';
      if (view.deletable) {
        row.append(button('delete', strings.delete, () => this.handlers.onDelete(view.key)));
      }
      const saveButton = button('save', strings.save, save);
      saveButton.setAttribute('data-variant', 'primary');
      row.append(
        button('cancel', strings.cancel, () => this.handlers.onCancel()),
        saveButton,
      );
      this.overlayHost.append(commentField);
      popover.append(row);
    } else {
      const text = document.createElement('p');
      text.className = 'ro';
      text.textContent = view.comment;
      const status = document.createElement('p');
      status.className = 'meta';
      status.textContent = view.status ?? '';
      const close = button('cancel', strings.close, () => this.handlers.onCancel());
      close.addEventListener(
        'keydown',
        (event) => event.key === 'Escape' && this.handlers.onCancel(),
      );
      popover.append(text, status, close);
    }
    popover.hidden = false;
    this.popoverOpen = true;
    const width = Math.min(320, window.innerWidth - 16);
    const left = Math.min(Math.max(8, view.rect.x), window.innerWidth - width - 8);
    const below = view.rect.y + view.rect.h + 8;
    const top =
      below + POPOVER_HEIGHT > window.innerHeight
        ? Math.max(8, view.rect.y - POPOVER_HEIGHT - 8)
        : below;
    Object.assign(popover.style, { left: `${left}px`, top: `${top}px` });
    // Focus trap: Tab cycles inside the popover.
    popover.onkeydown = (event) => {
      if (event.key !== 'Tab') {
        return;
      }
      const focusableElements = Array.from(popover.querySelectorAll<HTMLElement>('button'));
      const field = this.field();
      if (field) {
        focusableElements.unshift(field);
      }
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      const active = this.overlayHost.shadowRoot?.activeElement ?? document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    (this.field() ?? (popover.querySelector('button') as HTMLElement | null))?.focus();
  }

  closePopover(): void {
    if (!this.popoverOpen) {
      return;
    }
    this.elements.popover.hidden = true;
    this.popoverOpen = false;
    this.removeField();
    const previousFocus = this.returnFocus;
    this.returnFocus = null;
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
      previousFocus.focus();
    }
  }

  setList(groups: ListGroup[], open: boolean): void {
    const strings = this.options.strings;
    const panel = this.elements.panel;
    panel.hidden = !open;
    this.elements.list.setAttribute('aria-expanded', String(open));
    if (!open) {
      return;
    }
    const end = button('end', strings.endReview, () => this.handlers.onEndReview());
    if (groups.length === 0) {
      const emptyMessage = document.createElement('p');
      emptyMessage.textContent = strings.empty;
      panel.replaceChildren(emptyMessage, end);
      return;
    }
    panel.replaceChildren(
      ...groups.map((group) => {
        const section = document.createElement('div');
        const heading = document.createElement('h3');
        heading.textContent = group.page;
        section.append(heading);
        for (const pin of group.items) {
          const item = document.createElement('div');
          item.className = 'item';
          item.setAttribute('data-tone', pin.tone);
          const title = document.createElement('div');
          title.textContent = pin.number ? `${pin.number} ${pin.comment}` : pin.comment;
          const meta = document.createElement('div');
          meta.className = 'meta';
          meta.textContent = pin.status;
          item.append(title, meta);
          if (pin.other) {
            const url = pin.other.url;
            item.append(
              button('goto', fmt(strings.onOtherPage, { path: pin.other.path }), () =>
                this.handlers.onNavigate(url),
              ),
            );
          }
          section.append(item);
        }
        return section;
      }),
      end,
    );
  }

  /** Moves focus to the toolbar, remembering where it was for takeReturnFocus(). */
  focusToolbar(): void {
    this.returnFocus = this.activeElement();
    this.elements.pick.focus();
  }

  /** Where focus was before annotate started, for the controller's exit. */
  takeReturnFocus(): Element | null {
    const previousFocus = this.returnFocus;
    this.returnFocus = null;
    return previousFocus;
  }

  private activeElement(): Element | null {
    return (
      this.overlayHost.shadowRoot?.activeElement ??
      this.toolbarHost.shadowRoot?.activeElement ??
      document.activeElement
    );
  }
}
