import type { WidgetUser } from '../../types';
import type { LogSummary } from '../../shared/summary';
import { contextJson, ingestUrl, type ContextInput } from '../../shared/transport';
import type { PinDraft, ReviewState, SentPin } from './types';

/** capture.MaxPinsPerBatch. */
export const MAX_BATCH_PINS = 25;

export type BatchPin = { clientId: string; id: string; number: number };
export type SendResult =
  | { ok: true; reviewId: string; pins: BatchPin[] }
  | { ok: false; status: number };
export type StatusResult =
  | { ok: true; reviewStatus: 'open' | 'ended'; pins: SentPin[] }
  | { ok: false; status: number };

// Routes: server/internal/capture/annotate_public.go (registerAnnotate).
const reviewsUrl = (baseUrl: string, siteKey: string, tail = '') =>
  `${ingestUrl(baseUrl, siteKey)}/reviews${tail}`;
const reviewUrl = (baseUrl: string, siteKey: string, reviewId: string, action: string) =>
  reviewsUrl(baseUrl, siteKey, `/${encodeURIComponent(reviewId)}/${action}`);
// Keyed, not session-authenticated: never the host's cookies; no custom
// headers, so every call is a CORS simple request (as submitCapture).
const post = (body: FormData): RequestInit => ({
  method: 'POST',
  body,
  credentials: 'omit',
  mode: 'cors',
});

/** One Send: the server's form parts. Annotations never attach a replay. */
export function buildBatchForm(batch: {
  review: ReviewState;
  user: WidgetUser;
  drafts: readonly PinDraft[];
  crops: ReadonlyMap<string, Blob>;
  context: ContextInput;
  summary: LogSummary;
}): FormData {
  if (batch.drafts.length === 0 || batch.drafts.length > MAX_BATCH_PINS) {
    throw new RangeError(`a batch carries 1-${MAX_BATCH_PINS} pins`);
  }
  const form = new FormData();
  form.set('clientRef', batch.review.clientRef);
  form.set('token', batch.review.token);
  form.set('identity', JSON.stringify({ email: batch.user.email, name: batch.user.name ?? '' }));
  form.set('context', contextJson(batch.context));
  form.set('summary', JSON.stringify(batch.summary));
  form.set('pins', JSON.stringify(batch.drafts));
  for (const draft of batch.drafts) {
    const crop = batch.crops.get(draft.clientId);
    if (crop) {
      form.set(`crop-${draft.clientId}`, crop, `${draft.clientId}.png`);
    }
  }
  return form;
}

export async function sendBatch(
  baseUrl: string,
  siteKey: string,
  reviewId: string | undefined,
  form: FormData,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const url = reviewId
    ? reviewUrl(baseUrl, siteKey, reviewId, 'batches')
    : reviewsUrl(baseUrl, siteKey);
  let response: Response;
  try {
    response = await fetchImpl(url, post(form));
  } catch {
    return { ok: false, status: 0 };
  }
  if (response.status !== 201) {
    return { ok: false, status: response.status };
  }
  // Filed: an unreadable body must not read as a failure. A first Send
  // without an id is recovered by the next Send (same clientRef).
  try {
    const body = (await response.json()) as { reviewId?: string; pins?: BatchPin[] };
    return {
      ok: true,
      reviewId: body.reviewId ?? reviewId ?? '',
      pins: Array.isArray(body.pins) ? body.pins : [],
    };
  } catch {
    return { ok: true, reviewId: reviewId ?? '', pins: [] };
  }
}

function tokenForm(token: string): FormData {
  const form = new FormData();
  form.set('token', token);
  return form;
}

export async function fetchStatus(
  baseUrl: string,
  siteKey: string,
  reviewId: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<StatusResult> {
  let response: Response;
  try {
    response = await fetchImpl(
      reviewUrl(baseUrl, siteKey, reviewId, 'status'),
      post(tokenForm(token)),
    );
  } catch {
    return { ok: false, status: 0 };
  }
  if (response.status !== 200) {
    return { ok: false, status: response.status };
  }
  try {
    const body = (await response.json()) as {
      reviewStatus?: 'open' | 'ended';
      pins?: SentPin[];
    };
    return {
      ok: true,
      reviewStatus: body.reviewStatus ?? 'open',
      pins: Array.isArray(body.pins) ? body.pins : [],
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function endReview(
  baseUrl: string,
  siteKey: string,
  reviewId: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(
      reviewUrl(baseUrl, siteKey, reviewId, 'end'),
      post(tokenForm(token)),
    );
    return response.status === 204;
  } catch {
    return false;
  }
}
