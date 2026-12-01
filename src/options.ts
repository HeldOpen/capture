import { DEFAULT_HOTKEY } from './shared/hotkey';
import type { WidgetMode, WidgetOptions, WidgetPosition } from './types';

export type ResolvedWidgetOptions = {
  baseUrl: string;
  siteKey: string;
  features: WidgetMode[];
  initialMode: WidgetMode;
  position: WidgetPosition;
  launcher: boolean;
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
  if (
    !Array.isArray(features) ||
    features.length === 0 ||
    features.some((mode) => mode !== 'capture' && mode !== 'annotation')
  ) {
    throw new Error(
      'init(): features must be a non-empty array containing capture and/or annotation.',
    );
  }
  const modes = [...new Set(features)] as WidgetMode[];
  const initialMode = input.initialMode ?? (modes.includes('capture') ? 'capture' : 'annotation');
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
    capture: { closeOnSubmit: input.capture?.closeOnSubmit === true },
    annotation: {
      hotkey: input.annotation?.hotkey ?? DEFAULT_HOTKEY,
      keepHashRoute: input.annotation?.keepHashRoute === true,
      warnOnLeave: input.annotation?.warnOnLeave !== false,
    },
  };
}
