import { createWidgetHost } from './ui/host';
import { BLOCK_ATTR, WIDGET_ROOT_ATTR } from './attrs';
import type { WidgetMode, WidgetPosition, WidgetState } from '../types';
import css from './launcher.css?inline';
import { launcherStrings } from './launcher.strings';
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
  private readonly strings: ReturnType<typeof launcherStrings>;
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
  private menuOpen = false;

  constructor(
    position: WidgetPosition,
    modes: readonly WidgetMode[],
    lang: string,
    onOpen: (mode?: WidgetMode) => void,
    onClose: () => void,
    container: Element | null = null,
  ) {
    this.embedded = container !== null;
    this.strings = launcherStrings(lang);
    this.modes = modes;
    this.host.setAttribute(WIDGET_ROOT_ATTR, '');
    this.host.setAttribute(BLOCK_ATTR, '');
    // A focus event from inside the shadow tree is retargeted to the host, so only
    // redirect when the host itself took focus.
    this.host.addEventListener('focus', (event) => {
      if (event.composedPath()[0] === this.host) {
        this.trigger.focus();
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
    group.setAttribute('aria-label', this.strings.title);

    this.trigger = document.createElement('button');
    this.trigger.type = 'button';
    this.trigger.setAttribute('data-role', 'launcher');
    this.trigger.setAttribute('part', 'launcher');
    this.trigger.append(createRing());
    if (this.embedded) {
      this.label = document.createElement('span');
      this.label.setAttribute('part', 'label');
      this.trigger.append(this.label);
      this.trigger.toggleAttribute('data-labelled', true);
    }
    this.trigger.addEventListener('click', () => {
      if (this.widgetOpen) {
        onClose();
      } else if (this.menu) {
        this.setMenuOpen(!this.menuOpen);
      } else {
        onOpen();
      }
    });

    if (modes.length > 1) {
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
    if (opened) {
      this.menuOpen = false;
    }
    const busy = state.status === 'submitting';
    this.trigger.disabled = busy;
    for (const item of this.items) {
      item.disabled = busy;
      item.setAttribute('aria-checked', String(item.getAttribute('data-mode') === state.mode));
    }
    this.render();
  }

  destroy(): void {
    document.removeEventListener('pointerdown', this.closeOnOutsidePress);
    this.releaseTopLayer?.();
    this.host.remove();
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
    const engaged = this.widgetOpen || this.menuOpen;
    if (this.menu) {
      this.menu.hidden = !this.menuOpen;
    }
    this.trigger.toggleAttribute('data-engaged', engaged);
    this.trigger.setAttribute('aria-expanded', String(engaged));
    const name = this.triggerLabel();
    this.trigger.setAttribute('aria-label', name);
    if (this.label) {
      this.label.textContent = name;
    }
  }

  private triggerLabel(): string {
    if (this.widgetOpen) {
      return this.strings.close;
    }
    if (this.embedded) {
      return this.strings.leave;
    }
    return this.menu ? this.strings.title : this.strings[this.modes[0] ?? 'capture'];
  }
}
