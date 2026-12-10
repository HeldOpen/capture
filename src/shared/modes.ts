import type { WidgetMode } from '../types';

/** In order of preference for the initially selected mode. */
export const WIDGET_MODES: readonly WidgetMode[] = ['capture', 'annotation'];

export const isWidgetMode = (value: unknown): value is WidgetMode =>
  WIDGET_MODES.includes(value as WidgetMode);

/** Live chat left this package; one message names its new home wherever 'chat' is asked for. */
export const CHAT_MOVED_MESSAGE =
  'live chat moved to its own package: install @heldopen/chat and remove "chat" from features';
