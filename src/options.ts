import { DEFAULT_HOTKEY } from './shared/hotkey';
import { CHAT_MOVED_MESSAGE, isWidgetMode, WIDGET_MODES } from './shared/modes';
import type { WidgetMode, WidgetOptions, WidgetPosition } from './types';

export type ResolvedWidgetOptions = {
  baseUrl: string;
  siteKey: string;
  features: WidgetMode[];
  initialMode: WidgetMode;
  position: WidgetPosition;
  launcher: boolean;
  launcherContainer: string | HTMLElement | null;
  capture: { closeOnSubmit: boolean };
  annotation: {
    hotkey: string | false;
    keepHashRoute: boolean;
    warnOnLeave: boolean;
  };
};

export function resolveWidgetOptions(input: WidgetOptions): ResolvedWidgetOptions {
  if (
    !input ||
    typeof input !== 'object' ||
    typeof input.siteKey !== 'string' ||
    !input.siteKey.trim()
  ) {
    throw new Error('init() needs an options object with a non-empty siteKey.');
  }
  const baseUrl = input.baseUrl ?? 'https://app.heldopen.com';
  try {
    const url = new URL(baseUrl);
    if (typeof baseUrl !== 'string' || !['http:', 'https:'].includes(url.protocol)) {
      throw new Error('invalid origin');
    }
  } catch {
    throw new Error('init(): baseUrl must be an absolute http(s) URL.');
  }
  const features = input.features ?? ['capture'];
  if (Array.isArray(features) && (features as unknown[]).includes('chat')) {
    throw new Error(`init(): ${CHAT_MOVED_MESSAGE}.`);
  }
  if (!Array.isArray(features) || features.length === 0 || !features.every(isWidgetMode)) {
    throw new Error(
      'init(): features must be a non-empty array containing capture and/or annotation.',
    );
  }
  const modes = [...new Set(features)] as WidgetMode[];
  const initialMode = input.initialMode ?? WIDGET_MODES.find((mode) => modes.includes(mode))!;
  if (!modes.includes(initialMode)) {
    throw new Error('init(): initialMode must be an enabled feature.');
  }
  return {
    baseUrl: baseUrl.trim().replace(/\/+$/, ''),
    siteKey: input.siteKey.trim(),
    features: modes,
    initialMode,
    position: input.position === 'bottom-right' ? 'bottom-right' : 'bottom-left',
    launcher: input.launcher !== false,
    launcherContainer: resolveLauncherContainer(input.launcherContainer),
    capture: { closeOnSubmit: input.capture?.closeOnSubmit === true },
    annotation: {
      hotkey: input.annotation?.hotkey ?? DEFAULT_HOTKEY,
      keepHashRoute: input.annotation?.keepHashRoute === true,
      warnOnLeave: input.annotation?.warnOnLeave !== false,
    },
  };
}

function resolveLauncherContainer(value: unknown): string | HTMLElement | null {
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  // nodeType rather than instanceof: the element may come from another frame or realm.
  if (typeof value === 'object' && value !== null && (value as Node).nodeType === 1) {
    return value as HTMLElement;
  }
  throw new Error('init(): launcherContainer must be a non-empty selector string or an element.');
}
