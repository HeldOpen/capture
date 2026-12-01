// Wire shapes; field names match capture.PinInput's JSON tags
// (server/internal/capture/annotate.go) and the public status route
// (server/internal/capture/annotate_public.go, statusPin).
export type PinBox = {
  x: number;
  y: number;
  w: number;
  h: number;
  scrollX: number;
  scrollY: number;
  dpr: number;
};
export type PinDom = {
  ancestors: string[];
  outer: string;
  prev: string;
  next: string;
};
export type PinAnchor = {
  selector: string;
  fallbacks: string[];
  role: string;
  name: string;
  text: string;
  bbox: PinBox;
  dom: PinDom;
  source: string;
};
export type PinDraft = {
  clientId: string;
  kind: 'element';
  comment: string;
  anchor: PinAnchor;
  pageUrl: string;
  pageTitle: string;
  viewport: { w: number; h: number };
  colorScheme: 'light' | 'dark';
  atMs: number;
};
export type ServerPinStatus = 'open' | 'working' | 'resolved' | 'wontfix';
export type SentPin = {
  id: string;
  clientId: string;
  number: number;
  status: ServerPinStatus;
  note: string;
  comment: string;
  pageUrl: string;
  statusAt?: string;
};
/** Persisted per site. Only the matching email may resume; token authorizes review operations. */
export type ReviewState = {
  email: string;
  clientRef: string;
  token: string;
  reviewId?: string;
  startedAt: number;
  /** Last accepted send; idle expiry uses startedAt until the first accepted send. */
  lastSendAt?: number;
};
