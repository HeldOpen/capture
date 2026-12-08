import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetMode, WidgetState } from '../types';
import { WidgetLauncher } from './launcher';
import css from './launcher.css?inline';

const idle: WidgetState = { mode: null, status: 'idle' };

function mount(modes: readonly WidgetMode[], container: Element | null = null) {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const launcher = new WidgetLauncher('bottom-left', modes, 'en', onOpen, onClose, container);
  const root = launcher.host.shadowRoot!;
  return {
    launcher,
    onOpen,
    onClose,
    trigger: root.querySelector<HTMLButtonElement>('[data-role=launcher]')!,
    menu: root.querySelector<HTMLElement>('[data-role=menu]'),
    items: [...root.querySelectorAll<HTMLButtonElement>('[data-mode]')],
    focused: () => root.activeElement,
  };
}

const press = (target: Element, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true }));

afterEach(() => {
  document.body.replaceChildren();
});

describe('WidgetLauncher with one feature', () => {
  it('opens the feature on click and closes it on the next click', () => {
    const { launcher, onOpen, onClose, trigger, menu } = mount(['capture']);
    expect(menu).toBeNull();
    trigger.click();
    expect(onOpen).toHaveBeenCalledWith();
    launcher.update({ mode: 'capture', status: 'idle' }, true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    trigger.click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('names the trigger after the feature it opens', () => {
    const { trigger } = mount(['annotation']);
    expect(trigger.getAttribute('aria-label')).toBe('Annotate page');
  });

  it('is disabled while a report is submitting', () => {
    const { launcher, trigger } = mount(['capture']);
    launcher.update({ mode: 'capture', status: 'submitting' }, true);
    expect(trigger.disabled).toBe(true);
  });
});

describe('WidgetLauncher with two features', () => {
  it('opens a menu on click instead of opening a feature', () => {
    const { onOpen, trigger, menu } = mount(['capture', 'annotation']);
    expect(menu!.hidden).toBe(true);
    trigger.click();
    expect(menu!.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens the chosen feature and hides the menu', () => {
    const { onOpen, trigger, menu, items } = mount(['capture', 'annotation']);
    trigger.click();
    items[1]!.click();
    expect(onOpen).toHaveBeenCalledWith('annotation');
    expect(menu!.hidden).toBe(true);
  });

  it('moves focus with the arrow keys and returns it to the trigger on Escape', () => {
    const { trigger, items, focused } = mount(['capture', 'annotation']);
    press(trigger, 'ArrowUp');
    expect(focused()).toBe(items[0]);
    press(items[0]!, 'ArrowDown');
    expect(focused()).toBe(items[1]);
    press(items[1]!, 'ArrowDown');
    expect(focused()).toBe(items[0]);
    press(items[0]!, 'Escape');
    expect(focused()).toBe(trigger);
  });

  it('closes the menu on an outside pointer press, and stops listening once destroyed', () => {
    const { launcher, trigger, menu } = mount(['capture', 'annotation']);
    trigger.click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu!.hidden).toBe(true);
    launcher.destroy();
    expect(() =>
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
    ).not.toThrow();
  });

  it('keeps the ring closed while the menu or the widget is open', () => {
    const { launcher, trigger } = mount(['capture', 'annotation']);
    expect(trigger.hasAttribute('data-engaged')).toBe(false);
    trigger.click();
    expect(trigger.hasAttribute('data-engaged')).toBe(true);
    launcher.update(idle, false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(trigger.hasAttribute('data-engaged')).toBe(false);
    launcher.update({ mode: 'capture', status: 'idle' }, true);
    expect(trigger.hasAttribute('data-engaged')).toBe(true);
  });
});

describe('WidgetLauncher embedded in the page', () => {
  it('renders inline inside the container instead of floating over the page', () => {
    const slot = document.createElement('nav');
    document.body.append(slot);
    const { launcher } = mount(['capture'], slot);
    expect(launcher.host.parentElement).toBe(slot);
    expect(launcher.host.style.position).not.toBe('fixed');
    expect(launcher.host.hasAttribute('data-embedded')).toBe(true);
  });

  it('shows a visible "Leave feedback" label that is also its accessible name', () => {
    const slot = document.createElement('nav');
    document.body.append(slot);
    const { launcher, trigger } = mount(['capture', 'annotation'], slot);
    expect(trigger.querySelector('[part=label]')!.textContent).toBe('Leave feedback');
    expect(trigger.getAttribute('aria-label')).toBe('Leave feedback');
    launcher.update({ mode: 'capture', status: 'idle' }, true);
    expect(trigger.querySelector('[part=label]')!.textContent).toBe('Close');
    expect(trigger.getAttribute('aria-label')).toBe('Close');
  });

  it('labels a single-feature embedded launcher the same way', () => {
    const slot = document.createElement('nav');
    document.body.append(slot);
    const { trigger } = mount(['annotation'], slot);
    expect(trigger.querySelector('[part=label]')!.textContent).toBe('Leave feedback');
  });

  it('keeps the floating launcher a bare ring with a text-free button', () => {
    const { trigger } = mount(['capture']);
    expect(trigger.querySelector('[part=label]')).toBeNull();
    expect(trigger.getAttribute('aria-label')).toBe('Report a problem');
  });

  it('floats at the chosen corner when there is no container', () => {
    const { launcher } = mount(['capture']);
    expect(launcher.host.parentElement).toBe(document.body);
    expect(launcher.host.style.position).toBe('fixed');
    expect(launcher.host.hasAttribute('data-embedded')).toBe(false);
  });

  it('opens its menu downward when there is room below and upward when there is not', () => {
    const { launcher, trigger, menu } = mount(['capture', 'annotation']);
    const rect = (bottom: number) =>
      vi.spyOn(launcher.host, 'getBoundingClientRect').mockReturnValue({ bottom } as DOMRect);
    rect(100);
    trigger.click();
    expect(menu!.getAttribute('data-side')).toBe('below');
    trigger.click();
    rect(window.innerHeight);
    trigger.click();
    expect(menu!.getAttribute('data-side')).toBe('above');
  });
});

describe('launcher styles', () => {
  it('skips the ring motion for people who prefer reduced motion', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});

describe('WidgetLauncher with chat', () => {
  const mountChat = (
    modes: readonly WidgetMode[],
    style: 'menu' | 'bubble' = 'menu',
    container: Element | null = null,
  ) => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const launcher = new WidgetLauncher(
      'bottom-right',
      modes,
      'en',
      onOpen,
      onClose,
      container,
      style,
    );
    const root = launcher.host.shadowRoot!;
    const all = () => [...root.querySelectorAll('button')];
    return { launcher, onOpen, onClose, root, all };
  };

  it('is a single chat bubble when chat is all there is', () => {
    const { launcher, onOpen, onClose, root, all } = mountChat(['chat']);
    expect(all()).toHaveLength(1);
    expect(all()[0]!.getAttribute('aria-label')).toBe('Chat');
    expect(root.querySelector('[part=ring], [role=menu]')).toBeNull();
    expect(root.querySelector('[part=chat-icon]')).not.toBeNull();
    all()[0]!.click();
    expect(onOpen).toHaveBeenCalledWith('chat');
    launcher.update({ mode: 'chat', status: 'idle' }, true);
    all()[0]!.click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('tracks which of the two buttons is open', () => {
    const { launcher, onOpen, onClose, all } = mountChat(['capture', 'chat'], 'bubble');
    const [feedback, chat] = all();
    launcher.update({ mode: 'chat', status: 'idle' }, true);
    expect(chat!.getAttribute('aria-expanded')).toBe('true');
    expect(feedback!.getAttribute('aria-expanded')).toBe('false');
    feedback!.click();
    expect(onOpen).toHaveBeenLastCalledWith('capture');
    chat!.click();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('marks unread on the bubble', () => {
    const { launcher, all } = mountChat(['capture', 'chat'], 'bubble');
    launcher.setUnread(true);
    const [feedback, chat] = all();
    expect(chat!.hasAttribute('data-unread')).toBe(true);
    expect(chat!.getAttribute('aria-label')).toBe('Chat, new message');
    expect(feedback!.hasAttribute('data-unread')).toBe(false);
  });

  it('marks unread on the trigger and the menu item', () => {
    const { launcher, root } = mountChat(['capture', 'chat']);
    launcher.setUnread(true);
    const trigger = root.querySelector('[data-role=launcher]')!;
    const item = root.querySelector('[data-mode=chat]')!;
    expect(trigger.getAttribute('aria-label')).toBe('Feedback, new message');
    expect(item.textContent).toBe('Chat');
    expect(item.getAttribute('aria-label')).toBe('Chat, new message');
    expect(item.hasAttribute('data-unread')).toBe(true);
    launcher.setUnread(false);
    expect(item.hasAttribute('data-unread')).toBe(false);
    expect(trigger.getAttribute('aria-label')).toBe('Feedback');
  });

  it('returns focus to the button that had it', () => {
    const { launcher, root, all } = mountChat(['capture', 'chat'], 'bubble');
    all()[1]!.focus();
    all()[1]!.blur();
    launcher.host.focus();
    expect(root.activeElement).toBe(all()[1]);
  });

  it('opens a three-item menu upward when only two would fit below', () => {
    const { launcher, root, all } = mountChat(['capture', 'annotation', 'chat']);
    vi.spyOn(launcher.host, 'getBoundingClientRect').mockReturnValue({
      bottom: window.innerHeight - 140,
    } as DOMRect);
    all().at(-1)!.click();
    expect(root.querySelector('[role=menu]')!.getAttribute('data-side')).toBe('above');
  });

  it('renders both styles inline in a container', () => {
    const slot = document.body.appendChild(document.createElement('nav'));
    const alone = mountChat(['chat'], 'menu', slot);
    expect(alone.all()[0]!.textContent).toBe('Chat');
    const both = mountChat(['capture', 'chat'], 'bubble', slot);
    expect(both.launcher.host.parentElement).toBe(slot);
    expect(both.all().map((node) => node.textContent)).toEqual(['Leave feedback', 'Chat']);
  });
});
