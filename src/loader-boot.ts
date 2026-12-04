// Keep the bootstrap small and independent of feature code.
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

/** An absent attribute takes the fallback; a present but unusable one yields null. */
function readUrlAttribute(value: string | undefined, fallback: string): URL | null {
  try {
    const url = new URL(value ?? fallback);
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    const hasExtras = url.username || url.password || url.search || url.hash;
    return isHttp && !hasExtras ? url : null;
  } catch {
    return null;
  }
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
  const scriptOrigin = new URL(script.src).origin;
  // No silent fallback: a typo must not send reports to the wrong server.
  const base = readUrlAttribute(data.baseUrl, scriptOrigin);
  if (!base || base.pathname !== '/') {
    console.warn('[heldopen/capture] invalid data-base-url on the script tag');
    return null;
  }
  const assets = readUrlAttribute(data.assetsUrl, `${scriptOrigin}/capture`);
  if (!assets) {
    console.warn('[heldopen/capture] invalid data-assets-url on the script tag');
    return null;
  }
  const features =
    data.features === undefined
      ? undefined
      : data.features.split(',').map((feature) => feature.trim());
  if (
    features &&
    (!features.length ||
      features.some((feature) => feature !== 'capture' && feature !== 'annotation'))
  ) {
    console.warn('[heldopen/capture] invalid data-features on the script tag');
    return null;
  }
  if (data.mode !== undefined && data.mode !== 'capture' && data.mode !== 'annotation') {
    console.warn('[heldopen/capture] invalid data-mode on the script tag');
    return null;
  }
  if (data.mode && !(features ?? ['capture']).includes(data.mode)) {
    console.warn('[heldopen/capture] data-mode must be an enabled feature');
    return null;
  }
  return {
    baseUrl: base.origin,
    assetsUrl: assets.href.replace(/\/+$/, ''),
    siteKey,
    features: features as WidgetMode[] | undefined,
    initialMode: data.mode as WidgetMode | undefined,
    position: data.position === 'bottom-right' ? 'bottom-right' : 'bottom-left',
    launcher: data.launcher !== 'false',
    launcherContainer: data.launcherContainer || undefined,
    capture: { closeOnSubmit: data.captureCloseOnSubmit === 'true' },
    annotation: {
      hotkey: data.annotationHotkey === 'false' ? false : data.annotationHotkey || undefined,
      keepHashRoute: data.annotationKeepHash === 'true',
      warnOnLeave: data.annotationWarnOnLeave !== 'false',
    },
  };
}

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
    const initializeIdentifiedCore = () => {
      if (!loadedCore || pendingReporterEmail === null || coreInitialized) {
        return;
      }
      loadedCore.init(options);
      coreInitialized = true;
      drain(pendingCalls, loadedCore);
      publishState(loadedCore.getState());
    };
    const loadCore = () => {
      if (loadedCore) {
        initializeIdentifiedCore();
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
          initializeIdentifiedCore();
        })
        .catch((error) => {
          importPending = false;
          coreInitialized = false;
          console.warn('[heldopen/capture] failed to load', error);
        });
    };
    const cancelReporter = (destroy: boolean) => {
      pendingCalls.length = 0;
      pendingReporterEmail = null;
      if (loadedCore && coreInitialized) {
        if (destroy) {
          loadedCore.destroy();
          coreInitialized = false;
        } else {
          loadedCore.identify(null);
        }
      }
      publishState(disabledState);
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
  } catch (error) {
    console.warn('[heldopen/capture] loader failed', error);
  }
}
