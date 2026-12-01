import { createWidgetHost } from './ui/host';
import { BLOCK_ATTR } from './attrs';
import type { WidgetMode, WidgetPosition, WidgetState } from '../types';
import css from './launcher.css?inline';
import { launcherStrings } from './launcher.strings';

/** One feature selector for the widget; feature controllers own their overlays. */
export class WidgetLauncher {
  readonly host = createWidgetHost();
  private readonly launch: HTMLButtonElement;
  private readonly choices: HTMLButtonElement[] = [];
  private readonly strings: ReturnType<typeof launcherStrings>;

  constructor(
    position: WidgetPosition,
    modes: readonly WidgetMode[],
    lang: string,
    onOpen: (mode?: WidgetMode) => void,
    onClose: () => void,
  ) {
    this.strings = launcherStrings(lang);
    this.host.setAttribute('data-ho-widget-root', '');
    this.host.setAttribute(BLOCK_ATTR, '');
    this.host.addEventListener('focus', () => this.launch.focus());
    this.host.tabIndex = -1;
    this.host.style.cssText += `position:fixed;bottom:16px;${position === 'bottom-right' ? 'right' : 'left'}:16px;z-index:2147483002;`;
    const root = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
    const group = document.createElement('div');
    group.className = 'launcher';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', this.strings.title);
    this.launch = document.createElement('button');
    this.launch.type = 'button';
    this.launch.setAttribute('data-role', 'launcher');
    this.launch.addEventListener('click', () =>
      this.launch.getAttribute('aria-expanded') === 'true' ? onClose() : onOpen(),
    );
    group.append(this.launch);
    if (modes.length > 1) {
      for (const mode of modes) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = this.strings[mode];
        button.setAttribute('data-mode', mode);
        button.addEventListener('click', () => onOpen(mode));
        this.choices.push(button);
        group.append(button);
      }
    }
    for (const type of ['keydown', 'keyup', 'keypress']) {
      group.addEventListener(type, (event) => event.stopPropagation());
    }
    root.append(group);
    document.body.append(this.host);
  }

  update(state: WidgetState, opened: boolean): void {
    this.launch.textContent = opened ? this.strings.close : this.strings[state.mode ?? 'capture'];
    this.launch.setAttribute('aria-expanded', String(opened));
    this.launch.disabled = state.status === 'submitting';
    for (const button of this.choices) {
      button.disabled = state.status === 'submitting';
      button.setAttribute('aria-pressed', String(button.getAttribute('data-mode') === state.mode));
    }
  }

  destroy(): void {
    this.host.remove();
  }
}
