export type WidgetMode = 'capture' | 'annotation';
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
  capture?: CaptureOptions;
  annotation?: AnnotationOptions;
};
