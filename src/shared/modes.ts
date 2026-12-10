import type { ChatLauncher, WidgetMode } from '../types';

/** In order of preference for the initially selected mode. */
export const WIDGET_MODES: readonly WidgetMode[] = ['capture', 'annotation', 'chat'];

export const isWidgetMode = (value: unknown): value is WidgetMode =>
  WIDGET_MODES.includes(value as WidgetMode);

export const isChatLauncher = (value: unknown): value is ChatLauncher =>
  value === 'menu' || value === 'bubble';
