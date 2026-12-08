'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import * as core from '../../index';
import type { WidgetMode, WidgetOptions, WidgetState, WidgetUser } from '../../types';

export { blockProps, maskProps } from '../../index';
export type {
  AnnotationOptions,
  CaptureOptions,
  ChatLauncher,
  ChatOptions,
  WidgetMode,
  WidgetOptions,
  WidgetPosition,
  WidgetState,
  WidgetStatus,
  WidgetUser,
} from '../../types';

export type WidgetProviderProps = Omit<WidgetOptions, 'launcherContainer'> & {
  /** A selector, not an element: provider options are compared and re-applied as JSON. */
  launcherContainer?: string;
  /**
   * null/undefined stops the widget and discards the previous person's data. With
   * the chat feature, the widget instead keeps serving an anonymous visitor.
   */
  user: WidgetUser | null | undefined;
  context?: Record<string, string>;
  children?: ReactNode;
};

type AppliedProviderValues = {
  configurationKey: string;
  email: string;
  name: string | undefined;
  contextKey: string;
};

type ProviderControls = { isOwner(): boolean; open(mode?: WidgetMode): void; close(): void };
const WidgetContext = createContext<ProviderControls | null>(null);
const disabledState: WidgetState = Object.freeze({ mode: null, status: 'disabled' });
const getServerState = () => disabledState;
const noop = () => {};
// The widget is a singleton: only the first mounted provider owns its lifecycle.
let activeProviderCount = 0;
let warnedAboutDuplicateProvider = false;

export function WidgetProvider({
  user,
  context,
  children,
  siteKey,
  baseUrl,
  features,
  initialMode,
  position,
  launcher,
  launcherContainer,
  capture,
  annotation,
  chat,
}: WidgetProviderProps) {
  const isNestedProvider = useContext(WidgetContext) !== null;
  const isOwner = useRef(false);
  const hasInitializedCore = useRef(false);
  const appliedValues = useRef<AppliedProviderValues | null>(null);
  const controls = useRef<ProviderControls>({
    isOwner: () => isOwner.current,
    open: (mode) => {
      if (isOwner.current) {
        core.open(mode);
      }
    },
    close: () => {
      if (isOwner.current) {
        core.close();
      }
    },
  });
  // Compare values: callers often pass fresh option/context objects on each render.
  const configurationKey = JSON.stringify({
    siteKey,
    baseUrl,
    features,
    initialMode,
    position,
    launcher,
    launcherContainer,
    capture,
    annotation,
    chat,
  });
  const contextKey = JSON.stringify(
    Object.entries(context ?? {}).sort(([leftKey], [rightKey]) =>
      leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0,
    ),
  );
  const email = user?.email ?? '';
  const name = user?.name;

  useEffect(() => {
    if (isNestedProvider || activeProviderCount > 0) {
      if (!warnedAboutDuplicateProvider) {
        warnedAboutDuplicateProvider = true;
        console.warn(
          '[heldopen/capture] A second <WidgetProvider> was mounted; only the first one is active.',
        );
      }
      return;
    }
    isOwner.current = true;
    activeProviderCount++;
    return () => {
      if (hasInitializedCore.current) {
        core.destroy();
      }
      hasInitializedCore.current = false;
      appliedValues.current = null;
      isOwner.current = false;
      activeProviderCount--;
      if (activeProviderCount === 0) {
        warnedAboutDuplicateProvider = false;
      }
    };
  }, [isNestedProvider]);

  useEffect(() => {
    if (!isOwner.current) {
      return;
    }
    const previous = appliedValues.current;
    const anonymousAllowed = features?.includes('chat') === true;
    if (!email.trim() && !anonymousAllowed) {
      if (previous) {
        core.identify(null);
      }
      appliedValues.current = null;
      return;
    }
    const configurationChanged = !previous || previous.configurationKey !== configurationKey;
    const identityChanged =
      configurationChanged || previous.email !== email || previous.name !== name;
    if (configurationChanged) {
      core.init(JSON.parse(configurationKey) as WidgetOptions);
      hasInitializedCore.current = true;
    }
    // Nothing to say about an anonymous visitor who never was identified.
    if (identityChanged && email.trim()) {
      core.identify({ email, name });
    } else if (identityChanged && previous?.email.trim()) {
      core.identify(null);
    }
    // Both identity changes and reinitialization clear the core's host context.
    if (identityChanged || previous.contextKey !== contextKey) {
      core.setContext(Object.fromEntries(JSON.parse(contextKey) as [string, string][]));
    }
    appliedValues.current = { configurationKey, email, name, contextKey };
  }, [configurationKey, contextKey, email, name]);

  return <WidgetContext.Provider value={controls.current}>{children}</WidgetContext.Provider>;
}

/** Outside the owning provider: disabled state and harmless controls. */
export function useWidget(): WidgetState & { open(mode?: WidgetMode): void; close(): void } {
  const provider = useContext(WidgetContext);
  const state = useSyncExternalStore(
    provider ? core.subscribe : () => noop,
    () => (provider?.isOwner() ? core.getState() : disabledState),
    getServerState,
  );
  return { ...state, open: provider?.open ?? noop, close: provider?.close ?? noop };
}
