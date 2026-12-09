import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot, findOwnScript } from './loader-boot';
import type { WidgetMode, WidgetOptions, WidgetState, WidgetUser } from './types';

const ENTRY = 'assets/script-entry-abc123.js';
type LoaderWindow = { HeldOpenCapture?: unknown };
type Api = {
  identify(user: WidgetUser | null): void;
  setContext(context: Record<string, string>): void;
  open(mode?: WidgetMode): void;
  close(): void;
  destroy(): void;
  getState(): WidgetState;
  subscribe(listener: (state: WidgetState) => void): () => void;
};
const api = () => (window as unknown as { HeldOpenCapture: Api }).HeldOpenCapture;
function addScript(
  attrs: Record<string, string> = {},
  src = 'https://help.example.com/capture.js',
) {
  const script = document.createElement('script');
  script.src = src;
  for (const [name, value] of Object.entries(attrs)) {
    script.setAttribute(name, value);
  }
  document.head.append(script);
  return script;
}
function fakeCore() {
  let options: WidgetOptions;
  let state: WidgetState = { mode: null, status: 'disabled' };
  const listeners = new Set<(state: WidgetState) => void>();
  const publishState = (nextState: WidgetState) => {
    state = nextState;
    for (const listener of listeners) {
      listener(nextState);
    }
  };
  return {
    init: vi.fn((nextOptions: WidgetOptions) => {
      options = nextOptions;
      publishState({ mode: null, status: 'disabled' });
    }),
    identify: vi.fn((user: WidgetUser | null) =>
      publishState(
        user
          ? { mode: options.initialMode ?? options.features?.[0] ?? 'capture', status: 'idle' }
          : { mode: null, status: 'disabled' },
      ),
    ),
    setContext: vi.fn(),
    open: vi.fn((mode?: WidgetMode) =>
      publishState({ mode: mode ?? state.mode, status: 'recording' }),
    ),
    close: vi.fn(() => publishState({ ...state, status: 'idle' })),
    destroy: vi.fn(() => publishState({ mode: null, status: 'disabled' })),
    getState: () => state,
    subscribe: (listener: (state: WidgetState) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publishState,
  };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  document.head.innerHTML = '';
  delete (window as unknown as LoaderWindow).HeldOpenCapture;
});
afterEach(() => vi.restoreAllMocks());

describe('findOwnScript', () => {
  it('finds the configured capture.js tag when currentScript is null', () => {
    addScript({}, 'https://cdn.example.com/other.js');
    const configuredScript = addScript({ 'data-site': 'hoc_1' });
    expect(document.currentScript).toBeNull();
    expect(findOwnScript(document)).toBe(configuredScript);
  });
  it('returns null if the loader tag is absent', () => {
    addScript({}, 'https://cdn.example.com/other.js');
    expect(findOwnScript(document)).toBeNull();
  });
});

describe('boot', () => {
  it('is safe without browser globals', () => {
    expect(() => boot(null, ENTRY, vi.fn())).not.toThrow();
  });

  it('warns without exposing an API for missing site keys or invalid feature/mode combinations', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const attrs of [
      {},
      { 'data-site': 'hoc_1', 'data-features': '' },
      { 'data-site': 'hoc_1', 'data-features': 'unknown' },
      { 'data-site': 'hoc_1', 'data-mode': 'annotation' },
      { 'data-site': 'hoc_1', 'data-mode': 'annotate' },
    ] as Array<Record<string, string>>) {
      document.head.innerHTML = '';
      addScript(attrs);
      const importer = vi.fn();
      boot({ window, document }, ENTRY, importer);
      expect((window as unknown as LoaderWindow).HeldOpenCapture).toBeUndefined();
      expect(importer).not.toHaveBeenCalled();
    }
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('exposes mutations and synchronous state/subscriptions without loading feature code', () => {
    addScript({ 'data-site': 'hoc_1' });
    const importer = vi.fn();
    boot({ window, document }, ENTRY, importer);
    expect(Object.keys(api()).sort()).toEqual([
      'close',
      'destroy',
      'getState',
      'identify',
      'open',
      'setContext',
      'subscribe',
    ]);
    const state = api().getState();
    expect(state).toEqual({ mode: null, status: 'disabled' });
    expect(api().getState()).toBe(state);
    expect(Object.isFrozen(state)).toBe(true);
    const unsubscribe = api().subscribe(vi.fn());
    api().setContext({ a: '1' });
    api().open();
    api().close();
    api().identify(null);
    unsubscribe();
    expect(importer).not.toHaveBeenCalled();
  });

  it('passes the launcher container selector through from the script tag', async () => {
    addScript({ 'data-site': 'hoc_1', 'data-launcher-container': '#feedback' });
    const core = fakeCore();
    boot(
      { window, document },
      ENTRY,
      vi.fn(async () => core),
    );
    api().identify({ email: 'ada@example.com' });
    api().open('capture');
    await flush();
    expect(core.init).toHaveBeenCalledWith(
      expect.objectContaining({ launcherContainer: '#feedback' }),
    );
  });

  it('imports from the script origin once, initializes options and drains mutations in order', async () => {
    addScript({ 'data-site': 'hoc_1', 'data-position': 'bottom-right', 'data-launcher': 'false' });
    const core = fakeCore();
    const importer = vi.fn(async () => core);
    boot({ window, document }, ENTRY, importer);
    api().identify({ email: 'ada@example.com' });
    api().setContext({ appVersion: '1' });
    api().open('capture');
    api().close();
    api().identify({ email: 'ada@example.com' });
    await flush();
    expect(importer).toHaveBeenCalledOnce();
    expect(importer).toHaveBeenCalledWith(
      'https://help.example.com/capture/assets/script-entry-abc123.js',
    );
    expect(core.init).toHaveBeenCalledWith(
      expect.objectContaining({
        siteKey: 'hoc_1',
        baseUrl: 'https://help.example.com',
        position: 'bottom-right',
        launcher: false,
      }),
    );
    expect(core.identify).toHaveBeenCalledTimes(2);
    expect(core.setContext).toHaveBeenCalledWith({ appVersion: '1' });
    expect(core.open).toHaveBeenCalledWith('capture');
    expect(core.close).toHaveBeenCalledOnce();
    const order = [core.init, core.identify, core.setContext, core.open, core.close].map(
      (fn) => fn.mock.invocationCallOrder[0]!,
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    api().destroy();
    expect(core.destroy).toHaveBeenCalledOnce();
  });

  it('forwards feature selection, mode and nested capture/annotation attributes', async () => {
    addScript({
      'data-site': 'hoc_1',
      'data-features': ' capture, annotation ',
      'data-mode': 'annotation',
      'data-capture-close-on-submit': 'true',
      'data-annotation-hotkey': 'Ctrl+Alt+K',
      'data-annotation-keep-hash': 'true',
      'data-annotation-warn-on-leave': 'false',
    });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    api().identify({ email: 'ada@example.com' });
    await flush();
    expect(core.init).toHaveBeenCalledWith({
      siteKey: 'hoc_1',
      baseUrl: 'https://help.example.com',
      features: ['capture', 'annotation'],
      initialMode: 'annotation',
      position: 'bottom-left',
      launcher: true,
      capture: { closeOnSubmit: true },
      annotation: { hotkey: 'Ctrl+Alt+K', keepHashRoute: true, warnOnLeave: false },
    });
    expect(api().getState()).toEqual({ mode: 'annotation', status: 'idle' });
  });

  it('supports annotation-only and disabling its shortcut', async () => {
    addScript({
      'data-site': 'hoc_1',
      'data-features': 'annotation',
      'data-annotation-hotkey': 'false',
    });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    api().identify({ email: 'a@b.co' });
    await flush();
    expect(core.init).toHaveBeenCalledWith(
      expect.objectContaining({
        features: ['annotation'],
        initialMode: undefined,
        annotation: { hotkey: false, keepHashRoute: false, warnOnLeave: true },
      }),
    );
  });

  it('bridges subscriptions registered before import and keeps snapshots stable between changes', async () => {
    addScript({ 'data-site': 'hoc_1' });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    const observer = vi.fn();
    const removed = vi.fn();
    const unsubscribe = api().subscribe(observer);
    api().subscribe(removed)();
    api().identify({ email: 'a@b.co' });
    await flush();
    expect(observer).toHaveBeenLastCalledWith({ mode: 'capture', status: 'idle' });
    expect(removed).not.toHaveBeenCalled();
    const state = api().getState();
    core.publishState({ ...state });
    expect(api().getState()).toBe(state);
    expect(observer).toHaveBeenCalledOnce();
    api().open('annotation');
    expect(observer).toHaveBeenLastCalledWith({ mode: 'annotation', status: 'recording' });
    unsubscribe();
    api().close();
    expect(observer).toHaveBeenCalledTimes(2);
  });

  it.each(['destroy', 'logout'])(
    '%s while an import is pending cannot initialize stale identity or context',
    async (action) => {
      addScript({ 'data-site': 'hoc_1' });
      const core = fakeCore();
      const deferred = pending<typeof core>();
      boot({ window, document }, ENTRY, () => deferred.promise);
      api().identify({ email: 'old@example.com' });
      api().setContext({ secret: 'old' });
      api().open();
      if (action === 'destroy') {
        api().destroy();
      } else {
        api().identify(null);
      }
      deferred.resolve(core);
      await flush();
      expect(core.init).not.toHaveBeenCalled();
      expect(core.identify).not.toHaveBeenCalled();
      expect(core.setContext).not.toHaveBeenCalled();
      expect(core.open).not.toHaveBeenCalled();
      expect(api().getState()).toEqual({ mode: null, status: 'disabled' });
      api().identify({ email: 'new@example.com' });
      expect(core.init).toHaveBeenCalledOnce();
      expect(core.identify).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.com' });
      expect(core.setContext).not.toHaveBeenCalled();
    },
  );

  it('fresh identification during the same pending import initializes only the fresh session', async () => {
    addScript({ 'data-site': 'hoc_1', 'data-features': 'annotation' });
    const core = fakeCore();
    const deferred = pending<typeof core>();
    const importer = vi.fn(() => deferred.promise);
    boot({ window, document }, ENTRY, importer);
    api().identify({ email: 'old@example.com' });
    api().destroy();
    api().identify({ email: 'new@example.com' });
    api().setContext({ plan: 'fresh' });
    deferred.resolve(core);
    await flush();
    expect(importer).toHaveBeenCalledOnce();
    expect(core.init).toHaveBeenCalledWith(expect.objectContaining({ features: ['annotation'] }));
    expect(core.identify).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.com' });
    expect(core.setContext).toHaveBeenCalledExactlyOnceWith({ plan: 'fresh' });
  });

  it('drops pending actions and context when the identified person changes', async () => {
    addScript({ 'data-site': 'hoc_1' });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    api().identify({ email: 'old@example.com' });
    api().setContext({ secret: 'old' });
    api().open();
    api().identify({ email: 'new@example.com' });
    await flush();
    expect(core.identify).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.com' });
    expect(core.setContext).not.toHaveBeenCalled();
    expect(core.open).not.toHaveBeenCalled();
  });

  it('reinitializes script configuration after destroying a loaded widget', async () => {
    addScript({ 'data-site': 'hoc_1', 'data-features': 'annotation' });
    const core = fakeCore();
    const importer = vi.fn(async () => core);
    boot({ window, document }, ENTRY, importer);
    const observer = vi.fn();
    api().subscribe(observer);
    api().identify({ email: 'old@example.com' });
    await flush();
    api().destroy();
    expect(api().getState()).toEqual({ mode: null, status: 'disabled' });
    api().identify({ email: 'new@example.com' });
    expect(core.init).toHaveBeenCalledTimes(2);
    expect(core.init.mock.calls[1]).toEqual(core.init.mock.calls[0]);
    expect(importer).toHaveBeenCalledOnce();
    expect(observer).toHaveBeenLastCalledWith({ mode: 'annotation', status: 'idle' });
  });

  it('uses cancellation rules for pre-loader stub calls and rejects arbitrary queue names', async () => {
    addScript({ 'data-site': 'hoc_1' });
    const queuedArguments = (function (..._args: unknown[]) {
      return arguments;
    })({ email: 'old@example.com' });
    (window as unknown as LoaderWindow).HeldOpenCapture = {
      q: [
        ['identify', queuedArguments],
        ['destroy', []],
        ['getState', []],
        ['constructor', []],
        ['identify', [{ email: 'new@example.com' }]],
      ],
    };
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    await flush();
    expect(core.identify).toHaveBeenCalledExactlyOnceWith({ email: 'new@example.com' });
  });

  it('warns on failed loading and retries without losing the current queue', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    addScript({ 'data-site': 'hoc_1' });
    const core = fakeCore();
    const importer = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(core);
    boot({ window, document }, ENTRY, importer);
    api().identify({ email: 'a@b.co' });
    await flush();
    expect(warn).toHaveBeenCalled();
    api().identify({ email: 'a@b.co' });
    await flush();
    expect(importer).toHaveBeenCalledTimes(2);
    expect(core.identify).toHaveBeenCalledTimes(2);
  });

  it('isolates subscriber and core errors from the host', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    addScript({ 'data-site': 'hoc_1' });
    const core = fakeCore();
    core.open.mockImplementation(() => {
      throw new Error('open failed');
    });
    boot({ window, document }, ENTRY, async () => core);
    api().subscribe(() => {
      throw new Error('observer failed');
    });
    const observer = vi.fn();
    api().subscribe(observer);
    api().identify({ email: 'a@b.co' });
    await flush();
    expect(observer).toHaveBeenCalled();
    expect(() => api().open()).not.toThrow();
  });

  it('keeps the first API if the loader tag executes twice', () => {
    addScript({ 'data-site': 'hoc_1' });
    boot({ window, document }, ENTRY, vi.fn());
    const first = api();
    boot({ window, document }, ENTRY, vi.fn());
    expect(api()).toBe(first);
  });
});

describe('script URL overrides', () => {
  async function load(attrs: Record<string, string>) {
    addScript({ 'data-site': 'hoc_1', ...attrs });
    const core = fakeCore();
    const importer = vi.fn(async () => core);
    boot({ window, document }, ENTRY, importer);
    api()?.identify({ email: 'ada@example.com' });
    await flush();
    return { chunk: importer.mock.calls[0], baseUrl: core.init.mock.calls[0]?.[0].baseUrl };
  }
  const HOSTED = 'https://help.example.com';
  const SERVER = 'https://desk.example.org';
  const ASSETS = 'https://site.example.net/plugins/widget';

  it('uses the script origin for both by default', async () => {
    expect(await load({})).toEqual({ chunk: [`${HOSTED}/capture/${ENTRY}`], baseUrl: HOSTED });
  });
  it('overrides the API origin alone', async () => {
    expect(await load({ 'data-base-url': `${SERVER}/` })).toEqual({
      chunk: [`${HOSTED}/capture/${ENTRY}`],
      baseUrl: SERVER,
    });
  });
  it('overrides the asset folder alone', async () => {
    expect(await load({ 'data-assets-url': `${ASSETS}/` })).toEqual({
      chunk: [`${ASSETS}/${ENTRY}`],
      baseUrl: HOSTED,
    });
  });
  it('asks for the attribute when a non-http script origin cannot supply it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    addScript({ 'data-site': 'hoc_1' }, 'file:///srv/capture.js');
    boot({ window, document }, ENTRY, vi.fn());
    expect(api()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      '[heldopen/capture] data-base-url is required: the script is not served over http(s)',
    );
  });
  it.each([
    ['data-base-url', ''],
    ['data-base-url', '/relative'],
    ['data-base-url', 'ftp://desk.example.org'],
    ['data-base-url', `${SERVER}/path`],
    ['data-base-url', `${SERVER}?a=1`],
    ['data-base-url', 'https://user:pw@desk.example.org'],
    ['data-assets-url', ''],
    ['data-assets-url', 'assets'],
    ['data-assets-url', `${ASSETS}?v=1`],
    ['data-assets-url', `${ASSETS}#x`],
    ['data-assets-url', `${ASSETS}?`],
    ['data-assets-url', `${ASSETS}#`],
    ['data-base-url', `${SERVER}?`],
    ['data-assets-url', 'https:site.example.net/widget'],
  ])('does not start when %s is %j', async (name, value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await load({ [name]: value })).toEqual({ chunk: undefined, baseUrl: undefined });
    expect(api()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(`[heldopen/capture] invalid ${name} on the script tag`);
  });
});

describe('chat in the script snippet', () => {
  const start = async (attrs: Record<string, string>) => {
    addScript({ 'data-site': 'site', ...attrs });
    const core = fakeCore();
    const importer = vi.fn(async () => core);
    boot({ window, document }, ENTRY, importer);
    await flush();
    return { core, importer };
  };

  it('imports and initializes the core without identification', async () => {
    const { core, importer } = await start({ 'data-features': 'chat' });
    expect(importer).toHaveBeenCalledOnce();
    expect(core.init).toHaveBeenCalledWith(expect.objectContaining({ features: ['chat'] }));
  });

  it('still waits for identification for capture alone', async () => {
    const { importer } = await start({ 'data-features': 'capture' });
    expect(importer).not.toHaveBeenCalled();
  });

  it('passes the chat launcher style on', async () => {
    const { core } = await start({
      'data-features': 'capture,chat',
      'data-chat-launcher': 'bubble',
    });
    expect(core.init).toHaveBeenCalledWith(
      expect.objectContaining({ chat: { launcher: 'bubble' } }),
    );
  });

  it('refuses an unknown launcher style', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { importer } = await start({ 'data-features': 'chat', 'data-chat-launcher': 'tab' });
    expect(importer).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('data-chat-launcher'));
    expect(api()).toBeUndefined();
  });

  it('ignores the launcher style without chat', async () => {
    const { importer } = await start({ 'data-chat-launcher': 'tab' });
    expect(api()).toBeDefined();
    expect(importer).not.toHaveBeenCalled();
  });

  it('tells the core about a logout', async () => {
    const { core } = await start({ 'data-features': 'chat' });
    api().identify(null);
    expect(core.identify).toHaveBeenCalledWith(null);
  });

  it('does not start a core destroyed while it was loading', async () => {
    addScript({ 'data-site': 'site', 'data-features': 'chat' });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    api().destroy();
    await flush();
    expect(core.init).not.toHaveBeenCalled();
  });

  it('keeps a logout made while the core was still loading', async () => {
    addScript({ 'data-site': 'site', 'data-features': 'chat' });
    const core = fakeCore();
    boot({ window, document }, ENTRY, async () => core);
    api().identify(null);
    await flush();
    expect(core.identify).toHaveBeenCalledWith(null);
  });
});

describe('a core that failed to load for an anonymous chat visitor', () => {
  const start = (failures: number) => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    addScript({ 'data-site': 'site', 'data-features': 'chat' });
    const core = fakeCore();
    const importer = vi.fn(async () => core);
    for (let i = 0; i < failures; i++) {
      importer.mockRejectedValueOnce(new Error('offline'));
    }
    boot({ window, document }, ENTRY, importer);
    return { core, importer };
  };
  afterEach(() => {
    api().destroy();
    vi.useRealTimers();
  });

  it('is loaded again a little later', async () => {
    const { core, importer } = start(2);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(importer).toHaveBeenCalledTimes(3);
    expect(core.init).toHaveBeenCalledOnce();
  });

  it('stops retrying by itself, until the browser is back online', async () => {
    const { core, importer } = start(4);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(importer).toHaveBeenCalledTimes(4);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(core.init).toHaveBeenCalledOnce();
  });
});
