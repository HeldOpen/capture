import { clearAnnotationStorage } from './annotation/storage';
import { chatStorage } from './chat/session/storage';
import { resolveWidgetOptions, type ResolvedWidgetOptions } from './options';
import { isEmail } from './shared/email';
import { matchesHotkey, parseHotkey } from './shared/hotkey';
import { WidgetLauncher } from './shared/launcher';
import type { WidgetMode, WidgetOptions, WidgetState, WidgetStatus, WidgetUser } from './types';

type Reporter = {
  user: WidgetUser;
  context: Record<string, string>;
};

/** What core needs of a lazily loaded feature. */
type Feature = {
  resume(): void | Promise<void>;
  open?(): void;
  close(): void;
  suspend(): void;
  setBottomOffset(px: number): void;
  destroy(): void;
  /** Chat only: the visitor became known while it was running. */
  identify?(user: WidgetUser): void;
};

type WidgetSession = {
  options: ResolvedWidgetOptions;
  /** Null for an anonymous visitor, who is offered chat alone. */
  reporter: Reporter | null;
  unread: boolean;
  mounted: boolean;
  isOpen: boolean;
  launcher: WidgetLauncher | null;
  hotkeyListener: ((event: KeyboardEvent) => void) | null;
  features: Partial<Record<WidgetMode, Feature>>;
  loads: Partial<Record<WidgetMode, Promise<Feature | null>>>;
};

let configuration: ResolvedWidgetOptions | null = null;
let reporter: Reporter | null = null;
let unidentifiedContext: Record<string, string> = {};
let activeSession: WidgetSession | null = null;
/** `identify(null)` came before `init`, which has the storage to act on it. */
let loggedOutBeforeInit = false;
let state: WidgetState = Object.freeze({ mode: null, status: 'disabled' });
const listeners = new Set<(state: WidgetState) => void>();
const warnings = new Set<string>();
const inBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';

export function init(input: WidgetOptions): void {
  if (!inBrowser()) {
    return;
  }

  let next: ResolvedWidgetOptions;
  try {
    next = resolveWidgetOptions(input);
  } catch (error) {
    warn(error instanceof Error ? error.message : 'init(): invalid options.');
    return;
  }
  if (JSON.stringify(next) === JSON.stringify(configuration)) {
    return;
  }

  stopSession();
  configuration = next;
  unidentifiedContext = {};
  if (reporter) {
    reporter.context = {};
    claimStoredChat();
  } else if (loggedOutBeforeInit) {
    const store = storedChat();
    if (store?.isOwned()) {
      store.forget();
    }
  }
  loggedOutBeforeInit = false;
  startSession();
}

export function identify(user: WidgetUser | null): void {
  if (!inBrowser()) {
    return;
  }
  if (user === null) {
    forgetReporter();
    return;
  }

  const email = user && typeof user.email === 'string' ? user.email.trim() : '';
  if (!isEmail(email)) {
    warn('identify(): a valid email is required.');
    return;
  }
  const name = typeof user.name === 'string' ? user.name : undefined;
  if (reporter?.user.email === email) {
    reporter.user.name = name;
  } else {
    const context = reporter ? {} : unidentifiedContext;
    if (reporter) {
      stopSession();
      storedChat()?.forget();
    }
    reporter = { user: { email, name }, context };
    unidentifiedContext = {};
    claimStoredChat();
  }
  if (activeSession && !activeSession.reporter) {
    identifySession(activeSession, reporter);
  }
  startSession();
}

/** Logout. An anonymous visitor's chat survives pages that announce "nobody" on every load. */
function forgetReporter(): void {
  const chat = storedChat();
  const loggedOut = reporter !== null;
  if (loggedOut) {
    stopSession();
  }
  if (loggedOut || chat?.isOwned()) {
    chat?.forget();
  }
  loggedOutBeforeInit = !configuration;
  reporter = null;
  unidentifiedContext = {};
  startSession();
}

const storedChat = () =>
  configuration?.features.includes('chat')
    ? chatStorage(configuration.siteKey, () => reporter?.user.email)
    : null;

/** A new reporter takes over an anonymous chat and never sees another person's. */
function claimStoredChat(): void {
  const store = storedChat();
  const chat = store?.read();
  if (chat) {
    // Writing stamps the current owner on the chat: this is the claim.
    store!.write(chat);
  } else if (store?.isOwned()) {
    store.forget();
  }
}

export function setContext(context: Record<string, string>): void {
  if (!inBrowser()) {
    return;
  }
  if (
    !context ||
    typeof context !== 'object' ||
    Array.isArray(context) ||
    Object.values(context).some((value) => typeof value !== 'string')
  ) {
    warn('setContext() needs an object of string values.');
    return;
  }
  if (reporter) {
    reporter.context = { ...context };
  } else {
    unidentifiedContext = { ...context };
  }
}

export function open(
  mode: WidgetMode = state.mode ?? configuration?.initialMode ?? 'capture',
): void {
  const session = activeSession;
  if (!session || !availableModes(session).includes(mode) || state.status === 'submitting') {
    return;
  }

  if (state.mode !== mode) {
    for (const feature of Object.values(session.features)) {
      feature.suspend();
    }
    publishState(mode, 'idle');
  }
  session.isOpen = true;
  updateLauncher();
  void showSelectedMode(session);
}

export function close(): void {
  const session = activeSession;
  if (!session || state.status === 'submitting') {
    return;
  }

  session.isOpen = false;
  if (state.mode) {
    session.features[state.mode]?.close();
  }
  publishState(state.mode, 'idle');
  // Chat is a detour: go back to recording the last minute.
  if (state.mode === 'chat' && preferredMode(session) === 'capture') {
    publishState('capture', 'idle');
    void showSelectedMode(session);
  }
}

export function destroy(): void {
  if (!inBrowser()) {
    return;
  }
  stopSession();
  configuration = null;
  reporter = null;
  loggedOutBeforeInit = false;
  unidentifiedContext = {};
}

export function getState(): WidgetState {
  return state;
}

export function subscribe(listener: (state: WidgetState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function availableModes(session: WidgetSession): WidgetMode[] {
  return session.options.features.filter((mode) => session.reporter || mode === 'chat');
}

function preferredMode(session: WidgetSession): WidgetMode {
  const modes = availableModes(session);
  if (
    modes.includes('annotation') &&
    new URLSearchParams(location.search).get('ho-annotation') === '1'
  ) {
    return 'annotation';
  }
  return modes.includes(session.options.initialMode) ? session.options.initialMode : modes[0]!;
}

function selectPreferredMode(session: WidgetSession): void {
  const mode = preferredMode(session);
  session.isOpen = mode === 'annotation';
  publishState(mode, 'idle');
}

/** An anonymous session gains its reporter in place, so an open chat stays open. */
function identifySession(session: WidgetSession, next: Reporter): void {
  session.reporter = next;
  session.features.chat?.identify?.(next.user);
  if (session.mounted) {
    createLauncher(session);
  }
  if (session.isOpen) {
    updateLauncher();
    return;
  }
  selectPreferredMode(session);
  resumeStoredChat(session);
  void showSelectedMode(session);
}

function startSession(): void {
  if (activeSession || !configuration || (!reporter && !configuration.features.includes('chat'))) {
    return;
  }

  const session: WidgetSession = {
    options: configuration,
    reporter,
    unread: false,
    mounted: false,
    isOpen: false,
    launcher: null,
    hotkeyListener: null,
    features: {},
    loads: {},
  };
  activeSession = session;
  selectPreferredMode(session);
  void mountSession(session);
}

async function mountSession(session: WidgetSession): Promise<void> {
  try {
    if (document.readyState === 'loading') {
      await new Promise<void>((resolve) => {
        document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
      });
    }
    if (activeSession !== session) {
      return;
    }

    createLauncher(session);
    session.mounted = true;
    window.addEventListener('resize', positionFeatures);
    installHotkey(session);
    updateLauncher();
    resumeStoredChat(session);
    await showSelectedMode(session);
  } catch (error) {
    warn('could not start widget', error);
    if (activeSession === session) {
      stopSession();
    }
  }
}

/** Replaces any previous launcher: identification changes what it offers. */
function createLauncher(session: WidgetSession): void {
  session.launcher?.destroy();
  if (!session.options.launcher) {
    return;
  }
  session.launcher = new WidgetLauncher(
    session.options.position,
    availableModes(session),
    pageLang(),
    open,
    close,
    findLauncherContainer(session.options.launcherContainer),
    session.options.chat.launcher,
  );
  session.launcher.setUnread(session.unread);
}

/** A chat in progress loads closed, so that a reply can show as unread. */
function resumeStoredChat(session: WidgetSession): void {
  if (!storedChat()?.read()?.token) {
    return;
  }
  load(session, 'chat')
    .then((chat) => chat?.resume())
    .catch((error) => warn('could not start chat', error));
}

function installHotkey(session: WidgetSession): void {
  if (!session.options.features.includes('annotation')) {
    return;
  }
  const hotkey = session.options.annotation.hotkey;
  if (hotkey === false) {
    return;
  }
  const parsed = parseHotkey(hotkey);
  if (!parsed) {
    warn(`annotation: hotkey "${hotkey}" is not usable.`);
    return;
  }
  session.hotkeyListener = (event) => {
    if (!matchesHotkey(event, parsed)) {
      return;
    }
    event.preventDefault();
    if (state.mode === 'annotation' && session.isOpen) {
      close();
    } else {
      open('annotation');
    }
  };
  window.addEventListener('keydown', session.hotkeyListener, true);
}

async function showSelectedMode(session: WidgetSession): Promise<void> {
  const mode = state.mode;
  // Capture also runs closed, recording the last minute; the others start when opened.
  const wanted = () =>
    activeSession === session && state.mode === mode && (mode === 'capture' || session.isOpen);
  if (!session.mounted || !mode || !wanted()) {
    return;
  }
  try {
    const feature = session.features[mode] ?? (await load(session, mode));
    if (!feature || !wanted()) {
      return;
    }
    const starting = feature.resume();
    // Existing panels open synchronously; first startup waits for the recorder.
    if (session.isOpen) {
      feature.open?.();
    }
    await starting;
    if (wanted() && session.isOpen) {
      feature.open?.();
    }
    positionFeatures();
  } catch (error) {
    warn(`could not start ${mode}`, error);
  }
}

const loaders: Record<WidgetMode, (session: WidgetSession) => Promise<Feature | null>> = {
  capture: loadCapture,
  annotation: loadAnnotation,
  chat: loadChat,
};

/** One import per feature and session; a failed or abandoned one may be tried again. */
function load(session: WidgetSession, mode: WidgetMode): Promise<Feature | null> {
  session.loads[mode] ??= loaders[mode](session)
    .then((feature) => {
      if (feature) {
        session.features[mode] = feature;
      } else {
        delete session.loads[mode];
      }
      return feature;
    })
    .catch((error) => {
      delete session.loads[mode];
      throw error;
    });
  return session.loads[mode];
}

async function loadChat(session: WidgetSession): Promise<Feature | null> {
  const module = await import('./chat/controller');
  if (activeSession !== session) {
    return null;
  }
  return module.createChatController({
    baseUrl: session.options.baseUrl,
    siteKey: session.options.siteKey,
    position: session.options.position,
    bottomOffset: featureOffset(),
    lang: pageLang(),
    user: session.reporter?.user,
    hostContext: () => session.reporter?.context ?? unidentifiedContext,
    onUnread: (unread) => {
      session.unread = unread;
      session.launcher?.setUnread(unread);
    },
    onClose: () => {
      if (activeSession === session && state.mode === 'chat') {
        close();
      }
    },
  });
}

async function loadCapture(session: WidgetSession): Promise<Feature | null> {
  const module = await import('./capture/controller');
  if (activeSession !== session) {
    return null;
  }
  return module.createCaptureController({
    baseUrl: session.options.baseUrl,
    siteKey: session.options.siteKey,
    position: session.options.position,
    get user() {
      return session.reporter!.user;
    },
    hostContext: () => session.reporter!.context,
    bottomOffset: featureOffset(),
    options: session.options.capture,
    onStatus: (status) => reportStatus(session, 'capture', status),
    onClose: () => {
      if (activeSession !== session || state.mode !== 'capture') {
        return;
      }
      session.isOpen = false;
      publishState('capture', 'idle');
    },
  });
}

async function loadAnnotation(session: WidgetSession): Promise<Feature | null> {
  const module = await import('./annotation/annotation');
  if (activeSession !== session || state.mode !== 'annotation' || !session.isOpen) {
    return null;
  }
  const annotation = module.startAnnotation({
    baseUrl: session.options.baseUrl,
    siteKey: session.options.siteKey,
    position: session.options.position,
    get user() {
      return session.reporter!.user;
    },
    hostContext: () => session.reporter!.context,
    bottomOffset: featureOffset(),
    lang: pageLang(),
    options: session.options.annotation,
    summary: () => ({ console: [], requests: [] }),
    onStatus: (status) => reportStatus(session, 'annotation', status),
    onExit: () => {
      if (activeSession === session) {
        close();
      }
    },
  });
  return {
    resume: () => annotation.resume(),
    close: () => annotation.suspend(),
    suspend: () => annotation.suspend(),
    setBottomOffset: (px) => annotation.setBottomOffset(px),
    destroy: () => annotation.stop(true),
  };
}

function reportStatus(session: WidgetSession, mode: WidgetMode, status: WidgetStatus): void {
  if (activeSession === session && state.mode === mode) {
    publishState(mode, status);
  }
}

function publishState(mode: WidgetMode | null, status: WidgetStatus): void {
  if (mode !== state.mode || status !== state.status) {
    state = Object.freeze({ mode, status });
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch (error) {
        warn('a state subscriber threw', error);
      }
    }
  }
  updateLauncher();
}

function updateLauncher(): void {
  activeSession?.launcher?.update(state, activeSession.isOpen);
  positionFeatures();
}

/** Feature UI sits above a floating launcher; an embedded one is not in the corner. */
function featureOffset(): number {
  const launcher = activeSession?.launcher;
  if (!launcher || launcher.embedded) {
    return 16;
  }
  return Math.ceil(launcher.host.getBoundingClientRect().height) + 32;
}

const pageLang = () => document.documentElement.lang || navigator.language;

function findLauncherContainer(target: string | HTMLElement | null): Element | null {
  if (typeof target !== 'string') {
    return target;
  }
  const container = document.querySelector(target);
  if (!container) {
    warn(`launcherContainer ${target} matched nothing; showing the floating launcher`);
  }
  return container;
}

function positionFeatures(): void {
  const offset = featureOffset();
  for (const feature of Object.values(activeSession?.features ?? {})) {
    feature.setBottomOffset(offset);
  }
}

function stopSession(): void {
  const session = activeSession;
  // Detaching first invalidates every pending callback owned by this session.
  activeSession = null;
  window.removeEventListener('resize', positionFeatures);
  if (session) {
    if (session.hotkeyListener) {
      window.removeEventListener('keydown', session.hotkeyListener, true);
    }
    for (const feature of Object.values(session.features)) {
      feature.destroy();
    }
    session.launcher?.destroy();
  }
  if (configuration) {
    clearAnnotationStorage(configuration.siteKey);
  }
  publishState(null, 'disabled');
}

function warn(message: string, error?: unknown): void {
  if (warnings.has(message)) {
    return;
  }
  warnings.add(message);
  try {
    console.warn(`[heldopen-capture] ${message}`, ...(error === undefined ? [] : [error]));
  } catch {
    /* Host console unavailable. */
  }
}
