import { createWidgetHost } from './ui/host';
import { BLOCK_ATTR, WIDGET_ROOT_ATTR } from './attrs';
import type { ChatLauncher, WidgetMode, WidgetPosition, WidgetState } from '../types';
import css from './launcher.css?inline';
import { launcherStrings } from './launcher.strings';
import { createChatIcon } from './chat-icon';
import { createRing } from './ring';
import { mountOnTop } from './top-layer';
import { keepKeysInside } from './ui/keys';

/** Height of one menu item; one more of it covers the menu's padding, offset and shadow. */
const MENU_ITEM_PX = 40;

/** One feature selector for the widget; feature controllers own their overlays. */
export class WidgetLauncher {
  readonly host = createWidgetHost();
  private readonly trigger: HTMLButtonElement;
  /** Visible text beside the ring; only an embedded launcher has one. */
  private readonly label: HTMLSpanElement | null = null;
  private readonly menu: HTMLElement | null = null;
  private readonly items: HTMLButtonElement[] = [];
  /** The separate chat button of the `bubble` style. */
  private readonly bubble: HTMLButtonElement | null = null;
  private readonly chatOnly: boolean;
  /** The button focus returns to when the host element is focused. */
  private focusTarget: HTMLButtonElement | null = null;
  private readonly strings: ReturnType<typeof launcherStrings>;
  /** What the trigger and its menu offer: everything but a chat with its own bubble. */
  private readonly modes: readonly WidgetMode[];
  private readonly closeOnOutsidePress = (event: Event) => {
    if (!event.composedPath().includes(this.host)) {
      this.setMenuOpen(false);
    }
  };
  /** Inline in the host page rather than floating in a corner. */
  readonly embedded: boolean;
  private releaseTopLayer: (() => void) | null = null;
  private widgetOpen = false;
  /** The open widget is the chat of the separate bubble. */
  private bubbleOpen = false;
  private menuOpen = false;
  private unread = false;

  constructor(
    position: WidgetPosition,
    modes: readonly WidgetMode[],
    lang: string,
    onOpen: (mode?: WidgetMode) => void,
    onClose: () => void,
    container: Element | null = null,
    chatStyle: ChatLauncher = 'menu',
  ) {
    this.embedded = container !== null;
    this.strings = launcherStrings(lang);
    this.chatOnly = modes.length === 1 && modes[0] === 'chat';
    const separate = chatStyle === 'bubble' && modes.includes('chat') && !this.chatOnly;
    this.modes = separate ? modes.filter((mode) => mode !== 'chat') : modes;
    this.host.setAttribute(WIDGET_ROOT_ATTR, '');
    this.host.setAttribute(BLOCK_ATTR, '');
    // A focus event from inside the shadow tree is retargeted to the host, so only
    // redirect when the host itself took focus.
    this.host.addEventListener('focus', (event) => {
      if (event.composedPath()[0] === this.host) {
        (this.focusTarget ?? this.trigger).focus();
      }
    });
    this.host.setAttribute('data-position', position);
    this.host.tabIndex = -1;
    if (container) {
      this.host.setAttribute('data-embedded', '');
      this.host.style.cssText += 'display:inline-block;position:relative;';
    } else {
      this.host.style.cssText += `position:fixed;bottom:16px;${position === 'bottom-right' ? 'right' : 'left'}:16px;z-index:2147483002;`;
    }
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
    const group = document.createElement('div');
    group.className = 'launcher';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', this.chatOnly ? this.strings.chat : this.strings.title);

    this.trigger = this.buildButton('launcher', this.chatOnly ? createChatIcon() : createRing());
    this.label = this.trigger.querySelector('[part=label]');
    // With a bubble beside it, the trigger must name its feature: the open one may be chat.
    const only = this.chatOnly || separate ? this.modes[0] : undefined;
    this.trigger.addEventListener('click', () => {
      if (this.widgetOpen && !this.bubbleOpen) {
        onClose();
      } else if (this.menu) {
        this.setMenuOpen(!this.menuOpen);
      } else if (only) {
        onOpen(only);
      } else {
        onOpen();
      }
    });

    if (this.modes.length > 1) {
      this.menu = this.buildMenu(onOpen);
      this.trigger.setAttribute('aria-haspopup', 'menu');
      this.trigger.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          this.setMenuOpen(true);
          this.items[0]?.focus();
        }
      });
      group.append(this.menu);
      document.addEventListener('pointerdown', this.closeOnOutsidePress);
    }
    group.append(this.trigger);
    if (separate) {
      this.bubble = this.buildButton('chat-launcher', createChatIcon());
      this.bubble.addEventListener('click', () => {
        if (this.bubbleOpen) {
          onClose();
        } else {
          onOpen('chat');
        }
      });
      group.append(this.bubble);
    }
    keepKeysInside(group);
    root.append(group);
    if (container) {
      container.append(this.host);
    } else {
      this.releaseTopLayer = mountOnTop(this.host);
    }
    this.render();
  }

  update(state: WidgetState, opened: boolean): void {
    this.widgetOpen = opened;
    this.bubbleOpen = this.bubble !== null && opened && state.mode === 'chat';
    if (opened) {
      this.menuOpen = false;
    }
    const busy = state.status === 'submitting';
    this.trigger.disabled = busy;
    if (this.bubble) {
      this.bubble.disabled = busy;
    }
    for (const item of this.items) {
      item.disabled = busy;
      item.setAttribute('aria-checked', String(item.getAttribute('data-mode') === state.mode));
    }
    this.render();
  }

  setUnread(unread: boolean): void {
    this.unread = unread;
    this.render();
  }

  destroy(): void {
    document.removeEventListener('pointerdown', this.closeOnOutsidePress);
    this.releaseTopLayer?.();
    this.host.remove();
  }

  private buildButton(role: string, icon: SVGSVGElement): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-role', role);
    button.setAttribute('part', role);
    button.append(icon);
    button.addEventListener('focus', () => {
      this.focusTarget = button;
    });
    if (this.embedded) {
      const label = document.createElement('span');
      label.setAttribute('part', 'label');
      button.append(label);
      button.toggleAttribute('data-labelled', true);
    }
    return button;
  }

  private buildMenu(onOpen: (mode?: WidgetMode) => void): HTMLElement {
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('part', 'menu');
    menu.setAttribute('data-role', 'menu');
    menu.setAttribute('aria-label', this.strings.title);
    for (const mode of this.modes) {
      const item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('part', 'menu-item');
      item.setAttribute('data-mode', mode);
      item.textContent = this.strings[mode];
      item.addEventListener('click', () => {
        this.setMenuOpen(false);
        onOpen(mode);
      });
      this.items.push(item);
      menu.append(item);
    }
    menu.addEventListener('keydown', (event) => this.moveInMenu(event));
    return menu;
  }

  private moveInMenu(event: KeyboardEvent): void {
    const current = this.items.findIndex((item) => item === this.host.shadowRoot!.activeElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      this.setMenuOpen(false);
      if (event.key === 'Escape') {
        this.trigger.focus();
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.items[(current + step + this.items.length) % this.items.length]?.focus();
    }
  }

  private setMenuOpen(open: boolean): void {
    if (open !== this.menuOpen) {
      this.menuOpen = open;
      if (open) {
        this.placeMenu();
      }
      this.render();
    }
  }

  /** Open toward the side of the viewport with room, so an embedded launcher near either edge still works. */
  private placeMenu(): void {
    const roomBelow = window.innerHeight - this.host.getBoundingClientRect().bottom;
    const needed = (this.items.length + 1) * MENU_ITEM_PX;
    this.menu?.setAttribute('data-side', roomBelow > needed ? 'below' : 'above');
  }

  /** While the menu or the widget is open the ring stays closed: it is the held-open state. */
  private render(): void {
    const engaged = (this.widgetOpen && !this.bubbleOpen) || this.menuOpen;
    if (this.menu) {
      this.menu.hidden = !this.menuOpen;
    }
    this.trigger.toggleAttribute('data-engaged', engaged);
    this.trigger.setAttribute('aria-expanded', String(engaged));
    const name = this.triggerLabel();
    // The dot sits on the chat bubble, or without one on the trigger and the menu's chat item.
    this.setName(this.trigger, name, this.unread && !this.bubble);
    if (this.label) {
      this.label.textContent = name;
    }
    if (this.bubble) {
      const bubbleName = this.bubbleOpen ? this.strings.close : this.strings.chat;
      this.bubble.setAttribute('aria-expanded', String(this.bubbleOpen));
      this.setName(this.bubble, bubbleName, this.unread);
      const label = this.bubble.querySelector('[part=label]');
      if (label) {
        label.textContent = bubbleName;
      }
    }
    const item = this.items.find((entry) => entry.getAttribute('data-mode') === 'chat');
    if (item) {
      this.setName(item, this.strings.chat, this.unread);
    }
  }

  private setName(button: HTMLButtonElement, name: string, unread: boolean): void {
    button.toggleAttribute('data-unread', unread);
    button.setAttribute('aria-label', unread ? `${name}, ${this.strings.unread}` : name);
  }

  private triggerLabel(): string {
    if (this.widgetOpen && !this.bubbleOpen) {
      return this.strings.close;
    }
    if (this.chatOnly) {
      return this.strings.chat;
    }
    if (this.embedded) {
      return this.strings.leave;
    }
    return this.menu ? this.strings.title : this.strings[this.modes[0] ?? 'capture'];
  }
}
