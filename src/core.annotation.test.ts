import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stop = vi.fn();
const suspend = vi.fn();
const resume = vi.fn();
const startAnnotation = vi.fn((_host: unknown) => ({
  stop,
  suspend,
  resume,
  setBottomOffset: vi.fn(),
}));
vi.mock('./capture/recorder', () => ({
  startRecorder: vi.fn(() => ({
    snapshot: vi.fn(),
    stop: vi.fn(),
    replaying: true,
  })),
}));
vi.mock('./annotation/annotation', () => ({ startAnnotation }));

const flush = async () => {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const options = { baseUrl: 'https://help.example.com', siteKey: 'hoc_1' };
const pressHotkey = (init: KeyboardEventInit = { code: 'KeyA', altKey: true, shiftKey: true }) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
let core: typeof import('./index');

async function startWidget(overrides: Record<string, unknown>) {
  core.init({ ...options, ...overrides } as Parameters<typeof core.init>[0]);
  core.identify({ email: 'rev@example.com' });
  await flush();
  await flush();
}

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  history.replaceState(null, '', '/');
  core = await import('./index');
});
afterEach(() => {
  core.destroy();
  vi.restoreAllMocks();
});

describe('annotate toggle in the core', () => {
  it('adds no window/document listener and loads no chunk when the host did not enable annotate', async () => {
    const onWindow = vi.spyOn(window, 'addEventListener');
    const onDocument = vi.spyOn(document, 'addEventListener');
    history.replaceState(null, '', '/?ho-annotation=1');
    await startWidget({});
    pressHotkey();
    await flush();
    expect(startAnnotation).not.toHaveBeenCalled();
    const types = [...onWindow.mock.calls, ...onDocument.mock.calls].map((call) => String(call[0]));
    expect(
      types.filter((eventType) =>
        /^(key|pointer|mouse|click|selection|contextmenu|popstate|hashchange)/.test(eventType),
      ),
    ).toEqual([]);
  });

  it('enters on Alt+Shift+A when enabled and leaves on the second press', async () => {
    await startWidget({ features: ['capture', 'annotation'] });
    pressHotkey();
    await flush();
    await flush();
    expect(startAnnotation).toHaveBeenCalledTimes(1);
    expect(core.getState().mode).toBe('annotation');
    pressHotkey();
    expect(suspend).toHaveBeenCalled();
    expect(core.getState()).toEqual({ mode: 'annotation', status: 'idle' });
  });

  it('a custom hotkey replaces the default, and false disables it', async () => {
    await startWidget({
      features: ['capture', 'annotation'],
      annotation: { hotkey: 'Ctrl+Alt+K' },
    });
    pressHotkey();
    await flush();
    expect(startAnnotation).not.toHaveBeenCalled();
    pressHotkey({ code: 'KeyK', ctrlKey: true, altKey: true });
    await flush();
    await flush();
    expect(startAnnotation).toHaveBeenCalledTimes(1);
    core.destroy();
    vi.clearAllMocks();
    await startWidget({
      features: ['capture', 'annotation'],
      annotation: { hotkey: false },
    });
    pressHotkey();
    await flush();
    expect(startAnnotation).not.toHaveBeenCalled();
  });

  it('starts in annotate mode from ?ho-annotation=1 or mode: annotate', async () => {
    history.replaceState(null, '', '/settings?ho-annotation=1');
    await startWidget({ features: ['capture', 'annotation'] });
    await flush();
    expect(startAnnotation).toHaveBeenCalledTimes(1);
    core.destroy();
    expect(stop).toHaveBeenCalledWith(true); // shutdown clears the queue
    vi.clearAllMocks();
    history.replaceState(null, '', '/');
    await startWidget({
      features: ['capture', 'annotation'],
      initialMode: 'annotation',
    });
    await flush();
    expect(startAnnotation).toHaveBeenCalledTimes(1);
  });

  it("an identity change leaves annotate mode and drops the old person's queue", async () => {
    await startWidget({
      features: ['capture', 'annotation'],
      initialMode: 'annotation',
    });
    await flush();
    core.identify({ email: 'someone-else@example.com' });
    expect(stop).toHaveBeenCalledWith(true);
  });

  it('passes what the chunk needs and never the replay', async () => {
    await startWidget({
      features: ['capture', 'annotation'],
      annotation: { keepHashRoute: true },
      initialMode: 'annotation',
    });
    await flush();
    const host = (startAnnotation.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(host).toMatchObject({
      baseUrl: options.baseUrl,
      siteKey: options.siteKey,
      options: { keepHashRoute: true },
    });
    expect(Object.keys(host).sort()).toEqual([
      'baseUrl',
      'bottomOffset',
      'hostContext',
      'lang',
      'onExit',
      'onStatus',
      'options',
      'position',
      'siteKey',
      'summary',
      'user',
    ]);
  });
});
