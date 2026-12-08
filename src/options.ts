import { DEFAULT_HOTKEY } from './shared/hotkey';
import type { ChatLauncher, WidgetMode, WidgetOptions, WidgetPosition } from './types';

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
  chat: { launcher: ChatLauncher };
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
  if (
    !Array.isArray(features) ||
    features.length === 0 ||
    features.some((mode) => !['capture', 'annotation', 'chat'].includes(mode))
  ) {
    throw new Error(
      'init(): features must be a non-empty array containing capture, annotation and/or chat.',
    );
  }
  const modes = [...new Set(features)] as WidgetMode[];
  const initialMode =
    input.initialMode ??
    (['capture', 'annotation', 'chat'] as const).find((mode) => modes.includes(mode))!;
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
    chat: { launcher: modes.includes('chat') ? resolveChatLauncher(input.chat?.launcher) : 'menu' },
  };
}

function resolveChatLauncher(value: unknown = 'menu'): ChatLauncher {
  if (value !== 'menu' && value !== 'bubble') {
    throw new Error("init(): chat.launcher must be 'menu' or 'bubble'.");
  }
  return value;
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
