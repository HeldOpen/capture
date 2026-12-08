// Keep the bootstrap small and independent of feature code.
import { isChatLauncher, isWidgetMode } from './shared/modes';
import { API_METHODS, drain, type QueuedCall } from './shared/queue';
import type { WidgetMode, WidgetOptions, WidgetState, WidgetUser } from './types';

type CoreApi = {
  init(options: WidgetOptions): void;
  identify(user: WidgetUser | null): void;
  setContext(context: Record<string, string>): void;
  open(mode?: WidgetMode): void;
  close(): void;
  destroy(): void;
  getState(): WidgetState;
  subscribe(listener: (state: WidgetState) => void): () => void;
};
type LoaderApi = Record<string, unknown>;
type BrowserEnvironment = { window: Window; document: Document };
type CoreImporter = (url: string) => Promise<CoreApi>;
const disabledState: WidgetState = Object.freeze({ mode: null, status: 'disabled' });

const pathEndsWithLoader = (src: string): boolean => {
  try {
    return new URL(src).pathname.endsWith('/capture.js');
  } catch {
    return false;
  }
};

/** currentScript is unavailable for module loads; prefer a configured script tag. */
export function findOwnScript(document: Document): HTMLScriptElement | null {
  const current = document.currentScript as HTMLScriptElement | null;
  if (current?.src) {
    return current;
  }
  const scripts = Array.from(document.getElementsByTagName('script')).filter(
    (script) => script.src && pathEndsWithLoader(script.src),
  );
  return scripts.reverse().find((script) => script.dataset.site) ?? scripts[0] ?? null;
}

/** Absolute http(s) URL without credentials, query or fragment; otherwise null. */
function parsePlainUrl(value: string): URL | null {
  // Checked on the text: the parser repairs "https:host" and reports a bare "?" as no query.
  if (!/^https?:\/\//i.test(value) || /[?#]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

/** No silent fallback: a typo must not send reports to the wrong server. */
function readServerUrls(script: HTMLScriptElement): { baseUrl: string; assetsUrl: string } | null {
  const { baseUrl, assetsUrl } = script.dataset;
  const { protocol, origin } = new URL(script.src);
  const isWebScript = protocol === 'http:' || protocol === 'https:';
  const read = (name: string, value: string | undefined, fallback: string): URL | null => {
    if (value === undefined && !isWebScript) {
      console.warn(`[heldopen/capture] ${name} is required: the script is not served over http(s)`);
      return null;
    }
    const url = parsePlainUrl(value ?? fallback);
    if (!url || (name === 'data-base-url' && url.pathname !== '/')) {
      console.warn(`[heldopen/capture] invalid ${name} on the script tag`);
      return null;
    }
    return url;
  };
  const base = read('data-base-url', baseUrl, origin);
  const assets = base && read('data-assets-url', assetsUrl, `${origin}/capture`);
  return base && assets
    ? { baseUrl: base.origin, assetsUrl: assets.href.replace(/\/+$/, '') }
    : null;
}

type LoaderOptions = WidgetOptions & { baseUrl: string; assetsUrl: string };

/** Validate the script contract before exposing the loader API. */
function readScriptOptions(script: HTMLScriptElement): LoaderOptions | null {
  const siteKey = (script.dataset.site ?? '').trim();
  if (!siteKey) {
    console.warn('[heldopen/capture] missing data-site on the script tag');
    return null;
  }
  const data = script.dataset;
  const urls = readServerUrls(script);
  if (!urls) {
    return null;
  }
  const features =
    data.features === undefined
      ? undefined
      : data.features.split(',').map((feature) => feature.trim());
  if (features && (!features.length || !features.every(isWidgetMode))) {
    console.warn('[heldopen/capture] invalid data-features on the script tag');
    return null;
  }
  if (data.mode !== undefined && !isWidgetMode(data.mode)) {
    console.warn('[heldopen/capture] invalid data-mode on the script tag');
    return null;
  }
  if (data.mode && !(features ?? ['capture']).includes(data.mode)) {
    console.warn('[heldopen/capture] data-mode must be an enabled feature');
    return null;
  }
  const chatLauncher = features?.includes('chat') ? data.chatLauncher : undefined;
  if (chatLauncher !== undefined && !isChatLauncher(chatLauncher)) {
    console.warn('[heldopen/capture] invalid data-chat-launcher on the script tag');
    return null;
  }
  return {
    ...urls,
    siteKey,
    features: features as WidgetMode[] | undefined,
    initialMode: data.mode as WidgetMode | undefined,
    position: data.position === 'bottom-right' ? 'bottom-right' : 'bottom-left',
    launcher: data.launcher !== 'false',
    launcherContainer: data.launcherContainer || undefined,
    capture: { closeOnSubmit: data.captureCloseOnSubmit === 'true' },
    chat: chatLauncher && { launcher: chatLauncher },
    annotation: {
      hotkey: data.annotationHotkey === 'false' ? false : data.annotationHotkey || undefined,
      keepHashRoute: data.annotationKeepHash === 'true',
      warnOnLeave: data.annotationWarnOnLeave !== 'false',
    },
  };
}

/** A chat visitor makes no call that would load the core again, so the loader does. */
const CORE_RETRY_DELAYS_MS = [2_000, 10_000, 30_000];

export function boot(env: BrowserEnvironment | null, entry: string, importer: CoreImporter): void {
  try {
    if (!env?.window || !env.document) {
      return;
    }
    const { window: browserWindow, document } = env;
    const script = findOwnScript(document);
    if (!script) {
      return;
    }
    const loaderWindow = browserWindow as unknown as {
      HeldOpenCapture?: LoaderApi & { q?: QueuedCall[]; __loader?: boolean };
    };
    if (loaderWindow.HeldOpenCapture?.__loader) {
      return;
    }
    const scriptOptions = readScriptOptions(script);
    if (!scriptOptions) {
      return;
    }
    const { assetsUrl, ...options } = scriptOptions;
    const stubQueue = loaderWindow.HeldOpenCapture?.q;
    const stubCalls: QueuedCall[] = Array.isArray(stubQueue) ? [...stubQueue] : [];
    const pendingCalls: QueuedCall[] = [];
    const stateListeners = new Set<(state: WidgetState) => void>();
    let stateSnapshot = disabledState;
    let loadedCore: CoreApi | null = null;
    // Imported code survives logout; initialization waits for the queued reporter.
    let coreInitialized = false;
    let importPending = false;
    let pendingReporterEmail: string | null = null;
    // Chat serves anonymous visitors, so its core does not wait for a reporter.
    const anonymous = options.features?.includes('chat') === true;
    let destroyed = false;
    let failedImports = 0;

    const publishState = (state: WidgetState) => {
      if (stateSnapshot.mode === state.mode && stateSnapshot.status === state.status) {
        return;
      }
      stateSnapshot = Object.freeze({ mode: state.mode, status: state.status });
      for (const listener of stateListeners) {
        try {
          listener(stateSnapshot);
        } catch (error) {
          console.warn('[heldopen/capture] subscriber failed', error);
        }
      }
    };
    const initializeCore = () => {
      const wanted = !destroyed && (anonymous || pendingReporterEmail !== null);
      if (!loadedCore || !wanted || coreInitialized) {
        return;
      }
      loadedCore.init(options);
      coreInitialized = true;
      drain(pendingCalls, loadedCore);
      publishState(loadedCore.getState());
    };
    const loadCore = () => {
      if (loadedCore) {
        initializeCore();
        return;
      }
      if (importPending) {
        return;
      }
      importPending = true;
      // Promise.resolve also isolates a synchronous importer failure from the host.
      Promise.resolve()
        .then(() => importer(`${assetsUrl}/${entry}`))
        .then((importedCore) => {
          importPending = false;
          loadedCore = importedCore;
          importedCore.subscribe((state) => {
            if (coreInitialized) {
              publishState(state);
            }
          });
          initializeCore();
        })
        .catch((error) => {
          importPending = false;
          coreInitialized = false;
          console.warn('[heldopen/capture] failed to load', error);
          if (anonymous && !destroyed) {
            retryLater();
          }
        });
    };
    const retryLater = () => {
      const delay = CORE_RETRY_DELAYS_MS[failedImports++];
      if (delay) {
        browserWindow.setTimeout(loadCore, delay);
      }
      browserWindow.addEventListener('online', loadCore, { once: true });
    };
    const cancelReporter = (destroy: boolean) => {
      pendingCalls.length = 0;
      pendingReporterEmail = null;
      destroyed = destroy;
      if (loadedCore && coreInitialized) {
        if (destroy) {
          loadedCore.destroy();
          coreInitialized = false;
        } else {
          loadedCore.identify(null);
        }
      } else if (anonymous && !destroy) {
        // The core must still hear of the logout, to forget that person's chat.
        pendingCalls.push(['identify', [null]]);
      }
      publishState(loadedCore && coreInitialized ? loadedCore.getState() : disabledState);
    };
    const api: LoaderApi = {
      getState: () => stateSnapshot,
      subscribe: (listener: (state: WidgetState) => void) => {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
      },
    };
    function dispatchMutation(name: (typeof API_METHODS)[number], args: unknown[]): void {
      try {
        if (name === 'destroy' || (name === 'identify' && args[0] == null)) {
          cancelReporter(name === 'destroy');
          return;
        }
        if (loadedCore && coreInitialized) {
          drain([[name, args]], loadedCore);
          publishState(loadedCore.getState());
          return;
        }
        if (name === 'identify') {
          const email = (args[0] as WidgetUser | undefined)?.email;
          if (typeof email !== 'string' || !email.trim()) {
            return;
          }
          // Context and UI actions queued for a previous person must not leak.
          if (pendingReporterEmail !== null && pendingReporterEmail !== email) {
            pendingCalls.length = 0;
          }
          pendingReporterEmail = email;
          destroyed = false;
        }
        pendingCalls.push([name, args]);
        if (name === 'identify') {
          loadCore();
        }
      } catch (error) {
        console.warn(`[heldopen/capture] ${name}() failed`, error);
      }
    }
    for (const name of API_METHODS) {
      api[name] = (...args: unknown[]) => dispatchMutation(name, args);
    }
    Object.defineProperty(api, '__loader', { value: true });
    loaderWindow.HeldOpenCapture = api;
    // Use the same cancellation and validation rules for calls made by the stub.
    drain(stubCalls, api);
    if (anonymous && !destroyed) {
      loadCore();
    }
  } catch (error) {
    console.warn('[heldopen/capture] loader failed', error);
  }
}
