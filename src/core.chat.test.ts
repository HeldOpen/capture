import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chat = vi.hoisted(() => {
  const controller = {
    resume: vi.fn(),
    open: vi.fn(),
    close: vi.fn(),
    suspend: vi.fn(),
    identify: vi.fn(),
    setBottomOffset: vi.fn(),
    destroy: vi.fn(),
  };
  return { controller, create: vi.fn((_config: object) => controller), imported: vi.fn() };
});
vi.mock('./chat/controller', () => {
  chat.imported();
  return { createChatController: chat.create };
});
const captureImported = vi.hoisted(() => vi.fn());
vi.mock('./capture/controller', () => {
  captureImported();
  return {
    createCaptureController: () => ({
      resume: vi.fn(),
      open: vi.fn(),
      close: vi.fn(),
      suspend: vi.fn(),
      setBottomOffset: vi.fn(),
      destroy: vi.fn(),
    }),
  };
});

let core: typeof import('./index');
const flush = async () => {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const launcher = () => document.querySelector('[data-ho-widget-root]')!.shadowRoot!;
const buttons = () => [...launcher().querySelectorAll('button')];
const names = () => buttons().map((node) => node.getAttribute('aria-label') ?? node.textContent);
const stored = (owner?: string) =>
  localStorage.setItem(
    'ho-chat:site',
    JSON.stringify({ clientChatId: 'c', token: 't', owner, hasEmail: false, outbox: [] }),
  );

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  document.body.replaceChildren();
  core = await import('./index');
});
afterEach(() => {
  core.destroy();
});

describe('chat alone', () => {
  it('shows a chat bubble without identification and loads nothing until opened', async () => {
    core.init({ siteKey: 'site', features: ['chat'] });
    await flush();
    expect(names()).toEqual(['Chat']);
    expect(launcher().querySelector('[part=ring], [role=menu]')).toBeNull();
    expect(chat.imported).not.toHaveBeenCalled();
    buttons()[0]!.click();
    await flush();
    expect(core.getState()).toEqual({ mode: 'chat', status: 'idle' });
    expect(chat.controller.open).toHaveBeenCalled();
  });

  it('never loads or shows capture, also once identified', async () => {
    core.init({ siteKey: 'site', features: ['chat'] });
    core.identify({ email: 'a@example.com' });
    await flush();
    core.open();
    await flush();
    expect(captureImported).not.toHaveBeenCalled();
    expect(names()).toEqual(['Close']);
  });
});

describe('chat beside capture', () => {
  const features = ['capture', 'chat'] as const;

  it('offers only chat until identified, then puts it in the menu', async () => {
    core.init({ siteKey: 'site', features, chat: { launcher: 'bubble' } });
    await flush();
    expect(names()).toEqual(['Chat']);
    core.open('capture');
    await flush();
    expect(captureImported).not.toHaveBeenCalled();
    core.init({ siteKey: 'site', features });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(core.getState()).toEqual({ mode: 'capture', status: 'idle' });
    expect([...launcher().querySelectorAll('[data-mode]')].map((n) => n.textContent)).toEqual([
      'Report a problem',
      'Chat',
    ]);
    core.open('chat');
    await flush();
    expect(chat.controller.open).toHaveBeenCalled();
  });

  it('can give chat its own bubble beside the feedback button', async () => {
    core.init({ siteKey: 'site', features, chat: { launcher: 'bubble' } });
    core.identify({ email: 'a@example.com' });
    await flush();
    expect(names()).toEqual(['Report a problem', 'Chat']);
    expect(launcher().querySelector('[role=menu]')).toBeNull();
    buttons()[1]!.click();
    await flush();
    expect(core.getState().mode).toBe('chat');
    buttons()[0]!.click();
    await flush();
    expect(core.getState().mode).toBe('capture');
  });

  it('goes back to recording when chat is closed', async () => {
    core.init({ siteKey: 'site', features });
    core.identify({ email: 'a@example.com' });
    await flush();
    core.open('chat');
    await flush();
    core.close();
    expect(chat.controller.close).toHaveBeenCalled();
    expect(core.getState()).toEqual({ mode: 'capture', status: 'idle' });
  });

  it('keeps an anonymous chat open through identification', async () => {
    core.init({ siteKey: 'site', features });
    await flush();
    core.open('chat');
    await flush();
    stored();
    core.identify({ email: 'a@example.com', name: 'Ann' });
    await flush();
    expect(chat.controller.destroy).not.toHaveBeenCalled();
    expect(chat.controller.identify).toHaveBeenCalledWith({ email: 'a@example.com', name: 'Ann' });
    expect(core.getState().mode).toBe('chat');
    expect(JSON.parse(localStorage.getItem('ho-chat:site')!).owner).toBe('a@example.com');
  });
});

describe('a stored chat', () => {
  it('loads closed at start and shows unread on the bubble', async () => {
    stored();
    core.init({ siteKey: 'site', features: ['chat'] });
    await flush();
    expect(chat.controller.resume).toHaveBeenCalled();
    expect(chat.controller.open).not.toHaveBeenCalled();
    const { onUnread } = chat.create.mock.calls[0]![0] as { onUnread(unread: boolean): void };
    onUnread(true);
    expect(names()).toEqual(['Chat, new message']);
  });

  it.each([null, { email: 'b@example.com' }])(
    'is gone, with its panel, after switching to %o',
    async (next) => {
      core.init({ siteKey: 'site', features: ['chat'] });
      core.identify({ email: 'a@example.com' });
      stored('a@example.com');
      core.open('chat');
      await flush();
      core.identify(next);
      await flush();
      expect(chat.controller.destroy).toHaveBeenCalled();
      expect(localStorage.getItem('ho-chat:site')).toBeNull();
      expect(core.getState().status).toBe('idle');
    },
  );

  it('survives a logged-out page announcing nobody', async () => {
    stored();
    core.init({ siteKey: 'site', features: ['chat'] });
    core.identify(null);
    await flush();
    expect(localStorage.getItem('ho-chat:site')).not.toBeNull();
  });

  it('is cleared on logout even before identification reached this page load', async () => {
    stored('a@example.com');
    core.init({ siteKey: 'site', features: ['chat'] });
    core.identify(null);
    await flush();
    expect(localStorage.getItem('ho-chat:site')).toBeNull();
    expect(chat.imported).not.toHaveBeenCalled();
  });
});

describe('identification before init', () => {
  const owner = () => JSON.parse(localStorage.getItem('ho-chat:site') ?? 'null')?.owner;

  it('logs out of a person’s chat', () => {
    stored('a@example.com');
    core.identify(null);
    core.init({ siteKey: 'site', features: ['chat'] });
    expect(localStorage.getItem('ho-chat:site')).toBeNull();
  });

  it('leaves an anonymous chat when announcing nobody', () => {
    stored();
    core.identify(null);
    core.init({ siteKey: 'site', features: ['chat'] });
    expect(localStorage.getItem('ho-chat:site')).not.toBeNull();
  });

  it('claims an anonymous chat', () => {
    stored();
    core.identify({ email: 'a@example.com' });
    core.init({ siteKey: 'site', features: ['chat'] });
    expect(owner()).toBe('a@example.com');
  });

  it('drops another person’s chat', () => {
    stored('b@example.com');
    core.identify({ email: 'a@example.com' });
    core.init({ siteKey: 'site', features: ['chat'] });
    expect(localStorage.getItem('ho-chat:site')).toBeNull();
  });
});

describe('logout', () => {
  it('tells the other tabs', async () => {
    core.init({ siteKey: 'site', features: ['chat'] });
    core.identify({ email: 'a@example.com' });
    core.identify(null);
    expect(localStorage.getItem('ho-chat:site:forgotten')).not.toBeNull();
  });
});
