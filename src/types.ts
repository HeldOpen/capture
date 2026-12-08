export type WidgetMode = 'capture' | 'annotation' | 'chat';
export type ChatLauncher = 'menu' | 'bubble';
/** `menu` lists chat in the launcher menu; `bubble` gives it its own button. */
export type ChatOptions = { launcher?: ChatLauncher };
export type WidgetStatus = 'disabled' | 'idle' | 'recording' | 'submitting' | 'sent' | 'failed';
export type WidgetState = Readonly<{
  mode: WidgetMode | null;
  status: WidgetStatus;
}>;
export type WidgetUser = { email: string; name?: string };
export type WidgetPosition = 'bottom-left' | 'bottom-right';
export type CaptureOptions = { closeOnSubmit?: boolean };
export type AnnotationOptions = {
  hotkey?: string | false;
  keepHashRoute?: boolean;
  warnOnLeave?: boolean;
};
export type WidgetOptions = {
  siteKey: string;
  /** Hosted origin. Defaults to https://app.heldopen.com. */
  baseUrl?: string;
  /** Enabled features; defaults to capture only. An empty array is invalid. */
  features?: readonly WidgetMode[];
  initialMode?: WidgetMode;
  position?: WidgetPosition;
  launcher?: boolean;
  /**
   * Render the launcher inline inside this element (or the first match of this
   * selector) instead of floating in the corner. Feature panels still use
   * `position`. A selector that matches nothing falls back to the floating launcher.
   */
  launcherContainer?: string | HTMLElement;
  capture?: CaptureOptions;
  annotation?: AnnotationOptions;
  chat?: ChatOptions;
};
